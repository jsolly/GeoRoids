/* @vitest-environment node */
import assert from 'node:assert/strict';
import { expect, it as test } from 'vitest';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_BRIDGE } from '../../shared/contourBridge';
import { CONTOUR_LOCK, contourLockDistance, contourRailVelocity } from '../../shared/contourLock';
import { fragmentCount } from '../../shared/physics/fragments';
import { driftRock } from '../../shared/physics/rockStep';
import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import { TOW_SPRING } from '../../shared/physics/towSpring';
import { hullRadiusForKit } from '../../shared/shipKits';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain } from '../../shared/terrainField';
import type { Position } from '../../shared-types';
import {
  actor,
  alongRail,
  closeTo,
  cruise,
  face,
  flyTogether,
  fragmentsIn,
  gap,
  headingTo,
  hold,
  latchAhead,
  latestFrame,
  PredictedAgainstServer,
  PredictingClient,
  placeBoltTarget,
  reflectiveMetalRock,
  rockIn,
  type Steer,
  serverTick,
  slackOn,
  type TestWorld,
  testWorld,
  thrustX,
  westboundRail,
} from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** One way, in frames: 150 ms each way, the worst latency the game is tuned for. */
const ONE_WAY_FRAMES = 9;
/** A hull this close to a rock is near enough for the server to look for a contact, in px. */
const NEAR_PX = SHIP_CONTACT.POSE_SKIN;

/**
 * Fly `client` for `frames` and watch rock `id`: the furthest it moved from one frame to the next on
 * their screen, and the fastest the server ever had it going.
 */
async function watchGlide(
  world: TestWorld,
  client: PredictingClient,
  id: string,
  frames: number,
  steer: Steer
): Promise<{ hop: number; fastest: number }> {
  let hop = 0;
  let fastest = 0;
  let last: Position | undefined;
  const look = (): void => {
    const drawn = client.roid(id);
    if (drawn) {
      hop = Math.max(hop, gap(drawn.position, last ?? drawn.position));
      last = { ...drawn.position };
    }
    const { velocity } = rockIn(latestFrame(client.pilot), id);
    fastest = Math.max(fastest, Math.hypot(velocity.x, velocity.y));
  };
  await flyTogether(world, [client], frames, () => steer, look);
  return { hop, fastest };
}

test('A pilot can brake to a stop a hair short of a rock without the server taking the braking for a crash', async () => {
  const touching = hullRadiusForKit('scout') + 40;
  const boulder = { x: FIELD.x + touching + 3, y: FIELD.y };
  const world = await testWorld({
    seed: 51,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [{ id: 'boulder', material: 'rubble', size: 40, at: boulder }],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), 0);
  const hull = actor(latestFrame(scout), scout.id).health;

  // A tap of the engines toward the rock, then the brake: the hull stops short of it.
  await flyTogether(world, [client], 5, () => thrustX(1));
  await flyTogether(world, [client], 30, () => hold);
  const stopped = latestFrame(scout);
  const clearance = gap(actor(stopped, scout.id).position, boulder) - touching;
  expect(clearance).toBeGreaterThan(0.5);
  expect(clearance).toBeLessThan(NEAR_PX);
  expect(client.diagnostics.report().localContacts).toBe(0);
  // Nothing touched, so nobody hears a blow and the rock has not stirred.
  expect(scout.impacts).toEqual([]);
  expect(rockIn(stopped, 'boulder').velocity).toEqual({ x: 0, y: 0 });
  expect(rockIn(stopped, 'boulder').position).toEqual(boulder);
  expect(actor(stopped, scout.id).health).toBe(hull);
  expect(client.epochs.size).toBe(1);
});

test('A Hauler its tow cable draws back from a loose rock never touches it, on its own screen or on the server', async () => {
  const world = await testWorld({
    seed: 52,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: FIELD }],
      rocks: [],
      joinProtection: false,
    },
  });
  // A pinball bumper never moves: a cable on one holds like a mooring line.
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('mooring', { x: FIELD.x + 110, y: FIELD.y })
  );
  const hauler = world.pilot('Hauler');
  const client = new PredictingClient(hauler, await hauler.frame(), 0);
  await latchAhead(world, [client]);
  expect(actor(latestFrame(hauler), hauler.id).towCable?.targetId).toBe('mooring');

  // The Hauler leans on the line at full thrust until it holds there, swinging in and out by a
  // couple of pixels less each time. A loose rock lies 3 px past the furthest it swings.
  let furthest = client.ship.position.x;
  await flyTogether(
    world,
    [client],
    60,
    () => thrustX(-1),
    () => {
      furthest = Math.min(furthest, client.ship.position.x);
    }
  );
  await flyTogether(world, [client], 60, () => hold);
  const loose = { x: furthest - hullRadiusForKit('hauler') - 20 - 3, y: client.ship.position.y };
  world.addRock({ id: 'loose', material: 'rubble', size: 20, at: loose });
  let nearest = Number.POSITIVE_INFINITY;
  await flyTogether(
    world,
    [client],
    180,
    () => thrustX(-1),
    () => {
      const at = actor(latestFrame(hauler), hauler.id).position;
      nearest = Math.min(nearest, gap(at, loose) - hullRadiusForKit('hauler') - 20);
    }
  );
  const held = latestFrame(hauler);
  expect(nearest).toBeGreaterThan(0);
  expect(nearest).toBeLessThan(NEAR_PX);
  expect(actor(held, hauler.id).towCable?.targetId).toBe('mooring');
  expect(hauler.impacts).toEqual([]);
  expect(rockIn(held, 'loose').velocity).toEqual({ x: 0, y: 0 });
  // The wire carries a position to a ten-thousandth of a pixel.
  expect(gap(rockIn(held, 'loose').position, loose)).toBeLessThan(1e-3);
  expect(client.epochs.size).toBe(1);
});

test('A Hauler that runs its slack line out at full thrust off a mooring settles at the end of it instead of shuddering there', async () => {
  const world = await testWorld({
    seed: 53,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: { x: FIELD.x - 150, y: FIELD.y } }],
      rocks: [],
      joinProtection: false,
    },
  });
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('mooring', { x: FIELD.x + 110, y: FIELD.y })
  );
  const hauler = world.pilot('Hauler');
  const client = new PredictingClient(hauler, await hauler.frame(), 0);
  await latchAhead(world, [client]);
  // The Hauler closes on its mooring, then pulls away from it at full thrust.
  await flyTogether(world, [client], 240, () => closeTo(FIELD));
  expect(slackOn(latestFrame(hauler), hauler.id, 'mooring')).toBeGreaterThan(100);
  let furthest = 0;
  await flyTogether(
    world,
    [client],
    360,
    () => thrustX(-1),
    () => {
      furthest = Math.max(furthest, -slackOn(latestFrame(hauler), hauler.id, 'mooring'));
    }
  );
  // The line took the yank, short of the stretch that snaps it.
  expect(furthest).toBeGreaterThan(TOW_SPRING.SNAP_STRETCH / 8);

  // From there the engines and the line balance: over two seconds the hull lies still, a few
  // pixels past the line's rest length.
  let fastest = 0;
  await flyTogether(
    world,
    [client],
    120,
    () => thrustX(-1),
    () => {
      fastest = Math.max(fastest, Math.hypot(client.ship.velocity.x, client.ship.velocity.y));
    }
  );
  const settled = latestFrame(hauler);
  expect(actor(settled, hauler.id).towCable?.targetId).toBe('mooring');
  expect(fastest).toBeLessThan(0.02);
  const stretched = -slackOn(settled, hauler.id, 'mooring');
  expect(stretched).toBeGreaterThan(1);
  expect(stretched).toBeLessThan(TOW_SPRING.SNAP_STRETCH / 4);
  expect(client.epochs.size).toBe(1);
});

test('A Hauler whose cable holds it nearly still on a contour rail keeps its rail', async () => {
  const seed = 43;
  // The world draws its contours from its seed, so the rail can be found before it starts.
  ensureTerrain(seed);
  const { at: railAt, rail } = westboundRail({ x: -4000, y: 4600 });
  const world = await testWorld({
    seed,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: railAt }],
      rocks: [],
      joinProtection: false,
    },
  });
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('mooring', { x: railAt.x + 110, y: railAt.y })
  );
  const hauler = world.pilot('Hauler');
  const client = new PredictingClient(hauler, await hauler.frame(), ONE_WAY_FRAMES);
  await latchAhead(world, [client]);

  // The Hauler turns west on the spot, locks the rail and pulls on its mooring for four seconds.
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  await flyTogether(world, [client], 2 * ONE_WAY_FRAMES + 2, () => thrustX(-1));
  await flyTogether(
    world,
    [client],
    240,
    () => thrustX(-1),
    () => {
      expect(actor(latestFrame(hauler), hauler.id).contourLock).toEqual(rail);
      expect(client.ship.contourLock).toEqual(rail);
    }
  );
  const held = latestFrame(hauler);
  expect(actor(held, hauler.id).towCable?.targetId).toBe('mooring');
  expect(-slackOn(held, hauler.id, 'mooring')).toBeGreaterThan(1);
  expect(client.epochs.size).toBe(1);
});

