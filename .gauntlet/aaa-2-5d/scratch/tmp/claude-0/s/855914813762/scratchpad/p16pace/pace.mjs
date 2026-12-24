// Frames a title page draws in twenty seconds, one page at a time.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { useStack } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await useStack(4500);
const { browser } = await launchBrowser().then((b) => (b.browser ? b : { browser: b }));
const lines = [];
for (const label of ['desktop', 'phone', 'landscape', 'phone', 'desktop']) {
  const p = new Pilot({ browser, profile: PROFILES[label], name: 'Ada', kit: 'scout', baseUrl: 'http://127.0.0.1:4500/', log: () => undefined });
  await p.open();
  await p.title();
  await new Promise((r) => setTimeout(r, 15000));
  const frames = await p.page.evaluate(() => new Promise((done) => {
    const start = performance.now(); let n = 0;
    const tick = () => { n++; const t = performance.now() - start; if (t > 20000) done((t / n).toFixed(0)); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }));
  lines.push(`${label} ${frames} ms a frame`);
  console.log(lines.at(-1)); writeFileSync(`${out}pace.txt`, lines.join('\n'));
  await p.context.close();
}
await browser.close();
