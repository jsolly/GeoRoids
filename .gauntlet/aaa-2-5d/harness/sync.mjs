// Sync qualification: one scripted run of ramming rocks, towing and flying past rocks
// while two wingmen watch, then the local-ship motion report, a three-pilot comparison of
// every rammed rock, and short clips around the contacts.
//
//   node sync.mjs --client-port 4320 --out DIR [--seconds 60] [--profile desktop]
//                 [--world-renderer canvas2d|webgl2] [--settle-ms 1000]
//
// The run follows a fixed plan (PLAN) on a staged world (`syncScene`: a ring of rocks round
// an open middle, the hauler's cargo one throw north of its start, the field held so the
// staged rocks are the only rocks all run, and every rammed rock heavy metal that a ram knocks
// but can never break, so no ram's target vanishes before the page sees the touch): six rams, each into a
// staged ring rock by name from a run-up on the line from the ring's centre, two laps of the
// ring's middle passing its rocks, the tow of the staged cargo from the hauler's start, and a
// last lap until the run has played `--seconds` of server ticks. Every phase ends on what
// the page reports, never on a wall-clock budget: a ram on the frame the hull touches its
// target, a lap or a haul on a server tick, a flight on arriving; between phases the hauler
// flies back to the ring's centre. Wall-clock bounds only guard a hang, and a phase one ends
// is reported as not achieved and fails the run (exit 3), so a run covers the same rams,
// tow and laps however fast its pages simulate.
//
// A run is only judged on a machine that keeps up. A page that draws a few frames a second
// simulates in bursts and reads its socket late, which measures the machine and not the network
// model, so a run in which any pilot's page drew fewer than LEAST_REPAINTS frames a second over
// any SLOW_STRETCH_MS is thrown out as `machine too slow`, whatever its rocks did (exit 4).
//
// The three pilots draw the world with the Canvas 2D twin by default, because three WebGL2
// pages are too slow on a machine without a graphics card. The motion and rock models are the
// same under either renderer. Three twins are too slow for GitHub's machines, Macs included
// (about 7 frames a second each); a Mac's graphics card draws WebGL2, so there run
//   remote.mjs play --runner mac ... sync.mjs --world-renderer webgl2
//
// Start the stack with netem first, for example
//   node stack.mjs start --checkout DIR --client-port 4320 --netem --delay 75 --loss 0.02
// The motion report is the game's own `window.gameController.motionReport()`: per repaint,
// how far the drawn local hull moved beyond the step its velocity and contacts explain,
// plus the count of hard corrections. From each ram on, every pilot's page records the
// rammed rock and the rocks around it on every simulated frame, each with the server tick it is
// drawn at (`RockMotion.drawnTick`: a predicted rock at the prediction tick, the rest from
// snapshots 100 ms behind, and a rock changing mode on the tick its run from one timeline
// onto the other has reached); the pilots are then compared at every whole tick all three drew.
//
// Rock agreement is judged per rock on its worst tick (the per-rock MAX spread, never a
// median). A tick is judged once the collision has reached every pilot: no pilot's hull has
// been within reach of the rock, or towed it, for `--settle-ms` (default 1000 ms, past a
// contact's trip to the server, the snapshot back to every other pilot and their 100 ms
// interpolation delay at 150 ms one way). Every judged tick of every rock must stay within
// ROCK_AGREEMENT_PX, the same tolerance
// `tests/server/rams-under-latency-keep-every-pilot-in-step.test.ts` holds
// the client model to; the run exits 2 if any rock exceeds it. Judged ticks are split, both
// held to the tolerance: **settled**, and **stalled**, drawn while some pilot's newest
// snapshot was more than STALL_TICKS staler than usual for the way it draws the rock, plus
// RECOVER_MS of easing back. Under 2% loss a lost TCP segment holds every snapshot behind it
// for a retransmit, and a coasting rock carries on with the server's own belt step, so a
// stalled tick is held to the same tolerance. At 150 ms one way a rock drawn from snapshots
// always coasts a few ticks past its newest one; that is its usual age, not a stall. Ticks
// drawn while a contact is still in flight, which no pilot can see before it reaches them, are
// reported beside the verdict with their own worst spread.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { actions } from './actions.mjs';
import { PROFILES } from './browser.mjs';
import { filmstrip, muxClip } from './media.mjs';
import { layoutFor, STAGE_ORIGIN, syncScene } from './scenarios.mjs';
import { Session } from './session.mjs';
import { restartServer } from './stack.mjs';
import {
  DEFAULT_OUT_ROOT,
  ensureDir,
  exitOnSignals,
  intArg,
  log,
  parseArgs,
  sleep,
  stamp,
} from './util.mjs';

/** Two pilots drawing a settled rock further apart than this, at one server tick, fail the run. */
const ROCK_AGREEMENT_PX = 8;
/** A hull this far past touching a rock still counts as near it. */
const NEAR_MARGIN_PX = 40;
/** How many server ticks after a ram its rocks are recorded before they are compared. */
const COMPARE_AFTER_TICKS = 210;
/**
 * The run's plan. Every ram is a staged ring rock by name, approached from the ring's open
 * middle, so every run rams the same rocks in the same order; ring-8 and ring-9 stand on the
 * cargo's side and are left alone. The tow comes last, from the hauler's staged start, so
 * the hauled cargo never lies across a ram's line.
 */
