import { chromium } from '/home/user/wt-p15-title/node_modules/playwright-core/index.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('shots', { recursive: true });
const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=metal','--ignore-gpu-blocklist'] });
const out = {};
for (const run of [1, 2, 3]) {
  const c = await b.newContext({ viewport: { width: 1600, height: 900 } });
  const p = await c.newPage();
  await p.goto('http://127.0.0.1:4490/');
  await p.waitForSelector('#start-game:not([disabled])', { timeout: 60000 });
  await p.waitForTimeout(2500);
  await p.evaluate(() => {
    window.__log = [];
    document.querySelector('#start-game').addEventListener('click', () => {
      const t0 = performance.now();
      const tick = () => {
        const s = document.querySelector('#start-screen');
        const d = document.querySelector('.dock');
        const st = d && getComputedStyle(d);
        window.__log.push([Math.round(performance.now() - t0), s?.hidden ? 'hidden' : 'shown', st ? +Number(st.opacity).toFixed(2) : null, st?.transform]);
        if (performance.now() - t0 < 1500) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, true);
  });
  await p.click('#start-game');
  await p.waitForTimeout(2500);
  out[run] = await p.evaluate(() => window.__log.filter((r, i, a) => i < 40 && (i === 0 || r[1] !== a[i - 1][1] || r[2] !== a[i - 1][2])));
  console.log(run, JSON.stringify(out[run].map((r) => r.slice(0, 3))));
  await c.close();
}
writeFileSync('shots/peel.json', JSON.stringify(out));
await b.close();
