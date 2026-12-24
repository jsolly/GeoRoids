import { mkdirSync, writeFileSync } from 'node:fs';
import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
const kind = process.argv[2];
const BASE = 'http://127.0.0.1:4490/';
const out = new URL(`./out-${kind}/`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const notes = [];
const note = (k, v) => { notes.push([k, v]); console.log(k, JSON.stringify(v)); };
const shot = async (page, name) => { try { await page.screenshot({ path: `${out}${name}.jpg`, type: 'jpeg', quality: 88, scale: 'css', timeout: 15000 }); } catch (e) { note('shot-failed ' + name, e.message.slice(0, 100)); } };
const s = new Session({ baseUrl: BASE, observerProfile: kind, observerKit: 'scout', pilots: 3, outDir: out, sound: true });
await s.open();
const o = s.observer; const p = o.page;
const attempt = async (name, fn) => { try { await fn(); } catch (e) { note('FAILED ' + name, e.message.slice(0, 200)); } };
await sleep(1500); await shot(p, '01-title');
note('layout', await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight,
  controls: [...document.querySelectorAll('button,a,input,label,[role=radio],[role=switch]')].map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }).filter((r) => r[3] > 0) })));
await attempt('hauler', async () => { const t = Date.now(); await o.selectShip('hauler'); for (let i = 0; i < 8; i++) { await shot(p, `02-hauler-${i}`); note('hauler frame', Date.now() - t); await sleep(60); } });
await sleep(1200); await shot(p, '03-hauler-rest');
await attempt('scout', async () => { await o.selectShip('scout'); await sleep(250); await shot(p, '04-scout-a'); await sleep(1500); await shot(p, '05-scout-rest'); });
await attempt('drag', async () => {
  const vw = p.viewportSize().width, vh = p.viewportSize().height;
  const y = kind === 'phone' ? 330 : vh * 0.62; const x = kind === 'phone' ? 200 : vw * 0.68;
  if (kind === 'phone') {
    await o.touchDown('d', { x, y }); for (let i = 1; i <= 12; i++) { await o.touchMove('d', { x: x + i * 12, y }); await sleep(20); }
    await shot(p, '06-drag'); await o.touchUp('d');
  } else { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 260, y, { steps: 15 }); await shot(p, '06-drag'); await p.mouse.up(); }
  await sleep(300); await shot(p, '07-drag-release'); await sleep(3000); await shot(p, '08-drag-settled');
});
await attempt('settings', async () => {
  if (kind === 'phone') { await p.locator('#open-settings').tap(); await sleep(500); await shot(p, '09-settings'); }
  for (const id of ['#preference-sound', '#preference-music', '#preference-motion']) {
    const l = p.locator(id); note(id, (await l.count()) ? await l.getAttribute('aria-checked') : 'missing');
  }
  const sw = p.locator('[role=switch]'); const n = await sw.count(); note('switches', n);
  for (let i = 0; i < n; i++) { if (await sw.nth(i).isVisible()) { await (kind === 'phone' ? sw.nth(i).tap() : sw.nth(i).click()); await sleep(200); } }
  await sleep(400); await shot(p, '10-settings-off');
  for (let i = 0; i < n; i++) { if (await sw.nth(i).isVisible()) { await (kind === 'phone' ? sw.nth(i).tap() : sw.nth(i).click()); await sleep(200); } }
  await shot(p, '11-settings-on');
  if (kind === 'phone') { await p.locator('#open-settings').tap(); await sleep(400); await shot(p, '12-settings-closed'); }
});
if (kind !== 'phone') {
  await attempt('hover', async () => { await p.locator('#start-game').hover(); await sleep(400); await shot(p, '13-hover-enter'); await p.getByText('HAULER', { exact: true }).first().hover(); await sleep(400); await shot(p, '14-hover-hauler'); });
  await attempt('focus', async () => { await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await sleep(300); await shot(p, '15-focus'); note('focused', await p.evaluate(() => document.activeElement?.id)); });
}
await attempt('invite', async () => { const b = p.getByText('Copy invite link'); await (kind === 'phone' ? b.tap() : b.click()); await sleep(500); await shot(p, '16-invite'); });
// launch, with the crew already flying
await sleep(500);
for (const w of s.wingmen) { await w.join({ sound: false, music: false }); await w.skipFlyIn(); }
s.wingmenJoined = true;
await p.locator('#playerNameInput').fill('Vega');
const t0 = Date.now();
s.mark?.('enter');
await o.press('#start-game');
for (let i = 0; i < 14; i++) { await shot(p, `20-launch-${String(i).padStart(2, '0')}`); note('launch frame', [i, Date.now() - t0]); await sleep(120); }
await o.waitForArrival(); note('arrived', Date.now() - t0);
await shot(p, '30-arrived'); await sleep(2500); await shot(p, '31-play');
const states = await Promise.all([o, ...s.wingmen].map((q) => q.state(900)));
note('crew', states.map((x) => x && ({ n: x.players?.length, ship: x.ship, players: x.players?.map((q) => [q.name, Math.round(q.x), Math.round(q.y)]) })));
note('errors', o.errors.slice(0, 10));
const audio = await p.evaluate(async () => { const r = await window.__harnessAudio.stop(); return { a: r.results.map((x) => x.base64), cues: window.__harnessCues.cues }; });
audio.a.forEach((b, i) => writeFileSync(`${out}audio-${i}.webm`, Buffer.from(b, 'base64')));
writeFileSync(`${out}cues.json`, JSON.stringify({ t0, cues: audio.cues.map((c) => [c.sound ?? c.kind, Math.round(c.epoch - t0), c.loop]) }));
// other shapes and reduced motion
for (const [name, w, h] of (kind === 'phone' ? [['small', 375, 667], ['tiny', 360, 640], ['land', 844, 390], ['tall', 430, 932]] : [['fhd', 1920, 1080], ['laptop', 1280, 720], ['ultra', 2560, 1080], ['tablet', 1024, 768]])) {
  await attempt(name, async () => { const c = await s.browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: kind === 'phone' ? 2 : 1, isMobile: kind === 'phone', hasTouch: kind === 'phone' }); const q = await c.newPage(); await q.goto(BASE); await q.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await sleep(2500); await shot(q, `40-${name}`); await c.close(); });
}
await attempt('reduced', async () => { const c = await s.browser.newContext({ ...(kind === 'phone' ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }), reducedMotion: 'reduce' }); const q = await c.newPage(); await q.goto(BASE); await q.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await sleep(1500); await shot(q, '50-reduced-a'); await sleep(1500); await shot(q, '50-reduced-b'); const t = Date.now(); await q.locator('#start-game').click(); for (let i = 0; i < 8; i++) { await shot(q, `51-reduced-launch-${i}`); note('rl', Date.now() - t); await sleep(200); } await c.close(); });
writeFileSync(`${out}notes.json`, JSON.stringify(notes, null, 1));
s.stopWingmen = true;
await Promise.all([o, ...s.wingmen].map((q) => q.context.close().catch(() => {})));
await s.browser.close();
process.exit(0);
