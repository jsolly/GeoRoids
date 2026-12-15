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

/** Surface gap (world units) within which a thrown tow cable reliably reaches a rock. */
const TOW_REACH = 220;
/** Largest nose error (rad) at which the miner fires (less for a small or far rock). */
const MINE_AIM_TOLERANCE = 0.12;
/** Bolts without any damage to the rock before the miner suspects its input. */
const MINE_UNLANDED_BOLTS = 12;
/** Fastest drift (px/tick) of a rock worth flying to for a tow. */
const TOW_MAX_DRIFT = 0.5;
/** Start braking this many frames of travel early when stopping beside a rock to tow it. */
const TOW_BRAKE_LEAD_FRAMES = 35;

/** How far the radar search reads rocks: inside the client's asteroid interest circle (1950). */
const SEARCH_RADAR = 1800;

/**
 * Nothing suitable nearby (mined out, all tried, or the ship is in the rock-free ground
 * around a settlement): go and look. The client already holds rocks out to its asteroid
 * interest circle, so when one there passes `wanted` the ship heads for it and stops while
 * it is still `within` reach; only with nothing on the wider radar does it fly blind,
 * outward from the world origin and turning a little further each time.
 */
async function searchOutward(observer, state, searches, { wanted = null, within = 700 } = {}) {
  if (wanted) {
    const wide = await observer.state(SEARCH_RADAR);
    const far = wide?.rocks.find((rock) => rock.distance > within * 0.6 && wanted(rock));
    if (far) {
      await observer.flyTo(far, { arrive: within * 0.6, timeoutMs: 15_000 });
      return;
    }
  }
  const outward = Math.atan2(state.ship.y, state.ship.x) + searches * 0.9;
  await observer.flyTo(
    {
      x: state.ship.x + Math.cos(outward) * 650,
      y: state.ship.y + Math.sin(outward) * 650,
    },
    { arrive: 140, timeoutMs: 9000 }
  );
}

/**
 * Use the tow tool once and read what happened. A tap the game did not take (no cooldown,
 * no line) is retried once; a line that flies and reels in without a latch is a miss.
 */
