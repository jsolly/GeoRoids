/* @vitest-environment node */
import { test } from 'vitest';
import type { Steer } from './server.helpers';
import { cruise, face, flyTogether, headingTo, latestFrame, placeBoltTarget, PredictingClient, testWorld } from './server.helpers';
const [from, count] = (process.env['FUZZ'] ?? '1:4').split(':').map(Number) as [number, number];
const materials = ['ice', 'rubble', 'crystal', 'metal'] as const;
function rng(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
for (let seed = from; seed < from + count; seed++) {
  test(`seed ${seed}`, async () => {
    const r = rng(seed);
    const X = -9000, Y = 9000;
    const kits = ['scout', 'hauler', 'scout'] as const;
    const world = await testWorld({
      seed,
      scene: {
        pilots: [
          { name: 'Al', kit: kits[seed % 3]!, at: { x: X, y: Y } },
          { name: 'Bo', kit: kits[(seed + 1) % 3]!, at: { x: X + 200, y: Y + 60 } },
        ],
        rocks: Array.from({ length: 14 }, (_, i) => {
          const a = r() * Math.PI * 2, d = 140 + r() * 420, v = r() * 6, h = r() * Math.PI * 2;
          return { id: `r${i}`, material: materials[Math.floor(r() * 4)]!, size: 14 + r() * 40, at: { x: X + 100 + Math.cos(a) * d, y: Y + 30 + Math.sin(a) * d }, velocity: { x: Math.cos(h) * v, y: Math.sin(h) * v } };
        }),
        joinProtection: false,
      },
    });
    const clients: PredictingClient[] = [];
    for (const n of ['Al', 'Bo']) { const p = world.pilot(n); clients.push(new PredictingClient(p, await p.frame(), 5 + Math.floor(r() * 8))); }
    const steers = new Map<PredictingClient, { until: number; steer: Steer }>();
    let bounces = 0, dead = 0;
    for (let f = 0; f < 8 && !dead; f++) {
      const at = { x: X + 100 + (r() - 0.5) * 300, y: Y + 30 + (r() - 0.5) * 300 };
      placeBoltTarget(world, 'silk', at);
      await flyTogether(world, clients, 80, (client, frame) => {
        const now = f * 80 + frame;
        let s = steers.get(client);
        if (!s || s.until <= now) {
          const k = r();
          const roids = latestFrame(client.pilot).state.asteroids.filter((a) => Math.hypot(a.position.x - client.ship.position.x, a.position.y - client.ship.position.y) < 500);
          const t = roids[Math.floor(r() * roids.length)];
          const aim = t && k < 0.6 ? headingTo(client.ship.position, t.position) : k < 0.8 ? headingTo(client.ship.position, at) : r() * Math.PI * 2;
          s = { until: now + 10 + Math.floor(r() * 40), steer: r() < 0.2 ? face(aim) : cruise(aim) };
          steers.set(client, s);
          if (r() < 0.12) client.losePose(5 + Math.floor(r() * (r() < 0.3 ? 140 : 40)));
          if (r() < 0.08) client.stall(5 + Math.floor(r() * 30));
          if (r() < 0.04) client.pilot.send('useAbility');
        }
        if (now % 14 === (client === clients[0] ? 0 : 7) && r() < 0.5 && client.ship.health > 0) client.fire();
        return s.steer;
      }, () => { for (const c of clients) { const e = world.engine.getPlayer(c.pilot.id); if (!e) throw new Error('gone'); if (e.exploding || e.health <= 0) { dead += 1; } e.health = 100; } });
      const v = 3 + r() * 9, h = r() * Math.PI * 2, c = clients[Math.floor(r() * 2)]!.ship.position;
      world.addRock({ id: `n${f}`, material: materials[Math.floor(r() * 4)]!, size: 14 + r() * 26, at: { x: c.x - Math.cos(h) * Math.max(600, v * 60), y: c.y - Math.sin(h) * Math.max(600, v * 60) }, velocity: { x: Math.cos(h) * v, y: Math.sin(h) * v } });
      bounces = clients.reduce((n, c2) => n + c2.diagnostics.report().localContacts, 0);
    }
    process.stdout.write(`FUZZ seed ${seed} contacts ${bounces} dead ${dead} epochs ${clients.map((c) => c.epochs.size).join()}\n`);
  }, 120_000);
}
