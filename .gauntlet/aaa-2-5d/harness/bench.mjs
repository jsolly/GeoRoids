import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { Session } from './session.mjs';
import { restartServer } from './stack.mjs';
import { summarizeFrames } from './perf.mjs';
import { pictureRate } from './remote/picture.mjs';
import { sleep } from './util.mjs';
const require = createRequire(join(process.cwd(), 'package.json'));
const { chromium } = require('playwright');
const real = chromium.launch.bind(chromium);
let variant = null;
const blind = () => {
  for (const p of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype])
    for (const k of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements','clear','blitFramebuffer','generateMipmap'])
      if (p[k]) p[k] = () => undefined;
  const c = CanvasRenderingContext2D.prototype;
  for (const k of ['fill','stroke','fillRect','strokeRect','fillText','strokeText','drawImage','putImageData']) c[k] = () => undefined;
};
chromium.launch = async (o = {}) => {
  const browser = await real({ ...o, ...(variant.launch ?? {}), args: [...(o.args ?? []), ...(variant.args ?? [])], env: { ...process.env, ...(variant.env ?? {}) } });
  const make = browser.newContext.bind(browser);
  browser.newContext = async (c = {}) => {
    const crew = c.deviceScaleFactor === 0.5;
    if (variant.noVideo) delete c.recordVideo;
    const ctx = await make(c);
    if (crew && variant.blindCrew) await ctx.addInitScript(blind);
    return ctx;
  };
  return browser;
};
const V = {
  base: {},
  solo: { pilots: 1 },
  blind: { blindCrew: true },
  blindnovideo: { blindCrew: true, noVideo: true },
  full: { blindCrew: true, launch: { channel: 'chromium' } },
  egl: { blindCrew: true, args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'], env: { LIBGL_ALWAYS_SOFTWARE: '1' } },
  fullegl: { blindCrew: true, launch: { channel: 'chromium' }, args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'], env: { LIBGL_ALWAYS_SOFTWARE: '1' } },
  lvp: { blindCrew: true, launch: { channel: 'chromium' }, args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist'] },
  shellall: { args: ['--use-angle=metal'] },
  shellblind: { blindCrew: true, args: ['--use-angle=metal'] },
  headed: { blindCrew: true, launch: { headless: false }, args: ['--use-angle=metal'] },
  headedall: { launch: { headless: false }, args: ['--use-angle=metal'] },
  fullnovideo: { blindCrew: true, noVideo: true, launch: { channel: 'chromium' } },
  metal: { blindCrew: true, launch: { channel: 'chromium' }, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu'] },
  shellmetal: { blindCrew: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu'] },
  metalall: { launch: { channel: 'chromium' }, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu'] },
};
const cpu = () => {
  const out = spawnSync('ps', ['-axo', 'pid=,time=,args='], { encoding: 'utf8', maxBuffer: 1e8 }).stdout;
  const m = new Map();
  for (const l of out.split('\n')) {
    const g = /^\s*(\d+)\s+(?:(\d+)-)?([\d:.]+)\s+(.*)$/.exec(l);
    if (!g) continue;
    const s = g[3].split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
    const a = g[4];
    const kind = /--type=([a-z-]+)/.exec(a)?.[1] ?? (/ffmpeg/.test(a) ? 'ffmpeg' : /stage-server/.test(a) ? 'server' : /serve\.mjs/.test(a) ? 'static' : /bench/.test(a) ? 'bench' : /[Cc]hrom/.test(a) ? 'browser' : null);
    if (kind) m.set(`${kind}:${g[1]}`, s);
  }
  return m;
};
const outDir = process.env.REMOTE_COLLECT;
mkdirSync(outDir, { recursive: true });
const profile = process.env.PROFILE ?? 'desktop';
for (const name of process.argv.slice(2)) {
  variant = V[name];
  const t0 = Date.now();
  let row = { name, profile };
  let s;
  try {
    await restartServer(Number(process.env.HARNESS_CLIENT_PORT));
    s = new Session({ baseUrl: process.env.HARNESS_BASE_URL, observerUrl: `${process.env.HARNESS_BASE_URL}?performance=1&renderDpr=2`, observerProfile: profile, observerKit: 'scout', pilots: variant.pilots ?? 3, outDir: join(outDir, name), prefix: '', sound: true });
    await s.open();
    row.openS = (Date.now() - t0) / 1000;
    await s.joinAll();
    s.setWingmen({ fire: true });
    row.joinS = (Date.now() - t0) / 1000;
    await sleep(3000);
    row.gl = await s.observer.page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const d = g?.getExtension('WEBGL_debug_renderer_info'); return d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : null; });
    const pages = [s.observer, ...s.wingmen].map((p) => p.page);
    const a = cpu();
    await Promise.all(pages.map((p) => p.evaluate(() => window.__harnessPerf.start())));
    await sleep(12000);
    const r = await Promise.all(pages.map((p) => p.evaluate(() => window.__harnessPerf.stop())));
    const b = cpu();
    const use = {};
    for (const [k, v] of b) { const kind = k.split(':')[0]; const d = (v - (a.get(k) ?? 0)) / 12; if (d > 0.03) (use[kind] ??= []).push(Math.round(d * 100)); }
    row.fps = r.map((x) => summarizeFrames(x).fps);
    row.observer = summarizeFrames(r[0]).frameMs;
    row.cpuPct = use;
    await s.capture('still');
  } catch (e) { row.error = String(e).slice(0, 400); }
  try { const c = await s?.close(); if (c?.video) { const { changes, ...r } = pictureRate(c.video); row.picture = r; } row.audioBytes = c?.audio?.results?.map((x) => x.bytes); row.errors = Object.values(c?.errors ?? {}).flat().slice(0, 3); } catch (e) { row.closeError = String(e).slice(0, 200); }
  row.totalS = (Date.now() - t0) / 1000;
  console.log(JSON.stringify(row));
  appendFileSync(join(outDir, 'bench.jsonl'), `${JSON.stringify(row)}\n`);
}
