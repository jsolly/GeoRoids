import { createRequire } from 'node:module';
const require = createRequire('/home/user/wt-p14-hud/package.json');
const { chromium } = require('playwright');
const out = '/tmp/claude-0/s/855914813762/scratchpad/p14-r10/play/';
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [name, w, h, touch] of [['small', 360, 640, true], ['land', 844, 390, true], ['d1280', 1280, 720, false], ['d2560', 2560, 1440, false]]) {
  const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  c.setDefaultTimeout(180000);
  const p = await c.newPage();
  await p.goto('http://127.0.0.1:4486/');
  await p.locator('input').first().fill(`Shot${name}`);
  await p.locator('#start-game').evaluate((e) => e.click());
  await p.locator('#universe-map-toggle').waitFor({ state: 'visible' });
  await p.waitForTimeout(w > 2000 ? 40000 : 9000);
  if (!touch) await p.locator('#universe-map-toggle').evaluate((e) => e.focus());
  await p.screenshot({ path: `${out}shot-${name}.png`, timeout: 180000 });
  await c.close();
}
await b.close();
