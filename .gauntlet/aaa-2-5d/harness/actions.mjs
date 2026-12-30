// Step implementations for scenarios.mjs. Each action is `async (ctx, step) => result`.
// ctx: { session, observer, memo, capture(name), mark(name), log }.
// Add a new action here when a mechanic changes; scenarios reference actions by name.
import { UI, WORLD } from './probe.mjs';
import { sleep } from './util.mjs';

const TICK_MS = 80;
/** Town Square's action prompt on touch screens ("Enter"). */
const ENTER_LABEL = /^Enter/u;

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function rockById(state, id) {
  return state?.rocks.find((rock) => rock.id === id) ?? null;
}

/** The id of the scene's rock `name`; a scenario that names a rock its scene lacks is a bug. */
function stagedRockId(ctx, name) {
  const id = ctx.stage?.rocks?.[name]?.id;
  if (!id) {
    throw new Error(`The staged scene has no rock named ${name}`);
  }
  return id;
}

/** Run `captures` entries `{ atMs, name }` relative to now while `body` runs. */
function scheduleCaptures(ctx, captures = [], { background = false } = {}) {
  const started = Date.now();
  const pending = [...captures].sort((a, b) => a.atMs - b.atMs);
  const taking = [];
  const due = async () => {
    while (pending.length > 0 && Date.now() - started >= pending[0].atMs) {
      const shot = ctx.capture(pending.shift().name);
      if (background) {
        taking.push(shot);
      } else {
        await shot;
      }
    }
  };
  // With `background`, a due frame is taken while the step keeps flying (a screenshot of a
  // slow page can take seconds, and a pilot whose steering waits on it flies straight);
  // `settle` waits for every frame started.
  due.settle = async () => {
    await due();
    await Promise.all(taking);
  };
  return due;
}

async function captureIf(ctx, name) {
  if (name) {
    await ctx.capture(name);
  }
}

/** Surface gap (world units) within which a thrown tow cable reliably reaches a rock. */
const TOW_REACH = 220;
/** Largest nose error (rad) at which the miner fires (less for a small or far rock). */
const MINE_AIM_TOLERANCE = 0.12;
/** Bolts without any damage to the rock before the miner suspects its input. */
const MINE_UNLANDED_BOLTS = 12;
/** Nose error (rad) a hauler turns to before a straight haul, so the cargo trails on its line. */
const HAUL_AIM_TOLERANCE = 0.02;

/** How long a tool tap may take to show on the page before it counts as not taken. */
const TOOL_TAP_EVIDENCE_MS = 2000;

/**
 * Use the tow tool once and read what happened. A tap the game did not take (no cooldown,
 * no line after TOOL_TAP_EVIDENCE_MS) is retried once. A second tap while a line is out
 * recalls it, and a taken tap's cooldown (three seconds) outlasts that wait, so a slow page
 * never turns one throw into a throw and a recall. A line that reels in unlatched is a miss.
 */
async function throwTowCable(observer, rockId) {
  for (let tap = 0; tap < 2; tap++) {
    await observer.tool();
    const started = Date.now();
    let launched = false;
    while (Date.now() - started < 4000) {
      const state = await observer.state();
      if (state?.ship.towId) {
        return {
          result: state.ship.towId === rockId ? 'latched' : 'latched a neighbour',
          towId: state.ship.towId,
          state,
        };
      }
      if (state?.ship.toolFlight === 'reeling') {
        return { result: 'missed' };
      }
      if (state?.ship.toolFlight || state?.ship.toolCooldown > 0) {
        launched = true;
      } else if (launched) {
        return { result: 'missed' };
      } else if (Date.now() - started > TOOL_TAP_EVIDENCE_MS) {
        break;
      }
      await sleep(50);
    }
    if (launched) {
      return { result: 'missed' };
    }
  }
  return { result: 'tool did not fire' };
}

/**
 * Counts the server's motion restarts from a read of the ship on. The server starts a new
 * motion epoch when it moves the hull itself (a respawn, a furnace transit, a blow the page
 * never saw, a refused pose) and the page takes up its pose. An honest flight needs almost none,
 * so a step that times out reports the count: many mean the server is fighting the pilot, a
 * game fault and not a harness steering fault.
 */
function motionRestarts(first) {
  const from = first?.ship.motionEpoch;
  return (last) => {
    const to = last?.ship.motionEpoch;
    return Number.isFinite(from) && Number.isFinite(to) ? to - from : null;
  };
}

function restartsNote(restarts) {
  return restarts > 60
    ? `; the server restarted the ship's motion ${restarts} times (the server kept taking the hull)`
    : '';
}

/**
 * Turn in place (braking) until the nose is on `point`, then haul toward it: a hauler whose
 * cargo lies straight behind it pulls the cargo along the same straight line.
 */
async function lineUp(observer, point) {
  const aimed = await observer.faceToward(point, {
    tolerance: HAUL_AIM_TOLERANCE,
    timeoutMs: 4000,
  });
  await observer.brake(false);
  return aimed;
}

/** A point `reach` beyond `to` on the line from `from` through `to`. */
function beyond(from, to, reach) {
  const length = Math.max(distance(from, to), 1e-6);
  return {
    x: to.x + ((to.x - from.x) / length) * reach,
    y: to.y + ((to.y - from.y) / length) * reach,
  };
}

/**
 * Wait until the hangar stage has drawn a frame since the last press and every part, the camera
 * and the seat effects are at rest (`data-motion`); a build without the attribute passes at once.
 */
async function hangarStill(page) {
  // The page only notes the frames; waiting for them inside the page would stop a stepped clock.
  await page.evaluate(() => {
    window.__hangarDrawn = false;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        window.__hangarDrawn = true;
      })
    );
  });
  await page.waitForFunction(
    () =>
      window.__hangarDrawn &&
      (document.querySelector('.hangar-stage')?.dataset.motion ?? 'still') === 'still',
    undefined,
    { timeout: 60_000 }
  );
}

