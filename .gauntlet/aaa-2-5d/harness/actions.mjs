// Step implementations for scenarios.mjs. Each action is `async (ctx, step) => result`.
// ctx: { session, observer, memo, capture(name), mark(name), log }.
// Add a new action here when a mechanic changes; scenarios reference actions by name.
import { UI, WORLD } from './probe.mjs';
import { sleep } from './util.mjs';

const TICK_MS = 80;
/** How far past Town Square's centre each delivery pass runs before turning back. */
const PASS_OVERSHOOT = 320;
/** Town Square's action prompt on touch screens ("Enter"). */
const ENTER_LABEL = /^Enter/u;

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pickRock(
  state,
  { minR = 0, maxR = 1e9, maxHealth = 1e9, exclude = [], within = 700, prefer = [] }
) {
  const candidates = state.rocks.filter(
    (rock) =>
      rock.r >= minR &&
      rock.r <= maxR &&
      rock.health <= maxHealth &&
      rock.distance <= within &&
      !exclude.includes(rock.id) &&
      distance(rock, WORLD.townSquare) > WORLD.townSquare.radius + 120
  );
  // Preferred materials first (in order), then nearest.
  const rank = (rock) => {
    const index = prefer.indexOf(rock.material);
    return index === -1 ? prefer.length : index;
  };
  return candidates.sort((a, b) => rank(a) - rank(b) || a.distance - b.distance)[0] ?? null;
}

/** Rocks within `gap` of a rock's rim (crowded rocks break a tow at once). */
function neighbours(state, rock, gap = 90) {
  return state.rocks.filter(
    (other) => other.id !== rock.id && distance(other, rock) < other.r + rock.r + gap
  ).length;
}

/** Heading (radians) whose 700-unit corridor holds the fewest rocks, for a clean drag. */
function clearHeading(state, ignoreId, corridor = 70) {
  let best = { heading: 0, blockers: Number.POSITIVE_INFINITY };
  for (let index = 0; index < 16; index++) {
    const heading = (index / 16) * Math.PI * 2;
    const dx = Math.cos(heading);
    const dy = Math.sin(heading);
    let blockers = 0;
    for (const rock of state.rocks) {
      if (rock.id === ignoreId) {
        continue;
      }
      const along = (rock.x - state.ship.x) * dx + (rock.y - state.ship.y) * dy;
      const across = Math.abs((rock.x - state.ship.x) * dy - (rock.y - state.ship.y) * dx);
      if (along > 0 && along < 700 && across < rock.r + corridor) {
        blockers++;
      }
    }
    if (blockers < best.blockers) {
      best = { heading, blockers };
    }
  }
  return best;
}

function rockById(state, id) {
  return state?.rocks.find((rock) => rock.id === id) ?? null;
}

/** Run `captures` entries `{ atMs, name }` relative to now while `body` runs. */
function scheduleCaptures(ctx, captures = []) {
  const started = Date.now();
  const pending = [...captures].sort((a, b) => a.atMs - b.atMs);
  return async () => {
    while (pending.length > 0 && Date.now() - started >= pending[0].atMs) {
      await ctx.capture(pending.shift().name);
    }
  };
}