test('A Hauler on a taut cable who takes a rail most of a ship’s length away crawls in to it and keeps the ride', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at: railAt } = westboundRail({ x: -4000, y: 4600 });
  const start = { x: railAt.x, y: railAt.y - 16 };
  const world = await testWorld({
    seed,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: start }],
      rocks: [],
      joinProtection: false,
    },
  });
  world.engine.asteroidLifecycle.insert(
    reflectiveMetalRock('mooring', { x: start.x + 105, y: start.y })
  );
  const hauler = world.pilot('Hauler');
  const client = new PredictingClient(hauler, await hauler.frame(), ONE_WAY_FRAMES);
  await latchAhead(world, [client]);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  const rail = client.lockContour();
  expect(contourLockDistance(client.ship.position, rail)).toBeGreaterThan(30);

  // The line holds the Hauler to a crawl all the way in, where the rail turns a slow hull in more
  // sharply than a fast one. Four seconds on it is on the rail and still pulling along it.
  await flyTogether(world, [client], 240, () => thrustX(-1));
  expect(contourLockDistance(client.ship.position, rail)).toBeLessThan(1);
  expect(gap(client.ship.position, start)).toBeLessThan(40);
  expect(client.ship.contourLock).toEqual(rail);
  const held = actor(latestFrame(hauler), hauler.id);
  expect(held.contourLock).toEqual(rail);
  expect(held.towCable?.targetId).toBe('mooring');
  expect(client.epochs.size).toBe(1);
});

test('A pilot who takes a contour a hop away as their page stops painting for most of a second rides on when it paints again', async () => {
  // The harness flies this ride: the default world's long rails, its default heading.
  const start = { x: 2380, y: 1000 };
  const heading = Math.atan2(-600, 4000);
  const world = await testWorld({
    seed: TERRAIN.DEFAULT_SEED,
    scene: {
      pilots: [{ name: 'Rider', kit: 'scout', at: start }],
      rocks: [],
      joinProtection: false,
    },
  });
  const rider = world.pilot('Rider');
  const client = new PredictingClient(rider, await rider.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 163, () => cruise(heading));

  // The lock takes a rail well off the hull, which glides in to it over a few frames of flight.
  const rail = client.lockContour();
  expect(contourLockDistance(client.ship.position, rail)).toBeGreaterThan(
    4 * CONTOUR_LOCK.railTolerance
  );
  await flyTogether(world, [client], 1, () => cruise(heading));
  // Then the page paints nothing for 55 frames and flies them all at once, again and again.
  client.labour(55);
  const RIDE_FRAMES = 240;
  await flyTogether(
    world,
    [client],
    RIDE_FRAMES,
    () => cruise(heading),
    () => {
      expect(client.ship.contourLock).toEqual(rail);
    }
  );
  const riding = actor(latestFrame(rider), rider.id);
  expect(riding.contourLock).toEqual(rail);
  expect(contourLockDistance(riding.position, rail)).toBeLessThan(CONTOUR_LOCK.railTolerance);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot a drifting boulder runs into is carried off faster than a Scout can cruise, and never leaves their own controls', async () => {
  // The ground decides how often the boulder catches the hull again: of seeds 61 and 64 to 72, only
  // 61, 66, 71 and 72 give more than a dozen blows.
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      // As fast as rocks drift: half as fast again as a Scout cruises on flat ground.
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 45,
          at: { x: FIELD.x - 105, y: FIELD.y },
          velocity: { x: 2.2, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  // The pilot keeps the brake on, so the boulder that hit them keeps catching them up and
  // pushes them along for the rest of the scene, blow after blow.
  let fastest = 0;
  await flyTogether(
    world,
    [client],
    200,
    () => hold,
    () => {
      const row = actor(latestFrame(scout), scout.id);
      expect(row.playerMotion?.mode).toBe('free');
      fastest = Math.max(fastest, row.velocity.x);
    }
  );
  expect(fastest).toBeGreaterThan(1.5 * SHIP.MAX_VELOCITY);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(40);
  expect(actor(latestFrame(scout), scout.id).position.x).toBeGreaterThan(FIELD.x + 100);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot a drifting boulder runs into while their page paints late is carried off on their own controls', async () => {
  // A page that paints four times a second, and one that paints about once a second: each flies
  // every step it owes at once, long after the snapshots of the boulder's drift reached it.
  // Each scene ends before the boulder's blows wear the hull down to nothing.
  for (const { oneWay, paintEvery, abeam } of [
    { oneWay: 2, paintEvery: 15, abeam: 0 },
    { oneWay: ONE_WAY_FRAMES, paintEvery: 55, abeam: 25 },
  ]) {
    const world = await testWorld({
      seed: 60,
      scene: {
        pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
        rocks: [
          {
            id: 'boulder',
            material: 'metal',
            size: 45,
            at: { x: FIELD.x - 105, y: FIELD.y + abeam },
            velocity: { x: 2.2, y: 0 },
          },
        ],
        joinProtection: false,
      },
    });
    const scout = world.pilot('Scout');
    const client = new PredictingClient(scout, await scout.frame(), oneWay);
    await flyTogether(world, [client], 7, () => hold);
    client.labour(paintEvery);
    await flyTogether(world, [client], 100, () => hold);

    const painted = `${paintEvery} frames a paint`;
    expect(client.diagnostics.report().localContacts, painted).toBeGreaterThan(0);
    const row = actor(latestFrame(scout), scout.id);
    expect(row.health, painted).toBeGreaterThan(0);
    expect(row.position.x, painted).toBeGreaterThan(FIELD.x + 50);
    expect(client.epochs.size, painted).toBe(1);
  }
});

test('A parked pilot rammed by a boulder someone knocked at them is thrown clear on their own controls, even as their page stalls or their tab comes back', async () => {
  // Faster than any rock drifts, so the boulder slows on every frame of its way to the hull.
  for (const { moment, oneWay, size, material, speed, start, abeam, paintEvery, tabBackAt } of [
    {
      moment: 'a page painting twice a second',
      oneWay: ONE_WAY_FRAMES,
      size: 84,
      material: 'rubble',
      speed: 4,
      start: 73,
      abeam: 10,
      paintEvery: 25,
      tabBackAt: undefined,
    },
    {
      moment: 'a tab shown again as the boulder lands',
      oneWay: 2,
      size: 45,
      material: 'metal',
      speed: 3,
      start: 14,
      abeam: 18,
      paintEvery: 1,
      tabBackAt: 3,
    },
  ] as const) {
    const world = await testWorld({
      seed: 60,
      scene: {
        pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
        rocks: [],
        joinProtection: false,
      },
    });
    const scout = world.pilot('Scout');
    const client = new PredictingClient(scout, await scout.frame(), oneWay);
    await flyTogether(world, [client], 45, () => hold);
    world.addRock({
      id: 'boulder',
      material,
      size,
      at: { x: FIELD.x - hullRadiusForKit('scout') - size - start, y: FIELD.y + abeam },
      velocity: { x: speed, y: 0 },
    });
    client.labour(paintEvery);
    if (tabBackAt !== undefined) {
      await flyTogether(world, [client], tabBackAt, () => hold);
      // What a shown tab does (`GameController.resetPresentationClock`).
      client.clock.resync();
    }
    await flyTogether(world, [client], 90, () => hold);

    expect(client.diagnostics.report().localContacts, moment).toBeGreaterThan(0);
    const row = actor(latestFrame(scout), scout.id);
    expect(row.health, moment).toBeLessThan(100);
    expect(row.position.x, moment).toBeGreaterThan(FIELD.x + 50);
    expect(client.epochs.size, moment).toBe(1);
  }
});

test('A pilot shunted from behind by a crewmate sprinting a rail flies on, however late their page paints the blow', async () => {
  // Each case is a shunt whose blows reach the shunted browser differently: one by one as it
  // cruises, all at once after half a second unpainted, and in two snapshots within one stall.
  for (const { oneWay, paintEvery, headStart, sprint } of [
    { oneWay: ONE_WAY_FRAMES, paintEvery: 1, headStart: 100, sprint: 0 },
    { oneWay: ONE_WAY_FRAMES, paintEvery: 29, headStart: 140, sprint: 10 },
    { oneWay: 2, paintEvery: 55, headStart: 60, sprint: 0 },
  ]) {
    const seed = 43;
    ensureTerrain(seed);
    const { at, rail } = westboundRail({ x: -4000, y: 4600 });
    const ahead = { ...at };
    for (let step = 0; step < headStart; step++) {
      const along = contourRailVelocity(ahead, rail, 1);
      assert.ok(along, 'The rail ends before the crewmate ahead');
      ahead.x += along.x;
      ahead.y += along.y;
    }
    const world = await testWorld({
      seed,
      scene: {
        pilots: [
          { name: 'Sprinter', kit: 'scout', at },
          { name: 'Ahead', kit: 'scout', at: ahead },
        ],
        rocks: [],
        joinProtection: false,
      },
    });
    const [sprinter, shunted] = [world.pilot('Sprinter'), world.pilot('Ahead')];
    const clients = [
      new PredictingClient(sprinter, await sprinter.frame(), oneWay),
      new PredictingClient(shunted, await shunted.frame(), oneWay),
    ] as const;
    await flyTogether(world, clients, 30, () => face(Math.PI));
    clients[0].lockContour();
    await flyTogether(world, clients, sprint, () => cruise(Math.PI));
    clients[1].labour(paintEvery);
    await flyTogether(world, clients, 300, () => cruise(Math.PI));

    const shunt = `${paintEvery} frames a paint, ${oneWay} frames away`;
    expect(clients[1].diagnostics.report().kicks, shunt).toBeGreaterThan(1);
    for (const client of clients) {
      expect(client.epochs.size, shunt).toBe(1);
    }
  }
});

test('A pilot whose page hangs for five seconds while a crewmate rams them flies on at their own controls, no faster than the crewmate came at them', async () => {
  // Braking, all the hung hull's speed is what the blows gave it. Under thrust it keeps that speed,
  // which a heavy hull makes more than its engines alone could reach where it flies.
  for (const { oneWay, kit, run, steer, blows } of [
    { oneWay: 1, kit: 'scout', run: 70, steer: face(0), blows: 3 },
    { oneWay: ONE_WAY_FRAMES, kit: 'scout', run: 70, steer: face(0), blows: 3 },
    { oneWay: ONE_WAY_FRAMES, kit: 'hauler', run: 160, steer: thrustX(1), blows: 1 },
  ] as const) {
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [
          { name: 'Hung', kit: 'scout', at: FIELD },
          { name: 'Rammer', kit, at: { x: FIELD.x - run, y: FIELD.y } },
        ],
        rocks: [],
        joinProtection: false,
      },
    });
    const [hung, rammer] = [world.pilot('Hung'), world.pilot('Rammer')];
    const clients = [
      new PredictingClient(hung, await hung.frame(), oneWay),
      new PredictingClient(rammer, await rammer.frame(), oneWay),
    ] as const;
    // The rammer backs off to the west after each blow and comes again, so every one adds up.
    // Pressed a few pixels in, so the server's hulls meet as well as the ones the rammer sees.
    const touching = hullRadiusForKit('scout') + hullRadiusForKit(kit) - 4;
    let charging = true;
    const ram = () => {
      const away = clients[0].ship.position.x - clients[1].ship.position.x;
      if (away < touching) {
        charging = false;
      } else if (away > run) {
        charging = true;
      }
      return thrustX(charging ? 1 : -1);
    };
    const crew = (client: PredictingClient) => (client === clients[0] ? steer : ram());
    await flyTogether(world, clients, 10, (client) =>
      client === clients[0] ? face(0) : thrustX(-1)
    );
    clients[0].labour(320);
    let charge = 0;
    let thrown = 0;
    const watch = () => {
      const speeds = clients.map(({ ship }) => Math.hypot(ship.velocity.x, ship.velocity.y));
      thrown = Math.max(thrown, speeds[0] ?? 0);
      charge = Math.max(charge, speeds[1] ?? 0);
    };
    await flyTogether(world, clients, 320, crew, watch);
    clients[0].labour(1);
    await flyTogether(world, clients, 60, crew, watch);

    const rammed = `a ${kit} ${oneWay} frames away`;
    expect(clients[0].diagnostics.report().kicks, rammed).toBeGreaterThanOrEqual(blows);
    expect(thrown, rammed).toBeGreaterThan(0.5);
    expect(thrown, rammed).toBeLessThan(charge);
    expect(clients[0].epochs.size, rammed).toBe(1);
  }
});