export const actions = {
  async wait(_ctx, step) {
    await sleep(step.ms ?? 1000);
  },

  async capture(ctx, step) {
    if (step.delayMs) {
      await sleep(step.delayMs);
    }
    await ctx.capture(step.name);
  },

  /** The observer's page at each of `sizes` ([name, width, height]), captured once it has settled. */
  async resize(ctx, step) {
    for (const [name, width, height] of step.sizes) {
      await ctx.observer.page.setViewportSize({ width, height });
      await sleep(step.settleMs ?? 700);
      await ctx.capture(name);
    }
    return { sizes: step.sizes.length };
  },

  mark(ctx, step) {
    ctx.mark(step.name);
    return Promise.resolve();
  },

  /** Open the universe map from the radar (a click, or a held finger on a phone) and capture it. */
  async universeMap(ctx, step) {
    const observer = ctx.observer;
    await observer.brake(true);
    const box = await observer.page.locator('#universe-map-toggle').boundingBox();
    if (!box) {
      return { achieved: false, reason: 'the radar has no on-screen box' };
    }
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const map = observer.page.locator('#universe-map-dialog');
    const opened = () => map.waitFor({ state: 'visible', timeout: step.timeoutMs ?? 20_000 });
    if (observer.profile.touch) {
      // Hold until the map shows: on a slow page a timed hold can lift before the radar counts it.
      await observer.touchDown('map', at);
      try {
        await opened();
      } finally {
        await observer.touchUp('map');
      }
    } else {
      await observer.page.mouse.click(at.x, at.y);
      await opened();
    }
    await sleep(step.settleMs ?? 900);
    await captureIf(ctx, step.capture);
    return {};
  },

  async selectShip(ctx, step) {
    await ctx.observer.selectShip(step.kit);
    await sleep(step.settleMs ?? 400);
  },

  /** Join wingmen (if not yet) and the observer through the real flow. */
  async joinCrew(ctx, step) {
    await ctx.session.joinAll({
      skipObserverFlyIn: step.skipFlyIn !== false,
      flyInCaptures: step.flyInCaptures ?? [],
    });
  },

  wingmen(ctx, step) {
    for (const name of step.targets ?? []) {
      stagedRockId(ctx, name);
    }
    ctx.session.setWingmen({
      mode: step.mode ?? 'follow',
      fire: step.fire === true,
      spread: step.spread ?? null,
      targets: step.targets ?? null,
      lag: step.lag ?? null,
    });
    return Promise.resolve();
  },

  /** Wait until spawn protection has ended (blinking hull, three seconds after joining). */
  async waitVulnerable(ctx, step) {
    const vulnerable = await ctx.observer
      .waitFor(
        (state) => state?.ship && !state.ship.blinking,
        step.timeoutMs ?? 15_000,
        'vulnerable'
      )
      .then(() => true)
      .catch(() => false);
    return vulnerable ? {} : { achieved: false, reason: 'spawn protection never ended' };
  },

  /**
   * Sit still until the HUD calls a crash (`UI.incoming`), hold for `holdMs` so the whole warning
   * shows, then fly square to where it comes from, on whichever side the ship already faces, until
   * it has gone by, and settle; `times` over.
   * Captures: `warned` as the call opens, `late` just before the turn, `dodged` after it.
   */
  async dodge(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const points = [
      'east',
      'south-east',
      'south',
      'south-west',
      'west',
      'north-west',
      'north',
      'north-east',
    ];
    const from = async () => {
      const words = await observer.page.locator(UI.incoming).textContent({ timeout: 1000 });
      return points.indexOf(/from the ([a-z-]+)/u.exec(words ?? '')?.[1] ?? '');
    };
    let dodged = 0;
    const deadline = Date.now() + (step.timeoutMs ?? 25_000);
    while (dodged < (step.times ?? 1) && Date.now() < deadline) {
      await observer.brake(true);
      let point = -1;
      while (point < 0 && Date.now() < deadline) {
        point = await from().catch(() => -1);
        await sleep(TICK_MS);
      }
      if (point < 0) {
        break;
      }
      const first = dodged === 0;
      await captureIf(ctx, first ? captures.warned : undefined);
      await sleep(step.holdMs ?? 1300);
      await captureIf(ctx, first ? captures.late : undefined);
      const line = (point * Math.PI) / 4;
      const { angle } = (await observer.state()).ship;
      const faced = Math.cos(angle) * -Math.sin(line) - Math.sin(angle) * Math.cos(line);
      const away = line + (faced < 0 ? -1 : 1) * (Math.PI / 2);
      await observer.brake(false);
      const end = Date.now() + (step.flyMs ?? 1900);
      while (Date.now() < end) {
        const state = await observer.state();
        await observer.steerToward(state, {
          x: state.ship.x + Math.cos(away) * 400,
          y: state.ship.y + Math.sin(away) * 400,
        });
        await sleep(TICK_MS);
      }
      await captureIf(ctx, first ? captures.dodged : undefined);
      dodged++;
    }
    await observer.brake(false);
    const health = (await observer.state()).ship.health;
    return dodged > 0 ? { dodged, health } : { achieved: false, reason: 'no crash was called' };
  },

  /**
   * Circle the crew, who stay put (`wingmen` mode `hold`), until a hazard has downed one of
   * them, then stop beside the wreck and hold the revive key until they are up. Captures: `offer`
   * as the key appears, `reviving` half way through the hold, `revived` after it.
   */
  async rescue(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const crew = ctx.session.wingmen;
    const shown = (pilot, selector) =>
      pilot.page.evaluate((at) => document.querySelector(at) !== null, selector);
    const deadline = Date.now() + (step.timeoutMs ?? 30_000);
    const wreck = async () => {
      for (const pilot of crew) {
        if (await shown(pilot, UI.downed)) {
          return pilot;
        }
      }
      return null;
    };
    await observer.brake(false);
    let at = (await crew[0].state()).ship;
    let mate = await wreck();
    while (Date.now() < deadline && mate === null) {
      const state = await observer.state();
      const ahead = Math.atan2(state.ship.y - at.y, state.ship.x - at.x) + 0.55;
      await observer.steerToward(state, {
        x: at.x + Math.cos(ahead) * 300,
        y: at.y + Math.sin(ahead) * 300,
      });
      await sleep(TICK_MS);
      mate = await wreck();
    }
    if (mate === null) {
      return { achieved: false, reason: 'nobody was downed' };
    }
    at = (await mate.state()).ship;
    while (Date.now() < deadline && !(await shown(observer, UI.revive))) {
      const state = await observer.state();
      const near = Math.hypot(state.ship.x - at.x, state.ship.y - at.y) < 75;
      await observer.brake(near);
      if (!near) {
        await observer.steerToward(state, at);
      }
      await sleep(TICK_MS);
    }
    await observer.brake(true);
    await sleep(700);
    const box = (await shown(observer, UI.revive))
      ? await observer.page.locator(UI.revive).boundingBox()
      : null;
    if (!box) {
      return { achieved: false, reason: 'no revive key was offered' };
    }
    await captureIf(ctx, captures.offer);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if (observer.touch) {
      await observer.touchDown('button', point);
    } else {
      await observer.page.mouse.move(point.x, point.y);
      await observer.page.mouse.down();
    }
    await sleep(1500);
    await captureIf(ctx, captures.reviving);
    await sleep(1900);
    await (observer.touch ? observer.touchUp('button') : observer.page.mouse.up());
    await captureIf(ctx, captures.revived);
    await observer.brake(false);
    return { revived: !(await shown(mate, UI.downed)) };
  },

  /** Destroy wingman `pilot`'s ship by one blow (stage-server.mjs), while everyone flies on. */
  async wreck(ctx, step) {
    const response = await fetch(`${ctx.session.serverOrigin}/harness/wreck`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pilot: step.pilot }),
    });
    const { error } = await response.json();
    if (!response.ok) {
      return { achieved: false, reason: error ?? `status ${response.status}` };
    }
    await captureIf(ctx, step.capture);
    return { wrecked: step.pilot };
  },

  /** Sit still in a hazard until it downs the observer. Captures: `downed`, then `waiting`. */
  async goDown(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    await observer.brake(true);
    const deadline = Date.now() + (step.timeoutMs ?? 40_000);
    const down = () =>
      observer.page.evaluate((at) => document.querySelector(at) !== null, UI.downed);
    while (Date.now() < deadline && !(await down())) {
      await sleep(TICK_MS);
    }
    const downed = await down();
    await sleep(500);
    await captureIf(ctx, captures.downed);
    await sleep(2500);
    await captureIf(ctx, captures.waiting);
    return downed ? { downed } : { achieved: false, reason: 'the observer was never downed' };
  },

  /** One press of Contour Lock, whatever comes of it, then timed captures counted from the press. */
  async lockPress(ctx, step) {
    await ctx.observer.toggleContourLock();
    const due = scheduleCaptures(ctx, step.captures, { background: true });
    const end = Date.now() + (step.ms ?? 1000);
    while (Date.now() < end) {
      await due();
      await sleep(TICK_MS);
    }
    await due.settle();
    return { locked: (await ctx.observer.state()).ship.contourLock != null };
  },

  /** Free flight around a centre (self start or Town Square), with timed captures. */
  async cruise(ctx, step) {
    const observer = ctx.observer;
    const first = await observer.state();
    const centre =
      step.center === 'town'
        ? WORLD.townSquare
        : { x: first.ship.x + (step.offsetX ?? 0), y: first.ship.y + (step.offsetY ?? 260) };
    const radius = step.radius ?? 260;
    // Wingmen in `orbit` mode fly this same circle in trail behind the observer.
    ctx.session.setWingmen({ orbit: { centre, radius, clockwise: step.clockwise !== false } });
    const due = scheduleCaptures(ctx, step.captures, { background: true });
    const end = Date.now() + (step.ms ?? 8000);
    await observer.brake(false);
    let lastShot = 0;
    while (Date.now() < end) {
      const state = await observer.state();
      const bearing = Math.atan2(state.ship.y - centre.y, state.ship.x - centre.x);
      const ahead = bearing + (step.clockwise === false ? -0.55 : 0.55);
      await observer.steerToward(state, {
        x: centre.x + Math.cos(ahead) * radius,
        y: centre.y + Math.sin(ahead) * radius,
      });
      if (step.fire && Date.now() - lastShot > 500) {
        const rock = state.rocks.find((candidate) => candidate.distance < 300);
        if (rock) {
          lastShot = Date.now();
          await observer.fire(state, rock);
        }
      }
      await due();
      await sleep(TICK_MS);
    }
    await due.settle();
    return { centre };
  },

  /**
   * Fly straight toward `toward` ({ dx, dy } from where the ship is) at one speed after another:
   * `phases` is [{ speed, ms }], in world units per frame, held under cruise by tapping the brake.
   */
  async paces(ctx, step) {
    const observer = ctx.observer;
    const first = await observer.state();
    const target = { x: first.ship.x + step.toward.dx, y: first.ship.y + step.toward.dy };
    const due = scheduleCaptures(ctx, step.captures, { background: true });
    for (const { speed, ms } of step.phases) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const state = await observer.state();
        await observer.steerToward(state, target);
        await observer.brake(Math.hypot(state.ship.vx, state.ship.vy) > speed);
        await due();
        await sleep(TICK_MS);
      }
    }
    await observer.brake(false);
    await due.settle();
    return {};
  },

  /**
   * Hard turns the way a player's mouse or thumb flies them: the heading sweeps smoothly through
   * `turns` ([milliseconds, degrees per second] each), firing straight
   * ahead every `fireEveryMs`. Nobody aims aside to shoot, so every turn is one turn and its roll
   * and exhaust show whole. Wingmen fly the same headings, so the crew turns as one.
   */
  async carve(ctx, step) {
    const start = Date.now();
    const headingAt = () => {
      let left = Date.now() - start;
      // Along the scene's long side: east on desktop, north on phone.
      let heading = ctx.observer.touch ? -90 : 0;
      for (const [ms, rate] of step.turns) {
        heading += (Math.min(Math.max(left, 0), ms) / 1000) * rate;
        left -= ms;
      }
      return (heading * Math.PI) / 180;
    };
    const carve = { headingAt, fireEveryMs: step.fireEveryMs ?? 450 };
    ctx.session.setWingmen({ mode: 'carve', carve });
    const due = scheduleCaptures(ctx, step.captures, { background: true });
    const end = start + step.turns.reduce((total, [ms]) => total + ms, 0);
    let lastShot = start;
    while (Date.now() < end) {
      lastShot = await ctx.observer.carve(carve, lastShot);
      await due();
      await sleep(16);
    }
    await due.settle();
    return {};
  },

  /**
   * Cruise, catch a contour with Contour Lock, ride it, then let go. Captures: `approach`
   * (cruising before the lock), `locked` (as soon as the lock lands), `ride` (timed list
   * after the lock) and `release` (just after letting go). Lock is retried every 350 ms
   * while orbiting until a contour is within capture reach (and, with `clearOfRocks`, no rock
   * rim is that close to the ship). With `toward: { dx, dy }` the ship flies straight at that
   * offset from where it starts instead of orbiting, so a scene staged beside a long rail
   * approaches, locks and rides along it. With `flyOn` it leaves the rail the way it was going
   * instead of turning straight back to that heading.
   */
  async contourRide(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const first = await observer.state();
    const centre = {
      x: first.ship.x + (step.offsetX ?? 0),
      y: first.ship.y + (step.offsetY ?? 260),
    };
    const radius = step.radius ?? 320;
    const heading = step.toward
      ? { x: first.ship.x + step.toward.dx, y: first.ship.y + step.toward.dy }
      : null;
    const orbit = async () => {
      const state = await observer.state();
      if (heading) {
        await observer.steerToward(state, heading);
        return state;
      }
      const bearing = Math.atan2(state.ship.y - centre.y, state.ship.x - centre.x);
      await observer.steerToward(state, {
        x: centre.x + Math.cos(bearing + 0.55) * radius,
        y: centre.y + Math.sin(bearing + 0.55) * radius,
      });
      return state;
    };
    await observer.brake(false);
    const approachUntil = Date.now() + (step.approachMs ?? 2500);
    while (Date.now() < approachUntil) {
      await orbit();
      await sleep(TICK_MS);
    }
    await captureIf(ctx, captures.approach);
    const deadline = Date.now() + (step.timeoutMs ?? 45_000);
    let attempts = 0;
    let locked = false;
    let crowdedTicks = 0;
    // `clearOfRocks`: only try to lock with every rock's rim at least this far away, so asteroid
    // contact (which releases the lock) does not end the ride before the `locked` frame.
    const crowded = (state) =>
      step.clearOfRocks != null &&
      state.rocks.some((rock) => rock.distance < rock.r + step.clearOfRocks);
    while (!locked && Date.now() < deadline) {
      if (crowded(await orbit())) {
        crowdedTicks += 1;
        await sleep(TICK_MS);
        continue;
      }
      await observer.toggleContourLock();
      attempts += 1;
      await sleep(60);
      locked = (await observer.state())?.ship.contourLock != null;
      if (!locked) {
        await sleep(290);
      }
    }
    if (!locked) {
      return {
        achieved: false,
        reason: `no contour caught after ${attempts} lock attempts (${crowdedTicks} ticks too near a rock)`,
      };
    }
    await captureIf(ctx, captures.locked);
    const due = scheduleCaptures(ctx, captures.ride ?? []);
    const rideUntil = Date.now() + (step.rideMs ?? 4000);
    let held = true;
    let relocks = 0;
    let lastRelock = 0;
    while (Date.now() < rideUntil) {
      const riding = (await observer.state())?.ship.contourLock != null;
      held &&= riding;
      // A rail can end (flat ground, a collision): catch the next contour, as a player would.
      if (!riding && Date.now() - lastRelock > 350) {
        lastRelock = Date.now();
        relocks += 1;
        await orbit();
        await observer.toggleContourLock();
      }
      // A ride frame that comes due while the lock is down waits for the relock, so every
      // ride frame shows a ride; any still pending when the ride ends are taken after it.
      if (riding) {
        await due();
      }
      await sleep(TICK_MS);
    }
    await due();
    const leaving = (await observer.state())?.ship;
    await observer.toggleContourLock();
    await sleep(step.releaseCaptureMs ?? 120);
    await captureIf(ctx, captures.release);
    const coastUntil = Date.now() + (step.coastMs ?? 1200);
    while (Date.now() < coastUntil) {
      if (step.flyOn && leaving) {
        await observer.steerToward(await observer.state(), {
          x: leaving.x + leaving.vx * 1000,
          y: leaving.y + leaving.vy * 1000,
        });
      } else {
        await orbit();
      }
      await sleep(TICK_MS);
    }
    return { achieved: true, attempts, heldWholeRide: held, relocks };
  },

  /** Fly to `target`, or to the point `offset(profile)` ({ x, y }) away from it. */
  async flyTo(ctx, step) {
    const place =
      step.target === 'town'
        ? WORLD.townSquare
        : step.target === 'roly-poly'
          ? ctx.stage.rolyPolys[0]
          : step.target;
    const offset = step.offset?.(ctx.observer.profile) ?? { x: 0, y: 0 };
    const target = { x: place.x + offset.x, y: place.y + offset.y };
    const result = await ctx.observer.flyTo(target, {
      arrive: step.arrive ?? 140,
      timeoutMs: step.timeoutMs ?? 20_000,
      brakeOnArrive: step.brake !== false,
    });
    await captureIf(ctx, step.capture);
    return { arrived: result.arrived };
  },

  /** The Scout's Mineral Scan, by its key or a phone's button. */
  async scan({ observer }) {
    await (observer.touch ? observer.press(UI.touchAbility) : observer.page.keyboard.press('KeyE'));
  },

  /**
   * Shoot the staged rock `rock` until it breaks. Captures: approach, hit (first bolt), break,
   * after. The miner starts at rest inside shooting range, facing nowhere in particular: it
   * turns onto the rock and fires, re-closing only if the bolts push the rock out of range.
   */
  async mine(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const rockId = stagedRockId(ctx, step.rock);
    const standoff = observer.profile.standoff;
    const deadline = Date.now() + (step.timeoutMs ?? 45_000);
    const first = await observer.state();
    const rock = rockById(first, rockId);
    if (!rock) {
      return { achieved: false, reason: `the staged rock ${step.rock} is not in view` };
    }
    const startHealth = rock.health;
    await captureIf(ctx, captures.approach);
    const damageCaptured = new Set();
    let shots = 0;
    let lastShot = 0;
    let landed = { health: rock.health, shots: 0 };
    let reset = false;
    while (Date.now() < deadline) {
      const current = await observer.state();
      const target = rockById(current, rockId);
      if (!target) {
        if (shots === 0) {
          return { achieved: false, reason: 'the rock broke before the first bolt' };
        }
        // The rock holds still for a moment before it bursts; wait that out to picture the burst.
        await sleep(step.breakDelayMs ?? 0);
        await captureIf(ctx, captures.break);
        await sleep(step.afterMs ?? 450);
        await captureIf(ctx, captures.after);
        return {
          achieved: true,
          shots,
          rock: { r: rock.r, material: rock.material, startHealth },
        };
      }
      if (target.distance > target.r + standoff + 90) {
        await observer.flyTo((s) => rockById(s, rockId), {
          arrive: target.r + standoff,
          timeoutMs: 6000,
        });
        continue;
      }
      if (target.health < landed.health) {
        // `hitWhenLanded`: the `hit` frame waits for the first bolt's damage to reach the page,
        // so it shows the struck rock's flash rather than the bolt in flight.
        if (step.hitWhenLanded && landed.health === startHealth) {
          await captureIf(ctx, captures.hit);
        }
        landed = { health: target.health, shots };
        // Optional damage-state frames: `damageCaptures: [{ belowShare: 0.6, name }]` fire
        // once each when the rock first drops to that share of the health it started with.
        for (const wanted of step.damageCaptures ?? []) {
          if (
            !damageCaptured.has(wanted.name) &&
            startHealth > 0 &&
            target.health <= startHealth * wanted.belowShare
          ) {
            damageCaptured.add(wanted.name);
            await sleep(wanted.delayMs ?? 60);
            await captureIf(ctx, wanted.name);
          }
        }
      } else if (shots - landed.shots >= MINE_UNLANDED_BOLTS) {
        // A dozen bolts and no damage: the game is not taking the shots (a stale finger it
        // still counts can turn taps into a beam charge). Lift every finger once; a second
        // dozen without damage fails the step.
        const weapon = {
          rock: `${target.material ?? '?'} r${Math.round(target.r)} health ${target.health}/${target.maxHealth} at ${Math.round(target.distance)}`,
          charging: current.ship.charging,
          bolts: current.ship.bolts,
        };
        if (reset) {
          return {
            achieved: false,
            reason: `${shots} bolts, the last ${MINE_UNLANDED_BOLTS} without damage (${JSON.stringify(weapon)})`,
          };
        }
        reset = true;
        ctx.log?.(
          `mine: ${shots} bolts without damage (${JSON.stringify(weapon)}); lifting fingers`
        );
        await observer.liftAllFingers();
        landed = { health: target.health, shots };
      }
      await observer.brake(true);
      // Bolts leave along the nose, so turn onto the rock before each shot. On phone a shot
      // lifts the steering finger, so firing while still turning would never finish the turn.
      const tolerance = Math.min(
        MINE_AIM_TOLERANCE,
        0.8 * Math.atan2(target.r, Math.max(target.distance, 1))
      );
      const aimed = Math.abs(observer.headingError(current, target)) <= tolerance;
      if (aimed && Date.now() - lastShot > (step.shotIntervalMs ?? 270)) {
        lastShot = Date.now();
        await observer.fire(current, target);
        shots++;
        if (shots === 1 && !step.hitWhenLanded) {
          // First bolt in flight / landing; later damage is visible in the clip.
          await sleep(step.hitDelayMs ?? 140);
          await captureIf(ctx, captures.hit);
        }
      } else {
        await observer.steerToward(current, target);
      }
      await sleep(TICK_MS);
    }
    const last = rockById(observer.lastState, rockId);
    return {
      achieved: false,
      reason: `timeout after ${shots} bolts (health ${last?.health ?? '?'} of ${startHealth})`,
    };
  },

  /**
   * Hauler: latch the tow cable onto the staged rock `rock` and, with `dragMs`, drag it.
   * Captures: aim, attach, drag. The scene leaves the hauler at rest within one throw of the
   * rock, so it turns onto the rock in place, throws once and reads the outcome; it never
   * flies to a rock, so its hull never meets one. The drag is a straight haul away from the
   * rock, which then trails on the hauler's line. With `shotsFirst` it first fires that many
   * bolts across the line, which are in flight as the cable is thrown. With `dragTicks` instead of `dragMs` the
   * drag ends on the server's clock: once the page has heard `dragTicks` server ticks, or,
   * with `dragPx`, once the hull has hauled that far, whichever comes first; `guardMs` only
   * bounds a hang, and a drag it ends is not achieved.
   */
  async tow(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const rockId = stagedRockId(ctx, step.rock);
    const first = await observer.settle();
    const restarts = motionRestarts(first);
    const ready = await observer
      .waitFor(
        (s) => s?.ship && s.ship.toolCooldown <= 0 && !s.ship.toolFlight,
        8000,
        'tow cable ready'
      )
      .then(() => true)
      .catch(() => false);
    const rock = rockById(await observer.state(), rockId);
    if (!rock) {
      return { achieved: false, reason: `the staged rock ${step.rock} is not in view` };
    }
    if (step.shotsFirst) {
      // Across the line to the cargo, so the bolts are still flying when the cable goes out.
      const { ship } = await observer.state();
      const aside = { x: ship.x - (rock.y - ship.y) * 4, y: ship.y + (rock.x - ship.x) * 4 };
      await observer.faceToward(aside, { tolerance: 0.06, timeoutMs: 3000 });
      for (let shot = 0; shot < step.shotsFirst; shot++) {
        await observer.fire(await observer.state(), aside);
        await sleep(270);
      }
    }
    await observer.faceToward(rock, { tolerance: 0.06, timeoutMs: 3000 });
    const before = await observer.state();
    const live = rockById(before, rockId);
    if (!live) {
      return { achieved: false, reason: 'the staged rock vanished before the throw' };
    }
    const gap = live.distance - live.r - before.ship.r;
    const aimError = Number(Math.abs(observer.headingError(before, live)).toFixed(3));
    if (gap > TOW_REACH) {
      return { achieved: false, reason: `the rock is out of reach (gap ${Math.round(gap)})` };
    }
    await captureIf(ctx, captures.aim);
    const thrown = await throwTowCable(observer, rockId);
    const outcome = { result: thrown.result, aimError, gap: Math.round(gap), toolReady: ready };
    if (thrown.towId !== rockId) {
      const restartCount = restarts(observer.lastState);
      return {
        achieved: false,
        reason: `tow did not latch (${thrown.result}, aim error ${aimError}, gap ${Math.round(gap)})${restartsNote(restartCount)}`,
        outcome,
        motionRestarts: restartCount,
        ...observer.inputReport(),
      };
    }
    ctx.memo.towedRockId = rockId;
    // The haul runs away from the cargo, so the cargo trails straight behind on the line.
    ctx.memo.haulFrom = { x: live.x, y: live.y };
    await captureIf(ctx, captures.attach);
    if (step.dragMs) {
      const goal = beyond(live, before.ship, 2000);
      await lineUp(observer, goal);
      const due = scheduleCaptures(ctx, captures.drag ?? []);
      const end = Date.now() + step.dragMs;
      while (Date.now() < end) {
        const state = await observer.state();
        await observer.steerToward(state, goal);
        await due();
        await sleep(TICK_MS);
      }
      await due();
    } else if (step.dragTicks) {
      const goal = beyond(live, before.ship, 2000);
      await lineUp(observer, goal);
      const from = { x: before.ship.x, y: before.ship.y };
      const startTick = await observer.serverTick();
      const guard = Date.now() + (step.guardMs ?? 60_000);
      for (;;) {
        const state = await observer.state();
        const tick = await observer.serverTick();
        if (
          tick >= startTick + step.dragTicks ||
          (step.dragPx && distance(state.ship, from) >= step.dragPx)
        ) {
          break;
        }
        if (Date.now() > guard) {
          return { achieved: false, reason: 'the drag hung (hang guard)', outcome };
        }
        await observer.steerToward(state, goal);
        await sleep(TICK_MS);
      }
    }
    const after = await observer.state();
    return {
      achieved: true,
      heldUntilEnd: after.ship.towId === rockId,
      rock: { r: live.r, material: live.material },
      outcome,
    };
  },

  /**
   * Haul the towed rock into the furnace at `furnace` (Town Square). Captures: approach,
   * delivered, after. The scene puts the hauler on a line through the hearth with its cargo
   * behind it, so this is one straight run: line up on the hearth, then hold the line past it
   * while the cargo trails through the intake. Delivered means the server's furnaceDelivery
   * event, or the towed rock consumed inside the hearth.
   */
  async deliver(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const rockId = ctx.memo.towedRockId;
    if (!rockId) {
      return { achieved: false, reason: 'nothing towed' };
    }
    const furnace = step.furnace ?? WORLD.townSquare;
    const eventsBefore = await observer.page.evaluate(() => window.__harnessEvents.length);
    const first = await observer.state();
    const restarts = motionRestarts(first);
    const goal = beyond(first.ship, furnace, 900);
    await lineUp(observer, goal);
    let approached = false;
    let lastRock = null;
    const deadline = Date.now() + (step.timeoutMs ?? 40_000);
    while (Date.now() < deadline) {
      const state = await observer.state();
      const delivered = await observer.page.evaluate(
        (since) =>
          window.__harnessEvents.slice(since).some((event) => event.name === 'furnaceDelivery'),
        eventsBefore
      );
      const rock = rockById(state, rockId);
      if (rock) {
        lastRock = rock;
      }
      const consumed =
        !rock &&
        lastRock !== null &&
        distance(lastRock, furnace) <= WORLD.townSquare.radius + lastRock.r + 40;
      if (delivered || consumed) {
        await captureIf(ctx, captures.delivered);
        await sleep(step.afterMs ?? 600);
        await captureIf(ctx, captures.after);
        return {
          achieved: true,
          via: delivered ? 'furnaceDelivery event' : 'towed rock consumed at the hearth',
        };
      }
      if (state.ship.towId !== rockId) {
        return {
          achieved: false,
          reason: `the tow ended ${rock ? 'with the rock released' : 'with the rock destroyed'} ${lastRock ? Math.round(distance(lastRock, furnace)) : '?'} from the hearth`,
          motionRestarts: restarts(state),
        };
      }
      if (!approached && distance(state.ship, furnace) < 420) {
        approached = true;
        await captureIf(ctx, captures.approach);
      }
      await observer.steerToward(state, goal);
      await sleep(TICK_MS);
    }
    const last = observer.lastState;
    const restartCount = restarts(last);
    return {
      achieved: false,
      reason: `timeout${restartsNote(restartCount)}`,
      motionRestarts: restartCount,
      shipToHearth: last ? Math.round(distance(last.ship, furnace)) : null,
      rockToHearth: lastRock ? Math.round(distance(lastRock, furnace)) : null,
      ...observer.inputReport(),
    };
  },

  /**
   * Fling the towed rock into the staged rock `target`. Captures: pass, impact, after. The
   * scene stands the target beside the haul line, near enough that the cargo trailing straight
   * behind on its cable strikes it while the narrower hull passes clear, so this is one
   * straight run along the line at cruise. The cargo shatters on a hard blow
   * (IMPACT.CARGO_SMASH_IMPULSE), which breaks the target in the same step and ends the tow.
   * A tow that ends with the target whole, as when a stray rock hit the cargo first, is a miss.
   */
  async smash(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const rockId = ctx.memo.towedRockId;
    if (!rockId) {
      return { achieved: false, reason: 'nothing towed' };
    }
    const targetId = stagedRockId(ctx, step.target);
    const first = await observer.state(1200);
    const restarts = motionRestarts(first);
    const haulLine = beyond(ctx.memo.haulFrom ?? rockById(first, rockId), first.ship, 3000);
    // Aim at a point beside the target, `hullClearance` off its rim, rather than along the
    // haul-from line: a few units of drift while the tow latches rotated that line, which
    // carried the cargo past the target's rim at 700 off.
    const target0 = rockById(first, targetId);
    let goal = haulLine;
    if (target0 && step.hullClearance !== undefined) {
      const along = distance(first.ship, haulLine);
      const ux = (haulLine.x - first.ship.x) / along;
      const uy = (haulLine.y - first.ship.y) / along;
      const side = (target0.x - first.ship.x) * -uy + (target0.y - first.ship.y) * ux;
      const sign = side >= 0 ? 1 : -1;
      const offset = target0.r + step.hullClearance;
      const aim = { x: target0.x + sign * uy * offset, y: target0.y - sign * ux * offset };
      goal = beyond(first.ship, aim, 3000);
    }
    await lineUp(observer, goal);
    let passCaptured = false;
    let closest = null;
    const deadline = Date.now() + (step.timeoutMs ?? 30_000);
    while (Date.now() < deadline) {
      const state = await observer.state(1200);
      const towed = rockById(state, rockId);
      if (!towed || state.ship.towId !== rockId) {
        await captureIf(ctx, captures.impact);
        await sleep(step.afterMs ?? 500);
        await captureIf(ctx, captures.after);
        const via = towed ? 'tow released' : 'towed rock destroyed';
        const targetBroken = !rockById(await observer.state(1200), targetId);
        return targetBroken
          ? { achieved: true, via, targetBroken }
          : {
              achieved: false,
              reason: `${via} before the cargo struck the target`,
              via,
              targetBroken,
            };
      }
      const target = rockById(state, targetId);
      if (target) {
        const gap = distance(towed, target) - towed.r - target.r;
        closest = closest === null ? gap : Math.min(closest, gap);
        if (!passCaptured && distance(state.ship, target) < 320) {
          passCaptured = true;
          await captureIf(ctx, captures.pass);
        }
      }
      await observer.steerToward(state, goal);
      await sleep(TICK_MS);
    }
    const restartCount = restarts(observer.lastState);
    return {
      achieved: false,
      reason: `timeout; the cargo came within ${closest === null ? '?' : Math.round(closest)} of the target's rim${restartsNote(restartCount)}`,
      motionRestarts: restartCount,
      ...observer.inputReport(),
    };
  },

  /**
   * Lose hull (or, laden, cargo) by ramming the staged rock `rock` while vulnerable. Captures: impact,
   * after. The scene leaves the rock straight ahead with room to reach cruise speed.
   */
  async ram(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const rockId = stagedRockId(ctx, step.rock);
    const first = await observer.state();
    const restarts = motionRestarts(first);
    const startHealth = first.ship.health;
    const startCargo = first.ship.cargo;
    await observer.brake(false);
    const deadline = Date.now() + (step.timeoutMs ?? 15_000);
    while (Date.now() < deadline) {
      const current = await observer.state();
      if (
        current.ship.health < startHealth ||
        current.ship.cargo < startCargo ||
        current.ship.exploding
      ) {
        await captureIf(ctx, captures.impact);
        await sleep(step.afterMs ?? 350);
        await captureIf(ctx, captures.after);
        return {
          achieved: true,
          healthBefore: startHealth,
          healthAfter: current.ship.health,
          cargoBefore: startCargo,
          cargoAfter: current.ship.cargo,
        };
      }
      const target = rockById(current, rockId);
      if (!target) {
        return { achieved: false, reason: 'the rock broke without hurting the hull or the hold' };
      }
      // approach() brakes while turning, so a rock off the nose is not orbited forever.
      await observer.approach(current, target);
      await sleep(50);
    }
    return { achieved: false, reason: 'timeout', motionRestarts: restarts(observer.lastState) };
  },

  /** Visit Town Square: arrive, circle the hearth, open its menu. */
  async townVisit(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    await observer.flyTo(WORLD.townSquare, {
      arrive: 260,
      timeoutMs: 30_000,
      brakeOnArrive: false,
    });
    await captureIf(ctx, captures.arrive);
    await actions.cruise(ctx, {
      center: 'town',
      radius: observer.profile.touch ? 150 : 210,
      ms: step.orbitMs ?? 5000,
      captures: captures.orbit ?? [],
    });
    if (captures.menu) {
      await observer.flyTo(WORLD.townSquare, { arrive: 70, timeoutMs: 15_000 });
      await sleep(300);
      if (observer.touch) {
        const enter = observer.page.getByRole('button', { name: ENTER_LABEL });
        if ((await enter.count()) > 0) {
          await observer.tapElement(enter.first());
        }
      } else {
        await observer.page.keyboard.press('KeyF');
      }
      await sleep(700);
      await ctx.capture(captures.menu);
      await observer.page.keyboard.press('Escape');
      await sleep(400);
      await observer.brake(false);
    }
    return { achieved: true };
  },

  /**
   * The hangar's inventory tabs, from the title: open each in turn and capture it as
   * `tab-<name>` once its first item stands on the stage.
   */
  async hangarTabs(ctx, step) {
    const { observer } = ctx;
    const { page } = observer;
    const timeout = 20_000;
    await observer.press('#open-hangar');
    await page.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout });
    for (const tab of step.tabs ?? ['equipment', 'satellites', 'cargo']) {
      await observer.press(`[data-hangar-tab="${tab}"]`);
      await page.locator('[data-hangar-item]').first().waitFor({ timeout });
      await sleep(step.settleMs ?? 2500);
      await hangarStill(page);
      await captureIf(ctx, `tab-${tab}`);
    }
    return { achieved: true };
  },

  /**
   * The title hangar worked by hand: the camera brought in close and back (wheel or pinch), a
   * part pointed at and pressed on the ship itself, then the refit driven from the keyboard alone.
   * Captures: `whole`, `close-up`, `pointed-at`, `pressed`, `keyed-card`, `keyed-fit`. Desktop
   * profiles do all of it; a phone pinches and presses. Run it once more with stepped.mjs's
   * `--reduced-motion` for the still version.
   */
  async hangarHands(ctx, step) {
    const { observer } = ctx;
    const { page } = observer;
    const timeout = 20_000;
    const settle = step.settleMs ?? 900;
    await observer.press('#open-hangar');
    await page.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout });
    await sleep(step.heroMs ?? 2200);
    await hangarStill(page);
    await captureIf(ctx, 'whole');
    const box = await page.locator('.hangar-stage').boundingBox();
    const at = (x, y) => ({ x: box.x + box.width * x, y: box.y + box.height * y });
    const middle = observer.touch ? at(0.5, 0.5) : at(0.58, 0.48);
    // Each notch or finger move is a beat of its own, so the picture is seen easing in.
    const closer = async (turns, direction) => {
      if (!observer.touch) {
        await page.mouse.move(middle.x, middle.y);
      }
      for (let k = 0; k < turns; k++) {
        if (observer.touch) {
          const reach = (direction > 0 ? k + 1 : turns - k - 1) * 14 + 30;
          const fingers = [
            ['pinch-a', { x: middle.x - reach, y: middle.y }],
            ['pinch-b', { x: middle.x + reach, y: middle.y }],
          ];
          for (const [key, point] of fingers) {
            await (k === 0 ? observer.touchDown(key, point) : observer.touchMove(key, point));
          }
        } else {
          await page.mouse.wheel(0, -100 * direction);
        }
        await sleep(110);
      }
      if (observer.touch) {
        await observer.touchUp('pinch-a');
        await observer.touchUp('pinch-b');
      }
      await sleep(settle);
      await hangarStill(page);
    };
    await closer(step.notches ?? 7, 1);
    await captureIf(ctx, 'close-up');
    await sleep(settle);
    await closer(step.notches ?? 7, -1);
    // Find a part under the pointer: the stage shows a hand over one. A phone's stage frames the
    // ship lower and smaller, so its taps have spots of their own.
    const phoneSpots = [
      [0.44, 0.5],
      [0.32, 0.5],
      [0.56, 0.5],
      [0.44, 0.42],
      [0.44, 0.58],
      [0.56, 0.58],
      [0.2, 0.5],
      [0.08, 0.58],
    ];
    const deskSpots = [
      [0.42, 0.36],
      [0.45, 0.4],
      [0.48, 0.44],
      [0.4, 0.46],
      [0.44, 0.5],
      [0.52, 0.5],
      [0.36, 0.4],
      [0.5, 0.36],
      [0.56, 0.42],
      [0.36, 0.52],
      [0.6, 0.5],
      [0.66, 0.56],
    ].map(([x, y]) => [x + 0.02, y]);
    const spots = (observer.touch ? phoneSpots : deskSpots).map(([x, y]) => at(x, y));
    let part = null;
    for (const spot of spots) {
      if (observer.touch) {
        await page.touchscreen.tap(spot.x, spot.y);
        await sleep(200);
        if ((await page.locator('[data-hangar]').getAttribute('data-selected')) !== '') {
          part = spot;
          break;
        }
        continue;
      }
      await page.mouse.move(spot.x, spot.y);
      await sleep(120);
      if (await page.locator('.hangar-stage').evaluate((host) => host.style.cursor === 'pointer')) {
        part = spot;
        break;
      }
    }
    if (part && !observer.touch) {
      await sleep(settle);
      await captureIf(ctx, 'pointed-at');
      await page.mouse.click(part.x, part.y);
      await page.locator('[data-hangar][data-exploded="true"]').waitFor({ timeout });
    }
    await sleep(settle * 2);
    await hangarStill(page);
    await captureIf(ctx, 'pressed');
    if (observer.touch) {
      return { achieved: part !== null };
    }
    // From here on nothing but keys: a mount, the second card, its key, and close.
    await page.mouse.move(2, 2);
    await page.locator('[data-hangar-slot="laser"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-hangar][data-selected="laser"]').waitFor({ timeout });
    await sleep(settle);
    for (let k = 0; k < 24; k++) {
      await page.keyboard.press('Tab');
      await sleep(90);
      const held = await page.evaluate(
        () =>
          document.activeElement?.classList.contains('module-look') === true &&
          document.activeElement.getAttribute('aria-pressed') === 'true'
      );
      if (held) {
        break;
      }
    }
    await sleep(settle);
    await hangarStill(page);
    await captureIf(ctx, 'keyed-card');
    await page.keyboard.press('Tab');
    await sleep(250);
    await page.keyboard.press('Enter');
    await sleep(settle);
    await hangarStill(page);
    await captureIf(ctx, 'keyed-fit');
    await page.keyboard.press('Equal');
    await page.keyboard.press('Equal');
    await sleep(settle);
    return { achieved: part !== null };
  },

  /**
   * A refit made and flown at once: opens the hangar (from the title, or docked in play with H),
   * fits each of `modules` ([slot, module] pairs), seats the ship and leaves. In play it captures
   * `left`, the first frame after the doors, and `later`, a second on; from the title it captures
   * `last`, the hangar's last frame, and the join that follows takes over.
   */
  async refitAndLeave(ctx, step) {
    const { observer } = ctx;
    const { page } = observer;
    const captures = step.captures ?? {};
    const timeout = 20_000;
    const root = page.locator('[data-hangar]');
    if (step.docked) {
      await page.keyboard.press('KeyH');
    } else {
      await observer.press('#open-hangar');
    }
    await page.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout });
    await hangarStill(page);
    await observer.press('[data-hangar-action="explode"]');
    await page.locator('[data-hangar][data-exploded="true"]').waitFor({ timeout });
    await hangarStill(page);
    for (const [slot, module] of step.modules) {
      await observer.press(`[data-hangar-slot="${slot}"]`);
      await page.locator(`[data-hangar][data-selected="${slot}"]`).waitFor({ timeout });
      await hangarStill(page);
      const before = await root.getAttribute('data-loadout');
      await observer.press(`[data-hangar-module="${module}"]`);
      await page.waitForFunction(
        (previous) => document.querySelector('[data-hangar]')?.dataset.loadout !== previous,
        before,
        { timeout }
      );
      await hangarStill(page);
      await captureIf(ctx, captures[slot]);
    }
    const snaps = Number(await root.getAttribute('data-snaps'));
    await observer.press('[data-hangar-action="assemble"]');
    await page.waitForFunction(
      (count) => Number(document.querySelector('[data-hangar]')?.dataset.snaps) > count,
      snaps,
      { timeout }
    );
    await sleep(step.seatedMs ?? 600);
    await captureIf(ctx, captures.last);
    await observer.press('#hangar-close');
    await page.locator('#hangar-dialog').waitFor({ state: 'hidden', timeout: 60_000 });
    if (step.docked) {
      await captureIf(ctx, captures.left);
      await sleep(1000);
      await captureIf(ctx, captures.later);
      await sleep(1500);
    }
    return { achieved: true };
  },

  /**
   * The title hangar: hero model, refit opened, a slot chosen (its module cards carry the
   * compare deltas), a module swapped in and the ship reseated. Each beat waits on the
   * screen's own data attributes (data-backend, -exploded, -selected, -loadout, -snaps) and on
   * the stage standing still (data-motion).
   */
  async hangar(ctx, step) {
    const { observer } = ctx;
    const { page } = observer;
    const captures = step.captures ?? {};
    const settle = step.settleMs ?? 900;
    const slot = step.slot ?? 'engine';
    const timeout = 20_000;
    const root = page.locator('[data-hangar]');
    if (step.sound !== undefined && ctx.session.options.sound) {
      await observer.setPreference(UI.soundToggle, step.sound);
    }
    await observer.press('#open-hangar');
    await page.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout });
    await sleep(step.heroMs ?? 2200);
    await hangarStill(page);
    await captureIf(ctx, captures.hero);
    await observer.press('[data-hangar-action="explode"]');
    await page.locator('[data-hangar][data-exploded="true"]').waitFor({ timeout });
    await sleep(settle);
    await hangarStill(page);
    await captureIf(ctx, captures.exploded);
    await observer.press(`[data-hangar-slot="${slot}"]`);
    await page.locator(`[data-hangar][data-selected="${slot}"]`).waitFor({ timeout });
    await sleep(settle);
    await hangarStill(page);
    await captureIf(ctx, captures.selected);
    // Where a card holds its module up before its Fit key commits, show that first.
    const card = `[data-hangar-card="${step.module ?? 'engine-torch'}"]`;
    if ((await page.locator(card).count()) > 0) {
      await observer.press(card);
      await sleep(settle);
      await hangarStill(page);
      await captureIf(ctx, captures.preview);
    }
    const before = await root.getAttribute('data-loadout');
    await observer.press(`[data-hangar-module="${step.module ?? 'engine-torch'}"]`);
    await page.waitForFunction(
      (previous) => document.querySelector('[data-hangar]')?.dataset.loadout !== previous,
      before,
      { timeout }
    );
    await sleep(step.swapSettleMs ?? 600);
    await hangarStill(page);
    await captureIf(ctx, captures.swapped);
    const snaps = Number(await root.getAttribute('data-snaps'));
    await observer.press('[data-hangar-action="assemble"]');
    await page.waitForFunction(
      (count) => Number(document.querySelector('[data-hangar]')?.dataset.snaps) > count,
      snaps,
      { timeout }
    );
    await sleep(settle);
    await hangarStill(page);
    await captureIf(ctx, captures.reassembled);
    await sleep(step.tailMs ?? 1200);
    return { achieved: true };
  },
};

export { UI };
