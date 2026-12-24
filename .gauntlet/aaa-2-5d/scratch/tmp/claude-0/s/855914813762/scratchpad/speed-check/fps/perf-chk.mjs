// Frame-time measurement of a busy co-op scene (observer + wingmen all connected, mining
// and flying together) from the observer's rAF deltas and long tasks.
//
//   node perf.mjs --client-port 4310 [--case phone|desktop|both] [--seconds 25]
//     [--warmup 6] [--pilots 3] [--throttle N] [--runs 1] [--quiet-load N] [--out FILE.json]
//
// Standard cases (scorecard): phone = 390x844 DPR 3 touch emulation with CDP
// Emulation.setCPUThrottlingRate 4; desktop = 1440x900 DPR 1 unthrottled.
// Recording is off during measurement. See README for the headless/SwiftShader caveat.
import { writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { actions } from './actions.mjs';
import { CHROMIUM_ARGS, PROFILES } from './browser.mjs';
import { Session } from './session.mjs';
import { useStack } from './stack.mjs';
import {
  DEFAULT_OUT_ROOT,
  ensureDir,
  exitOnSignals,
  intArg,
  log,
  numArg,
  parseArgs,
  sleep,
  stamp,
} from './util.mjs';

const CASES = {
  phone: { profile: 'phone', throttle: 4 },
  desktop: { profile: 'desktop', throttle: 1 },
};

function percentile(sorted, fraction) {
  if (sorted.length === 0) {
    return null;
  }
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index];
}

function round(value, digits = 2) {
  return value === null ? null : Number(value.toFixed(digits));
}

export function summarizeFrames({ frames, longTasks, ship }) {
  const intervals = frames.slice(1).map((time, index) => time - frames[index]);
  const sorted = [...intervals].sort((a, b) => a - b);
  const spanMs = frames.length > 1 ? frames.at(-1) - frames[0] : 0;
  const over = (ms) =>
    intervals.length
      ? round((100 * intervals.filter((v) => v > ms).length) / intervals.length)
      : null;
  // Local-ship continuity: displacement per frame vs the run's typical displacement.
  const steps = ship
    .slice(1)
    .map((sample, index) => Math.hypot(sample[1] - ship[index][1], sample[2] - ship[index][2]));
  const typical = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)] ?? 0;
  const snaps = steps.filter((step) => step > Math.max(6, typical * 3)).length;
  const jerks = ship
    .slice(2)
    .map((sample, index) =>
      Math.hypot(
        sample[1] - 2 * ship[index + 1][1] + ship[index][1],
        sample[2] - 2 * ship[index + 1][2] + ship[index][2]
      )
    )
    .sort((a, b) => a - b);
  return {
    frames: frames.length,
    seconds: round(spanMs / 1000),
    fps: spanMs > 0 ? round(((frames.length - 1) * 1000) / spanMs, 1) : null,
    frameMs: {
      p50: round(percentile(sorted, 0.5)),
      p95: round(percentile(sorted, 0.95)),
      p99: round(percentile(sorted, 0.99)),
      max: round(sorted.at(-1) ?? null),
      mean: intervals.length ? round(spanMs / intervals.length) : null,
    },
    percentOver: { '16.7ms': over(16.7), '20ms': over(20), '25ms': over(25), '33.3ms': over(33.3) },
    longTasks: {
      count: longTasks.length,
      totalMs: round(
        longTasks.reduce((sum, task) => sum + task.duration, 0),
        0
      ),
      maxMs: round(Math.max(0, ...longTasks.map((task) => task.duration)), 0),
    },
    localShip: {
      samples: ship.length,
      medianStep: round(typical),
      snapFrames: snaps,
      jerkP99: round(percentile(jerks, 0.99)),
      jerkMax: round(jerks.at(-1) ?? null),
    },
  };
}

function digest(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const name = (n) => `${n.callFrame.functionName || 'anon'}@${n.callFrame.url.split('/').at(-1).slice(0, 14)}:${n.callFrame.lineNumber}`;
  const self = {}; const total = {};
  let all = 0;
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i] ?? 0) / 1000;
    all += dt;
    const seen = new Set();
    const leaf = name(byId.get(id));
    self[leaf] = (self[leaf] ?? 0) + dt;
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const k = name(byId.get(at));
      if (!seen.has(k)) { seen.add(k); total[k] = (total[k] ?? 0) + dt; }
    }
  });
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, Math.round(v)]);
  return { ms: Math.round(all), self: top(self, 60), total: top(total, 110) };
}

