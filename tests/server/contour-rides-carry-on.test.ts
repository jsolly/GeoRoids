/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_LOCK, contourLockSpeed } from '../../shared/contourLock';
import { hullRadiusForKit } from '../../shared/shipKits';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain } from '../../shared/terrainField';
import type { ContourLockState, Position } from '../../shared-types';
import {
  actor,
  alongRail,
  besideRail,
  cruise,
  face,
  flyTogether,
  headingAlong,
  hold,
  latestFrame,
  PredictingClient,
  RIDE_SCENE,
  riding,
  rockIn,
  rockSpread,
  ScriptedRider,
  speedOf,
  type TestWorld,
  testWorld,
  theOtherWay,
  westboundRail,
} from './server.helpers';

const { seed: SEED, near: NEAR, oneWayFrames: ONE_WAY_FRAMES } = RIDE_SCENE;
const RIDE_SPEED = contourLockSpeed(SHIP.MAX_VELOCITY);
/** A ride this old has a beat of its wave just behind it, on the server too, and none due for a while. */
const JUST_AFTER_A_BEAT = GAME.FPS + ONE_WAY_FRAMES + 3;
/** Far enough on for a rock to reach the rider's page, and reached before the next beat shoves it. */
const BEFORE_THE_NEXT_BEAT = 165;
/** A rock the wave barely stirs. */
const BOULDER = { material: 'metal', size: 84 } as const;
/** What a pilot needs to let go, hop or brake once the line ahead turns red, in frames. */
const TIME_TO_ACT = 1.5 * GAME.FPS;
/** Longer than any ride below takes to reach its rock. */
const RIDE_FRAMES = 5 * GAME.FPS;

test('A Hauler rides on through the rock that throws a Scout off the same line, slower for a moment, and a partner sees that rock fly off spinning', async () => {
  for (const { kit, ridesOn } of [
    { kit: 'hauler', ridesOn: true },
    { kit: 'scout', ridesOn: false },
  ] as const) {
    const { world, client, partner, rail } = await riding(kit, { frames: JUST_AFTER_A_BEAT });
    // It stands beside the line, so the hull catches it with its shoulder and leaves it whole.
    const size = 20;
    const aside = 0.9 * (hullRadiusForKit(kit) + size);
    const at = besideRail(client.ship.position, rail, BEFORE_THE_NEXT_BEAT, aside);
    world.addRock({ id: 'loose', material: 'metal', size, at });
    let slowest = RIDE_SPEED;
    await flyTogether(
      world,
      [client, partner],
      120,
      (each) => (each === client ? cruise(Math.PI) : hold),
      () => {
        slowest = Math.min(slowest, speedOf(client.ship));
      }
    );

    const row = actor(latestFrame(client.pilot), client.pilot.id);
    expect(client.diagnostics.report().localContacts, kit).toBeGreaterThan(0);
    expect(client.ship.contourLock, kit).toEqual(ridesOn ? rail : null);
    expect(row.contourLock ?? null, kit).toEqual(ridesOn ? rail : null);
    expect(client.epochs.size, kit).toBe(1);
    if (ridesOn) {
      expect(slowest).toBeLessThan(0.97 * RIDE_SPEED);
      expect(speedOf(client.ship)).toBeCloseTo(RIDE_SPEED, 6);
      const knocked = rockIn(latestFrame(partner.pilot), 'loose');
      expect(speedOf(knocked)).toBeGreaterThan(0.3);
      expect(Math.abs(knocked.angularVelocity)).toBeGreaterThan(0.001);
      expect(rockSpread([client, partner], 'loose')).toBeLessThan(2);
    }
  }
});

