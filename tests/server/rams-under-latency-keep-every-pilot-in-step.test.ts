/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { SHIP } from '../../shared/constants/gameplay';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { Velocity } from '../../shared-types';
import type { Ship } from '../../src/entities/ship/Ship';
import {
  actor,
  cruise,
  flyTogether,
  gap,
  hold,
  latestFrame,
  PredictedAgainstServer,
  PredictingClient,
  rockIn,
  rockSpread,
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

test('A pilot pressed against a rock can steer away at once, and the shove never starts their flight over', async () => {
  const wall = { x: FIELD.x + hullRadiusForKit('scout') + 60 + 20, y: FIELD.y };
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [{ id: 'wall', material: 'metal', size: 60, at: wall }],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);

  // Three seconds of full thrust into the rock: a ram, then the hull held against it.
  const PRESS_FRAMES = 180;
  await flyTogether(world, [client], PRESS_FRAMES, () => thrustX(1));
  const pressed = latestFrame(scout);
  const pressedAt = actor(pressed, scout.id).position;
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(60);
  // The server held the hull against the rock without taking it over: one epoch, still free,
  // and the rock moved under the shove.
  expect(client.epochs).toEqual(new Set([actor(pressed, scout.id).playerMotion?.epoch]));
  expect(actor(pressed, scout.id).playerMotion?.mode).toBe('free');
  expect(rockIn(pressed, 'wall').position.x).toBeGreaterThan(wall.x + 5);
  expect(gap(pressedAt, rockIn(pressed, 'wall').position)).toBeLessThan(
    hullRadiusForKit('scout') + 60 + 4
  );

  // The pilot turns away. The server reads the first pose a trip later and follows it at once:
  // within that trip, a frame back and a dozen frames of flight, the hull is clear of the rock.
  const AWAY_FRAMES = 2 * ONE_WAY_FRAMES + 2 + 12;
  await flyTogether(world, [client], AWAY_FRAMES, () => thrustX(-1));
  const away = latestFrame(scout);
  const awayAt = actor(away, scout.id).position;
  expect(client.epochs.size).toBe(1);
  expect(actor(away, scout.id).playerMotion?.mode).toBe('free');
  expect(pressedAt.x - awayAt.x).toBeGreaterThan(5);
  expect(gap(awayAt, rockIn(away, 'wall').position)).toBeGreaterThan(
    hullRadiusForKit('scout') + 60 + 5
  );
});

test('A pilot who rams a rock cannot claim to bounce off it faster than the rock throws them', async () => {
  const boulder = { x: FIELD.x + hullRadiusForKit('scout') + 40 + 6, y: FIELD.y };
  const world = await testWorld({
    seed: 22,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [{ id: 'boulder', material: 'metal', size: 40, at: boulder }],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), 0);
  // Fly at the boulder until the hull bounces off it.
  let frames = 0;
  while (client.diagnostics.report().localContacts === 0) {
    frames += 1;
    expect(frames).toBeLessThan(60);
    await flyTogether(world, [client], 1, () => thrustX(1));
  }
  await flyTogether(world, [client], 1, () => hold);
  const honest = await scout.frame();
  const motion = actor(honest, scout.id).playerMotion;
  expect(motion?.mode).toBe('free');

  // A pose that says the bounce threw the hull back at four times its cruise is refused: the
  // server puts the hull back where it last accepted it and opens a new epoch.
  const claimed: Velocity = { x: -4 * SHIP.MAX_VELOCITY, y: 0 };
  const at = actor(honest, scout.id).position;
  scout.send('update', {
    id: scout.id,
    motionEpoch: motion?.epoch,
    motionSequence: (motion?.ack ?? 0) + 1,
    position: { x: at.x + claimed.x, y: at.y },
    velocity: claimed,
    angle: 0,
    thrusting: false,
  });
  const corrected = actor(await scout.frame(), scout.id);
  expect(corrected.position).toEqual(at);
  expect(corrected.playerMotion).toMatchObject({
    mode: 'handoff',
    epoch: (motion?.epoch ?? 0) + 1,
  });
});

