import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const profile = process.argv[2];
const engine = process.argv[3]; // engine module or 'stock'
const full = process.argv[4] === 'full';
const out = `${import.meta.dirname}/out-${profile}-${engine}`;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const notes = { profile, engine, samples: {} };
const stack = await restartServer(4500);
const s = new Session({ baseUrl: 'http://127.0.0.1:4500/', observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: full ? out : null, prefix: '', sound: true });
await s.open();
const o = s.observer, p = o.page;
const shot = async (n) => { await p.screenshot({ path: `${out}/${n}.jpg`, type: 'jpeg', quality: 88 }); console.log('shot', n); };
const start = Date.now();
const mark = (n) => { (notes.marks ??= []).push([n, (Date.now() - start) / 1000]); };
const tryDo = async (n, f) => { try { mark(n); await f(); } catch (e) { console.log('FAIL', n, e.message.split('\n')[0]); (notes.fail ??= []).push([n, e.message.slice(0, 200)]); } };
const root = () => p.evaluate(() => ({ ...document.querySelector('[data-hangar]')?.dataset, motion: document.querySelector('.hangar-stage')?.dataset.motion }));
const text = () => p.evaluate(() => document.querySelector('[data-hangar]')?.innerText);
const controls = () => p.evaluate(() => [...document.querySelectorAll('[data-hangar] button,[data-hangar] [role=tab],[data-hangar] [tabindex]')].map((e) => { const r = e.getBoundingClientRect(); return [e.getAttribute('aria-label') || e.innerText.replace(/\s+/g, ' ').slice(0, 50), JSON.stringify(e.dataset), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), getComputedStyle(e).fontSize]; }));
const stageBox = async () => (await p.locator('.hangar-stage').boundingBox());
const drag = async (dx, dy, steps = 12) => {
  const b = await stageBox(); const x = b.x + b.width * (profile === 'phone' ? .5 : .6), y = b.y + b.height * .5;
  if (o.touch) {
    await o.touchDown('d', { x, y });
    for (let i = 1; i <= steps; i++) { await o.touchMove('d', { x: x + dx * i / steps, y: y + dy * i / steps }); await sleep(16); }
    await o.touchUp('d');
  } else {
    await p.mouse.move(x, y); await p.mouse.down();
    for (let i = 1; i <= steps; i++) { await p.mouse.move(x + dx * i / steps, y + dy * i / steps); await sleep(16); }
    await p.mouse.up();
  }
};
await shot('00-title');
await tryDo('open', async () => { await o.press('#open-hangar'); await p.locator('[data-hangar]:not([data-backend=""])').waitFor({ timeout: 20000 }); await sleep(2200); await shot('01-hero'); notes.root = await root(); notes.controls = await controls(); notes.text = await text(); });
if (full) {
  await tryDo('turn', async () => {
    const w = profile === 'phone' ? 150 : 300;
    await drag(w, 0); await shot('02-turn-a0'); await sleep(900); await shot('02-turn-a1');
    await drag(w, 0); await sleep(900); await shot('02-turn-b');
    await drag(w, 0); await sleep(900); await shot('02-turn-c');
    await drag(0, 160); await sleep(900); await shot('02-tilt-down');
    await drag(0, -320); await sleep(900); await shot('02-tilt-up');
    if (o.touch) {
      const b = await stageBox(); const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      await o.touchDown('a', { x: cx - 30, y: cy }); await o.touchDown('b', { x: cx + 30, y: cy });
      for (let i = 1; i < 12; i++) { await o.touchMove('a', { x: cx - 30 - i * 9, y: cy }); await o.touchMove('b', { x: cx + 30 + i * 9, y: cy }); await sleep(16); }
      await o.touchUp('a'); await o.touchUp('b');
    } else { await p.mouse.wheel(0, -900); }
    await sleep(900); await shot('02-zoomed');
    if (!o.touch) { await p.mouse.wheel(0, 900); await sleep(500); await p.keyboard.down('ArrowRight'); await sleep(700); await p.keyboard.up('ArrowRight'); await sleep(400); await shot('02-arrowkey'); }
  });
  await tryDo('hauler', async () => {
    const b = p.locator('[data-hangar] button', { hasText: /^hauler$/i }).first();
    await (o.touch ? b.tap() : b.click()); await sleep(250); await shot('03-hauler-mid'); await sleep(2000); await shot('03-hauler');
    await o.press('[data-hangar-action="explode"]'); await sleep(2000); await shot('03-hauler-exploded'); notes.haulerControls = await controls();
    for (const slot of notes.haulerControls.map((c) => JSON.parse(c[1]).hangarSlot).filter((v, i, a) => v && a.indexOf(v) === i)) { await o.press(`[data-hangar-slot="${slot}"]`); await sleep(1500); await shot(`03-hauler-slot-${slot}`); }
    await o.press('[data-hangar-action="assemble"]'); await sleep(1500);
    const c = p.locator('[data-hangar] button', { hasText: /^scout$/i }).first();
    await (o.touch ? c.tap() : c.click()); await sleep(1800); await shot('03-scout-back');
  });
}
await tryDo('explode', async () => { await o.press('[data-hangar-action="explode"]'); if (full) { await sleep(200); await shot('04-explode-mid'); } await sleep(1800); await shot('04-exploded'); });
let slots = [];
await tryDo('slots', async () => {
  slots = (await controls()).map((c) => JSON.parse(c[1]).hangarSlot).filter((v, i, a) => v && a.indexOf(v) === i);
  notes.slots = slots;
  if (!full) return;
  if (!o.touch) { // hover a part on the stage, then click it
    const b = await stageBox();
    await p.mouse.move(b.x + b.width * .36, b.y + b.height * .55); await sleep(700); await shot('05-hover-part');
    await p.mouse.down(); await p.mouse.up(); await sleep(1500); await shot('05-click-part'); notes.afterStageClick = await root();
  } else {
    const b = await stageBox(); await o.tapAt('t', { x: b.x + b.width * .22, y: b.y + b.height * .53 }); await sleep(1500); await shot('05-tap-part'); notes.afterStageTap = await root();
  }
  for (const slot of slots) {
    await o.press(`[data-hangar-slot="${slot}"]`); await sleep(1500);
    const mods = (await controls()).map((c) => JSON.parse(c[1]).hangarModule).filter((v, i, a) => v && a.indexOf(v) === i);
    (notes.modules ??= {})[slot] = mods; await shot(`06-${slot}`); (notes.slotText ??= {})[slot] = await text();
    for (const m of mods.slice(1)) {
      if (!o.touch) { await p.locator(`[data-hangar-module="${m}"]`).hover(); await sleep(900); await shot(`06-${slot}-hover-${m}`); }
      await o.press(`[data-hangar-module="${m}"]`); await sleep(1400); await shot(`06-${slot}-fit-${m}`);
    }
  }
  if (!o.touch) await p.mouse.move(700, 60);
  await o.press('[data-hangar-action="assemble"]'); await sleep(150); await shot('07-seat-150'); await sleep(200); await shot('07-seat-350'); await sleep(200); await shot('07-seat-550'); await sleep(2200); await shot('07-seated-custom');
  await drag(200, 0); await sleep(800); await shot('07-seated-custom-turned');
  for (const tab of ['equipment', 'satellites', 'cargo']) { await o.press(`[data-hangar-tab="${tab}"]`); await sleep(1800); await shot(`08-${tab}`); const n = await p.locator('[data-hangar-item]').count(); if (n > 1) { const it = p.locator('[data-hangar-item]').nth(1); await (o.touch ? it.tap() : it.click()); await sleep(1500); await shot(`08-${tab}-2`); } (notes.tabText ??= {})[tab] = await text(); }
  await o.press('[data-hangar-tab="ship"]'); await sleep(1200);
  await o.press('[data-hangar-action="explode"]'); await sleep(1200);
});
await tryDo('final-fit', async () => {
  // everything stock but the engine
  for (const slot of slots) {
    await o.press(`[data-hangar-slot="${slot}"]`); await sleep(700);
    const mods = (await controls()).map((c) => JSON.parse(c[1]).hangarModule).filter((v, i, a) => v && a.indexOf(v) === i);
    notes.mods = { ...notes.mods, [slot]: mods };
    const want = slot === 'engine' && engine !== 'stock' ? engine : mods[0];
    const b = p.locator(`[data-hangar-module="${want}"]`); if (await b.count() && await b.isEnabled()) { await (o.touch ? b.tap() : b.click()); await sleep(700); }
  }
  await o.press('[data-hangar-action="assemble"]'); await sleep(2000); await shot('09-final'); notes.finalText = await text(); notes.finalRoot = await root();
});
await tryDo('close', async () => { const c = p.locator('[data-hangar] button', { hasText: /close/i }).first(); await (o.touch ? c.tap() : c.click()); await sleep(1500); await shot('10-title-after'); });
await tryDo('join', async () => { await s.joinAll({ startWingmen: false }); await s.stage({ observer: { x: 1800, y: -500 }, wingmen: [{ x: 1700, y: -400 }, { x: 1700, y: -600 }], rocks: [], holdField: true }, `http://127.0.0.1:4501`).catch((e) => console.log('stage', e.message.slice(0, 200))); await sleep(4000); await shot('11-staged'); });
const record = async (name, ms) => { notes.samples[name] = await p.evaluate(async (dur) => { const r = []; const t0 = performance.now(); return await new Promise((done) => { const f = () => { const sh = window.gameController?.getCurrPlayer?.()?.ship; if (sh) r.push([+(performance.now() - t0).toFixed(1), +sh.position.x.toFixed(2), +sh.position.y.toFixed(2), +sh.velocity.x.toFixed(3), +sh.velocity.y.toFixed(3), +sh.angle.toFixed(4)]); performance.now() - t0 < dur ? requestAnimationFrame(f) : done(r); }; requestAnimationFrame(f); }); }, ms); };
await tryDo('accel', async () => {
  let st = await o.state(0); await o.steerToward(st, { x: st.ship.x + 300, y: st.ship.y }); await sleep(900);
  const rec = record('accel', 3500); await sleep(250); await o.brake(false); await sleep(1200); await shot('12-accel'); await rec;
  await o.brake(true); await sleep(2500); await shot('12-braked');
  st = await o.state(0); await o.steerToward(st, { x: st.ship.x + 300, y: st.ship.y }); await sleep(1200);
  const rec2 = record('turn', 2000); await sleep(250); st = await o.state(0); await o.steerToward(st, { x: st.ship.x - 300, y: st.ship.y - 4 }); await rec2;
  await o.releaseSteer?.().catch(() => 0); await shot('13-turned');
});
if (full) await tryDo('ingame-hangar', async () => {
  notes.ingameButtons = await p.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.getAttribute('aria-label') || b.innerText).slice(0, 60));
  const h = p.locator('button:visible', { hasText: /hangar|inventory/i }); notes.ingameHangar = await h.count();
  if (!(await h.count())) { const m = p.locator('button[aria-label*="enu" i]:visible').first(); if (await m.count()) { await (o.touch ? m.tap() : m.click()); await sleep(1000); await shot('14-menu'); notes.menuButtons = await p.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.getAttribute('aria-label') || b.innerText).slice(0, 60)); } }
  const h2 = p.locator('button:visible,a:visible', { hasText: /hangar|inventory|ship/i }).first(); if (await h2.count()) { await (o.touch ? h2.tap() : h2.click()); await sleep(2500); await shot('15-inflight-hangar'); notes.inflightText = await p.evaluate(() => document.querySelector('[data-hangar]')?.innerText ?? document.querySelector('[role=dialog]')?.innerText); }
});
notes.errors = o.errors; notes.crew = (await o.state(0).catch(() => null))?.players?.map((q) => q.name);
const end = Date.now();
const res = await s.close();
notes.videoErrors = res.errors;
writeFileSync(`${out}/notes.json`, JSON.stringify(notes, null, 1));
if (full && res.audio?.results) { try { writeFileSync(`${out}/audiometa.json`, JSON.stringify(res.audio.results.map((r) => ({ ...r, base64: undefined, data: undefined }))).slice(0, 3000)); writeFileSync(`${out}/cues.json`, JSON.stringify({ start, cues: res.cues?.cues })); } catch (e) { console.log(e.message); } }
console.log('done', profile, engine, notes.fail?.length ?? 0);
process.exit(0);
