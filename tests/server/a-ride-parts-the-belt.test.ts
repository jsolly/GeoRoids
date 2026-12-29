/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { rockMiningHealth } from '../../shared/asteroidScale';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_LOCK, contourLockSpeed } from '../../shared/contourLock';
import { hullImpactDamage, IMPACT } from '../../shared/physics/impact';
import { hullRadiusForKit } from '../../shared/shipKits';
import { ensureTerrain } from '../../shared/terrainField';
import {
  actor,
  alongRail,
  besideRail,
  cruise,
  face,
  flyTogether,
  gap,
  hold,
  latchAhead,
  latestFrame,
  PredictingClient,
  RIDE_SCENE,
  riding,
  rockIn,
  rockSpread,
  speedOf,
  testWorld,
  theOtherWay,
  westboundRail,
} from './server.helpers';

const WEST = cruise(Math.PI);
const RIDE_SPEED = contourLockSpeed(SHIP.MAX_VELOCITY);
/** A ride this old has a beat of its wave just behind it, on the server too, and none due for a while. */
const JUST_AFTER_A_BEAT = GAME.FPS + RIDE_SCENE.oneWayFrames + 3;
/** Far enough on for a rock to reach the rider's page, and reached before the next beat. */
const BEFORE_THE_NEXT_BEAT = 165;
/** Frames into a second of the ride in which its beat has reached the server and its push the pilots. */
const PUSHED_AND_SEEN = 35;
/** What a pilot needs to let go, hop or brake once the line ahead turns red, in frames. */
const TIME_TO_ACT = 1.5 * GAME.FPS;

test('A rider’s wave parts the belt ahead: light rocks fly, middling ones slide clear and the heaviest barely stirs, alike on every page and at no gain or harm', async () => {
  const { world, client, partner, rail } = await riding('scout');
  const from = { ...client.ship.position };
  // A little off the middle of the line each, so the side the wave sends them to is no toss-up.
  for (const [id, material, size, distance] of [
    ['light', 'ice', 14, 340],
    ['middling', 'rubble', 34, 460],
    ['heaviest', 'metal', 84, 640],
  ] as const) {
    world.addRock({ id, material, size, at: besideRail(from, rail, distance, 4) });
  }
  const { health, score, cargo } = actor(latestFrame(client.pilot), client.pilot.id);
  // The first change of each rock's velocity is the push the wave gave it.
  const pushed = new Map<string, number>();
  await flyTogether(
    world,
    [client, partner],
    // Until the ride has come past the two it moved and is not yet at the third.
    125,
    (each) => (each === client ? WEST : hold),
    () => {
      for (const id of ['light', 'middling', 'heaviest']) {
        const seen = latestFrame(client.pilot).state.asteroids.find((row) => row.id === id);
        if (seen && speedOf(seen) > 0 && !pushed.has(id)) {
          pushed.set(id, speedOf(seen));
        }
      }
    }
  );

  const [light = 0, middling = 0, heaviest = 0] = ['light', 'middling', 'heaviest'].map((id) =>
    pushed.get(id)
  );
  expect(light).toBeGreaterThan(1.5 * middling);
  expect(middling).toBeGreaterThan(2 * heaviest);
  expect(heaviest).toBeGreaterThan(0);
  expect(heaviest).toBeLessThan(0.4);
  // The two went off the line, one push a second and none between, and the ride went by untouched.
  const frame = latestFrame(client.pilot);
  expect(client.diagnostics.report().localContacts).toBe(0);
  expect(client.ship.contourLock).toEqual(rail);
  expect(speedOf(client.ship)).toBeCloseTo(RIDE_SPEED, 6);
  const own = actor(frame, client.pilot.id);
  expect([own.health, own.score, own.cargo, frame.state.loot]).toEqual([health, score, cargo, []]);
  for (const id of ['light', 'middling']) {
    const rock = rockIn(frame, id);
    expect(rock.health, id).toBe(rockMiningHealth(rock));
  }
  expect(client.epochs.size).toBe(1);
  for (const id of ['light', 'middling', 'heaviest']) {
    expect(rockSpread([client, partner], id), id).toBeLessThan(2);
  }
});

