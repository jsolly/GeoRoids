/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { IMPACT } from '../../shared/physics/impact';
import { TOW_SPRING } from '../../shared/physics/towSpring';
import type { Position, Velocity } from '../../shared-types';
import {
  actor,
  flyTogether,
  hold,
  latestFrame,
  PredictedAgainstServer,
  PredictingClient,
  reflectiveMetalRock,
  rockIn,
  testWorld,
  thrustX,
} from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** One way, in frames: 150 ms each way, the worst latency the game is tuned for. */
const ONE_WAY_FRAMES = 9;
/** Frames a fired tow line needs to reach a rock just ahead, with room to spare. */
const TOW_LINE_FLIGHT_FRAMES = 90;
/** How far a predicting pilot may draw a rock from where the server has it (`sync.mjs`). */
const ROCK_AGREEMENT_PX = 8;
const THRUST = SHIP.THRUST / GAME.FPS;
const CRUISE = 0.8 * SHIP.MAX_VELOCITY;

/** Full thrust along -y up to cruise, damping sideways drift: a hard 90° turn off an x run. */
const turnDown = (velocity: Velocity): void => {
  velocity.y = Math.max(-CRUISE, velocity.y - THRUST);
  velocity.x *= 0.9;
};

/** Thrust along -x, held at `speed`. */
function cruiseLeft(speed: number) {
  return (velocity: Velocity): void => {
    velocity.x = Math.max(-speed, velocity.x - THRUST);
    velocity.y *= 0.9;
  };
}

type TestWorld = Awaited<ReturnType<typeof testWorld>>;

/** Each Hauler picks the tow cable, faces +x (its nose) and fires the line at its rock. */
async function latchAhead(world: TestWorld, clients: readonly PredictingClient[]): Promise<void> {
  for (const client of clients) {
    client.pilot.send('setHaulerUtility', { utilityId: 'tow_cable' });
    await client.pilot.settle();
  }
  await flyTogether(world, clients, 2, () => hold);
  for (const client of clients) {
    client.pilot.send('useAbility');
    await client.pilot.settle();
  }
  await flyTogether(world, clients, TOW_LINE_FLIGHT_FRAMES, () => hold);
}

/**
 * Where the cargo hangs off the Hauler, in degrees from straight behind a hull flying -y: 0 is
 * dead astern, +90 off the hull's -x run, and below 0 swung past the line to the other side.
 */
function trailAngle(hull: Position, cargo: Position): number {
  return (Math.atan2(cargo.x - hull.x, cargo.y - hull.y) * 180) / Math.PI;
}

test('Cargo on a tow cable swings wide when its Hauler turns, overshoots the line astern and settles behind it', async () => {
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: FIELD }],
      rocks: [{ id: 'cargo', material: 'rubble', size: 25, at: { x: FIELD.x + 100, y: FIELD.y } }],
      joinProtection: false,
    },
  });
  const hauler = world.pilot('Hauler');
  const client = new PredictingClient(hauler, await hauler.frame(), 0);
  await latchAhead(world, [client]);
  // The hook bites slack out of the line: the cable takes hold with a tug every pilot hears.
  const attach = await hauler.towEvent('attach');
  expect(attach).toMatchObject({ hostId: hauler.id, cargoId: 'cargo' });
  expect(attach.tension).toBeGreaterThan(0);

  // Four seconds hauling along -x line the cargo up dead behind.
  await flyTogether(world, [client], 240, () => thrustX(-1));
  const lined = latestFrame(hauler);
  expect(trailAngle(actor(lined, hauler.id).position, rockIn(lined, 'cargo').position)).toBeCloseTo(
    90,
    0
  );

  // The Hauler turns hard to -y. The cargo keeps its -x momentum, swings past the line astern
  // to the far side, then the cable brings it back and it settles behind the hull.
  const angles: number[] = [];
  await flyTogether(
    world,
    [client],
    720,
    () => turnDown,
    () => {
      const frame = latestFrame(hauler);
      angles.push(trailAngle(actor(frame, hauler.id).position, rockIn(frame, 'cargo').position));
    }
  );
  const overshoot = Math.min(...angles);
  expect(overshoot).toBeLessThan(-8);
  const settled = angles.slice(-120);
  expect(Math.max(...settled.map(Math.abs))).toBeLessThan(3);
  expect(actor(latestFrame(hauler), hauler.id).towCable?.targetId).toBe('cargo');
  // The pilot's own browser flew the whole swing: one motion epoch, no correction.
  expect(client.epochs.size).toBe(1);
});

