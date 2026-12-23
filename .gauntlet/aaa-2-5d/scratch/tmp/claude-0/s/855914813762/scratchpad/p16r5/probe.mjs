// probe.mjs <profile> <outPrefix> step step ... ; steps: title hangar explode slot:x module:x hover:x assemble tab:x item:x kit:x now:<ms> shot:<name>
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const [profile, prefix, ...steps] = process.argv.slice(2);
const { browser } = await launchBrowser();
const context = await browser.newContext({ ...PROFILES[profile].context, colorScheme: 'dark' });
const page = await context.newPage();
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 400)));
page.setDefaultTimeout(120000);
const press = async (sel) => { const l = page.locator(sel).first(); await l.evaluate((e) => { e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); e.click(); }); };
const still = async () => {
  await page.evaluate(() => { window.__d = 0; requestAnimationFrame(() => requestAnimationFrame(() => { window.__d = 1; })); });
  await page.waitForFunction(() => window.__d && (document.querySelector('.hangar-stage')?.dataset.motion ?? 'still') === 'still');
};
try {
  await page.goto(process.env.URL ?? 'http://127.0.0.1:4580/');
  for (const step of steps) {
    const [name, arg] = step.split(/:(.*)/);
    if (name === 'title') { await page.locator('#open-hangar').waitFor(); await page.waitForTimeout(3000); }
    else if (name === 'hangar') { await page.locator('#open-hangar:enabled').waitFor(); await press('#open-hangar'); await page.locator('[data-hangar]:not([data-backend=""])').waitFor(); if (arg !== 'now') await still(); }
    else if (name === 'explode' || name === 'assemble') { await press(`[data-hangar-action="${name}"]`); if (arg !== 'now') await still(); }
    else if (name === 'slot') { await press(`[data-hangar-slot="${arg}"]`); await still(); }
    else if (name === 'module') { await press(`[data-hangar-module="${arg}"]`); await page.waitForTimeout(500); await still(); }
    else if (name === 'hover') { await page.locator(`[data-hangar-module="${arg}"], [data-hangar-slot="${arg}"]`).first().hover(); await page.waitForTimeout(1200); }
    else if (name === 'tab') { await press(`[data-hangar-tab="${arg}"]`); await page.waitForTimeout(600); await still(); }
    else if (name === 'item') { await press(`[data-hangar-item="${arg}"]`); await page.waitForTimeout(600); await still(); }
    else if (name === 'kit') { await press(`.kit-switch button:nth-child(${arg === 'hauler' ? 2 : 1})`); await page.waitForTimeout(600); await still(); }
    else if (name === 'now') await page.waitForTimeout(Number(arg));
    else if (name === 'eval') console.log(await page.evaluate(arg));
    else if (name === 'shot') await page.screenshot({ path: `${prefix}-${arg}.png` });
    if (name !== 'shot') console.log('ok', step);
  }
} finally { await browser.close(); }