async function captureIf(ctx, name) {
  if (name) {
    await ctx.capture(name);
  }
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

  mark(ctx, step) {
    ctx.mark(step.name);
    return Promise.resolve();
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
    ctx.session.setWingmen({ mode: step.mode ?? 'follow', fire: step.fire === true });
    return Promise.resolve();
  },

  /** Wait until spawn protection has ended (blinking hull). */
  async waitVulnerable(ctx, step) {
    await ctx.observer
      .waitFor(
        (state) => state?.ship && !state.ship.blinking,
        step.timeoutMs ?? 15_000,
        'vulnerable'
      )
      .catch(() => ctx.log('observer still protected; continuing'));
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
    const due = scheduleCaptures(ctx, step.captures);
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
    await due();
    return { centre };
  },

  async flyTo(ctx, step) {
    const target = step.target === 'town' ? WORLD.townSquare : step.target;
    const result = await ctx.observer.flyTo(target, {
      arrive: step.arrive ?? 140,
      timeoutMs: step.timeoutMs ?? 20_000,
      brakeOnArrive: step.brake !== false,
    });
    await captureIf(ctx, step.capture);
    return { arrived: result.arrived };
  },

  /** Shoot a rock until it breaks. Captures: approach, hit (first damage), break, after. */
  async mine(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const state = await observer.state();
    const rock = pickRock(state, {
      minR: step.minR ?? 18,
      maxR: step.maxR ?? 45,
      maxHealth: step.maxHealth ?? 80,
      prefer: step.prefer ?? [],
    });
    if (!rock) {
      return { achieved: false, reason: 'no suitable rock in range' };
    }
    ctx.session.protectedRockId = rock.id;
    const startHealth = rock.health;
    const standoff = observer.profile.standoff;
    // Arrive a little long: cruise speed carries the ship on while the brake bites, and a
    // small rock rammed on arrival would break before the first bolt.
    await observer.flyTo((s) => rockById(s, rock.id), {
      arrive: rock.r + standoff + 50,
      timeoutMs: 15_000,
    });
    await captureIf(ctx, captures.approach);
    let hit = false;
    let lastShot = 0;
    const deadline = Date.now() + (step.timeoutMs ?? 25_000);
    while (Date.now() < deadline) {
      const current = await observer.state();
      const target = rockById(current, rock.id);
      if (!target) {
        await captureIf(ctx, captures.break);
        await sleep(step.afterMs ?? 450);
        await captureIf(ctx, captures.after);
        ctx.session.protectedRockId = null;
        return { achieved: true, rock: { r: rock.r, material: rock.material, startHealth } };
      }
      if (target.distance > target.r + standoff + 90) {
        await observer.flyTo((s) => rockById(s, rock.id), {
          arrive: target.r + standoff,
          timeoutMs: 6000,
        });
        continue;
      }
      await observer.brake(true);
      if (Date.now() - lastShot > (step.shotIntervalMs ?? 270)) {
        lastShot = Date.now();
        await observer.fire(current, target);
        if (!hit) {
          // First bolt in flight / landing; later damage is visible in the clip.
          hit = true;
          await sleep(step.hitDelayMs ?? 140);
          await captureIf(ctx, captures.hit);
        }
      } else {
        await observer.steerToward(current, target);
      }
      await sleep(TICK_MS);
    }
    ctx.session.protectedRockId = null;
    return { achieved: false, reason: 'timeout', hit };
  },

  /** Hauler: latch the tow cable onto a rock and drag it. Captures: aim, attach, drag. */
  async tow(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    let latched = null;
    const tried = [];
    let searches = 0;
    for (let attempt = 0; attempt < (step.attempts ?? 5) && !latched; attempt++) {
      const state = await observer.state();
      const towable = state.rocks.filter(
        (candidate) =>
          candidate.r >= (step.minR ?? 20) &&
          candidate.r <= (step.maxR ?? 48) &&
          candidate.distance < (step.within ?? 900) &&
          !tried.includes(candidate.id) &&
          distance(candidate, WORLD.townSquare) > WORLD.townSquare.radius + 120
      );
      // Isolated rocks first: a crowded one shatters on its neighbours as soon as it moves.
      towable.sort(
        (a, b) => neighbours(state, a) - neighbours(state, b) || a.distance - b.distance
      );
      const rock = towable[0] ?? null;
      if (!rock) {
        if (searches >= 3) {
          return { achieved: false, reason: 'no towable rock in range', tried: tried.length };
        }
        // Nothing suitable nearby (mined out, or all tried): fly further out and look again.
        searches++;
        const outward = Math.atan2(state.ship.y, state.ship.x) + (searches - 1) * 0.9;
        await observer.flyTo(
          {
            x: state.ship.x + Math.cos(outward) * 650,
            y: state.ship.y + Math.sin(outward) * 650,
          },
          { arrive: 140, timeoutMs: 9000 }
        );
        attempt--;
        continue;
      }
      tried.push(rock.id);
      ctx.session.protectedRockId = rock.id;
      await observer.flyTo((s) => rockById(s, rock.id), {
        arrive: rock.r + Math.min(150, observer.profile.standoff + 30),
        timeoutMs: 15_000,
      });
      const live = rockById(await observer.state(), rock.id);
      if (!live) {
        continue;
      }
      await observer.faceToward(live, { tolerance: 0.07 });
      if (attempt === 0) {
        await captureIf(ctx, captures.aim);
      }
      await observer.tool();
      const result = await observer
        .waitFor((s) => s?.ship.towId === rock.id, 2500, 'tow latch')
        .catch(() => null);
      if (result) {
        latched = rock;
      } else {
        await sleep(1200);
      }
    }
    if (!latched) {
      return { achieved: false, reason: 'tow never latched', tried: tried.length };
    }
    ctx.memo.towedRockId = latched.id;
    ctx.memo.towedRock = latched;
    ctx.memo.towStep = { minR: step.minR, maxR: step.maxR, within: step.within };
    await observer.brake(false);
    await captureIf(ctx, captures.attach);
    if (step.dragMs) {
      const away = await observer.state(1200);
      const { heading } = clearHeading(away, latched.id);
      const goal = {
        x: away.ship.x + Math.cos(heading) * 900,
        y: away.ship.y + Math.sin(heading) * 900,
      };
      const due = scheduleCaptures(ctx, captures.drag ?? []);
      const end = Date.now() + step.dragMs;
      while (Date.now() < end) {
        const state = await observer.state();
        await observer.steerToward(state, goal);
        await due();
        await sleep(TICK_MS);
      }
      await due();
    }
    const after = await observer.state();
    // A towed rock that clips another rock breaks; that ends the tow without failing it.
    return {
      achieved: true,
      heldUntilEnd: after.ship.towId === latched.id,
      rock: { r: latched.r, material: latched.material },
    };
  },

  /**
   * Haul the towed rock into Town Square's intake. Captures: approach, delivered, after.
   * Delivered means the server's furnaceDelivery event, or the towed rock consumed inside
   * the hearth. A rock lost elsewhere (broken on a neighbour) is re-towed up to `retries`.
   */
  async deliver(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    if (!ctx.memo.towedRockId) {
      return { achieved: false, reason: 'nothing towed' };
    }
    const eventsBefore = await observer.page.evaluate(() => window.__harnessEvents.length);
    let approached = false;
    let lost = 0;
    let lastRock = null;
    let pass = null;
    let passes = 0;
    const deadline = Date.now() + (step.timeoutMs ?? 60_000);
    await observer.brake(false);
    while (Date.now() < deadline) {
      const rockId = ctx.memo.towedRockId;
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
        distance(lastRock, WORLD.townSquare) <= WORLD.townSquare.radius + lastRock.r + 40;
      if (delivered || consumed) {
        await captureIf(ctx, captures.delivered);
        await sleep(step.afterMs ?? 600);
        await captureIf(ctx, captures.after);
        return {
          achieved: true,
          via: delivered ? 'furnaceDelivery event' : 'towed rock consumed at the hearth',
          lost,
          passes,
        };
      }
      if (state.ship.towId !== rockId) {
        // The rock broke or the cable let go away from the hearth: tow another one.
        lost++;
        if (lost > (step.retries ?? 2)) {
          return { achieved: false, reason: 'towed rock lost before the hearth', lost };
        }
        ctx.log?.(`deliver: tow lost (${lost}), towing another rock`);
        const again = await actions.tow(ctx, { ...(ctx.memo.towStep ?? {}), captures: {} });
        if (!again.achieved) {
          return { achieved: false, reason: `re-tow failed: ${again.reason}`, lost };
        }
        lastRock = null;
        pass = null;
        await observer.brake(false);
        continue;
      }
      const toTown = distance(state.ship, WORLD.townSquare);
      if (!approached && toTown < 420) {
        approached = true;
        await captureIf(ctx, captures.approach);
      }
      // Straight passes through the hearth: the trailing rock follows the ship's line, so
      // it crosses the intake too. After each pass turn round and pass back through.
      if (!pass || distance(state.ship, pass) < 110) {
        const bearing = Math.atan2(-state.ship.y, -state.ship.x);
        pass = {
          x: Math.cos(bearing) * PASS_OVERSHOOT,
          y: Math.sin(bearing) * PASS_OVERSHOOT,
        };
        passes++;
      }
      await observer.approach(state, pass);
      await sleep(TICK_MS);
    }
    return { achieved: false, reason: 'timeout', lost, passes };
  },

  /** Swing the towed rock into another rock. Captures: pass, impact, after. */
  async smash(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const rockId = ctx.memo.towedRockId;
    if (!rockId) {
      return { achieved: false, reason: 'nothing towed' };
    }
    const deadline = Date.now() + (step.timeoutMs ?? 30_000);
    let passes = 0;
    let target = null;
    await observer.brake(false);
    while (Date.now() < deadline) {
      const state = await observer.state(1200);
      const towed = rockById(state, rockId);
      if (!towed || state.ship.towId !== rockId) {
        await captureIf(ctx, captures.impact);
        await sleep(step.afterMs ?? 500);
        await captureIf(ctx, captures.after);
        return { achieved: true, passes, via: towed ? 'tow released' : 'towed rock destroyed' };
      }
      if (!(target && rockById(state, target.id))) {
        target =
          state.rocks.find(
            (rock) =>
              rock.id !== rockId &&
              rock.r >= 16 &&
              rock.distance > 220 &&
              rock.distance < 900 &&
              distance(rock, WORLD.townSquare) > 300
          ) ?? null;
        if (!target) {
          return { achieved: false, reason: 'no second rock nearby' };
        }
      }
      const live = rockById(state, target.id);
      // Pass beside the target close enough that the trailing cargo clips it.
      const side = passes % 2 === 0 ? 1 : -1;
      const bearing = Math.atan2(live.y - state.ship.y, live.x - state.ship.x);
      const offset = live.r + state.ship.r + 12 - Math.min(passes * 6, 30);
      const aim = {
        x: live.x + Math.cos(bearing + (side * Math.PI) / 2) * offset,
        y: live.y + Math.sin(bearing + (side * Math.PI) / 2) * offset,
      };
      const gap = distance(state.ship, live);
      if (gap < live.r + 60 && passes < 50) {
        passes++;
        if (passes === 1) {
          await captureIf(ctx, captures.pass);
        }
        // Carry on past, then come round again.
        const beyond = { x: live.x + Math.cos(bearing) * 380, y: live.y + Math.sin(bearing) * 380 };
        await observer.steerToward(state, beyond);
        await sleep(900);
        continue;
      }
      await observer.steerToward(state, aim);
      await sleep(TICK_MS);
    }
    return { achieved: false, reason: 'timeout', passes };
  },

  /** Take hull damage by ramming a rock while vulnerable. Captures: impact, after. */
  async ram(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const state = await observer.state();
    const rock = pickRock(state, { minR: step.minR ?? 24, maxR: step.maxR ?? 70, within: 900 });
    if (!rock) {
      return { achieved: false, reason: 'no rock to ram' };
    }
    ctx.session.protectedRockId = rock.id;
    const startHealth = state.ship.health;
    // Back off first so the ram happens at cruise speed.
    const back = Math.atan2(state.ship.y - rock.y, state.ship.x - rock.x);
    await observer.flyTo(
      { x: rock.x + Math.cos(back) * (rock.r + 380), y: rock.y + Math.sin(back) * (rock.r + 380) },
      { arrive: 90, timeoutMs: 8000, brakeOnArrive: false }
    );
    await observer.brake(false);
    const deadline = Date.now() + (step.timeoutMs ?? 15_000);
    while (Date.now() < deadline) {
      const current = await observer.state();
      if (current.ship.health < startHealth || current.ship.exploding) {
        await captureIf(ctx, captures.impact);
        await sleep(step.afterMs ?? 350);
        await captureIf(ctx, captures.after);
        ctx.session.protectedRockId = null;
        return { achieved: true, healthBefore: startHealth, healthAfter: current.ship.health };
      }
      const target = rockById(current, rock.id);
      if (!target) {
        // Rammed and broke it without visible damage, or someone else did; pick another.
        return actions.ram(ctx, { ...step, timeoutMs: deadline - Date.now() });
      }
      // approach() brakes while turning, so a rock off the nose is not orbited forever.
      await observer.approach(current, target);
      await sleep(50);
    }
    ctx.session.protectedRockId = null;
    return { achieved: false, reason: 'timeout' };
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
          await enter.first().tap();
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
};

export { UI };