test('Each beat of a ride’s wave pushes harder than the one before for the first four seconds, and is one push and no lasting force', async () => {
  const pushes: number[] = [];
  const { world, client, rail } = await riding('hauler', { frames: 1 });
  for (let second = 0; second < 4; second++) {
    // A fresh rock, too far ahead for the beat just gone, that one push does not clear off the line.
    const at = besideRail(client.ship.position, rail, 480, 4);
    world.addRock({ id: `${second}`, material: 'metal', size: 60, at });
    const speeds: number[] = [];
    await flyTogether(
      world,
      [client],
      PUSHED_AND_SEEN,
      () => WEST,
      () => {
        const rock = latestFrame(client.pilot).state.asteroids.find(
          (row) => row.id === `${second}`
        );
        const speed = rock ? speedOf(rock) : 0;
        if (speed !== (speeds.at(-1) ?? 0)) {
          speeds.push(speed);
        }
      }
    );
    expect(speeds.length, `second ${second}`).toBe(1);
    pushes.push(...speeds);
    world.engine.asteroidLifecycle.remove(`${second}`);
    await flyTogether(world, [client], GAME.FPS - PUSHED_AND_SEEN, () => WEST);
  }
  for (const [i, push] of pushes.entries()) {
    expect(push).toBeGreaterThan(1.1 * (pushes[i - 1] ?? 0));
  }
});

test('A rider sees the rocks ahead go with the beat itself, not a trip to the server and back later', async () => {
  const { world, client, rail } = await riding('scout', { frames: 30 });
  world.addRock({
    id: 'ahead',
    material: 'rubble',
    size: 20,
    at: besideRail(client.ship.position, rail, 420, 4),
  });
  let seenBy = 0;
  let heardBy = 0;
  await flyTogether(
    world,
    [client],
    PUSHED_AND_SEEN + GAME.FPS,
    () => WEST,
    (frame) => {
      const drawn = client.roid('ahead');
      if (!seenBy && drawn && speedOf(drawn) > 0) {
        seenBy = frame;
      }
      const heard = latestFrame(client.pilot).state.asteroids.find((row) => row.id === 'ahead');
      if (!heardBy && heard && speedOf(heard) > 0) {
        heardBy = frame;
      }
    }
  );
  // The server sends a beat's push once it has read the pose, and the news then has a trip to make.
  expect(seenBy).toBeGreaterThan(0);
  expect(heardBy + RIDE_SCENE.oneWayFrames - seenBy).toBeGreaterThan(1.5 * RIDE_SCENE.oneWayFrames);
  expect(client.epochs.size).toBe(1);
});

test('The wave leaves alone a rock beside a crewmate’s ship', async () => {
  const { world, client, partner, rail } = await riding('scout');
  const from = { ...client.ship.position };
  const near = besideRail(from, rail, 420, 40);
  world.place(
    partner.pilot,
    besideRail(from, rail, 420, 40 + 20 + 1.8 * hullRadiusForKit('scout'))
  );
  world.addRock({ id: 'beside', material: 'rubble', size: 20, at: near });
  world.addRock({ id: 'loose', material: 'rubble', size: 20, at: besideRail(from, rail, 300, 20) });
  await flyTogether(world, [client], 70, () => WEST);
  const frame = latestFrame(client.pilot);
  expect(speedOf(rockIn(frame, 'loose'))).toBeGreaterThan(0.5);
  expect(speedOf(rockIn(frame, 'beside'))).toBe(0);
});