test('A heavy rock on the cable holds its Hauler back where a light one barely slows it', async () => {
  const heavyLane = { x: FIELD.x, y: FIELD.y + 600 };
  const world = await testWorld({
    seed: 32,
    scene: {
      pilots: [
        { name: 'Light', kit: 'hauler', at: FIELD },
        { name: 'Heavy', kit: 'hauler', at: heavyLane },
      ],
      rocks: [
        { id: 'ice', material: 'ice', size: 15, at: { x: FIELD.x + 100, y: FIELD.y } },
        { id: 'metal', material: 'metal', size: 70, at: { x: heavyLane.x + 140, y: heavyLane.y } },
      ],
      joinProtection: false,
    },
  });
  const [lightPilot, heavyPilot] = [world.pilot('Light'), world.pilot('Heavy')];
  const light = new PredictingClient(lightPilot, await lightPilot.frame(), 0);
  const heavy = new PredictingClient(heavyPilot, await heavyPilot.frame(), 0);
  await latchAhead(world, [light, heavy]);
  const start = latestFrame(lightPilot);
  expect(actor(start, lightPilot.id).towCable?.targetId).toBe('ice');
  expect(actor(start, heavyPilot.id).towCable?.targetId).toBe('metal');
  const lightFrom = actor(start, lightPilot.id).position.x;
  const heavyFrom = actor(start, heavyPilot.id).position.x;

  // Both pilots hold the same full thrust for five seconds from rest.
  await flyTogether(world, [light, heavy], 300, () => thrustX(-1));
  const end = latestFrame(lightPilot);
  const lightRun = lightFrom - actor(end, lightPilot.id).position.x;
  const heavyRun = heavyFrom - actor(end, heavyPilot.id).position.x;
  // The light ice rock costs its Hauler almost nothing; the metal one holds its Hauler back
  // while it gathers speed, and the cable never lets go.
  expect(lightRun).toBeGreaterThan(280);
  expect(lightRun - heavyRun).toBeGreaterThan(40);
  expect(actor(end, heavyPilot.id).towCable?.targetId).toBe('metal');
  expect(rockIn(end, 'metal').velocity.x).toBeLessThan(-0.9);
  // Each pilot's browser flew its own load without a correction.
  expect(light.epochs.size).toBe(1);
  expect(heavy.epochs.size).toBe(1);
});

