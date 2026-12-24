import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { UI } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/probe.mjs';
const which = process.argv[2] ?? 'desktop';
const baseUrl = 'http://127.0.0.1:4490/';
const out = new URL('./' + which + '/', import.meta.url).pathname;
mkdirSync(out + 'video', { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const say = (...a) => { const s = a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); log.push(s); console.log(s); };
const { browser } = await launchBrowser({});
let page;
const shot = async (n) => { try { await page.screenshot({ path: `${out}${n}.jpg`, type: 'jpeg', quality: 90 }); } catch (e) { say('shot failed', n, e.message.slice(0, 150)); } };
const step = async (n, f) => { const t = Date.now(); try { await f(); say('ok', n, String(Date.now() - t)); } catch (e) { say('FAIL', n, e.message.slice(0, 400)); } };
const controls = () => page.evaluate(() => [...document.querySelectorAll('button,a,input,[role=radio],[role=switch],[role=checkbox]')].filter((e) => e.checkVisibility()).map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), e.getAttribute('aria-checked') ?? '']; }));
try {
  const crew = [];
  for (const [name, kit] of [['Orion', 'hauler'], ['Lyra', 'scout']]) {
    const p = new Pilot({ browser, profile: PROFILES.wingman, name, kit, baseUrl, log: say });
    await p.open(); await p.title(); await p.join({}); await p.skipFlyIn(); await p.brake(true); crew.push(p);
  }
  say('crew in');
  const me = new Pilot({ browser, profile: PROFILES[which], name: 'Vega', kit: 'scout', baseUrl, videoDir: out + 'video', log: say });
  await me.open(); page = me.page;
  const t0 = Date.now();
  await page.goto(baseUrl, { waitUntil: 'commit' });
  for (const [n, at] of [['load-0', 150], ['load-1', 500], ['load-2', 1000], ['load-3', 1800], ['load-4', 3000]]) { await sleep(Math.max(0, at - (Date.now() - t0))); await shot(n); say(n, String(Date.now() - t0)); }
  await page.locator(`${UI.enter}:not([disabled])`).waitFor({ timeout: 90000 });
  say('ready at', String(Date.now() - t0));
  await sleep(1500); await shot('title-rest');
  say('controls', await controls());
  say('scroll', await page.evaluate(() => [innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight]));
  await step('hauler', async () => { await me.selectShip('hauler'); for (let i = 0; i < 5; i++) { await shot('to-hauler-' + i); await sleep(100); } await sleep(1500); await shot('hauler-rest'); });
  await step('drag', async () => {
    const v = page.viewportSize(); const x = which === 'desktop' ? v.width * 0.75 : v.width * 0.55, y = v.height * (which === 'desktop' ? 0.6 : 0.42);
    if (which === 'desktop') { await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 20; i++) { await page.mouse.move(x - i * 18, y); await sleep(16); } await shot('drag-held'); await page.mouse.up(); }
    else { await me.touchDown('d', { x, y }); for (let i = 1; i <= 14; i++) { await me.touchMove('d', { x: x - i * 11, y }); await sleep(20); } await shot('drag-held'); await me.touchUp('d'); }
    await sleep(950); await shot('drag-after'); await sleep(4000); await shot('drag-after-4s');
  });
  await step('settings', async () => {
    if (await page.locator('#open-settings').isVisible()) { await me.press('#open-settings'); await sleep(500); await shot('settings-open'); say('settings controls', await controls()); await me.press('#open-settings'); await sleep(400); }
    await me.setPreference(UI.soundToggle, false); await me.setPreference(UI.musicToggle, false);
    await sleep(300); await shot('sound-music-off'); say('prefs', (await controls()).filter((c) => /pref/.test(c[0])));
    await me.setPreference('#preference-motion', false); await sleep(800); await shot('motion-off-a'); await sleep(1500); await shot('motion-off-b');
    await me.setPreference('#preference-motion', true); await me.setPreference(UI.soundToggle, true); await me.setPreference(UI.musicToggle, true);
    await sleep(500); await shot('settings-restored');
  });
  await step('invite', async () => { const b = page.getByText(/invite/i).first(); if (await b.isVisible()) { await (which === 'desktop' ? b.click() : b.tap()); await sleep(400); await shot('invite'); } else say('no invite visible'); });
  await step('hangar', async () => {
    const b = page.getByRole('button', { name: /hangar/i }).first();
    await (which === 'desktop' ? b.click() : b.tap()); await sleep(300); await shot('hangar-0'); await sleep(1800); await shot('hangar-1');
    await page.keyboard.press('Escape'); await sleep(1500); await shot('hangar-back');
    if (!(await page.locator(UI.enter).isVisible())) { const c = page.locator('[aria-label^="Close"], button:has-text("Back")').first(); await (which === 'desktop' ? c.click() : c.tap()); await sleep(1500); }
  });
  await step('focus', async () => { await page.locator(UI.pilotName).focus(); await page.keyboard.type('Vega The Longest Name Ever 123456'); await sleep(300); await shot('name-typed'); say('name', await page.locator(UI.pilotName).inputValue()); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await shot('focus-ring'); });
  if (which === 'desktop') for (const [w, h] of [[1920, 1080], [2560, 1080], [2560, 1440], [1024, 768], [1280, 640]]) await step(`size ${w}x${h}`, async () => { await page.setViewportSize({ width: w, height: h }); await sleep(1500); await shot(`size-${w}x${h}`); });
  else for (const [w, h] of [[360, 640], [430, 932], [844, 390]]) await step(`size ${w}x${h}`, async () => { await page.setViewportSize({ width: w, height: h }); await sleep(1500); await shot(`size-${w}x${h}`); });
  await page.setViewportSize(which === 'desktop' ? { width: 1440, height: 900 } : { width: 390, height: 844 });
  await sleep(1200);
  for (const kit of ['scout', 'hauler']) {
    await step('launch ' + kit, async () => {
      if (kit === 'hauler') { await page.goto(baseUrl); await page.locator(`${UI.enter}:not([disabled])`).waitFor({ timeout: 60000 }); await sleep(1500); await shot('second-visit'); }
      await page.locator(UI.pilotName).fill(kit === 'scout' ? 'Vega' : 'Altair'); await me.selectShip(kit); await sleep(900); await shot(`pre-launch-${kit}`);
      const t = Date.now(); await me.press(UI.enter);
      for (let i = 0; i < 34; i++) { await shot(`launch-${kit}-${String(i).padStart(2, '0')}`); say(`launch-${kit}-${i}`, String(Date.now() - t)); if (Date.now() - t > 9000) break; await sleep(60); }
      await me.waitFor((s) => s?.running === true, 20000, 'running');
      say('players', String((await me.state()).players.length));
      await me.waitForArrival(); await shot(`arrived-${kit}`); await sleep(2500); await shot(`play-${kit}`);
    });
  }
  say('errors', me.errors);
  // reduced motion and a small-screen pass in clean contexts
  await step('reduced motion', async () => {
    const ctx = await browser.newContext({ ...PROFILES[which].context, reducedMotion: 'reduce' }); page = await ctx.newPage();
    await page.goto(baseUrl); await page.locator(`${UI.enter}:not([disabled])`).waitFor({ timeout: 60000 }); await sleep(1500); await shot('rm-title-a'); await sleep(2000); await shot('rm-title-b');
    await page.locator(UI.pilotName).fill('Mira'); await page.locator(UI.enter).click(); const t = Date.now();
    for (let i = 0; i < 12; i++) { await shot('rm-launch-' + String(i).padStart(2, '0')); say('rm', String(i), String(Date.now() - t)); await sleep(150); }
  });
  await me.context.close();
} catch (e) { say('FATAL', e.stack.slice(0, 900)); }
writeFileSync(out + 'log.txt', log.join('\n'));
await browser.close();