test('A pilot whose page hangs as a heavy crewmate’s shunt throws them flies on from the throw', async () => {
  // Each hang is past the second of steps a page makes up, so it drops the rest unflown.
  for (const hang of [80, 320]) {
    const world = await testWorld({
      seed: 63,
      scene: {
        pilots: [
          { name: 'Shunted', kit: 'scout', at: FIELD },
          { name: 'Rammer', kit: 'hauler', at: { x: FIELD.x - 110, y: FIELD.y } },
        ],
        rocks: [],
        joinProtection: false,
      },
    });
    const [shunted, rammer] = [world.pilot('Shunted'), world.pilot('Rammer')];
    const clients = [
      new PredictingClient(shunted, await shunted.frame(), ONE_WAY_FRAMES),
      new PredictingClient(rammer, await rammer.frame(), ONE_WAY_FRAMES),
    ] as const;
    const crew = (heading: 1 | -1) => (client: PredictingClient) =>
      client === clients[0] ? face(0) : thrustX(heading);
    for (let frame = 0; clients[0].diagnostics.report().kicks === 0; frame++) {
      assert.ok(frame < 120, 'The rammer never reached the pilot');
      await flyTogether(world, clients, 1, crew(1));
    }
    // Thrown faster than this hull's own engines, then not a frame painted.
    expect(clients[0].ship.velocity.x, `${hang} frames`).toBeGreaterThan(SHIP.MAX_VELOCITY);
    clients[0].labour(hang);
    await flyTogether(world, clients, hang, crew(-1));
    clients[0].labour(1);
    await flyTogether(world, clients, 60, crew(-1));

    expect(clients[0].epochs.size, `${hang} frames`).toBe(1);
  }
});

test('A pilot whose page hangs for a second or three is back on the crew’s clock with the first frame it paints', async () => {
  // The page flies a second of the steps it missed and drops the rest: a few, then most of them.
  for (const hang of [80, 180]) {
    const world = await testWorld({
      seed: 62,
      scene: {
        pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
        // Too far off for the browser to predict: it is drawn between the server's frames.
        rocks: [
          {
            id: 'drifter',
            material: 'ice',
            size: 30,
            at: { x: FIELD.x + 420, y: FIELD.y },
            velocity: { x: 0, y: 0.6 },
          },
        ],
        joinProtection: false,
      },
    });
    const scout = world.pilot('Scout');
    const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
    /** How far ahead of the world the pilot flies, and how far behind it the rock is drawn. */
    const clocks = () => {
      const rock = client.roid('drifter');
      assert.ok(rock, 'The pilot was never sent the rock');
      assert.ok(!client.predicts(rock), 'The rock is near enough to be predicted');
      const now = serverTick(world.engine);
      return { flown: client.clock.predictionTick() - now, drawn: client.drawnTick(rock) - now };
    };
    await flyTogether(world, [client], 120, () => hold);
    const before = clocks();
    client.labour(hang);
    await flyTogether(world, [client], hang, () => hold);
    client.labour(1);
    await flyTogether(
      world,
      [client],
      60,
      () => hold,
      () => {
        const after = clocks();
        expect(Math.abs(after.flown - before.flown), `${hang} frames`).toBeLessThanOrEqual(2);
        expect(Math.abs(after.drawn - before.drawn), `${hang} frames`).toBeLessThanOrEqual(2);
      }
    );
  }
});

test('A pilot whose machine takes longer to catch up than the time it missed, then catches up at once, flies on and is never put back', async () => {
  const world = await testWorld({
    seed: 62,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 60, () => thrustX(1));
  // The page misses a second, then takes a second and a quarter to fly it: its poses trickle in
  // slower than the time they were flown for, and it falls further behind all the while.
  client.labour(60, 75);
  await flyTogether(world, [client], 60, () => thrustX(1));
  // The machine frees up: the next paint flies all it owes in one frame, and every one after it.
  client.labour(1);
  await flyTogether(world, [client], 150, () => thrustX(1));

  expect(client.epochs.size).toBe(1);
  const own = actor(latestFrame(scout), scout.id);
  expect(own.playerMotion?.mode).toBe('free');
  // She has flown every step but the quarter second the page dropped, still in flight at the end.
  const cruising = Math.hypot(own.velocity.x, own.velocity.y);
  expect(own.position.x - FIELD.x).toBeGreaterThan(cruising * 200);
});

test('A pilot who locks a rail just as the network holds their poses for a second keeps the ride when they all land at once', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at } = westboundRail({ x: -4000, y: 4600 });
  const world = await testWorld({
    seed,
    scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 90, () => cruise(Math.PI));
  // The last pose to land before the hold was flown free, and the rail is faster than free flight.
  client.losePose(58);
  await flyTogether(world, [client], 1, () => cruise(Math.PI));
  client.lockContour();
  await flyTogether(world, [client], 120, () => cruise(Math.PI));

  expect(actor(latestFrame(scout), scout.id).contourLock).not.toBeNull();
  expect(client.epochs.size).toBe(1);
});

