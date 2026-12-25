/* @vitest-environment node */
import { appendFileSync } from 'node:fs';
import process from 'node:process';
import { expect, it as test } from 'vitest';
import { RNGService } from '../../server/core/RNGService';
import { hullRadiusForKit } from '../../shared/shipKits';
import {
  actor, closeTo, flyTogether, gap, latestFrame, type PredictingClient as PC, PredictingClient, rockIn, testWorld, thrustX, hold,
} from './server.helpers';

const FIELD = { x: -9_000, y: 9_000 };
const OUT = process.env['ZZ_OUT'] ?? '/dev/null';
const FROM = Number(process.env['ZZ_FROM'] ?? 1);
const TO = Number(process.env['ZZ_TO'] ?? 3);
const MODE = process.env['ZZ_MODE'] ?? 'link'; // clean | link | stall | slow
const R = Number(process.env['ZZ_SIZE'] ?? 58);

interface S { v: number; tick: number; x: number; y: number; at: number; near: number; blow: number; pred: boolean; newest: number }
const at = (t: S[], tick: number): S | undefined => {
  for (let i = 1; i < t.length; i++) {
    const a = t[i - 1] as S; const b = t[i] as S;
    if (a.tick <= tick && b.tick >= tick) {
      if (b.tick - a.tick > 8) return undefined;
      const u = b.tick === a.tick ? 0 : (tick - a.tick) / (b.tick - a.tick);
      return { ...b, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
    }
  }
  return undefined;
};

for (let seed = FROM; seed <= TO; seed++) {
  test(`ram ${MODE} ${seed}`, async () => {
    const PRESS = Number(process.env['ZZ_PRESS'] ?? (seed * 13) % 41);
    const reach = hullRadiusForKit('hauler') + R;
    const boulder = { x: FIELD.x + 150 + reach, y: FIELD.y + ((seed * 7) % 21) - 10 };
    const world = await testWorld({
      seed: 47,
      scene: {
        pilots: [
          { name: 'Vega', kit: 'hauler', at: FIELD },
          { name: 'Orion', kit: 'scout', at: { x: FIELD.x + 120, y: FIELD.y + 260 } },
          { name: 'Lyra', kit: 'hauler', at: { x: FIELD.x + 120, y: FIELD.y - (seed % 4 ? 260 : 700) } },
        ],
        rocks: [{ id: 'boulder', material: 'metal', size: R, at: boulder }],
        joinProtection: false,
      },
    });
    const clients: PC[] = [];
    for (const [i, name] of ['Vega', 'Orion', 'Lyra'].entries()) {
      const p = world.pilot(name);
      clients.push(new PredictingClient(p, await p.frame(), 9, MODE === 'clean' ? undefined : { seed: seed * 10 + i, jitter: 1.8, loss: 0.02, hold: 24 }));
    }
    const [vega] = clients as [PC, PC, PC];
    let wall = 0; let near = -1; let blow = -1; let felt = 0; const tracks = clients.map(() => [] as S[]);
    const jumps = clients.map(() => 0);
    // What a pilot sees: how far the drawn rock moved this frame past the most its own speed explains.
    const steps = clients.map(() => 0); const stepRows: string[] = []; const back = clients.map(() => 0);
    clients.forEach((c, i) => {
      const present = c.rocks.present.bind(c.rocks);
      c.rocks.present = () => {
        present();
        const r = c.roid('boulder');
        if (!r) return;
        if (c === vega && gap(r.position, c.ship.position) < reach + 40) near = wall;
        if (c === vega) { const f = c.diagnostics.report().localContacts; if (f > felt) { felt = f; blow = wall; } }
        const tr = tracks[i] as S[];
        const last = tr.at(-1);
        const tick = c.drawnTick(r);
        if (last) {
          const moved = Math.hypot(r.position.x - last.x, r.position.y - last.y);
          const extra = moved - Math.max(Math.hypot(r.velocity.x, r.velocity.y), last.v);
          steps[i] = Math.max(steps[i] as number, extra);
          if (r.position.x < last.x) back[i] = Math.max(back[i] as number, last.x - r.position.x);
          if (extra > 4.2 || process.env['ZZ_STEPS'] === String(i)) stepRows.push(`s${seed} ${'VOL'[i]} w${wall} tick ${last.tick.toFixed(1)}>${tick.toFixed(1)} x ${last.x.toFixed(1)}>${r.position.x.toFixed(1)} v ${last.v.toFixed(2)}>${Math.hypot(r.velocity.x, r.velocity.y).toFixed(2)} ${last.pred ? 'P' : 'i'}${c.predicts(r) ? 'P' : 'i'} new ${last.newest}>${c.clock.newestSnapshotTick()} extra ${extra.toFixed(1)}`);
        }
        if (last && last.at >= wall - 60) {
          jumps[i] = Math.max(jumps[i] as number, Math.hypot(r.position.x - last.x - r.velocity.x * (tick - last.tick), r.position.y - last.y - r.velocity.y * (tick - last.tick)));
        }
        tr.push({ v: Math.hypot(r.velocity.x, r.velocity.y), tick, x: r.position.x, y: r.position.y, at: wall, near, blow, pred: c.predicts(r), newest: c.clock.newestSnapshotTick() });
      };
    });
    const rng = new RNGService(seed * 977);
    const busy = clients.map(() => ({ until: 0 }));
    let hit = 0; let serverHit = -1; const ackLog: string[] = []; let lastV = '';
    const server: { tick: number; x: number; y: number }[] = [];
    await flyTogether(world, clients, 420, (c, frame) => {
      wall = frame;
      const i = clients.indexOf(c);
      const b = busy[i] as { until: number };
      if (MODE === 'stall' && frame >= b.until) {
        // Now and then a page hangs for 100 to 500 ms.
        if (rng.random() < 1 / 60) { const n = 6 + Math.floor(rng.random() * 25); c.labour(n, 1); b.until = frame + n; } else { c.labour(1); b.until = frame + 1; }
      } else if (MODE === 'slow') {
        // The harness's own Macs: each paint takes 100 ms for a watcher and 200 to 330 for the rammer.
        c.labour(i === 0 ? 20 : 7, i === 0 ? 20 : 7);
      }
      if (c !== vega) return hold;
      if (hit === 0 && c.diagnostics.report().localContacts > 0) hit = frame;
      if (frame < 60) return hold;
      return hit === 0 || frame < hit + PRESS ? thrustX(1) : closeTo(FIELD);
    }, (frame) => {
      const r = world.engine.asteroidManager.getAsteroid('boulder');
      if (r) { const v = `${r.velocity.x.toFixed(3)}`; if (serverHit >= 0 && Math.abs(Number(v) - Number(lastV)) > 0.05) ackLog.push(`f${frame}:${lastV}>${v}`); lastV = v; if (serverHit < 0 && Math.hypot(r.velocity.x, r.velocity.y) > 0.1) serverHit = frame; server.push({ tick: world.engine.getSimulationClock().gameTime, x: r.position.x, y: r.position.y }); }
    });
    if (process.env['ZZ_TRACE']) {
      const lines: string[] = [];
      const t0 = Math.ceil(Math.max(...tracks.map((t) => t[0]?.tick ?? 0)));
      for (let tick = t0 + 140; tick < t0 + 330; tick += 3) {
        const p = tracks.map((t) => at(t, tick)); if (p.some((q) => !q)) continue; const q = p as [S, S, S];
        const s = server.find((e) => e.tick === tick); const sp = Math.max(gap(q[0], q[1]), gap(q[0], q[2]), gap(q[1], q[2]));
        lines.push(`${tick} sp ${sp.toFixed(1)} | ` + q.map((e, i) => `${'VOL'[i]}${e.pred ? 'P' : 'i'} off ${s ? gap(e, s).toFixed(1) : '?'} w${e.at} new${e.newest - tick}`).join(' | ') + ` | blow w${q[0].blow} near w${q[0].near}`);
      }
      appendFileSync(process.env['ZZ_TRACE'] as string, `seed ${seed} blowsServer ${JSON.stringify(ackLog)}\n${lines.join('\n')}\n`);
    }
    const lo = Math.ceil(Math.max(...tracks.map((t) => t[0]?.tick ?? 0)));
    const hi = Math.floor(Math.min(...tracks.map((t) => t.at(-1)?.tick ?? 0)));
    let worst = 0; let past = 0; let lastApart = 0; let sinceBlow = 0; let ticksPast = 0; let apartTicks = 0; let row: unknown; const heard = clients.map(() => -1);
    for (let tick = lo; tick <= hi; tick++) {
      const p = tracks.map((t) => at(t, tick));
      if (p.some((q) => !q)) continue;
      const q = p as [S, S, S];
      let sp = 0; for (const a of q) for (const b of q) sp = Math.max(sp, gap(a, b));
      const n = q[0].near < 0 ? 0 : q[0].at - q[0].near;
      worst = Math.max(worst, sp);
      if (sp > 8) { apartTicks++; if (q[0].blow >= 0) sinceBlow = Math.max(sinceBlow, q[0].at - q[0].blow); lastApart = Math.max(lastApart, n); if (n > 60) { ticksPast++; if (sp > past) { past = sp; const s = server.find((e) => e.tick === tick); row = { tick, n, p: q.map((e) => [Math.round(e.x * 10) / 10, e.pred, tick - e.newest]), s: s && Math.round(s.x * 10) / 10 }; } } }
    }
    tracks.forEach((t, i) => { heard[i] = t.find((s) => s.at > hit && Math.hypot(s.x - boulder.x, s.y - boulder.y) > 1)?.at ?? -1; });
    const ages = tracks.map((t) => Math.max(...t.filter((s) => s.at > 60).map((s) => Math.round((s.tick - s.newest)))));
    const row2 = { seed, mode: MODE, hit, serverHit, heard, lastApartMs: Math.round((lastApart * 1000) / 60), sinceBlowMs: Math.round((sinceBlow * 1000) / 60), worst: +worst.toFixed(1), past: +past.toFixed(1), ticksPast, apartTicks, ages, jumps: jumps.map((j) => +j.toFixed(1)), steps: steps.map((j) => +j.toFixed(1)), back: back.map((j) => +j.toFixed(1)), epochs: clients.map((c) => c.epochs.size), snaps: clients.map((c) => c.diagnostics.report().rockSnaps), moved: Math.round(gap(rockIn(latestFrame(vega.pilot), 'boulder').position, boulder)), row };
    appendFileSync(OUT, `${JSON.stringify(row2)}\n`);
    if (process.env['ZZ_STEPLOG'] && stepRows.length) appendFileSync(process.env['ZZ_STEPLOG'] as string, `${stepRows.join('\n')}\n`);
    expect(hit).toBeGreaterThan(0);
    expect(actor(latestFrame(vega.pilot), vega.pilot.id)).toBeDefined();
  });
}