test('The wave leaves alone a rock a crewmate has on their tow cable, and shoves the loose one beside it', async () => {
  ensureTerrain(RIDE_SCENE.seed);
  const { at, rail } = westboundRail(RIDE_SCENE.near);
  const onTheLine = alongRail(at, rail, 480);
  const world = await testWorld({
    seed: RIDE_SCENE.seed,
    scene: {
      pilots: [
        { name: 'Rider', kit: 'scout', at },
        // Its cable is longer than the reach within which it would keep a loose rock still.
        { name: 'Hauler', kit: 'hauler', at: { x: onTheLine.x - 200, y: onTheLine.y } },
      ],
      rocks: [
        { id: 'towed', material: 'rubble', size: 20, at: onTheLine },
        { id: 'loose', material: 'rubble', size: 20, at: alongRail(at, rail, 400) },
      ],
      joinProtection: false,
    },
  });
  const [rider, hauler] = await Promise.all(
    ['Rider', 'Hauler'].map(async (name) => {
      const pilot = world.pilot(name);
      return new PredictingClient(pilot, await pilot.frame(), RIDE_SCENE.oneWayFrames);
    })
  );
  if (!rider || !hauler) {
    throw new Error('Both pilots join');
  }
  await latchAhead(world, [hauler], [rider]);
  expect(actor(latestFrame(rider.pilot), hauler.pilot.id).towCable?.targetId).toBe('towed');
  const pages = [rider, hauler];
  await flyTogether(world, pages, 30, (each) => (each === rider ? face(Math.PI) : hold));
  const towed = { ...rockIn(latestFrame(rider.pilot), 'towed') };
  rider.lockContour();
  await flyTogether(world, pages, 25, (each) => (each === rider ? WEST : hold));
  const frame = latestFrame(rider.pilot);
  expect(speedOf(rockIn(frame, 'loose'))).toBeGreaterThan(0.5);
  expect(Math.abs(speedOf(rockIn(frame, 'towed')) - speedOf(towed))).toBeLessThan(0.1);
});

test('A pilot who holds Brake on a line slows smoothly to a crawl, still locked to it, and gathers speed again once it is let go', async () => {
  const { world, client, rail } = await riding('scout');
  const speeds = [speedOf(client.ship)];
  const note = () => speeds.push(speedOf(client.ship));
  await flyTogether(world, [client], 90, () => hold, note);
  const crawl = speeds.at(-1) ?? 0;
  expect(crawl).toBeGreaterThan(0);
  expect(crawl).toBeLessThan(0.3 * SHIP.MAX_VELOCITY);
  const steps = speeds.slice(1).map((speed, i) => (speeds[i] ?? 0) - speed);
  expect(Math.min(...steps)).toBeGreaterThan(-1e-6);
  expect(Math.max(...steps)).toBeLessThan(0.05 * RIDE_SPEED);
  expect(actor(latestFrame(client.pilot), client.pilot.id).contourLock).toEqual(rail);
  await flyTogether(world, [client], 2 * GAME.FPS, () => WEST);
  expect(client.ship.contourLock).toEqual(rail);
  expect(speedOf(client.ship)).toBeCloseTo(RIDE_SPEED, 6);
  expect(client.epochs.size).toBe(1);
});

test('A rock little lighter than a rider’s hull tumbles off the shouldered blow whole, a far lighter one shatters, and either costs half what the blow would in free flight', async () => {
  for (const { size, survives } of [
    { size: 13, survives: true },
    { size: 5, survives: false },
  ]) {
    const { world, client, rail } = await riding('scout', { frames: JUST_AFTER_A_BEAT });
    const at = besideRail(client.ship.position, rail, BEFORE_THE_NEXT_BEAT, 3);
    world.addRock({ id: 'struck', material: 'rubble', size, at });
    const { health } = actor(latestFrame(client.pilot), client.pilot.id);
    let slowest = RIDE_SPEED;
    await flyTogether(
      world,
      [client],
      JUST_AFTER_A_BEAT,
      () => WEST,
      () => {
        slowest = Math.min(slowest, speedOf(client.ship));
      }
    );
    const frame = latestFrame(client.pilot);
    const struck = frame.state.asteroids.find((row) => row.id === 'struck');
    expect(client.ship.contourLock, `${size}`).toEqual(rail);
    expect(client.diagnostics.report().localContacts, `${size}`).toBeGreaterThan(0);
    expect(struck !== undefined, `${size}`).toBe(survives);
    if (struck) {
      expect(speedOf(struck)).toBeGreaterThan(1);
      const lost = health - actor(frame, client.pilot.id).health;
      expect(lost).toBe(hullImpactDamage(IMPACT.HULL_HARM) / 2);
    }
    expect(client.epochs.size, `${size}`).toBe(1);
  }
});

