// Plays the first two minutes and traces them. node trace-play.mjs <desktop|phone> <tag> [port] [kit]
import { writeFileSync, createWriteStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { join } from 'node:path';
import process from 'node:process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { actions } = await import(`${H}/actions.mjs`);
const { launchBrowser, PROFILES, installEventLog, WATCHED_EVENTS, skipDrawing, runEveryNthFrame } = await import(`${H}/browser.mjs`);
const { layoutFor, STAGE_ORIGIN, scenarios } = await import(`${H}/scenarios.mjs`);
const { Session } = await import(`${H}/session.mjs`);
const { Pilot } = await import(`${H}/pilot.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { sleep, log } = await import(`${H}/util.mjs`);
const [profile = 'desktop', tag = 'a', portText = '4480', kit = 'hauler'] = process.argv.slice(2);
const HERE = process.cwd();
const port = Number(portText);
const { serverPort } = await restartServer(port);
const origin = `http://127.0.0.1:${serverPort}`;
const post = async (path, body) => {
  const r = await fetch(origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(`${path}: ${t}`); return JSON.parse(t);
};
const STORM_AFTER = 95_000;
await post('/harness/scene', { worker: false, spiders: false, hazard: { kind: 'meteors', endsInMs: 180_000 + STORM_AFTER } });

const { browser } = await launchBrowser({ headed: true, args: ['--window-position=0,0'] });
const { browser: aside } = await launchBrowser({ headed: true, args: ['--window-position=1500,700', '--window-size=300,300'] });

function frameLog() {
  const f = []; window.__f = f;
  const tick = (now) => { f.push(performance.timeOrigin + now); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}
function glLog() {
  const P = WebGL2RenderingContext.prototype; const log = []; window.__gl = log; let now = null; window.__door = []; let open = false;
  const add = (k, n) => { now ??= { rows: 0, buf: 0, grid: 0, link: 0, image: 0 }; now[k] += n; };
  const wrap = (name, note) => { const was = P[name]; P[name] = function (...a) { note(a, this); return was.apply(this, a); }; };
  wrap('texSubImage2D', (a) => { if (a.length > 7 && a[5] === 1 && a[4] > 1000) add('rows', 1); });
  wrap('bufferData', (a) => add('buf', typeof a[1] === 'number' ? a[1] : a[1]?.byteLength ?? 0));
  wrap('texImage3D', (a) => add('grid', a[3] * a[4] * a[5] * 2));
  wrap('linkProgram', () => add('link', 1));
  wrap('texStorage2D', (a) => add('image', a[3] * a[4]));
  wrap('renderbufferStorageMultisample', (a) => add('image', a[1] * a[3] * a[4]));
  const tick = (t) => { const seen = document.querySelector('.doors.is-open') !== null; if (seen && !open) window.__door.push(performance.timeOrigin + t); open = seen; if (now) { log.push([performance.timeOrigin + t, now]); now = null; } requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}
async function openClean(pilot, scripts = []) {
  pilot.context = await pilot.browser.newContext({ ...pilot.profile.context, colorScheme: 'dark', reducedMotion: 'no-preference' });
  for (const [fn, arg] of scripts) await pilot.context.addInitScript(fn, arg);
  pilot.page = await pilot.context.newPage();
  pilot.page.on('pageerror', (e) => pilot.errors.push(`pageerror: ${e.message}`));
  pilot.page.on('console', (m) => { if (m.type() === 'error') pilot.errors.push(m.text().slice(0, 200)); });
  if (pilot.touch) pilot.cdp = await pilot.context.newCDPSession(pilot.page);
}
const baseUrl = `http://127.0.0.1:${port}/`;
const session = new Session({ baseUrl, observerProfile: profile, observerKit: kit, pilots: 1, outDir: null, headed: true });
session.browser = browser;
const observer = new Pilot({ browser, profile: PROFILES[profile], name: 'Vega', kit, baseUrl, log });
session.observer = observer; session.wingmen = [];
// the empty page: another browser, a small clear every frame
const blank = await (await aside.newContext({ viewport: { width: 280, height: 160 } })).newPage();
await blank.setContent('<canvas id=c width=280 height=160></canvas>');
await blank.evaluate(() => {
  const gl = document.querySelector('#c').getContext('webgl2'); const f = []; window.__f = f;
  const tick = (now) => { f.push(performance.timeOrigin + now); gl.clearColor((now / 1000) % 1, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});
const mate = new Pilot({ browser: aside, profile: PROFILES.wingman, name: 'Orion', kit: 'scout', baseUrl, log });
await openClean(mate, [[skipDrawing], [runEveryNthFrame, 3]]);
await openClean(observer, [[installEventLog, WATCHED_EVENTS], [frameLog], [glLog]]);
await mate.title();
await observer.title();
const renderer = await observer.page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const x = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(x.UNMASKED_RENDERER_WEBGL); });
log('renderer', renderer);
await observer.selectShip(kit);
await sleep(6000);

const cdp = await observer.context.newCDPSession(observer.page);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
const traceFile = join(HERE, `trace-${profile}-${tag}.json`);
await browser.startTracing(observer.page, { path: traceFile, screenshots: false, categories: [
  '-*', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-skia.shaders', 'blink.user_timing', 'v8', 'loading', 'gpu.angle', 'gpu' ] });
await cdp.send('Profiler.start');
const { execFileSync: run } = await import('node:child_process');
const memory = [];
const weigh = async (name) => {
  await cdp.send('HeapProfiler.collectGarbage'); const heap = await cdp.send('Runtime.getHeapUsage');
  const rows = run('ps', ['-axo', 'pid,ppid,rss,command'], { maxBuffer: 1e8 }).toString().split('\n').filter((l) => /--type=(gpu-process|renderer)/.test(l));
  const rss = rows.map((l) => { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)/); return { pid: +m[1], ppid: +m[2], mb: Math.round(m[3] / 1024), type: l.match(/--type=(\S+)/)[1] }; });
  memory.push({ name, usedMb: +(heap.usedSize / 1e6).toFixed(1), rss }); log('memory', name, JSON.stringify(memory.at(-1)));
};
const phases = [];
const phase = async (name) => { phases.push({ name, at: await observer.page.evaluate((n) => { performance.mark(`phase:${n}`); return performance.timeOrigin + performance.now(); }, name) }); log('phase', name); };
const ctx = { session, observer, memo: {}, log, capture: async () => undefined, mark: () => undefined };
const step = async (name, args) => { const r = await actions[name](ctx, args); if (r?.reason) log(`  ${name}: ${r.reason}`); return r; };
const layout = layoutFor(PROFILES[profile], STAGE_ORIGIN);
const stage = async (scene) => { await phase('staging'); ctx.stage = await session.stage(scene, origin); await observer.page.evaluate(() => 0); await sleep(1200); };
let failure = null;
try {
  await weigh('title'); await phase('title'); await sleep(1500);
  await phase('launch');
  await observer.join({ sound: true, music: true });
  await phase('launch-joined');
  await observer.waitForArrival(30_000);
  await phase('first-flight');
  await step('cruise', { ms: 9000, radius: 320 });
  await phase('first-shots');
  await step('cruise', { ms: 7000, radius: 320, fire: true });
  const ahead = (n, across) => layout.at(40 + PROFILES[profile].standoff + 20 + n, across);
  const w = PROFILES[profile].touch ? 105 : 150;
  await stage({ observer: layout.at(0), holdField: false, rocks: [
    { name: 'ice', material: 'ice', size: 34, at: ahead(0, -w) },
    { name: 'rubble', material: 'rubble', size: 34, at: ahead(0, w) },
    { name: 'crystal', material: 'crystal', size: 34, at: ahead(60, 0) },
    { name: 'metal', material: 'metal', size: 34, health: 60, at: layout.at(-(34 + PROFILES[profile].standoff + 20), 0) } ] });
  for (const rock of ['ice', 'rubble', 'crystal', 'metal']) { await phase(`break-${rock}`); await step('mine', { rock }); await sleep(900); }
  await phase('after-breaks'); await step('cruise', { ms: 3000, radius: 260 });
  await stage(scenarios['contour-lock'].stage(layout));
  await phase('contour-ride');
  await step('contourRide', { toward: { dx: 4000, dy: 600 }, approachMs: 2000, rideMs: 4000, flyOn: true });
  await phase('mate-arrives');
  const joining = mate.join({ sound: false, music: false }).then(() => mate.waitForArrival());
  await step('cruise', { ms: 9000, radius: 320 });
  await joining; mate.brake(true).catch(() => 0);
  await weigh('before-deliver');
  if (kit === 'hauler') {
    session.wingmen = [];
    await stage(scenarios.deliver.stage(layout));
    await phase('tow'); for (let k = 0; k < 4; k++) { await observer.releaseAll(); await sleep(300); const r = await step('tow', { rock: 'cargo', dragMs: 0 }); if (r?.achieved) break; }
    await phase('deliver'); await step('deliver', { furnace: { x: 0, y: 0 } }); await sleep(2500);
  }
  await observer.brake(true); if (PROFILES[profile].touch) { await observer.page.keyboard.press('Escape'); await sleep(300); }
  for (const visit of [1, 2]) {
    await phase(`hangar-open-${visit}`); await observer.page.keyboard.press('KeyH'); await sleep(6500);
    await phase(`hangar-close-${visit}`); if (visit === 2) await observer.page.screenshot({ path: join(HERE, `still-${profile}-${tag}.png`) }); await observer.page.keyboard.press('KeyH'); await sleep(2500); await phase('staging'); await weigh(`after-hangar-${visit}`); await sleep(1000);
  }
  await observer.brake(false);
  await phase('storm'); await step('cruise', { ms: 20_000, radius: 320, fire: true });
} catch (error) { failure = error.stack; log('FAILED', failure); }
await phase('end'); await weigh('end').catch((e) => log('weigh', e.message));
const { profile: cpu } = await cdp.send('Profiler.stop');
await browser.stopTracing();
const frames = await observer.page.evaluate(() => window.__f);
const doors = await observer.page.evaluate(() => window.__door); const gl = await observer.page.evaluate(() => window.__gl);
const blankFrames = await blank.evaluate(() => window.__f);
const timeOrigin = await observer.page.evaluate(() => performance.timeOrigin);
// source maps for names
const urls = [...new Set(cpu.nodes.map((n) => n.callFrame.url).filter((u) => u.startsWith('http')))];
const maps = {};
for (const u of urls) { try { const r = await fetch(`${u}.map`); if (r.ok) maps[u] = await r.json(); } catch {} }
for (const m of Object.values(maps)) delete m.sourcesContent;
const gz = (name, value) => new Promise((done) => { const z = createGzip(); z.pipe(createWriteStream(join(HERE, name))).on('finish', done); z.end(JSON.stringify(value)); });
await gz(`cpu-${profile}-${tag}.json.gz`, cpu);
await gz(`maps-${profile}-${tag}.json.gz`, maps);
writeFileSync(join(HERE, `play-${profile}-${tag}.json`), JSON.stringify({ renderer, memory, phases, timeOrigin, frames, gl, doors, blankFrames, errors: observer.errors, mateErrors: mate.errors, failure }));
const deltas = frames.slice(1).map((t, i) => t - frames[i]).filter((_, i) => frames[i + 1] > phases[2]?.at).sort((a, b) => b - a);
log('longest frames', deltas.slice(0, 15).map((d) => Math.round(d)).join(' '));
await browser.close(); await aside.close();
const { execFileSync } = await import('node:child_process');
execFileSync('gzip', ['-f', traceFile]);
