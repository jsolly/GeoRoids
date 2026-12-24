import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const { browser } = await launchBrowser();
execFileSync('node', ['bundle-bench.mjs', 'bundle.js', 'field.json'], { cwd: import.meta.dirname, stdio: 'inherit' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('pageerror', e.message));
await page.setContent('<canvas id="c"></canvas>');
await page.addScriptTag({ content: readFileSync(new URL('bundle.js', import.meta.url), 'utf8') });
const ship = (kit, crew, color, x, y, angle, turn) => ({ kit, crew, color, x, y, angle, turn, thrust: 1 });
const ships = [ship('scout', 'local', 'teal', 0, 0, 30, 200), ship('hauler', 'teammate', 'blue', -120, 40, 10, -150), ship('scout', 'teammate', 'pink', 120, -40, 80, 0)];
const out = { gpu: await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; }) };
for (const [name, view] of Object.entries({ desktop: { width: 1440, height: 900, dpr: 1, zoom: 1.64 }, phone: { width: 390, height: 844, dpr: 2, zoom: 0.8 } })) {
  const at = (extra) => page.evaluate((s) => globalThis.draw(s), { ...view, steps: 30, bench: true, ships, ...extra });
  await at({});
  const a = await at({ empty: true }); const b = await at({}); const c = await at({ empty: true }); const d = await at({});
  out[name] = { withoutShips: [a, c], withShips: [b, d], hullsMs: ((b.ms + d.ms) - (a.ms + c.ms)) / 2 };
}
console.log(JSON.stringify(out, null, 1));
writeFileSync(new URL('bench.json', import.meta.url), JSON.stringify(out, null, 1));
await browser.close();