test('A cable pulled past its cap snaps with an event every nearby pilot hears, while a Hauler that gives way is held', async () => {
  const rogueLane = { x: FIELD.x, y: FIELD.y + 600 };
  const world = await testWorld({
    seed: 43,
    scene: {
      pilots: [
        { name: 'Moored', kit: 'hauler', at: FIELD },
        { name: 'Rogue', kit: 'hauler', at: rogueLane },
        { name: 'Wingmate', kit: 'scout', at: { x: rogueLane.x, y: rogueLane.y + 300 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  // A pinball bumper never moves: a cable on one holds like a mooring line.
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('mooring', { x: FIELD.x + 100, y: FIELD.y })
  );
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('bollard', { x: rogueLane.x + 100, y: rogueLane.y })
  );
  const [mooredPilot, roguePilot, wingmate] = [
    world.pilot('Moored'),
    world.pilot('Rogue'),
    world.pilot('Wingmate'),
  ];
  const moored = new PredictingClient(mooredPilot, await mooredPilot.frame(), 0);
  const rogue = new PredictingClient(roguePilot, await roguePilot.frame(), 0);
  await latchAhead(world, [moored, rogue]);
  const latched = latestFrame(mooredPilot);
  expect(actor(latched, mooredPilot.id).towCable?.targetId).toBe('mooring');
  expect(actor(latched, roguePilot.id).towCable?.targetId).toBe('bollard');
  const mooredAt = actor(latched, mooredPilot.id).position.x;

  // Both pull away at full thrust. The moored pilot's browser flies the cable's pull, so the
  // line holds the hull in place. The rogue's browser throws its share of the load away, so its
  // hull runs on, the line stretches past its cap and snaps.
  await flyTogether(
    world,
    [moored, rogue],
    300,
    () => thrustX(-1),
    () => {
      rogue.ship.towPull.x = 0;
      rogue.ship.towPull.y = 0;
    }
  );
  const end = latestFrame(mooredPilot);
  expect(actor(end, mooredPilot.id).towCable?.targetId).toBe('mooring');
  expect(Math.abs(actor(end, mooredPilot.id).position.x - mooredAt)).toBeLessThan(5);
  expect(actor(end, roguePilot.id).towCable ?? null).toBeNull();
  expect(actor(end, roguePilot.id).harpoonTargetId ?? null).toBeNull();
  for (const pilot of [roguePilot, wingmate]) {
    const snap = await pilot.towEvent('snap');
    expect(snap).toMatchObject({ hostId: roguePilot.id, cargoId: 'bollard' });
    expect(snap.tension).toBeGreaterThan(TOW_SPRING.TENSION_CAP);
  }
  expect(
    mooredPilot.towEvents.filter(
      (event) => event.kind === 'snap' && event.hostId === mooredPilot.id
    )
  ).toEqual([]);
  expect(moored.epochs.size).toBe(1);
});

/**
 * Tows a metal rock along -x at `speed` and, once the Hauler has passed it, lets a loose rubble
 * rock drift into the cargo's lane: the cargo runs into it at the speed it was hauled.
 */
async function haulIntoLooseRock(seed: number, speed: number) {
  const world = await testWorld({
    seed,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: FIELD }],
      rocks: [{ id: 'cargo', material: 'metal', size: 40, at: { x: FIELD.x + 140, y: FIELD.y } }],
      joinProtection: false,
    },
  });
  const hauler = world.pilot('Hauler');
  const client = new PredictingClient(hauler, await hauler.frame(), 0);
  await latchAhead(world, [client]);
  // The loose rock lands where the hull has just passed, clear of it, with the cargo still astern.
  const loose = { x: FIELD.x - 300, y: FIELD.y };
  let frames = 0;
  while (actor(latestFrame(hauler), hauler.id).position.x > loose.x - 60) {
    frames += 1;
    expect(frames).toBeLessThan(2_000);
    await flyTogether(world, [client], 1, () => cruiseLeft(speed));
  }
  const before = latestFrame(hauler);
  expect(rockIn(before, 'cargo').position.x).toBeGreaterThan(loose.x + 60);
  world.addRock({ id: 'loose', material: 'rubble', size: 20, at: loose });
  await flyTogether(world, [client], 120, () => cruiseLeft(speed));
  return {
    hauler,
    after: latestFrame(hauler),
    hauledAt: Math.abs(rockIn(before, 'cargo').velocity.x),
  };
}

test('Cargo hauled fast into a loose rock smashes both with a big impact, and a slow nudge only bounces', async () => {
  const fast = await haulIntoLooseRock(41, CRUISE);
  expect(fast.hauledAt).toBeGreaterThan(1);
  const smash = fast.hauler.impacts.find((impact) => impact.kinds[0] === 'cargo');
  expect(smash?.smash).toBe(true);
  expect(smash?.impulse).toBeGreaterThanOrEqual(IMPACT.CARGO_SMASH_IMPULSE);
  const fastIds = fast.after.state.asteroids.map((row) => row.id);
  expect(fastIds).not.toContain('cargo');
  expect(fastIds).not.toContain('loose');
  expect(actor(fast.after, fast.hauler.id).towCable ?? null).toBeNull();

  const slow = await haulIntoLooseRock(42, 0.3);
  expect(slow.hauledAt).toBeLessThan(0.4);
  const nudge = slow.hauler.impacts.find((impact) => impact.kinds[0] === 'cargo');
  expect(nudge).toBeDefined();
  expect(nudge?.smash).toBeUndefined();
  expect(nudge?.impulse).toBeLessThan(IMPACT.CARGO_SMASH_IMPULSE);
  const slowIds = slow.after.state.asteroids.map((row) => row.id);
  expect(slowIds).toContain('cargo');
  expect(slowIds).toContain('loose');
  expect(actor(slow.after, slow.hauler.id).towCable?.targetId).toBe('cargo');
});

test('Under 150 ms each way and dropped segments, a towing pilot draws its swinging cargo where the server has it', async () => {
  const world = await testWorld({
    seed: 51,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: FIELD }],
      rocks: [{ id: 'cargo', material: 'rubble', size: 25, at: { x: FIELD.x + 100, y: FIELD.y } }],
      joinProtection: false,
    },
  });
  const hauler = world.pilot('Hauler');
  const client = new PredictingClient(hauler, await hauler.frame(), ONE_WAY_FRAMES);
  await latchAhead(world, [client]);
  expect(actor(latestFrame(hauler), hauler.id).towCable?.targetId).toBe('cargo');

  // Haul along -x, then turn hard so the cargo swings; three lost segments each hold the
  // incoming frames for a tenth of a second, as TCP does behind a loss.
  const ledger = new PredictedAgainstServer(hauler, client, ['cargo']);
  const HAUL_FRAMES = 240;
  const SWING_FRAMES = 360;
  const LOSSES = new Set([120, 300, 450]);
  await flyTogether(
    world,
    [client],
    HAUL_FRAMES + SWING_FRAMES,
    (_client, frame) => {
      if (LOSSES.has(frame)) {
        client.stall(6);
      }
      return frame < HAUL_FRAMES ? thrustX(-1) : turnDown;
    },
    () => ledger.record()
  );
  const end = latestFrame(hauler);
  expect(actor(end, hauler.id).towCable?.targetId).toBe('cargo');
  // It really swung: the cargo ended well round the corner from where the turn began.
  expect(trailAngle(actor(end, hauler.id).position, rockIn(end, 'cargo').position)).toBeLessThan(
    30
  );
  // Frames go out every other tick, so about half the drawn ticks have a server pose to meet.
  const { worst, compared } = ledger.worst('cargo');
  expect(compared).toBeGreaterThan((HAUL_FRAMES + SWING_FRAMES) / 3);
  expect(worst).toBeLessThan(ROCK_AGREEMENT_PX);
  // The pilot flew it all on one motion epoch: the server never took the hull back.
  expect(client.epochs.size).toBe(1);
  expect(actor(end, hauler.id).playerMotion?.mode).toBe('free');
});