const PLAN = [
  { kind: 'ram', rock: 'ring-0' },
  { kind: 'ram', rock: 'ring-4' },
  { kind: 'cruise' },
  { kind: 'ram', rock: 'ring-2' },
  { kind: 'ram', rock: 'ring-6' },
  { kind: 'cruise' },
  { kind: 'ram', rock: 'ring-11' },
  { kind: 'ram', rock: 'ring-10' },
  { kind: 'tow', rock: 'cargo' },
  { kind: 'cruise', last: true },
];
/** One cruise lap round the ring's middle, in server ticks. */
const CRUISE_TICKS = 420;
/** The cruise circle's radius round the ring's centre: inside the ring, passing its rocks. */
const CRUISE_RADIUS = 300;
/** Where a ram starts: this far from the target's surface, on the line from the ring's centre. */
const RAM_RUN_UP_PX = 150;
/** The tow hauls the cargo this many server ticks, or this far, whichever comes first. */
const TOW_TICKS = 300;
const TOW_PX = 200;
/**
 * Wall-clock bound on one phase. It only guards a hang: every phase ends on a condition the
 * page reports (a touch of the target, a server tick, an arrival), and a phase this guard
 * ends is reported as not achieved and fails the run.
 */
const PHASE_GUARD_MS = 45_000;
/** Two recorded poses further apart than this, in ticks, are not interpolated between. */
const MAX_SAMPLE_GAP_TICKS = 8;
/** A pilot drawing from a snapshot this many ticks (250 ms) staler than usual is stalled... */
const STALL_TICKS = 15;
/** ...and stays stalled this long after its last stale frame, while its rocks ease back. */
const RECOVER_MS = 500;
/**
 * The frames a second every pilot's page must draw for a run to be judged, over the slowest
 * stretch of this length. A rock is drawn 100 ms behind its snapshots, and a page reads its socket
 * between frames: at fewer than 10 a second the wait for the next frame alone uses up that 100 ms,
 * and rocks are guessed past the newest snapshot however good the network is.
 */
const LEAST_REPAINTS = 10;
const SLOW_STRETCH_MS = 3000;

/**
 * Evaluated in the page: on every simulated frame, remember the wall time this pilot's hull
 * was last near (or towing) each rock, and record each watched rock's drawn pose with the
 * server tick it is drawn at (the prediction tick for a predicted rock, the interpolation tick
 * otherwise), so pilots can be compared at one tick without extrapolating. The recorder rides
 * on `RockMotion.present`, which the game loop calls once per simulated frame after the rocks
 * are placed, so a slow page that runs several frames per repaint still records every tick.
 */
function watchRocks(margin) {
  if (window.__sync) {
    return;
  }
  const sync = {
    near: new Map(),
    watched: new Map(),
    targets: new Set(),
    touches: new Map(),
    repaints: [],
  };
  window.__sync = sync;
  const repaint = (at) => {
    sync.repaints.push(at);
    requestAnimationFrame(repaint);
  };
  requestAnimationFrame(repaint);
  const record = () => {
    const controller = window.gameController;
    const network = controller?.getNetworkManager?.();
    const ship = controller?.getCurrPlayer?.()?.ship;
    const belt = controller?.getCurrRoidBelt?.();
    if (!(network && ship && belt)) {
      return;
    }
    const now = Date.now();
    const reach = ship.r + margin;
    for (const roid of belt.getRoids()) {
      const distance = Math.hypot(
        roid.position.x - ship.position.x,
        roid.position.y - ship.position.y
      );
      if (distance < roid.r + reach || ship.harpoonTargetId === roid.id) {
        sync.near.set(roid.id, now);
      }
    }
    const rockMotion = network.rockMotion;
    // A ram's target counts as touched on a frame the hull's contact left it touching the
    // predicted rock, the body the contact solver met (`resolveLocalShipContacts`).
    for (const rock of rockMotion.predicted()) {
      const id = rock.roid.id;
      if (!sync.targets.has(id)) {
        continue;
      }
      const gap =
        Math.hypot(rock.body.position.x - ship.position.x, rock.body.position.y - ship.position.y) -
        rock.roid.r -
        ship.r;
      if (gap <= 4) {
        sync.touches.set(id, (sync.touches.get(id) ?? 0) + 1);
      }
    }
    if (sync.watched.size === 0) {
      return;
    }
    const predicted = new Set(rockMotion.predicted().map((rock) => rock.roid.id));
    for (const [id, samples] of sync.watched) {
      const roid = belt.getById(id);
      // The tick the rock is drawn at, a mode change's run between timelines included, and
      // the tick its mode draws at, which the stall windows read.
      const tick = rockMotion.drawnTick(id);
      const lead = predicted.has(id)
        ? network.netClock.predictionTick()
        : network.netClock.interpolationTick();
      if (!roid || !Number.isFinite(tick) || tick <= 0 || !Number.isFinite(lead)) {
        continue;
      }
      if (samples.length >= 600) {
        samples.shift();
      }
      samples.push({
        tick,
        lead,
        x: roid.position.x,
        y: roid.position.y,
        at: now,
        nearAt: sync.near.get(id) ?? null,
        predicted: predicted.has(id),
        newest: network.netClock.newestSnapshotTick(),
      });
    }
  };
  const rockMotion = window.gameController?.getNetworkManager?.()?.rockMotion;
  if (!rockMotion) {
    throw new Error('sync: the page has no rock motion to record');
  }
  const present = rockMotion.present.bind(rockMotion);
  rockMotion.present = () => {
    present();
    record();
  };
}

