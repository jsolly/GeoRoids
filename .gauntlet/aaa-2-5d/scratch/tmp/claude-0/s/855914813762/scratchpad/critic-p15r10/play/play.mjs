import { mkdirSync, writeFileSync } from 'node:fs';
import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
const profile = process.argv[2];
const out = `out-${profile}`;
mkdirSync(out, { recursive: true });
const phone = profile === 'phone';
const s = new Session({ baseUrl: 'http://127.0.0.1:4490/', observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: out, sound: true, lightCrew: true });
const notes = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let p;
const t0 = Date.now();
const shot = async (n) => { const a = Date.now() - t0; await p.page.screenshot({ path: `${out}/${n}.jpg`, type: 'jpeg', quality: 88 }).catch((e) => console.log(n, e.message)); console.log(n, a, Date.now() - t0); };
const tryDo = async (n, f) => { try { await f(); } catch (e) { console.log('FAILED', n, e.message.split('\n')[0]); } };
await s.open();
p = s.observer;
p.page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
await shot('00-title'); await sleep(2500); await shot('01-title-rest');
notes.controls = await p.page.evaluate(() => [...document.querySelectorAll('button,a,input,[role]')].filter((e) => e.getBoundingClientRect().width).map((e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return [e.tagName, e.id, e.getAttribute('role'), (e.getAttribute('aria-label') || e.innerText || e.placeholder || '').slice(0, 60), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), c.fontSize].join('|'); }));
notes.scroll = await p.page.evaluate(() => [document.documentElement.scrollHeight, innerHeight, document.documentElement.scrollWidth, innerWidth]);
// keyboard focus order
await tryDo('tab', async () => { notes.focus = []; for (let i = 0; i < 12; i++) { await p.page.keyboard.press('Tab'); notes.focus.push(await p.page.evaluate(() => document.activeElement?.id || document.activeElement?.innerText?.slice(0, 30))); if (i === 3) await shot('02-focus'); } });
await tryDo('hauler', async () => { await p.selectShip('hauler'); for (let i = 0; i < 6; i++) { await shot(`03-hauler-swap-${i}`); await sleep(60); } await sleep(2500); await shot('04-hauler-rest'); });
await tryDo('scout', async () => { await p.selectShip('scout'); for (let i = 0; i < 4; i++) { await shot(`05-scout-swap-${i}`); } await sleep(1500); });
// quick double swap
await tryDo('mash', async () => { for (const k of ['hauler', 'scout', 'hauler', 'scout', 'hauler']) await p.selectShip(k); await sleep(200); await shot('06-mash'); await sleep(1500); await shot('06-mash-settled'); });
await tryDo('drag', async () => {
  const v = p.page.viewportSize(); const y = phone ? 430 : 520; const x = phone ? 120 : 850;
  if (phone) { const c = await p.context.newCDPSession(p.page); await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); for (let i = 1; i <= 15; i++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + i * 12, y }] }); if (i % 5 === 0) await shot(`07-drag-${i}`); } await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
  else { await p.page.mouse.move(x, y); await p.page.mouse.down(); for (let i = 1; i <= 30; i++) { await p.page.mouse.move(x + i * 14, y); if (i % 6 === 0) await shot(`07-drag-${i}`); } await p.page.mouse.up(); }
  await sleep(800); await shot('08-drag-after'); await sleep(3500); await shot('08-drag-return'); });
await tryDo('settings', async () => { if (phone) { await p.press('#open-settings'); await sleep(400); await shot('09-settings-open'); }
  for (const id of ['#preference-sound', '#preference-music', '#preference-motion']) { const n = await p.page.locator(id).count(); console.log(id, n); }
  notes.switches = await p.page.evaluate(() => [...document.querySelectorAll('[role=switch],[id^=preference]')].map((e) => [e.id, e.getAttribute('aria-checked'), e.innerText]));
  await p.press('#preference-music'); await sleep(200); await shot('10-music-off'); await p.press('#preference-music');
  const m = await p.page.evaluate(() => [...document.querySelectorAll('[id^=preference]')].map((e) => e.id).find((i) => /motion|juice|effect|reduce|shake/.test(i)));
  if (m) { await p.press('#' + m); await sleep(500); await shot('11-motion-off'); await sleep(600); await shot('11-motion-off-b'); await p.press('#' + m); }
  if (phone) { await sleep(200); await p.press('#open-settings'); await sleep(400); await shot('12-settings-closed'); } });
