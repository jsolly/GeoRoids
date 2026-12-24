import { mkdirSync } from 'node:fs';
import { launchBrowser, PROFILES, openPage } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
const URL = 'http://127.0.0.1:4490/';
const out = new globalThis.URL('./shots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { browser } = await launchBrowser();
const errors = [];
const shot = (p, n) => p.screenshot({ path: `${out}${n}.jpg`, type: 'jpeg', quality: 88 }).catch((e) => console.log('shot', n, e.message));
const step = async (n, f) => { try { const r = await f(); if (r !== undefined) console.log(n, JSON.stringify(r)); } catch (e) { console.log('FAIL', n, e.message.slice(0, 300)); } };
const watch = (p, n) => { p.on('pageerror', (e) => console.log(n, 'pageerror', e.message)); p.on('response', (r) => r.status() >= 400 && console.log(n, r.status(), r.url())); };
const measure = (p) => p.evaluate(() => [...document.querySelectorAll('button,a,input,label,h1,h2,p,span')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden'; }).map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, e.id, (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), getComputedStyle(e).fontSize]; }).filter((x) => x[0] !== 'SPAN' || x[2]));
const open = async (profile, n) => { const o = await openPage(browser, profile, { videoDir: profile.video ? out + n : undefined }); watch(o.page, n); return o; };

// two wingmen in the world first
const wings = [];
for (const [i, name] of ['Orion', 'Lyra'].entries()) {
  const w = new Pilot({ browser, profile: PROFILES.wingman, name, kit: i ? 'scout' : 'hauler', baseUrl: URL });
  await step(`wing ${name}`, async () => { await w.open(); await w.title(); await w.join({ sound: false, music: false }); wings.push(w); });
}

async function run(profile, n, first, touch) {
  const { page, context } = await open(profile, n);
  const act = (sel) => (touch ? page.tap(sel) : page.click(sel));
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'commit' });
  for (const ms of [150, 400, 800, 1400, 2200, 3500]) { await sleep(Math.max(0, t0 + ms - Date.now())); await shot(page, `${n}-load-${ms}`); }
  await page.waitForSelector('#start-game');
  await sleep(2500);
  await step(`${n} layout`, () => measure(page));
  await step(`${n} scroll`, () => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight })));
  await shot(page, `${n}-rest`);
  if (!touch) { await step('hover', async () => { await page.hover('#start-game'); await sleep(300); await shot(page, `${n}-hover-enter`); await page.hover('#ship-hauler'); await sleep(300); await shot(page, `${n}-hover-hauler`); }); }
  await step('pick hauler', async () => { await act('#ship-hauler'); for (const k of [0, 1, 2, 3, 4, 5]) { await shot(page, `${n}-swap-${k}`); await sleep(120); } await sleep(1500); await shot(page, `${n}-hauler`); });
  await step('drag', async () => { const s = page.viewportSize(); const y = touch ? s.height * 0.4 : s.height * 0.62; const x = touch ? s.width * 0.5 : s.width * 0.72;
    if (touch) { const c = await context.newCDPSession(page); await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); for (let i = 1; i <= 12; i++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - i * 12, y }] }); await sleep(20); } await shot(page, `${n}-drag-mid`); await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    else { await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 15; i++) { await page.mouse.move(x - i * 25, y - i * 4); await sleep(20); } await shot(page, `${n}-drag-mid`); await page.mouse.up(); }
    await sleep(1200); await shot(page, `${n}-drag-after`); });
  await step('back to scout', async () => { await act('#ship-scout'); await sleep(1800); await shot(page, `${n}-scout`); });
  await step('settings', async () => { if (touch) { const b = page.locator('button').filter({ has: page.locator('svg') }).first(); const lab = await page.evaluate(() => [...document.querySelectorAll('button,summary')].map((e) => [e.id, e.getAttribute('aria-label'), e.textContent.trim().slice(0, 30)])); console.log(n, 'buttons', JSON.stringify(lab)); const r = await page.evaluate(() => { const all = [...document.querySelectorAll('button,summary')]; const e = all.find((b) => /setting|preference|option/i.test((b.getAttribute('aria-label') || '') + b.id + b.textContent)); if (!e) return null; const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }); if (r) await page.touchscreen.tap(r[0], r[1]); else await b.tap(); await sleep(700); await shot(page, `${n}-settings-open`); }
    for (const id of ['music', 'sound', 'motion']) { const s = `#preference-${id}`; if (await page.locator(s).count()) { await page.locator(s).click({ force: true, timeout: 4000 }).catch((e) => console.log('toggle', id, e.message.slice(0, 150))); await sleep(400); await shot(page, `${n}-toggle-${id}`); } else console.log('no', s); }
    await sleep(800); await shot(page, `${n}-all-off`);
    for (const id of ['music', 'sound', 'motion']) { const s = `#preference-${id}`; if (await page.locator(s).count()) await page.locator(s).click({ force: true, timeout: 4000 }).catch(() => 0); }
    if (touch) { await page.keyboard.press('Escape'); await sleep(500); await shot(page, `${n}-settings-closed`); } });
  await step('invite', async () => { const b = page.getByText('Copy invite link').first(); await (touch ? b.tap({ timeout: 4000 }) : b.click({ timeout: 4000 })); await sleep(300); await shot(page, `${n}-invite`); });
  if (!touch) await step('keyboard', async () => { const seq = []; await page.evaluate(() => document.activeElement?.blur()); for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); seq.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.textContent?.trim().slice(0, 25))); if (i === 2) await shot(page, `${n}-focus`); } return seq; });
  await step('name', async () => { await page.fill('#playerNameInput', 'Vega'); await sleep(200); await shot(page, `${n}-name`); });
  await step(`pick ${first}`, async () => { await act(`#ship-${first}`); await sleep(1500); });
  await step('enter', async () => { const t = Date.now(); await act('#start-game'); for (let i = 0; i < 30; i++) { await shot(page, `${n}-fly-${String(Date.now() - t).padStart(5, '0')}`); await sleep(120); } await sleep(2000); await shot(page, `${n}-play`); });
  await step('steer', async () => { const s = page.viewportSize(); if (touch) { await page.touchscreen.tap(s.width / 2, s.height * 0.7); } else { await page.keyboard.down('ArrowLeft'); await sleep(500); await page.keyboard.up('ArrowLeft'); await page.keyboard.press('Space'); } await sleep(700); await shot(page, `${n}-steer`); });
  await step('players', () => page.evaluate(() => document.body.innerText.slice(0, 500)));
  await step('cues', () => page.evaluate(() => (window.__harnessCues?.cues ?? []).map((c) => [Math.round(c.performanceNow ?? 0), c.sound])));
  await context.close();
}
await run(PROFILES.desktop, 'desk', 'hauler', false);
await run(PROFILES.phone, 'phone', 'scout', true);
// still layouts at other sizes, and reduced motion
for (const [n, ctx, red] of [['small', { viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }], ['landscape', PROFILES.landscape.context], ['laptop', { viewport: { width: 1280, height: 640 } }], ['ultra', { viewport: { width: 2560, height: 1080 } }], ['tablet', { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ['reduced', { viewport: { width: 1440, height: 900 } }, true]]) {
  await step(n, async () => { const c = await browser.newContext({ colorScheme: 'dark', reducedMotion: red ? 'reduce' : 'no-preference', ...ctx }); const p = await c.newPage(); watch(p, n); await p.goto(URL); await p.waitForSelector('#start-game'); await sleep(4000); await shot(p, `${n}-rest`); await sleep(2000); if (red) { await shot(p, `${n}-rest2`); await p.click('#start-game'); for (let i = 0; i < 14; i++) { await shot(p, `${n}-fly-${String(i).padStart(2, '0')}`); await sleep(150); } }
    const r = await p.evaluate(() => { const q = document.querySelector('#start-game')?.getBoundingClientRect(); return { enter: q && [q.x, q.y, q.width, q.height], w: innerWidth, h: innerHeight, sh: document.documentElement.scrollHeight }; }); await c.close(); return r; });
}
await browser.close();
console.log('done');
