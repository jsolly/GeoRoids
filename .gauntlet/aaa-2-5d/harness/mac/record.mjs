// Play a harness scene live on this machine's graphics card and film it at 60 frames a second.
//
//   node mac/record.mjs --out DIR [--client-port 4310] [--scenario mine-damage]
//     [--profile desktop|phone] [--recorder memory|tab|canvas|playwright|jpeg|none] [--clip-s 8]
//     [--render-dpr 2] [--mbps 40] [--scale 2] [--pilots N] [--crew blind|small|usual]
//     [--flags 'chromium-flag another=1'] [--crew-flags '...'] [--one-browser] [--same-rank]
//     [--crew-hz 30] [--pace 60] [--headless] [--stamp] [--trace]
//
// Needs a running stack (stack.mjs). Writes clip.mp4 (the last --clip-s seconds, up to 1.5 s
// after the scene's end), a still per named moment and report.json: frame times while filming,
// distinct pictures, what the machine was doing. `--recorder none` measures without filming.
// `--crew blind` (default) lets the wingmen's pages play without painting; `--stamp` draws a frame counter in the
// corner to check the picture count; `--trace` also says where a frame's time goes.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { actions } from '../actions.mjs';
import { PROFILES } from '../browser.mjs';
import { cuesForClip } from '../media.mjs';
import { summarizeFrames } from '../perf.mjs';
import { layoutFor, STAGE_ORIGIN, scenarios } from '../scenarios.mjs';
import { Session } from '../session.mjs';
import { restartServer } from '../stack.mjs';
import { ensureDir, exitOnSignals, intArg, log, numArg, parseArgs, run, sleep } from '../util.mjs';
import { countPictures, finishClip, pictureTimes, readStamps, STAMP } from './film.mjs';
import { RECORDER_ARGS, RECORDERS } from './recorders.mjs';
import { startTrace, stopTrace } from './trace.mjs';

/**
 * Runs in a wingman's page before the game: it plays as usual but paints nothing, since nobody
 * sees it. The crew then costs the graphics card nothing, and the recorded page has it alone.
 */
function paintNothing() {
  const skip = (proto, names) => {
    for (const name of names) {
      proto[name] = () => undefined;
    }
  };
  skip(WebGL2RenderingContext.prototype, [
    ...['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'],
    ...['drawRangeElements', 'clear', 'blitFramebuffer'],
    ...['clearBufferfv', 'clearBufferfi', 'clearBufferiv', 'clearBufferuiv'],
  ]);
  skip(CanvasRenderingContext2D.prototype, [
    ...['fill', 'stroke', 'fillRect', 'strokeRect', 'clearRect'],
    ...['fillText', 'strokeText', 'drawImage', 'putImageData'],
  ]);
}

/**
 * Runs in a wingman's page before the game: its frames come from a timer, not the display, so a
 * page nobody sees thinks 30 times a second instead of 60.
 */
function thinkSlowly(hz) {
  window.requestAnimationFrame = (callback) =>
    setTimeout(() => callback(performance.now()), 1000 / hz);
  window.cancelAnimationFrame = (handle) => clearTimeout(handle);
}

/** The smallest page that still gets the desktop layout: the crew only has to fly. */
const SMALL_WINGMAN = {
  ...PROFILES.wingman,
  context: { viewport: { width: 640, height: 440 }, deviceScaleFactor: 0.5 },
};
const CREWS = {
  blind: SMALL_WINGMAN,
  small: SMALL_WINGMAN,
  usual: PROFILES.wingman,
};

/** A named moment is a mark here: a screenshot would stall the film, so stills come from it. */
class FilmSession extends Session {
  capture(name) {
    return Promise.resolve(this.mark(name));
  }
}