await tryDo('invite', async () => { await p.page.getByText(/copy invite link/i).first().click({ timeout: 3000 }); await sleep(250); await shot('13-invite'); });
await tryDo('hangar', async () => { const b = p.page.getByRole('button', { name: /hangar/i }).first(); await b.click({ timeout: 4000 }); for (let i = 0; i < 4; i++) { await shot(`14-hangar-${i}`); await sleep(150); } await sleep(1500); await shot('15-hangar'); await p.page.keyboard.press('Escape'); await sleep(1200); await shot('16-back'); });
await tryDo('namefocus', async () => { await p.page.locator('#playerNameInput').fill('Vega'); await shot('17-name'); });
await tryDo('hover', async () => { if (!phone) { await p.page.locator('#start-game').hover(); await sleep(250); await shot('18-hover-enter'); } });
await p.selectShip('scout'); await sleep(1500); await shot('19-ready');
for (const w of s.wingmen) { await w.join({ sound: false, music: false }); await w.skipFlyIn(); }
s.wingmenJoined = true;
notes.launchAt = Date.now() - t0;
await p.page.evaluate(() => { window.__log = []; const st = performance.now(); let last = ''; const f = () => { const on = (q) => { const e = document.querySelector(q); return e && getComputedStyle(e).visibility !== 'hidden' && e.getClientRects().length ? 1 : 0; }; const k = JSON.stringify([on('#start-game'), on('#title-stage'), on('#gameCanvas'), on('#spawn-fly-in'), window.gameController?.localPlayer ? 1 : 0]); if (k !== last) { window.__log.push([Math.round(performance.now() - st), k]); last = k; } requestAnimationFrame(f); }; f(); });
await p.press('#start-game');
for (let i = 0; i < 26; i++) { await shot(`20-launch-${String(i).padStart(2, '0')}`); await sleep(40); }
await tryDo('arrival', async () => { await p.waitForArrival(); await shot('21-arrived'); await sleep(1500); await shot('22-play'); await s.waitForCrew(); await sleep(1500); await shot('23-play'); });
notes.launchLog = await p.page.evaluate(() => window.__log);
notes.state = await p.state(300).then((x) => ({ players: x.players.length, ship: x.ship }));
await tryDo('steer', async () => { const st = await p.state(0); await p.steerToward(st, { x: st.ship.x + 400, y: st.ship.y - 300 }); await sleep(900); await shot('24-steer'); await p.releaseSteer(); });
// reload: returning pilot, then skip the launch at once
await tryDo('return', async () => { await p.page.reload(); await p.page.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await shot('25-return'); await sleep(1500); await shot('25-return-b'); const a = Date.now(); await p.press('#start-game'); await sleep(250); await p.page.keyboard.press('Space'); await p.waitForArrival(); notes.skipMs = Date.now() - a; await shot('26-skipped'); });
writeFileSync(`${out}/notes.json`, JSON.stringify(notes, null, 1));
// reduced motion
await tryDo('reduced', async () => { const c = await s.browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }), reducedMotion: 'reduce' }); const q = await c.newPage(); await q.goto('http://127.0.0.1:4490/'); await q.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await sleep(1500); await q.screenshot({ path: `${out}/30-reduced.jpg`, type: 'jpeg' }); if (phone) await q.locator('#start-game').tap(); else await q.locator('#start-game').click(); for (let i = 0; i < 12; i++) { await q.screenshot({ path: `${out}/31-reduced-launch-${String(i).padStart(2, '0')}.jpg`, type: 'jpeg', quality: 80 }); await sleep(60); } await c.close(); });
if (phone) await tryDo('sizes', async () => { for (const [w, h] of [[360, 640], [844, 390], [768, 1024]]) { const c = await s.browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); const q = await c.newPage(); await q.goto('http://127.0.0.1:4490/'); await q.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await sleep(2000); await q.screenshot({ path: `${out}/40-size-${w}x${h}.jpg`, type: 'jpeg', quality: 88 }); await c.close(); } });
else await tryDo('sizes', async () => { for (const [w, h] of [[1280, 640], [1920, 1080], [2560, 1080]]) { const c = await s.browser.newContext({ viewport: { width: w, height: h } }); const q = await c.newPage(); await q.goto('http://127.0.0.1:4490/'); await q.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await sleep(2000); await q.screenshot({ path: `${out}/40-size-${w}x${h}.jpg`, type: 'jpeg', quality: 88 }); await c.close(); } });
await s.browser.close();
