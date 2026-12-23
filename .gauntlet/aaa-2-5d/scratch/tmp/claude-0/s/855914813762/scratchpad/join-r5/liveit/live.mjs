// live.mjs PROFILE: three pilots, nest guards on, a Deep Array Scout; counts the biggest line batch per place.
import { mkdirSync } from 'node:fs';
import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { restartServer } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const [, , profile] = process.argv;
const out = new URL(`./out-${profile}/`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stack = await restartServer(4470);
const origin = `http://127.0.0.1:${stack.serverPort}`;
const set = await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: true, spiders: true }) });
console.log('scene', set.status, await set.text());
const s = new Session({ baseUrl: 'http://127.0.0.1:4470/', observerProfile: profile, observerKit: 'scout', pilots: 3, outDir: null, sound: false });
let code = 0;
try {
  // The observer flies with the Deep Array, whose scan draws the widest view there is.
  const open = s.open.bind(s);
  await open();
  const p = s.observer, pg = p.page;
  await pg.evaluate(() => localStorage.setItem('georoids.shipLoadout', JSON.stringify({ hull: 'frame-standard', engine: 'engine-standard', laser: 'laser-standard', towRig: 'tow-standard', scanner: 'scan-deep' })));
  await pg.context().addInitScript(() => {
    const draw = WebGL2RenderingContext.prototype.drawArraysInstanced;
    window.__peak = 0; window.__frames = 0; window.__floor = 0; window.__long = 0;
    const sub = WebGL2RenderingContext.prototype.bufferSubData;
    WebGL2RenderingContext.prototype.bufferSubData = function (...a) {
      if (a.length === 5 && a[1] === 0 && a[2]?.length === 16384 * 12) window.__floor = Math.max(window.__floor, a[4] / 12);
      return sub.apply(this, a);
    };
    WebGL2RenderingContext.prototype.drawArraysInstanced = function (mode, first, count, instances) {
      if (instances > window.__peak) window.__peak = instances;
      return draw.call(this, mode, first, count, instances);
    };
    let last = performance.now(); const tick = () => { const n = performance.now(); window.__long = Math.max(window.__long, Math.round(n - last)); last = n; window.__frames++; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await p.title();
  await s.muteTitle();
  await s.joinAll();
  const take = async (label, shot = false) => {
    const r = await pg.evaluate(() => { const v = { floor: window.__floor, peak: window.__peak, frames: window.__frames, longest: window.__long }; window.__peak = 0; window.__frames = 0; window.__floor = 0; window.__long = 0; return v; });
    const st = await p.state(900);
    console.log('PEAK', profile, label, JSON.stringify(r), 'at', Math.round(st?.ship.x), Math.round(st?.ship.y), 'rocks', st?.rocks.length, 'hp', st?.ship.health, 'dropErrors', p.errors.filter((e) => e.includes('frame full')).length);
    if (shot) await pg.screenshot({ path: `${out}${label}.jpg`, type: 'jpeg', quality: 80 });
  };
  const loadout = await pg.evaluate(() => { const l = window.gameController.getCurrPlayer().ship.loadout; return JSON.stringify(l); });
  console.log('LOADOUT', loadout);
  const fly = async (to, ms) => { const end = Date.now() + ms; let shots = 0; while (Date.now() < end) { const st = await p.state(900); if (!st?.ship) break; const r = st.rocks[0]; if (r && r.distance < 350 && shots++ % 6 === 0) await p.fire(st, r); await p.steerToward(st, to); await sleep(80); } };
  const scan = async (label) => { await p.brake(true); if (profile === 'phone') await p.tool(); else await pg.keyboard.press('KeyE'); await sleep(1800); await take(`${label}-scan`, true); await p.brake(false); };
  await take('join');
  await fly({ x: 592, y: 1914 }, 14000); await take('to-northeast', true); await scan('to-northeast');
  const place = async (x, y) => { const r = await fetch(`${origin}/harness/stage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pilots: { [p.name]: { x, y } }, rocks: [] }) }); if (!r.ok) console.log('stage', await r.text()); await sleep(1500); };
  const field = async () => { const r = await fetch(`${origin}/harness/state`).catch(() => null); return r?.ok ? r.json() : null; };
  void field;
  for (const [label, x, y] of [['northeast-furnace', 592, 1700], ['nest-a', 2500, 2500], ['nest-b', -2500, 2500], ['nest-c', -2500, -2500], ['nest-d', 2500, -2500], ['nest-e', 7500, 2500], ['nest-f', -7500, -2500]]) {
    await place(x, y);
    await pg.evaluate(() => { const g = window.gameController; g.getCurrPlayer().ship.abilityCooldownFrames = 0; });
    await fly({ x: x + 900, y: y + 500 }, 5000); await take(label); await scan(label);
  }
  console.log('ERRORS', JSON.stringify(Object.fromEntries([p, ...s.wingmen].map((q) => [q.name, q.errors.slice(0, 6)]))));
} catch (e) { console.log('ERR', e.stack); code = 1; }
s.stopWingmen = true;
await Promise.allSettled(s.wingmanLoops ?? []);
await s.browser?.close();
process.exit(code);
