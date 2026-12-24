// node run.mjs JOB : time or picture the renderer on a real frame
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const { launchBrowser } = await import('/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs');
const { jobs } = await import('./jobs.mjs');
const job = jobs[process.argv[2]];
const out = join(here, 'out', process.argv[2]);
mkdirSync(out, { recursive: true });
const { browser } = await launchBrowser({ args: ['--disable-frame-rate-limit', '--disable-gpu-vsync'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 600)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 400)); });
await page.route('https://bench.localhost/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>b</title>' }));
await page.goto('https://bench.localhost/');
await page.evaluate((s) => { globalThis.SCENE = s; }, JSON.parse(readFileSync(join(here, 'scene.json'), 'utf8')));
for (const b of job.builds) await page.addScriptTag({ type: 'module', content: readFileSync(join(here, `bundle-${b}.js`), 'utf8') });
await page.addScriptTag({ content: readFileSync(join(here, 'page.js'), 'utf8') });
await page.waitForFunction((n) => Object.keys(globalThis.builds ?? {}).length === n, job.builds.length);
const med = (v, q = 0.5) => { const s = [...v].sort((a, b) => a - b); return Number(s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(2)); };
const r = await page.evaluate(() => { const f = makeFrame('new', 'desktop', { w: 1440, h: 900 }); const n = f.ribbonSegmentCount * 60, d = f.ribbons; const lo = Array(10).fill(1e9), hi = Array(10).fill(-1e9); let bad = 0, degenerate = 0, big = []; for (let i = 0; i < n; i++) { const v = d[i]; if (!Number.isFinite(v)) bad++; lo[i % 10] = Math.min(lo[i % 10], v); hi[i % 10] = Math.max(hi[i % 10], v); }
 const ex = []; for (let s = 0; s < f.ribbonSegmentCount; s++) { const o = s * 60; const X = d[o] - f.view.centerX, Y = d[o + 1] - f.view.centerY; if (X > 0 && Math.hypot(X, Y) < 200) ex.push([...d.slice(o, o + 20)].map((v) => +v.toPrecision(5)).join(' ')); }
 return { n: f.ribbonSegmentCount, bad, lo, hi, ex: ex.slice(0, 12), m: ex.length }; });
console.log(JSON.stringify(r, null, 1)); await browser.close();
