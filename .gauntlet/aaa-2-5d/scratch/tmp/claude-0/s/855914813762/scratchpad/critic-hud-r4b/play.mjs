import { createRequire } from 'node:module';
const require = createRequire('/opt/node-tools/package.json');
const { chromium } = require('playwright');
import { restartServer } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
await restartServer(4480);
const out = '/tmp/claude-0/s/855914813762/scratchpad/critic-hud-r4b/';
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const profiles = [
  ['desk', { viewport: { width: 1440, height: 900 } }, false],
  ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }, false],
  ['land', { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, true],
];
const pages = {};
for (const [n, opt, hauler] of profiles) {
  const c = await b.newContext(opt); const p = await c.newPage(); pages[n] = p;
  p.on('pageerror', (e) => console.log(n, 'pageerror', e.message));
  await p.goto('http://127.0.0.1:4480/'); await p.waitForSelector('#start-game', { timeout: 60000 });
  if (hauler) await p.locator('#ship-hauler').click({ force: true }).catch((e) => console.log('hauler', e.message.split('\n')[0]));
  await p.waitForTimeout(1500);
  if (opt.hasTouch) await p.locator('#start-game').tap(); else await p.locator('#start-game').click();
  await p.waitForTimeout(9000);
}
const shot = async (n, s) => { await pages[n].screenshot({ path: `${out}play-${n}-${s}.png` }); console.log(n, s); };
for (const n of ['desk', 'phone', 'land']) await shot(n, '1');
const btn = await pages.phone.evaluate(() => [...document.querySelectorAll('button')].filter((x) => x.offsetParent).map((x) => { const r = x.getBoundingClientRect(); return [x.innerText || x.ariaLabel, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), x.disabled]; }));
console.log(JSON.stringify(btn));
await pages.desk.keyboard.press('s'); await pages.desk.waitForTimeout(700); await shot('desk', 'brake');
await pages.desk.keyboard.press('e'); await pages.desk.waitForTimeout(700); await shot('desk', 'scan');
const tap = async (re, s) => { const l = pages.phone.getByRole('button', { name: re }).first(); await l.tap({ timeout: 5000 }).catch((e) => console.log(s, e.message.split('\n')[0])); await pages.phone.waitForTimeout(800); await shot('phone', s); };
await tap(/brake/i, 'brake'); await tap(/scan/i, 'scan'); 
await pages.phone.touchscreen.tap(322, 760); await pages.phone.waitForTimeout(1500); await shot('phone', 'map');
await pages.phone.keyboard.press('Escape'); await pages.phone.waitForTimeout(800);
// hand flying: desktop turns and shoots for a while, phone holds a steer touch
await pages.desk.keyboard.press('s');
await pages.desk.keyboard.down('ArrowLeft'); await pages.desk.waitForTimeout(600); await shot('desk','turn'); await pages.desk.keyboard.up('ArrowLeft');
await pages.desk.keyboard.down('Space');
for (let i=0;i<4;i++){ await pages.desk.waitForTimeout(2500); await shot('desk','fire'+i); await shot('phone','fly'+i); await shot('land','fly'+i); }
await b.close(); process.exit(0);
