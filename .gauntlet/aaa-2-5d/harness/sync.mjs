// Sync qualification: one scripted run of ramming rocks, towing and flying past rocks
// while two wingmen watch, then the local-ship motion report, a three-pilot comparison of
// every rammed rock, and short clips around the contacts.
//
//   node sync.mjs --client-port 4320 --out DIR [--seconds 60] [--profile desktop]
//
// Start the stack with netem first, for example
//   node stack.mjs start --checkout DIR --client-port 4320 --netem --delay 75 --loss 0.02
// The motion report is the game's own `window.gameController.motionReport()`: per repaint,
// how far the drawn local hull moved beyond the step its velocity and contacts explain,
// plus the count of hard corrections. A rock comparison carries each pilot's drawn rock to
// a common server tick with its own velocity (the local pilot draws predicted rocks at its
// prediction tick, the others draw it from snapshots 100 ms behind) and reports the spread.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { actions } from './actions.mjs';
import { filmstrip, muxClip } from './media.mjs';
import { Session } from './session.mjs';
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

/** Evaluated in the page: the game's motion report, optionally starting a new one. */
function readMotionReport(reset) {
  return window.gameController?.motionReport?.(reset) ?? null;
}

/** Evaluated in the page: one rock as this pilot draws it, and the server tick it is drawn at. */
function readDrawnRock(id) {
  const controller = window.gameController;
  const network = controller?.getNetworkManager?.();
  const roid = controller?.getCurrRoidBelt?.().getById?.(id);
  if (!(network && roid)) {
    return null;
  }
  const predicted = network.rockMotion.predicted().some((rock) => rock.roid === roid);
  const tick = predicted ? network.netClock.predictionTick() : network.netClock.interpolationTick();
  return {
    x: roid.position.x,
    y: roid.position.y,
    vx: roid.velocity.x,
    vy: roid.velocity.y,
    tick,
    predicted,
  };
}