/** Runs in the page: a binary frame counter in the bottom left corner. */
function installStamp({ bits, cell }) {
  const canvas = document.createElement('canvas');
  canvas.width = bits;
  canvas.height = 1;
  canvas.style.cssText = `position:fixed;left:0;bottom:0;z-index:2147483647;pointer-events:none;image-rendering:pixelated;width:${bits * cell}px;height:${cell}px`;
  document.body.append(canvas);
  const context = canvas.getContext('2d');
  let count = 0;
  const tick = () => {
    count++;
    for (let bit = 0; bit < bits; bit++) {
      context.fillStyle = (count >> bit) & 1 ? '#fff' : '#000';
      context.fillRect(bit, 0, 1, 1);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * Put the filmed browser ahead of everything else on the machine's few cores and the crew's
 * browser behind it. Mac runners give a job passwordless sudo; elsewhere this does nothing.
 */
async function rankBrowsers(session) {
  if (process.platform !== 'darwin') {
    return;
  }
  for (const [browser, nice] of [
    [session.crewBrowser, 10],
    [session.browser, -15],
  ]) {
    const cdp = await browser.newBrowserCDPSession();
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    await cdp.detach();
    const pids = processInfo.map(({ id }) => String(id));
    run('sudo', ['-n', 'renice', '-n', String(nice), '-p', ...pids], { allowFailure: true });
  }
}

/** CPU seconds every process has used so far, named by whose it is. */
async function cpuSeconds(session) {
  const owner = new Map();
  for (const [name, browser] of [
    ['crew', session.crewBrowser],
    ['film', session.browser],
  ]) {
    const cdp = await browser.newBrowserCDPSession();
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    await cdp.detach();
    for (const { id, type } of processInfo) {
      owner.set(id, `${name} ${type}`);
    }
  }
  const { stdout } = run('ps', ['-Axo', 'pid=,time=,comm='], { allowFailure: true });
  const used = new Map();
  for (const [, pid, time, command] of stdout.matchAll(/^\s*(\d+)\s+([\d:.]+)\s+(.*)$/gmu)) {
    const seconds = time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
    const name = owner.get(Number(pid)) ?? command.slice(command.lastIndexOf('/') + 1);
    used.set(pid, { name, seconds });
  }
  return { at: Date.now(), used };
}

/** Each kind of process's share of one core between two readings, largest first. */
function coreShares(before, after) {
  const shares = new Map();
  const seconds = (after.at - before.at) / 1000;
  for (const [pid, { name, seconds: total }] of after.used) {
    const share = (total - (before.used.get(pid)?.seconds ?? 0)) / seconds;
    shares.set(name, (shares.get(name) ?? 0) + share);
  }
  const sorted = [...shares].sort((a, b) => b[1] - a[1]);
  const total = sorted.reduce((sum, [, share]) => sum + share, 0);
  const round = (share) => Number(share.toFixed(2));
  return Object.fromEntries([
    ['all', round(total)],
    ...sorted.slice(0, 12).map(([name, share]) => [name, round(share)]),
  ]);
}

/**
 * Runs in the filmed page before the game when `--pace` is given, with Chromium's own frame limit
 * off: frames start on a steady clock of `hz` instead of the display's.
 */
function paceFrames(hz) {
  const period = 1000 / hz;
  let next = performance.now();
  let queue = new Map();
  let handles = 0;
  let timer = null;
  const tick = () => {
    timer = null;
    const due = queue;
    queue = new Map();
    const now = next;
    for (const callback of due.values()) {
      callback(now);
    }
  };
  window.requestAnimationFrame = (callback) => {
    handles++;
    queue.set(handles, callback);
    if (timer === null) {
      const now = performance.now();
      next = Math.max(next + period, now - ((now - next) % period));
      timer = setTimeout(tick, Math.max(0, next - now));
    }
    return handles;
  };
  window.cancelAnimationFrame = (handle) => queue.delete(handle);
}

async function stageWorld(clientPort, scenario) {
  const stack = await restartServer(clientPort);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  const { worker = false, spiders = false, hazard } = scenario;
  const response = await fetch(`${origin}/harness/scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ worker, spiders, ...(hazard ? { hazard } : {}) }),
  });
  if (!response.ok) {
    throw new Error(`The stage server refused the scene: ${await response.text()}`);
  }
  return origin;
}

/** Each metric the game keeps about its own frames, as median and 95th percentile. */
function gameTimes(report) {
  const names = ['updateMs', 'sceneBuildMs', 'worldSubmitMs', 'hudPaintMs', 'renderMs', 'frameCpuMs'];
  return Object.fromEntries(
    names.map((name) => {
      const values = (report.metrics[`play.${name}`]?.values ?? []).toSorted((a, b) => a - b);
      const at = (share) => Number((values[Math.floor(share * (values.length - 1))] ?? 0).toFixed(2));
      return [name, { p50: at(0.5), p95: at(0.95), p99: at(0.99) }];
    })
  );
}

function rendererOf() {
  const gl = document.createElement('canvas').getContext('webgl2');
  const debug = gl?.getExtension('WEBGL_debug_renderer_info');
  const canvas = document.querySelector('#gameCanvas');
  return {
    webgl2: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
    canvas: canvas ? `${canvas.width}x${canvas.height}` : null,
    page: `${innerWidth}x${innerHeight} at ${devicePixelRatio}`,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const clientPort = intArg(options['client-port'], 4310);
  const profile = options.profile ?? 'desktop';
  const name = options.scenario ?? 'mine-damage';
  const recorderName = options.recorder ?? 'memory';
  const scenario = scenarios[name];
  if (!scenario?.stage) {
    throw new Error(`Scenario ${name} is not a staged scene`);
  }
  const out = ensureDir(resolve(options.out));
  const work = ensureDir(join(out, '.work'));
  const { viewport } = PROFILES[profile].context;
  const scale = numArg(options.scale, profile === 'phone' ? 2 : 1);
  const size = { width: viewport.width * scale, height: viewport.height * scale };
  const recorder = recorderName === 'none' ? null : RECORDERS[recorderName]();
  const clipS = numArg(options['clip-s'], 8);
  const pilots = intArg(options.pilots, scenario.pilots ?? 3);
  const crew = options.crew ?? 'blind';
  const crewHz = intArg(options['crew-hz'], 30);
  const flagList = (value) =>
    String(value ?? '')
      .split(' ')
      .filter(Boolean)
      .map((flag) => `--${flag}`);
  const flags = flagList(options.flags);
  const crewFlags = flagList(options['crew-flags']);
  const base = `http://127.0.0.1:${clientPort}/`;
  const session = new FilmSession({
    baseUrl: base,
    observerUrl: `${base}?performance=1&renderDpr=${options['render-dpr'] ?? 2}`,
    observerProfile: options.pace
      ? { ...PROFILES[profile], initScript: `(${paceFrames})(${options.pace});` }
      : profile,
    observerKit: scenario.observerKit ?? 'scout',
    wingmanKits: scenario.wingmanKits ?? ['hauler', 'scout'],
    wingmanProfile:
      crew === 'blind'
        ? { ...CREWS.blind, initScript: `(${paintNothing})();(${thinkSlowly})(${crewHz});` }
        : CREWS[crew],
    ...(options['one-browser'] ? {} : { wingmanBrowser: { args: crewFlags } }),
    ...(crew === 'usual' ? {} : { wingmanUrl: `${base}?performance=1&renderDpr=0.75` }),
    pilots,
    outDir: null,
    headed: options.headless !== true,
    browserArgs: [...RECORDER_ARGS, ...flags],
  });
  const report = {
    scenario: name,
    profile,
    recorder: recorderName,
    pilots,
    crew: { pages: crew, hz: crew === 'blind' ? crewHz : 60, ownBrowser: options['one-browser'] !== true, flags: crewFlags },
    ranked: options['same-rank'] !== true,
    flags,
    headless: options.headless === true,
    machine: { cpu: cpus()[0]?.model, cores: cpus().length, platform: process.platform },
  };
  let film = null;
  let closed = null;
  try {
    const origin = await stageWorld(clientPort, scenario);
    await session.open();
    await session.joinAll({ startWingmen: false });
    const scene = scenario.stage(layoutFor(PROFILES[profile], STAGE_ORIGIN));
    const stage = await session.stage(scene, origin);
    session.startWingmen();
    const { observer } = session;
    const { page } = observer;
    report.graphics = await page.evaluate(rendererOf);
    if (options.stamp) {
      await page.evaluate(installStamp, STAMP);
    }
    await observer.installShipSampler();
    if (!options['same-rank']) {
      await rankBrowsers(session);
    }
    // Shaders, stems and the staged field settle before anything is measured.
    await sleep(numArg(options['settle-s'], 2) * 1000);
    const trace = options.trace ? await startTrace(session.browser, page) : null;
    if (recorder) {
      report.film = await recorder.start(page, {
        size,
        dir: work,
        clipS,
        bitrate: numArg(options.mbps, 40) * 1e6,
      });
      await sleep(400);
    }
    const cpuBefore = await cpuSeconds(session);
    await page.evaluate(() => {
      window.georoidsPerformance?.read(true);
      window.__harnessPerf.start();
    });
    session.mark('start');
    const ctx = {
      session,
      observer,
      stage,
      memo: {},
      log,
      capture: (moment) => session.capture(moment),
      mark: (moment) => session.mark(moment),
    };
    report.steps = [];
    for (const step of scenario.steps) {
      const result = (await actions[step.action](ctx, step)) ?? {};
      report.steps.push({ action: step.action, ...result });
    }
    session.mark('end');
    const measured = await page.evaluate(() => ({
      frames: window.__harnessPerf.stop(),
      game: window.georoidsPerformance?.read(false) ?? null,
    }));
    report.load = { average: loadavg()[0], cores: coreShares(cpuBefore, await cpuSeconds(session)) };
    report.frameTimes = summarizeFrames(measured.frames);
    if (measured.game) {
      report.gameTimes = gameTimes(measured.game);
      report.gpu = measured.game.renderer;
    }
    await recorder?.hold?.(page);
    writeFileSync(join(out, 'frames.json'), JSON.stringify(measured.frames.frames));
    if (trace) {
      report.trace = await stopTrace(trace, session.browser, measured.frames.frames.length, out);
    }
    if (recorder) {
      film = await recorder.stop(page, work);
      report.film = { ...report.film, ...film, file: undefined };
    }
  } catch (error) {
    report.error = error.stack ?? String(error);
    process.exitCode = 1;
  } finally {
    closed = await session.close();
    report.marks = session.marks;
    report.pageErrors = closed.errors;
  }
  if (film) {
    const raw = pictureTimes(film.file);
    report.raw = { pictures: raw.length, seconds: Number((raw.at(-1) - raw[0]).toFixed(2)) };
    const at = (mark) => (session.marks.findLast((entry) => entry.name === mark).epoch - film.startEpoch) / 1000;
    const end = Math.min(at('end') + 0.3, raw.at(-1));
    const startS = Math.max(raw[0], end - clipS);
    const clip = join(out, 'clip.mp4');
    finishClip({ raw: film.file, out: clip, startS, durationS: end - startS });
    report.clip = countPictures(clip);
    if (options.stamp) {
      report.stamps = { raw: readStamps(film.file, viewport.width), clip: readStamps(clip, viewport.width) };
    }
    for (const mark of session.marks.filter(({ name: moment }) => !['start', 'end', 'observer-joined'].includes(moment))) {
      const seconds = (mark.epoch - film.startEpoch) / 1000 - startS;
      if (seconds >= 0 && seconds < end - startS) {
        mark.clipS = Number(seconds.toFixed(3));
        run('ffmpeg', ['-y', '-v', 'error', '-ss', mark.clipS.toFixed(3), '-i', clip, '-frames:v', '1', '-q:v', '2', join(out, `${mark.name}.jpg`)], { allowFailure: true });
      }
    }
    if (closed.cues) {
      const startEpoch = film.startEpoch + startS * 1000;
      writeFileSync(join(out, 'clip.cues.json'), `${JSON.stringify(cuesForClip(closed.cues, { startEpoch, durationS: end - startS }), null, 2)}\n`);
    }
    if (options['keep-raw']) {
      writeFileSync(join(out, 'raw.mp4'), readFileSync(film.file));
    }
  }
  rmSync(work, { recursive: true, force: true });
  writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const { frameMs, fps, percentOver } = report.frameTimes ?? { frameMs: {}, percentOver: {} };
  process.stdout.write(
    `RESULT ${name}/${profile}/${recorderName} ${out.split('/').at(-1)}: load ${report.load?.average.toFixed(0)} cores ${JSON.stringify(report.load?.cores)}; ${report.error ?? `${fps} fps, p50 ${frameMs.p50} p95 ${frameMs.p95} p99 ${frameMs.p99} max ${frameMs.max} ms, >16.7 ${percentOver['16.7ms']}%, >20 ${percentOver['20ms']}%; clip ${JSON.stringify(report.clip ?? null)}; stamps ${JSON.stringify(report.stamps ?? null)}; film ${JSON.stringify({ ...report.film, settings: undefined })}`}\n`
  );
}

exitOnSignals();
await main();