test('A pilot who rests two seconds after three quick hops makes a fourth, though their connection held the third', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at, rail } = westboundRail({ x: -4000, y: 4600 });
  const world = await testWorld({
    seed,
    scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
  });
  const pilot = world.pilot('Scout');
  const client = new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  await flyTogether(world, [client], 60, () => thrustX(-1));
  /** Hop to the line on either side of the rail, whichever is in reach. */
  const hop = () => {
    const { x, y } = client.ship.velocity;
    return client.ship.hopContour({ x: -y, y: x }) || client.ship.hopContour({ x: y, y: -x });
  };
  const ride = (frames: number) => flyTogether(world, [client], frames, () => thrustX(-1));
  expect(hop()).toBe(true);
  await ride(20);
  expect(hop()).toBe(true);
  await ride(20);
  // The third hop's poses wait two thirds of a second in the network. The pilot rests out the
  // combo by their own clock and hops again: the server hears those two hops much closer together.
  client.losePose(40);
  expect(hop()).toBe(true);
  await ride(CONTOUR_BRIDGE.comboFrames - 1);
  expect(hop()).toBe(false);
  await ride(1);
  expect(hop()).toBe(true);
  await ride(60);
  const { contourLock } = client.ship;
  expect(contourLock).not.toBeNull();
  expect(actor(latestFrame(pilot), pilot.id).contourLock).toEqual(contourLock);
  expect(client.epochs.size).toBe(1);
});

test('A pilot riding a rail while the network holds their poses for four seconds keeps the ride when they all land', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at, rail } = westboundRail({ x: -5000, y: 3400 });
  const world = await testWorld({
    seed,
    scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  await flyTogether(world, [client], 60, () => cruise(Math.PI));
  // The page keeps painting and flying; one lost segment holds everything it sends, far longer
  // than the second a page may owe after a stall of its own.
  client.losePose(4 * GAME.FPS);
  await flyTogether(world, [client], 6 * GAME.FPS, () => cruise(Math.PI));

  expect(client.epochs.size).toBe(1);
  expect(actor(latestFrame(scout), scout.id).contourLock).toEqual(rail);
});

test('A pilot knocked off a rail whose page then hangs for five seconds flies on from the blow when it paints again', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at, rail } = westboundRail({ x: -4000, y: 4600 });
  const world = await testWorld({
    seed,
    scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  await flyTogether(world, [client], 90, () => cruise(Math.PI));
  // A rock drifts onto the rail right ahead of where the server has the hull, which the pilot's
  // own screen has passed already: only the server feels the blow, and it ends the ride.
  const hull = actor(latestFrame(scout), scout.id);
  world.addRock({
    id: 'loose',
    material: 'rubble',
    size: 15,
    at: alongRail(hull.position, rail, hullRadiusForKit('scout') + 15 + 4),
  });
  let frames = 0;
  while (!actor(latestFrame(scout), scout.id).playerMotion?.kick) {
    frames += 1;
    expect(frames).toBeLessThan(60);
    await flyTogether(world, [client], 1, () => cruise(Math.PI));
  }
  // The news is still on its way when the page hangs.
  client.labour(300);
  await flyTogether(world, [client], 300, () => cruise(Math.PI));
  client.labour(1);
  await flyTogether(world, [client], 60, () => cruise(Math.PI));

  const row = actor(latestFrame(scout), scout.id);
  expect(row.contourLock ?? null).toBeNull();
  expect(gap(row.position, hull.position)).toBeGreaterThan(50);
  expect(client.epochs.size).toBe(1);
});

test('A pilot knocked off a rail while their page is behind flies on from where they are, never put back', async () => {
  // The page paints twice: past a rock whose news the network still holds, then, just after the
  // server read those poses and threw the hull clear, everything it has owed since.
  for (const { oneWay, paintEvery, heldFor } of [
    { oneWay: 2, paintEvery: 40, heldFor: 54 },
    { oneWay: ONE_WAY_FRAMES, paintEvery: 40, heldFor: 55 },
  ]) {
    const seed = 43;
    ensureTerrain(seed);
    const { at, rail } = westboundRail({ x: -5000, y: 3400 });
    const world = await testWorld({
      seed,
      scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
    });
    const scout = world.pilot('Scout');
    const client = new PredictingClient(scout, await scout.frame(), oneWay);
    await flyTogether(world, [client], 30, () => face(Math.PI));
    expect(client.lockContour()).toEqual(rail);
    await flyTogether(world, [client], 75, () => cruise(Math.PI));
    client.labour(paintEvery);
    client.stall(paintEvery + 3);
    client.losePose(heldFor);
    world.addRock({
      id: 'loose',
      material: 'rubble',
      size: 15,
      at: alongRail(client.ship.position, rail, 70),
    });
    await flyTogether(world, [client], 200, () => cruise(Math.PI));

    const delay = `${oneWay} frames away`;
    expect(client.diagnostics.report().kicks, delay).toBeGreaterThan(0);
    expect(actor(latestFrame(scout), scout.id).contourLock ?? null, delay).toBeNull();
    expect(client.epochs.size, delay).toBe(1);
  }
});

