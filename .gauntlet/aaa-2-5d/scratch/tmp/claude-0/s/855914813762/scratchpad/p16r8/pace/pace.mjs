// Frame times of the title, the idle hangar and an opening mount, one page at a time.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const { browser } = await launchBrowser();
const lines = [];
const say = (t) => { lines.push(t); console.log(t); writeFileSync(`${out}pace.txt`, lines.join('\n')); };
for (const label of ['desktop', 'phone', 'desktop', 'phone']) {
  const c = await browser.newContext(PROFILES[label].context);
  const p = await c.newPage();
  await p.goto('http://127.0.0.1:4500/');
  await p.locator('#open-hangar').waitFor();
  await p.waitForTimeout(15000);
  const pace = (ms, q) => p.evaluate(([ms, q]) => new Promise((done) => {
    const start = performance.now(); let last = start; const gaps = [];
    if (q) document.querySelector(q).click();
    const tick = () => { const now = performance.now(); gaps.push(now - last); last = now;
      if (now - start > ms) { const s = [...gaps].sort((x, y) => x - y); const at = (k) => s[Math.floor((s.length - 1) * k)].toFixed(0);
        done(`mean ${((now - start) / gaps.length).toFixed(1)} p50 ${at(0.5)} p95 ${at(0.95)} p99 ${at(0.99)} worst ${s.slice(-4).map((v) => v.toFixed(0)).join(',')}`); } else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }), [ms, q]);
  say(`${label} title   ${await pace(20000)}`);
  const t = Date.now();
  await p.evaluate(() => document.querySelector('#open-hangar').click());
  await p.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout: 150000 });
  say(`${label} opens   ${Date.now() - t} ms`);
  await p.waitForTimeout(5000);
  say(`${label} mount   ${await pace(4000, '[data-hangar-slot="engine"]')}`);
  say(`${label} mount 2 ${await pace(4000, '[data-hangar-slot="hull"]')}`);
  say(`${label} seats   ${await pace(5000, '[data-hangar-action="assemble"]')}`);
  await p.waitForTimeout(4000);
  say(`${label} hangar  ${await pace(15000)}`);
  await c.close();
}
await browser.close();
