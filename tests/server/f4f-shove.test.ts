import { appendFileSync } from 'node:fs';
/* @vitest-environment node */
import { assert, expect, it as test } from 'vitest';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { driftRock } from '../../shared/physics/rockStep';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { Velocity } from '../../shared-types';
import type { Ship } from '../../src/entities/ship/Ship';
import {
  type AppliedFrame,
  actor,
  cruise,
  flyTogether,
  forgePoses,
  gap,
  hold,
  latestFrame,
  PredictedAgainstServer,
  PredictingClient,
  rockIn,
  rockSpread,
  serverTick,
  testWorld,
  thrustX,
} from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** One way, in frames: 150 ms each way, the worst latency the game is tuned for. */
const ONE_WAY_FRAMES = 9;
/**
 * How far apart two pilots may draw one rock at one server tick once a collision has reached
 * every pilot, in px: the tolerance the sync run judges each rock's worst tick against
 * (`.gauntlet/aaa-2-5d/harness/sync.mjs`, `ROCK_AGREEMENT_PX`).
 */
const ROCK_AGREEMENT_PX = 8;

for (let seed = Number(process.env['FROM']); seed <= Number(process.env['TO']); seed++)
  for (const OW of [0, 2, 5, 9])
    test(`sweep ${seed} ${OW}`, async () => {
  // The ground decides how hard Alice shoves and how often the boulder bumps Bob before it rests on
  // him, so the bounds below hold for this world, not for every one a crew may meet. Of seeds 21 to
  // 68 they hold on 8. On 33 the last bump comes too late for the scene to watch what follows it, on
  // 2 the boulder shatters on Alice's first ram, and on 5 the drawn rocks are still easing together,
  // over 8 px apart for up to 15 frames more. The gap itself is the trip of the news: flown on faster
  // connections, the 46 worlds whose boulder survives never part a rock on Alice’s or Bob’s screen
  // from the server’s by more than 1.1 px with no latency, 3.9 px at 33 ms or 10 px at 83 ms; at
  // the 150 ms flown here the widest is 20.3 px.
  const world = await testWorld({
    seed,
    scene: {
      pilots: [
        { name: 'Alice', kit: 'hauler', at: FIELD },
        { name: 'Bob', kit: 'scout', at: { x: FIELD.x + 300, y: FIELD.y + 6 } },
        { name: 'Carol', kit: 'hauler', at: { x: FIELD.x + 120, y: FIELD.y + 760 } },
      ],
      // Alice shoves the boulder; on its way it clips the cobble, then runs into Bob, who holds
      // his ship still and lets the boulder shove it aside.
      rocks: [
        { id: 'boulder', material: 'metal', size: 30, at: { x: FIELD.x + 130, y: FIELD.y + 6 } },
        { id: 'cobble', material: 'metal', size: 22, at: { x: FIELD.x + 215, y: FIELD.y + 40 } },
      ],
      joinProtection: false,
    },
  });
  const [alice, bob, carol] = ['Alice', 'Bob', 'Carol'].map((name) => world.pilot(name));
  if (!(alice && bob && carol)) {
    throw new Error('A pilot did not join');
  }
  const clients: PredictingClient[] = [];
  for (const pilot of [alice, bob, carol]) {
    clients.push(new PredictingClient(pilot, await pilot.frame(), OW));
  }
  const [rammer, parked, far] = clients;
  if (!(rammer && parked && far)) {
    throw new Error('A client did not start');
  }
  const ids = ['boulder', 'cobble'];
  const ledgers = [
    new PredictedAgainstServer(alice, rammer, ids),
    new PredictedAgainstServer(bob, parked, ids),
  ];
  // Alice eases up to the boulder at most of her flat-ground top speed, braking off any extra a
  // run along the contours gives, then leans on it at full thrust: a shove, not a ram.
  const easy = cruise(0, 0.8 * SHIP.MAX_VELOCITY);
  const shove = (hull: Ship) => {
    const boulder = rammer.roid('boulder');
    const leaning =
      boulder !== undefined &&
      gap(hull.position, boulder.position) < hullRadiusForKit('hauler') + boulder.r + 10;
    return leaning ? thrustX(1)(hull) : easy(hull);
  };
  // Alice thrusts at the boulder for two and a half seconds, then brakes. The whole scene plays
  // under the 300 frames an inhabited world waits before the AI Worker arrives, so no worker flies
  // through it.
  const SHOVE_FRAMES = 150;
  const spreads: { tick: number; widest: number }[] = [];
  // The tick of every contact each hull flown near the boulder made with it.
  const contacts = [rammer, parked].map((client) => ({ client, ticks: [] as number[], felt: 0 }));
  await flyTogether(
    world,
    clients,
    SHOVE_FRAMES + 140,
    (client, frame) => (client === rammer && frame < SHOVE_FRAMES ? shove : hold),
    () => {
      for (const ledger of ledgers) {
        ledger.record();
      }
      const { tick } = latestFrame(alice);
      for (const hull of contacts) {
        const felt = hull.client.diagnostics.report().localContacts;
        if (felt > hull.felt) {
          hull.felt = felt;
          hull.ticks.push(tick);
        }
      }
      if (clients.every((client) => ids.every((id) => client.roid(id)))) {
        spreads.push({ tick, widest: Math.max(...ids.map((id) => rockSpread(clients, id))) });
      }
    }
  );


  const [aliceLedger, bobLedger] = ledgers;
  const end = spreads.at(-1)?.tick ?? 0;
  const lastBlow = Math.max(...contacts.flatMap(({ ticks }) => ticks.filter((t, k) => (ticks[k + 1] ?? end) - t > OW)));
  const agreed = lastBlow + 2 * OW + 6;
  const w = (l: any, since = 0) => Math.max(...ids.map((id) => l.worst(id, since).worst));
  const after = spreads.filter(({ tick }) => tick >= agreed);
  const over = after.filter((s) => s.widest >= 8);
  const live = ids.every((id) => clients.every((c) => c.roid(id)));
  appendFileSync(process.env['OUT']!, JSON.stringify({ seed, OW, alice: w(aliceLedger), bob: w(bobLedger), spread: Math.max(...spreads.map((s) => s.widest)), overAll: spreads.filter((s) => s.widest >= 8).length, frames: spreads.length, after: after.length, afterWorst: Math.max(0, ...after.map((s) => s.widest)), afterOver: over.length, lastOver: over.length ? over.at(-1)!.tick - agreed : 0, felt: contacts.map((c) => c.felt), live }) + '\n');
}, 120_000);