test('A pilot who takes a rail just before the news of a rock overlapping their hull rides out of it and keeps the ride', async () => {
  // The frame that brings a rock can put it well inside a hull. A free hull is eased out of it;
  // a rail says where its rider is.
  const seed = 43;
  ensureTerrain(seed);
  const { at, rail } = westboundRail({ x: -5000, y: 3400 });
  const world = await testWorld({
    seed,
    scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  const apart = hullRadiusForKit('scout') + 30 - 24;
  const boulder = {
    x: client.ship.position.x + Math.cos(-0.8) * apart,
    y: client.ship.position.y + Math.sin(-0.8) * apart,
  };
  world.addRock({ id: 'boulder', material: 'metal', size: 30, at: boulder });
  await flyTogether(world, [client], ONE_WAY_FRAMES + 1, () => cruise(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  expect(client.roid('boulder')).toBeUndefined();
  await flyTogether(world, [client], 1, () => cruise(Math.PI));
  const heard = client.roid('boulder');
  assert.ok(heard, 'The rock is news after the rail is taken');
  expect(gap(client.ship.position, heard.position)).toBeLessThan(hullRadiusForKit('scout') + 30);
  await flyTogether(world, [client], 60, () => cruise(Math.PI));

  expect(gap(client.ship.position, boulder)).toBeGreaterThan(apart + 50);
  expect(client.ship.contourLock).toEqual(rail);
  expect(client.epochs.size).toBe(1);
});

test('A pilot who rides a rail into a rock drifting across it bounces off on their own screen and is never put back', async () => {
  // The rock crosses the rail fast enough to be somewhere else a tick later, so a server that met
  // the hull with the rock a tick early would take a near miss for a crash the page never felt. It
  // turns up just after a beat of the ride's wave, too near for the next one to shove it clear.
  for (const { oneWay, warmUp, ahead, abeam, size, drift } of [
    { oneWay: ONE_WAY_FRAMES, warmUp: 100, ahead: 100, abeam: -3, size: 30, drift: -1.5 },
    { oneWay: 2, warmUp: 62, ahead: 140, abeam: 8, size: 20, drift: -0.6 },
  ]) {
    const seed = 43;
    ensureTerrain(seed);
    const { at, rail } = westboundRail({ x: -5000, y: 3400 });
    const world = await testWorld({
      seed,
      scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
    });
    const scout = world.pilot('Scout');
    const client = new PredictingClient(scout, await scout.frame(), oneWay);
    await flyTogether(world, [client], 30, () => face(Math.PI));
    expect(client.lockContour()).toEqual(rail);
    await flyTogether(world, [client], warmUp, () => cruise(Math.PI));
    const crossing = alongRail(client.ship.position, rail, ahead);
    world.addRock({
      id: 'crossing',
      material: 'metal',
      size,
      at: { x: crossing.x, y: crossing.y + abeam },
      velocity: { x: 0, y: drift },
    });
    await flyTogether(world, [client], 110, () => cruise(Math.PI));

    const drifting = `drifting ${drift} px a frame`;
    expect(client.diagnostics.report().localContacts, drifting).toBeGreaterThan(0);
    expect(client.diagnostics.report().kicks, drifting).toBe(0);
    expect(actor(latestFrame(scout), scout.id).health, drifting).toBeGreaterThan(0);
    expect(client.epochs.size, drifting).toBe(1);
  }
});

test('A pilot right beside the server who is clipped off a rail by a rock out of nowhere is thrown off it and flies on', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at, rail } = westboundRail({ x: -5000, y: 3400 });
  const world = await testWorld({
    seed,
    scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), 0);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.lockContour()).toEqual(rail);
  await flyTogether(world, [client], 75, () => cruise(Math.PI));

  // The rock appears a hair clear of the hull, most of the way out to its side.
  const row = actor(latestFrame(scout), scout.id);
  const touching = hullRadiusForKit('scout') + 25;
  const speed = Math.hypot(row.velocity.x, row.velocity.y);
  const [ux, uy] = [row.velocity.x / speed, row.velocity.y / speed];
  const beside = 0.79 * touching;
  const before = Math.sqrt(touching ** 2 - beside ** 2) + 3;
  world.addRock({
    id: 'clipper',
    material: 'metal',
    size: 25,
    at: {
      x: row.position.x + ux * before - uy * beside,
      y: row.position.y + uy * before + ux * beside,
    },
    velocity: { x: 0, y: 0.5 },
  });
  await flyTogether(world, [client], 90, () => cruise(Math.PI));

  expect(client.diagnostics.report().kicks).toBeGreaterThan(0);
  expect(client.ship.contourLock).toBeNull();
  expect(client.epochs.size).toBe(1);
});

test('A pilot gliding to a rail that peters out on a flat hilltop is let go of it by their own page, never put back', async () => {
  // As the slope eases, the same height left to the rail is a longer and longer way to it.
  for (const { at, heading } of [
    { at: { x: -8258, y: -8606 }, heading: 0.8 },
    { at: { x: -8760, y: -225 }, heading: 2.2 },
  ]) {
    const world = await testWorld({
      seed: TERRAIN.DEFAULT_SEED,
      scene: { pilots: [{ name: 'Rider', kit: 'scout', at }], rocks: [], joinProtection: false },
    });
    const rider = world.pilot('Rider');
    const client = new PredictingClient(rider, await rider.frame(), 2);
    await flyTogether(world, [client], 25, () => face(heading));
    await flyTogether(world, [client], 20, () => cruise(heading));
    const rail = client.lockContour();
    let furthest = 0;
    await flyTogether(
      world,
      [client],
      60,
      () => cruise(heading),
      () => {
        if (client.ship.contourLock) {
          furthest = Math.max(furthest, contourLockDistance(client.ship.position, rail));
        }
      }
    );
    expect(furthest, `heading ${heading}`).toBeGreaterThan(CONTOUR_LOCK.hopRadius);
    expect(client.ship.contourLock, `heading ${heading}`).toBeNull();
    expect(client.epochs.size, `heading ${heading}`).toBe(1);
  }
});

test('A pilot who takes a rail in the instant a Hauler’s ram reaches their page is thrown by the ram alone', async () => {
  const at = { x: -6200, y: 6000 };
  const [heading, from] = [4.8, 0.6];
  // The same ram twice: once to learn the frame its news reaches the page, once with the pilot
  // pressing the rail control just before that frame.
  let news: number | undefined;
  for (const press of [false, true]) {
    const world = await testWorld({
      seed: 43,
      scene: {
        pilots: [
          { name: 'Rider', kit: 'scout', at },
          {
            name: 'Rammer',
            kit: 'hauler',
            at: { x: at.x - 127 * Math.cos(from), y: at.y + 127 * Math.sin(from) },
          },
        ],
        rocks: [],
        joinProtection: false,
      },
    });
    const clients = [
      new PredictingClient(world.pilot('Rider'), await world.pilot('Rider').frame(), 2),
      new PredictingClient(world.pilot('Rammer'), await world.pilot('Rammer').frame(), 2),
    ] as const;
    const [rider, rammer] = clients;
    for (let frame = 0; frame < 140; frame++) {
      if (press && frame === news) {
        rider.lockContour();
      }
      await flyTogether(world, clients, 1, (client) =>
        client === rider
          ? cruise(heading, 1.2)
          : cruise(headingTo(rammer.ship.position, rider.ship.position))
      );
      if (!press && rider.diagnostics.report().kicks > 0) {
        news ??= frame;
      }
    }
    expect(news).toBeDefined();
    expect(rider.diagnostics.report().kicks).toBeGreaterThan(0);
    expect(rider.epochs.size, press ? 'taking a rail' : 'flying free').toBe(1);
  }
});

test('A pilot who catches a rail right where it bends away turns once, the short way, onto the way they ride', async () => {
  // They cross a sharp bend heading east, and the line they catch carries them off south.
  const heading = -0.15;
  const bend = { x: 2744, y: 1054.6 };
  const world = await testWorld({
    seed: TERRAIN.DEFAULT_SEED,
    scene: {
      pilots: [
        { name: 'Scout', kit: 'scout', at: { x: bend.x - 220, y: bend.y - 220 * Math.tan(0.15) } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 20, () => face(heading));
  for (let frame = 0; client.ship.position.x < bend.x; frame++) {
    assert(frame < 200, 'the pilot never reached the bend');
    await flyTogether(world, [client], 1, () => cruise(heading));
  }
  const nose = [client.ship.angle];
  client.ship.toggleContourLock();
  expect(client.ship.contourLocked).toBe(true);
  await flyTogether(world, [client], 45, () => {
    nose.push(client.ship.angle);
    return cruise(heading);
  });

  const { velocity } = client.ship;
  const riding = Math.atan2(-velocity.y, velocity.x);
  expect(riding).toBeLessThan(heading - Math.PI / 4);
  expect(Math.abs(client.ship.angle - riding)).toBeLessThan(0.2);
  // Not one frame swings back east.
  for (const [frame, angle] of nose.slice(1).entries()) {
    expect(angle).toBeLessThanOrEqual((nose[frame] as number) + 0.01);
  }
  expect(client.epochs.size).toBe(1);
});

test('A pilot who taps the rail control on and off as they shatter a rubble boulder flies on through the pieces', async () => {
  const start = { x: 2380, y: 940 };
  const heading = 5.7;
  // The boulder comes head on to where the taps have carried the pilot when they meet, a little to
  // one side, so the pilot scrapes along the pieces instead of parting them. It turns up between two
  // beats of the ride's wave, which would shove it clear.
  const boulder = { frame: 40, at: { x: 2605, y: 1000 }, velocity: { x: -2.5, y: 0 } };
  const world = await testWorld({
    seed: TERRAIN.DEFAULT_SEED,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: start }],
      rocks: [],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 20, () => face(heading));
  let [taken, dropped] = [0, 0];
  await flyTogether(world, [client], 130, (_, frame) => {
    if (frame === boulder.frame) {
      const { at, velocity } = boulder;
      world.addRock({ id: 'boulder', material: 'rubble', size: 30, at, velocity });
    }
    if (frame > 30 && frame % 2 === 0) {
      // The engines and the rail change how a ship goes, a step at a time as the server flies them;
      // the control itself never does.
      const going = { ...client.ship.velocity };
      const rode = client.ship.contourLocked;
      client.ship.toggleContourLock();
      expect(client.ship.velocity).toEqual(going);
      taken += client.ship.contourLocked ? 1 : 0;
      dropped += rode ? 1 : 0;
    }
    return cruise(heading);
  });

  expect(taken).toBeGreaterThan(0);
  expect(dropped).toBeGreaterThan(0);
  expect(fragmentsIn(latestFrame(scout)).length).toBeGreaterThan(0);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(1);
  expect(actor(latestFrame(scout), scout.id).health).toBeGreaterThan(0);
  expect(client.epochs.size).toBe(1);
});

test('A pilot whose connection drops while a boulder’s blow is still throwing them flies on from the throw when it is back', async () => {
  const world = await testWorld({
    seed: 60,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 45,
          at: { x: FIELD.x - 140, y: FIELD.y },
          velocity: { x: 4, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), 0);
  for (let frame = 0; client.diagnostics.report().localContacts === 0; frame++) {
    assert.ok(frame < 60, 'The boulder never reached the pilot');
    await flyTogether(world, [client], 1, () => hold);
  }
  await flyTogether(world, [client], 1, () => hold);
  const thrown = actor(latestFrame(scout), scout.id).velocity.x;
  expect(thrown).toBeGreaterThan(1.5 * SHIP.MAX_VELOCITY);
  await scout.drop();
  const back = await world.join('Scout', 'scout', scout.resumeToken);
  const returned = new PredictingClient(back, await back.frame(), 0);
  expect(returned.ship.velocity.x).toBeCloseTo(thrown, 2);
  await flyTogether(world, [returned], 60, () => cruise(0));

  expect(back.id).toBe(scout.id);
  expect(returned.epochs.size).toBe(1);
});

test('A parked pilot a boulder is slung at flies the throw at its full speed, on their own controls', async () => {
  // Faster than any engine: a page flies the first step after the blow at everything it gave, and
  // only then does the throw begin to fade.
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 45,
          at: { x: FIELD.x - 212, y: FIELD.y + 2 },
          velocity: { x: 10, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), 2);
  let fastest = 0;
  await flyTogether(
    world,
    [client],
    80,
    () => hold,
    () => {
      fastest = Math.max(fastest, Math.abs(actor(latestFrame(scout), scout.id).velocity.x));
    }
  );
  expect(fastest).toBeGreaterThan(4 * SHIP.MAX_VELOCITY);
  expect(client.epochs.size).toBe(1);
});

test('A Hauler pushing a rock that another rock has already knocked away flies on, though word of it comes a second late', async () => {
  // The Hauler flies straight down a fast contour behind a rock, onto slower ground. A stray rock
  // knocks that rock out of the way on the server while the pilot's connection holds the news: on
  // their screen they push it on for a second, a bump a step, where the server has nothing.
  const down = -Math.PI / 2;
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Hauler', kit: 'hauler', at: { x: -9_200, y: 8_700 } }],
      rocks: [{ id: 'rock', material: 'rubble', size: 24, at: { x: -9_200, y: 8_800 } }],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Hauler');
  const client = new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 20, () => cruise(down));
  client.stall(60);
  world.addRock({
    id: 'stray',
    material: 'metal',
    size: 30,
    at: { x: -9_144, y: 8_800 },
    velocity: { x: -4, y: 0 },
  });
  await flyTogether(world, [client], 60, () => cruise(down));
  // The page still shows the rock on the Hauler's nose; the server had it swept aside long ago.
  const shown = client.roid('rock');
  assert(shown);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(20);
  expect(gap(shown.position, client.ship.position)).toBeLessThan(80);
  expect(gap(shown.position, rockIn(latestFrame(pilot), 'rock').position)).toBeGreaterThan(40);
  await flyTogether(world, [client], 60, () => cruise(down));
  expect(client.epochs.size).toBe(1);
  expect(client.ship.serverOwnsMotion).toBe(false);
});

test('A parked pilot a boulder hits on their own screen, though another rock has just turned it aside, is thrown and flies on, even when the network holds their word of it for three seconds', async () => {
  for (const heldFrames of [0, 180]) {
    const held = `held ${heldFrames} frames`;
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
        rocks: [
          {
            id: 'boulder',
            material: 'metal',
            size: 30,
            at: { x: FIELD.x - 200, y: FIELD.y },
            velocity: { x: 5, y: 0 },
          },
          // Two more meet well off to the side while the poses are held: news of any rock must not
          // make the server forget where the boulder was going.
          { id: 'north', material: 'metal', size: 30, at: { x: FIELD.x, y: FIELD.y + 500 } },
          {
            id: 'south',
            material: 'metal',
            size: 30,
            at: { x: FIELD.x, y: FIELD.y + 290 },
            velocity: { x: 0, y: 1 },
          },
        ],
        joinProtection: false,
      },
    });
    const pilot = world.pilot('Scout');
    const client = new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);
    await flyTogether(world, [client], 10, () => hold);
    const boulder = rockIn(latestFrame(pilot), 'boulder');
    // Another rock knocks the boulder well clear of the pilot while their connection holds the news:
    // by the time it lands, the boulder has struck them on their own screen.
    client.stall(30);
    client.losePose(heldFrames);
    world.addRock({
      id: 'stray',
      material: 'metal',
      size: 30,
      at: { x: boulder.position.x + boulder.velocity.x * 2, y: boulder.position.y + 62 },
      velocity: { x: 0, y: -5 },
    });
    let fastest = 0;
    await flyTogether(world, [client], 90 + heldFrames, () => {
      fastest = Math.max(fastest, Math.hypot(client.ship.velocity.x, client.ship.velocity.y));
      return hold;
    });
    // The server never saw the two touch, so it sent no kick: the throw was the pilot's own bounce.
    expect(client.diagnostics.report().localContacts, held).toBeGreaterThan(0);
    expect(client.diagnostics.report().kicks, held).toBe(0);
    expect(fastest, held).toBeGreaterThan(1.5 * SHIP.MAX_VELOCITY);
    expect(client.epochs.size, held).toBe(1);
  }
});

