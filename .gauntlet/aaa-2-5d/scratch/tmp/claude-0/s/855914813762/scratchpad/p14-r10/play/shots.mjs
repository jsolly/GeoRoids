import { createRequire } from 'node:module';
const require = createRequire('/home/user/wt-p14-hud/package.json');
const { chromium } = require('playwright');
const out = '/tmp/claude-0/s/855914813762/scratchpad/p14-r10/play/';
const b = await chromium.launch({ args: ['--ignore-gpu-blocklist'] });
for (const [name, w, h, touch] of [['d2560', 2560, 1440, false], ['d1280', 1280, 720, false], ['small', 360, 640, true]]) {
  const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://127.0.0.1:4486/');
  await p.locator('input').first().fill(`Shot${name}`);
  await p.getByRole('button', { name: /enter universe/i }).click();
  await p.waitForTimeout(4000);
  await p.keyboard.press('KeyS');
  await p.waitForTimeout(6000);
  await p.screenshot({ path: `${out}shot-${name}.png`, timeout: 90000 });
  console.log(name, errs, await p.evaluate(() => [...document.querySelectorAll('.action-dock button, .field-hints *')].map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.className.slice(0, 20), r.left | 0, r.top | 0, r.right | 0, r.bottom | 0].join(' '); })));
  await c.close();
}
await b.close();