async function throwTowCable(observer, rockId) {
  for (let tap = 0; tap < 2; tap++) {
    await observer.tool();
    const started = Date.now();
    let launched = false;
    while (Date.now() - started < 2500) {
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
      } else if (Date.now() - started > 900) {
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

/** Where a rock that then vanished was last seen, and who was near it, for the report. */
function lastSighting(state, rockId) {
  const rock = rockById(state, rockId);
  if (!rock) {
    return null;
  }
  const near = state.players
    .filter((player) => !player.local)
    .map((player) => ({
      name: player.name,
      gap: Math.round(distance(player, rock) - rock.r - player.r),
    }))
    .sort((a, b) => a.gap - b.gap)[0];
  return {
    fromShip: Math.round(rock.distance),
    r: Math.round(rock.r),
    health: rock.health,
    speed: Number(Math.hypot(rock.vx, rock.vy).toFixed(2)),
    nearestShip: near ?? null,
  };
}

/**
 * Name the game's contact livelock when an approach saw it: a server impulse on every tick
 * (a hull held against a rock) starts a new motion epoch each time and snaps the ship back
 * to the server's pose, so none of the pilot's input lands. Not a harness steering fault.
 */
function pinnedNote(outcomes) {
  const restarts = outcomes.reduce((sum, outcome) => sum + (outcome.motionEpochs ?? 0), 0);
  return restarts > 60
    ? `; the server restarted the ship's motion ${restarts} times during approaches (ship pinned by a contact)`
    : '';
}

function summarizeOutcomes(outcomes) {
  const counts = {};
  for (const outcome of outcomes) {
    counts[outcome.result] = (counts[outcome.result] ?? 0) + 1;
  }
  return Object.entries(counts)
    .map(([result, count]) => `${count}x ${result}`)
    .join(', ');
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
    ctx.session.setWingmen({
      mode: step.mode ?? 'follow',
      fire: step.fire === true,
      spread: step.spread ?? null,
    });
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

  /**
   * Cruise, catch a contour with Contour Lock, ride it, then let go. Captures: `approach`
   * (cruising before the lock), `locked` (as soon as the lock lands), `ride` (timed list
   * after the lock) and `release` (just after letting go). Lock is retried every 350 ms
   * while orbiting until a contour is within capture reach (and, with `clearOfRocks`, no rock
   * rim is that close to the ship).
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
    const orbit = async () => {
      const state = await observer.state();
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
      await due();
      await sleep(TICK_MS);
    }
    await due();
    await observer.toggleContourLock();
    await sleep(step.releaseCaptureMs ?? 120);
    await captureIf(ctx, captures.release);
    const coastUntil = Date.now() + (step.coastMs ?? 1200);
    while (Date.now() < coastUntil) {
      await orbit();
      await sleep(TICK_MS);
    }
    return { achieved: true, attempts, heldWholeRide: held, relocks };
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

  /**
   * Shoot a rock until it breaks. Captures: approach, hit (first bolt), break, after.
   * A rock that breaks before the first bolt (rammed on arrival, or hit by someone else)
   * did not show mining, so another rock is tried, up to `rocks` in all.
   */
  async mine(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const criteria = {
      minR: step.minR ?? 18,
      maxR: step.maxR ?? 45,
      maxHealth: step.maxHealth ?? 80,
      prefer: step.prefer ?? [],
      exclude: [],
    };
    const standoff = observer.profile.standoff;
    const deadline = Date.now() + (step.timeoutMs ?? 45_000);
    const lost = [];
    let approachCaptured = false;
    let hitCaptured = false;
    const damageCaptured = new Set();
    let lastAttempt = { shots: 0, health: null, startHealth: null };
    while (lost.length < (step.rocks ?? 3) && Date.now() < deadline) {
      let rock = null;
      for (let searches = 0; !rock; searches++) {
        // Snapshots fill the belt in over the first moments after joining.
        const state = await observer.state();
        rock = pickRock(state, criteria);
        if (!rock && searches >= 3) {
          return {
            achieved: false,
            reason: `no rock (r ${criteria.minR}-${criteria.maxR}, health <= ${criteria.maxHealth}) within 700 after ${searches} searches`,
            lost,
          };
        }
        if (!rock) {
          await searchOutward(observer, state, searches, {
            wanted: (candidate) => pickRock({ rocks: [candidate] }, { ...criteria, within: 1e9 }),
            within: 700,
          });
        }
      }
      criteria.exclude.push(rock.id);
      ctx.session.protectedRockId = rock.id;
      const startHealth = rock.health;
      // Arrive a little long: cruise speed carries the ship on while the brake bites, and a
      // small rock rammed on arrival would break before the first bolt.
      await observer.flyTo((s) => rockById(s, rock.id), {
        arrive: rock.r + standoff + 50,
        timeoutMs: 15_000,
        brakeLeadFrames: 20,
      });
      if (!approachCaptured) {
        approachCaptured = true;
        await captureIf(ctx, captures.approach);
      }
      let shots = 0;
      let lastShot = 0;
      let lastTarget = rock;
      let landed = { health: rock.health, shots: 0 };
      let reset = false;
      while (Date.now() < deadline) {
        const current = await observer.state();
        const target = rockById(current, rock.id);
        if (!target) {
          if (shots === 0) {
            lost.push(rock.id);
            ctx.log?.(`mine: rock broke before the first bolt (${lost.length}); trying another`);
            break;
          }
          await captureIf(ctx, captures.break);
          await sleep(step.afterMs ?? 450);
          await captureIf(ctx, captures.after);
          ctx.session.protectedRockId = null;
          return {
            achieved: true,
            shots,
            rock: { r: rock.r, material: rock.material, startHealth },
            lost: lost.length,
          };
        }
        if (target.distance > target.r + standoff + 90) {
          await observer.flyTo((s) => rockById(s, rock.id), {
            arrive: target.r + standoff,
            timeoutMs: 6000,
          });
          continue;
        }
        if (target.health < landed.health) {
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
          // still counts can turn taps into a beam charge) or the bolts miss. Lift every
          // finger once and carry on; if that does not help, try another rock.
          const weapon = {
            rock: `${target.material ?? '?'} r${Math.round(target.r)} health ${target.health}/${target.maxHealth} at ${Math.round(target.distance)}`,
            charging: current.ship.charging,
            bolts: current.ship.bolts,
          };
          if (reset) {
            lost.push(rock.id);
            ctx.log?.(
              `mine: ${shots} bolts without damage (${JSON.stringify(weapon)}); trying another rock`
            );
            break;
          }
          reset = true;
          ctx.log?.(
            `mine: ${shots} bolts without damage (${JSON.stringify(weapon)}); lifting fingers`
          );
          await observer.liftAllFingers();
          landed = { health: target.health, shots };
        }
        await observer.brake(true);
        lastTarget = target;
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
          if (!hitCaptured) {
            hitCaptured = true;
            // First bolt in flight / landing; later damage is visible in the clip.
            await sleep(step.hitDelayMs ?? 140);
            await captureIf(ctx, captures.hit);
          }
        } else {
          await observer.steerToward(current, target);
        }
        lastAttempt = { shots, health: lastTarget.health, startHealth };
        await sleep(TICK_MS);
      }
    }
    ctx.session.protectedRockId = null;
    return {
      achieved: false,
      reason:
        Date.now() >= deadline
          ? `timeout (${lost.length} rocks given up; the last rock took ${lastAttempt.shots} bolts, health ${lastAttempt.health} of ${lastAttempt.startHealth})`
          : `${lost.length} rocks given up (broke before the first bolt, or bolts did no damage)`,
      lost: lost.length,
      lastAttempt,
    };
  },

  /**
   * Hauler: latch the tow cable onto a rock and drag it. Captures: aim, attach, drag.
   * Each candidate rock gets up to `throwsPerRock` throws: stop at `towStandoff` from it,
   * wait for the tool, face it, throw, and read the outcome (latched, missed, or the tap did
   * not fire the tool) before trying again or moving on.
   */
  async tow(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    const standoff = step.standoff ?? observer.profile.towStandoff ?? 150;
    let latched = null;
    const tried = [];
    const outcomes = [];
    let searches = 0;
    let minR = step.minR ?? 20;
    let relaxed = false;
    let aimCaptured = false;
    const deadline = Date.now() + (step.timeoutMs ?? 100_000);
    for (
      let attempt = 0;
      attempt < (step.attempts ?? 5) && !latched && Date.now() < deadline;
      attempt++
    ) {
      const state = await observer.state();
      const smallest = minR;
      // Rocks knock each other about now; a drifting one is a chase, so take resting ones.
      const suits = (candidate) =>
        Math.hypot(candidate.vx, candidate.vy) <= TOW_MAX_DRIFT &&
        candidate.r >= smallest &&
        candidate.r <= (step.maxR ?? 48) &&
        !tried.includes(candidate.id) &&
        distance(candidate, WORLD.townSquare) > WORLD.townSquare.radius + 120;
      const towable = state.rocks.filter(
        (candidate) => suits(candidate) && candidate.distance < (step.within ?? 900)
      );
      // Isolated rocks first: a crowded one shatters on its neighbours as soon as it moves.
      towable.sort(
        (a, b) => neighbours(state, a) - neighbours(state, b) || a.distance - b.distance
      );
      const rock = towable[0] ?? null;
      if (!rock && searches >= 3 && step.fallbackMinR !== undefined && !relaxed) {
        // Big rocks are scarce in places: settle for a smaller one rather than no scene.
        relaxed = true;
        minR = step.fallbackMinR;
        ctx.log?.(`tow: no rock of r >= ${step.minR} found; accepting r >= ${minR}`);
        attempt--;
        continue;
      }
      if (!rock) {
        // Relaxing the size earns two more looks, from wherever the last search ended.
        if (searches >= (relaxed ? 5 : 3)) {
          return {
            achieved: false,
            reason: `no towable rock (r ${minR}-${step.maxR ?? 48}) within ${step.within ?? 900} after ${searches} searches`,
            tried: tried.length,
            outcomes,
          };
        }
        await searchOutward(observer, state, searches++, {
          wanted: suits,
          within: step.within ?? 900,
        });
        attempt--;
        continue;
      }
      tried.push(rock.id);
      ctx.session.protectedRockId = rock.id;
      for (let throwIndex = 0; throwIndex < (step.throwsPerRock ?? 3) && !latched; throwIndex++) {
        const arrival = await observer.flyTo((s) => rockById(s, rock.id), {
          arrive: rock.r + standoff,
          timeoutMs: 15_000,
          brakeLeadFrames: TOW_BRAKE_LEAD_FRAMES,
        });
        if (!arrival.arrived) {
          let detail = {};
          if (arrival.reason === 'timeout') {
            detail = {
              distance: arrival.distance,
              speed: arrival.speed,
              cargoHover: arrival.cargoHover,
              motionEpochs: arrival.motionEpochs,
              seconds: arrival.seconds,
              ...observer.inputReport(),
            };
          } else {
            // Out of the 900 read circle, or gone from the belt (broken, consumed)?
            const wide = await observer.state(SEARCH_RADAR);
            const still = rockById(wide, rock.id);
            detail = still
              ? { stillThere: true, distance: Math.round(still.distance) }
              : {
                  stillThere: false,
                  lastSeen: arrival.seen && lastSighting(arrival.seen, rock.id),
                };
          }
          outcomes.push({ rock: rock.id, result: `approach ${arrival.reason}`, ...detail });
          break;
        }
        // Throw from a standstill: a ship still coalescing at cruise speed overruns the rock
        // (or rams it) between one read of the game and the next.
        const arrived = await observer.settle();
        await observer
          .waitFor(
            (s) => s?.ship && s.ship.toolCooldown <= 0 && !s.ship.toolFlight,
            8000,
            'tow cable ready'
          )
          .catch(() => null);
        let live = rockById(await observer.state(), rock.id);
        if (!live) {
          outcomes.push({
            rock: rock.id,
            result: 'rock gone before the throw',
            lastSeen: lastSighting(rockById(arrived, rock.id) ? arrived : arrival.state, rock.id),
          });
          break;
        }
        await observer.faceToward(live, { tolerance: 0.06, timeoutMs: 3000 });
        const before = await observer.state();
        live = rockById(before, rock.id);
        if (!live) {
          outcomes.push({ rock: rock.id, result: 'rock gone before the throw' });
          break;
        }
        const gap = live.distance - live.r - before.ship.r;
        if (gap > TOW_REACH) {
          // It drifted out of reach while the ship stopped and turned: close in again.
          outcomes.push({ rock: rock.id, result: `out of reach (gap ${Math.round(gap)})` });
          continue;
        }
        if (!aimCaptured) {
          aimCaptured = true;
          await captureIf(ctx, captures.aim);
        }
        const thrown = await throwTowCable(observer, rock.id);
        outcomes.push({
          rock: rock.id,
          result: thrown.result,
          aimError: Number(Math.abs(observer.headingError(before, live)).toFixed(3)),
          gap: Math.round(gap),
        });
        if (thrown.towId) {
          latched = rockById(thrown.state, thrown.towId) ?? { ...rock, id: thrown.towId };
        }
      }
    }
    if (!latched) {
      return {
        achieved: false,
        reason: `tow never latched (${tried.length} rocks, ${outcomes.length} throws: ${summarizeOutcomes(outcomes)})${pinnedNote(outcomes)}`,
        tried: tried.length,
        outcomes,
      };
    }
    ctx.memo.towedRockId = latched.id;
    ctx.memo.towedRock = latched;
    ctx.memo.towStep = {
      minR: step.minR,
      fallbackMinR: step.fallbackMinR,
      maxR: step.maxR,
      within: step.within,
    };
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
      throws: outcomes.length,
      outcomes,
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
    const losses = [];
    let lastRock = null;
    let pass = null;
    let passes = 0;
    const deadline = Date.now() + (step.timeoutMs ?? 100_000);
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
          losses,
          passes,
        };
      }
      if (state.ship.towId !== rockId) {
        // The rock broke or the cable let go away from the hearth: tow another one.
        lost++;
        losses.push({
          rock: rock ? 'released' : 'destroyed',
          health: lastRock?.health ?? null,
          rockToTown: lastRock ? Math.round(distance(lastRock, WORLD.townSquare)) : null,
          shipToTown: Math.round(distance(state.ship, WORLD.townSquare)),
          braking: observer.braking,
          passes,
        });
        if (lost > (step.retries ?? 4)) {
          return {
            achieved: false,
            reason: `towed rock lost before the hearth ${lost} times (${losses.map((loss) => `${loss.rock} ${loss.rockToTown ?? '?'} from the hearth`).join('; ')})`,
            lost,
            losses,
          };
        }
        ctx.log?.(`deliver: tow lost (${lost}, ${losses.at(-1).rock}), towing another rock`);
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
    return { achieved: false, reason: 'timeout', lost, losses, passes };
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
    let searches = 0;
    let target = null;
    await observer.brake(false);
    // The cargo shatters only on a hard blow (IMPACT.CARGO_SMASH, a 0.4 px/tick speed
    // change), so each pass is a straight run at cruise: back off to a run-up point, then fly
    // past the target's flank close enough that the cargo, trailing straight behind on its
    // cable, meets the target's edge. Tight turns beside the target only nudge it.
    const ended = (state) => {
      const towed = rockById(state, rockId);
      return !towed || state.ship.towId !== rockId
        ? towed
          ? 'tow released'
          : 'towed rock destroyed'
        : null;
    };
    while (Date.now() < deadline) {
      const state = await observer.state(1200);
      const via = ended(state);
      if (via) {
        await captureIf(ctx, captures.impact);
        await sleep(step.afterMs ?? 500);
        await captureIf(ctx, captures.after);
        return { achieved: true, passes, via };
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
          if (searches >= 3) {
            return { achieved: false, reason: 'no second rock within 900 to swing into', passes };
          }
          // Haul the cargo further out and look again.
          await searchOutward(observer, state, searches++, {
            wanted: (rock) =>
              rock.id !== rockId && rock.r >= 16 && distance(rock, WORLD.townSquare) > 300,
            within: 900,
          });
          continue;
        }
      }
      const live = rockById(state, target.id);
      const bearing = Math.atan2(live.y - state.ship.y, live.x - state.ship.x);
      if (distance(state.ship, live) < 320) {
        // Too close for a straight run: back off along the line we came in on.
        await observer.flyTo(
          { x: live.x - Math.cos(bearing) * 460, y: live.y - Math.sin(bearing) * 460 },
          { arrive: 120, timeoutMs: 6000, brakeOnArrive: false }
        );
        continue;
      }
      // Alternate flanks; creep closer each time so the cargo meets more of the target.
      const side = passes % 2 === 0 ? 1 : -1;
      const offset = live.r + state.ship.r + 14 - Math.min(passes * 5, 24);
      const flank = {
        x: live.x + Math.cos(bearing + (side * Math.PI) / 2) * offset,
        y: live.y + Math.sin(bearing + (side * Math.PI) / 2) * offset,
      };
      const line = Math.atan2(flank.y - state.ship.y, flank.x - state.ship.x);
      const beyond = { x: flank.x + Math.cos(line) * 420, y: flank.y + Math.sin(line) * 420 };
      passes++;
      if (passes === 1) {
        await captureIf(ctx, captures.pass);
      }
      // Fly the run to the flank, then hold the line past it for the cargo to follow through.
      await observer.flyTo(flank, { arrive: 40, timeoutMs: 6000, brakeOnArrive: false });
      const through = Date.now() + 1600;
      while (Date.now() < through) {
        const now = await observer.state(1200);
        if (ended(now)) {
          break;
        }
        await observer.steerToward(now, beyond);
        await sleep(TICK_MS);
      }
    }
    return { achieved: false, reason: 'timeout', passes };
  },

  /** Take hull damage by ramming a rock while vulnerable. Captures: impact, after. */
  async ram(ctx, step) {
    const observer = ctx.observer;
    const captures = step.captures ?? {};
    let state = await observer.state();
    const size = { minR: step.minR ?? 24, maxR: step.maxR ?? 70 };
    let rock = pickRock(state, { ...size, within: 900 });
    for (let searches = 0; !rock && searches < 3; searches++) {
      await searchOutward(observer, state, searches, {
        wanted: (candidate) => pickRock({ rocks: [candidate] }, { ...size, within: 1e9 }),
        within: 900,
      });
      state = await observer.state();
      rock = pickRock(state, { ...size, within: 900 });
    }
    if (!rock) {
      return { achieved: false, reason: 'no rock (r 24-70) to ram within 900 after 3 searches' };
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
};

export { UI };