/** A boulder on its way to a pilot parked at `FIELD`, there 21 frames after it is put in the world. */
const INCOMING = {
  id: 'boulder',
  material: 'metal',
  size: 24,
  at: { x: FIELD.x - 230, y: FIELD.y },
  velocity: { x: 9, y: 0 },
} as const;

test('A parked pilot a boulder hits on their own screen, though a crewmate has just blown up silk beside it, is thrown and flies on', async () => {
  const silk = { x: FIELD.x - 100, y: FIELD.y - 62 };
  const crewmate = { x: FIELD.x - 220, y: FIELD.y - 150 };
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [
        { name: 'Parked', kit: 'scout', at: FIELD },
        { name: 'Shooter', kit: 'scout', at: crewmate },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const [parked, shooter] = [world.pilot('Parked'), world.pilot('Shooter')];
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  const gunner = new PredictingClient(shooter, await shooter.frame(), 0);
  const clients = [client, gunner] as const;
  placeBoltTarget(world, 'silk', silk);
  await flyTogether(world, clients, 40, (each) =>
    each === gunner ? face(headingTo(crewmate, silk)) : hold
  );
  gunner.fire();
  // The bolt reaches the silk just before the boulder reaches the pilot.
  await flyTogether(world, clients, 15, () => hold);
  world.addRock(INCOMING);
  let blown = false;
  await flyTogether(
    world,
    clients,
    70,
    () => hold,
    () => {
      blown ||= rockIn(latestFrame(parked), 'boulder').velocity.y > 1;
    }
  );
  expect(blown).toBe(true);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot a boulder hits on their own screen, though it has just broken on a ship whose pilot lost their connection, is thrown and flies on', async () => {
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [
        { name: 'Parked', kit: 'scout', at: FIELD },
        { name: 'Gone', kit: 'scout', at: { x: FIELD.x - 118, y: FIELD.y - 16 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const [parked, gone] = [world.pilot('Parked'), world.pilot('Gone')];
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 40, () => hold);
  await gone.drop();
  world.addRock({ ...INCOMING, size: 16 });
  await flyTogether(world, [client], 10, () => hold);
  // The boulder is in pieces on the server, and still on its way on the pilot's screen.
  expect(latestFrame(parked).state.asteroids.some((row) => row.id === 'boulder')).toBe(false);
  expect(client.diagnostics.report().localContacts).toBe(0);
  await flyTogether(world, [client], 60, () => hold);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot a boulder hits on their own screen, though a crewmate has just shot it to pieces, is thrown and flies on', async () => {
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [
        { name: 'Parked', kit: 'scout', at: FIELD },
        { name: 'Shooter', kit: 'scout', at: { x: FIELD.x - 170, y: FIELD.y + 100 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const [parked, shooter] = [world.pilot('Parked'), world.pilot('Shooter')];
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  const gunner = new PredictingClient(shooter, await shooter.frame(), 0);
  const clients = [client, gunner] as const;
  await flyTogether(world, clients, 40, (each) => (each === gunner ? face(Math.PI / 2) : hold));
  gunner.fire();
  // The bolt crosses the boulder's path just as it comes by.
  await flyTogether(world, clients, 12, () => hold);
  world.addRock({ ...INCOMING, material: 'rubble', size: 16 });
  await flyTogether(world, clients, 11, () => hold);
  // The boulder is in pieces on the server, and still on its way on the pilot's screen.
  expect(latestFrame(parked).state.asteroids.some((row) => row.id === 'boulder')).toBe(false);
  expect(client.diagnostics.report().localContacts).toBe(0);
  await flyTogether(world, clients, 60, () => hold);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot a boulder hits on their own screen, though a Hauler’s cable has just caught it, is thrown and flies on', async () => {
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [
        { name: 'Parked', kit: 'scout', at: FIELD },
        { name: 'Hauler', kit: 'hauler', at: { x: FIELD.x - 100, y: FIELD.y - 150 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const [parked, hauler] = [world.pilot('Parked'), world.pilot('Hauler')];
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  const tug = new PredictingClient(hauler, await hauler.frame(), 0);
  const clients = [client, tug] as const;
  await flyTogether(world, clients, 45, (each) => (each === tug ? face(-Math.PI / 2) : hold));
  world.addRock(INCOMING);
  await flyTogether(world, clients, 8, () => hold);
  hauler.send('useAbility');
  await hauler.settle();
  await flyTogether(world, clients, 70, () => hold);
  expect((await hauler.towEvent('attach')).cargoId).toBe('boulder');
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot a boulder hits on their own screen, though a Hauler’s boost has just lit on it, is thrown and flies on', async () => {
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [
        { name: 'Parked', kit: 'scout', at: FIELD },
        { name: 'Hauler', kit: 'hauler', at: { x: FIELD.x - 150, y: FIELD.y - 150 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const [parked, hauler] = [world.pilot('Parked'), world.pilot('Hauler')];
  // A Hauler who has picked up a Boost Coupling.
  world.engine.updatePlayer(hauler.id, { equipment: ['boost_coupling'] });
  hauler.send('setHaulerUtility', { utilityId: 'boost_coupling' });
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 40, () => hold);
  world.addRock(INCOMING);
  await flyTogether(world, [client], 14, () => hold);
  // Couples to the boulder and lights the boost at once.
  hauler.send('useAbility');
  hauler.send('useAbility');
  expect(rockIn(await hauler.frame(), 'boulder').boost?.phase).toBe('burning');
  await flyTogether(world, [client], 70, () => hold);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot a fast boulder hits while the network holds their poses for over a second is thrown and flies on', async () => {
  // By the time the server reads of the blow the boulder is hundreds of px further on.
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        { ...INCOMING, at: { x: FIELD.x - 500, y: FIELD.y + 12 }, velocity: { x: 14, y: 0 } },
      ],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 33, () => hold);
  client.losePose(75);
  await flyTogether(world, [client], 135, () => hold);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot hit by a boulder another rock has just knocked at them is thrown and hurt by it once, though the network holds their word of it for three seconds', async () => {
  // When the server reads of the blow the boulder has long gone, on a course that never ran into
  // the ship from where the boulder first lay.
  const ends: (number | undefined)[] = [];
  for (const heldFrames of [0, 180]) {
    const boulder = { x: FIELD.x + 110, y: FIELD.y };
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [{ name: 'Parked', kit: 'scout', at: FIELD }],
        rocks: [
          { id: 'boulder', material: 'metal', size: 30, at: boulder },
          {
            id: 'stray',
            material: 'metal',
            size: 30,
            at: { x: boulder.x + 200, y: FIELD.y },
            velocity: { x: -4, y: 0 },
          },
        ],
        joinProtection: false,
      },
    });
    const parked = world.pilot('Parked');
    const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
    await flyTogether(world, [client], 6, () => hold);
    client.losePose(heldFrames);
    const { hop, fastest } = await watchGlide(world, client, 'boulder', 240, hold);
    // On the pilot's own screen the boulder glides, and never hops as word of the blow lands.
    expect(hop, `held ${heldFrames}`).toBeLessThan(fastest + 0.5);
    const report = client.diagnostics.report();
    expect(report.localContacts, `held ${heldFrames}`).toBeGreaterThan(0);
    expect(report.kicks, `held ${heldFrames}`).toBe(0);
    expect(client.epochs.size, `held ${heldFrames}`).toBe(1);
    ends.push(world.engine.getPlayer(parked.id)?.health);
  }
  expect(ends[0]).toBeLessThan(SHIP.MAX_HEALTH);
  expect(ends[1]).toBe(ends[0]);
});

test('A boulder another rock knocks out of a flying pilot’s way glides off on their screen, though the network holds word of their flight for a second', async () => {
  // Followed back past the knock, the way the boulder leaves runs through where the ship was then.
  const boulder = { x: FIELD.x + 120, y: FIELD.y - 75 };
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Flying', kit: 'scout', at: FIELD }],
      rocks: [
        { id: 'boulder', material: 'metal', size: 26, at: boulder },
        {
          id: 'stray',
          material: 'metal',
          size: 26,
          at: { x: FIELD.x - 143, y: FIELD.y + 69 },
          velocity: { x: 4.39, y: -2.4 },
        },
      ],
      joinProtection: false,
    },
  });
  const flying = world.pilot('Flying');
  const client = new PredictingClient(flying, await flying.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 20, () => cruise(0));
  client.losePose(60);
  const { hop, fastest } = await watchGlide(world, client, 'boulder', 120, cruise(0));
  expect(fastest).toBeGreaterThan(1);
  expect(hop).toBeLessThan(fastest + 0.5);
  expect(client.epochs.size).toBe(1);
});

test('A boulder knocked onto a pilot parked against a wall is never flung off faster than it came, though the network holds word of it for two seconds', async () => {
  // The boulder runs through the ship on the server and turns off the wall behind it before the
  // server reads of the blow, then of every step the ship took pressed against it.
  const boulder = { x: FIELD.x + 110, y: FIELD.y };
  const knock = 4;
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Parked', kit: 'scout', at: FIELD }],
      rocks: [
        { id: 'boulder', material: 'metal', size: 30, at: boulder },
        {
          id: 'stray',
          material: 'metal',
          size: 30,
          at: { x: boulder.x + 200, y: FIELD.y },
          velocity: { x: -knock, y: 0 },
        },
        { id: 'wall', material: 'metal', size: 60, at: { x: FIELD.x - 92, y: FIELD.y } },
      ],
      joinProtection: false,
    },
  });
  const parked = world.pilot('Parked');
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 6, () => hold);
  client.losePose(120);
  const { hop, fastest } = await watchGlide(world, client, 'boulder', 240, hold);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  expect(fastest).toBeGreaterThan(1);
  expect(fastest).toBeLessThan(knock);
  // Nor does it leap across their own screen.
  expect(hop).toBeLessThan(2 * knock);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot is never moved by a boulder another rock knocks away from beside them, though the network holds their poses for two seconds', async () => {
  // The way the boulder leaves, followed back past the knock, runs through the ship.
  const boulder = { x: FIELD.x + 98, y: FIELD.y };
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Parked', kit: 'scout', at: FIELD }],
      rocks: [
        { id: 'boulder', material: 'metal', size: 30, at: boulder },
        {
          id: 'stray',
          material: 'metal',
          size: 30,
          at: { x: boulder.x - 356, y: boulder.y - 206 },
          velocity: { x: 7.23, y: 3.42 },
        },
      ],
      joinProtection: false,
    },
  });
  const parked = world.pilot('Parked');
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 6, () => hold);
  client.losePose(120);
  await flyTogether(world, [client], 180, () => hold);
  expect(gap(rockIn(latestFrame(parked), 'boulder').position, boulder)).toBeGreaterThan(100);
  expect(client.ship.position).toEqual(FIELD);
  expect(client.epochs.size).toBe(1);
});

