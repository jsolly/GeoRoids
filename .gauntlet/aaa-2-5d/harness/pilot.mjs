// One pilot: its own browser context (own storage, own guest key), the real join flow, real
// input (mouse/keyboard on desktop, CDP touch on phone) and small autopilot routines.
import { openPage } from './browser.mjs';
import { installShipSampler, readGameState, UI, worldToScreen } from './probe.mjs';
import { sleep } from './util.mjs';

/** Client log line for a refused join (e.g. the name is still held by a departing pilot). */
const JOIN_FAILED = 'Failed to complete server join';
const TICK_MS = 70;

function angleTo(from, to) {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

function wrapAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export class Pilot {
  constructor({ browser, profile, name, kit, baseUrl, videoDir = null, log = () => undefined }) {
    this.browser = browser;
    this.profile = profile;
    this.name = name;
    this.kit = kit;
    this.baseUrl = baseUrl;
    this.videoDir = videoDir;
    this.log = log;
    this.touches = new Map();
    this.braking = false;
    this.lastState = null;
    this.errors = [];
    this.joinFailures = 0;
  }

  get touch() {
    return this.profile.touch;
  }

  async open() {
    const opened = await openPage(this.browser, this.profile, { videoDir: this.videoDir });
    this.context = opened.context;
    this.page = opened.page;
    this.videoStartEpoch = opened.videoStartEpoch;
    this.page.on('pageerror', (error) => this.errors.push(`pageerror: ${error.message}`));
    this.page.on('response', (response) => {
      if (response.status() >= 400) {
        this.errors.push(`http ${response.status()}: ${response.url().slice(0, 200)}`);
      }
    });
    this.page.on('console', (message) => {
      if (message.type() === 'error') {
        if (message.text().includes(JOIN_FAILED)) {
          this.joinFailures++;
        }
        this.errors.push(`console: ${message.text().slice(0, 300)}`);
      }
    });
    if (this.touch) {
      this.cdp = await this.context.newCDPSession(this.page);
    }
    return this;
  }

  /** Load the title screen and wait until Enter Universe is ready. */
  async title() {
    await this.page.goto(this.baseUrl, { waitUntil: 'domcontentloaded' });
    await this.page.locator(`${UI.enter}:not([disabled])`).waitFor({ timeout: 90_000 });
  }

  async press(selector) {
    const target = this.page.locator(selector);
    await (this.touch ? target.tap() : target.click());
  }

  async selectShip(kit) {
    await this.press(UI.shipOption(kit));
    this.kit = kit;
  }

  async setPreference(selector, enabled) {
    const box = this.page.locator(selector);
    if ((await box.count()) === 0) {
      return;
    }
    const checked = (await box.getAttribute('aria-checked')) === 'true';
    if (checked !== enabled) {
      await this.press(selector);
    }
  }

  /** Real flow: name, ship card, preferences, Enter Universe, skip the fly-in. */
  async join({ sound = false, music = sound } = {}) {
    // A pilot of the same name from the previous session can hold its name for the
    // server's ~2 s reconnect grace; that join is refused, so reload and retry.
    for (let attempt = 1; ; attempt++) {
      await this.page.locator(UI.pilotName).fill(this.name);
      await this.selectShip(this.kit);
      await this.setPreference(UI.soundToggle, sound);
      await this.setPreference(UI.musicToggle, music);
      const failuresBefore = this.joinFailures;
      await this.press(UI.enter);
      const canvas = this.page.locator(UI.canvas);
      const deadline = Date.now() + 60_000;
      let visible = false;
      while (Date.now() < deadline && this.joinFailures === failuresBefore && !visible) {
        visible = await canvas.isVisible().catch(() => false);
        if (!visible) {
          await sleep(200);
        }
      }
      if (visible) {
        break;
      }
      if (attempt >= 5 || this.joinFailures === failuresBefore) {
        throw new Error(`${this.name}: join did not complete (attempt ${attempt})`);
      }
      this.log?.(`${this.name}: join refused, retrying`);
      await sleep(2500);
      await this.title();
    }
    await this.waitFor((state) => state?.running === true, 30_000, 'game running');
    this.joinedEpoch = Date.now();
  }

  /** Skip the spawn fly-in the way a player can (Space), then wait for control. */
  async skipFlyIn() {
    await this.page.keyboard.press('Space');
    await this.page
      .locator(UI.flyIn)
      .waitFor({ state: 'hidden', timeout: 20_000 })
      .catch(() => undefined);
  }

  async state(rockRadius = 900) {
    const state = await this.page.evaluate(readGameState, rockRadius);
    if (state) {
      this.lastState = state;
    }
    return state;
  }

  async waitFor(predicate, timeoutMs, label) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const state = await this.page.evaluate(readGameState, 0).catch(() => null);
      if (predicate(state)) {
        return state;
      }
      await sleep(150);
    }
    throw new Error(`${this.name}: timed out waiting for ${label}`);
  }

  async installShipSampler() {
    await this.page.evaluate(installShipSampler);
  }

  // --- touch plumbing (CDP, so the page sees real touch pointer events) ---------------------

  touchPoints() {
    return [...this.touches.values()].map((point) => ({
      x: point.x,
      y: point.y,
      id: point.id,
      radiusX: 6,
      radiusY: 6,
      force: 1,
    }));
  }

  async touchDown(key, id, point) {
    this.touches.set(key, { id, x: point.x, y: point.y });
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: this.touchPoints(),
    });
  }

  async touchMove(key, point) {
    const touch = this.touches.get(key);
    touch.x = point.x;
    touch.y = point.y;
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: this.touchPoints(),
    });
  }

  async touchUp(key) {
    if (!this.touches.has(key)) {
      return;
    }
    this.touches.delete(key);
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: this.touchPoints(),
    });
  }

  // --- input primitives ---------------------------------------------------------------------

  /** Screen point `reach` px from the canvas centre in the direction of `world`. */
  aimPoint(state, world, reachFraction = 0.3) {
    const angle = angleTo(state.ship, world);
    const reach = Math.max(70, Math.min(state.screen.w, state.screen.h) * reachFraction);
    return {
      x: state.screen.cx + Math.cos(angle) * reach,
      y: state.screen.cy + Math.sin(angle) * reach,
    };
  }

  /** Steer toward a world point (pointer on desktop, held finger on phone). */
  async steerToward(state, world) {
    const point = this.aimPoint(state, world);
    if (this.touch) {
      if (this.touches.has('steer')) {
        await this.touchMove('steer', point);
      } else {
        await this.touchDown('steer', 1, point);
      }
    } else {
      await this.page.mouse.move(point.x, point.y);
    }
  }

  async releaseSteer() {
    if (this.touch) {
      await this.touchUp('steer');
    }
  }

  /** One ordinary shot toward `world` (or straight ahead). */
  async fire(state, world) {
    if (this.touch) {
      await this.releaseSteer();
      const point = world ? this.aimPoint(state, world, 0.28) : this.aimPoint(state, state.ship);
      await this.withoutOtherFingers(async () => {
        await this.touchDown('tap', 3, point);
        await sleep(40);
        await this.touchUp('tap');
      });
      return;
    }
    if (world) {
      const point = this.aimPoint(state, world);
      await this.page.mouse.move(point.x, point.y);
    }
    await this.page.mouse.down();
    await sleep(35);
    await this.page.mouse.up();
  }

  /** Use the equipped ship tool (E on desktop, the ability button on phone). */
  async tool() {
    if (this.touch) {
      await this.releaseSteer();
      const button = this.page.locator(UI.touchAbility);
      if (await button.isVisible()) {
        await button.tap({ timeout: 3000 });
      } else {
        // Phones use the tool by tapping your own ship (canvas centre with today's camera).
        const state = this.lastState ?? (await this.state(0));
        await this.withoutOtherFingers(async () => {
          await this.touchDown('tool', 4, { x: state.screen.cx, y: state.screen.cy });
          await sleep(45);
          await this.touchUp('tool');
        });
      }
    } else {
      await this.page.keyboard.press('KeyE');
    }
  }

  /**
   * A second finger on the glass (the held brake) turns a tap into a two-finger charge,
   * so lift the brake for the duration of a tap and put it back afterwards.
   */
  async withoutOtherFingers(tap) {
    const braking = this.braking;
    if (braking) {
      await this.brake(false);
      await sleep(30);
    }
    await tap();
    if (braking) {
      await this.brake(true);
    }
  }

  async brake(on) {
    if (on === this.braking) {
      return;
    }
    this.braking = on;
    if (this.touch) {
      if (on) {
        const box = await this.page.locator(UI.brake).boundingBox();
        if (box) {
          await this.touchDown('brake', 2, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
        }
      } else {
        await this.touchUp('brake');
      }
    } else if (on) {
      await this.page.keyboard.down('KeyS');
    } else {
      await this.page.keyboard.up('KeyS');
    }
  }

  async releaseAll() {
    await this.brake(false).catch(() => undefined);
    if (this.touch) {
      for (const key of [...this.touches.keys()]) {
        await this.touchUp(key).catch(() => undefined);
      }
    }
  }

  // --- autopilot routines -------------------------------------------------------------------

  /**
   * Fly until within `arrive` of a (possibly moving) target. `target` is a point or a
   * function of the latest state returning a point (or null to give up).
   */
  async flyTo(target, { arrive = 120, timeoutMs = 15_000, brakeOnArrive = true } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const state = await this.state();
      if (!state) {
        await sleep(TICK_MS);
        continue;
      }
      const point = typeof target === 'function' ? target(state) : target;
      if (!point) {
        return { arrived: false, state, reason: 'target lost' };
      }
      const distance = Math.hypot(point.x - state.ship.x, point.y - state.ship.y);
      if (distance <= arrive) {
        if (brakeOnArrive) {
          await this.brake(true);
        }
        return { arrived: true, state, distance };
      }
      await this.approach(state, point, distance);
      await sleep(TICK_MS);
    }
    return { arrived: false, state: this.lastState, reason: 'timeout' };
  }

  /** Nose error (rad) between the ship's heading and the bearing to `world`. */
  headingError(state, world) {
    // Ship angle is measured with screen-up positive (pointerSteering uses atan2(-dy, dx)).
    const wanted = Math.atan2(-(world.y - state.ship.y), world.x - state.ship.x);
    return wrapAngle(wanted - state.ship.angle);
  }

  /**
   * One steering step toward `world`. Thrust is automatic and the turn rate is finite, so a
   * close target far off the nose would be orbited forever: brake while turning onto it.
   */
  async approach(
    state,
    world,
    distance = Math.hypot(world.x - state.ship.x, world.y - state.ship.y)
  ) {
    const error = Math.abs(this.headingError(state, world));
    await this.brake(distance < 420 && error > 0.6);
    await this.steerToward(state, world);
  }

  /** Hold the brake and turn until the nose points at `world` (within `tolerance` rad). */
  async faceToward(world, { tolerance = 0.12, timeoutMs = 2500 } = {}) {
    await this.brake(true);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const state = await this.state();
      if (Math.abs(this.headingError(state, world)) <= tolerance) {
        return true;
      }
      await this.steerToward(state, world);
      await sleep(TICK_MS);
    }
    return false;
  }

  async close() {
    await this.releaseAll().catch(() => undefined);
    const video = this.page.video();
    await this.context.close();
    return video ? await video.path() : null;
  }
}

export { angleTo, worldToScreen, wrapAngle };
