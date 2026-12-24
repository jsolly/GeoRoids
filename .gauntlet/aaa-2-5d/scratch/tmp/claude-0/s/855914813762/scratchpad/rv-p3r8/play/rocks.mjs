import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { muxClip, analyzeAudio } = await import(`${H}/media.mjs`);
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'shots');
mkdirSync(OUT, { recursive: true });
const PORT = 4470;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const O = { x: 1800, y: -500 };
const pol = (deg, r) => ({ x: O.x + Math.cos((deg * Math.PI) / 180) * r, y: O.y + Math.sin((deg * Math.PI) / 180) * r });

const big = {
  observer: O,
  wingmen: [pol(60, 330), pol(180, 330)],
  holdField: true,
  rocks: [
    { name: 'rubble', material: 'rubble', size: 92, health: 180, look: 1, spin: 0.003, at: pol(0, 262) },
    { name: 'crystal', material: 'crystal', size: 92, health: 180, look: 2, spin: 0.003, at: pol(120, 262) },
    { name: 'metal', material: 'metal', size: 60, health: 180, look: 1, spin: 0.003, at: pol(240, 230) },
  ],
};
const small = (() => {
  const mats = ['ice', 'rubble', 'metal', 'crystal'];
  const rocks = [];
  for (let i = 0; i < 16; i++) {
    const ring = i < 6 ? 175 : 330;
    const deg = i < 6 ? i * 60 : (i - 6) * 36 + 12;
    const size = [22, 34, 28, 40, 18, 30][i % 6];
    rocks.push({ name: `f${i}`, material: mats[i % 4], size, look: i % 5, spin: (i % 2 ? 1 : -1) * 0.006, at: pol(deg, ring),
      ...(i >= 6 && i % 3 === 0 ? { velocity: { x: -Math.cos((deg * Math.PI) / 180) * 0.7, y: -Math.sin((deg * Math.PI) / 180) * 0.7 } } : {}) });
  }
  return { observer: O, wingmen: [pol(30, 470), pol(210, 470)], holdField: true, rocks };
})();

async function run(profile, name, scene, body) {
  const stack = await restartServer(PORT);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const outDir = join(OUT, `${profile}-${name}`);
  mkdirSync(outDir, { recursive: true });
  const s = new Session({ baseUrl: `http://127.0.0.1:${PORT}/`, observerUrl: `http://127.0.0.1:${PORT}/?performance=1&renderDpr=2`, observerProfile: profile, observerKit: 'scout', pilots: 3, outDir, prefix: '', sound: true });
  const rep = { profile, name, steps: [] };
  try {
    await s.open();
    await s.joinAll({ startWingmen: !scene });
    if (scene) { s.placed = await s.stage(scene, origin); s.startWingmen(); }
    s.mark('start');
    const ctx = { session: s, observer: s.observer, stage: s.placed, memo: {}, log: console.log, capture: (f) => s.capture(f), mark: (m) => s.mark(m) };
    await body(s, ctx, rep);
  } catch (e) { rep.error = String(e.stack ?? e); console.log(name, rep.error); }
  s.mark('end');
  const c = await s.close();
  rep.errors = c.errors; rep.marks = s.marks;
  try {
    if (c.video && existsSync(c.video)) {
      const a = s.marks.find((m) => m.name === 'start') ?? { epoch: c.videoStartEpoch };
      const b = s.marks.findLast((m) => m.name === 'end');
      const out = join(outDir, 'clip.mp4');
      muxClip({ video: c.video, videoStartEpoch: c.videoStartEpoch, audio: c.audio, startEpoch: a.epoch, endEpoch: b.epoch, out, workDir: join(outDir, '.work') });
      const au = analyzeAudio(out); delete au.envelope50ms; rep.audio = au;
      rep.sounds = (c.audio?.sounds ?? []).map(({ epoch, ...x }) => ({ ...x, t: (epoch - a.epoch) / 1000 })).filter((x) => x.t > -1);
    }
  } catch (e) { rep.clipError = String(e); }
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(rep, null, 1));
}

const mineAll = async (s, ctx, rep) => {
  s.setWingmen?.({ mode: 'hold', fire: false });
  await sleep(1500);
  await s.capture('00-still', { format: 'png' });
  for (const m of ['rubble', 'crystal', 'metal']) {
    const r = await actions.mine(ctx, { rock: m, shotIntervalMs: 420, hitWhenLanded: true, breakDelayMs: 90, afterMs: 350, timeoutMs: 50000,
      captures: { approach: `${m}-0`, hit: `${m}-1hit`, break: `${m}-5break`, after: `${m}-6debris` },
      damageCaptures: [{ belowShare: 0.75, name: `${m}-2dam` }, { belowShare: 0.45, name: `${m}-3crack` }, { belowShare: 0.2, name: `${m}-4fail` }] });
    rep.steps.push({ m, ...r });
    await sleep(900);
  }
};
const mineSmall = async (s, ctx, rep) => {
  await sleep(1200);
  await s.capture('00-field', { format: 'png' });
  for (let i = 0; i < 6; i++) {
    const st = await s.observer.state(900);
    rep.steps.push({ i, near: st.rocks.slice(0, 5).map((r) => [r.material, Math.round(r.r), r.health, Math.round(r.distance)]) });
    const r = await actions.mine(ctx, { rock: `f${i}`, shotIntervalMs: 420, breakDelayMs: 40, afterMs: 250, timeoutMs: 15000, captures: { hit: `f${i}-hit`, break: `f${i}-break`, after: `f${i}-debris` } }).catch((e) => ({ err: String(e) }));
    rep.steps.push(r);
  }
  await s.observer.brake(false);
  for (let i = 6; i < 12; i++) {
    const res = await s.observer.flyTo((st) => { const q = st.rocks[0]; return q ? { x: q.x, y: q.y } : { x: O.x, y: O.y }; }, { arrive: 5, timeoutMs: 2600, brakeOnArrive: false });
    rep.steps.push({ ram: i, arrived: res.arrived });
    await s.capture(`ram${i}`);
  }
};
const roam = async (s, ctx, rep) => {
  await s.capture('00-town');
  const path = [{ x: 900, y: -900 }, { x: 2000, y: -1500 }, { x: 3200, y: -800 }, { x: 3000, y: 600 }];
  let n = 0;
  for (const p of path) {
    for (let k = 0; k < 4; k++) {
      await s.observer.flyTo(p, { arrive: 150, timeoutMs: 2500, brakeOnArrive: false });
      const st = await s.observer.state(500);
      const q = st?.rocks?.[0];
      if (q) { await s.observer.fire(st, q); }
      await s.capture(`roam-${String(n++).padStart(2, '0')}-${q?.material ?? 'none'}`);
    }
  }
};
const which = process.argv[2];
for (const p of which ? [which] : ['desktop', 'phone']) {
  await run(p, 'big', big, mineAll);
  await run(p, 'small', small, mineSmall);
  await run(p, 'roam', null, roam);
}
