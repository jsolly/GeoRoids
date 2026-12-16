/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { asteroidCrewNeeded } from '../../shared/asteroidScale';
import { GAME, ROID, SHIP } from '../../shared/constants/gameplay';
import { acceleratedContourVelocity, contourLockDistance } from '../../shared/contourLock';
import { sampleGradient, sampleHeight } from '../../shared/heightfield';
import { IMPACT } from '../../shared/physics/impact';
import { TOW_SPRING, towHullInvMass } from '../../shared/physics/towSpring';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain, getTerrainField, getTerrainSeed } from '../../shared/terrainField';
import type { ContourLockState, Position } from '../../shared-types';
import {
  actor,
  closeTo,
  cruise,
  face,
  flyTogether,
  gap,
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

/** Full thrust along -y: a hard 90° turn off an x run. */
const turnDown = cruise(Math.PI / 2);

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

test('Two Haulers crewing a colossal deposit both feel its weight, while an unladen Hauler runs free', async () => {
  const freeLane = { x: FIELD.x, y: FIELD.y + 800 };
  const world = await testWorld({
    seed: 33,
    scene: {
      pilots: [
        { name: 'Port', kit: 'hauler', at: { x: FIELD.x, y: FIELD.y - 70 } },
        { name: 'Starboard', kit: 'hauler', at: { x: FIELD.x, y: FIELD.y + 70 } },
        { name: 'Free', kit: 'hauler', at: freeLane },
      ],
      rocks: [
        {
          id: 'colossus',
          material: 'metal',
          size: ROID.COLOSSAL_SIZE,
          at: { x: FIELD.x + 230, y: FIELD.y },
        },
      ],
      joinProtection: false,
    },
  });
  expect(asteroidCrewNeeded(ROID.COLOSSAL_SIZE)).toBe(2);
  const pilots = [world.pilot('Port'), world.pilot('Starboard'), world.pilot('Free')] as const;
  const [port, starboard, free] = await Promise.all(
    pilots.map(async (pilot) => new PredictingClient(pilot, await pilot.frame(), 0))
  );
  if (!(port && starboard && free)) {
    throw new Error('A Hauler did not join');
  }
  const crew = [port, starboard];
  // Both crew Haulers latch the deposit; the free one's line flies out over empty space.
  await latchAhead(world, [port, starboard, free]);
  const start = latestFrame(free.pilot);
  for (const client of crew) {
    expect(actor(start, client.pilot.id).towCable?.targetId).toBe('colossus');
  }
  expect(actor(start, free.pilot.id).towCable ?? null).toBeNull();
  const from = new Map(
    [port, starboard, free].map((client) => [client, actor(start, client.pilot.id).position.x])
  );

  // All three hold the same full thrust along -x for five seconds from rest.
  await flyTogether(world, [port, starboard, free], 300, () => thrustX(-1));
  const end = latestFrame(free.pilot);
  const run = (client: PredictingClient): number =>
    (from.get(client) ?? 0) - actor(end, client.pilot.id).position.x;
  // The deposit's weight holds each crew hull back on its own cable, as a heavy rock holds a
  // lone Hauler: the pull each hull feels is the one the deposit is hauled with.
  expect(run(free)).toBeGreaterThan(280);
  for (const client of crew) {
    expect(run(free) - run(client)).toBeGreaterThan(40);
    expect(actor(end, client.pilot.id).towCable?.targetId).toBe('colossus');
  }
  // Two cables do move it: the deposit is under way behind its crew.
  expect(rockIn(end, 'colossus').velocity.x).toBeLessThan(-0.5);
  // Each crew pilot's browser flew its share of the load without a correction.
  for (const client of [port, starboard, free]) {
    expect(client.epochs.size).toBe(1);
  }
});

/**
 * A point on a contour rail near `near` whose rail runs west (-x), staying within about 15° of
 * it through the first two and a half seconds of a sprint from rest, and the rail itself.
 */
function westboundRail(near: Position): {
  at: Position;
  rail: ContourLockState;
} {
  const field = getTerrainField();
  for (let dx = -400; dx <= 400; dx += 40) {
    for (let dy = -400; dy <= 400; dy += 40) {
      const level =
        Math.round(sampleHeight(field, near.x + dx, near.y + dy) / TERRAIN.CONTOUR_INTERVAL) *
        TERRAIN.CONTOUR_INTERVAL;
      // Step down the slope onto the contour line itself.
      const at = { x: near.x + dx, y: near.y + dy };
      for (let step = 0; step < 8; step++) {
        const slope = sampleGradient(field, at.x, at.y, 0.25);
        const steepness = slope.x * slope.x + slope.y * slope.y;
        if (steepness < 1e-16) {
          break;
        }
        const rise = level - sampleHeight(field, at.x, at.y);
        at.x += (slope.x * rise) / steepness;
        at.y += (slope.y * rise) / steepness;
      }
      if (!(contourLockDistance(at, { height: level, direction: 1 }) < 1)) {
        continue;
      }
      for (const direction of [1, -1] as const) {
        const rail = { height: level, direction };
        let cursor = { ...at };
        let speed = 0;
        let west = true;
        for (let frame = 0; frame < 150 && west; frame++) {
          const velocity = acceleratedContourVelocity(
            cursor,
            rail,
            SHIP.MAX_VELOCITY,
            speed,
            THRUST
          );
          speed = velocity ? Math.hypot(velocity.x, velocity.y) : 0;
          west = velocity !== null && -velocity.x > 0.96 * speed;
          cursor = velocity ? { x: cursor.x + velocity.x, y: cursor.y + velocity.y } : cursor;
        }
        if (west) {
          return { at, rail };
        }
      }
    }
  }
  throw new Error(`No westbound contour rail near ${near.x}, ${near.y}`);
}

/** How far the line between `pilot`'s hull and `cargoId` runs short of its rest length. */
function slackOn(frame: ReturnType<typeof latestFrame>, pilotId: string, cargoId: string): number {
  const hull = actor(frame, pilotId);
  const cargo = rockIn(frame, cargoId).position;
  return (
    (hull.towCable?.restLength ?? 0) -
    Math.hypot(cargo.x - hull.position.x, cargo.y - hull.position.y)
  );
}

test('A slack line yanked at full thrust off a moored bumper holds in the open field, but snaps with an event every nearby pilot hears when the Hauler sprints a contour rail', async () => {
  const seed = 43;
  // The world draws its contours from its seed, so the rail can be found before it starts.
  ensureTerrain(seed);
  const { at: railAt, rail } = westboundRail({ x: -6200, y: 6000 });
  // Each Hauler starts 150 px short of where it will yank, with its bumper 110 px past that.
  const yankFrom = { open: FIELD, rail: railAt };
  const world = await testWorld({
    seed,
    scene: {
      pilots: [
        { name: 'Open', kit: 'hauler', at: { x: FIELD.x - 150, y: FIELD.y } },
        { name: 'Sprinter', kit: 'hauler', at: { x: railAt.x - 150, y: railAt.y } },
        { name: 'Wingmate', kit: 'scout', at: { x: railAt.x, y: railAt.y + 300 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  expect(getTerrainSeed()).toBe(seed);
  // A pinball bumper never moves: a cable on one holds like a mooring line.
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('mooring', { x: yankFrom.open.x + 110, y: yankFrom.open.y })
  );
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('bollard', { x: yankFrom.rail.x + 110, y: yankFrom.rail.y })
  );
  const [openPilot, sprinterPilot, wingmate] = [
    world.pilot('Open'),
    world.pilot('Sprinter'),
    world.pilot('Wingmate'),
  ];
  const open = new PredictingClient(openPilot, await openPilot.frame(), 0);
  const sprinter = new PredictingClient(sprinterPilot, await sprinterPilot.frame(), 0);
  await latchAhead(world, [open, sprinter]);
  const latched = latestFrame(openPilot);
  expect(actor(latched, openPilot.id).towCable?.targetId).toBe('mooring');
  expect(actor(latched, sprinterPilot.id).towCable?.targetId).toBe('bollard');

  // Both close 150 px on their bumpers, leaving well over 100 px of line slack.
  await flyTogether(world, [open, sprinter], 240, (client) =>
    closeTo(client === open ? yankFrom.open : yankFrom.rail)
  );
  expect(slackOn(latestFrame(openPilot), openPilot.id, 'mooring')).toBeGreaterThan(100);
  expect(slackOn(latestFrame(sprinterPilot), sprinterPilot.id, 'bollard')).toBeGreaterThan(100);

  // The sprinter turns its nose west on the spot and locks the rail under it.
  await flyTogether(world, [open, sprinter], 30, (client) =>
    client === open ? hold : face(Math.PI)
  );
  expect(sprinter.lockContour()).toEqual(rail);
  // Then both pull away at full power: the open-field Hauler on its own engines, the sprinter
  // on the westbound rail at rail speed. The open line takes the yank and holds the hull at the
  // end of it; the rail runs the slack out faster than the cap can stop the hull, the bollard
  // cannot give, and that line snaps.
  let openStretch = 0;
  await flyTogether(
    world,
    [open, sprinter],
    150,
    () => thrustX(-1),
    () => {
      openStretch = Math.max(
        openStretch,
        -slackOn(latestFrame(openPilot), openPilot.id, 'mooring')
      );
    }
  );
  const end = latestFrame(openPilot);
  expect(actor(end, openPilot.id).towCable?.targetId).toBe('mooring');
  // The open-field Hauler hit the end of its line at its top cruise along a contour, and the
  // line stopped it well short of the stretch that snaps one.
  expect(openStretch).toBeGreaterThan(TOW_SPRING.SNAP_STRETCH / 4);
  expect(openStretch).toBeLessThan((3 * TOW_SPRING.SNAP_STRETCH) / 4);
  const sprinted = latestFrame(sprinterPilot);
  expect(actor(sprinted, sprinterPilot.id).towCable ?? null).toBeNull();
  expect(actor(sprinted, sprinterPilot.id).harpoonTargetId ?? null).toBeNull();
  expect(actor(sprinted, sprinterPilot.id).contourLock).toEqual(rail);
  for (const pilot of [sprinterPilot, wingmate]) {
    const snap = await pilot.towEvent('snap');
    expect(snap).toMatchObject({ hostId: sprinterPilot.id, cargoId: 'bollard' });
    expect(snap.tension).toBeGreaterThan(TOW_SPRING.TENSION_CAP);
  }
  expect(
    openPilot.towEvents.filter((event) => event.kind === 'snap' && event.hostId === openPilot.id)
  ).toEqual([]);
  // Both pilots flew it all themselves: the server never took a hull back.
  expect(open.epochs.size).toBe(1);
  expect(sprinter.epochs.size).toBe(1);
});

/** Where `rail` runs `distance` px on from `at`, walking it a pixel a step. */
function alongRail(at: Position, rail: ContourLockState, distance: number): Position {
  let cursor = { ...at };
  for (let walked = 0; walked < distance; walked += 1) {
    const step = acceleratedContourVelocity(cursor, rail, 1, 1, 0);
    if (!step) {
      throw new Error('The rail ran out');
    }
    cursor = { x: cursor.x + step.x, y: cursor.y + step.y };
  }
  return cursor;
}

/** How far an unladen hull sprints along `rail` from rest at `at` in `frames` frames. */
function unladenSprint(at: Position, rail: ContourLockState, frames: number): number {
  let cursor = { ...at };
  let speed = 0;
  for (let frame = 0; frame < frames; frame++) {
    const velocity = acceleratedContourVelocity(cursor, rail, SHIP.MAX_VELOCITY, speed, THRUST);
    if (!velocity) {
      throw new Error('The rail ran out');
    }
    speed = Math.hypot(velocity.x, velocity.y);
    cursor = { x: cursor.x + velocity.x, y: cursor.y + velocity.y };
  }
  return Math.hypot(cursor.x - at.x, cursor.y - at.y);
}

test('A Hauler sprinting a contour rail feels its cargo hold it back along the rail', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at: railAt, rail } = westboundRail({ x: -6200, y: 6000 });
  const world = await testWorld({
    seed,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: railAt }],
      rocks: [{ id: 'cargo', material: 'metal', size: 70, at: { x: railAt.x + 180, y: railAt.y } }],
      joinProtection: false,
    },
  });
  const hauler = world.pilot('Hauler');
  const client = new PredictingClient(hauler, await hauler.frame(), 0);
  await latchAhead(world, [client]);
  expect(actor(latestFrame(hauler), hauler.id).towCable?.targetId).toBe('cargo');

  // The pilot turns west on the spot, locks the rail and sprints it with the cargo in tow.
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  const from = { ...client.ship.position };
  const SPRINT_FRAMES = 90;
  await flyTogether(world, [client], SPRINT_FRAMES, () => thrustX(-1));
  // The cable slows the hull along its rail: it runs well short of where an unladen hull
  // sprinting the same rail from rest would be, still on the rail and still towing.
  const laden = gap(client.ship.position, from);
  expect(laden).toBeGreaterThan(50);
  expect(unladenSprint(from, rail, SPRINT_FRAMES) - laden).toBeGreaterThan(100);
  expect(client.ship.contourLock).toEqual(rail);
  const end = latestFrame(hauler);
  expect(actor(end, hauler.id).contourLock).toEqual(rail);
  expect(actor(end, hauler.id).towCable?.targetId).toBe('cargo');
  expect(client.epochs.size).toBe(1);
});

