import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES, openPage } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
const URL = 'http://127.0.0.1:4490/';
const which = process.argv[2];
const out = `out-${which}`;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const notes = [];
const say = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); console.log(s); notes.push(s); };
const { browser } = await launchBrowser({});
const touch = which !== 'desktop';
const profile = PROFILES[which];
const t0 = {};
const shot = async (page, n) => { try { await page.screenshot({ path: `${out}/${n}.jpg`, type: 'jpeg', quality: 88 }); } catch (e) { say('shot fail', n, e.message.slice(0, 120)); } };
const attempt = async (label, f) => { try { await f(); } catch (e) { say('FAIL', label, e.message.slice(0, 300)); } };
const controls = (page) => page.evaluate(() => [...document.querySelectorAll('button,input,a,[role=switch],[role=radio],[role=checkbox]')].filter((e) => e.checkVisibility()).map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.tagName, (e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').slice(0, 40), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), getComputedStyle(e).fontSize, e.getAttribute('aria-checked') ?? e.checked ?? null]; }));

// 1. load timeline on a cold context
const obs = new Pilot({ browser, profile, name: 'Vega', kit: 'hauler', baseUrl: URL, videoDir: null });
await obs.open();
const page = obs.page;
const start = Date.now();
page.goto(URL, { waitUntil: 'commit' }).catch(() => {});
for (const at of [250, 600, 1200, 2000, 3200, 5000]) { const w = at - (Date.now() - start); if (w > 0) await sleep(w); await shot(page, `00-load-${String(at).padStart(4, '0')}`); say('load', at, 'done at', Date.now() - start); }
await page.locator('#start-game:not([disabled])').waitFor({ timeout: 90000 });
say('enter enabled by', Date.now() - start);
await shot(page, '01-title');
say('controls', await controls(page));
say('scroll', await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth, document.documentElement.scrollHeight, innerHeight, document.activeElement?.id]));
const tap = async (sel) => { const l = page.locator(sel).first(); await (touch ? l.tap() : l.click()); };

// 2. pick ships
await attempt('hauler', async () => { await tap('#ship-hauler'); for (let i = 0; i < 6; i++) { await shot(page, `02-hauler-${i}`); await sleep(120); } await sleep(1200); await shot(page, '02-hauler-rest'); });
await attempt('scout', async () => { await tap('#ship-scout'); for (let i = 0; i < 6; i++) { await shot(page, `03-scout-${i}`); await sleep(120); } await sleep(1200); await shot(page, '03-scout-rest'); });
await attempt('spam', async () => { for (let i = 0; i < 6; i++) { await tap(i % 2 ? '#ship-scout' : '#ship-hauler'); await sleep(90); } await shot(page, '04-spam'); await sleep(1800); await shot(page, '04-spam-rest'); });
// 3. drag to turn
await attempt('drag', async () => {
  const vp = page.viewportSize(); const x = vp.width * (which === 'phone' ? 0.6 : 0.72), y = vp.height * (which === 'phone' ? 0.4 : 0.6);
  if (touch) { const c = obs.cdp; await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); for (let i = 1; i <= 12; i++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - i * 14, y }] }); await sleep(20); } await shot(page, '05-drag-mid'); await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
  else { await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 12; i++) { await page.mouse.move(x - i * 32, y); await sleep(20); } await shot(page, '05-drag-mid'); await page.mouse.up(); }
  await sleep(300); await shot(page, '05-drag-after300'); await sleep(2500); await shot(page, '05-drag-after2800');
});
// 4. hover & keyboard (desktop)
if (!touch) await attempt('hover', async () => {
  for (const s of ['#ship-hauler', '#start-game', '#preference-sound']) { await page.locator(s).first().hover(); await sleep(350); await shot(page, `06-hover-${s.slice(1)}`); }
  await page.mouse.move(700, 20); await page.evaluate(() => document.activeElement?.blur());
  const order = []; for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.innerText?.slice(0, 20))); if (i < 5) await shot(page, `07-tab-${i}`); }
  say('tab order', order);
});
// 5. settings
await attempt('settings', async () => {
  const drawer = page.locator('#open-settings');
  if (await drawer.isVisible()) { await tap('#open-settings'); await sleep(500); await shot(page, '08-settings-open'); say('drawer', await controls(page)); }
  for (const s of ['#preference-music', '#preference-sound', '#preference-motion']) { const l = page.locator(s); if (await l.count()) { await tap(s); await sleep(250); say(s, await l.first().getAttribute('aria-checked')); } else say('none', s); }
  await shot(page, '08-settings-off');
  await tap('#ship-hauler').catch(() => {}); await sleep(150); await shot(page, '08-motion-off-swap');
  await sleep(700);
  for (const s of ['#preference-music', '#preference-sound', '#preference-motion']) if (await page.locator(s).count() && (await page.locator(s).first().getAttribute('aria-checked')) === 'false') await tap(s);
  if (await drawer.isVisible()) { await page.keyboard.press('Escape'); await sleep(300); await shot(page, '08-settings-escape'); if (await page.locator('#preference-sound').isVisible()) await tap('#open-settings'); }
});
// 6. name and invite
await attempt('name', async () => { await page.locator('#playerNameInput').fill('WWWWWWWWWWWWWWWWWWWWWWWWWWWW'); await sleep(200); say('name len', await page.locator('#playerNameInput').inputValue()); await shot(page, '09-name-long'); await page.locator('#playerNameInput').fill('Vega'); await page.getByText(/copy invite/i).first().click(); await sleep(250); await shot(page, '09-invite'); });
// 7. hangar
await attempt('hangar', async () => { await page.getByText('HANGAR').first().click({ timeout: 4000 }); await sleep(1800); await shot(page, '10-hangar'); await page.keyboard.press('Escape'); await sleep(900); await shot(page, '10-hangar-back'); });

