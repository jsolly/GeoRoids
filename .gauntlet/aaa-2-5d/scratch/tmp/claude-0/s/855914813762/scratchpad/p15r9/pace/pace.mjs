// Frames a title page draws in twenty seconds, one page at a time.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { useStack } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await useStack(4530);
const { browser } = await launchBrowser().then((b) => (b.browser ? b : { browser: b }));
const lines = [];
for (const label of ['desktop','phone','desktop','phone','desktop','phone']) {
  const p = new Pilot({ browser, profile: PROFILES[label], name: 'Ada', kit: 'scout', baseUrl: 'http://127.0.0.1:4530/', log: () => undefined });
  await p.open();
  await p.title(); const cards = await p.page.evaluate(() => document.querySelectorAll('img.render').length);
  await new Promise((r) => setTimeout(r, 15000));
  const pace = () => p.page.evaluate(() => new Promise((done) => {
    const start = performance.now(); let n = 0; let last = start; const gaps = [];
    const tick = () => { n++; const now = performance.now(); gaps.push(now - last); last = now; if (now - start > 20000) { gaps.sort((x, y) => x - y); done(`${((now - start) / n).toFixed(1)} mean ${gaps[Math.floor(gaps.length * 0.95)].toFixed(1)} p95`); } else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }));
  const say = (t) => { lines.push(t); console.log(t); writeFileSync(`${out}pace.txt`, lines.join('\n')); };
  say(`${label} cards when ready ${cards}`); say(`${label} title ${await pace()}`);
  await p.context.close(); continue;
  await p.page.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout: 150000 });
  await new Promise((r) => setTimeout(r, 12000));
  say(`${label} hangar ${await pace()}`);
  await p.context.close();
}
await browser.close();