test('A Hauler hauling heavy cargo up to speed along a contour rail, knocked off the rail by a loose rock, flies on without a jolt when the server hands the hull back', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at: railAt, rail } = westboundRail({ x: -6200, y: 6000 });
  const world = await testWorld({
    seed,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: railAt }],
      rocks: [{ id: 'cargo', material: 'metal', size: 70, at: { x: railAt.x + 180, y: railAt.y } }],
      joinProtection: false,
    },
  });
  const hauler = world.pilot('Hauler');
  // 150 ms each way: the server carries the hull through a handoff for at least a round trip.
  const client = new PredictingClient(hauler, await hauler.frame(), ONE_WAY_FRAMES);
  await latchAhead(world, [client]);
  expect(actor(latestFrame(hauler), hauler.id).towCable?.targetId).toBe('cargo');

  // The pilot turns west on the spot and locks the rail. A loose rock sits on the rail just
  // ahead; the pilot sprints into it while the heavy cargo is still being dragged up to speed.
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  world.addRock({
    id: 'loose',
    material: 'rubble',
    size: 15,
    at: alongRail(client.ship.position, rail, 100),
  });
  const carried: boolean[] = [];
  let frames = 0;
  while (!(carried.includes(true) && carried.at(-1) === false)) {
    frames += 1;
    expect(frames).toBeLessThan(400);
    await flyTogether(world, [client], 1, () => thrustX(-1));
    // The line holds the cargo all along, so it pulls on the hull every frame.
    expect(client.ship.towCable?.targetId).toBe('cargo');
    carried.push(client.ship.serverOwnsMotion);
  }
  // The blow ended the rail ride: the server carried the hull for at least a round trip.
  expect(carried.filter(Boolean).length).toBeGreaterThanOrEqual(2 * ONE_WAY_FRAMES);
  expect(client.ship.contourLock).toBeNull();
  expect(client.epochs.size).toBe(2);
  // On the first frame the pilot flies again, the ship's own flight changes its velocity by no
  // more than one frame of its engines, at the best a contour gives, and one frame of the line's
  // pull at its cap: what the line pulled while the server carried the hull is the server's, and
  // none of it lands on the hull now.
  const engines = ((1 + TERRAIN.CONTOUR_SPEED_BONUS) * SHIP.THRUST) / GAME.FPS;
  const linePull = TOW_SPRING.TENSION_CAP * towHullInvMass({ kitId: 'hauler' });
  expect(Math.hypot(client.flightStep.x, client.flightStep.y)).toBeLessThan(engines + linePull);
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
    await flyTogether(world, [client], 1, () => cruise(Math.PI, speed));
  }
  const before = latestFrame(hauler);
  expect(rockIn(before, 'cargo').position.x).toBeGreaterThan(loose.x + 60);
  world.addRock({ id: 'loose', material: 'rubble', size: 20, at: loose });
  await flyTogether(world, [client], 120, () => cruise(Math.PI, speed));
  return {
    hauler,
    after: latestFrame(hauler),
    hauledAt: Math.abs(rockIn(before, 'cargo').velocity.x),
  };
}

test('Cargo hauled fast into a loose rock smashes both with a big impact, and a slow nudge only bounces', async () => {
  const fast = await haulIntoLooseRock(41, Number.POSITIVE_INFINITY);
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
