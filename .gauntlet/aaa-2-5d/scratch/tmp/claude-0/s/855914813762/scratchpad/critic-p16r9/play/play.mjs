import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { muxClip } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/media.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
const profile = process.argv[2];
const out = new URL(`./out-${profile}/`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const say = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); lines.push(s); console.log(s); writeFileSync(`${out}log.txt`, lines.join('\n')); };
const s = new Session({ baseUrl: 'http://127.0.0.1:4500/', observerProfile: profile, observerKit: 'scout', pilots: 3, wingmanKits: ['scout', 'hauler'], outDir: out, sound: true, lightCrew: true });
await s.open();
const o = s.observer; const p = o.page;
const shot = async (n) => { for (let k = 0; k < 2; k++) { try { const t0 = Date.now(); await p.screenshot({ path: `${out}${n}.jpg`, type: 'jpeg', quality: 92, animations: 'allow', caret: 'hide', timeout: 20000 }); say('shot', n, Date.now() - t0); return; } catch (e) { say('shot failed', n); } } };
const step = async (n, f) => { try { await f(); } catch (e) { say('FAILED', n, String(e).slice(0, 400)); await shot(`fail-${n}`).catch(() => {}); } };
const attrs = () => p.locator('[data-hangar]').evaluate((e) => ({ ...e.dataset }));
const box = await p.viewportSize();
await shot('00-title');
s.mark('clip-start');
await o.press('#open-hangar'); await sleep(300); await shot('01-open-300ms'); await sleep(2000); await shot('02-hero');
const st = await p.locator('.hangar-stage').boundingBox(); say('stage', st);
const cx = profile === 'phone' ? st.x + st.width / 2 : st.x + st.width * 0.6; const cy = st.y + st.height * (profile === 'phone' ? 0.8 : 0.7);
const drag = async (dx, dy) => {
  if (o.touch) { await o.touchDown('d', { x: cx, y: cy }); for (let i = 1; i <= 12; i++) { await o.touchMove('d', { x: cx + dx * i / 12, y: cy + dy * i / 12 }); await sleep(20); } await o.touchUp('d'); }
  else { await p.mouse.move(cx, cy); await p.mouse.down(); for (let i = 1; i <= 12; i++) { await p.mouse.move(cx + dx * i / 12, cy + dy * i / 12); await sleep(20); } await p.mouse.up(); }
};
const w = profile === 'phone' ? 160 : 400;
await step('turn', async () => {
  await drag(w, 0); await sleep(80); await shot('03-turn-a'); await sleep(900); await shot('03-turn-b');
  await drag(w, 0); await sleep(900); await shot('04-turn-2');
  await drag(0, 120); await sleep(700); await shot('05-tilt-down'); await drag(0, -260); await sleep(700); await shot('06-tilt-up');
  await sleep(4000); await shot('07-idle-after');
});
await step('explode', async () => {
  await o.press('[data-hangar-action="explode"]'); await sleep(1500); await shot('10-exploded'); say(await attrs());
  await drag(w, 0); await sleep(900); await shot('11-exploded-turned');
});
const slots = await p.locator('[data-hangar-slot]').evaluateAll((e) => e.map((x) => x.dataset.hangarSlot)); say('slots', slots);
for (const slot of slots) await step(`slot-${slot}`, async () => {
  await o.press(`[data-hangar-slot="${slot}"]`); await sleep(1500);
  const cards = await p.locator('[data-hangar-card]').evaluateAll((e) => e.map((x) => x.dataset.hangarCard)); say(slot, cards);
  await shot(`20-${slot}-0`);
  for (const [i, c] of cards.entries()) { if (i) { await o.press(`[data-hangar-card="${c}"]`); await sleep(900); await shot(`20-${slot}-${i}`); } }
  const pick = { engine: 'torch', laser: 'lance' }[slot];
  const target = cards.find((c) => pick && c.includes(pick)) ?? cards[1];
  await o.press(`[data-hangar-module="${target}"]`);
  await sleep(250); await shot(`21-${slot}-fit-250`); await sleep(900); await shot(`21-${slot}-fit-done`); say(await attrs());
});
await step('fast', async () => { // hurry through swaps
  await o.press('[data-hangar-slot="engine"]'); await sleep(200);
  await o.press('[data-hangar-module="engine-vane"]'); await sleep(120); await o.press('[data-hangar-module="engine-torch"]'); await sleep(1200); await shot('25-fast-swap');
});
await step('seat', async () => { await o.press('[data-hangar-action="assemble"]'); for (const t of [200, 200, 200, 300, 1500, 2000]) { await sleep(t); await shot(`30-seat-${t}-${lines.length}`); } });
await step('hauler', async () => {
  await p.getByText('Hauler', { exact: false }).locator('visible=true').first().click({ timeout: 4000 }).catch(async () => { await p.locator('[data-hangar] button', { hasText: /hauler/i }).first().click(); });
  await sleep(2500); await shot('40-hauler');
  await o.press('[data-hangar-action="explode"]'); await sleep(1500); await shot('41-hauler-exploded');
  const hs = await p.locator('[data-hangar-slot]').evaluateAll((e) => e.map((x) => x.dataset.hangarSlot)); say('hauler slots', hs);
  for (const slot of hs) { await o.press(`[data-hangar-slot="${slot}"]`); await sleep(1400); await shot(`42-hauler-${slot}`); }
  await o.press('[data-hangar-action="assemble"]'); await sleep(1800); await shot('43-hauler-seated');
  await p.locator('[data-hangar] button', { hasText: /^\s*scout/i }).first().click(); await sleep(1500);
});
for (const tab of ['equipment', 'satellites', 'cargo']) await step(tab, async () => {
  await o.press(`[data-hangar-tab="${tab}"]`); await sleep(1400); await shot(`50-${tab}`);
  const n = await p.locator('[data-hangar-item]').count();
  for (let i = 0; i < Math.min(n, 6); i++) { await p.locator('[data-hangar-item]').nth(i).click(); await sleep(900); await shot(`51-${tab}-${i}`); }
});
await step('close', async () => {
  await o.press('[data-hangar-tab="ship"]'); await sleep(900); await shot('60-ship-final'); say(await attrs());
  const b = p.locator('[data-hangar] button', { hasText: /close/i }).first(); await b.click(); await sleep(1200); await shot('61-title-after');
});
s.mark('clip-hangar-end');
await step('join', async () => {
  await s.joinAll({ startWingmen: false }); await shot('70-joined');
  say('text', (await p.locator('body').innerText()).slice(0, 900));
  say('buttons', await p.locator('button:visible').evaluateAll((e) => e.map((x) => `${x.id}|${x.getAttribute('aria-label') ?? x.innerText}`)));
});
const probe = (pg) => pg.evaluate(() => {
  const g = window.gameController; window.__p = { v: [], a: [], bolts: 0 }; const seen = new WeakSet();
  const f = () => { const h = g.getCurrPlayer()?.ship; if (h) { window.__p.v.push([Math.round(performance.now()), +Math.hypot(h.velocity.x, h.velocity.y).toFixed(3)]); window.__p.a.push([Math.round(performance.now()), +h.angle.toFixed(3)]); for (const l of h.lasers ?? []) if (!seen.has(l)) { seen.add(l); window.__p.bolts++; } } requestAnimationFrame(f); }; f();
});
const read = (pg) => pg.evaluate(() => { const q = window.__p; const r = { v: q.v, a: q.a, bolts: q.bolts }; q.v = []; q.a = []; q.bolts = 0; return r; });
await step('fly', async () => {
  const crew = [o, ...s.wingmen];
  for (const c of crew) { await probe(c.page); await c.brake(true); }
  await sleep(2500);
  const base = await o.state();
  for (let r = 0; r < 3; r++) {
    for (const c of crew) { await c.brake(true); } await sleep(2200);
    for (const c of crew) await read(c.page);
    // one bearing at a time: brake off, hold it 3.5 s, then flip
    const dir = [[1, 0.3], [-1, 0.6], [0.2, -1]][r];
    for (const c of crew) { const z = await c.state(); await c.steerToward(z, { x: z.ship.x + dir[0] * 400, y: z.ship.y + dir[1] * 400 }); }
    for (const c of crew) await c.brake(false);
    await sleep(3500); if (r === 0) await shot('71-fly');
    for (const c of crew) {
      const d = (await read(c.page)).v; const max = Math.max(...d.map((x) => x[1]));
      const t0 = d.find((x) => x[1] > max * 0.05)?.[0]; const t9 = d.find((x) => x[1] >= max * 0.9)?.[0];
      say('run', r, c.name, c.kit, 'max', max, 'to90ms', t9 - t0, 'frames', d.length);
    }
  }
  for (const c of crew) { // turn, then shots
    const z = await c.state(); await c.brake(true);
    const h = { x: z.ship.x - Math.cos(z.ship.angle) * 400, y: z.ship.y + Math.sin(z.ship.angle) * 400 };
    await read(c.page); await c.steerToward(z, h); await sleep(1200);
    const a = (await read(c.page)).a; let best = 0; for (let i = 4; i < a.length; i++) { const d = a[i][1] - a[i - 4][1]; const u = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) / (a[i][0] - a[i - 4][0]) * 1000 * 57.3; if (u > best) best = u; }
    say('turn', c.name, 'peak deg/s', Math.round(best));
    await read(c.page); const end = Date.now() + 5000; while (Date.now() < end) { await c.fire(await c.state(0)); await sleep(20); }
    say('bolts in 5s', c.name, (await read(c.page)).bolts);
    if (c === o) await shot('72-firing');
  }
});
await step('mine', async () => {
  await o.brake(false);
  for (let i = 0; i < 40; i++) { const z = await o.state(1500); const k = z.rocks[0]; if (!k) { await sleep(300); continue; } if (k.distance > 260) { await o.steerToward(z, k); } else { await o.brake(true); await o.fire(z, k); } if (i % 13 === 12) { await shot(`73-mine-${i}`); say('rock', k.id, k.health, k.maxHealth, Math.round(k.distance)); } await sleep(220); }
  await shot('74-wing-view');
});
s.mark('clip-end');
const c = await s.close(); say('errors', c.errors);
const at = (n) => s.marks.find((m) => m.name === n).epoch;
try { mkdirSync(`${out}work`, { recursive: true }); muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: at('clip-start') - 200, endEpoch: at('clip-start') + 75000, out: `${out}hangar.mp4`, workDir: `${out}work` });
  muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: at('clip-hangar-end'), endEpoch: at('clip-end'), out: `${out}flight.mp4`, workDir: `${out}work` }); } catch (e) { say('mux', String(e).slice(0, 300)); }
process.exit(0);