test('A rider who smashes a light rock square on rides on hurt, and is paid nothing for it', async () => {
  const { world, client, rail } = await riding('scout', { frames: JUST_AFTER_A_BEAT });
  const { pilot } = client;
  const at = alongRail(client.ship.position, rail, BEFORE_THE_NEXT_BEAT);
  world.addRock({ id: 'light', material: 'ice', size: 12, at });
  const { health } = actor(latestFrame(pilot), pilot.id);
  await flyTogether(world, [client], 120, () => cruise(Math.PI));

  const frame = latestFrame(pilot);
  expect(frame.state.asteroids.some(({ id }) => id === 'light')).toBe(false);
  expect(actor(frame, pilot.id).health).toBeLessThan(health);
  // A ram that pays leaves its ore where the hull sweeps it up at once.
  expect([actor(frame, pilot.id).cargo, frame.state.loot]).toEqual([0, []]);
  expect(client.ship.contourLock).toEqual(rail);
  expect(actor(frame, pilot.id).contourLock).toEqual(rail);
  expect(client.epochs.size).toBe(1);
});

/** A Scout parked on a line with a boulder ahead of it along `boulderWay`. */
async function parkedOnALine(boulderWay: (rail: ContourLockState) => ContourLockState) {
  ensureTerrain(SEED);
  const { at, rail } = westboundRail(NEAR);
  const blocked = boulderWay(rail);
  const world = await testWorld({
    seed: SEED,
    scene: {
      pilots: [{ name: 'Rider', kit: 'scout', at }],
      rocks: [{ id: 'boulder', ...BOULDER, at: alongRail(at, blocked, 400) }],
      joinProtection: false,
    },
  });
  const rider = world.pilot('Rider');
  const client = new PredictingClient(rider, await rider.frame(), ONE_WAY_FRAMES);
  return { world, client, blocked, along: headingAlong(at, blocked) };
}

test('A pilot nosing square at a line is sent along it the clear way, and one already heading along it is never turned round', async () => {
  for (const boulderWay of [(rail: ContourLockState) => rail, theOtherWay]) {
    for (const { offTheLine, clear } of [
      { offTheLine: 90, clear: true },
      // Still leaning the way the boulder is.
      { offTheLine: 75, clear: true },
      { offTheLine: 45, clear: false },
      { offTheLine: 0, clear: false },
    ]) {
      const { world, client, blocked, along } = await parkedOnALine(boulderWay);
      await flyTogether(world, [client], 30, () => face(along + (offTheLine * Math.PI) / 180));
      const nose = `${offTheLine} degrees off the line, boulder ${blocked.direction}`;
      const way = clear ? theOtherWay(blocked) : blocked;
      expect(client.lockContour().direction, nose).toBe(way.direction);
    }
  }
});

/** The rail a Scout parked at `at` takes when it presses Contour Lock with its nose at `heading`. */
async function pressFrom(
  { at, heading }: { at: Position; heading: number },
  ...rocks: readonly Parameters<TestWorld['addRock']>[0][]
): Promise<ContourLockState> {
  ensureTerrain(SEED);
  const world = await testWorld({
    seed: SEED,
    scene: { pilots: [{ name: 'Rider', kit: 'scout', at }], rocks, joinProtection: false },
  });
  const rider = world.pilot('Rider');
  const client = new PredictingClient(rider, await rider.frame(), ONE_WAY_FRAMES);
  await flyTogether(world, [client], 30, () => face(heading));
  return client.lockContour();
}

/** Between two lines that run on side by side, heading along both, and the far side of the nearer one. */
const BETWEEN_LINES = { at: { x: -4191, y: 3086 }, heading: 2.76, aside: -30 } as const;
/** The same elsewhere, with a boulder that the farther line meets a fifth of a second later. */
const BARELY_CLEARER = { at: { x: -5180, y: 1500 }, heading: -1.458, aside: -20 } as const;
/** On one line and heading along it, with the next too far aside to be as good, but still in reach. */
const FARTHER_LINE = { at: { x: -6380, y: 1740 }, heading: 0.6933, aside: -40 } as const;

test('A pilot between two lines nearly as near catches the one a boulder leaves clear, but not one it would end a moment later', async () => {
  for (const { spot, distance, changes } of [
    { spot: BETWEEN_LINES, distance: 260, changes: true },
    { spot: BARELY_CLEARER, distance: 420, changes: false },
  ]) {
    const nearer = await pressFrom(spot);
    const at = besideRail(spot.at, nearer, distance, spot.aside);
    const taken = await pressFrom(spot, { id: 'boulder', ...BOULDER, at });
    const lines = Math.abs(taken.height - nearer.height) / TERRAIN.CONTOUR_INTERVAL;
    expect(lines, `${distance}`).toBeCloseTo(changes ? 1 : 0, 9);
  }
});