test('A parked pilot a fast boulder hits in the very moment a crewmate fires up their tool is thrown and flies on', async () => {
  // The server answers the tool at once with a snapshot of the tick it last sent, and that sets the
  // pilot's clock back a tick: a boulder's whole step at this speed. The tool is used a frame later
  // each time, so once it is as the boulder meets the ship.
  for (let used = 10; used < 14; used++) {
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [
          { name: 'Parked', kit: 'scout', at: FIELD },
          { name: 'Crewmate', kit: 'scout', at: { x: FIELD.x, y: FIELD.y + 400 } },
        ],
        rocks: [],
        joinProtection: false,
      },
    });
    const [parked, crewmate] = [world.pilot('Parked'), world.pilot('Crewmate')];
    const client = new PredictingClient(parked, await parked.frame(), 5);
    const mate = new PredictingClient(crewmate, await crewmate.frame(), 0);
    await flyTogether(world, [client, mate], 20, () => hold);
    world.addRock({
      id: 'boulder',
      material: 'metal',
      size: 30,
      at: { x: FIELD.x - 230, y: FIELD.y },
      velocity: { x: 9, y: 0 },
    });
    await flyTogether(world, [client, mate], 40, (pilot, frame) => {
      if (pilot === mate && frame === used) {
        crewmate.send('useAbility');
      }
      return hold;
    });
    expect(client.diagnostics.report().localContacts, `used on ${used}`).toBeGreaterThan(0);
    expect(client.epochs.size, `used on ${used}`).toBe(1);
  }
});

test('A pilot leaning on a boulder flies on when a stray rock slams into its far side, even as their connection finds a shorter way', async () => {
  // The page has the boulder struck on the same tick the server will, and says so before the server
  // gets there: a moment before, or several ticks when the network has just got quicker.
  const boulder = { x: FIELD.x + hullRadiusForKit('scout') + 32, y: FIELD.y };
  for (const quicker of [0, 6]) {
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [{ name: 'Leaning', kit: 'scout', at: FIELD }],
        rocks: [
          { id: 'boulder', material: 'metal', size: 30, at: boulder },
          {
            id: 'stray',
            material: 'metal',
            size: 30,
            at: { x: boulder.x + 260, y: FIELD.y },
            velocity: { x: -9, y: 0 },
          },
        ],
        joinProtection: false,
      },
    });
    const leaning = world.pilot('Leaning');
    const client = new PredictingClient(leaning, await leaning.frame(), ONE_WAY_FRAMES);
    await flyTogether(world, [client], 14, () => cruise(0));
    client.quicken(ONE_WAY_FRAMES - quicker);
    await flyTogether(world, [client], 66, () => cruise(0));
    // Thrown back the way they came, faster than they could ever have flown it.
    expect(client.ship.position.x, `${quicker} quicker`).toBeLessThan(FIELD.x);
    expect(client.epochs.size, `${quicker} quicker`).toBe(1);
  }
});

/**
 * A stray rock about to strike the boulder a Scout parked at `FIELD` leans on. A page that hears of it
 * six ticks sooner than it did says how the blow threw its hull before the server gets there, and the
 * server holds that word until it does.
 */
const STRUCK_WHILE_LEANT_ON = [
  {
    id: 'boulder',
    material: 'metal',
    size: 30,
    at: { x: FIELD.x + hullRadiusForKit('scout') + 32, y: FIELD.y },
  },
  {
    id: 'stray',
    material: 'metal',
    size: 30,
    at: { x: FIELD.x + hullRadiusForKit('scout') + 292, y: FIELD.y },
    velocity: { x: -9, y: 0 },
  },
] as const;

test('A pilot who takes their ship over on another page flies on from where that page has it, whatever the old one had said and the server had yet to judge', async () => {
  for (const lost of ['taken over', 'dropped'] as const) {
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [{ name: 'Leaning', kit: 'scout', at: FIELD }],
        rocks: STRUCK_WHILE_LEANT_ON,
        joinProtection: false,
      },
    });
    const leaning = world.pilot('Leaning');
    const client = new PredictingClient(leaning, await leaning.frame(), ONE_WAY_FRAMES);
    await flyTogether(world, [client], 14, () => cruise(0));
    client.quicken(ONE_WAY_FRAMES - 6);
    await flyTogether(world, [client], 13, () => cruise(0));
    const before = actor(await leaning.frame(), leaning.id);
    if (lost === 'dropped') {
      await leaning.drop();
    }
    const pilot = await world.join('Leaning', 'scout', leaning.resumeToken);
    await world.step(1);
    const after = actor(await pilot.frame(), pilot.id);
    expect(gap(after.position, before.position), lost).toBe(0);
    expect(after.playerMotion?.ack, lost).toBe(before.playerMotion?.ack);
  }
});