test('A rock a rider shatters is out of the way at once, and one met square on slides off the bow within half a second', async () => {
  for (const { kit, material, size, shatters } of [
    { kit: 'scout', material: 'ice', size: 8, shatters: true },
    { kit: 'hauler', material: 'rubble', size: 28, shatters: false },
  ] as const) {
    const { world, client, rail } = await riding(kit, { frames: JUST_AFTER_A_BEAT });
    const at = alongRail(client.ship.position, rail, BEFORE_THE_NEXT_BEAT + 25);
    world.addRock({ id: 'square', material, size, at });
    let struck = 0;
    let touching = 0;
    await flyTogether(
      world,
      [client],
      JUST_AFTER_A_BEAT,
      () => WEST,
      () => {
        const rock = client.roid('square');
        if (!rock) {
          return;
        }
        const reach = hullRadiusForKit(kit) + size;
        if (rock.health > 0 && gap(rock.position, client.ship.position) < reach + 0.5) {
          touching += 1;
        }
        struck = client.diagnostics.report().localContacts;
      }
    );
    expect(struck, kit).toBeGreaterThan(0);
    expect(client.ship.contourLock, kit).toEqual(rail);
    if (shatters) {
      expect([struck, touching], kit).toEqual([1, 0]);
    } else {
      expect(touching, kit).toBeLessThan(0.5 * GAME.FPS);
    }
  }
});

test('Two crewmates riding one line at each other both see it red in time to act', async () => {
  ensureTerrain(RIDE_SCENE.seed);
  const { at, rail } = westboundRail(RIDE_SCENE.near);
  const apart = alongRail(at, rail, 1000);
  const world = await testWorld({
    seed: RIDE_SCENE.seed,
    scene: {
      pilots: [
        { name: 'Westbound', kit: 'scout', at },
        { name: 'Eastbound', kit: 'scout', at: apart },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const pages = await Promise.all(
    ['Westbound', 'Eastbound'].map(async (name) => {
      const pilot = world.pilot(name);
      return new PredictingClient(pilot, await pilot.frame(), RIDE_SCENE.oneWayFrames);
    })
  );
  const [west, east] = pages;
  await flyTogether(world, pages, 30, (each) => face(each === west ? Math.PI : 0));
  expect(west?.lockContour()).toEqual(rail);
  expect(east?.lockContour()).toEqual(theOtherWay(rail));
  // How long each page has shown the line red without a break, up to where the hulls touch.
  const red = pages.map(() => 0);
  let touching = false;
  for (let frame = 0; frame < 5 * GAME.FPS && !touching; frame++) {
    await flyTogether(world, pages, 1, (each) => cruise(each === west ? Math.PI : 0));
    const [one, other] = pages.map(({ ship }) => ship.position);
    touching = one && other ? gap(one, other) < 2 * hullRadiusForKit('scout') : false;
    for (const [i, { ship }] of touching ? [] : pages.entries()) {
      red[i] = ship.contourLock && ship.rideEnd(ship.contourLock)?.blocker ? (red[i] ?? 0) + 1 : 0;
    }
  }
  expect(touching).toBe(true);
  expect(Math.min(...red)).toBeGreaterThanOrEqual(TIME_TO_ACT);
});

test('A press with a boulder close both ways along the line in reach is refused for the rock', async () => {
  ensureTerrain(RIDE_SCENE.seed);
  const { at, rail } = westboundRail(RIDE_SCENE.near);
  const boulder = { material: 'metal', size: 84 } as const;
  const world = await testWorld({
    seed: RIDE_SCENE.seed,
    scene: {
      pilots: [{ name: 'Rider', kit: 'scout', at }],
      rocks: [
        { id: 'ahead', ...boulder, at: alongRail(at, rail, 190) },
        { id: 'astern', ...boulder, at: alongRail(at, theOtherWay(rail), 190) },
      ],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Rider');
  const client = new PredictingClient(pilot, await pilot.frame(), RIDE_SCENE.oneWayFrames);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  expect(client.ship.contourLockObstacle()).toBe('rock');
  client.pressContourLock();
  await flyTogether(world, [client], CONTOUR_LOCK.pressHoldFrames + 1, () => face(Math.PI));
  expect(client.ship.contourLock).toBeNull();
});
