// A co-op session: one recorded observer pilot plus wingmen, each in its own browser
// context, all joined through the real title -> ship picker -> Enter Universe flow.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser, PROFILES, runEveryNthFrame, skipDrawing } from './browser.mjs';
import { Pilot } from './pilot.mjs';
import { UI } from './probe.mjs';
import { ensureDir, log, sleep } from './util.mjs';

const WINGMAN_NAMES = ['Orion', 'Lyra', 'Draco', 'Cygnus', 'Rigel'];
/** How far from its spot a staged pilot may sit. */
const REST_REACH = 4;

const near = (a, b, within) => Math.hypot(a.x - b.x, a.y - b.y) <= within;
const spot = ({ x, y }) => `(${x.toFixed(2)}, ${y.toFixed(2)})`;

/**
 * The server puts a pilot exactly on its spot, so one it has elsewhere was moved since. Waiting
 * would not bring it back: fail now, with what it touches.
 */
function requireAtRest(asked, crew) {
  const moved = Object.entries(crew)
    .filter(([name, now]) => now !== null && !near(now, asked[name], REST_REACH))
    .map(([name, now]) => {
      const what = [...now.touching, ...(now.onRail ? ['a contour rail it is locked to'] : [])];
      return `${name} was put at ${spot(asked[name])} but moved to ${spot(now)}, touching ${what.join(' and ') || 'nothing'}`;
    });
  if (moved.length > 0) {
    throw new Error(`The staged crew did not stay put: ${moved.join('; ')}`);
  }
}

export class Session {
  /**
   * @param {object} options
   * @param {string} options.baseUrl client URL from stack.mjs
   * @param {string} [options.observerUrl] the observer's own URL, when it needs other options
   * @param {'desktop'|'wide'|'phone'} options.observerProfile
   * @param {string} options.observerKit scout | hauler
   * @param {number} options.pilots total pilots including the observer (default 3)
   * @param {string[]} options.wingmanKits kits cycled across wingmen
   * @param {string|null} options.outDir where frames/videos go (null: perf, no recording)
   * @param {boolean} options.sound enable observer sound + music
   * @param {boolean} [options.lightCrew] the wingmen's unseen pages draw nothing and run at half
   *   the display's frame rate, which leaves the machine to the observer's page
   */
  constructor(options) {
    this.options = {
      pilots: 3,
      wingmanKits: ['hauler', 'scout'],
      sound: true,
      observerName: 'Vega',
      ...options,
    };
    this.marks = [];
    this.frames = [];
    this.wingmanMode = { mode: 'follow', fire: false };
    this.stopWingmen = false;
  }

  async open() {
    const { browser, executablePath } = await launchBrowser({ headed: this.options.headed });
    this.browser = browser;
    this.executablePath = executablePath;
    const { outDir } = this.options;
    this.videoDir = outDir ? ensureDir(join(outDir, '.video-raw')) : null;
    this.observer = new Pilot({
      browser,
      profile: PROFILES[this.options.observerProfile],
      name: this.options.observerName,
      kit: this.options.observerKit,
      baseUrl: this.options.observerUrl ?? this.options.baseUrl,
      videoDir: this.videoDir,
      log,
    });
    this.wingmen = [];
    for (let index = 0; index < this.options.pilots - 1; index++) {
      this.wingmen.push(
        new Pilot({
          browser,
          profile: PROFILES.wingman,
          name: WINGMAN_NAMES[index % WINGMAN_NAMES.length],
          kit: this.options.wingmanKits[index % this.options.wingmanKits.length],
          baseUrl: this.options.baseUrl,
          log,
        })
      );
    }
    await this.observer.open();
    await Promise.all(this.wingmen.map((pilot) => pilot.open()));
    if (this.options.lightCrew) {
      for (const { context } of this.wingmen) {
        await context.addInitScript(skipDrawing);
        await context.addInitScript(runEveryNthFrame, 2);
      }
    }
    await Promise.all([this.observer, ...this.wingmen].map((pilot) => pilot.title()));
    const began = Date.now();
    await Promise.all([this.observer, ...this.wingmen].map((pilot) => pilot.page.waitForFunction(() => document.getElementById('title-stage')?.dataset.painted, null, { timeout: 400_000, polling: 500 })));
    console.log(`TITLES PAINTED after ${Date.now() - began} ms`);
    for (const pilot of [this.observer, ...this.wingmen]) pilot.page.setDefaultTimeout(180_000);
    await this.muteTitle();
    return this;
  }

