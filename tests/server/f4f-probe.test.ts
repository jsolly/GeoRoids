/* @vitest-environment node */
import { appendFileSync } from 'node:fs';
import { it as test } from 'vitest';
import { cruise, flyTogether, gap, headingTo, PredictingClient, testWorld } from './server.helpers';
const FIELD = { x: -9_000, y: 9_000 };
(globalThis as any).F4F = process.env['F4F'] === '1';
const env = process.env as Record<string, string | undefined>;
const OUT = env['OUT']!;
const rng = (s: number) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const MAT = env['MAT'] ?? 'metal';
const MATS = ['metal', 'rubble', 'ice', 'crystal'];
const FRAMES = Number(env['FRAMES'] ?? 900);
for (let seed = Number(env['FROM'] ?? 1); seed <= Number(env['TO'] ?? 10); seed++)
  test(`probe ${seed}`, async () => {
    const r = rng(seed * 977);
    const rocks = Array.from({ length: Number(env['N'] ?? 10) }, (_, i) => {
      const a = (i / 10) * Math.PI * 2;
      const d = 170 + r() * 160;
      return { id: `r${i}`, material: (MAT === 'mix' ? MATS[i % 4] : MAT) as 'metal', size: 20 + r() * 25, at: { x: FIELD.x + Math.cos(a) * d, y: FIELD.y + Math.sin(a) * d }, velocity: { x: (r() - 0.5) * 0.8, y: (r() - 0.5) * 0.8 } };
    });
    const world = await testWorld({ seed, scene: { pilots: [{ name: 'Alice', kit: 'scout', at: FIELD }, { name: 'Bob', kit: 'hauler', at: { x: FIELD.x + 60, y: FIELD.y + 60 } }], rocks, joinProtection: false } });
    const clients: PredictingClient[] = [];
    for (const n of ['Alice', 'Bob']) { const p = world.pilot(n); clients.push(new PredictingClient(p, await p.frame(), 9)); }
    const pm = world.engine.playerMotion; const orig = pm.acceptFreePose.bind(pm);
    let poses = 0;
    const cp = (pm as any).contacts; const oprobe = cp.probe;
    if (env['WHY']) cp.probe = (a: any, pose: any, inc: any, tick: any, behind: any) => {
      const got = oprobe(a, pose, inc, tick, behind);
      if (pose.bounced?.length && !got) {
        const now = world.engine.getDiagnostics().gameTime; const am = world.engine.asteroidManager;
        const say = pose.bounced.map((id: string) => { const k = am.getAsteroid(id); const ps = (am.pasts as any).pasts.get(id) ?? [];
          const rad = a.kitId === 'scout' ? 15 : 20;
          const g = (o: any, t: number, sz: number) => (Math.hypot(o.position.x + o.velocity.x * t - pose.position.x, o.position.y + o.velocity.y * t - pose.position.y) - sz).toFixed(1);
          const c = clients.find((q) => q.pilot.id === a.id)!; 
          return `${id} ${k ? `live born=${k.fragment ? k.fragment.expiresAt - 300 : '-'} gap=${g(k, tick - now, k.size)} v=${Math.hypot(k.velocity.x, k.velocity.y).toFixed(2)}` : 'GONE'} pasts=[${ps.map((q: any) => `${q.frame}${q.struckBy ? 'by' + q.struckBy : ''}:${g(q, tick - q.frame, q.rock.size)}`)}]`; });
        appendFileSync(OUT, `  uncorroborated seed ${seed} ${a.id} now=${now} tick=${tick} seq=${pose.sequence} v=${Math.hypot(pose.velocity.x, pose.velocity.y).toFixed(3)} was=${Math.hypot(inc.x, inc.y).toFixed(3)} ${say.join(' ; ')}\n`);
      }
      return got;
    };
    const lims = clients.map(() => new Map<string, string>()); const hist = clients.map(() => [] as string[]);
    if (env['WHY']) clients.forEach((c, i) => { const rec = (c as any).reconciliation; const ob = rec.buildPose.bind(rec);
      rec.buildPose = (ship: any, b: any) => { const out = ob(ship, b); if (out) lims[i]!.set(`${out.motionEpoch}:${out.motionSequence}`, `${ship.throwSpeed.toFixed(3)}/${ship.overspeed.toFixed(3)}`); return out; }; });
    pm.acceptFreePose = (ws, pose, now) => {
      const ci = clients.findIndex((c) => world.engine.getPlayer(c.pilot.id)?.ws === ws);
      const sess = (pm as any).sessions.get(clients[ci]!.pilot.id); const kb = sess.knockback; const kbs = kb ? (kb.speed * 0.96 ** Math.max(0, kb.steps + 1)).toFixed(3) : '-';
      const vb = { ...sess.actor.velocity };
      const before = clients.map((c) => world.engine.getPlayer(c.pilot.id)).find((e) => e?.ws === ws)!;
      const at = { ...before.position }, v = { ...before.velocity };
      const out = orig(ws, pose, now); poses++;
      if (env['WHY']) { const a = sess.knockback; hist[ci]!.push(`    now=${world.engine.getDiagnostics().gameTime} tick=${pose.tick} seq=${pose.sequence} in=${Math.hypot(vb.x, vb.y).toFixed(3)} v=${Math.hypot(pose.velocity.x, pose.velocity.y).toFixed(3)} clientLimAfter=${lims[ci]!.get(`${pose.epoch}:${pose.sequence}`)} serverKb=${kbs} after=${a ? `${a.speed.toFixed(3)}/${a.steps}` : '-'} b=${pose.bounced ?? ''} kicked=${pose.kicked ?? 0} ${out.ok ? '' : 'REFUSED'}`);
        if (!out.ok && !out.superseded) { appendFileSync(OUT, `${hist[ci]!.slice(-Number(env['BACK'] ?? 25)).join('\n')}\n`); } }
      if (!out.ok && !out.superseded) {
        const tick = world.engine.getDiagnostics().gameTime;
        const near = world.engine.asteroidManager.getAllAsteroids().filter((k) => (pose.bounced ?? []).includes(k.id) || gap(k.position, pose.position) < k.size + 40)
          .map((k) => `${k.id}${(pose.bounced ?? []).includes(k.id) ? '*' : ''} s${k.size.toFixed(0)} gap=${(gap(k.position, pose.position) - k.size).toFixed(1)} v=${Math.hypot(k.velocity.x, k.velocity.y).toFixed(2)}`);
        const e = out.envelope;
        appendFileSync(OUT, `seed ${seed} ${before.id} tick=${tick} pose=${pose.tick} ep=${pose.epoch} seq=${pose.sequence} ${out.error.slice(0, 40)} ${e ? `${e.check} v=${e.velocity.toFixed(3)} lim=${e.speed.toFixed(3)} d=${e.displacement.toFixed(2)} credit=${e.credit.toFixed(0)} steps=${e.flownSteps} ca=${e.contactAllowance.toFixed(3)} ka=${e.kickAllowance.toFixed(3)}` : JSON.stringify(out.contour)} was=${Math.hypot(v.x, v.y).toFixed(3)} b=${JSON.stringify(pose.bounced ?? [])} at=${at.x.toFixed(0)},${at.y.toFixed(0)} | bob=${world.engine.getPlayer(clients[1]!.pilot.id)?.harpoonTargetId ?? '-'} ${near.join('; ')}\n`);
      }
      return out;
    };
    const mode = seed % 3; if (mode) for (const c of clients) c.labour(4 + Math.floor(r() * 14), mode === 1 ? 0 : 3 + Math.floor(r() * 8));
    const targets = clients.map(() => 0);
    const shots = env['FIRE'] === '1';
    await flyTogether(world, clients, FRAMES, (c, f) => {
      const i = clients.indexOf(c);
      if (f % 70 === i * 35) targets[i] = Math.floor(r() * rocks.length);
      if (r() < 0.01) c.losePose(18 + Math.floor(r() * 24));
      if (r() < 0.001) c.losePose(70);
      if (r() < Number(env['LONG'] ?? 0)) c.losePose(60 + Math.floor(r() * 100));
      if (r() < 0.02) c.stall(18 + Math.floor(r() * 24));
      if (shots && f % 12 === 0) c.fire();
      if (env['TOW'] === '1' && i === 1 && f % 45 === 10) world.pilot('Bob').send('useAbility');
      const roid = c.roid(`r${targets[i]}`);
      return roid ? cruise(headingTo(c.ship.position, roid.position)) : cruise(r() * 6);
    });
    appendFileSync(OUT, `done ${seed} poses=${poses} epochs=${clients.map((c) => c.epochs.size)} contacts=${clients.map((c) => c.diagnostics.report().localContacts)}\n`);
  }, 120_000);