/** Evaluated in the page: count the hull's touches of rock `id` from now on; returns the count. */
function targetRock(id) {
  window.__sync.targets.add(id);
  return window.__sync.touches.get(id) ?? 0;
}

/** Evaluated in the page: how many frames the hull has touched rock `id`. */
function readTouches(id) {
  return window.__sync.touches.get(id) ?? 0;
}

/** Evaluated in the page: start recording these rocks' drawn poses. */
function watchRockIds(ids) {
  for (const id of ids) {
    if (!window.__sync.watched.has(id)) {
      window.__sync.watched.set(id, []);
    }
  }
}

/** Evaluated in the page: the recorded poses of these rocks, and stop recording them. */
function takeRockHistory(ids) {
  const out = {};
  for (const id of ids) {
    out[id] = window.__sync.watched.get(id) ?? [];
    window.__sync.watched.delete(id);
  }
  return out;
}

/** Evaluated in the page: the game's motion report, optionally starting a new one. */
function readMotionReport(reset) {
  return window.gameController?.motionReport?.(reset) ?? null;
}

/**
 * Evaluated in the page: its repaints a second over the slowest `stretchMs` since the run began, and
 * when that stretch began. A page that never got that far, such as one too slow to press Enter
 * Universe on, is watched for one stretch from now instead.
 */
async function readSlowestRepaints(stretchMs) {
  let times = window.__sync?.repaints;
  if (!times) {
    times = [performance.now()];
    while (times.at(-1) - times[0] < stretchMs) {
      times.push(await new Promise((done) => requestAnimationFrame(done)));
    }
  }
  times = [...times, performance.now()];
  let slowest = Number.POSITIVE_INFINITY;
  let began = 0;
  let from = 0;
  for (let to = 1; to < times.length; to++) {
    // The last repaint at least a stretch before this one: only whole stretches count.
    while (from + 1 < to && times[to] - times[from + 1] >= stretchMs) {
      from += 1;
    }
    const elapsed = times[to] - times[from];
    const rate = ((to - from) * 1000) / elapsed;
    if (elapsed >= stretchMs && rate < slowest) {
      slowest = rate;
      began = times[from];
    }
  }
  if (!Number.isFinite(slowest)) {
    throw new Error('sync: the run was too short to read its frame rate');
  }
  return { rate: Number(slowest.toFixed(1)), at: performance.timeOrigin + began };
}

/** Evaluated in the page: the rocks nearest this pilot's hull, closest first. */
function readNearbyRockIds(limit) {
  const controller = window.gameController;
  const ship = controller?.getCurrPlayer?.()?.ship;
  const belt = controller?.getCurrRoidBelt?.();
  if (!(ship && belt)) {
    return [];
  }
  return belt
    .getRoids()
    .filter((roid) => roid.health > 0)
    .map((roid) => ({
      id: roid.id,
      distance: Math.hypot(roid.position.x - ship.position.x, roid.position.y - ship.position.y),
    }))
    .filter((entry) => entry.distance < 600)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit)
    .map((entry) => entry.id);
}

/** One pilot's drawn pose of a rock at server tick `tick`, between two recorded repaints. */
function poseAt(samples, tick) {
  for (let index = 1; index < samples.length; index++) {
    const before = samples[index - 1];
    const after = samples[index];
    if (before.tick <= tick && after.tick >= tick) {
      const span = after.tick - before.tick;
      if (span > MAX_SAMPLE_GAP_TICKS) {
        return null;
      }
      const share = span === 0 ? 0 : (tick - before.tick) / span;
      return {
        x: before.x + (after.x - before.x) * share,
        y: before.y + (after.y - before.y) * share,
        at: after.at,
        nearAt: after.nearAt,
        predicted: after.predicted,
        newest: after.newest,
      };
    }
  }
  return null;
}

/**
 * How far a drawn rock's tick runs past the newest snapshot: a predicted rock's prediction
 * tick, or the tick a rock drawn from snapshots is shown at (negative while it is heard).
 */
function snapshotAge(sample) {
  return (sample.predicted ? sample.lead : sample.tick) - sample.newest;
}

/** A pilot's median snapshot age for each way it draws a rock. */
function usualSnapshotAges(history) {
  const usual = (predicted) => {
    const ages = Object.values(history)
      .flat()
      .filter((sample) => sample.predicted === predicted)
      .map(snapshotAge)
      .sort((a, b) => a - b);
    return ages.length === 0 ? 0 : ages[Math.floor(ages.length / 2)];
  };
  return { predicted: usual(true), interpolated: usual(false) };
}