function inLongest(profile, mark, tasks) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n])); const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const name = (n) => `${n.callFrame.functionName || 'anon'}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`;
  let t = profile.startTime / 1000; let zero = null; const at = [];
  profile.samples.forEach((id, i) => { t += (profile.timeDeltas[i] ?? 0) / 1000; at.push([t, id, (profile.timeDeltas[i] ?? 0) / 1000]); if (zero === null && byId.get(id).callFrame.functionName === 'chkMark') zero = t; });
  if (zero === null) return null; const off = zero - mark;
  return [...tasks].sort((a, b) => b.duration - a.duration).slice(0, 6).map((k) => { const total = {}, self = {};
    for (const [w, id, dt] of at) { if (w < k.start + off || w > k.start + off + k.duration) continue; const seen = new Set(); const leaf = name(byId.get(id)); self[leaf] = (self[leaf] ?? 0) + dt; for (let n = id; n !== undefined; n = parent.get(n)) { const q = name(byId.get(n)); if (!seen.has(q)) { seen.add(q); total[q] = (total[q] ?? 0) + dt; } } }
    const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([a, v]) => `${a} ${v.toFixed(0)}`); return { ms: k.duration, start: k.start, total: top(total, 26), self: top(self, 12) }; });
}

async function environment(session, page) {
  // SystemInfo is only served on the browser target.
  const cdp = await session.browser.newBrowserCDPSession();
  let gpu = null;
  try {
    const info = await cdp.send('SystemInfo.getInfo');
    gpu = {
      devices: info.gpu.devices.map((device) =>
        `${device.vendorString} ${device.deviceString}`.trim()
      ),
      featureStatus: info.gpu.featureStatus,
    };
  } catch (error) {
    gpu = { error: String(error) };
  }
  await cdp.detach();
  const page2d = await page.evaluate(() => {
    const canvas = document.querySelector('#gameCanvas');
    const gl = document.createElement('canvas').getContext('webgl');
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      devicePixelRatio,
      viewport: { width: innerWidth, height: innerHeight },
      canvasBacking: canvas ? { width: canvas.width, height: canvas.height } : null,
      hardwareConcurrency: navigator.hardwareConcurrency,
      webglRenderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
      userAgent: navigator.userAgent,
    };
  });
  return {
    browserVersion: session.browser.version(),
    chromiumArgs: CHROMIUM_ARGS,
    headless: !session.options.headed,
    gpu,
    page: page2d,
  };
}

/**
 * Other work on the machine (another stack, a test run) skews frame times badly on a shared
 * CPU. Wait up to five minutes for the 1-minute load average to drop to `limit`.
 */
async function waitForQuiet(limit) {
  const deadline = Date.now() + 300_000;
  while (loadavg()[0] > limit && Date.now() < deadline) {
    log(`waiting for load average ${loadavg()[0].toFixed(2)} <= ${limit}`);
    await sleep(15_000);
  }
}

