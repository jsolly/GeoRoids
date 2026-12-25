/* @vitest-environment node */
import { appendFileSync } from 'node:fs';
import { it as test } from 'vitest';
import { PredictingClient, actor, cruise, flyTogether, hold, latestFrame, testWorld, type Steer } from './server.helpers';
const say = (o: object) => appendFileSync(process.env['RV_OUT']!, `${JSON.stringify(o)}\n`);
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const FRAMES = 700;
async function run(seed: number, reconnects: boolean) {
  const r = rng(seed * 7919 + 1);
  const at = r() < 0.5 ? { x: -4000, y: 4600 } : { x: -9000, y: 9000 };
  const kits = [r() < 0.6 ? 'scout' : 'hauler', r() < 0.5 ? 'scout' : 'hauler'] as const;
  const world = await testWorld({ seed: at.x === -4000 ? 43 : 100 + seed, scene: { pilots: [{ name: 'A', kit: kits[0], at }, { name: 'B', kit: kits[1], at: { x: at.x + 160, y: at.y + (r() - 0.5) * 200 } }], rocks: [], joinProtection: false } });
  const refusals: object[] = []; let frame = 0; let poses = 0;
  const pm = world.engine.playerMotion as any; const orig = pm.readPose;
  pm.readPose = function (s: any, p: any, n: number) { const was = s && { v: { ...s.actor.velocity }, p: { ...s.actor.position } }; const before = s && { k: s.knockback && { ...s.knockback }, m: s.mode, ack: s.ack }; const o = orig.call(this, s, p, n); if (!('early' in o)) { poses++; if (!o.ok && !o.superseded) refusals.push({ f: frame, who: s?.actor.name, err: o.error, ...(o.envelope ?? {}), contour: o.contour?.reason, tick: p.tick, now: world.engine.getSimulationClock().gameTime, pv: p.velocity, pp: p.position, inc: was, rocks_: (p.bounced ?? []).map((id: string) => { const k = world.engine.asteroidManager.getAsteroid(id) as any; const cc = world.engine as any; return k ? { id, size: k.size, v: k.velocity, pos: k.position } : id; }), before, seq: p.sequence, kicked: p.kicked, dead: s ? s.actor.health <= 0 : null }); } return o; };
  const lat = 1 + Math.floor(r() * 9);
  let pilots = [world.pilot('A'), world.pilot('B')];
  const clients: PredictingClient[] = [];
  for (const p of pilots) clients.push(new PredictingClient(p, await p.frame(), lat));
  const steers: Steer[] = [hold, hold]; let died = false, rec = 0, rocks = 0, thrown = 0;
  for (; frame < FRAMES; frame++) {
    for (const i of [0, 1]) {
      const c = clients[i]!;
      if (frame % 45 === i * 20) { const h = r() * Math.PI * 2; const q = r(); steers[i] = q < 0.25 ? hold : q < 0.5 ? cruise(Math.atan2(-(clients[1 - i]!.ship.position.y - c.ship.position.y), clients[1 - i]!.ship.position.x - c.ship.position.x)) : cruise(h); if (r() < 0.4 && c.ship.toggleContourLock) c.ship.toggleContourLock(); if (kits[i] === 'hauler' && r() < 0.3) pilots[i]!.send('useAbility'); }
      const e = r();
      if (e < 0.006) c.stall(Math.floor(r() * 60)); else if (e < 0.014) c.losePose(Math.floor(r() * 90)); else if (e < 0.018) c.labour(1 + Math.floor(r() * 70), Math.floor(r() * 10)); else if (e < 0.026) c.labour(1); else if (e < 0.028) c.quicken(1 + Math.floor(r() * 9));
    }
    if (frame > 40 && frame % 70 === 0) { const c = clients[r() < 0.5 ? 0 : 1]!; const a = r() * Math.PI * 2, sp = 1 + r() * 8, d = 260 + r() * 100; rocks++; const p = c.ship.position; world.addRock({ id: `b${frame}`, material: r() < 0.7 ? 'metal' : 'ice', size: 8 + r() * 40, at: { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d }, velocity: { x: -Math.cos(a) * sp, y: -Math.sin(a) * sp } }); }
    if (reconnects) for (const i of [0, 1]) {
      const c = clients[i]!; const sp = Math.hypot(c.ship.velocity.x, c.ship.velocity.y);
      if ((sp > 4 && r() < 0.12) || r() < 0.002) {
        const old = pilots[i]!; if (r() < 0.6) await old.drop(); if (r() < 0.5) await world.step(Math.floor(r() * 30));
        const np = await world.join(old.name, kits[i]!, old.resumeToken); pilots[i] = np; clients[i] = new PredictingClient(np, await np.frame(), 1 + Math.floor(r() * 9)); rec++;
      }
    }
    await flyTogether(world, clients, 1, (c) => steers[clients.indexOf(c)]!);
    for (const c of clients) if (Math.hypot(c.ship.velocity.x, c.ship.velocity.y) > 3.5) thrown++;
    for (const p of pilots) { const row = latestFrame(p).state.entities.find((x) => x.id === p.id); if (!row || row.health <= 0 || row.exploding) died = true; }
    if (died) break;
  }
  say({ seed, reconnects, at: at.x, kits, lat, frame, poses, rec, rocks, thrown, died, refusals });
}
const from = Number(process.env['RV_FROM'] ?? 0), to = Number(process.env['RV_TO'] ?? 10);
test('honest', async () => { for (let s = from; s < to; s++) { try { await run(s, s % 2 === 1); } catch (e) { say({ seed: s, error: String((e as Error).stack).slice(0, 600) }); } } }, 3_000_000);