  /**
   * The title plays its theme by default, and a scenario may record it long before the observer
   * joins, so whatever the run leaves off goes off as soon as the title is up.
   */
  async muteTitle() {
    const { sound, music = sound } = this.options;
    if (!sound) {
      await this.observer.setPreference(UI.soundToggle, false);
    }
    if (!music) {
      await this.observer.setPreference(UI.musicToggle, false);
    }
  }

  /**
   * Wingmen join first so the observer's arrival lands in a populated square. Thrust is
   * automatic, so a pilot about to be staged holds the brake from the moment it has control.
   * With `startWingmen` false the wingmen wait, braking, until `startWingmen()`.
   */
  async joinAll({ skipObserverFlyIn = true, flyInCaptures = [], startWingmen = true } = {}) {
    if (!this.wingmenJoined) {
      for (const wingman of this.wingmen) {
        await wingman.join({ sound: false, music: false });
        await wingman.skipFlyIn();
        if (!startWingmen) {
          await wingman.brake(true);
        }
      }
      this.wingmenJoined = true;
    }
    await this.observer.join({
      sound: this.options.sound,
      music: this.options.music ?? this.options.sound,
    });
    this.mark('observer-joined');
    if (skipObserverFlyIn) {
      await this.observer.skipFlyIn();
      if (!startWingmen) {
        await this.observer.brake(true);
      }
    } else {
      for (const capture of flyInCaptures) {
        await sleep(capture.delayMs ?? 0);
        await this.capture(capture.name);
      }
      await this.observer.waitForArrival();
    }
    await this.waitForCrew();
    if (startWingmen) {
      this.startWingmen();
    }
  }

  startWingmen() {
    this.wingmanLoops = this.wingmen.map((pilot, index) => this.runWingman(pilot, index));
  }

