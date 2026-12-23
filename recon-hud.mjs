import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('playwright');
const { stopStack } = await import(process.cwd() + '/.gauntlet/aaa-2-5d/harness/stack.mjs');
const out = 'sout'; mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const sizes = { phone: [390, 844, true], landscape: [844, 390, true], wide: [1600, 900, false] };
const pages = {};
for (const [name, [width, height, touch]] of Object.entries(sizes)) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: touch, hasTouch: touch });
  const page = await ctx.newPage(); pages[name] = page;
  await page.goto('http://127.0.0.1:4480/', { waitUntil: 'load' });
  await page.fill('#playerNameInput', name);
  await page.locator('#start-game:not([disabled])').click({ timeout: 60000 });
}
await new Promise((r) => setTimeout(r, 12000));
for (const [name, page] of Object.entries(pages)) await page.screenshot({ path: `${out}/${name}-town.png` });
await stopStack(4480);
await new Promise((r) => setTimeout(r, 2500));
for (const [name, page] of Object.entries(pages)) await page.screenshot({ path: `${out}/${name}-gone.png` });
await browser.close();
console.log('done');
