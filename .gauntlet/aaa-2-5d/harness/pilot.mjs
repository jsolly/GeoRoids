// One pilot: its own browser context (own storage, own guest key), the real join flow, real
// input (mouse/keyboard on desktop, CDP touch on phone) and small autopilot routines.
import { openPage } from './browser.mjs';
import { installShipSampler, readGameState, UI, worldToScreen } from './probe.mjs';
import { sleep } from './util.mjs';

/** Client log line for a refused join. */
const JOIN_FAILED = 'Failed to complete server join';
const TICK_MS = 70;
/** Hold a just-landed steering finger at least this long so lifting it is never a tap. */
const STEER_TAP_GUARD_MS = 320;
/** How long a tap's finger stays down, by the touch events' own timestamps. */
const TAP_HOLD_MS = 40;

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
    await this.page.goto(
      process.env.PLAY_QUERY && this.videoDir ? `${this.baseUrl}&${process.env.PLAY_QUERY}` : this.baseUrl,
      { waitUntil: 'domcontentloaded' }
    );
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
    if (checked === enabled) {
      return;
    }
    // Phones fold the title's switches behind one settings key on current builds.
    const drawer = this.page.locator('#open-settings');
    const folded = !(await box.isVisible()) && (await drawer.isVisible());
    if (folded) {
      await this.press('#open-settings');
    }
    await this.press(selector);
    if (folded) {
      await this.press('#open-settings');
    }
  }

  /**
   * Real flow: name, ship card, preferences, Enter Universe. Every scenario starts on a fresh
   * server, so no pilot of the same name holds the name; a refused join is a failure.
   */
  async join({ sound = false, music = sound } = {}) {
    await this.page.locator(UI.pilotName).fill(this.name);
    await this.selectShip(this.kit);
    await this.setPreference(UI.soundToggle, sound);
    await this.setPreference(UI.musicToggle, music);
    await this.press(UI.enter);
    const canvas = this.page.locator(UI.canvas);
    const deadline = Date.now() + 60_000;
    while (!(await canvas.isVisible().catch(() => false))) {
      if (this.joinFailures > 0 || Date.now() > deadline) {
        throw new Error(`${this.name}: join did not complete (${this.joinFailures} refused)`);
      }
      await sleep(200);
    }
    await this.waitFor((state) => state?.running === true, 30_000, 'game running');
    this.joinedEpoch = Date.now();
  }

  /** Skip the spawn fly-in the way a player can (Space), then wait for control. */
  async skipFlyIn() {
    await this.page.keyboard.press('Space');
    await this.waitForArrival();
  }

  /**
   * Wait until the arrival presentation is over: the title stage's launch (which lands the
   * ship in play on current builds), then the older spawn fly-in, where a build still has one.
   */
  async waitForArrival(timeout = 20_000) {
    for (const selector of [UI.launch, UI.flyIn]) {
      await this.page
        .locator(selector)
        .waitFor({ state: 'hidden', timeout })
        .catch(() => undefined);
    }
  }

  async state(rockRadius = 900) {
    const state = await this.page.evaluate(readGameState, rockRadius);
    if (state) {
      this.lastState = state;
    }
    return state;
  }

  /** The newest server tick this page has heard (`NetClock.newestSnapshotTick`), or null. */
  async serverTick() {
    return await this.page.evaluate(
      () => window.gameController?.getNetworkManager?.()?.netClock?.newestSnapshotTick?.() ?? null
    );
  }

  async waitFor(predicate, timeoutMs, label, rockRadius = 0) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const state = await this.page.evaluate(readGameState, rockRadius).catch(() => null);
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
  //
  // Chromium's Input.dispatchTouchEvent is stateful: touchStart presses the listed points it
  // does not hold yet, touchMove moves held points (and presses an unknown id), and touchEnd
  // RELEASES THE LISTED POINTS (all of them when the list is empty). Sending the fingers that
  // stay down with touchEnd, as the harness once did, lifts those fingers instead and leaves
  // the lifted one pressed: a "released" brake stayed held and the ship stopped, and the next
  // steer move landed as a fresh press (a stray tap, shot or tool use). Every finger gets a
  // fresh id so a stale id never aliases a new press.

  touchPoint(point) {
    return { x: point.x, y: point.y, id: point.id, radiusX: 6, radiusY: 6, force: 1 };
  }

  touchPoints() {
    return [...this.touches.values()].map((point) => this.touchPoint(point));
  }

  async touchDown(key, point, timestamp = undefined) {
    if (this.touches.has(key)) {
      await this.touchUp(key);
    }
    this.nextTouchId = (this.nextTouchId ?? 0) + 1;
    this.touches.set(key, { id: this.nextTouchId, x: point.x, y: point.y });
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: this.touchPoints(),
      ...(timestamp === undefined ? {} : { timestamp }),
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

  async touchUp(key, timestamp = undefined) {
    const touch = this.touches.get(key);
    if (!touch) {
      return;
    }
    this.touches.delete(key);
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [this.touchPoint(touch)],
      ...(timestamp === undefined ? {} : { timestamp }),
    });
  }

  /**
   * Lift every finger Chromium holds for this page (an empty touchEnd releases them all)
   * and forget them; the brake is re-pressed by the next `brake(true)`. On desktop, where
   * there are no fingers, it releases the held inputs instead.
   */
  async liftAllFingers() {
    if (!this.touch) {
      await this.releaseAll();
      await this.page.mouse.up().catch(() => undefined);
      return;
    }
    this.touches.clear();
    this.braking = false;
    await this.cdp
      .send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      .catch(() => undefined);
  }

  /**
   * A quick tap at a CSS point with its own finger; other held fingers stay down. The game
   * counts a tap only if the finger lifts within 250 ms of landing by the events' own
   * timestamps. Each CDP touch waits until the renderer has handled it, and a phone-sized
   * software WebGL frame on a busy machine can hold that past 250 ms, so the press would
   * read as a hold and fire nothing. Like a real touchscreen, which stamps contact times in
   * hardware, the tap carries its own timestamps: down now, up `holdMs` later.
   */
  async tapAt(key, point, holdMs = TAP_HOLD_MS) {
    const down = Date.now() / 1000;
    await this.touchDown(key, point, down);
    await this.touchUp(key, down + holdMs / 1000);
  }

  /**
   * Tap an on-screen control in flight. Playwright's `tap()` ends with an empty touchEnd,
   * which lifts every finger the harness holds (steer and brake), so taps go through here.
   */
  async tapElement(locator) {
    const box = await locator.boundingBox();
    if (!box) {
      return false;
    }
    await this.tapAt('button', { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    return true;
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

  /**
   * The first of `points` that lands on the game canvas, or the first point. A finger that
   * lands on HUD chrome (a Travel or Enter prompt, a label) never reaches the game's touch
   * handler, so a steer or tap there would silently do nothing (or press that button).
   */
  async onCanvas(points) {
    const index = await this.page
      .evaluate(
        ({ candidates, selector }) => {
          const canvas = document.querySelector(selector);
          return candidates.findIndex(
            (point) => document.elementFromPoint(point.x, point.y) === canvas
          );
        },
        { candidates: points, selector: UI.canvas }
      )
      .catch(() => -1);
    // Kept for failure reports: a finger that found no canvas is one the game ignores.
    this.lastLandingOnCanvas = index >= 0;
    return points[Math.max(0, index)];
  }

  /** Canvas point toward `world` for a landing finger, trying a few reaches. */
  async landingPoint(state, world, reachFraction) {
    const fractions = [reachFraction, reachFraction * 0.75, reachFraction * 1.3, 0.18, 0.42];
    return await this.onCanvas(fractions.map((fraction) => this.aimPoint(state, world, fraction)));
  }

  /** Steer toward a world point (pointer on desktop, held finger on phone). */
  async steerToward(state, world) {
    if (this.touch) {
      if (this.touches.has('steer') && this.steerOnCanvas === false) {
        // It landed on page chrome, which the game ignores: lift it and land again.
        await this.releaseSteer();
      }
      if (this.touches.has('steer')) {
        // The canvas captured this finger when it landed, so moving it over chrome is fine.
        await this.touchMove('steer', this.aimPoint(state, world));
      } else {
        await this.touchDown('steer', await this.landingPoint(state, world, 0.3));
        this.steerDownAt = Date.now();
        this.steerOnCanvas = this.lastLandingOnCanvas;
      }
    } else {
      const point = this.aimPoint(state, world);
      await this.page.mouse.move(point.x, point.y);
    }
  }

  /**
   * Lift the steering finger (the ship keeps its heading). A finger lifted within the
   * game's tap window (250 ms, 12 px) is a tap, which fires a stray shot, so a finger that
   * only just landed is held a little longer first.
   */
  async releaseSteer() {
    if (this.touch && this.touches.has('steer')) {
      const held = Date.now() - (this.steerDownAt ?? 0);
      if (held < STEER_TAP_GUARD_MS) {
        await sleep(STEER_TAP_GUARD_MS - held);
      }
      await this.touchUp('steer');
    }
  }

  /**
   * One ordinary shot toward `world` (or straight ahead). On phone the steering finger is
   * lifted first: a second finger on the canvas turns a tap into a beam charge. The brake
   * finger rests on its own button, which the game's canvas gestures ignore, so it stays.
   */
  async fire(state, world) {
    if (this.touch) {
      await this.releaseSteer();
      const toward = world ?? {
        x: state.ship.x + Math.cos(state.ship.angle) * 100,
        y: state.ship.y - Math.sin(state.ship.angle) * 100,
      };
      await this.tapAt('tap', await this.landingPoint(state, toward, 0.28));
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

  /** One step of the `carve` action: hold its heading now, and shoot ahead when a shot is due. */
  async carve({ headingAt, fireEveryMs }, lastShot) {
    const state = await this.state();
    if (!state?.ship) {
      return lastShot;
    }
    const heading = headingAt();
    const ahead = {
      x: state.ship.x + Math.cos(heading) * 200,
      y: state.ship.y + Math.sin(heading) * 200,
    };
    await this.brake(false);
    await this.steerToward(state, ahead);
    if (Date.now() - lastShot < fireEveryMs) {
      return lastShot;
    }
    const shotAt = Date.now();
    await this.fire(state, ahead);
    return shotAt;
  }

  /** Use the equipped ship tool (E on desktop, the ability button or own-ship tap on phone). */
  async tool() {
    if (this.touch) {
      await this.releaseSteer();
      const button = this.page.locator(UI.touchAbility);
      if (await button.isVisible().catch(() => false)) {
        await this.tapElement(button);
      } else {
        // Phones use the tool by tapping your own ship (canvas centre with today's camera),
        // within the hull's rest zone; nudge off a label that covers the exact centre.
        const state = this.lastState ?? (await this.state(0));
        const { cx, cy } = state.screen;
        const point = await this.onCanvas([
          { x: cx, y: cy },
          { x: cx + 8, y: cy },
          { x: cx - 8, y: cy },
          { x: cx, y: cy + 8 },
          { x: cx, y: cy - 8 },
        ]);
        await this.tapAt('tool', point);
      }
    } else {
      await this.page.keyboard.press('KeyE');
    }
  }

  /** Toggle Contour Lock (Shift on desktop, the Contour Lock button on phone). */
  async toggleContourLock() {
    if (this.touch) {
      await this.tapElement(this.page.locator(UI.touchContourLock));
    } else {
      await this.page.keyboard.press('ShiftLeft');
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
          await this.touchDown('brake', { x: box.x + box.width / 2, y: box.y + box.height / 2 });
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
  async flyTo(
    target,
    { arrive = 120, timeoutMs = 15_000, brakeOnArrive = true, brakeLeadFrames = 0 } = {}
  ) {
    const deadline = Date.now() + timeoutMs;
    const startedAt = Date.now();
    let firstEpoch = null;
    let seen = null;
    while (Date.now() < deadline) {
      const state = await this.state();
      if (!state) {
        await sleep(TICK_MS);
        continue;
      }
      const point = typeof target === 'function' ? target(state) : target;
      if (!point) {
        // `seen` is the last read that still held the target, for the failure report.
        return { arrived: false, state, seen, reason: 'target lost' };
      }
      seen = state;
      firstEpoch ??= state.ship.motionEpoch;
      const distance = Math.hypot(point.x - state.ship.x, point.y - state.ship.y);
      // `brakeLeadFrames` arrives early by that many frames of travel at the current speed:
      // the brake takes about a second to stop a cruising hull, and the game is only read
      // every 100-300 ms on a busy machine, so stopping "at" a rock otherwise rams it.
      const lead = Math.hypot(state.ship.vx, state.ship.vy) * brakeLeadFrames;
      if (distance <= arrive + lead) {
        if (brakeOnArrive) {
          await this.brake(true);
        }
        return { arrived: true, state, distance };
      }
      if (await this.closeStrayOverlay(state)) {
        continue;
      }
      if (state.ship.cargoHover) {
        // Cargo parked the hull on a furnace intake rim it was passing; the game lets go only
        // when the pilot steers more than 20 degrees off the nose, so turn aside once.
        const aside = state.ship.angle + Math.PI / 2;
        await this.brake(false);
        await this.steerToward(state, {
          x: state.ship.x + Math.cos(aside) * 200,
          y: state.ship.y - Math.sin(aside) * 200,
        });
      } else {
        await this.approach(state, point, distance);
      }
      await sleep(TICK_MS);
    }
    const last = this.lastState;
    const point = last && (typeof target === 'function' ? target(last) : target);
    return {
      arrived: false,
      state: last,
      reason: 'timeout',
      // Where it gave up: still far (slow or blocked) or circling just outside `arrive`.
      distance: point ? Math.round(Math.hypot(point.x - last.ship.x, point.y - last.ship.y)) : null,
      speed: last ? Number(Math.hypot(last.ship.vx, last.ship.vy).toFixed(2)) : null,
      cargoHover: last?.ship.cargoHover ?? null,
      // Server motion restarts during the attempt (see probe.mjs motionEpoch).
      motionEpochs:
        Number.isFinite(firstEpoch) && Number.isFinite(last?.ship.motionEpoch)
          ? last.ship.motionEpoch - firstEpoch
          : null,
      seconds: Math.round((Date.now() - startedAt) / 1000),
    };
  }

  /**
   * Close an overlay that holds the hull when flight wants none, as a player would with its
   * Close button. On phone the tow tool is a tap on the ship, and the game opens the tool
   * picker when a finger stays on the ship 500 ms by a real timer; a busy renderer can
   * deliver the harness's lift later than that. Returns whether one was closed.
   */
  async closeStrayOverlay(state) {
    if (!state?.ship.held) {
      return false;
    }
    const close = this.page.locator(UI.overlayClose).first();
    if (!(await close.isVisible().catch(() => false))) {
      return false;
    }
    await this.releaseSteer();
    if (this.touch) {
      await this.tapElement(close);
    } else {
      await close.click().catch(() => undefined);
    }
    this.strayOverlays = (this.strayOverlays ?? 0) + 1;
    return true;
  }

  /** What the harness believes it is holding, for step failure reports. */
  inputReport() {
    const closed = this.strayOverlays ? { strayOverlaysClosed: this.strayOverlays } : {};
    if (!this.touch) {
      return { braking: this.braking, ...closed };
    }
    return {
      ...closed,
      braking: this.braking,
      fingers: [...this.touches.keys()],
      steerOnCanvas: this.touches.has('steer') ? (this.steerOnCanvas ?? null) : null,
    };
  }

  /** Hold the brake until the ship has (nearly) stopped; returns the latest state. */
  async settle({ maxSpeed = 0.35, timeoutMs = 3000 } = {}) {
    await this.brake(true);
    const deadline = Date.now() + timeoutMs;
    let state = await this.state();
    while (state && Math.hypot(state.ship.vx, state.ship.vy) > maxSpeed && Date.now() < deadline) {
      await sleep(TICK_MS);
      state = await this.state();
    }
    return state;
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
      await this.closeStrayOverlay(state);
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
