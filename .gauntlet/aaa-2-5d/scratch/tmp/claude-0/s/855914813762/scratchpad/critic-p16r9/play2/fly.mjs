import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { muxClip } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/media.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
const profile = process.argv[2];
const out = new URL(`./out-${profile}/`, import.meta.url).pathname; mkdirSync(`${out}work`, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const say = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); lines.push(s); console.log(s); writeFileSync(`${out}log.txt`, lines.join('\n')); };
const s = new Session({ baseUrl: 'http://127.0.0.1:4500/', observerProfile: profile, observerKit: 'scout', pilots: 3, wingmanKits: ['scout', 'hauler'], outDir: out, sound: true, lightCrew: true });
await s.open(); const o = s.observer; const p = o.page;
const shot = async (n) => { for (let k = 0; k < 2; k++) { try { await p.screenshot({ path: `${out}${n}.jpg`, type: 'jpeg', quality: 93, animations: 'allow', caret: 'hide', timeout: 20000 }); return; } catch { say('shot failed', n); } } };
const step = async (n, f) => { try { await f(); say('done', n); } catch (e) { say('FAILED', n, String(e).slice(0, 500)); await shot(`fail-${n}`); } };
await s.joinAll({ startWingmen: false }); await sleep(1500); await shot('00-joined');
await p.evaluate(() => { const g = window.gameController; window.__p = { v: [], a: [], bolts: 0, max: 0 }; const seen = new WeakSet(); const f = () => { const h = g.getCurrPlayer()?.ship; if (h) { window.__p.v.push([performance.now(), Math.hypot(h.velocity.x, h.velocity.y)]); window.__p.a.push([performance.now(), h.angle]); for (const l of h.lasers ?? []) if (!seen.has(l)) { seen.add(l); window.__p.bolts++; } } requestAnimationFrame(f); }; f(); });
const read = () => p.evaluate(() => { const q = window.__p; const r = { v: q.v, a: q.a, bolts: q.bolts }; q.v = []; q.a = []; q.bolts = 0; return r; });
const measure = async (tag) => {
  await o.brake(true); await sleep(1500);
  const spins = [];
  for (let r = 0; r < 4; r++) { const z = await o.state(); await read(); await o.steerToward(z, { x: z.ship.x - Math.cos(z.ship.angle) * 400, y: z.ship.y + Math.sin(z.ship.angle) * 400 }); await sleep(900); const a = (await read()).a; const b = []; for (let i = 3; i < a.length; i++) { const d = a[i][1] - a[i - 3][1]; b.push(Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) / (a[i][0] - a[i - 3][0]) * 57296); } spins.push(Math.round(Math.max(...b))); }
  await shot(`${tag}-still`);
  await read(); const end = Date.now() + 5000; let n = 0;
  if (o.touch) { while (Date.now() < end) { await o.fire(await o.state(0)); n++; } } else { while (Date.now() < end) { await p.mouse.down(); await sleep(15); await p.mouse.up(); await sleep(15); n++; } }
  const bolts = (await read()).bolts; await shot(`${tag}-firing`);
  const z = await o.state(); await o.steerToward(z, { x: z.ship.x + 400, y: z.ship.y }); await sleep(900); await read(); await o.brake(false); await sleep(1200); await shot(`${tag}-thrust`); await sleep(1500);
  const v = (await read()).v; const max = Math.max(...v.map((x) => x[1])); await o.brake(true);
  say(tag, 'spin deg/s', spins, 'bolts/5s', bolts, 'presses', n, 'top', +max.toFixed(2), 'ms to 80%', Math.round(v.find((x) => x[1] >= max * 0.8)[0] - v.find((x) => x[1] > max * 0.05)[0]));
};
await step('stock', () => measure('10-stock'));
s.mark('in');
const swap = async (tag, list) => {
  await o.brake(true); await o.liftAllFingers();
  if (o.touch) await o.press('#hangar-chip'); else await p.keyboard.press('KeyH'); await p.locator('[data-hangar]').waitFor({ timeout: 8000 }); await sleep(400); await shot(`${tag}-open-400`); await sleep(1800); await shot(`${tag}-open`);
  say(tag, await p.locator('[data-hangar]').evaluate((e) => e.innerText.slice(0, 500)));
  for (const [slot, mod] of list) { await o.press(`[data-hangar-slot="${slot}"]`); await sleep(1100); await o.press(`[data-hangar-module="${mod}"]`); await sleep(1300); await shot(`${tag}-${mod}`); }
  await o.press('[data-hangar-action="assemble"]'); await sleep(2000); await shot(`${tag}-seated`);
  if (o.touch) await o.press('[data-hangar] button:has-text("Close")'); else await p.keyboard.press('Escape'); await sleep(300); await shot(`${tag}-closed-300`); await sleep(1500); await shot(`${tag}-closed`);
};
await step('swap-a', () => swap('20', [['engine', 'engine-vane'], ['laser', 'laser-stitcher'], ['hull', 'frame-gossamer'], ['scanner', 'scan-quick']]));
s.mark('out');
await step('nimble', () => measure('30-nimble'));
await step('swap-b', () => swap('40', [['engine', 'engine-torch'], ['laser', 'laser-lance'], ['hull', 'frame-bastion'], ['scanner', 'scan-deep']]));
await step('heavy', () => measure('50-heavy'));
await step('quit', async () => { say('visible', await p.locator('button:visible').evaluateAll((e) => e.map((x) => `${x.id}|${x.getAttribute('aria-label') ?? x.innerText}`))); });
s.mark('end');
const c = await s.close(); say('errors', c.errors); const at = (n) => s.marks.find((m) => m.name === n).epoch;
try { muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: at('in') - 300, endEpoch: at('end'), out: `${out}inflight.mp4`, workDir: `${out}work` }); } catch (e) { say('mux', String(e).slice(0, 300)); }
process.exit(0);
