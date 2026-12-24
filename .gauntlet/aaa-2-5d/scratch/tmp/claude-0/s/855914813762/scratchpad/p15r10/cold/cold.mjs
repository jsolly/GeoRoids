import { writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { UI } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/probe.mjs';
const baseUrl = 'http://127.0.0.1:4490/';
const rows = [];
for (let take = 0; take < 5; take++) {
  for (const [profile, kit] of [['desktop', 'hauler'], ['phone', 'scout']]) {
    const { browser } = await launchBrowser({}); // cold: nothing compiled or cached
    const me = new Pilot({ browser, profile: PROFILES[profile], name: `P${take}${profile[0]}`, kit, baseUrl, log: () => {} });
    await me.open(); await me.page.goto(baseUrl);
    await me.page.locator(`${UI.enter}:not([disabled])`).waitFor({ timeout: 90000 });
    await me.selectShip(kit); await me.page.waitForTimeout(2500);
    await me.page.evaluate(() => {
      const out = { stamps: [], press: 0 }; globalThis.__pace = out;
      document.querySelector('#start-game').addEventListener('click', () => { out.press = performance.now(); }, true);
      const tick = (t) => { out.stamps.push(t); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
    });
    await me.press(UI.enter);
    await me.page.waitForTimeout(8000);
    const { stamps, press } = await me.page.evaluate(() => globalThis.__pace);
    const run = stamps.filter((t) => t >= press - 20 && t <= press + 5000);
    const gaps = run.slice(1).map((t, i) => [Math.round(t - run[i]), Math.round(run[i] - press)]).sort((a, b) => b[0] - a[0]);
    const row = { take, profile, kit, frames: run.length, holds: gaps.slice(0, 4).map(([g, at]) => `${g}ms@${at}`) };
    rows.push(row); console.log(JSON.stringify(row));
    await browser.close();
  }
}
writeFileSync(new URL('./pace.json', import.meta.url), JSON.stringify(rows, null, 1));
