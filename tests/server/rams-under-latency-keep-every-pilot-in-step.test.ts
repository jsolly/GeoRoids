/* @vitest-environment node */
import { assert, expect, it as test } from 'vitest';
import { BROADCAST_EVERY_FRAMES } from '../../server/services/GameStateBroadcaster';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { driftRock } from '../../shared/physics/rockStep';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { hullRadiusForKit } from '../../shared/shipKits';
import { TERRAIN } from '../../shared/terrainConfig';
import type { Velocity } from '../../shared-types';
import type { Ship } from '../../src/entities/ship/Ship';
import {
  type AppliedFrame,
  actor,
  closeTo,
  cruise,
  DrawnRock,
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
/** The fastest a hull travels, riding a contour current at full speed. */
const TRAVEL = SHIP.MAX_VELOCITY * (1 + TERRAIN.CONTOUR_SPEED_BONUS);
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
  // within that trip, a frame back and a quarter second of flight, the hull is clear of the rock.
  // The engines first win back the speed the press gave the hull along with the rock.
  const AWAY_FRAMES = 2 * ONE_WAY_FRAMES + 2 + 15;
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
  const touching = hullRadiusForKit('scout') + 40;
  const boulder = { x: FIELD.x + touching + 30, y: FIELD.y };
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
  // Fly at the boulder until the next frame of flight would run the hull into it.
  let frames = 0;
  while (gap(client.ship.position, boulder) - touching > 1.5 * client.ship.velocity.x) {
    frames += 1;
    expect(frames).toBeLessThan(120);
    await flyTogether(world, [client], 1, () => thrustX(1));
  }
  const honest = await scout.frame();
  const motion = actor(honest, scout.id).playerMotion;
  const at = actor(honest, scout.id).position;
  expect(motion?.mode).toBe('free');
  expect(client.diagnostics.report().localContacts).toBe(0);

  // The next pose sits against the boulder's rim, names the boulder as the rock it bounced off,
  // and says the bounce threw the hull back at four times its cruise. A real ram gives back at most
  // what the hull brought, so the pose is refused: the server puts the hull back where it last
  // accepted it and opens a new epoch.
  scout.send('update', {
    id: scout.id,
    motionEpoch: motion?.epoch,
    motionSequence: (motion?.ack ?? 0) + 1,
    position: { x: boulder.x - touching - 0.5, y: at.y },
    velocity: { x: -4 * SHIP.MAX_VELOCITY, y: 0 },
    angle: 0,
    thrusting: false,
    bounced: ['boulder'],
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
  // honestly flying. That speed holds the bonus a contour under the hull gives, so it, not a
  // Scout's flat-ground top speed, is the most the hull may keep.
  const claimed: Velocity = { x: 0.5, y: -4 * SHIP.MAX_VELOCITY };
  scout.send('update', {
    id: scout.id,
    motionEpoch: motion?.epoch,
    motionSequence: (motion?.ack ?? 0) + 1,
    position: { x: boulder.x - touching + 1, y: at.y },
    velocity: claimed,
    angle: 0,
    thrusting: false,
    bounced: ['boulder'],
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

/** Faster than a Scout ever flies itself, even with a contour's help. */
const FORGED_SPEED = 2 * SHIP.MAX_VELOCITY;

test('A pilot cannot fly faster and faster by claiming bounce after bounce off one rock', async () => {
  // The page circles a rock at rest just off its rim, gaining a little speed at every bounce it claims.
  const radius = hullRadiusForKit('scout') + 80 + 2;
  const world = await testWorld({
    seed: 22,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: { x: FIELD.x + radius, y: FIELD.y } }],
      rocks: [{ id: 'boulder', material: 'metal', size: 80, at: FIELD }],
      joinProtection: false,
    },
  });
  let angle = 0;
  const accepted = await forgePoses(world, world.pilot('Scout'), 120, (step) => {
    const speed = 0.1 * step;
    angle += speed / radius;
    return {
      position: { x: FIELD.x + Math.cos(angle) * radius, y: FIELD.y + Math.sin(angle) * radius },
      velocity: { x: -Math.sin(angle) * speed, y: Math.cos(angle) * speed },
      motionTick: serverTick(world.engine) + 1,
      bounced: ['boulder'],
    };
  });
  expect(accepted.length).toBeGreaterThan(0);
  expect(Math.max(...accepted)).toBeLessThan(FORGED_SPEED);
});

test('A pilot riding between two drifting boulders cannot fly faster and faster by claiming bounces off both', async () => {
  const drift = 1;
  const beside = hullRadiusForKit('scout') + 80 + 2;
  const boulder = { material: 'metal', size: 80, velocity: { x: drift, y: 0 } } as const;
  const world = await testWorld({
    seed: 22,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        { ...boulder, id: 'above', at: { x: FIELD.x, y: FIELD.y - beside } },
        { ...boulder, id: 'below', at: { x: FIELD.x, y: FIELD.y + beside } },
      ],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Scout');
  const accepted = await forgePoses(world, pilot, 120, (step) => ({
    position: { x: rockIn(latestFrame(pilot), 'above').position.x + drift, y: FIELD.y },
    velocity: { x: 0.1 * step, y: 0 },
    motionTick: serverTick(world.engine) + 1,
    bounced: ['above', 'below'],
  }));
  expect(accepted.length).toBeGreaterThan(0);
  // A boulder can throw a ship at twice its own drift at most, and there are two of them.
  expect(Math.max(...accepted)).toBeLessThan(4 * drift + 0.5);
});

/** A second, in frames. */
const PER_SECOND = 60;
/** How long a tampered page has to make the most of a throw, in frames: five seconds. */
const FORGED_FRAMES = 300;

/** The furthest a hull thrown at `speed` can honestly be `frames` later, in px. */
const thrownReach = (speed: number, frames = FORGED_FRAMES): number =>
  (frames + PLAYER_MOTION.poseLeadFrames) * TRAVEL + speed / (1 - PLAYER_MOTION.knockbackRetention);

/** A parked Scout, and a boulder about to run into it. */
async function besideFastBoulder() {
  const world = await testWorld({
    seed: 22,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 40,
          at: { x: FIELD.x - 140, y: FIELD.y },
          velocity: { x: 9, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  return { world, pilot: world.pilot('Scout') };
}

/** The Scout, a step after the boulder threw it: `start` is its row then. */
async function thrownByBoulder() {
  const { world, pilot } = await besideFastBoulder();
  const client = new PredictingClient(pilot, await pilot.frame(), 0);
  while (client.diagnostics.report().localContacts === 0) {
    await flyTogether(world, [client], 1, () => hold);
  }
  await flyTogether(world, [client], 1, () => hold);
  const start = actor(await pilot.frame(), pilot.id);
  expect(start.velocity.x).toBeGreaterThan(FORGED_SPEED);
  return { world, pilot, start };
}

test('A pilot thrown by a boulder cannot make the throw last by sending three poses a second', async () => {
  const { world, pilot, start } = await thrownByBoulder();
  const { position, velocity } = start;
  // Each pose says it is one step on from the last, but stands a third of a second's flight from it:
  // the throw fading over those twenty steps, as if it had faded by only one since the pose before.
  const EVERY = 20;
  const POSES = FORGED_FRAMES / EVERY;
  let { x } = position;
  let speed = velocity.x;
  await world.step(EVERY);
  await forgePoses(
    world,
    pilot,
    POSES - 1,
    () => {
      speed *= PLAYER_MOTION.knockbackRetention;
      for (let step = 0; step < EVERY; step += 1) {
        x += Math.max(TRAVEL, speed * PLAYER_MOTION.knockbackRetention ** step);
      }
      return {
        position: { x, y: position.y },
        velocity: { x: speed, y: 0 },
        motionTick: serverTick(world.engine),
        bounced: [],
      };
    },
    EVERY
  );
  const flown = actor(await pilot.frame(), pilot.id).position.x - position.x;
  expect(flown).toBeLessThan(thrownReach(velocity.x));
});

test('A pilot thrown by a boulder cannot leap a whole second on at the speed it first gave them', async () => {
  const { world, pilot, start } = await thrownByBoulder();
  const { position, velocity } = start;
  await world.step(PER_SECOND);
  await forgePoses(world, pilot, 1, () => ({
    position: { x: position.x + PER_SECOND * velocity.x, y: position.y },
    velocity: { x: 0, y: 0 },
    motionTick: serverTick(world.engine),
    bounced: [],
  }));
  const flown = actor(await pilot.frame(), pilot.id).position.x - position.x;
  expect(flown).toBeLessThan(thrownReach(velocity.x, PER_SECOND));
});

test('A pilot cannot fly on for good at the speed of a blow their page never says it has felt', async () => {
  const { world, pilot } = await besideFastBoulder();
  // The page never names the boulder, so the blow reaches it as a kick. From then on every pose is
  // a step at the kick's speed, and owns to none of it.
  let { x } = FIELD;
  let speed = 0;
  await forgePoses(world, pilot, FORGED_FRAMES, () => {
    const { kick } = actor(latestFrame(pilot), pilot.id).playerMotion ?? {};
    speed = kick?.x ?? 0;
    x += speed;
    return {
      position: { x, y: FIELD.y },
      velocity: { x: 0, y: 0 },
      motionTick: serverTick(world.engine) + 1,
      bounced: [],
    };
  });
  expect(speed).toBeGreaterThan(FORGED_SPEED);
  const flown = actor(await pilot.frame(), pilot.id).position.x - FIELD.x;
  expect(flown).toBeLessThan(thrownReach(speed));
});

test('A pilot thrown by a boulder cannot keep the throw alive by having every other pose refused', async () => {
  const { world, pilot, start } = await thrownByBoulder();
  // One honest step of the throw, then a claim to ride a rail that is nowhere near: the server puts
  // the hull back where it was, at the speed it had, and its page flies the first step of the throw
  // again.
  for (let frame = 0; frame < FORGED_FRAMES; frame++) {
    const { position, velocity } = actor(await pilot.frame(), pilot.id);
    const on = { x: position.x + velocity.x, y: position.y + velocity.y };
    const step = { velocity, motionTick: serverTick(world.engine) + 1, bounced: [] };
    await forgePoses(world, pilot, 1, () => ({ ...step, position: on }));
    await forgePoses(world, pilot, 1, () => ({
      ...step,
      position: on,
      contourLock: { height: 0, direction: 1 },
    }));
  }
  const flown = actor(await pilot.frame(), pilot.id).position.x - start.position.x;
  expect(flown).toBeLessThan(thrownReach(start.velocity.x));
});

test('A pilot cannot be thrown by a boulder still on its way to them by naming the tick it will reach them', async () => {
  const beside = hullRadiusForKit('scout') + 40;
  const world = await testWorld({
    seed: 22,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 40,
          at: { x: FIELD.x - 400, y: FIELD.y },
          velocity: { x: 9, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Scout');
  // Where the boulder is heading, and when it will be there.
  const { position, velocity } = structuredClone(rockIn(await pilot.frame(), 'boulder'));
  const boulder = { position, velocity, angularVelocity: 0 };
  let ahead = 0;
  while (boulder.position.x < FIELD.x - beside) {
    ahead += 1;
    expect(ahead).toBeLessThan(90);
    driftRock(boulder, 1);
  }
  expect(ahead).toBeGreaterThan(30);
  const accepted = await forgePoses(world, pilot, 1, () => ({
    position: { x: FIELD.x + 4, y: FIELD.y },
    velocity: { x: 4, y: 0 },
    motionTick: serverTick(world.engine) + ahead,
    bounced: ['boulder'],
  }));
  expect(accepted).toEqual([]);
});

test('A pilot cannot be thrown by a boulder that has long gone by naming the tick it passed them', async () => {
  // The boulder sweeps past just out of reach. Forty frames later, on a connection that never held
  // a pose, the page says it was still flying the tick the boulder went by.
  const PASSED_FRAMES = 40;
  const beside = hullRadiusForKit('scout') + 40;
  const world = await testWorld({
    seed: 22,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 40,
          at: { x: FIELD.x - 100, y: FIELD.y + beside + 2 },
          velocity: { x: 9, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Scout');
  const client = new PredictingClient(pilot, await pilot.frame(), 0);
  let frames = 0;
  while (rockIn(latestFrame(pilot), 'boulder').position.x < FIELD.x) {
    frames += 1;
    expect(frames).toBeLessThan(30);
    await flyTogether(world, [client], 1, () => hold);
  }
  const passed = serverTick(world.engine);
  await flyTogether(world, [client], PASSED_FRAMES, () => hold);
  expect(client.diagnostics.report().localContacts).toBe(0);
  const { position } = actor(latestFrame(pilot), pilot.id);
  const accepted = await forgePoses(world, pilot, 1, () => ({
    position: { x: position.x + 6, y: position.y },
    velocity: { x: 6, y: 0 },
    motionTick: passed,
    bounced: ['boulder'],
  }));
  expect(accepted).toEqual([]);
});

test('A pilot who goes quiet for two seconds cannot be thrown by a boulder that another rock has only just set moving, even once it has struck a third', async () => {
  // Undoing two seconds of drag on the boulder's new course would have it come past the pilot, from
  // where it never was, at several times the speed it was ever given.
  const QUIET_FRAMES = 120;
  const far = FIELD.x + 1_696;
  for (const third of [false, true]) {
    const scene = third ? 'after the third rock' : 'before it';
    const world = await testWorld({
      seed: 22,
      scene: {
        pilots: [
          { name: 'Scout', kit: 'scout', at: FIELD },
          // Rocks meet each other only near a pilot.
          { name: 'Crewmate', kit: 'scout', at: { x: far, y: FIELD.y + 150 } },
        ],
        rocks: [
          { id: 'boulder', material: 'metal', size: 30, at: { x: far, y: FIELD.y } },
          ...(third
            ? [
                {
                  id: 'third',
                  material: 'metal',
                  size: 30,
                  at: { x: far + 80, y: FIELD.y },
                } as const,
              ]
            : []),
        ],
        joinProtection: false,
      },
    });
    const [pilot, crewmate] = [world.pilot('Scout'), world.pilot('Crewmate')];
    await pilot.fly({ velocity: { x: 0, y: 0 }, angle: 0, thrusting: false });
    const quietFrom = serverTick(world.engine);
    await world.step(QUIET_FRAMES - 12);
    world.addRock({
      id: 'stray',
      material: 'metal',
      size: 30,
      at: { x: far - 100, y: FIELD.y },
      velocity: { x: 9, y: 0 },
    });
    let set: AppliedFrame | undefined;
    for (let frame = 0; frame < 12; frame += 1) {
      await world.step(1);
      const seen = latestFrame(crewmate);
      set ??= rockIn(seen, 'boulder').velocity.x > 1.5 * SHIP.MAX_VELOCITY ? seen : undefined;
    }
    assert(set, scene);
    const now = rockIn(latestFrame(crewmate), 'boulder').velocity.x;
    const { position, velocity } = structuredClone(rockIn(set, 'boulder'));
    expect(now < 0.8 * velocity.x, scene).toBe(third);
    const boulder = { position, velocity, angularVelocity: 0 };
    driftRock(boulder, quietFrom - set.tick);
    const thrown = boulder.position.x + hullRadiusForKit('scout') + 30;
    // Near enough for the pilot to have been there, were the boulder.
    expect(Math.abs(thrown - FIELD.x), scene).toBeLessThan(10);
    const accepted = await forgePoses(world, pilot, 1, () => ({
      position: { x: thrown, y: FIELD.y },
      velocity: { x: 6, y: 0 },
      motionTick: quietFrom,
      bounced: ['boulder'],
    }));
    expect(accepted, scene).toEqual([]);
  }
});

test('A pilot cannot be thrown by a boulder another rock turned away from them over a second ago', async () => {
  const beside = hullRadiusForKit('scout') + 40;
  const world = await testWorld({
    seed: 22,
    scene: {
      pilots: [{ name: 'Scout', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 40,
          at: { x: FIELD.x - 330, y: FIELD.y },
          velocity: { x: 3, y: 0 },
        },
        {
          id: 'stray',
          material: 'metal',
          size: 40,
          at: { x: FIELD.x - 300, y: FIELD.y + 110 },
          velocity: { x: 0, y: -9 },
        },
      ],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Scout');
  const { position, velocity } = structuredClone(rockIn(await pilot.frame(), 'boulder'));
  const boulder = { position, velocity, angularVelocity: 0 };
  let turned = 0;
  let frames = 0;
  // Where the boulder would be by now, had nothing turned it, until that is beside the pilot.
  while (boulder.position.x < FIELD.x - beside) {
    frames += 1;
    expect(frames).toBeLessThan(200);
    await world.step(1);
    driftRock(boulder, 1);
    if (turned === 0 && Math.abs(rockIn(latestFrame(pilot), 'boulder').velocity.y) > 1) {
      turned = frames;
    }
  }
  expect(turned).toBeGreaterThan(0);
  expect(frames - turned).toBeGreaterThan(GAME.FPS);
  const at = actor(await pilot.frame(), pilot.id).position;
  const accepted = await forgePoses(world, pilot, 1, () => ({
    position: { x: at.x + 2.6, y: at.y },
    velocity: { x: 2.6, y: 0 },
    motionTick: serverTick(world.engine),
    bounced: ['boulder'],
  }));
  expect(accepted).toEqual([]);
});

test('A Hauler pilot can shove a rock into another and past a parked crewmate, and all three pilots draw both rocks in one place', async () => {
  // The ground decides how hard Alice shoves and how often the boulder bumps Bob before it rests on
  // him, so the bounds below hold for this world, not for every one a crew may meet. Of seeds 21 to
  // 68 they hold on 8. On 33 the last bump comes too late for the scene to watch what follows it, on
  // 2 the boulder shatters on Alice's first ram, and on 5 the drawn rocks are still easing together,
  // over 8 px apart for up to 15 frames more. The gap itself is the trip of the news: flown on faster
  // connections, the 46 worlds whose boulder survives never part a rock on Alice’s or Bob’s screen
  // from the server’s by more than 1.1 px with no latency, 3.9 px at 33 ms or 10 px at 83 ms; at
  // the 150 ms flown here the widest is 20.3 px.
  const world = await testWorld({
    seed: 47,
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

  // The boulder really was shoved by many contacts, it knocked the cobble on its way, and Bob's
  // hull met it too.
  const settled = await alice.frame();
  expect(rockIn(settled, 'boulder').position.x).toBeGreaterThan(FIELD.x + 200);
  expect(
    gap(rockIn(settled, 'cobble').position, { x: FIELD.x + 215, y: FIELD.y + 40 })
  ).toBeGreaterThan(20);
  for (const { client, felt } of contacts) {
    expect(felt, client.pilot.name).toBeGreaterThan(5);
  }

  // Alice draws both rocks where the server puts them, on the tick she draws them at, all along:
  // though her contacts reach the server a trip later, the rocks' contact with each other is the
  // server's, and Bob's hull meets the boulder on the server before any frame tells her.
  const [aliceLedger, bobLedger] = ledgers;
  for (const id of ids) {
    const alices = aliceLedger?.worst(id);
    expect(alices?.compared, id).toBeGreaterThan(SHOVE_FRAMES / 2);
    expect(alices?.worst, id).toBeLessThan(ROCK_AGREEMENT_PX);
  }

  // Word of a blow takes two trips to reach a crewmate, and until it does they draw the
  // rock where it was going before: apart by no more than Alice's top speed takes it in that time.
  const NEWS_FRAMES = 2 * ONE_WAY_FRAMES;
  for (const id of ids) {
    expect(bobLedger?.worst(id).worst, id).toBeLessThan(NEWS_FRAMES * SHIP.MAX_VELOCITY);
  }
  for (const { tick, widest } of spreads) {
    expect(widest, `tick ${tick}`).toBeLessThan(NEWS_FRAMES * SHIP.MAX_VELOCITY);
  }

  // The last blow is the last contact that threw a hull clear of the boulder for longer than a
  // trip; after it the boulder only leans on Bob's braked hull. From when word of that blow has
  // reached everyone, and Carol, who draws the rocks 100 ms behind, has come to it, all three draw
  // both rocks in one place for the rest of the scene, and Bob draws them where the server has them.
  const end = spreads.at(-1)?.tick ?? 0;
  const lastBlow = Math.max(
    ...contacts.flatMap(({ ticks }) =>
      ticks.filter((tick, index) => (ticks[index + 1] ?? end) - tick > ONE_WAY_FRAMES)
    )
  );
  const agreed = lastBlow + NEWS_FRAMES + (100 * GAME.FPS) / 1000;
  const after = spreads.filter(({ tick }) => tick >= agreed);
  expect(after.length).toBeGreaterThan(80);
  for (const { tick, widest } of after) {
    expect(widest, `tick ${tick}`).toBeLessThan(ROCK_AGREEMENT_PX);
  }
  for (const id of ids) {
    const bobs = bobLedger?.worst(id, agreed);
    expect(bobs?.compared, id).toBeGreaterThan(40);
    expect(bobs?.worst, id).toBeLessThan(ROCK_AGREEMENT_PX);
  }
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

  // A hull's own contact changes a rock's velocity and spin, never its position: the server
  // repeats the contact without pushing the rock. And no pilot's flight was ever started over,
  // Bob's least of all, whom the boulder pushed along to the end.
  for (const client of clients) {
    expect(client.contactPushPx, client.pilot.name).toBe(0);
    expect(client.epochs.size, client.pilot.name).toBe(1);
    expect(client.diagnostics.report().rockSnaps, client.pilot.name).toBe(0);
  }
});

test('Two crewmates see a rammed rock glide off as soon as word of the ram can reach them, though the network lost what they heard and said just before', async () => {
  // Orion is near enough to predict the rock; Lyra, far off, draws it from frames.
  const world = await testWorld({
    seed: 47,
    scene: {
      pilots: [
        { name: 'Vega', kit: 'hauler', at: FIELD },
        { name: 'Orion', kit: 'scout', at: { x: FIELD.x + 120, y: FIELD.y + 260 } },
        { name: 'Lyra', kit: 'hauler', at: { x: FIELD.x + 120, y: FIELD.y - 700 } },
      ],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 30,
          at: { x: FIELD.x + 150 + hullRadiusForKit('hauler') + 30, y: FIELD.y + 6 },
        },
      ],
      joinProtection: false,
    },
  });
  const drawnBy = async (name: string): Promise<DrawnRock> => {
    const pilot = world.pilot(name);
    const client = new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);
    client.acknowledge();
    return new DrawnRock(client, 'boulder');
  };
  const [vega, orion, lyra] = [
    await drawnBy('Vega'),
    await drawnBy('Orion'),
    await drawnBy('Lyra'),
  ];
  const crew = [orion, lyra];
  // A lost segment holds everything behind it for 400 ms. Vega's loses the poses of her ram, which
  // she flies on frame 165, so the server reads of it on frame 195. Before that each crewmate's
  // connection loses a frame, and then what the page said on hearing it: the server has heard
  // nothing from either for a second when the ram comes in.
  const LOST_FRAMES = 24;
  const [RAMMED, READ] = [165, 195];
  const LOST_FRAME = READ - 48;
  const LOST_WORD = LOST_FRAME + ONE_WAY_FRAMES + LOST_FRAMES - 1;
  const ship = vega.client;
  let rammed = 0;
  let read = 0;
  await flyTogether(
    world,
    [ship, orion.client, lyra.client],
    300,
    (client, frame) => {
      if (client !== ship) {
        if (frame === LOST_FRAME) {
          client.stall(LOST_FRAMES);
        } else if (frame === LOST_WORD) {
          client.losePose(LOST_FRAMES);
        }
        return hold;
      }
      if (frame === RAMMED - 2) {
        ship.losePose(LOST_FRAMES);
      }
      if (frame < 60) {
        return hold;
      }
      return rammed === 0 ? thrustX(1) : closeTo(FIELD);
    },
    (frame) => {
      for (const drawn of [vega, ...crew]) {
        drawn.record(frame);
      }
      rammed ||= ship.diagnostics.report().localContacts > 0 ? frame : 0;
      read ||= rockIn(latestFrame(ship.pilot), 'boulder').velocity.x > 0 ? frame : 0;
    }
  );
  expect([rammed, read]).toEqual([RAMMED, READ]);

  // Vega sees the boulder go at once. The others see it go a trip after the server's next frame,
  // and Lyra, who draws it 100 ms behind the newest frame, that much later.
  const word = READ + 2 + ONE_WAY_FRAMES;
  expect(vega.firstMoved() - RAMMED).toBeLessThanOrEqual(2);
  expect(orion.firstMoved()).toBeLessThanOrEqual(word);
  expect(lyra.firstMoved()).toBeLessThanOrEqual(word + (100 * GAME.FPS) / 1000);
  for (const mate of crew) {
    const { name } = mate.client.pilot;
    // It has gone some 30 px by then. Neither sees it jump, at most 4 px a frame on top of its own
    // flight, and each has eased it over in a sixth of a second.
    expect(mate.furthestLeap(), name).toBeLessThan(4.1);
    expect(mate.lastApart(vega, ROCK_AGREEMENT_PX), name).toBeGreaterThan(mate.firstMoved());
    expect(mate.lastApart(vega, ROCK_AGREEMENT_PX) - mate.firstMoved(), name).toBeLessThan(10);
  }
  expect(vega.furthestLeap()).toBeLessThan(0.1);
  for (const { client } of [vega, ...crew]) {
    expect(client.epochs.size, client.pilot.name).toBe(1);
  }
});

test('A crewmate whose connection carries half of what the game sends sees a rammed rock glide off within a third of a second', async () => {
  const world = await testWorld({
    seed: 47,
    scene: {
      pilots: [
        { name: 'Vega', kit: 'hauler', at: FIELD },
        { name: 'Orion', kit: 'scout', at: { x: FIELD.x + 120, y: FIELD.y + 260 } },
        { name: 'Lyra', kit: 'hauler', at: { x: FIELD.x + 120, y: FIELD.y - 700 } },
      ],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 30,
          at: { x: FIELD.x + 150 + hullRadiusForKit('hauler') + 30, y: FIELD.y + 6 },
        },
      ],
      joinProtection: false,
    },
  });
  // Orion is close to the server, so all that can make his news late is what waits ahead of it.
  const TRIP_FRAMES = 2;
  const drawnBy = async (name: string): Promise<DrawnRock> => {
    const pilot = world.pilot(name);
    const client = new PredictingClient(pilot, await pilot.frame(), TRIP_FRAMES);
    client.acknowledge();
    return new DrawnRock(client, 'boulder');
  };
  const [vega, orion] = [await drawnBy('Vega'), await drawnBy('Orion')];
  const [ship, mate] = [vega.client, orion.client];
  const sent = mate.pilot.frames.length;
  mate.squeeze(20_000);
  const RAM_FROM = 360;
  const FRAMES = 540;
  let rammed = 0;
  const ages: number[] = [];
  await flyTogether(
    world,
    [ship, mate],
    FRAMES,
    (client, frame) => {
      if (client !== ship || frame < RAM_FROM) {
        return hold;
      }
      return rammed === 0 ? thrustX(1) : closeTo(FIELD);
    },
    (frame) => {
      vega.record(frame);
      orion.record(frame);
      rammed ||= ship.diagnostics.report().localContacts > 0 ? frame : 0;
      ages.push(serverTick(world.engine) - (mate.clock.newestSnapshotTick() ?? 0));
    }
  );
  // The boulder goes on Orion's screen a third of a second later, and in one place with Vega's.
  // At most times what he is shown is a quarter of a second old, and he is sent ten frames of it a
  // second or more.
  expect(rammed).toBeGreaterThan(0);
  expect(orion.firstMoved() - rammed).toBeLessThanOrEqual(PER_SECOND / 3);
  expect(orion.lastApart(vega, ROCK_AGREEMENT_PX)).toBe(0);
  const settled = ages.slice(3 * PER_SECOND).sort((a, b) => a - b);
  expect(settled[Math.floor(settled.length / 2)]).toBeLessThanOrEqual(PER_SECOND / 4);
  expect(mate.pilot.frames.length - sent).toBeGreaterThan((10 * FRAMES) / PER_SECOND);
  expect(mate.epochs.size).toBe(1);
});

test('A pilot deep in the belt is sent every frame while the network loses what they hear and then what they say of it', async () => {
  const world = await testWorld({
    seed: 41,
    scene: {
      pilots: [{ name: 'Orion', kit: 'scout', at: { x: 0, y: 0 } }],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Orion');
  const client = new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);
  client.acknowledge();
  // Each lost segment holds what is behind it for 400 ms, so the server hears nothing for a second.
  const LOST_FRAMES = 24;
  const LOST_FRAME = 480;
  const from = latestFrame(pilot).tick + LOST_FRAME;
  await flyTogether(world, [client], LOST_FRAME + 90, (_, frame) => {
    if (frame === LOST_FRAME) {
      client.stall(LOST_FRAMES);
    } else if (frame === LOST_FRAME + ONE_WAY_FRAMES + LOST_FRAMES - 1) {
      client.losePose(LOST_FRAMES);
    }
    return hold;
  });
  const ticks = pilot.frames.map(({ tick }) => tick).filter((tick) => tick >= from);
  const between = ticks.slice(1).map((tick, index) => tick - (ticks[index] ?? tick));
  expect(ticks.length).toBeGreaterThan(40);
  expect(Math.max(...between)).toBe(BROADCAST_EVERY_FRAMES);
});

test('A pilot whose machine paints three times a second never sees the rock they shove fly off faster than the shove sends it', async () => {
  const world = await testWorld({
    seed: 47,
    scene: {
      pilots: [{ name: 'Vega', kit: 'hauler', at: FIELD }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 30,
          at: { x: FIELD.x + 150 + hullRadiusForKit('hauler') + 30, y: FIELD.y + 6 },
        },
      ],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Vega');
  const client = new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);
  const drawn = new DrawnRock(client, 'boulder');
  // The page sends its poses twenty at a time, so the server reads each shove up to twenty ticks
  // after it was flown, and every frame it sends is behind some the page has flown since.
  const PAINT_FRAMES = 20;
  const SHOVE_FRAMES = 20;
  let rammed = 0;
  let sent = 0;
  await flyTogether(
    world,
    [client],
    330,
    (_, frame) => {
      if (frame === 60) {
        client.labour(PAINT_FRAMES, PAINT_FRAMES);
      }
      if (frame < 60) {
        return hold;
      }
      return rammed === 0 || frame < rammed + SHOVE_FRAMES ? thrustX(1) : closeTo(FIELD);
    },
    (frame) => {
      drawn.record(frame);
      rammed ||= client.diagnostics.report().localContacts > 0 ? frame : 0;
      const { x, y } = rockIn(latestFrame(pilot), 'boulder').velocity;
      sent = Math.max(sent, Math.hypot(x, y));
    }
  );
  // The shove sends the rock off at over a pixel a tick, and it is drawn going no faster than
  // that: a rock shoved twice over for one shove is drawn half a pixel a tick faster.
  expect(sent).toBeGreaterThan(1);
  expect(drawn.fastest() - sent).toBeLessThan(0.05);
  expect(client.epochs.size).toBe(1);
});

test('A crewmate never sees a rock leap further than a second of its flight, though the network held word of its bounce off another ship for three', async () => {
  const world = await testWorld({
    seed: 61,
    scene: {
      pilots: [
        { name: 'Parked', kit: 'scout', at: FIELD },
        { name: 'Watching', kit: 'scout', at: { x: FIELD.x, y: FIELD.y - 400 } },
      ],
      rocks: [
        {
          id: 'pebble',
          material: 'metal',
          size: 20,
          at: { x: FIELD.x - 90, y: FIELD.y },
          velocity: { x: 1.5, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const parked = world.pilot('Parked');
  const watching = world.pilot('Watching');
  const client = new PredictingClient(parked, await parked.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 6, () => hold);
  client.losePose(180);
  const began = watching.frames.length;
  await flyTogether(world, [client], 240, () => hold);
  expect(client.diagnostics.report().localContacts).toBeGreaterThan(0);
  const seen = watching.frames.slice(began).map((frame) => rockIn(frame, 'pebble'));
  const leaps = seen
    .slice(1)
    .map((rock, i) => gap(rock.position, seen[i]?.position ?? rock.position));
  const turned = seen.map(({ velocity }) => Math.hypot(velocity.x - 1.5, velocity.y));
  expect(Math.max(...leaps)).toBeLessThan(GAME.FPS * Math.max(...turned));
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

test('A pilot whose connection suddenly quickens sees a drifting rock glide on without a stutter', async () => {
  const DRIFT = 1;
  const world = await testWorld({
    seed: 47,
    scene: {
      pilots: [{ name: 'Alice', kit: 'scout', at: FIELD }],
      rocks: [
        {
          id: 'drifter',
          material: 'metal',
          size: 30,
          at: { x: FIELD.x - 100, y: FIELD.y + 600 },
          velocity: { x: DRIFT, y: 0 },
        },
      ],
      joinProtection: false,
    },
  });
  const alice = world.pilot('Alice');
  // A third of a second each way, as while a phone changes networks; then the usual trip.
  const client = new PredictingClient(alice, await alice.frame(), 20 + ONE_WAY_FRAMES);
  await flyTogether(world, [client], 90, () => hold);
  client.quicken(ONE_WAY_FRAMES);
  const drawn: number[] = [];
  await flyTogether(
    world,
    [client],
    180,
    () => hold,
    () => {
      const rock = client.roid('drifter');
      if (rock) {
        expect(client.predicts(rock)).toBe(false);
        drawn.push(rock.position.x);
      }
    }
  );
  expect(drawn).toHaveLength(180);
  // Every rock and ship drawn from frames runs a tenth fast until the page has caught up with the
  // shorter trip; none ever stands for a frame and then jumps.
  const strides = drawn.slice(1).map((x, frame) => (x - (drawn[frame] ?? x)) / DRIFT);
  expect(Math.min(...strides)).toBeGreaterThan(0.85);
  expect(Math.max(...strides)).toBeLessThan(1.15);
});