test('A pilot who grazes a rock cannot claim the graze threw them faster than they were flying', async () => {
  const touching = hullRadiusForKit('scout') + 40;
  const boulder = { x: FIELD.x + touching + 30, y: FIELD.y };
  const world = await testWorld({
    seed: 24,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [{ id: 'boulder', material: 'metal', size: 40, at: boulder }],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), 0);
  // Fly honestly at the boulder until the next two ticks of cruise would come near it.
  let frames = 0;
  const speed = (): number => Math.hypot(client.ship.velocity.x, client.ship.velocity.y);
  while (gap(client.ship.position, boulder) - touching > 3 * Math.max(SHIP.MAX_VELOCITY, speed())) {
    frames += 1;
    expect(frames).toBeLessThan(120);
    await flyTogether(world, [client], 1, () => thrustX(1));
  }
  await flyTogether(world, [client], 1, () => hold);
  const honest = await scout.frame();
  const motion = actor(honest, scout.id).playerMotion;
  const at = actor(honest, scout.id).position;
  const honestSpeed = Math.hypot(
    actor(honest, scout.id).velocity.x,
    actor(honest, scout.id).velocity.y
  );
  expect(motion?.mode).toBe('free');
  expect(client.diagnostics.report().localContacts).toBe(0);

  // The next pose sits a pixel inside the boulder and says the hull glances off it sideways at
  // four times its cruise, barely closing on the rock. Only the velocity the server accepted
  // before the pose decides how fast the graze may throw the hull, so the pose is refused: the
  // hull goes back where the server last accepted it under a new epoch, no faster than it was
  // honestly flying.
  const claimed: Velocity = { x: 0.5, y: -4 * SHIP.MAX_VELOCITY };
  scout.send('update', {
    id: scout.id,
    motionEpoch: motion?.epoch,
    motionSequence: (motion?.ack ?? 0) + 1,
    position: { x: boulder.x - touching + 1, y: at.y },
    velocity: claimed,
    angle: 0,
    thrusting: false,
  });
  const refused = await scout.frame();
  expect(actor(refused, scout.id).position).toEqual(at);
  expect(actor(refused, scout.id).playerMotion).toMatchObject({
    mode: 'handoff',
    epoch: (motion?.epoch ?? 0) + 1,
  });
  const velocity = actor(refused, scout.id).velocity;
  expect(Math.hypot(velocity.x, velocity.y)).toBeLessThanOrEqual(honestSpeed + 1e-9);
});

test('A Hauler pilot can shove a rock into another and past a parked crewmate, and all three pilots draw both rocks in one place', async () => {
  const world = await testWorld({
    seed: 31,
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
    clients.push(new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES));
  }
  const [rammer, parked, far] = clients;
  if (!(rammer && parked && far)) {
    throw new Error('A client did not start');
  }
  const ids = ['boulder', 'cobble'];
  const ledger = new PredictedAgainstServer(alice, rammer, ids);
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
  // Thrust at the boulder and keep thrusting for two and a half seconds, then brake and wait a
  // second and a half: Alice's last contact reaches the server a trip later, the others a frame
  // and a second trip after that, they draw it 100 ms behind, and a correction eases over
  // about 150 ms.
  const SHOVE_FRAMES = 150;
  const SETTLE_FRAMES = 90;
  await flyTogether(
    world,
    clients,
    SHOVE_FRAMES + SETTLE_FRAMES,
    (client, frame) => (client !== rammer ? hold : frame < SHOVE_FRAMES ? shove : hold),
    () => ledger.record()
  );

  // The boulder really was shoved by many contacts, it knocked the cobble on its way, and Bob's
  // hull met it too.
  const settled = await alice.frame();
  expect(rockIn(settled, 'boulder').position.x).toBeGreaterThan(FIELD.x + 200);
  expect(
    gap(rockIn(settled, 'cobble').position, { x: FIELD.x + 215, y: FIELD.y + 40 })
  ).toBeGreaterThan(20);

  // Throughout, Alice draws both rocks where the server puts them on the tick she draws them at,
  // though her contacts reach the server a trip later, the rocks' contact with each other is the
  // server's, and Bob's hull meets the boulder on the server before any frame tells her.
  for (const id of ids) {
    const { worst, compared } = ledger.worst(id);
    expect(compared, id).toBeGreaterThan(SHOVE_FRAMES / 2);
    expect(worst, id).toBeLessThan(ROCK_AGREEMENT_PX);
  }
  expect(rammer.diagnostics.report().localContacts).toBeGreaterThan(5);
  expect(parked.diagnostics.report().localContacts).toBeGreaterThan(5);

  // A hull's own contact changes a rock's velocity and spin, never its position: the server
  // repeats the contact without pushing the rock.
  for (const client of clients) {
    expect(client.contactPushPx, client.pilot.name).toBe(0);
    expect(client.epochs.size, client.pilot.name).toBe(1);
  }

  // Once the shove has reached everyone, all three draw both rocks in one place: Alice and Bob
  // predicting them, Carol from frames, each carried to one tick. The whole scene plays under
  // the 300 frames an inhabited world waits before the AI Worker arrives, so no worker flies
  // through it.
  let settledSpread = 0;
  await flyTogether(
    world,
    clients,
    50,
    () => hold,
    () => {
      for (const id of ids) {
        settledSpread = Math.max(settledSpread, rockSpread(clients, id));
      }
    }
  );
  expect(settledSpread).toBeLessThan(ROCK_AGREEMENT_PX);
  expect(latestFrame(alice).state.entities.map((entity) => entity.id)).toEqual(
    expect.not.arrayContaining(['bot-1'])
  );
  for (const id of ids) {
    expect(
      clients.map((client) => {
        const roid = client.roid(id);
        return roid !== undefined && client.predicts(roid);
      }),
      id
    ).toEqual([true, true, false]);
  }
  for (const client of clients) {
    expect(client.diagnostics.report().rockSnaps, client.pilot.name).toBe(0);
  }
});