// 8. co-op: two wingmen in, then observer launches
const wings = [];
for (const [n, k] of [['Orion', 'hauler'], ['Lyra', 'scout']]) { const w = new Pilot({ browser, profile: PROFILES.wingman, name: n, kit: k, baseUrl: URL }); await w.open(); await w.title(); await w.join({}); await w.skipFlyIn(); await w.brake(true); wings.push(w); }
await shot(page, '11-title-with-crew-online');
await attempt('launch', async () => {
  await page.evaluate(() => { window.__f = []; const tick = (t) => { window.__f.push(t); requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await page.locator('#ship-hauler').first()[touch ? 'tap' : 'click']();
  await sleep(900);
  const t = Date.now(); await tap('#start-game');
  for (let i = 0; i < 40 && Date.now() - t < 6500; i++) { const at = Date.now() - t; await shot(page, `12-launch-${String(at).padStart(5, '0')}`); await sleep(90); }
  await obs.waitForArrival(); say('arrival by', Date.now() - t); await sleep(500); await shot(page, '13-arrived');
  const s = await obs.state(); say('players', s?.players?.map((p) => [p.name, p.kit]));
  say('frame gaps', await page.evaluate(() => { const f = window.__f; const g = f.slice(1).map((v, i) => v - f[i]).sort((a, b) => a - b); return { n: g.length, med: g[g.length >> 1], p95: g[Math.floor(g.length * .95)], max: g.at(-1) }; }));
  say('sounds', await page.evaluate(() => (window.__harnessAudio?.sounds ?? []).map((s) => [s.file, Math.round(s.epoch) % 1000000, s.loop])));
  await sleep(2500); await shot(page, '14-play');
});
// 9. skip check in a fresh pilot, reduced motion
await attempt('reduced', async () => {
  const ctx = await browser.newContext({ ...profile.context, reducedMotion: 'reduce' }); const p = await ctx.newPage(); await p.goto(URL); await p.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await sleep(600); await p.screenshot({ path: `${out}/15-reduced-title.jpg`, type: 'jpeg' });
  await p.locator('#playerNameInput').fill('Mira'); const t = Date.now(); await p.locator('#start-game').click(); for (let i = 0; i < 8; i++) { await p.screenshot({ path: `${out}/15-reduced-launch-${String(Date.now() - t).padStart(5, '0')}.jpg`, type: 'jpeg' }); await sleep(200); } await ctx.close();
});
if (which === 'desktop') await attempt('small', async () => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 640 } }); const p = await ctx.newPage(); await p.goto(URL); await p.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await sleep(900); await p.screenshot({ path: `${out}/16-1280x640.jpg`, type: 'jpeg' }); await p.setViewportSize({ width: 1920, height: 1080 }); await sleep(900); await p.screenshot({ path: `${out}/16-1920x1080.jpg`, type: 'jpeg' }); await p.setViewportSize({ width: 820, height: 1180 }); await sleep(900); await p.screenshot({ path: `${out}/16-820x1180.jpg`, type: 'jpeg' }); await ctx.close(); });
if (which === 'phone') await attempt('small', async () => { for (const [w, h] of [[360, 640], [844, 390]]) { const ctx = await browser.newContext({ ...profile.context, viewport: { width: w, height: h }, screen: { width: w, height: h } }); const p = await ctx.newPage(); await p.goto(URL); await p.locator('#start-game:not([disabled])').waitFor({ timeout: 60000 }); await sleep(900); await p.screenshot({ path: `${out}/16-${w}x${h}.jpg`, type: 'jpeg' }); await ctx.close(); } });
say('errors', obs.errors.slice(0, 20));
writeFileSync(`${out}/notes.txt`, notes.join('\n'));
await browser.close();
