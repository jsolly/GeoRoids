// One long session per screen size: title, launch, flight, mining, damage, towing, smash, delivery, quiet.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(`${H}/session.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const { scenarios, layoutFor, STAGE_ORIGIN } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { muxClip, cuesForClip } = await import(`${H}/media.mjs`);
const port = 4340;
for (const profile of ['desktop', 'phone']) {
  const out = join(process.cwd(), 'out', profile);
  mkdirSync(out, { recursive: true });
  const stack = await restartServer(port);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const s = new Session({ baseUrl: `http://127.0.0.1:${port}/`, observerUrl: `http://127.0.0.1:${port}/?performance=1&renderDpr=1`, observerProfile: profile, observerKit: 'hauler', wingmanKits: ['hauler', 'scout'], pilots: 3, outDir: out, prefix: '', sound: true });
  const notes = [];
  try {
    await s.open();
    const ctx = { session: s, observer: s.observer, memo: {}, log: console.debug, capture: (f) => s.capture(f), mark: (m) => s.mark(m) };
    const run = async (label, step) => { s.mark(label); try { const r = await actions[step.action](ctx, step); notes.push({ label, r }); } catch (e) { notes.push({ label, error: String(e) }); } };
    const put = async (name) => { s.mark(`stage-${name}`); try { ctx.memo = {}; ctx.stage = await s.stage(scenarios[name].stage(layoutFor(PROFILES[profile], STAGE_ORIGIN)), origin); } catch (e) { notes.push({ name, error: String(e) }); } };
    s.mark('title');
    await run('title-rest', { action: 'wait', ms: 14000 });
    await run('pick-scout', { action: 'selectShip', kit: 'scout', settleMs: 2500 });
    await run('pick-hauler', { action: 'selectShip', kit: 'hauler', settleMs: 2500 });
    await s.capture('title');
    s.mark('join');
    await s.joinAll({ skipObserverFlyIn: false, startWingmen: false });
    await run('spawned', { action: 'wait', ms: 3000 });
    await s.capture('spawned');
    s.startWingmen();
    s.setWingmen({ mode: 'follow', fire: false });
    await run('cruise', { action: 'cruise', ms: 14000, radius: 420, captures: [] });
    await run('cruise-fire', { action: 'cruise', ms: 14000, radius: 420, fire: true, captures: [] });
    for (const [scene, steps] of [['mine-damage', 'mine-damage'], ['take-damage-crew', 'take-damage'], ['smash-crew', 'smash'], ['deliver-crew', 'deliver']]) {
      await put(scene);
      for (const step of scenarios[steps].steps) await run(`${scene}:${step.action}`, step);
      await s.capture(`${scene}-end`);
      await run('quiet', { action: 'wait', ms: 5000 });
    }
    s.setWingmen({ mode: 'idle', fire: false });
    await run('final-quiet', { action: 'wait', ms: 10000 });
  } catch (e) { notes.push({ fatal: String(e.stack ?? e) }); }
  s.mark('end');
  const closed = await s.close();
  const start = s.marks.find((m) => m.name === 'title')?.epoch ?? closed.videoStartEpoch;
  const end = s.marks.at(-1).epoch;
  const info = { marks: s.marks.map((m) => ({ ...m, t: (m.epoch - start) / 1000 })), notes, errors: closed.errors, audioErrors: closed.audio?.errors };
  try {
    info.clip = muxClip({ video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio, startEpoch: start, endEpoch: end, out: join(out, 'long.mp4'), workDir: join(out, 'work') });
    info.cues = cuesForClip(closed.cues, { startEpoch: start, durationS: info.clip.duration });
  } catch (e) { info.muxError = String(e.stack ?? e); }
  writeFileSync(join(out, 'info.json'), JSON.stringify(info));
  console.debug(profile, JSON.stringify(notes).slice(0, 3000));
}