/**
 * The wall-time windows in which a pilot's snapshots had stalled: it drew the rock from one more
 * than `STALL_TICKS` older than its usual age for the way it draws it (a lost TCP segment holds
 * every snapshot behind it, so the rock carries on from what the pilot last heard). Each is
 * carried `RECOVER_MS` past its last such frame while the rock eases back onto what it missed.
 */
function stallWindows(track, usualAges) {
  const windows = [];
  for (const sample of track) {
    const usual = sample.predicted ? usualAges.predicted : usualAges.interpolated;
    if (snapshotAge(sample) <= usual + STALL_TICKS) {
      continue;
    }
    const last = windows.at(-1);
    if (last && sample.at <= last.to) {
      last.to = sample.at + RECOVER_MS;
    } else {
      windows.push({ from: sample.at, to: sample.at + RECOVER_MS });
    }
  }
  return windows;
}

/**
 * Judge one rock from every pilot's recorded poses, at every whole server tick all of them
 * drew. A tick is **in flight** while some pilot's hull was near the rock within `settleMs`;
 * otherwise **stalled** while some pilot is in or recovering from a snapshot stall
 * (`stallWindows`); otherwise **settled**. Settled and stalled ticks are both held to
 * `ROCK_AGREEMENT_PX` on their worst tick; in-flight ticks are reported beside them.
 */
function judgeRock(names, tracks, usualAges, rockId, rammed, settleMs) {
  const missing = names.filter((_, index) => tracks[index].length < 2);
  const result = {
    id: rockId,
    rammed,
    missing,
    comparedTicks: 0,
    settledTicks: 0,
    maxSettledSpreadPx: null,
    worstSettled: null,
    inFlightTicks: 0,
    maxInFlightSpreadPx: null,
    worstInFlight: null,
    stalledTicks: 0,
    maxStalledSpreadPx: null,
    worstStalled: null,
    maxJudgedSpreadPx: null,
    pass: true,
  };
  if (missing.length > 0) {
    return result;
  }
  const stalls = tracks.map((track, index) => stallWindows(track, usualAges[index]));
  const from = Math.ceil(Math.max(...tracks.map((track) => track[0].tick)));
  const to = Math.floor(Math.min(...tracks.map((track) => track.at(-1).tick)));
  for (let tick = from; tick <= to; tick++) {
    const poses = tracks.map((track) => poseAt(track, tick));
    if (poses.some((pose) => pose === null)) {
      continue;
    }
    let spread = 0;
    for (const a of poses) {
      for (const b of poses) {
        spread = Math.max(spread, Math.hypot(a.x - b.x, a.y - b.y));
      }
    }
    spread = Number(spread.toFixed(2));
    const near = poses.some((pose) => pose.nearAt !== null && pose.at - pose.nearAt <= settleMs);
    const stalled = poses.some((pose, index) =>
      stalls[index].some((window) => pose.at >= window.from && pose.at <= window.to)
    );
    const kind = near ? 'InFlight' : stalled ? 'Stalled' : 'Settled';
    const sample = {
      tick,
      spreadPx: spread,
      pilots: poses.map((pose, index) => ({
        pilot: names[index],
        predicted: pose.predicted,
        x: Number(pose.x.toFixed(2)),
        y: Number(pose.y.toFixed(2)),
        nearAgoMs: pose.nearAt === null ? null : pose.at - pose.nearAt,
        snapshotAgeTicks: Number((tick - pose.newest).toFixed(1)),
      })),
    };
    result.comparedTicks += 1;
    const lower = kind.charAt(0).toLowerCase() + kind.slice(1);
    result[`${lower}Ticks`] += 1;
    if (result[`max${kind}SpreadPx`] === null || spread > result[`max${kind}SpreadPx`]) {
      result[`max${kind}SpreadPx`] = spread;
      result[`worst${kind}`] = sample;
    }
  }
  const judged = [result.maxSettledSpreadPx, result.maxStalledSpreadPx].filter(
    (spread) => spread !== null
  );
  result.maxJudgedSpreadPx = judged.length === 0 ? null : Math.max(...judged);
  result.pass = result.maxJudgedSpreadPx === null || result.maxJudgedSpreadPx <= ROCK_AGREEMENT_PX;
  return result;
}

/**
 * The rammed rock and the rocks nearest the rammer, which take the rebounds, recorded by
 * every pilot from the ram on and judged by `judgeRock`.
 */
async function compareRock(session, ram, settleMs) {
  const { rockId: id, nearby, tick: ramTick } = ram;
  const pilots = [session.observer, ...session.wingmen];
  const names = pilots.map((pilot) => pilot.name);
  const ids = [...new Set([id, ...nearby])];
  await waitForTick(session.observer, ramTick + COMPARE_AFTER_TICKS);
  const histories = await Promise.all(
    pilots.map((pilot) => pilot.page.evaluate(takeRockHistory, ids).catch(() => ({})))
  );
  const usualAges = histories.map(usualSnapshotAges);
  return {
    id,
    rocks: ids.length,
    usualSnapshotAgeTicks: Object.fromEntries(
      names.map((name, index) => [
        name,
        {
          predicted: Number(usualAges[index].predicted.toFixed(1)),
          interpolated: Number(usualAges[index].interpolated.toFixed(1)),
        },
      ])
    ),
    perRock: ids.map((rockId) =>
      judgeRock(
        names,
        histories.map((history) => history[rockId] ?? []),
        usualAges,
        rockId,
        rockId === id,
        settleMs
      )
    ),
    histories: Object.fromEntries(names.map((name, index) => [name, histories[index]])),
  };
}