test('A press that a boulder would end within a second on the nearest line takes the next line in reach instead', async () => {
  const nearest = await pressFrom(FARTHER_LINE);
  const at = besideRail(FARTHER_LINE.at, nearest, 130, FARTHER_LINE.aside);
  const taken = await pressFrom(FARTHER_LINE, { id: 'boulder', material: 'metal', size: 60, at });
  expect(Math.abs(taken.height - nearest.height)).toBeCloseTo(TERRAIN.CONTOUR_INTERVAL, 9);
});

/** On a line with no other in reach. */
const LONE_LINE = {
  at: { x: -3860, y: 1500 },
  rail: { height: 2 * TERRAIN.CONTOUR_INTERVAL, direction: -1 },
} as const;

test('A pilot leaning along a line is turned right round for a ride that lasts two seconds longer behind them, and not for one second', async () => {
  ensureTerrain(SEED);
  const { at, rail } = LONE_LINE;
  const back = theOtherWay(rail);
  for (const { behind, turned } of [
    { behind: 620, turned: false },
    { behind: 900, turned: true },
  ]) {
    const world = await testWorld({
      seed: SEED,
      scene: {
        pilots: [{ name: 'Rider', kit: 'scout', at }],
        rocks: [
          { id: 'ahead', ...BOULDER, at: alongRail(at, rail, 420) },
          { id: 'behind', ...BOULDER, at: alongRail(at, back, behind) },
        ],
        joinProtection: false,
      },
    });
    const rider = world.pilot('Rider');
    const client = new PredictingClient(rider, await rider.frame(), ONE_WAY_FRAMES);
    const leaning = headingAlong(at, rail) + (75 * Math.PI) / 180;
    await flyTogether(world, [client], 30, () => face(leaning));
    const [onward = 0, backward = 0] = [rail, back].map((way) => client.ship.rideEnd(way)?.frames);
    // Both last long enough to be worth taking, and the one behind by a good deal.
    expect(onward, `${behind}`).toBeGreaterThan(GAME.FPS);
    expect(backward - onward, `${behind}`).toBeGreaterThan(0.75 * GAME.FPS);
    expect(client.lockContour().direction, `${behind}`).toBe((turned ? back : rail).direction);
  }
});

/** How far beside the line, in px, a loose rock clips a Scout off it and leaves it most of its way. */
const KNOCK_ASIDE = 30;

/** A rock put ahead of a rider: how it stands to the line and drifts across it, and what comes of it. */
interface Ahead {
  readonly what: string;
  readonly material: 'ice' | 'metal' | 'rubble';
  readonly size: number;
  readonly distance: number;
  readonly aside: number;
  /** Px a frame across the line, toward its left. */
  readonly drift: number;
  readonly endsRide: boolean;
}

/** Fly a ride nobody steers until it ends, and how long the line ahead was red without a break by then. */
async function rideOut(world: TestWorld, client: PredictingClient, rail: ContourLockState) {
  let warned = 0;
  let everWarned = false;
  let ended = false;
  await flyTogether(
    world,
    [client],
    RIDE_FRAMES,
    () => cruise(Math.PI),
    () => {
      ended ||= client.ship.contourLock === null;
      if (!ended) {
        warned = client.ship.rideEnd(rail)?.blocker ? warned + 1 : 0;
        everWarned ||= warned > 0;
      }
    }
  );
  return { ended, warned, everWarned };
}

