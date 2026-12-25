// pages.mjs OUT 'JSON [{name,w,h,dpr,touch,held,kit,url}]'
import { mkdirSync } from 'node:fs';
import { launchBrowser } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const [, , out, jobs] = process.argv; mkdirSync(out, { recursive: true });
const { browser } = await launchBrowser({});
for (const j of JSON.parse(jobs)) {
  const c = await browser.newContext({ viewport: { width: j.w, height: j.h }, deviceScaleFactor: j.dpr ?? 1, hasTouch: !!j.touch, isMobile: !!j.touch });
  const page = await c.newPage();
  if (j.kit) await page.addInitScript((k) => localStorage.setItem('georoids.selectedShipKit', k), j.kit);
  if (j.held) await page.route('**/scout-core*', () => {});
  await page.goto('http://127.0.0.1:4490/' + (j.url ?? ''));
  if (j.held) await page.waitForTimeout(2500);
  else { await page.waitForSelector('#title-stage[data-painted]', { state: 'attached', timeout: 90000 }); await page.waitForTimeout(j.wait ?? 2500); }
  if (j.press) { await page.click(j.press); await page.waitForTimeout(1200); }
  await page.screenshot({ path: `${out}/${j.name}.png` });
  console.log(j.name, JSON.stringify(await page.evaluate(() => { const b = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [r.x, r.y, r.right, r.bottom].map(Math.round) : null; }; return { brand: b('.brand'), tools: b('.tools'), win: b('.stage-window'), input: b('#playerNameInput'), ph: document.querySelector('#playerNameInput').placeholder, sw: document.querySelector('#playerNameInput').scrollWidth, sc: [document.documentElement.scrollWidth, innerWidth, document.documentElement.scrollHeight, innerHeight] }; })));
  await c.close();
}
await browser.close();
