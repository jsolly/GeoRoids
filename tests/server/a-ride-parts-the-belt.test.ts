/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { rockMiningHealth } from '../../shared/asteroidScale';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_LOCK, contourLockSpeed } from '../../shared/contourLock';
import { TOWN_HEARTH } from '../../shared/furnaces';
import { hullImpactDamage, IMPACT } from '../../shared/physics/impact';
import { hullRadiusForKit } from '../../shared/shipKits';
import { ensureTerrain } from '../../shared/terrainField';
import type { Position } from '../../shared-types';
import {
  actor,
  alongRail,
  besideRail,
  cruise,
  face,
  flyTogether,
  fragmentsIn,
  gap,
  headingAlong,
  hold,
  latchAhead,
  latestFrame,
  PredictingClient,
  RIDE_SCENE,
  reflectiveMetalRock,
  riding,
  rockIn,
  rockSpread,
  type Steer,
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
/** Frames flown on from a ride's thirtieth when its next beat is about to go out. */
const BEFORE_A_BEAT = 28;
/** How long a lost segment holds up the poses behind it: 400 ms. */
const HELD_UP_FRAMES = 24;
/** What a pilot needs to let go, hop or brake once the line ahead turns red, in frames. */
const TIME_TO_ACT = 1.5 * GAME.FPS;
/** A rock that no hull shoulders aside and no wave clears off the line in time. */
const BOULDER = { material: 'metal', size: 84 } as const;
/** A line of the same world that runs by Town Square, closest to its furnace `nearest` px on. */
const PAST_TOWN = {
  at: { x: -104, y: -386 },
  rail: { height: 0.192, direction: 1 },
  nearest: 270,
} as const;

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

test('A rider sees the rocks ahead, near and far, go with the beat itself, not a trip to the server and back later', async () => {
  const { world, client, rail } = await riding('scout', { frames: 30 });
  // The far one is well past where a page flies its rocks ahead for the hull to meet them.
  const ahead = [
    ['near', 420],
    ['far', 620],
  ] as const;
  for (const [id, distance] of ahead) {
    const at = besideRail(client.ship.position, rail, distance, 4);
    world.addRock({ id, material: 'rubble', size: 20, at });
  }
  const seenBy = new Map<string, number>();
  const heardBy = new Map<string, number>();
  await flyTogether(
    world,
    [client],
    PUSHED_AND_SEEN + GAME.FPS,
    () => WEST,
    (frame) => {
      for (const [id] of ahead) {
        const drawn = client.roid(id);
        if (!seenBy.has(id) && drawn && speedOf(drawn) > 0) {
          seenBy.set(id, frame);
        }
        const heard = latestFrame(client.pilot).state.asteroids.find((row) => row.id === id);
        if (!heardBy.has(id) && heard && speedOf(heard) > 0) {
          heardBy.set(id, frame);
        }
      }
    }
  );
  // The server sends a beat's push once it has read the pose, and the news then has a trip to make.
  for (const [id] of ahead) {
    const seen = seenBy.get(id) ?? Number.NaN;
    const heard = (heardBy.get(id) ?? Number.NaN) + RIDE_SCENE.oneWayFrames;
    expect(heard - seen, id).toBeGreaterThan(1.5 * RIDE_SCENE.oneWayFrames);
  }
  expect(client.epochs.size).toBe(1);
});

test('A rider whose connection holds a beat up for nearly half a second sees the rock it shoved fly on, never pulled back, to where their crewmate sees it', async () => {
  const { world, client, partner, rail } = await riding('scout', { frames: 30 });
  const at = besideRail(client.ship.position, rail, 420, 4);
  world.addRock({ id: 'ahead', material: 'rubble', size: 20, at });
  let seenBy = 0;
  let heardBy = 0;
  let flown = 0;
  let pulledBack = 0;
  await flyTogether(
    world,
    [client, partner],
    100,
    (each, frame) => {
      if (each === client && frame === BEFORE_A_BEAT) {
        client.losePose(HELD_UP_FRAMES);
      }
      return each === client ? WEST : hold;
    },
    (frame) => {
      const drawn = client.roid('ahead');
      if (!drawn) {
        return;
      }
      const now = gap(drawn.position, at);
      pulledBack = Math.max(pulledBack, flown - now);
      flown = now;
      seenBy ||= speedOf(drawn) > 0 ? frame : 0;
      heardBy ||= speedOf(rockIn(latestFrame(client.pilot), 'ahead')) > 0 ? frame : 0;
    }
  );
  // The server read the beat that much later, and the rock had been flying all the while.
  expect(seenBy).toBeGreaterThan(0);
  expect(heardBy - seenBy).toBeGreaterThan(HELD_UP_FRAMES);
  expect(pulledBack).toBeLessThan(0.5);
  expect(flown).toBeGreaterThan(100);
  expect(rockSpread([client, partner], 'ahead')).toBeLessThan(2);
});

test('A beat held up on its way leaves alone the pieces of a rock a crewmate has broken since: they fly on as the break threw them', async () => {
  const { world, client, partner, rail } = await riding('scout', { frames: 30 });
  const { position } = client.ship;
  // It has turned far enough when it breaks to throw one piece back up the line at the rider.
  const at = besideRail(position, rail, 340, 4);
  world.addRock({ id: 'broken', material: 'ice', size: 30, at, spin: 0.025, cracked: true });
  world.addRock({
    id: 'whole',
    material: 'rubble',
    size: 20,
    at: besideRail(position, rail, 480, 4),
  });
  world.place(partner.pilot, { x: at.x, y: at.y + 180 });
  const steer = (each: PredictingClient) => (each === client ? WEST : hold);
  await flyTogether(world, [client, partner], 2, steer);
  await world.fire(partner.pilot, 'broken');
  const headings = new Map<string, number[]>();
  let thrownBy = 0;
  let shovedBy = 0;
  await flyTogether(
    world,
    [client, partner],
    // Until just before the next beat goes out.
    85,
    (each, frame) => {
      if (each === client && frame === BEFORE_A_BEAT - 2) {
        client.losePose(HELD_UP_FRAMES + 6);
      }
      return steer(each);
    },
    (frame) => {
      const seen = latestFrame(partner.pilot);
      for (const piece of fragmentsIn(seen)) {
        thrownBy ||= frame;
        const heading = Math.atan2(piece.velocity.y, piece.velocity.x);
        headings.set(piece.id, [...(headings.get(piece.id) ?? []), heading]);
      }
      shovedBy ||= speedOf(rockIn(seen, 'whole')) > 0 ? frame : 0;
    }
  );
  // The beat reached the server after the break, and shoved the rock that was there when it went out.
  expect(headings.size).toBe(2);
  expect(thrownBy).toBeGreaterThan(BEFORE_A_BEAT);
  expect(shovedBy).toBeGreaterThan(thrownBy);
  for (const [id, [thrown = Number.NaN, ...after]] of headings) {
    expect(after.length, id).toBeGreaterThan(10);
    for (const heading of after) {
      expect(heading, id).toBeCloseTo(thrown, 3);
    }
  }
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

test('The wave leaves alone a rock lying on a lit furnace, and shoves the loose one on the other side of the line', async () => {
  ensureTerrain(RIDE_SCENE.seed);
  const { at, rail, nearest } = PAST_TOWN;
  const abreast = alongRail(at, rail, nearest);
  const [aside, size] = [55, 40];
  const out = gap(abreast, TOWN_HEARTH.position);
  const from = (distance: number) => ({
    x: (abreast.x * distance) / out,
    y: (abreast.y * distance) / out,
  });
  const world = await testWorld({
    seed: RIDE_SCENE.seed,
    scene: {
      pilots: [{ name: 'Rider', kit: 'scout', at }],
      rocks: [
        { id: 'on the furnace', material: 'rubble', size, at: from(out - aside) },
        { id: 'loose', material: 'rubble', size, at: from(out + aside) },
      ],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Rider');
  const client = new PredictingClient(pilot, await pilot.frame(), RIDE_SCENE.oneWayFrames);
  const heading = headingAlong(at, rail);
  await flyTogether(world, [client], 30, () => face(heading));
  expect(client.lockContour()).toEqual(rail);
  await flyTogether(world, [client], 25, () => cruise(client.ship.angle));
  const frame = latestFrame(pilot);
  expect(speedOf(rockIn(frame, 'loose'))).toBeGreaterThan(0.5);
  expect(speedOf(rockIn(frame, 'on the furnace'))).toBe(0);
  expect(client.roid('on the furnace')).toMatchObject({ velocity: { x: 0, y: 0 } });
});

test('The wave leaves a burning boost on its course, and shoves the loose rock beside it', async () => {
  ensureTerrain(RIDE_SCENE.seed);
  const { at, rail } = westboundRail(RIDE_SCENE.near);
  const onTheLine = alongRail(at, rail, 480);
  const world = await testWorld({
    seed: RIDE_SCENE.seed,
    scene: {
      pilots: [
        { name: 'Rider', kit: 'scout', at },
        // Further from the rock than the reach within which it would keep a loose one still.
        { name: 'Hauler', kit: 'hauler', at: { x: onTheLine.x - 200, y: onTheLine.y } },
      ],
      rocks: [
        { id: 'boosted', material: 'rubble', size: 20, at: onTheLine },
        { id: 'loose', material: 'rubble', size: 20, at: alongRail(at, rail, 400) },
      ],
      joinProtection: false,
    },
  });
  const [rider, hauler] = [world.pilot('Rider'), world.pilot('Hauler')];
  // A Hauler who has picked up a Boost Coupling.
  world.engine.updatePlayer(hauler.id, { equipment: ['boost_coupling'] });
  hauler.send('setHaulerUtility', { utilityId: 'boost_coupling' });
  const client = new PredictingClient(rider, await rider.frame(), RIDE_SCENE.oneWayFrames);
  await flyTogether(world, [client], 30, () => face(Math.PI));
  // Couples to the rock and lights the boost at once; the rider's page hears of it before the lock.
  hauler.send('useAbility');
  hauler.send('useAbility');
  await flyTogether(world, [client], RIDE_SCENE.oneWayFrames + 3, () => face(Math.PI));
  const lit = rockIn(latestFrame(rider), 'boosted');
  expect(lit.boost?.phase).toBe('burning');
  const course = Math.atan2(lit.velocity.y, lit.velocity.x);
  client.lockContour();
  await flyTogether(world, [client], 25, () => WEST);
  const frame = latestFrame(rider);
  expect(speedOf(rockIn(frame, 'loose'))).toBeGreaterThan(0.5);
  for (const burning of [rockIn(frame, 'boosted'), client.roid('boosted')]) {
    expect(burning && speedOf(burning)).toBeGreaterThan(0.3);
    expect(burning && Math.atan2(burning.velocity.y, burning.velocity.x)).toBeCloseTo(course, 1);
  }
});

test('With Brake held the line ahead turns red for what the crawl will reach, not for what the ride at speed would, and at full engine again once it is let go', async () => {
  const { world, client, rail } = await riding('scout');
  await flyTogether(world, [client], 90, () => hold);
  const crawl = speedOf(client.ship);
  const reach = hullRadiusForKit('scout') + BOULDER.size;
  const red = () => Boolean(client.ship.rideEnd(rail)?.blocker);
  // Five seconds of the ride at speed cover this much line several times over, and the crawl none of it.
  const far = alongRail(client.ship.position, rail, 560);
  world.addRock({ id: 'boulder', ...BOULDER, at: far });
  await flyTogether(world, [client], RIDE_SCENE.oneWayFrames + 3, () => hold);
  expect(gap(far, client.ship.position) - reach).toBeGreaterThan(5 * GAME.FPS * crawl);
  expect(red()).toBe(false);
  await flyTogether(world, [client], GAME.FPS, () => WEST);
  expect(red()).toBe(true);
  expect(client.forecast.next()?.id).toBe('boulder');
  // Judged at once by where the brake will bring the ride, before it has slowed the hull.
  await flyTogether(world, [client], 3, () => hold);
  expect(red()).toBe(false);
  await flyTogether(world, [client], 87, () => hold);
  expect(red()).toBe(false);
  expect(client.forecast.threats()).toEqual([]);
  // Down the line at a crawl, up to a rock no wave can move: it turns red in time to act, and stays
  // red until the hulls meet.
  world.engine.asteroidLifecycle.remove('boulder');
  const bumper = hullRadiusForKit('scout') + 25;
  const near = alongRail(client.ship.position, rail, bumper + 5 * GAME.FPS * crawl + 40);
  world.engine.asteroidLifecycle.insert(reflectiveMetalRock('bumper', near));
  let warned = 0;
  for (let frame = 0; frame < 12 * GAME.FPS && client.ship.contourLock; frame++) {
    await flyTogether(world, [client], 1, () => hold);
    if (client.ship.contourLock) {
      warned = red() ? warned + 1 : 0;
    }
  }
  expect(client.ship.contourLock).toBeNull();
  expect(warned).toBeGreaterThanOrEqual(TIME_TO_ACT);
  expect(client.epochs.size).toBe(1);
});

test('With Brake held the wave shoves only the rocks the crawl will come to, and reaches down the line again once it is let go', async () => {
  const { world, client, rail } = await riding('scout');
  await flyTogether(world, [client], 90, () => hold);
  const from = { ...client.ship.position };
  for (const [id, distance] of [
    ['near', 85],
    ['far', 280],
  ] as const) {
    world.addRock({ id, material: 'rubble', size: 14, at: besideRail(from, rail, distance, 4) });
  }
  // The fastest each rock goes until the next beat has been seen, on the server and on the rider's page.
  const fastest = async (steer: Steer) => {
    const speeds = { near: 0, far: 0, farOnPage: 0 };
    await flyTogether(
      world,
      [client],
      GAME.FPS + PUSHED_AND_SEEN,
      () => steer,
      () => {
        const { asteroids } = latestFrame(client.pilot).state;
        const speed = (rock?: { velocity: Position }) => (rock ? speedOf(rock) : 0);
        const served = (id: string) => speed(asteroids.find((row) => row.id === id));
        speeds.near = Math.max(speeds.near, served('near'));
        speeds.far = Math.max(speeds.far, served('far'));
        speeds.farOnPage = Math.max(speeds.farOnPage, speed(client.roid('far')));
      }
    );
    return speeds;
  };
  const braked = await fastest(hold);
  expect(braked.near).toBeGreaterThan(0.5);
  expect(braked).toMatchObject({ far: 0, farOnPage: 0 });
  const letGo = await fastest(WEST);
  expect(letGo.far).toBeGreaterThan(0.5);
  expect(letGo.farOnPage).toBeGreaterThan(0.5);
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

test('Two crewmates riding one line at each other both see it red in time to act, and not while both hold Brake far apart', async () => {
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
  const seesRed = ({ ship }: PredictingClient) =>
    Boolean(ship.contourLock && ship.rideEnd(ship.contourLock)?.blocker);
  await flyTogether(world, pages, 30, (each) => cruise(each === west ? Math.PI : 0));
  // Each page hears that the other brakes a trip up and a trip down later.
  await flyTogether(world, pages, 2 * RIDE_SCENE.oneWayFrames + 3, () => hold);
  expect(pages.map(seesRed)).toEqual([false, false]);
  // How long each page has shown the line red without a break, up to where the hulls touch.
  const red = pages.map(() => 0);
  let touching = false;
  for (let frame = 0; frame < 5 * GAME.FPS && !touching; frame++) {
    await flyTogether(world, pages, 1, (each) => cruise(each === west ? Math.PI : 0));
    const [one, other] = pages.map(({ ship }) => ship.position);
    touching = one && other ? gap(one, other) < 2 * hullRadiusForKit('scout') : false;
    for (const [i, page] of touching ? [] : pages.entries()) {
      red[i] = seesRed(page) ? (red[i] ?? 0) + 1 : 0;
    }
  }
  expect(touching).toBe(true);
  expect(Math.min(...red)).toBeGreaterThanOrEqual(TIME_TO_ACT);
  // The ram ends both rides.
  await flyTogether(world, pages, PUSHED_AND_SEEN, (each) => cruise(each === west ? Math.PI : 0));
  expect(pages.map(({ ship }) => ship.contourLock)).toEqual([null, null]);
});

test('A press with a boulder close both ways along the line in reach is refused for the rock', async () => {
  ensureTerrain(RIDE_SCENE.seed);
  const { at, rail } = westboundRail(RIDE_SCENE.near);
  const world = await testWorld({
    seed: RIDE_SCENE.seed,
    scene: {
      pilots: [{ name: 'Rider', kit: 'scout', at }],
      rocks: [
        { id: 'ahead', ...BOULDER, at: alongRail(at, rail, 190) },
        { id: 'astern', ...BOULDER, at: alongRail(at, theOtherWay(rail), 190) },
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
