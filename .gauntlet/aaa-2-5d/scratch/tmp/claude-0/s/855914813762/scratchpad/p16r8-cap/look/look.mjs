import { mkdirSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
mkdirSync('out', { recursive: true });
const only = process.argv.slice(2);
const { browser } = await launchBrowser();
for (const label of only.length ? only : ['desktop', 'phone', 'landscape']) {
  const c = await browser.newContext(PROFILES[label].context);
  const p = await c.newPage();
  p.on('pageerror', (e) => console.log(label, 'ERROR', e.message));
  p.on('console', (m) => m.type() === 'error' && console.log(label, 'console', m.text()));
  await p.goto('http://127.0.0.1:4500/');
  const hit = (q) => p.locator(q).click();
  const still = () => p.waitForFunction(() => document.querySelector('.hangar-stage')?.dataset.motion === 'still', null, { timeout: 60000 });
  const shot = async (n) => { await still(); await p.waitForTimeout(1100); await still(); await p.screenshot({ path: `out/${label}-${n}.png` }); };
  await hit('#open-hangar');
  await p.waitForFunction(() => document.querySelector('[data-hangar]')?.dataset.backend);
  await p.evaluate(() => { const t = performance.now(); window.__gaps = []; let last = t; const f = (n) => { window.__gaps.push(n - last); last = n; if (n - t < 9000) requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await hit('[data-hangar-slot="engine"]');
  await p.waitForTimeout(120); await p.screenshot({ path: `out/${label}-early.png` });
  await p.waitForTimeout(8500);
  console.log(label, 'gaps over 30 ms while pictures paint', JSON.stringify(await p.evaluate(() => window.__gaps.filter((g) => g > 30).map(Math.round))));
  const slots = await p.evaluate(() => [...document.querySelectorAll('[data-hangar-slot]')].map((e) => e.dataset.hangarSlot));
  for (const slot of slots) {
    await hit(`[data-hangar-slot="${slot}"]`);
    await shot(`scout-${slot}`);
    const ids = await p.evaluate(() => [...document.querySelectorAll('.module-card:not(.is-equipped)')].map((e) => e.dataset.hangarCard));
    for (const id of ids) {
      await p.locator(`[data-hangar-card="${id}"] .module-look`).click();
      await shot(`scout-${slot}-${id}`);
    }
  }
  await p.locator('[data-hangar-action="assemble"]').click(); await p.waitForTimeout(500); await shot('scout');
  for (const tab of ['equipment', 'satellites', 'cargo']) {
    await hit(`[data-hangar-tab="${tab}"]`);
    await p.waitForTimeout(500); await shot(tab);
    const f = await p.evaluate(() => { const e = document.querySelector('.hangar-sheet'); return [e.scrollHeight, e.clientHeight, e.className]; });
    console.log(label, tab, JSON.stringify(f));
    if (tab === 'satellites') for (const id of ['field-landsat-7', 'field-aqua', 'field-goes-16', 'field-envisat', 'field-worldview-3']) { await hit(`[data-hangar-item="${id}"]`); await p.waitForTimeout(300); await shot(`sat-${id}`); }
  }
  await hit('[data-hangar-tab="ship"]');
  await p.getByRole('button', { name: 'Hauler', exact: true }).click(); await p.waitForTimeout(500); await shot('hauler');
  for (const slot of ['towRig', 'hull', 'laser']) {
    await hit(`[data-hangar-slot="${slot}"]`); await shot(`hauler-${slot}`);
    const ids = await p.evaluate(() => [...document.querySelectorAll('.module-card:not(.is-equipped)')].map((e) => e.dataset.hangarCard));
    for (const id of ids) { await p.locator(`[data-hangar-card="${id}"] .module-look`).click(); await shot(`hauler-${slot}-${id}`); }
  }
  await c.close();
}
await browser.close();
