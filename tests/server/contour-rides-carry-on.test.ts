/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_LOCK, contourLockSpeed } from '../../shared/contourLock';
import { hullRadiusForKit } from '../../shared/shipKits';
import { TERRAIN } from '../../shared/terrainConfig';
import { ensureTerrain } from '../../shared/terrainField';
import type { ContourLockState, Position, ShipKitId } from '../../shared-types';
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
  rockIn,
  rockSpread,
  ScriptedRider,
  type TestWorld,
  testWorld,
  theOtherWay,
  westboundRail,
} from './server.helpers';

const SEED = 43;
/** One way, in frames: 150 ms each way, the worst latency the game is tuned for. */
const ONE_WAY_FRAMES = 9;
/** Open field with a contour line running west. */
const NEAR = { x: -5000, y: 3400 };
const RIDE_SPEED = contourLockSpeed(SHIP.MAX_VELOCITY);
/** What a pilot needs to let go, hop or brake once the line ahead turns red, in frames. */
const TIME_TO_ACT = 1.5 * GAME.FPS;
/** Longer than any ride below takes to reach its rock. */
const RIDE_FRAMES = 5 * GAME.FPS;

interface Ride {
  readonly world: TestWorld;
  readonly client: PredictingClient;
  readonly rail: ContourLockState;
}

/** A pilot at speed on a line running west with no rock near it, and a partner parked beside it. */
async function riding(kit: ShipKitId): Promise<Ride & { readonly partner: PredictingClient }> {
  ensureTerrain(SEED);
  const { at, rail } = westboundRail(NEAR);
  const world = await testWorld({
    seed: SEED,
    scene: {
      pilots: [
        { name: 'Rider', kit, at },
        { name: 'Partner', kit: 'scout', at: { x: at.x - 500, y: at.y + 400 } },
      ],
      rocks: [],
      joinProtection: false,
    },
  });
  const page = async (name: string) => {
    const pilot = world.pilot(name);
    return new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);
  };
  const client = await page('Rider');
  const partner = await page('Partner');
  const all = [client, partner];
  await flyTogether(world, all, 30, (each) => (each === client ? face(Math.PI) : hold));
  expect(client.lockContour()).toEqual(rail);
  await flyTogether(world, all, 45, (each) => (each === client ? cruise(Math.PI) : hold));
  return { world, client, partner, rail };
}

const speedOf = ({ velocity }: { velocity: Position }): number =>
  Math.hypot(velocity.x, velocity.y);

test('A Hauler rides on through the rock that throws a Scout off the same line, slower for a moment, and a partner sees that rock fly off spinning', async () => {
  for (const { kit, ridesOn } of [
    { kit: 'hauler', ridesOn: true },
    { kit: 'scout', ridesOn: false },
  ] as const) {
    const { world, client, partner, rail } = await riding(kit);
    // It stands beside the line, so the hull catches it with its shoulder and leaves it whole.
    const size = 20;
    const aside = 0.955 * (hullRadiusForKit(kit) + size);
    const at = besideRail(client.ship.position, rail, 250, aside);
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
  const { world, client, rail } = await riding('scout');
  const { pilot } = client;
  const at = alongRail(client.ship.position, rail, 250);
  world.addRock({ id: 'light', material: 'ice', size: 14, at });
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
  const boulder = { id: 'boulder', material: 'metal', size: 40 } as const;
  const world = await testWorld({
    seed: SEED,
    scene: {
      pilots: [{ name: 'Rider', kit: 'scout', at }],
      rocks: [{ ...boulder, at: alongRail(at, blocked, 260) }],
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

/** Between two lines that run on side by side, heading along both, and the far side of the nearer one. */
const BETWEEN_LINES = { at: { x: -4191, y: 3086 }, heading: 2.76, aside: -30 } as const;

test('A pilot between two lines nearly as near catches the one a boulder leaves clear', async () => {
  ensureTerrain(SEED);
  const pressBeside = async (rocks: Parameters<typeof testWorld>[0]['scene']) => {
    const world = await testWorld({
      seed: SEED,
      scene: {
        pilots: [{ name: 'Rider', kit: 'scout', at: BETWEEN_LINES.at }],
        rocks: [],
        ...rocks,
        joinProtection: false,
      },
    });
    const rider = world.pilot('Rider');
    const client = new PredictingClient(rider, await rider.frame(), ONE_WAY_FRAMES);
    await flyTogether(world, [client], 30, () => face(BETWEEN_LINES.heading));
    return client.lockContour();
  };
  const nearer = await pressBeside({});
  const boulder = { id: 'boulder', material: 'metal', size: 40 } as const;
  const at = besideRail(BETWEEN_LINES.at, nearer, 260, BETWEEN_LINES.aside);
  const clearer = await pressBeside({ rocks: [{ ...boulder, at }] });
  expect(Math.abs(clearer.height - nearer.height)).toBeCloseTo(TERRAIN.CONTOUR_INTERVAL, 9);
});

/** How far beside the line, in px, a loose rock clips a Scout off it and leaves it most of its way. */
const KNOCK_ASIDE = 30;

/** A rock put ahead of a rider: how it stands to the line and drifts across it, and what comes of it. */
interface Ahead {
  readonly what: string;
  readonly material: 'ice' | 'metal';
  readonly size: number;
  readonly distance: number;
  readonly aside: number;
  /** Px a frame across the line, toward its left. */
  readonly drift: number;
  readonly endsRide: boolean;
}

test('A rider is warned of a boulder in time to act, and never of a rock they will shoulder aside or one that will have drifted clear', async () => {
  for (const rock of [
    {
      what: 'a boulder',
      material: 'metal',
      size: 40,
      distance: 560,
      aside: 0,
      drift: 0,
      endsRide: true,
    },
    {
      what: 'a boulder drifting in',
      material: 'metal',
      size: 40,
      distance: 560,
      aside: -230,
      drift: 1.5,
      endsRide: true,
    },
    {
      what: 'a boulder drifting off',
      material: 'metal',
      size: 40,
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
  ] satisfies Ahead[]) {
    const { world, client, rail } = await riding('scout');
    const { what, material, size } = rock;
    const at = besideRail(client.ship.position, rail, rock.distance, rock.aside);
    const across = besideRail(client.ship.position, rail, rock.distance, rock.aside + rock.drift);
    const velocity = { x: across.x - at.x, y: across.y - at.y };
    world.addRock({ id: 'ahead', material, size, at, velocity });
    // How long the line ahead has been red without a break, in frames.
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
          warned = client.ship.rideEnd(rail)?.rock ? warned + 1 : 0;
          everWarned ||= warned > 0;
        }
      }
    );
    expect(ended, what).toBe(rock.endsRide);
    if (rock.endsRide) {
      expect(warned, what).toBeGreaterThanOrEqual(TIME_TO_ACT);
    } else {
      expect(everWarned, what).toBe(false);
    }
  }
});

test('A pilot knocked off a line who presses Contour Lock at once is back on a line as soon as the knock fades', async () => {
  const { world, client, rail } = await riding('scout');
  const at = besideRail(client.ship.position, rail, 250, KNOCK_ASIDE);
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
