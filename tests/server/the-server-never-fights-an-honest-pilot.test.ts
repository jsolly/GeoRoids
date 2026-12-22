/* @vitest-environment node */
import assert from 'node:assert/strict';
import { expect, it as test } from 'vitest';
import { SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_LOCK, contourLockDistance, contourRailVelocity } from '../../shared/contourLock';
import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import { TOW_SPRING } from '../../shared/physics/towSpring';
import { hullRadiusForKit } from '../../shared/shipKits';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain } from '../../shared/terrainField';
import {
  actor,
  alongRail,
  closeTo,
  cruise,
  face,
  flyTogether,
  gap,
  hold,
  latchAhead,
  latestFrame,
  PredictingClient,
  reflectiveMetalRock,
  rockIn,
  serverTick,
  slackOn,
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
  const { at: railAt, rail } = westboundRail({ x: -6200, y: 6000 });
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
  await flyTogether(world, [client], 175, () => cruise(heading));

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
  const world = await testWorld({
    seed: 60,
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
    const { at, rail } = westboundRail({ x: -6200, y: 6000 });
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

test('A pilot who locks a rail just as the network holds their poses for a second keeps the ride when they all land at once', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at } = westboundRail({ x: -6200, y: 6000 });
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

test('A pilot knocked off a rail whose page then hangs for five seconds is put back once, however long they take to answer', async () => {
  const seed = 43;
  ensureTerrain(seed);
  const { at, rail } = westboundRail({ x: -6200, y: 6000 });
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
  const riding = hull.playerMotion?.epoch;
  while (actor(latestFrame(scout), scout.id).playerMotion?.epoch === riding) {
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
  expect(row.playerMotion?.mode).toBe('free');
  expect(gap(row.position, hull.position)).toBeGreaterThan(50);
  expect(client.epochs.size).toBe(2);
});

test('A pilot thrown by a heavy Hauler just before their page hangs flies on at the speed they were thrown', async () => {
  // Slow ground: the throw is faster than the hull's own engines carry it here.
  const at = { x: FIELD.x + 1_000, y: FIELD.y + 300 };
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [
        { name: 'Thrown', kit: 'scout', at },
        { name: 'Hauler', kit: 'hauler', at: { x: at.x - 160, y: at.y } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const [thrown, hauler] = [world.pilot('Thrown'), world.pilot('Hauler')];
  const clients = [
    new PredictingClient(thrown, await thrown.frame(), ONE_WAY_FRAMES),
    new PredictingClient(hauler, await hauler.frame(), ONE_WAY_FRAMES),
  ] as const;
  const [client] = clients;
  const crew = (of: PredictingClient) => (of === client ? face(0) : thrustX(1));
  let frames = 0;
  while (client.diagnostics.report().kicks === 0) {
    frames += 1;
    expect(frames).toBeLessThan(240);
    await flyTogether(world, clients, 1, crew);
  }
  // The page hangs for three seconds and flies one of them: the throw fades by the steps it flew,
  // not by the time that passed.
  client.labour(180);
  await flyTogether(world, clients, 180, () => thrustX(1));
  client.labour(1);
  await flyTogether(world, clients, 60, () => thrustX(1));
  expect(client.epochs.size).toBe(1);
});
