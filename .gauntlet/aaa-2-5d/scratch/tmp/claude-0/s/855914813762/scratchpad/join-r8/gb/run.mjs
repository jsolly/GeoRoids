// node run.mjs JOB : time or picture the renderer on a real frame
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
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
for (const b of job.builds) await page.addScriptTag({ type: 'module', content: [0, 1, 2, 3, 4, 5].map((i) => `bundle-${b}.${i}.txt.js`).filter((f) => existsSync(join(here, f))).map((f) => readFileSync(join(here, f), 'utf8')).join('') });
await page.addScriptTag({ content: readFileSync(join(here, 'page.js'), 'utf8') });
await page.waitForFunction((n) => Object.keys(globalThis.builds ?? {}).length === n, job.builds.length);
for (const b of job.builds) await page.evaluate((n) => ready(n), b);
const med = (v, q = 0.5) => { const s = [...v].sort((a, b) => a - b); return Number(s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(2)); };
const results = [];
for (const c of job.cases) {
  const { zooms = {}, label, profile = 'desktop', w = 1440, h = 900, dpr = 1, samples = 4, scale = 1, rounds = 12, count = 4, frame = {}, takes, shots } = c;
  const W = w * dpr, H = h * dpr;
  if (shots) {
    for (const [name, mode, zoom] of takes) {
      const url = await page.evaluate(([name, mode, W, H, samples, scale, profile, frame, ratio]) => {
        if (mode === 'twin') { const t = twinShot(name, makeFrame(name, profile, frame), ratio, W, H); return frame.wrecks ? overlay(t, W, H, name === 'join') : t; }
        const o = open(name, mode, W, H, samples, scale);
        const f = makeFrame(name, profile, frame);
        const u = shot(o, f, ratio); shut(o); return frame.wrecks && !frame.plain ? overlay(u, W, H, name === 'join') : u;
      }, [name, mode, W, H, samples, scale, profile, { w, h, ...(zoom ? { zoom } : {}), ...frame }, dpr * scale]);
      const dark = await page.evaluate(async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] === 0) n++; return n; }, url);
      console.log('BLACK', label, name, mode, dark);
      writeFileSync(join(out, `${label}-${name}-${mode}-${zoom ?? 1}.png`), Buffer.from(url.split(',')[1], 'base64'));
    }
    continue;
  }
  const r = await page.evaluate(async ([takes, W, H, samples, scale, profile, frame, ratio, rounds, count]) => {
    const list = takes.map(([name, mode, zoom = 1]) => Object.assign(open(name, mode, W, H, samples, scale), { key: name + '@' + zoom, zoom }));
    const frames = {};
    for (const o of list) frames[o.key] ??= makeFrame(o.name, profile, { ...frame, zoom: o.zoom });
    const info = Object.fromEntries(Object.entries(frames).map(([k, f]) => [k, { hulls: f.hulls?.length, rocks: f.rockCount, meshes: f.meshCount, lights: f.floorLightCount, floorLines: f.floorLineCount, contours: f.contours.reduce((n, l) => n + l.segments.length, 0), surges: f.surgeCount }]));
    for (const o of list) draw(o, frames[o.key], ratio, 12);
    for (let i = 0; i < rounds; i++) {
      const order = [...list]; for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
      for (const o of order) {
        o.times.push(draw(o, frames[o.key], ratio, count));
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    const rows = list.map((o) => ({ name: o.key, mode: o.mode, times: o.times, stats: { ...o.r.stats() } }));
    list.forEach(shut);
    const g = document.createElement('canvas').getContext('webgl2');
    const d = g.getExtension('WEBGL_debug_renderer_info');
    return { rows, info, renderer: g.getParameter(d.UNMASKED_RENDERER_WEBGL) };
  }, [takes, W, H, samples, scale, profile, { w, h, ...frame }, dpr * scale, rounds, count]);
  console.log(`## ${label} ${W}x${H} msaa ${samples} scale ${scale} ${r.renderer} ${JSON.stringify(r.info)}`);
  for (const x of r.rows) {
    const t = x.times.map((v) => v[0]);
    console.log(`  ${(x.name + '/' + x.mode).padEnd(26)} median ${med(t)} min ${med(t, 0)} p25 ${med(t, 0.25)} p95 ${med(t, 0.95)}  cpu ${med(x.times.map((v) => v[1]))}`);
  }
  results.push({ label, ...r });
}
if (0) { const beams = await page.evaluate(() => oldBeams(1440, 900, 40)); console.log("old 2D beams with", med(beams.with), "without", med(beams.without)); }
for (const c of results) for (const r of c.rows) console.log("TAKES", c.label, r.name, r.mode, r.times.map((v) => v[0].toFixed(1)).join(" "));
writeFileSync(join(out, 'results.json'), JSON.stringify(results));
await browser.close();
