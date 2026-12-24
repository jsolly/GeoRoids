import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const { launchBrowser } = await import('/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs');
const names = process.argv[2].split(','), W = +process.argv[3], H = +process.argv[4], steps = +process.argv[5], phases = +process.argv[6];
mkdirSync(join(here, 'out', 'sweep'), { recursive: true });
const { browser } = await launchBrowser({ args: ['--disable-frame-rate-limit', '--disable-gpu-vsync'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 600)));
await page.route('https://bench.localhost/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>b</title>' }));
await page.goto('https://bench.localhost/');
for (const b of names) await page.addScriptTag({ type: 'module', content: readFileSync(join(here, `bundle-${b}.js`), 'utf8') });
await page.addScriptTag({ content: readFileSync(join(here, 'page.js'), 'utf8') });
await page.waitForFunction((n) => Object.keys(globalThis.builds ?? {}).length === n, names.length);
for (const n of names) { let dead = 0, bad = 0, worst = -1;
  for (let k = 0; k < phases; k++) { const r = await page.evaluate((a) => sweep(...a), [n, W, H, steps, k]); dead += r.dead; bad += r.badFrames; if (r.worst > worst) { worst = r.worst; if (r.first) writeFileSync(join(here, 'out', 'sweep', `${n}.png`), Buffer.from(r.first.split(',')[1], 'base64')); } }
  console.log(`SWEEP ${n}: ${steps * phases} frames, dead black pixels ${dead}, frames with a block ${bad}, worst ${worst}`); }
await browser.close();
