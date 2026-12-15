// Sync qualification: one scripted run of ramming rocks, towing and flying past rocks
// while two wingmen watch, then the local-ship motion report, a three-pilot comparison of
// every rammed rock, and short clips around the contacts.
//
//   node sync.mjs --client-port 4320 --out DIR [--seconds 60] [--profile desktop]
//                 [--world-renderer canvas2d|webgl2] [--settle-ms 1000]
//
// The three pilots draw the world with the Canvas 2D twin by default. This machine has no
// GPU: three WebGL2 pages on SwiftShader repaint about four times a second, and a page that
// starved simulates in bursts and reads its socket a quarter second late, which measures the
// CPU rather than the network model. The motion and rock models are the same under either
// renderer; pass `--world-renderer webgl2` to measure them under the WebGL2 renderer anyway.
// The summary records each pilot's repaint rate so a starved run is visible.
//
// Start the stack with netem first, for example
//   node stack.mjs start --checkout DIR --client-port 4320 --netem --delay 75 --loss 0.02
// The motion report is the game's own `window.gameController.motionReport()`: per repaint,
// how far the drawn local hull moved beyond the step its velocity and contacts explain,
// plus the count of hard corrections. From each ram on, every pilot's page records the
// rammed rock and the rocks around it on every simulated frame, each with the server tick it is
// drawn at (a predicted rock at the prediction tick, the rest from snapshots 100 ms behind);
// the pilots are then compared at every whole tick all three drew.
//
// Rock agreement is judged per rock on its worst tick (the per-rock MAX spread, never a
// median). A tick is judged once the collision has reached every pilot: no pilot's hull has
// been within reach of the rock, or towed it, for `--settle-ms` (default 1000 ms, past a
// contact's trip to the server, the snapshot back to every other pilot and their 100 ms
// interpolation delay at 150 ms one way). Every judged tick of every rock must stay within
// ROCK_AGREEMENT_PX, the same tolerance
// `tests/server/rams-under-latency-keep-every-pilot-in-step.test.ts` holds
// the client model to; the run exits 2 if any rock exceeds it. Judged ticks are split, both
// held to the tolerance: **settled**, and **stalled**, drawn while some pilot's snapshots
// had stalled (its newest snapshot more than STALL_TICKS staler than its usual age, plus
// RECOVER_MS of easing back; under 2% loss a lost TCP segment holds every snapshot behind it
// for a retransmit). Ticks drawn while a contact is still in flight, which no pilot can see
// before it reaches them, are reported beside the verdict with their own worst spread.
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
/** How long after a ram its rocks are recorded before they are compared. */
const COMPARE_AFTER_MS = 3500;
/** Two recorded poses further apart than this, in ticks, are not interpolated between. */
const MAX_SAMPLE_GAP_TICKS = 8;
/** A pilot drawing from a snapshot this many ticks (250 ms) staler than usual is stalled... */
const STALL_TICKS = 15;
/** ...and stays stalled this long after its last stale frame, while its rocks ease back. */
const RECOVER_MS = 500;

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
  const sync = { near: new Map(), watched: new Map() };
  window.__sync = sync;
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
    if (sync.watched.size === 0) {
      return;
    }
    const predicted = new Set(network.rockMotion.predicted().map((rock) => rock.roid.id));
    for (const [id, samples] of sync.watched) {
      const roid = belt.getById(id);
      const tick = predicted.has(id)
        ? network.netClock.predictionTick()
        : network.netClock.interpolationTick();
      if (!roid || !Number.isFinite(tick) || tick <= 0) {
        continue;
      }
      if (samples.length >= 600) {
        samples.shift();
      }
      samples.push({
        tick,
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

/** How far behind its own prediction tick a pilot's newest snapshot usually is. */
function usualSnapshotAge(history) {
  const ages = Object.values(history)
    .flat()
    .filter((sample) => sample.predicted)
    .map((sample) => sample.tick - sample.newest)
    .sort((a, b) => a - b);
  return ages.length === 0 ? 0 : ages[Math.floor(ages.length / 2)];
}

/**
 * The wall-time windows in which a pilot drew a predicted rock from a snapshot more than
 * `STALL_TICKS` older than its usual age (a lost TCP segment holds every snapshot behind it,
 * so the rock coasts on what the pilot last heard), each carried `RECOVER_MS` past its last
 * stale frame while the rock eases back onto what it missed.
 */
function stallWindows(track, usualAge) {
  const windows = [];
  for (const sample of track) {
    if (!sample.predicted || sample.tick - sample.newest <= usualAge + STALL_TICKS) {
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
async function compareRock(session, id, nearby, settleMs) {
  const pilots = [session.observer, ...session.wingmen];
  const names = pilots.map((pilot) => pilot.name);
  const ids = [...new Set([id, ...nearby])];
  await sleep(COMPARE_AFTER_MS);
  const histories = await Promise.all(
    pilots.map((pilot) => pilot.page.evaluate(takeRockHistory, ids).catch(() => ({})))
  );
  const usualAges = histories.map(usualSnapshotAge);
  return {
    id,
    rocks: ids.length,
    usualSnapshotAgeTicks: Object.fromEntries(
      names.map((name, index) => [name, Number(usualAges[index].toFixed(1))])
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

/** Steer into the nearest rock of a ramming size until the local hull resolves a contact. */
async function ramOnce(ctx, deadline) {
  const observer = ctx.observer;
  const before = await observer.page.evaluate(readMotionReport, false);
  let state = await observer.state();
  const rock = state.rocks.find(
    (candidate) =>
      candidate.r >= 32 &&
      candidate.r <= 80 &&
      candidate.distance > candidate.r + 80 &&
      Math.hypot(candidate.x, candidate.y) > 220
  );
  if (!rock) {
    await observer.flyTo(
      { x: state.ship.x + 500, y: state.ship.y + 300 },
      { arrive: 120, timeoutMs: 5000 }
    );
    return null;
  }
  ctx.session.protectedRockId = rock.id;
  await observer.brake(false);
  while (Date.now() < deadline) {
    const report = await observer.page.evaluate(readMotionReport, false);
    if (report && report.localContacts > before.localContacts) {
      const at = Date.now();
      ctx.session.mark('ram', { rockId: rock.id });
      const nearby = await observer.page.evaluate(readNearbyRockIds, 5).catch(() => []);
      // Fly on, away from the rock, and let the blow reach every pilot.
      await observer.flyTo(
        { x: state.ship.x - (rock.x - state.ship.x), y: state.ship.y - (rock.y - state.ship.y) },
        { arrive: 60, timeoutMs: 1500, brakeOnArrive: false }
      );
      ctx.session.protectedRockId = null;
      return { rockId: rock.id, at, nearby: nearby.filter((id) => id !== rock.id) };
    }
    state = await observer.state();
    const live = state.rocks.find((candidate) => candidate.id === rock.id);
    if (!live) {
      ctx.session.protectedRockId = null;
      return null;
    }
    await observer.steerToward(state, live);
    await sleep(40);
  }
  ctx.session.protectedRockId = null;
  return null;
}

/** Each pilot's repaints per second over the run, from the motion reports. */
function repaintRates(observer, wingmen, seconds) {
  return [observer, ...wingmen].map((report) =>
    report !== null && report !== undefined ? Number((report.renders / seconds).toFixed(1)) : null
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const clientPort = intArg(options['client-port'], 4320);
  const seconds = intArg(options.seconds, 60);
  const worldRenderer = options['world-renderer'] ?? 'canvas2d';
  if (worldRenderer !== 'canvas2d' && worldRenderer !== 'webgl2') {
    throw new Error(`--world-renderer must be canvas2d or webgl2, not ${worldRenderer}`);
  }
  const rendererQuery = worldRenderer === 'canvas2d' ? '?worldRenderer=canvas2d' : '';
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
  try {
    await session.open();
    ctx.observer = session.observer;
    await session.joinAll({ startWingmen: false });
    ctx.stage = await session.stage(
      syncScene(layoutFor(PROFILES[profile], STAGE_ORIGIN)),
      serverOrigin
    );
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
    const end = Date.now() + seconds * 1000;
    const pendingComparisons = [];
    for (let round = 0; Date.now() < end; round++) {
      // The staged cargo waits one throw behind the hauler, so the tow comes first.
      const kind = round === 0 ? 'tow' : ['ram', 'ram', 'cruise'][(round - 1) % 3];
      const started = Date.now();
      session.mark(`phase-${kind}`);
      if (kind === 'ram') {
        const ram = await ramOnce(ctx, Math.min(end, Date.now() + 12_000));
        if (ram) {
          rams.push(ram);
          const nearby = [ram.rockId, ...ram.nearby];
          await Promise.all(
            [session.observer, ...session.wingmen].map((pilot) =>
              pilot.page.evaluate(watchRockIds, nearby).catch(() => null)
            )
          );
          pendingComparisons.push(
            compareRock(session, ram.rockId, ram.nearby, settleMs).then((comparison) =>
              comparisons.push(comparison)
            )
          );
        }
      } else if (kind === 'tow') {
        const tow = await actions.tow(ctx, {
          rock: 'cargo',
          dragMs: Math.max(1000, Math.min(7000, end - Date.now() - 1000)),
          attempts: 3,
          timeoutMs: Math.max(2000, end - Date.now()),
        });
        phases.push({ kind, achieved: tow?.achieved !== false, reason: tow?.reason ?? null });
        // Let go before the next phase so a ram is a ram.
        const state = await session.observer.state();
        if (state?.ship.towId) {
          await session.observer.tool();
        }
      } else {
        await actions.cruise(ctx, {
          ms: Math.max(1000, Math.min(8000, end - Date.now())),
          radius: 300,
        });
      }
      if (kind !== 'tow') {
        phases.push({ kind, ms: Date.now() - started });
      }
    }
    await Promise.all(pendingComparisons);
    session.mark('clip-end');
    report = await session.observer.page.evaluate(readMotionReport, false);
    wingmenReports = await Promise.all(
      session.wingmen.map((pilot) => pilot.page.evaluate(readMotionReport, false))
    );
  } finally {
    const closed = await session.close().catch((error) => ({ error: String(error) }));
    const clips = [];
    if (closed?.video && existsSync(closed.video)) {
      const clipsDir = ensureDir(join(out, 'clips'));
      const start = session.marks.find((mark) => mark.name === 'clip-start');
      const finish = session.marks.findLast((mark) => mark.name === 'clip-end');
      const windows = [
        ...(start && finish ? [{ name: 'full', from: start.epoch, to: finish.epoch }] : []),
        ...session.marks
          .filter((mark) => mark.name === 'ram' || mark.name === 'phase-tow')
          .slice(0, 6)
          .map((mark, index) => ({
            name: `${mark.name}-${index + 1}`,
            from: mark.epoch - 1200,
            to: mark.epoch + (mark.name === 'ram' ? 1800 : 6000),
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
    const summary = {
      seconds,
      worldRenderer,
      repaintsPerSecond: repaintRates(report, wingmenReports, seconds),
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
          worldRenderer,
          repaintsPerSecond: repaintRates(report, wingmenReports, seconds),
          observer: report,
          rams: rams.length,
          rockComparisons: comparisons.length,
          rockAgreement: { ...agreement, worstRock: agreement.worstRock?.id ?? null },
          out: join(out, 'sync.json'),
        },
        null,
        2
      )}\n`
    );
    if (!agreement.pass) {
      log('rock agreement failed: a rock was drawn further apart than the tolerance');
      process.exitCode = 2;
    }
  }
}

exitOnSignals();
main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