/** Every rock of every comparison judged on its worst settled or stalled tick. */
function rockAgreement(comparisons, settleMs) {
  const rocks = comparisons.flatMap((comparison) =>
    comparison.perRock.map((rock) => ({ ram: comparison.id, ...rock }))
  );
  const judged = rocks.filter((rock) => rock.maxJudgedSpreadPx !== null);
  const worst = judged.reduce(
    (top, rock) => (top && top.maxJudgedSpreadPx >= rock.maxJudgedSpreadPx ? top : rock),
    null
  );
  const worstInFlight = rocks
    .filter((rock) => rock.inFlightTicks > 0)
    .reduce(
      (top, rock) => (top && top.maxInFlightSpreadPx >= rock.maxInFlightSpreadPx ? top : rock),
      null
    );
  return {
    tolerancePx: ROCK_AGREEMENT_PX,
    settleMs,
    rocksJudged: judged.length,
    judgedTicks: judged.reduce((sum, rock) => sum + rock.settledTicks + rock.stalledTicks, 0),
    worstRockMaxSpreadPx: worst?.maxJudgedSpreadPx ?? null,
    worstRock: worst
      ? {
          ram: worst.ram,
          id: worst.id,
          sample:
            worst.maxJudgedSpreadPx === worst.maxSettledSpreadPx
              ? worst.worstSettled
              : worst.worstStalled,
        }
      : null,
    failingRocks: judged
      .filter((rock) => !rock.pass)
      .map((rock) => ({ ram: rock.ram, id: rock.id, maxSpreadPx: rock.maxJudgedSpreadPx })),
    settledTicks: rocks.reduce((sum, rock) => sum + rock.settledTicks, 0),
    worstSettledSpreadPx: rocks.reduce(
      (top, rock) =>
        rock.maxSettledSpreadPx === null ? top : Math.max(top ?? 0, rock.maxSettledSpreadPx),
      null
    ),
    inFlightTicks: rocks.reduce((sum, rock) => sum + rock.inFlightTicks, 0),
    worstInFlightSpreadPx: worstInFlight?.maxInFlightSpreadPx ?? null,
    stalledTicks: rocks.reduce((sum, rock) => sum + rock.stalledTicks, 0),
    worstStalledSpreadPx: rocks.reduce(
      (top, rock) =>
        rock.maxStalledSpreadPx === null ? top : Math.max(top ?? 0, rock.maxStalledSpreadPx),
      null
    ),
    pass: judged.length > 0 && judged.every((rock) => rock.pass),
  };
}

/** Until the page has heard server tick `tick`; returns the tick heard. Guarded against a hang. */
async function waitForTick(pilot, tick) {
  const guard = Date.now() + PHASE_GUARD_MS;
  for (;;) {
    const heard = await pilot.serverTick();
    if (heard >= tick) {
      return heard;
    }
    if (Date.now() > guard) {
      throw new Error(`${pilot.name} never heard server tick ${tick} (last ${heard})`);
    }
    await sleep(100);
  }
}

