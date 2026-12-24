// Three pilots: title and refit on a desktop, a phone and a phone on its side, then in flight.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { useStack } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const port = 4500;
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await useStack(port);
const browsers = [];
const fresh = async () => { const b = await launchBrowser(); const x = b.browser ?? b; browsers.push(x); return x; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const notes = [];
const note = (t) => { notes.push(t); console.log(t); writeFileSync(`${out}notes.txt`, notes.join('\n')); };
const crew = [];
async function still(page) {
  await wait(400);
  await page.waitForFunction(() => (document.querySelector('.hangar-stage')?.dataset.motion ?? 'still') === 'still', undefined, { timeout: 150000 }).catch(() => note('motion never settled'));
  await wait(400);
}
for (const [label, name, kit] of [['desktop', 'Ada', 'scout'], ['phone', 'Bo', 'hauler'], ['landscape', 'Cy', 'scout']]) {
  const p = new Pilot({ browser: await fresh(), profile: PROFILES[label], name, kit, baseUrl: `http://127.0.0.1:${port}/`, log: note });
  const shot = async (n) => { await p.page.screenshot({ path: `${out}${label}-${n}.jpg`, type: 'jpeg', quality: 88 }).catch((e) => note(`${label} ${n}: ${e.message}`)); };
  try {
    await p.open();
    await p.title();
    await p.selectShip(kit);
    await wait(5000);
    await p.page.bringToFront();
    await shot('1-title');
    await p.press('#open-hangar');
    await p.page.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout: 150000 });
    await still(p.page);
    await shot('2-hangar');
    await p.press('[data-hangar-slot="engine"]');
    await still(p.page);
    const card = p.page.locator('[data-hangar-card="engine-torch"] .module-look');
    await (p.touch ? card.tap() : card.click());
    await still(p.page);
    await shot('3-preview');
    await p.press('[data-hangar-module="engine-torch"]');
    await still(p.page);
    await shot('4-fitted');
    await p.press(p.touch ? '[data-hangar-slot="hull"]' : '[data-hangar-slot="hull"]').catch((e) => note(`${label} hull slot: ${e.message.slice(0, 200)}`));
    await still(p.page);
    await shot('5-hull');
    await p.press('[data-hangar-tab="satellites"]');
    await still(p.page);
    await shot('6-satellites');
    await p.press('[data-hangar-close], #hangar-dialog button:has-text("Close")').catch(async () => p.page.keyboard.press('Escape'));
    await wait(4000);
    await shot('7-title-torch');
    note(`${label} errors ${JSON.stringify(p.errors.slice(0, 5))}`);
  } catch (error) {
    note(`${label}: ${error.stack}`);
    await shot('x-failed');
  }
  await p.page?.goto('about:blank').catch(() => undefined);
  crew.push([label, p, shot]);
}
for (const [label, p, shot] of crew) {
  try {
    await p.page.bringToFront();
    await p.title();
    await p.join();
    await p.waitForArrival(40000);
    await wait(1500);
    await shot('8-play');
  } catch (error) { note(`${label} join: ${error.stack}`); await shot('x-join'); }
}
for (const [label, p, shot] of crew) {
  try {
    await p.page.bringToFront();
    if (p.touch) await p.press('#hangar-chip'); else await p.page.keyboard.press('h');
    await p.page.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout: 150000 });
    await still(p.page);
    await shot('9-flight-hangar');
    await p.press('[data-hangar-slot="engine"]');
    await still(p.page);
    await shot('10-flight-engine');
    await p.press('[data-hangar-tab="cargo"]');
    await still(p.page);
    await shot('11-flight-cargo');
    note(`${label} end errors ${JSON.stringify(p.errors.slice(0, 6))}`);
  } catch (error) { note(`${label} flight: ${error.stack}`); await shot('x-flight'); }
}
for (const b of browsers) await b.close();