  /**
   * Stage the scene on the server (stage-server.mjs) and wait until every page shows it: each
   * pilot at rest where it was put, and the observer seeing the staged rocks and no others.
   * Fails at once, naming what is in the way, if a pilot cannot stay on its spot.
   * Returns what the server placed (rock ids and positions by name), which steps read.
   */
  async stage(scene, serverOrigin) {
    const crew = [this.observer, ...this.wingmen];
    const spots = [scene.observer, ...(scene.wingmen ?? [])];
    const pilots = {};
    for (const [index, pilot] of crew.entries()) {
      if (!spots[index]) {
        throw new Error(`The scene has no place for ${pilot.name}`);
      }
      await pilot.brake(true);
      pilots[pilot.name] = spots[index];
    }
    const body = JSON.stringify({
      pilots,
      rocks: scene.rocks ?? [],
      ...(scene.joinProtection === false ? { joinProtection: false } : {}),
      ...(scene.holdField === true ? { holdField: true } : {}),
      ...(scene.cargo ? { cargo: { [this.observer.name]: scene.cargo } } : {}),
      ...(scene.hulls ? { hulls: scene.hulls } : {}),
      ...(scene.satellite === true ? { satelliteFor: this.observer.name } : {}),
    });
    const post = () =>
      fetch(`${serverOrigin}/harness/stage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    // A page that stalls past the connection timeout while it loads the unstaged field drops and
    // resumes its place. Wait here until the server has every pilot connected at once; a refused
    // request leaves the sky as it was, and placing a pilot twice changes nothing.
    let response = await post();
    let placed = await response.json();
    const connectedBy = Date.now() + 90_000;
    while (
      !response.ok &&
      (placed.error ?? '').startsWith('Expected one connected pilot') &&
      Date.now() < connectedBy
    ) {
      await sleep(100);
      response = await post();
      placed = await response.json();
    }
    if (!response.ok) {
      throw new Error(`Staging failed: ${placed.error ?? response.status}`);
    }
    this.serverOrigin = serverOrigin;
    const staged = new Set(Object.values(placed.rocks).map((rock) => rock.id));
    const deadline = Date.now() + 20_000;
    while (true) {
      requireAtRest(pilots, await this.readCrew());
      const missing = await Promise.all(
        crew.map(async (pilot) => {
          const state = await pilot.state(900);
          if (!state?.ship) {
            return `${pilot.name}'s page has no ship`;
          }
          if (!near(state.ship, pilots[pilot.name], REST_REACH)) {
            return `${pilot.name}'s page has it at ${spot(state.ship)}, not ${spot(pilots[pilot.name])}`;
          }
          if (pilot !== this.observer) {
            return null;
          }
          // The page reads rocks out to 900 here; it holds every staged one in that circle
          // and nothing else, once the stage's removals and insertions have arrived.
          const seen = new Set(state.rocks.map((rock) => rock.id));
          const late = Object.values(placed.rocks)
            .filter((rock) => near(rock, state.ship, 880) && !seen.has(rock.id))
            .map((rock) => rock.id);
          const extra = [...seen].filter((id) => !staged.has(id));
          return late.length + extra.length === 0
            ? null
            : `${pilot.name}'s page lacks rocks [${late}] and still has [${extra}]`;
        })
      );
      const waiting = missing.filter((reason) => reason !== null);
      if (waiting.length === 0) {
        break;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for the staged scene: ${waiting.join('; ')}`);
      }
      await sleep(150);
    }
    this.placed = placed;
    return placed;
  }

  /** Where the server has each pilot now (stage-server.mjs); a dropped page's pilot is null. */
  async readCrew() {
    const response = await fetch(`${this.serverOrigin}/harness/crew`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pilots: [this.observer, ...this.wingmen].map(({ name }) => name),
      }),
    });
    const crew = await response.json();
    if (!response.ok) {
      throw new Error(`The stage server could not read the crew: ${crew.error}`);
    }
    return crew;
  }

  /**
   * Watch the braking crew of a staged scene until every pilot has been out of spawn protection,
   * which lets a hull pass through rocks, for two seconds. Returns where each was asked to be and
   * where it is, on the server (`got`) and on its own page (`shown`); fails as `stage` does.
   */
  async watchRest(scene) {
    const crew = [this.observer, ...this.wingmen];
    const spots = [scene.observer, ...(scene.wingmen ?? [])];
    const asked = Object.fromEntries(crew.map((pilot, index) => [pilot.name, spots[index]]));
    const deadline = Date.now() + 30_000;
    let server = await this.readCrew();
    let quietSince = Date.now();
    while (Date.now() - quietSince < 2000) {
      if (Date.now() >= deadline) {
        throw new Error(
          `The crew never stayed connected and unprotected: ${JSON.stringify(server)}`
        );
      }
      await sleep(100);
      server = await this.readCrew();
      requireAtRest(asked, server);
      if (Object.values(server).some((pilot) => pilot === null || pilot.protectedFrames > 0)) {
        quietSince = Date.now();
      }
    }
    return await Promise.all(
      crew.map(async ({ name }, index) => {
        const { ship } = await crew[index].state(0);
        const { x, y, kit } = server[name];
        return {
          pilot: name,
          kit,
          asked: asked[name],
          got: { x, y },
          shown: { x: ship.x, y: ship.y },
        };
      })
    );
  }

  /** Until every pilot sees every other pilot (sync sanity check). */
  async waitForCrew(timeoutMs = 20_000) {
    const want = this.options.pilots;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const states = await Promise.all(
        [this.observer, ...this.wingmen].map((pilot) => pilot.state(0))
      );
      if (states.every((state) => state && state.players.length >= want)) {
        return true;
      }
      await sleep(250);
    }
    log(`warning: not every pilot sees ${want} pilots after ${timeoutMs} ms`);
    return false;
  }

  setWingmen(mode) {
    this.wingmanMode = { ...this.wingmanMode, ...mode };
  }

  async runWingman(pilot, index) {
    // Abreast of the leader, alternating sides, a little ahead of where it is heading:
    // every hull has the same cruise speed, so a slot behind would never be reached.
    const side = index % 2 === 0 ? 1 : -1;
    const rank = 1 + Math.floor(index / 2) * 0.6;
    let lastHeading = Math.PI / 2;
    let lastShot = 0;
    while (!this.stopWingmen) {
      try {
        const state = await pilot.state(450);
        const { mode, fire } = this.wingmanMode;
        if (state && mode === 'hold') {
          lastShot = await this.holdAndFire(pilot, state, index, lastShot);
          await sleep(110);
          continue;
        }
        if (state && mode === 'carve') {
          lastShot = await pilot.carve(this.wingmanMode.carve, lastShot);
          await sleep(16);
          continue;
        }
        const leader = state?.players.find((player) => player.name === this.options.observerName);
        if (state && leader && mode === 'orbit' && this.wingmanMode.orbit) {
          await this.orbitInTrail(pilot, state, leader, index);
          const target = state.rocks.find((rock) => rock.distance < 320);
          if (fire && target && Date.now() - lastShot > 650) {
            lastShot = Date.now();
            await pilot.fire(state, target);
          }
          await sleep(110);
          continue;
        }
        if (!(state && leader) || mode === 'idle') {
          await pilot.brake(true);
          await sleep(200);
          continue;
        }
        const distance = PROFILES[this.options.observerProfile].followDistance;
        const speed = Math.hypot(leader.vx, leader.vy);
        if (speed > 0.3) {
          lastHeading = Math.atan2(leader.vy, leader.vx);
        }
        // `spread` (optional, per wingman index) holds a wingman that many slots further out,
        // so a scenario can split the crew and show partner markers and ranges.
        const spread = this.wingmanMode.spread?.[index] ?? 1;
        const slotAngle = lastHeading + side * 1.35;
        const slot = {
          x: leader.x + Math.cos(slotAngle) * distance * rank * spread + leader.vx * 20,
          y: leader.y + Math.sin(slotAngle) * distance * rank * spread + leader.vy * 20,
        };
        const gap = Math.hypot(slot.x - state.ship.x, slot.y - state.ship.y);
        if (gap < 50) {
          await pilot.brake(true);
          await pilot.steerToward(state, leader);
        } else {
          await pilot.approach(state, slot, gap);
        }
        const target = state.rocks.find((rock) => rock.distance < 320);
        if (fire && target && Date.now() - lastShot > 650) {
          lastShot = Date.now();
          await pilot.fire(state, target);
        }
      } catch (error) {
        if (this.stopWingmen) {
          break;
        }
        log(`wingman ${pilot.name}: ${error.message}`);
      }
      await sleep(110);
    }
  }

  /**
   * `orbit`: fly the circle the observer's `cruise` is carving, in trail behind it, so a
   * circling crew stays a formation on screen (a slot abreast of a circling leader lies on a
   * wider circle, which the shared cruise speed can never hold). Wingman `index` keeps
   * `lag * (index + 1)` radians of arc behind the observer: when it falls behind it cuts
   * inside the circle to gain angle, and when it runs ahead it brakes.
   */
  async orbitInTrail(pilot, state, leader, index) {
    const { centre, radius, clockwise } = this.wingmanMode.orbit;
    const turn = clockwise === false ? -1 : 1;
    const lag = (this.wingmanMode.lag ?? 0.85) * (index + 1);
    const bearingOf = (point) => Math.atan2(point.y - centre.y, point.x - centre.x);
    const mine = bearingOf(state.ship);
    const wanted = bearingOf(leader) - turn * lag;
    const behind = Math.atan2(Math.sin(wanted - mine), Math.cos(wanted - mine)) * turn;
    await pilot.brake(behind < -0.12);
    const lane = radius - Math.min(Math.max(behind, 0) * 90, radius * 0.45);
    const ahead = mine + turn * 0.55;
    await pilot.steerToward(state, {
      x: centre.x + Math.cos(ahead) * lane,
      y: centre.y + Math.sin(ahead) * lane,
    });
  }

  /**
   * `hold`: stay braked where the scene put this wingman and, with `fire`, work the rock the
   * scenario assigned it (`targets[index]`, a staged rock's name): turn onto it, then fire.
   */
  async holdAndFire(pilot, state, index, lastShot) {
    await pilot.brake(true);
    const name = this.wingmanMode.targets?.[index];
    const id = name ? this.placed?.rocks[name]?.id : undefined;
    const target = id ? state.rocks.find((rock) => rock.id === id) : undefined;
    if (!target) {
      if (name && pilot.mining === name) {
        // It had the rock in view and lost it, so this wingman sits idle from here on.
        pilot.mining = undefined;
        pilot.errors.push(`${name}, the rock ${pilot.name} was mining, is gone`);
        log(pilot.errors.at(-1));
      }
      return lastShot;
    }
    pilot.mining = name;
    if (Math.abs(pilot.headingError(state, target)) > 0.08) {
      await pilot.steerToward(state, target);
      return lastShot;
    }
    if (this.wingmanMode.fire && Date.now() - lastShot > 650) {
      await pilot.fire(state, target);
      return Date.now();
    }
    return lastShot;
  }

  mark(name, extra = {}) {
    const entry = { name, epoch: Date.now(), ...extra };
    this.marks.push(entry);
    return entry;
  }

  /** Clean frame of the observer page (viewport only; headless has no browser chrome). */
  async capture(name, { format = this.options.imageFormat ?? 'jpeg' } = {}) {
    const framesDir = ensureDir(join(this.options.outDir, 'frames'));
    const state = await this.observer.state(0).catch(() => null);
    const file = join(
      framesDir,
      `${this.options.prefix}${name}.${format === 'png' ? 'png' : 'jpg'}`
    );
    const epoch = Date.now();
    await this.observer.page.screenshot({
      path: file,
      type: format === 'png' ? 'png' : 'jpeg',
      ...(format === 'png' ? {} : { quality: 90 }),
      animations: 'allow',
      caret: 'hide',
    });
    const crew = new Set([this.observer.name, ...this.wingmen.map((pilot) => pilot.name)]);
    const visible = state
      ? state.players.filter(
          (player) =>
            Math.abs(player.x - state.ship.x) < state.screen.w / 2 &&
            Math.abs(player.y - state.ship.y) < state.screen.h / 2
        )
      : null;
    // Crew = harness pilots; server AI Workers also count as ships on screen.
    const onScreen = visible ? visible.filter((player) => crew.has(player.name)).length : null;
    const frame = {
      name,
      file,
      epoch,
      pilotsOnScreen: onScreen,
      shipsOnScreen: visible?.length ?? null,
      pilotsConnected: state
        ? state.players.filter((player) => crew.has(player.name)).length
        : null,
    };
    this.frames.push(frame);
    log(`frame ${name} (pilots on screen: ${onScreen ?? 'n/a'})`);
    return frame;
  }

  /** Stop loops, pull the observer's audio and cue log, close contexts; return raw media. */
  async close() {
    this.stopWingmen = true;
    await Promise.allSettled(this.wingmanLoops ?? []);
    let audio = { results: [], errors: ['not collected'] };
    let cues = null;
    let video = null;
    try {
      if (this.observer?.page) {
        audio = await this.observer.page.evaluate(() => window.__harnessAudio.stop());
      }
    } catch (error) {
      audio = {
        results: [],
        errors: [error instanceof Error ? error.message : 'audio pull failed'],
      };
    }
    try {
      if (this.observer?.page) {
        cues = await this.observer.page.evaluate(() => {
          const cueState = window.__harnessCues;
          return cueState
            ? {
                cues: cueState.cues,
                errors: cueState.errors,
                dropped: cueState.dropped,
                latency: cueState.latency,
              }
            : null;
        });
      }
    } catch (error) {
      cues = { cues: [], errors: [error instanceof Error ? error.message : 'cue pull failed'] };
    }
    const errors = {};
    for (const pilot of [this.observer, ...(this.wingmen ?? [])].filter(Boolean)) {
      errors[pilot.name] = pilot.errors;
    }
    try {
      if (this.observer?.page) {
        video = await this.observer.close();
      }
    } catch (error) {
      errors.close = error instanceof Error ? error.message : 'close failed';
    }
    await Promise.allSettled(
      (this.wingmen ?? []).filter((pilot) => pilot.page).map((pilot) => pilot.close())
    );
    await this.browser?.close().catch(() => undefined);
    return { video, videoStartEpoch: this.observer?.videoStartEpoch, audio, cues, errors };
  }

  writeJson(file, data) {
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  }
}
