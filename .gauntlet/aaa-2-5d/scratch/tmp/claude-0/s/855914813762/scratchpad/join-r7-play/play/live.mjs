// Three pilots on three kinds of screen: free play, then the hangar in flight, a swap, and out again.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { useStack } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const port = 4470;
const query = process.argv[2] ?? '';
const out = new URL(`./live${query ? '-canvas' : ''}/`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await useStack(port);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const notes = [];
const note = (t) => { notes.push(t); console.log(t); writeFileSync(`${out}notes.txt`, notes.join('\n')); };
const browsers = [];
const crew = [];
const step = async (label, what, work) => { try { return await work(); } catch (e) { note(`${label} ${what}: ${e.message.slice(0, 400)}`); return null; } };
for (const [label, name, kit, module] of [['desktop', 'Ada', 'scout', 'engine-torch'], ['phone', 'Bo', 'hauler', 'engine-torch'], ['landscape', 'Cy', 'scout', 'engine-torch']]) {
  const b = await launchBrowser({ headed: process.platform === 'darwin' }); const browser = b.browser ?? b; browsers.push(browser);
  const p = new Pilot({ browser, profile: PROFILES[label], name, kit, baseUrl: `http://127.0.0.1:${port}/${query}`, log: note });
  const shot = async (n) => { await p.page.screenshot({ path: `${out}${label}-${n}.jpg`, type: 'jpeg', quality: 90 }).catch((e) => note(`${label} ${n}: ${e.message}`)); };
  await p.open();
  p.page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || /Scene frame full/u.test(m.text())) note(`${label} CONSOLE ${m.type()}: ${m.text().slice(0, 300)}`); });
  await p.title();
  crew.push({ label, p, shot, module });
}
for (const { label, p, shot } of crew) {
  await step(label, 'join', async () => { await wait(1500); await shot('0-title'); await p.join(); await p.waitForArrival(40000); await wait(500); await shot('1-arrived'); });
}
// Free play: each hunts the nearest rock and shoots it; the crew keeps near the first pilot.
const end = Date.now() + 75000;
await Promise.all(crew.map(async ({ label, p, shot }, i) => {
  let n = 0; let next = Date.now() + 6000 + i * 1500; let shotAt = 0;
  while (Date.now() < end) {
    await step(label, 'fly', async () => {
      const s = await p.state(700); if (!s) return;
      const rock = s.rocks.find((r) => r.distance > 60);
      const lead = s.players.find((q) => q.name === 'Ada' && !q.local);
      const far = lead && Math.hypot(lead.x - s.ship.x, lead.y - s.ship.y) > 420;
      const goal = far ? lead : rock ?? { x: s.ship.x + 300 * Math.cos(Date.now() / 4000), y: s.ship.y + 300 * Math.sin(Date.now() / 4000) };
      const close = rock && !far && rock.distance < rock.r + 190;
      await p.brake(Boolean(close));
      await p.steerToward(s, goal);
      if (close && Date.now() - shotAt > 350) { shotAt = Date.now(); await p.fire(s, rock); }
    });
    if (Date.now() > next) { next += 9000; await shot(`2-play-${++n}`); }
    await wait(80);
  }
  await p.liftAllFingers?.();
}));
for (const { label, p, shot, module } of crew) {
  await p.page.bringToFront();
  await step(label, 'hangar', async () => {
    if (p.touch) { await p.press('#hangar-chip'); } else { await p.page.keyboard.press('h'); }
    await p.page.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout: 60000 });
    await wait(3500); await shot('3-hangar');
    await p.press('[data-hangar-slot="engine"]'); await wait(3000); await shot('4-engine');
    await p.press(`[data-hangar-module="${module}"]`); await wait(4000); await shot('5-swapped');
  });
  await step(label, 'leave', async () => {
    await p.page.keyboard.press('Escape'); await wait(400); await shot('6-leaving');
    if (await p.page.locator('[data-hangar]').isVisible().catch(() => false)) { note(`${label}: Escape left the hangar open`); await p.page.locator('[data-hangar] [aria-label*="lose"], [data-hangar-action="close"]').first().click({ timeout: 4000 }); }
    await wait(1500); await shot('7-out');
    const s = await p.state(700); await p.brake(false); await p.steerToward(s, { x: s.ship.x + 300, y: s.ship.y - 200 }); await wait(2500); await shot('8-flying');
    const t = await p.state(0); note(`${label}: moved ${Math.round(Math.hypot(t.ship.x - s.ship.x, t.ship.y - s.ship.y))} after leaving; running ${t.running}`);
  });
  note(`${label} errors ${JSON.stringify(p.errors)}`);
}
for (const b of browsers) await b.close();