async function measureCase(name, options) {
  const spec = CASES[name];
  const throttle = options.throttle ?? spec.throttle;
  const session = new Session({
    baseUrl: options.baseUrl + (process.env.PERF_QUERY ?? ''),
    observerProfile: spec.profile,
    observerKit: 'scout',
    pilots: options.pilots,
    outDir: null,
    // Game defaults: music on, sound effects off. --sound turns effects on too.
    sound: options.sound,
    music: true,
  });
  const result = {
    case: name,
    profile: spec.profile,
    cpuThrottle: throttle,
    pilots: options.pilots,
  };
  try {
    await session.open();
    await session.joinAll();
    session.setWingmen({ mode: 'follow', fire: true });
    const observer = session.observer;
    const control = { busy: true };
    const ctx = {
      session,
      observer,
      memo: {},
      log,
      capture: async () => undefined,
      mark: () => undefined,
    };
    // Observer keeps flying a loop and firing at rocks for the whole run.
    const driver = (async () => {
      while (control.busy) {
        await actions.cruise(ctx, { ms: 4000, radius: 240, fire: true }).catch(() => undefined);
      }
    })();
    await sleep(options.warmupS * 1000);
    const cdp = await observer.context.newCDPSession(observer.page);
    if (throttle > 1) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    }
    await observer.installShipSampler();
    result.loadAverage = { start: loadavg().map((value) => round(value)), cpus: cpus().length };
    await observer.page.evaluate(() => { window.georoidsPerformance?.read(true); window.__harnessPerf.start(); });
    let mark = 0; const prof = process.env.PROFILE ? await observer.context.newCDPSession(observer.page) : null;
    if (prof) { await prof.send('Profiler.enable'); await prof.send('Profiler.setSamplingInterval', { interval: 500 }); await prof.send('Profiler.start'); mark = await observer.page.evaluate(() => { function chkMark() { const s = performance.now(); while (performance.now() - s < 30); return s; } return chkMark(); }); }
    const crewSamples = [];
    const crewNames = new Set([observer.name, ...session.wingmen.map((wingman) => wingman.name)]);
    const end = Date.now() + options.seconds * 1000;
    while (Date.now() < end) {
      await sleep(2000);
      const state = await observer.state(900).catch(() => null);
      if (state) {
        // Harness pilots only: the server's AI Workers are players too.
        const crew = state.players.filter((player) => crewNames.has(player.name));
        crewSamples.push({
          connected: crew.length,
          others: state.players.length - crew.length,
          onScreen: crew.filter(
            (player) =>
              Math.abs(player.x - state.ship.x) < state.screen.w / 2 &&
              Math.abs(player.y - state.ship.y) < state.screen.h / 2
          ).length,
          rocksNear: state.rocks.length,
        });
      }
    }
    const raw = await observer.page.evaluate(() => window.__harnessPerf.stop());
    if (prof) { const { profile } = await prof.send('Profiler.stop'); result.profile = digest(profile); result.longest = inLongest(profile, mark, raw.longTasks); }
    result.tasks = raw.longTasks; result.metrics = await observer.page.evaluate(() => window.georoidsPerformance?.read() ?? null);
    result.loadAverage.end = loadavg().map((value) => round(value));
    if (throttle > 1) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }
    await cdp.detach();
    control.busy = false;
    result.environment = await environment(session, observer.page);
    result.summary = summarizeFrames(raw);
    result.crew = {
      minConnected: Math.min(...crewSamples.map((sample) => sample.connected)),
      minOnScreen: Math.min(...crewSamples.map((sample) => sample.onScreen)),
      maxOtherPlayers: Math.max(0, ...crewSamples.map((sample) => sample.others)),
      meanOnScreen: round(
        crewSamples.reduce((sum, sample) => sum + sample.onScreen, 0) /
          Math.max(1, crewSamples.length),
        1
      ),
      meanRocksWithin900: round(
        crewSamples.reduce((sum, sample) => sum + sample.rocksNear, 0) /
          Math.max(1, crewSamples.length),
        0
      ),
    };
    result.meets60 = result.summary.fps !== null && result.summary.fps >= 59;
    await driver;
  } catch (error) {
    result.error = error.stack ?? String(error);
  } finally {
    const closed = await session.close();
    result.pageErrors = closed.errors;
  }
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const clientPort = intArg(options['client-port'], 4310);
  const settings = {
    baseUrl: options.url ?? `http://127.0.0.1:${clientPort}/`,
    pilots: intArg(options.pilots, 3),
    seconds: numArg(options.seconds, 25),
    warmupS: numArg(options.warmup, 6),
    throttle: options.throttle === undefined ? undefined : numArg(options.throttle, 1),
    sound: options.sound === true,
    quietLoad: options['quiet-load'] === undefined ? undefined : numArg(options['quiet-load'], 2),
  };
  const which = options.case ?? 'both';
  const names = which === 'both' ? ['phone', 'desktop'] : [which];
  const runs = intArg(options.runs, 1);
  if (options.url === undefined) {
    await useStack(clientPort);
  }
  const results = [];
  for (const name of names) {
    if (!CASES[name]) {
      throw new Error(`Unknown case ${name}`);
    }
    for (let run = 0; run < runs; run++) {
      if (settings.quietLoad !== undefined) {
        await waitForQuiet(settings.quietLoad);
      }
      log(`perf ${name} run ${run + 1}/${runs}`);
      const result = await measureCase(name, settings);
      result.run = run + 1;
      results.push(result);
      const s = result.summary;
      log(
        s
          ? `${name}: ${s.fps} fps, p50 ${s.frameMs.p50} p95 ${s.frameMs.p95} p99 ${s.frameMs.p99} ms, >16.7 ${s.percentOver['16.7ms']}%, >20 ${s.percentOver['20ms']}%`
          : `${name}: failed ${result.error}`
      );
    }
  }
  const out = resolve(
    options.out ?? join(ensureDir(join(DEFAULT_OUT_ROOT, 'perf')), `perf-${stamp()}.json`)
  );
  writeFileSync(
    out,
    `${JSON.stringify({ measuredAt: new Date().toISOString(), settings, profiles: PROFILES, results }, null, 2)}\n`
  );
  const lines = [
    '| Case | CPU | Crew (min on screen) | FPS | p50 ms | p95 ms | p99 ms | >16.7 ms | >20 ms | Long tasks | Ship snap frames | Load avg |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...results.map((result) => {
      const s = result.summary;
      return s
        ? `| ${result.case} | ${result.cpuThrottle}x | ${result.crew.minConnected} (${result.crew.minOnScreen}) | ${s.fps} | ${s.frameMs.p50} | ${s.frameMs.p95} | ${s.frameMs.p99} | ${s.percentOver['16.7ms']}% | ${s.percentOver['20ms']}% | ${s.longTasks.count} (${s.longTasks.totalMs} ms) | ${s.localShip.snapFrames} | ${result.loadAverage.start[0]} |`
        : `| ${result.case} | ${result.cpuThrottle}x | failed | | | | | | | | | |`;
    }),
  ];
  process.stdout.write(`${lines.join('\n')}\n\nreport: ${out}\n`);
}

exitOnSignals();
main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
