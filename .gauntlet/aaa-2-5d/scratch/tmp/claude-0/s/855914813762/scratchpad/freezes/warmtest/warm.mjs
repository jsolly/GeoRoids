// Plays the first two minutes and traces them. node trace-play.mjs <desktop|phone> <tag> [port] [kit]
import { writeFileSync, readFileSync, createWriteStream } from 'node:fs';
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
await openClean(observer, [[installEventLog, WATCHED_EVENTS], [frameLog]]);
const traceFile = 'w-trace.json';
await browser.startTracing(observer.page, { path: traceFile, screenshots: false, categories: ['-*', 'disabled-by-default-skia.shaders', 'blink.user_timing', 'gpu'] });
const mark = (n) => observer.page.evaluate((x) => performance.mark(`mark:${x}`), n);
await observer.title(); await mark('title'); await sleep(5000);
const names = await observer.page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => `${c.id}|${c.className}|${c.width}x${c.height}|${getComputedStyle(c).display}|${getComputedStyle(c).visibility}|${getComputedStyle(c).opacity}`)); console.log(names.join('\n'));
if (process.env.TRY) {
  await observer.page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const c = document.querySelector('#gameCanvas') ?? document.querySelector('canvas'); const ctx = c.getContext('2d');
    if (!ctx) { performance.mark('mark:no-2d'); return; }
    const g = ctx.createLinearGradient(170, 80, 190, 100); g.addColorStop(0, '#fdba74'); g.addColorStop(1, '#334155');
    const path = (pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
    const marks = { rectAlpha: () => { ctx.globalAlpha = 0.5; ctx.fillStyle = g; ctx.fillRect(170.3, 80.3, 20, 9); }, hollowAlpha: () => { ctx.globalAlpha = 0.5; ctx.fillStyle = g; path([[200, 80], [214, 100], [200, 92], [186, 100]]); ctx.fill(); }, convexAlpha: () => { ctx.globalAlpha = 0.5; ctx.fillStyle = g; path([[200, 80], [214, 90], [200, 100], [186, 90]]); ctx.fill(); }, strokeAlpha: () => { ctx.globalAlpha = 0.5; ctx.strokeStyle = g; path([[200, 80], [214, 90], [200, 100], [186, 90]]); ctx.stroke(); } };
    for (const [n, f] of Object.entries(marks)) { performance.mark(`mark:try-${n}`); ctx.save(); f(); ctx.restore(); (await createImageBitmap(c)).close(); ctx.clearRect(0, 0, c.width, c.height); await wait(700); }
  });
}
await mark('launch'); await observer.join({ sound: true, music: true }); await mark('joined'); await observer.waitForArrival(30_000); await mark('flight');
const ctx = { session, observer, memo: {}, log, capture: async () => undefined, mark: () => undefined };
await actions.cruise(ctx, { ms: 12000, radius: 320, fire: true }); await mark('end');
await browser.stopTracing(); await browser.close(); await aside.close();
const t = JSON.parse(readFileSync(traceFile, 'utf8')); const ev = (Array.isArray(t) ? t : t.traceEvents); const srcs = ev.filter((e) => /^(RendererMainThread|RendererRasterWorker|WebGL)$/.test(e.name)); const at0 = ev.find((e) => e.name === 'mark:title').ts;
const out = ev.filter((e) => e.name?.startsWith('mark:') || e.name === 'createGraphicsPipeline' || (e.name?.endsWith('CHROMIUM::Flush') && e.dur > 45000)).sort((a, b) => a.ts - b.ts).map((e) => { const s = srcs.find((x) => x.ts <= e.ts && x.ts + x.dur >= e.ts + (e.dur ?? 0)); return e.name.startsWith('mark:') ? `\n${e.name} +${((e.ts - at0) / 1000).toFixed(0)}` : `  +${((e.ts - at0) / 1000).toFixed(0)} ${((e.dur ?? 0) / 1000).toFixed(0)}ms ${s?.name.slice(8)} ${e.args.desc ?? 'FLUSH'}`; }).join('\n');
writeFileSync(`w-${profile}-${tag}.txt`, out); console.log(out);
(await import('node:fs')).unlinkSync(traceFile);