/** Every pilot's drawn rock carried to the newest pilot's tick; the largest pairwise gap. */
async function spreadOnce(session, id) {
  const pilots = [session.observer, ...session.wingmen];
  const reads = await Promise.all(
    pilots.map((pilot) => pilot.page.evaluate(readDrawnRock, id).catch(() => null))
  );
  // A pilot whose clock has not heard a snapshot yet (a fresh socket) has no tick to align.
  const seen = reads
    .map((read, index) =>
      read && Number.isFinite(read.tick) && read.tick > 0
        ? { ...read, pilot: pilots[index].name }
        : null
    )
    .filter(Boolean);
  if (seen.length < pilots.length) {
    return {
      missing: reads.map((read, index) => (read ? null : pilots[index].name)).filter(Boolean),
    };
  }
  const common = Math.max(...seen.map((read) => read.tick));
  const aligned = seen.map((read) => ({
    pilot: read.pilot,
    predicted: read.predicted,
    tick: Number(read.tick.toFixed(1)),
    x: Number((read.x + read.vx * (common - read.tick)).toFixed(2)),
    y: Number((read.y + read.vy * (common - read.tick)).toFixed(2)),
    speed: Number(Math.hypot(read.vx, read.vy).toFixed(3)),
  }));
  let spread = 0;
  for (const a of aligned) {
    for (const b of aligned) {
      spread = Math.max(spread, Math.hypot(a.x - b.x, a.y - b.y));
    }
  }
  return { spreadPx: Number(spread.toFixed(2)), aligned };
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

/**
 * Five comparisons 250 ms apart of the rammed rock and the rocks nearest the
 * rammer, which take the rebounds; a rock a pilot cannot see at that moment
 * (broken, or outside its interest circle) is skipped for that sample.
 */
async function compareRock(session, id) {
  const perRock = new Map();
  const missing = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const nearby = await session.observer.page.evaluate(readNearbyRockIds, 4).catch(() => []);
    for (const rockId of new Set([id, ...nearby])) {
      const sample = await spreadOnce(session, rockId);
      if (sample.missing) {
        if (rockId === id) {
          missing.push(...sample.missing);
        }
        continue;
      }
      const entry = perRock.get(rockId) ?? [];
      entry.push(sample);
      perRock.set(rockId, entry);
    }
    await sleep(250);
  }
  const rocks = [...perRock.entries()].map(([rockId, samples]) => {
    const spreads = samples.map((sample) => sample.spreadPx).sort((a, b) => a - b);
    return {
      id: rockId,
      rammed: rockId === id,
      samples: samples.length,
      medianSpreadPx: spreads[Math.floor(spreads.length / 2)],
      maxSpreadPx: spreads.at(-1),
      first: samples[0],
    };
  });
  const medians = rocks.map((rock) => rock.medianSpreadPx).sort((a, b) => a - b);
  return {
    id,
    rocks: rocks.length,
    samples: rocks.reduce((sum, rock) => sum + rock.samples, 0),
    medianSpreadPx: medians.length > 0 ? medians[Math.floor(medians.length / 2)] : null,
    maxSpreadPx: rocks.length > 0 ? Math.max(...rocks.map((rock) => rock.maxSpreadPx)) : null,
    rammedRock: rocks.find((rock) => rock.rammed) ?? null,
    perRock: rocks,
    missing: [...new Set(missing)],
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
      // Fly on, away from the rock, and let the blow reach every pilot.
      await observer.flyTo(
        { x: state.ship.x - (rock.x - state.ship.x), y: state.ship.y - (rock.y - state.ship.y) },
        { arrive: 60, timeoutMs: 1500, brakeOnArrive: false }
      );
      ctx.session.protectedRockId = null;
      return { rockId: rock.id, at };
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const clientPort = intArg(options['client-port'], 4320);
  const seconds = intArg(options.seconds, 60);
  const out = resolve(options.out ?? join(DEFAULT_OUT_ROOT, `sync-${stamp()}`));
  ensureDir(out);
  const session = new Session({
    baseUrl: options.url ?? `http://127.0.0.1:${clientPort}/`,
    observerProfile: options.profile ?? 'desktop',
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
    await session.joinAll();
    await actions.waitVulnerable(ctx, { timeoutMs: 15_000 });
    await session.observer.page.evaluate(readMotionReport, true);
    await Promise.all(session.wingmen.map((pilot) => pilot.page.evaluate(readMotionReport, true)));
    session.mark('clip-start');
    const end = Date.now() + seconds * 1000;
    const pendingComparisons = [];
    for (let round = 0; Date.now() < end; round++) {
      const kind = ['ram', 'ram', 'tow', 'cruise'][round % 4];
      const started = Date.now();
      session.mark(`phase-${kind}`);
      if (kind === 'ram') {
        const ram = await ramOnce(ctx, Math.min(end, Date.now() + 12_000));
        if (ram) {
          rams.push(ram);
          pendingComparisons.push(
            sleep(1500).then(async () => comparisons.push(await compareRock(session, ram.rockId)))
          );
        }
      } else if (kind === 'tow') {
        const tow = await actions.tow(ctx, {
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
    const spreads = comparisons
      .map((entry) => entry.medianSpreadPx)
      .filter((value) => value !== null);
    const summary = {
      seconds,
      observer: report,
      wingmen: wingmenReports,
      rams,
      phases,
      rockComparisons: comparisons,
      maxMedianRockSpreadPx: spreads.length > 0 ? Math.max(...spreads) : null,
      clips,
      pageErrors: closed?.errors ?? null,
    };
    writeFileSync(join(out, 'sync.json'), `${JSON.stringify(summary, null, 2)}\n`);
    process.stdout.write(
      `${JSON.stringify(
        {
          observer: report,
          rams: rams.length,
          rockComparisons: comparisons.length,
          maxMedianRockSpreadPx: summary.maxMedianRockSpreadPx,
          out: join(out, 'sync.json'),
        },
        null,
        2
      )}\n`
    );
  }
}

exitOnSignals();
main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
