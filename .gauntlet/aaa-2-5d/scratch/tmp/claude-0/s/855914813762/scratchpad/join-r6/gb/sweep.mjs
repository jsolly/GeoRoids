import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const { launchBrowser } = await import('/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs');
const [names, what, modes, W, H, steps, phases] = process.argv.slice(2).map((v, i) => i < 3 ? v.split(',') : +v);
mkdirSync(join(here, 'out', 'sweep'), { recursive: true });
const { browser } = await launchBrowser({ args: ['--disable-frame-rate-limit', '--disable-gpu-vsync'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 600)));
await page.route('https://bench.localhost/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>b</title>' }));
await page.goto('https://bench.localhost/');
for (const b of names) await page.addScriptTag({ type: 'module', content: readFileSync(join(here, `bundle-${b}.js`), 'utf8') });
await page.addScriptTag({ content: readFileSync(join(here, 'page.js'), 'utf8') });
await page.waitForFunction((n) => Object.keys(globalThis.builds ?? {}).length === n, names.length);
for (const w of what) for (const n of names) for (const m of modes) { let dead = 0, bad = 0, worst = -1, marked = 0;
  for (let k = 0; k < phases; k++) { const r = await page.evaluate((a) => sweep(...a), [n, W, H, steps, k, w, m]); dead += r.dead; bad += r.badFrames; marked += r.marked; if (r.worst > worst) { worst = r.worst; if (r.first) writeFileSync(join(here, 'out', 'sweep', `${w}-${n}-${m}.png`), Buffer.from(r.first.split(',')[1], 'base64')); } }
  console.log(`SWEEP ${w} ${n}/${m}: ${steps * phases} frames, black pixels ${dead}, frames with a block ${bad}, worst ${worst}, marked ${marked}`); }
await browser.close();