test('A crewmate sees the engine of a pilot whose page has closed go out and stay out, whatever that page had said and the server had yet to judge', async () => {
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [
        { name: 'Leaning', kit: 'scout', at: FIELD },
        { name: 'Crewmate', kit: 'scout', at: { x: FIELD.x, y: FIELD.y + 300 } },
      ],
      rocks: STRUCK_WHILE_LEANT_ON,
      joinProtection: false,
    },
  });
  const [leaning, crewmate] = [world.pilot('Leaning'), world.pilot('Crewmate')];
  const client = new PredictingClient(leaning, await leaning.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 14, () => cruise(0));
  client.quicken(ONE_WAY_FRAMES - 6);
  await flyTogether(world, [client], 13, () => cruise(0));
  expect(actor(await crewmate.frame(), leaning.id).thrusting).toBe(true);
  await leaning.drop();
  for (let frame = 0; frame < 2 * ONE_WAY_FRAMES; frame++) {
    expect(actor(await crewmate.frame(), leaning.id).thrusting, `frame ${frame}`).toBe(false);
    await world.step(1);
  }
});

test('A parked pilot two boulders hit at once, from two sides, is thrown by both and flies on', async () => {
  // Each boulder's throw is more than the other alone could give the ship.
  const away = hullRadiusForKit('scout') + 30 + 60;
  const boulder = { material: 'metal', size: 30 } as const;
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Parked', kit: 'scout', at: FIELD }],
      rocks: [
        {
          ...boulder,
          id: 'from the west',
          at: { x: FIELD.x - away, y: FIELD.y },
          velocity: { x: 2, y: 0 },
        },
        {
          ...boulder,
          id: 'from the north',
          at: { x: FIELD.x, y: FIELD.y - away },
          velocity: { x: 0, y: 2 },
        },
      ],
      joinProtection: false,
    },
  });
  const parked = world.pilot('Parked');
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 80, () => hold);
  expect(client.ship.position.x).toBeGreaterThan(FIELD.x + 20);
  expect(client.ship.position.y).toBeGreaterThan(FIELD.y + 20);
  expect(client.epochs.size).toBe(1);
});

test('A pilot thrown by a boulder who fires, or switches tabs, before the throw has faded flies on from it', async () => {
  // Neither flies a step, so neither may use up any of the throw the server still allows the hull.
  for (const meanwhile of ['fires', 'switches tabs'] as const) {
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
        rocks: [
          {
            id: 'boulder',
            material: 'metal',
            size: 45,
            at: { x: FIELD.x - 212, y: FIELD.y + 2 },
            velocity: { x: 10, y: 0 },
          },
        ],
        joinProtection: false,
      },
    });
    const scout = world.pilot('Scout');
    const client = new PredictingClient(scout, await scout.frame(), 2);
    let frames = 0;
    while (client.diagnostics.report().localContacts === 0) {
      frames += 1;
      expect(frames, meanwhile).toBeLessThan(60);
      await flyTogether(world, [client], 1, () => cruise(0));
    }
    await flyTogether(world, [client], 5, () => cruise(0));
    expect(Math.abs(client.ship.velocity.x), meanwhile).toBeGreaterThan(2 * SHIP.MAX_VELOCITY);
    if (meanwhile === 'fires') {
      client.fire();
    } else {
      client.labour(Number.POSITIVE_INFINITY);
      await flyTogether(world, [client], 30, () => hold);
      client.stillHere();
      await flyTogether(world, [client], 30, () => hold);
      client.labour(1);
      // What a shown tab does (`GameController.resetPresentationClock`).
      client.clock.resync();
    }
    await flyTogether(world, [client], 60, () => cruise(0));

    expect(actor(latestFrame(scout), scout.id).position.x, meanwhile).toBeGreaterThan(FIELD.x + 50);
    expect(client.epochs.size, meanwhile).toBe(1);
  }
});

test('Two pilots who meet one boulder in the same second, before either hears of the other’s blow, both fly on at their own controls', async () => {
  // The parked pilot meets the boulder where it was heading before their crewmate knocked it, and
  // the crewmate meets another side of it than the server has facing them.
  for (const { kit, material, size, away, rammer } of [
    { kit: 'hauler', material: 'metal', size: 30, away: 197, rammer: { x: -53, y: -99 } },
    { kit: 'scout', material: 'rubble', size: 45, away: 188, rammer: { x: -52, y: -72 } },
  ] as const) {
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [
          { name: 'Parked', kit: 'scout', at: FIELD },
          { name: 'Rammer', kit, at: { x: FIELD.x + rammer.x, y: FIELD.y + rammer.y } },
        ],
        rocks: [
          {
            id: 'boulder',
            material,
            size,
            at: { x: FIELD.x - away, y: FIELD.y },
            velocity: { x: 4, y: 0 },
          },
        ],
        joinProtection: false,
      },
    });
    const clients = [
      new PredictingClient(
        world.pilot('Parked'),
        await world.pilot('Parked').frame(),
        ONE_WAY_FRAMES
      ),
      new PredictingClient(
        world.pilot('Rammer'),
        await world.pilot('Rammer').frame(),
        ONE_WAY_FRAMES
      ),
    ] as const;
    await flyTogether(world, clients, 110, (client) =>
      client === clients[0] ? hold : cruise(-Math.PI / 2)
    );
    for (const client of clients) {
      const label = `${client.pilot.id} beside a ${kit}`;
      expect(client.diagnostics.report().localContacts, label).toBeGreaterThan(0);
      expect(client.epochs.size, label).toBe(1);
    }
  }
});

test('A parked pilot a knocked boulder drifts into as it slows to the belt’s pace keeps their own controls', async () => {
  // The boulder meets the page still faster than the belt drifts. By the time word of that bounce
  // crosses 150 ms of connection, the server's boulder has slowed to the belt's own pace.
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 30,
          at: { x: FIELD.x - 88, y: FIELD.y },
          velocity: { x: 3, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const scout = world.pilot('Scout');
  const client = new PredictingClient(scout, await scout.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 100, () => hold);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  expect(client.epochs.size).toBe(1);
});

test('A pilot parked beside a rock a crewmate shatters is never hit by a piece flying the other way, and sees every piece where the server has it, though their page hangs or the network holds their poses through the break', async () => {
  // Three pieces fly off: two past the parked pilot on either side, the third straight away from
  // them. Run back along its flight to before the break, that third one would cross their ship.
  const size = 40;
  expect(fragmentCount(size)).toBe(3);
  const pieces = ['fragment-1', 'fragment-2', 'fragment-3'];
  for (const trouble of ['page hangs', 'network holds poses'] as const) {
    const rock = { x: FIELD.x - 90, y: FIELD.y };
    const world = await testWorld({
      seed: 62,
      scene: {
        pilots: [
          { name: 'Parked', kit: 'scout', at: FIELD },
          { name: 'Shooter', kit: 'scout', at: { x: rock.x - 40, y: rock.y + 148 } },
        ],
        rocks: [{ id: 'rock', material: 'ice', size, at: rock, cracked: true }],
        joinProtection: false,
      },
    });
    const parked = world.pilot('Parked');
    const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
    const drawn = new PredictedAgainstServer(parked, client, pieces);
    await flyTogether(world, [client], 20, () => hold);
    const { health } = actor(latestFrame(parked), parked.id);
    // The first step the trouble holds up is flown for the tick after this one.
    const heldAfter = Math.round(client.clock.predictionTick());
    if (trouble === 'page hangs') {
      client.labour(55);
    } else {
      client.losePose(55);
    }
    await world.fire(world.pilot('Shooter'), 'rock');
    await flyTogether(
      world,
      [client],
      100,
      () => hold,
      () => drawn.record()
    );

    expect(
      fragmentsIn(latestFrame(parked)).map((piece) => piece.id),
      trouble
    ).toEqual(pieces);
    // The rock broke at the right moment for the trouble to matter: on the tick that first held-up
    // step was flown for, the third piece, run back past the break, is still flying into the ship.
    const { tick } = latestFrame(parked);
    const away = structuredClone(rockIn(latestFrame(parked), 'fragment-2'));
    driftRock(away, heldAfter + 1 - tick);
    expect(gap(away.position, FIELD), trouble).toBeLessThan(hullRadiusForKit('scout') + away.size);
    expect(away.position.x, trouble).toBeGreaterThan(FIELD.x);
    expect(away.velocity.x, trouble).toBeLessThan(0);
    const { localContacts, kicks } = client.diagnostics.report();
    expect({ localContacts, kicks }, trouble).toEqual({ localContacts: 0, kicks: 0 });
    expect(actor(latestFrame(parked), parked.id).health, trouble).toBe(health);
    expect(client.epochs.size, trouble).toBe(1);
    for (const piece of pieces) {
      const { worst, compared } = drawn.worst(piece);
      expect(compared, `${trouble}: ${piece}`).toBeGreaterThan(0);
      expect(worst, `${trouble}: ${piece}`).toBeLessThan(0.5);
    }
  }
});
