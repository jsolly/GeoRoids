import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const here = dirname(fileURLToPath(import.meta.url));
const profile = process.argv[2];
const PORT = 4340;
const { Session } = await import(`${H}/session.mjs`);
const { actions } = await import(`${H}/actions.mjs`);
const { muxClip } = await import(`${H}/media.mjs`);
const { layoutFor, STAGE_ORIGIN, scenarios } = await import(`${H}/scenarios.mjs`);
const { PROFILES } = await import(`${H}/browser.mjs`);
const { restartServer } = await import(`${H}/stack.mjs`);
const log = (...a) => console.log(...a);

async function longPlay(name) {
  const outDir = join(here, 'long', profile);
  mkdirSync(join(outDir, 'clips'), { recursive: true });
  const stack = await restartServer(PORT);
  const origin = `http://127.0.0.1:${stack.serverPort}`;
  await fetch(`${origin}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
  const session = new Session({ baseUrl: `http://127.0.0.1:${PORT}/`, observerUrl: `http://127.0.0.1:${PORT}/?performance=1&renderDpr=2`, observerProfile: profile, observerKit: 'scout', wingmanKits: ['hauler', 'scout'], pilots: 3, outDir, prefix: `${name}--`, sound: true, imageFormat: 'jpeg' });
  const ctx = { session, memo: {}, log, capture: (f) => session.capture(f), mark: (m) => session.mark(m) };
  const notes = [];
  const t0 = () => Date.now();
  await session.open();
  ctx.observer = session.observer;
  session.mark('clip-start');
  const start = t0();
  const note = (n) => { notes.push([((t0() - start) / 1000).toFixed(2), n]); log(notes.at(-1)); };
  await new Promise((r) => setTimeout(r, 14000));
  await session.capture('title');
  note('join');
  await session.joinAll({ startWingmen: false });
  note('joined');
  const scene = scenarios['fly-cruise'].stage(layoutFor(PROFILES[profile], STAGE_ORIGIN));
  try { ctx.stage = await session.stage(scene, origin); } catch (e) { note(`stage ${e.message}`); }
  session.startWingmen();
  const step = async (label, fn) => { note(label); try { note(JSON.stringify(await fn()) ?? 'done'); } catch (e) { note(`err ${e.message}`); } };
  await step('cruise', () => actions.cruise(ctx, { ms: 32000, radius: 320, captures: [{ atMs: 9000, name: 'cruise' }] }));
  session.setWingmen({ mode: 'follow', fire: true });
  await step('cruise-fire', () => actions.cruise(ctx, { ms: 32000, radius: 560, fire: true, captures: [{ atMs: 9000, name: 'fight-a' }, { atMs: 22000, name: 'fight-b' }] }));
  await step('brake', async () => { await ctx.observer.brake(true); session.setWingmen({ mode: 'hold', fire: false }); await new Promise((r) => setTimeout(r, 14000)); await session.capture('rest'); });
  session.mark('clip-end');
  const end = t0();
  const closed = await session.close();
  writeFileSync(join(outDir, 'notes.json'), JSON.stringify({ notes, errors: closed.errors, cues: closed.cues, start }, null, 1));
  const clip = muxClip({ video: closed.video, videoStartEpoch: closed.videoStartEpoch, audio: closed.audio, startEpoch: start, endEpoch: end, out: join(outDir, 'clips', `${name}.mp4`), workDir: join(outDir, '.work') });
  log(JSON.stringify(clip).slice(0, 400));
}
const cap = (out, scenes, extra = []) => {
  const r = spawnSync('node', [`${H}/capture.mjs`, '--client-port', String(PORT), '--out', join(here, out), '--profiles', profile, '--scenarios', scenes, ...extra], { stdio: 'inherit' });
  log(out, r.status);
};
cap('mix', 'mine-damage,smash-crew,deliver-crew,take-damage-crew,title-rest,rock-field');
cap('sfx', 'mine-damage,smash-crew,deliver-crew,take-damage-crew,rock-field', ['--music', 'off']);
try { await longPlay('session'); } catch (e) { log('long failed', e.stack); }