function between(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Fly the observer to `point` and stop there; a hang is a failed phase. */
async function flyBack(observer, point) {
  const flown = await observer.flyTo(point, { arrive: 60, timeoutMs: PHASE_GUARD_MS });
  if (!flown.arrived) {
    return {
      achieved: false,
      reason: `never reached ${Math.round(point.x)},${Math.round(point.y)}`,
    };
  }
  await observer.settle();
  return { achieved: true };
}

/**
 * Ram the staged rock `name`: back to the ring's centre, out to a run-up point
 * `RAM_RUN_UP_PX` short of the rock on the line from the centre, then straight into it until
 * the page reports the hull touching that rock, then back to the centre.
 */
async function ramStaged(ctx, name) {
  const observer = ctx.observer;
  const id = ctx.stage.rocks[name]?.id;
  if (!id) {
    throw new Error(`The staged scene has no rock named ${name}`);
  }
  const centre = ctx.centre;
  const home = await flyBack(observer, centre);
  if (!home.achieved) {
    return home;
  }
  let state = await observer.state();
  let rock = state.rocks.find((candidate) => candidate.id === id);
  if (!rock) {
    return { achieved: false, reason: `${name} (${id}) is not in view from the centre` };
  }
  const out = between(rock, centre);
  const runUp = out - rock.r - state.ship.r - RAM_RUN_UP_PX;
  const launch = {
    x: centre.x + ((rock.x - centre.x) / out) * runUp,
    y: centre.y + ((rock.y - centre.y) / out) * runUp,
  };
  const launched = await flyBack(observer, launch);
  if (!launched.achieved) {
    return launched;
  }
  const report = await observer.page.evaluate(readMotionReport, false);
  const touches = await observer.page.evaluate(targetRock, id);
  await observer.brake(false);
  const guard = Date.now() + PHASE_GUARD_MS;
  for (;;) {
    const touched = await observer.page.evaluate(readTouches, id);
    const now = await observer.page.evaluate(readMotionReport, false);
    if (touched > touches && now.localContacts > report.localContacts) {
      break;
    }
    if (Date.now() > guard) {
      await observer.brake(true);
      return { achieved: false, reason: `the hull never touched ${name} (hang guard)` };
    }
    state = await observer.state();
    rock = state.rocks.find((candidate) => candidate.id === id);
    if (!rock) {
      return { achieved: false, reason: `${name} left view during the run-up` };
    }
    await observer.steerToward(state, rock);
    await sleep(40);
  }
  const at = Date.now();
  const tick = await observer.serverTick();
  ctx.session.mark('ram', { rockId: id });
  const nearby = await observer.page.evaluate(readNearbyRockIds, 5).catch(() => []);
  await Promise.all(
    [ctx.session.observer, ...ctx.session.wingmen].map((pilot) =>
      pilot.page.evaluate(watchRockIds, [id, ...nearby]).catch(() => null)
    )
  );
  // Back to the open middle; the blow reaches every pilot meanwhile.
  const back = await flyBack(observer, centre);
  return {
    achieved: back.achieved,
    reason: back.reason ?? null,
    ram: { name, rockId: id, at, tick, nearby: nearby.filter((other) => other !== id) },
  };
}

/** Fly a lap round the ring's middle, passing its rocks, until server tick `until`. */
async function cruiseUntil(ctx, until) {
  const observer = ctx.observer;
  const centre = ctx.centre;
  await observer.brake(false);
  const guard =
    Date.now() + PHASE_GUARD_MS + Math.max(0, until - (await observer.serverTick())) * 50;
  for (;;) {
    if ((await observer.serverTick()) >= until) {
      return { achieved: true };
    }
    if (Date.now() > guard) {
      return { achieved: false, reason: 'the cruise hung (hang guard)' };
    }
    const state = await observer.state();
    const bearing = Math.atan2(state.ship.y - centre.y, state.ship.x - centre.x);
    const ahead = bearing + 0.55;
    await observer.steerToward(state, {
      x: centre.x + Math.cos(ahead) * CRUISE_RADIUS,
      y: centre.y + Math.sin(ahead) * CRUISE_RADIUS,
    });
    await sleep(80);
  }
}

/**
 * Tow the staged cargo from the hauler's staged start, let it go, and come back to the ring's
 * middle. Each step ends on what the page reports: the latch, the server ticks hauled, the
 * line gone, the arrival.
 */
async function towStaged(ctx, name) {
  const observer = ctx.observer;
  const start = await flyBack(observer, ctx.start);
  if (!start.achieved) {
    return start;
  }
  ctx.session.mark('tow');
  const tow = await actions.tow(ctx, {
    rock: name,
    dragTicks: TOW_TICKS,
    dragPx: TOW_PX,
    guardMs: PHASE_GUARD_MS,
  });
  if (tow?.achieved === false) {
    return { achieved: false, reason: tow.reason ?? 'the tow failed' };
  }
  await observer.tool();
  const released = await observer
    .waitFor((state) => state?.ship && !state.ship.towId, PHASE_GUARD_MS, 'the line let go')
    .then(() => true)
    .catch(() => false);
  if (!released) {
    return { achieved: false, reason: 'the line never let go' };
  }
  return await flyBack(observer, ctx.centre);
}

/** Each pilot's repaints per second over the run, from the motion reports. */
function repaintRates(observer, wingmen, seconds) {
  return [observer, ...wingmen].map((report) =>
    report !== null && report !== undefined ? Number((report.renders / seconds).toFixed(1)) : null
  );
}

/** What a run can end as: its name, what it means and the exit code. */
const VERDICT = {
  inStep: { name: 'in step', exit: 0, meaning: 'every rock was drawn alike by every pilot' },
  outOfStep: {
    name: 'out of step',
    exit: 2,
    meaning: `a rock was drawn further apart than ${ROCK_AGREEMENT_PX} px`,
  },
  planNotRun: {
    name: 'plan not run',
    exit: 3,
    meaning: 'a phase was not achieved or no rock could be judged (see phases in sync.json)',
  },
  unmeasured: {
    name: 'not measured',
    exit: 1,
    meaning: "the pages' frame rates are unknown, so nothing can be said about the game",
  },
  tooSlow: {
    name: 'machine too slow',
    exit: 4,
    meaning:
      `a page drew fewer than ${LEAST_REPAINTS} frames a second for ${SLOW_STRETCH_MS / 1000} s ` +
      '(see slowestStretches), so this run says nothing about the game; ' +
      `every page needs at least ${LEAST_REPAINTS}: run it on a Mac with --world-renderer webgl2`,
  },
};

/** Each page's slowest stretch: its rate, when it began in the run and which phase that was. */
async function slowestStretches(session) {
  const start = session.marks.find((mark) => mark.name === 'clip-start');
  return await Promise.all(
    [session.observer, ...session.wingmen].map(async (pilot) => {
      const { rate, at } = await Promise.race([
        pilot.page.evaluate(readSlowestRepaints, SLOW_STRETCH_MS),
        sleep(PHASE_GUARD_MS).then(() => {
          throw new Error(`${pilot.name}'s page never answered`);
        }),
      ]);
      const phase = session.marks.findLast(
        (mark) => mark.name.startsWith('phase-') && mark.epoch <= at
      );
      return {
        pilot: pilot.name,
        repaintsPerSecond: rate,
        secondsIn: start ? Number(((at - start.epoch) / 1000).toFixed(1)) : null,
        during: phase?.name ?? 'before the first ram',
      };
    })
  );
}

/** The machine is judged first: what a starved run measured is not the game. */
function verdictOf(slowest, agreement, plan) {
  if (slowest === null) {
    return VERDICT.unmeasured;
  }
  if (slowest.some(({ repaintsPerSecond }) => repaintsPerSecond < LEAST_REPAINTS)) {
    return VERDICT.tooSlow;
  }
  if (agreement.failingRocks.length > 0) {
    return VERDICT.outOfStep;
  }
  return plan.pass && agreement.pass ? VERDICT.inStep : VERDICT.planNotRun;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const clientPort = intArg(options['client-port'], 4320);
  const seconds = intArg(options.seconds, 60);
  const worldRenderer = options['world-renderer'] ?? 'canvas2d';
  if (worldRenderer !== 'canvas2d' && worldRenderer !== 'webgl2') {
    throw new Error(`--world-renderer must be canvas2d or webgl2, not ${worldRenderer}`);
  }
  // Drawn small, so three pages keep up: how sharp a rock is drawn does not change where.
  const rendererQuery =
    worldRenderer === 'canvas2d' ? '?worldRenderer=canvas2d' : '?performance=1&renderDpr=0.75';
  const settleMs = intArg(options['settle-ms'], 1000);
  const out = resolve(options.out ?? join(DEFAULT_OUT_ROOT, `sync-${stamp()}`));
  ensureDir(out);
  const profile = options.profile ?? 'desktop';
  // A fresh world from the stack's seed, staged with only the sync scene's rocks.
  const stack = await restartServer(clientPort);
  const serverOrigin = `http://127.0.0.1:${stack.serverPort}`;
  const standing = await fetch(`${serverOrigin}/harness/scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ worker: false, spiders: false }),
  });
  if (!standing.ok) {
    throw new Error(`The stage server refused the scene: ${await standing.text()}`);
  }
  const session = new Session({
    baseUrl: options.url ?? `http://127.0.0.1:${clientPort}/${rendererQuery}`,
    observerProfile: profile,
    observerKit: 'hauler',
    wingmanKits: ['scout', 'hauler'],
    pilots: 3,
    outDir: out,
    prefix: 'sync--',
    sound: false,
  });
  const ctx = { session, memo: {}, log, capture: (name) => session.capture(name) };
  const rams = [];
  const comparisons = [];
  const phases = [];
  let report = null;
  let wingmenReports = [];
  let slowest = null;
  let runTicks = null;
  try {
    await session.open();
    ctx.observer = session.observer;
    await session.joinAll({ startWingmen: false });
    const scene = syncScene(layoutFor(PROFILES[profile], STAGE_ORIGIN), {
      rammed: PLAN.filter((step) => step.kind === 'ram').map((step) => step.rock),
    });
    ctx.stage = await session.stage(scene, serverOrigin);
    ctx.centre = scene.centre;
    ctx.start = scene.observer;
    session.startWingmen();
    await Promise.all(
      [session.observer, ...session.wingmen].map((pilot) =>
        pilot.page.evaluate(watchRocks, NEAR_MARGIN_PX)
      )
    );
    await actions.waitVulnerable(ctx, { timeoutMs: 15_000 });
    await session.observer.page.evaluate(readMotionReport, true);
    await Promise.all(session.wingmen.map((pilot) => pilot.page.evaluate(readMotionReport, true)));
    session.mark('clip-start');
    const firstTick = await session.observer.serverTick();
    const pendingComparisons = [];
    for (const step of PLAN) {
      const started = Date.now();
      const startedTick = await session.observer.serverTick();
      session.mark(`phase-${step.kind}`);
      let outcome;
      if (step.kind === 'ram') {
        outcome = await ramStaged(ctx, step.rock);
        if (outcome.ram) {
          rams.push(outcome.ram);
          pendingComparisons.push(
            compareRock(session, outcome.ram, settleMs).then((comparison) =>
              comparisons.push(comparison)
            )
          );
        }
      } else if (step.kind === 'tow') {
        outcome = await towStaged(ctx, step.rock);
      } else {
        // The last lap runs until the run has played `--seconds` of server ticks.
        const until = step.last
          ? Math.max(startedTick + CRUISE_TICKS, firstTick + seconds * 60)
          : startedTick + CRUISE_TICKS;
        outcome = await cruiseUntil(ctx, until);
      }
      phases.push({
        kind: step.kind,
        rock: step.rock ?? null,
        achieved: outcome.achieved,
        reason: outcome.reason ?? null,
        ticks: (await session.observer.serverTick()) - startedTick,
        ms: Date.now() - started,
      });
      if (!outcome.achieved) {
        log(`phase ${step.kind} ${step.rock ?? ''} not achieved: ${outcome.reason}`);
      }
    }
    runTicks = (await session.observer.serverTick()) - firstTick;
    await Promise.all(pendingComparisons);
    session.mark('clip-end');
    report = await session.observer.page.evaluate(readMotionReport, false);
    wingmenReports = await Promise.all(
      session.wingmen.map((pilot) => pilot.page.evaluate(readMotionReport, false))
    );
  } finally {
    // Read even when the run broke off: a page too slow to play is the likeliest reason.
    slowest = await slowestStretches(session).catch((error) => {
      log(`the pages' frame rates could not be read: ${error.message}`);
      return null;
    });
    const closed = await session.close().catch((error) => ({ error: String(error) }));
    const clips = [];
    if (closed?.video && existsSync(closed.video)) {
      const clipsDir = ensureDir(join(out, 'clips'));
      const start = session.marks.find((mark) => mark.name === 'clip-start');
      const finish = session.marks.findLast((mark) => mark.name === 'clip-end');
      const windows = [
        ...(start && finish ? [{ name: 'full', from: start.epoch, to: finish.epoch }] : []),
        ...session.marks
          .filter((mark) => mark.name === 'ram' || mark.name === 'tow')
          .slice(0, 8)
          .map((mark, index) => ({
            name: mark.name === 'ram' ? `ram-${index + 1}` : 'tow',
            from: mark.epoch - 1200,
            to: mark.epoch + (mark.name === 'ram' ? 1800 : 10_000),
          })),
      ];
      for (const window of windows) {
        const clip = join(clipsDir, `${window.name}.mp4`);
        try {
          muxClip({
            video: closed.video,
            videoStartEpoch: closed.videoStartEpoch,
            audio: null,
            startEpoch: window.from,
            endEpoch: window.to,
            out: clip,
            workDir: join(out, '.work', window.name),
          });
          const strip = join(clipsDir, `${window.name}-filmstrip.jpg`);
          filmstrip(clip, strip, {
            count: window.name === 'full' ? 24 : 16,
            columns: window.name === 'full' ? 6 : 4,
            width: 360,
            label: window.name,
          });
          clips.push({ name: window.name, clip, filmstrip: strip });
        } catch (error) {
          clips.push({ name: window.name, error: String(error) });
        }
      }
      rmSync(closed.video, { force: true });
    }
    rmSync(join(out, '.work'), { recursive: true, force: true });
    rmSync(join(out, '.video-raw'), { recursive: true, force: true });
    const agreement = rockAgreement(comparisons, settleMs);
    const clipStart = session.marks.find((mark) => mark.name === 'clip-start');
    const clipEnd = session.marks.findLast((mark) => mark.name === 'clip-end');
    const runSeconds =
      clipStart && clipEnd ? Number(((clipEnd.epoch - clipStart.epoch) / 1000).toFixed(1)) : null;
    const plan = {
      phases: PLAN.length,
      achieved: phases.filter((phase) => phase.achieved).length,
      rams: rams.length,
      plannedRams: PLAN.filter((step) => step.kind === 'ram').length,
      pass: phases.length === PLAN.length && phases.every((phase) => phase.achieved),
    };
    const verdict = verdictOf(slowest, agreement, plan);
    if (verdict === VERDICT.tooSlow || verdict === VERDICT.unmeasured) {
      // The measured spreads stay for whoever looks into the machine, but they judge nothing.
      agreement.pass = null;
    }
    const summary = {
      verdict: verdict.name,
      seconds,
      runSeconds,
      runTicks,
      worldRenderer,
      repaintsPerSecond: repaintRates(report, wingmenReports, runSeconds ?? seconds),
      slowestStretches: slowest,
      repaintsNeeded: LEAST_REPAINTS,
      plan,
      observer: report,
      wingmen: wingmenReports,
      rams,
      phases,
      rockAgreement: agreement,
      rockComparisons: comparisons,
      clips,
      pageErrors: closed?.errors ?? null,
    };
    // Every pilot's recorded rock poses, kept beside the summary for inspection.
    writeFileSync(
      join(out, 'rock-histories.json'),
      `${JSON.stringify(comparisons.map(({ id, histories }) => ({ id, histories })))}\n`
    );
    for (const comparison of comparisons) {
      delete comparison.histories;
    }
    writeFileSync(join(out, 'sync.json'), `${JSON.stringify(summary, null, 2)}\n`);
    process.stdout.write(
      `${JSON.stringify(
        {
          verdict: verdict.name,
          worldRenderer,
          runSeconds,
          runTicks,
          repaintsPerSecond: repaintRates(report, wingmenReports, runSeconds ?? seconds),
          slowestStretches: slowest,
          repaintsNeeded: LEAST_REPAINTS,
          observer: report,
          plan,
          rams: rams.map((ram) => ram.rockId),
          rockComparisons: comparisons.length,
          rockAgreement: { ...agreement, worstRock: agreement.worstRock?.id ?? null },
          out: join(out, 'sync.json'),
        },
        null,
        2
      )}\n`
    );
    log(`${verdict.name}: ${verdict.meaning}`);
    process.exitCode = verdict.exit;
  }
}

exitOnSignals();
main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode ||= 1;
});