test('A rider is warned of a boulder in time to act, and never of a rock they will shoulder aside, one their wave will clear or one that will have drifted clear', async () => {
  for (const rock of [
    {
      what: 'a boulder',
      ...BOULDER,
      distance: 560,
      aside: 0,
      drift: 0,
      endsRide: true,
    },
    {
      what: 'a boulder drifting in',
      ...BOULDER,
      distance: 560,
      aside: -230,
      drift: 1.5,
      endsRide: true,
    },
    {
      what: 'a boulder drifting off',
      ...BOULDER,
      distance: 560,
      aside: 0,
      drift: 1.5,
      endsRide: false,
    },
    {
      what: 'a light rock',
      material: 'ice',
      size: 14,
      distance: 560,
      aside: 0,
      drift: 0,
      endsRide: false,
    },
    {
      what: 'a rock the wave will clear',
      material: 'rubble',
      size: 34,
      distance: 560,
      aside: 0,
      drift: 0,
      endsRide: false,
    },
  ] satisfies Ahead[]) {
    const { world, client, rail } = await riding('scout');
    const { what, material, size } = rock;
    const at = besideRail(client.ship.position, rail, rock.distance, rock.aside);
    const across = besideRail(client.ship.position, rail, rock.distance, rock.aside + rock.drift);
    const velocity = { x: across.x - at.x, y: across.y - at.y };
    world.addRock({ id: 'ahead', material, size, at, velocity });
    const { ended, warned, everWarned } = await rideOut(world, client, rail);
    expect(ended, what).toBe(rock.endsRide);
    if (rock.endsRide) {
      expect(warned, what).toBeGreaterThanOrEqual(TIME_TO_ACT);
    } else {
      expect(everWarned, what).toBe(false);
    }
  }
});

test('A rider is warned in time to act of a boulder at rest off the line that another one is about to knock into their way', async () => {
  const { world, client, rail } = await riding('scout');
  const { position } = client.ship;
  const beside = (aside: number) => besideRail(position, rail, 660, aside);
  const [from, onward] = [beside(-570), beside(-568)];
  const velocity = { x: onward.x - from.x, y: onward.y - from.y };
  world.addRock({ id: 'resting', material: 'metal', size: 60, at: beside(-170) });
  world.addRock({ id: 'coming', material: 'metal', size: 84, at: from, velocity });
  const { ended, warned } = await rideOut(world, client, rail);
  expect(ended).toBe(true);
  expect(warned).toBeGreaterThanOrEqual(TIME_TO_ACT);
});

test('A pilot knocked off a line who presses Contour Lock at once is back on a line as soon as the knock fades', async () => {
  const { world, client, rail } = await riding('scout', { frames: JUST_AFTER_A_BEAT });
  const at = besideRail(client.ship.position, rail, BEFORE_THE_NEXT_BEAT, KNOCK_ASIDE);
  world.addRock({ id: 'loose', material: 'rubble', size: 15, at });
  while (client.ship.contourLock) {
    await flyTogether(world, [client], 1, () => cruise(Math.PI));
  }
  // Still flying off the rock faster than its engines would take it.
  expect(speedOf(client.ship)).toBeGreaterThan(1.2 * SHIP.MAX_VELOCITY);
  client.pressContourLock();
  expect(client.ship.contourLock).toBeNull();
  await flyTogether(world, [client], CONTOUR_LOCK.pressHoldFrames + 1, () => cruise(Math.PI));
  expect(client.ship.contourLock).not.toBeNull();
  await flyTogether(world, [client], GAME.FPS, () => cruise(Math.PI));
  expect(client.ship.contourLock).not.toBeNull();
  expect(client.epochs.size).toBe(1);
});

test('A tampered page that owns up to hitting a boulder but claims to ride on through it is thrown off its line', async () => {
  ensureTerrain(SEED);
  const start = westboundRail(NEAR);
  const at = alongRail(start.at, start.rail, 150);
  const world = await testWorld({
    seed: SEED,
    scene: {
      pilots: [{ name: 'Rider', kit: 'scout', at: start.at }],
      rocks: [{ id: 'boulder', material: 'metal', size: 40, at }],
      joinProtection: false,
    },
  });
  const pilot = world.pilot('Rider');
  await pilot.frame();
  const rider = new ScriptedRider(world, pilot, start);
  rider.bounced = ['boulder'];
  await rider.ride(40);
  const kick = actor(await pilot.frame(), pilot.id).playerMotion?.kick;
  expect(Math.hypot(kick?.x ?? 0, kick?.y ?? 0)).toBeGreaterThan(RIDE_SPEED / 2);
});
