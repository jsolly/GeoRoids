// Quick title screenshots: node shot.mjs <tag> [query] [waitMs]
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const tag = process.argv[2] ?? 'a';
const query = process.argv[3] ?? '';
const wait = Number(process.argv[4] ?? 2500);
const actions = (process.argv[5] ?? '').split(',').filter(Boolean);
const out = '/tmp/claude-0/s/855914813762/scratchpad/p15/shots';
const { browser } = await launchBrowser();
for (const [name, profile] of [['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }], ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]]) {
  const context = await browser.newContext(profile);
  const page = await context.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text()); });
  page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message));
  await page.goto('http://127.0.0.1:4490/' + query, { waitUntil: 'domcontentloaded' });
  await page.locator('#start-game:not([disabled])').waitFor({ timeout: 90000 });
  if (process.env.HIDE_UI) await page.addStyleTag({ content: '#start-screen{opacity:0!important}' });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${out}/${tag}-${name}.png` });
  for (const action of actions) {
    if (action.startsWith('ship-')) {
      await page.locator('#' + action).click();
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${out}/${tag}-${name}-${action}.png` });
    } else if (action === 'join') {
      await page.locator('#start-game').click();
      for (const ms of [150, 350, 600, 900, 1300, 1800]) {
        await page.waitForTimeout(ms === 150 ? 150 : 250);
        await page.screenshot({ path: `${out}/${tag}-${name}-join-${ms}.png` });
      }
    }
  }
  console.log(name, logs.slice(0, 8).join('\n'));
  await context.close();
}
await browser.close();
