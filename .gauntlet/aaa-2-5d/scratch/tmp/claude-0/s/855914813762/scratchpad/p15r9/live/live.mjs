// Three pilots on a desktop, a phone and a phone on its side: title at rest, settings, launch, landing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { useStack } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const port = 4520;
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await useStack(port);
const { browser } = await launchBrowser().then((b) => (b.browser ? b : { browser: b }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const notes = [];
const note = (t) => { notes.push(t); console.log(t); writeFileSync(`${out}notes.txt`, notes.join('\n')); };
for (const [label, name, kit] of [['desktop', 'Ada', 'scout'], ['phone', 'Bo', 'hauler'], ['landscape', 'Cy', 'scout']]) {
  const p = new Pilot({ browser, profile: PROFILES[label], name, kit, baseUrl: `http://127.0.0.1:${port}/`, log: note });
  const shot = async (n) => { await p.page.screenshot({ path: `${out}${label}-${n}.jpg`, type: 'jpeg', quality: 90 }).catch((e) => note(`${label} ${n}: ${e.message}`)); };
  try {
    await p.open();
    await p.title();
    await p.selectShip(kit);
    await wait(6000);
    await shot('1-title');
    if (label === 'phone') {
      await p.press('#open-settings'); await wait(400); await shot('2-settings');
      await p.page.keyboard.press('Escape'); await wait(400);
      note(`settings after Escape ${await p.page.locator('#title-settings').isVisible()}`);
    }
    await p.page.evaluate(() => {
      window.__gaps = []; let last = performance.now();
      const tick = (now) => { window.__gaps.push([Math.round(now), Math.round((now - last) * 10) / 10]); last = now; requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    const joined = p.join().catch((e) => note(`${label} join: ${e.message}`));
    for (let i = 0; i < 26; i++) { await shot(`3-launch-${String(i).padStart(2, '0')}`); await wait(60); }
    await joined;
    await p.waitForArrival(40000);
    await shot('4-landed');
    await wait(2000);
    await shot('5-play');
    const gaps = await p.page.evaluate(() => window.__gaps.map((g) => g[1]));
    const s = [...gaps].sort((a, b) => a - b);
    note(`${label} frames ${s.length} p50 ${s[s.length >> 1]} p95 ${s[Math.floor(s.length * 0.95)]} max ${s.at(-1)} errors ${JSON.stringify(p.errors.slice(0, 5))}`);
  } catch (error) { note(`${label}: ${error.stack}`); await shot('x-failed'); }
}
await browser.close();
process.exit(0);