test('A rock drifting past a pilot is drawn where a distant crewmate draws it, as it comes near and as it leaves', async () => {
  // The rock drifts across Alice's bow, close enough that her browser starts predicting it
  // and later lets it go, while Bob, far off, draws it from frames all along.
  const world = await testWorld({
    seed: 24,
    scene: {
      pilots: [
        { name: 'Alice', kit: 'scout', at: FIELD },
        { name: 'Bob', kit: 'scout', at: { x: FIELD.x + 1_300, y: FIELD.y } },
      ],
      rocks: [
        {
          id: 'drifter',
          material: 'ice',
          size: 30,
          at: { x: FIELD.x + 300, y: FIELD.y - 300 },
          velocity: { x: 0, y: 1.2 },
        },
      ],
      joinProtection: false,
    },
  });
  const [alice, bob] = ['Alice', 'Bob'].map((name) => world.pilot(name));
  if (!(alice && bob)) {
    throw new Error('A pilot did not join');
  }
  const clients = [
    new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES),
    new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES),
  ];
  const [near, far] = clients;
  if (!(near && far)) {
    throw new Error('A client did not start');
  }
  // Both browsers first hear the rock and build up a timeline: two trips and the delay.
  await flyTogether(world, clients, 4 * ONE_WAY_FRAMES, () => hold);
  // Alice nudges toward the rock's path and stops; the rock crosses her bow and drifts on.
  const modes: boolean[] = [];
  let farPredicted = false;
  let spread = 0;
  await flyTogether(
    world,
    clients,
    540,
    (client, frame) => (client === near && frame < 40 ? thrustX(1) : hold),
    () => {
      const roid = near.roid('drifter');
      if (!roid) {
        throw new Error('Alice never heard of the rock');
      }
      const predicted = near.predicts(roid);
      if (modes.at(-1) !== predicted) {
        modes.push(predicted);
      }
      const seenFar = far.roid('drifter');
      farPredicted ||= seenFar !== undefined && far.predicts(seenFar);
      spread = Math.max(spread, rockSpread(clients, 'drifter'));
    }
  );
  // Alice predicted the rock while it was near and drew it from frames before and after.
  expect(modes).toEqual([false, true, false]);
  expect(near.diagnostics.report().localContacts).toBe(0);
  expect(farPredicted).toBe(false);
  expect(spread).toBeLessThan(ROCK_AGREEMENT_PX);
});

test('A crewmate whose frames stall for a second draws a drifting rock where everyone else does, through the stall and after it', async () => {
  // Neither pilot comes near the rock, so both draw it from frames, 100 ms behind the newest.
  const world = await testWorld({
    seed: 25,
    scene: {
      pilots: [
        { name: 'Alice', kit: 'scout', at: FIELD },
        { name: 'Bob', kit: 'scout', at: { x: FIELD.x + 1_300, y: FIELD.y } },
      ],
      rocks: [
        {
          id: 'drifter',
          material: 'ice',
          size: 30,
          at: { x: FIELD.x + 650, y: FIELD.y - 300 },
          velocity: { x: 0, y: 1.2 },
        },
      ],
      joinProtection: false,
    },
  });
  const [alice, bob] = ['Alice', 'Bob'].map((name) => world.pilot(name));
  if (!(alice && bob)) {
    throw new Error('A pilot did not join');
  }
  const clients = [
    new PredictingClient(alice, await alice.frame(), ONE_WAY_FRAMES),
    new PredictingClient(bob, await bob.frame(), ONE_WAY_FRAMES),
  ];
  const [steady, stalled] = clients;
  if (!(steady && stalled)) {
    throw new Error('A client did not start');
  }
  await flyTogether(world, clients, 4 * ONE_WAY_FRAMES, () => hold);
  // Bob's connection holds every frame for a second, as a lost segment's retransmit does at
  // 150 ms each way, so he draws the rock well past the newest frame he has; then the held
  // frames arrive together and he plays on.
  const STALL_FRAMES = 60;
  stalled.stall(STALL_FRAMES);
  let spread = 0;
  let coasted = 0;
  await flyTogether(
    world,
    clients,
    STALL_FRAMES + 4 * ONE_WAY_FRAMES,
    () => hold,
    () => {
      const roid = stalled.roid('drifter');
      if (!roid) {
        throw new Error('Bob never heard of the rock');
      }
      expect(stalled.predicts(roid)).toBe(false);
      coasted = Math.max(coasted, stalled.drawnTick(roid) - stalled.clock.newestSnapshotTick());
      spread = Math.max(spread, rockSpread(clients, 'drifter'));
    }
  );
  expect(spread).toBeLessThan(1);
  expect(coasted).toBeGreaterThan(STALL_FRAMES - 2 * ONE_WAY_FRAMES);
  expect(stalled.diagnostics.report().rockSnaps).toBe(0);
});
