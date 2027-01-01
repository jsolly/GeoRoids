/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { GAME } from '../../shared/constants/gameplay';
import { STOCK_LOADOUT, withModule } from '../../shared/loadout';
import { hullRadiusForKit } from '../../shared/shipKits';
import {
  actor,
  besideRail,
  cruise,
  flyTogether,
  gap,
  hold,
  latestFrame,
  PredictingClient,
  RIDE_SCENE,
  riding,
  tellRams,
  testWorld,
  thrustX,
} from './server.helpers';

/** Level open floor far from Town Square and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
const BOULDER = 40;
const TOUCHING = hullRadiusForKit('scout') + BOULDER;
/** A rock that no hull shoulders aside and no wave clears off the line. */
const HEAVY = { material: 'metal', size: 84 } as const;
/** The page is this many frames from the server, each way. */
const ONE_WAY_FRAMES = 4;

/**
 * Three ways into a boulder: a short run-up that has not reached cruise, a long one that has, and a
 * boulder flung at the ship, whose blow crushes. The last costs twice what the others do.
 */
const RAMS = [
  { ram: 'slowly', gap: 45, drift: 0, costs: 25 },
  { ram: 'at cruise', gap: 320, drift: 0, costs: 25 },
  { ram: 'with the boulder flying at them', gap: 420, drift: -1.6, costs: 50 },
] as const;
/** An empty hold, one the crushing blow empties and goes past, and one that takes any of them whole. */
const HOLDS = [0, 320, 500] as const;
/** Half a second: the ram is still the same one to the server for all of it. */
const PUSHES_ON_FRAMES = GAME.FPS / 2;

for (const { ram, gap, drift, costs } of RAMS) {
  test(`A pilot who rams a boulder ${ram} is warned of exactly what the ram then takes, laden or empty, and of nothing more as they push on into it`, async () => {
    for (const cargo of HOLDS) {
      const world = await testWorld({
        seed: 71,
        scene: {
          pilots: [{ name: 'Rammer', kit: 'scout', at: FIELD, cargo }],
          rocks: [
            {
              id: 'boulder',
              material: 'metal',
              size: BOULDER,
              at: { x: FIELD.x + TOUCHING + gap, y: FIELD.y },
              velocity: { x: drift, y: 0 },
            },
          ],
          joinProtection: false,
        },
      });
      const pilot = world.pilot('Rammer');
      const client = new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);

      const told = await tellRams(world, client, thrustX(1));

      // What the server charged: the hold first, a point of damage for ten ore, then the hull.
      const row = actor(latestFrame(pilot), pilot.id);
      const ore = Math.min(cargo, costs * 10);
      const hull = costs - ore / 10;
      expect(row.cargo).toBe(cargo - ore);
      expect(Math.round(100 - row.health)).toBe(Math.round(hull));
      // The arc, the count and the panel's cells and figure were all up, in time to act on, and the
      // last thing they said is what the loss text then said.
      expect(told.warnings).toEqual([{ ore, hull: Math.round(hull) }]);
      expect(told.losses).toEqual(told.warnings);
      // Once it was up it stayed up, on one figure, until they touched.
      expect(told.figures).toEqual(told.warnings);
      expect(told.warnedFrames).toBeGreaterThan(20);

      // They push on into it: the rest of that ram costs nothing, and warns of nothing.
      const { health } = row;
      const warnedAgain: number[] = [];
      await flyTogether(
        world,
        [client],
        PUSHES_ON_FRAMES,
        () => thrustX(1),
        () => {
          const next = client.forecast.next();
          if (next) {
            warnedAgain.push(Math.round(next.stakes.hull));
          }
        }
      );
      expect(warnedAgain).toEqual([]);
      expect(actor(latestFrame(pilot), pilot.id).health).toBe(health);
    }
  });
}

/** A Hauler built for speed at Town Square: lighter than stock, and faster down a rail. */
const SPRINTER = withModule(withModule(STOCK_LOADOUT, 'frame-gossamer'), 'engine-torch');

for (const { rider, kit, loadout, light } of [
  { rider: 'A Scout', kit: 'scout', loadout: STOCK_LOADOUT, light: 13 },
  { rider: 'A Hauler refitted for speed', kit: 'hauler', loadout: SPRINTER, light: 24 },
] as const) {
  test(`${rider} on a rail is warned of exactly what the rock its hull shoulders aside and the boulder that ends the ride then take, and never of a rock the wave clears`, async () => {
    const { world, client, rail } = await riding(kit, { frames: 1 });
    client.pilot.send('setLoadout', { loadout });
    // A beat of the ride's wave has just gone out on both ends, and none is due for most of a second.
    await flyTogether(world, [client], GAME.FPS + RIDE_SCENE.oneWayFrames + 2, () =>
      cruise(Math.PI)
    );
    expect(client.ship.loadout).toEqual(loadout);
    const { position } = client.ship;
    for (const [id, material, size, distance, aside] of [
      ['shouldered', 'rubble', light, 165, 3],
      ['cleared', 'rubble', 26, 420, 4],
      ['boulder', HEAVY.material, HEAVY.size, 900, 4],
    ] as const) {
      world.addRock({ id, material, size, at: besideRail(position, rail, distance, aside) });
    }
    /** The last figure the page showed for each rock, and what the server took, blow by blow. */
    const told = new Map<string, number>();
    const taken: number[] = [];
    let { health } = actor(latestFrame(client.pilot), client.pilot.id);
    const ride = (frames: number) =>
      flyTogether(
        world,
        [client],
        frames,
        () => cruise(Math.PI),
        () => {
          const row = actor(latestFrame(client.pilot), client.pilot.id);
          if (row.health < health) {
            taken.push(health - row.health);
          }
          ({ health } = row);
          for (const { id, stakes } of client.forecast.threats()) {
            told.set(id, stakes.hull);
          }
        }
      );
    for (let frame = 0; frame < 6 * GAME.FPS && client.ship.contourLock; frame++) {
      await ride(1);
    }
    await ride(2 * RIDE_SCENE.oneWayFrames);

    // The ride shouldered one rock on its way, went by the second and ended on the third.
    expect(client.ship.contourLock).toBeNull();
    const [shouldered, ending] = taken;
    expect(taken.length).toBe(2);
    expect(shouldered).toBeGreaterThan(0);
    expect(ending).toBeGreaterThan(shouldered ?? 0);
    expect([...told]).toEqual([
      ['shouldered', shouldered],
      ['boulder', ending],
    ]);
  });
}

test('A rail rider with a boulder close behind a rock their hull shoulders aside is warned of the boulder from the first', async () => {
  const { world, client, rail } = await riding('scout', {
    frames: GAME.FPS + RIDE_SCENE.oneWayFrames + 3,
  });
  const { position } = client.ship;
  for (const [id, material, size, distance] of [
    ['shouldered', 'rubble', 13, 165],
    ['boulder', HEAVY.material, HEAVY.size, 330],
  ] as const) {
    world.addRock({ id, material, size, at: besideRail(position, rail, distance, 3) });
  }
  const told: string[] = [];
  const shoulders: number[] = [];
  for (let frame = 0; frame < 2 * GAME.FPS && client.ship.contourLock; frame++) {
    await flyTogether(world, [client], 1, () => cruise(Math.PI));
    shoulders.push(client.diagnostics.report().localContacts);
    told.push(...client.forecast.threats().map(({ id }) => id));
  }
  // It met the light rock on the way, and rode on into the boulder.
  expect(shoulders).toContain(1);
  expect(client.ship.contourLock).toBeNull();
  expect(new Set(told)).toEqual(new Set(['boulder']));
});

test('A rail rider who brakes for a boulder too late to stop is told at once of the lighter blow the brake leaves, and takes that one', async () => {
  const { world, client, rail } = await riding('scout', {
    frames: GAME.FPS + RIDE_SCENE.oneWayFrames + 3,
  });
  const { position } = client.ship;
  world.addRock({ id: 'boulder', ...HEAVY, at: besideRail(position, rail, 520, 4) });
  /** From here a held brake takes the ride down to where the boulder no longer crushes the hull. */
  const BRAKES_AT = hullRadiusForKit('scout') + HEAVY.size + 80;
  let braking = false;
  const steer = () => (braking ? hold : cruise(Math.PI));
  const told: { hull: number; braking: boolean; red: boolean }[] = [];
  for (let frame = 0; frame < 6 * GAME.FPS && client.ship.contourLock; frame++) {
    const boulder = client.roid('boulder');
    braking ||= boulder !== undefined && gap(boulder.position, client.ship.position) < BRAKES_AT;
    await flyTogether(world, [client], 1, steer);
    const next = client.forecast.next();
    if (next && client.ship.contourLock) {
      const red = Boolean(client.ship.rideEnd(rail)?.blocker);
      told.push({ hull: Math.round(next.stakes.hull), braking, red });
    }
  }
  await flyTogether(world, [client], 2 * RIDE_SCENE.oneWayFrames, () => hold);
  const lost = 100 - actor(latestFrame(client.pilot), client.pilot.id).health;

  // At speed the boulder would crush the hull; braked, it costs half that, as the HUD then said.
  expect(client.ship.contourLock).toBeNull();
  expect(lost).toBe(25);
  expect(told.filter((frame) => !frame.braking).every(({ hull }) => hull === 2 * lost)).toBe(true);
  expect(told.at(-1)).toEqual({ hull: lost, braking: true, red: true });
  // A fifth of a second after the brake, the last of the old price is gone for good.
  const braked = told.filter((frame) => frame.braking);
  expect(braked.length).toBeGreaterThan(GAME.FPS / 5);
  expect(braked.slice(GAME.FPS / 5).every(({ hull }) => hull === lost)).toBe(true);
  // The floor and the HUD agree all the way: the line is red for as long as the blow is told.
  expect(told.every(({ red }) => red)).toBe(true);
});

test('A pilot whose page paints late and shows the next picture only after the ram reads what the ram took, never that the way is clear', async () => {
  // A picture every sixth of a second, so the last one before the hit still shows it coming.
  const PAINT_FRAMES = GAME.FPS / 6;
  for (const gap of [200, 210, 220, 230]) {
    const world = await testWorld({
      seed: 71,
      scene: {
        pilots: [{ name: 'Rammer', kit: 'scout', at: FIELD }],
        rocks: [
          {
            id: 'boulder',
            material: 'metal',
            size: BOULDER,
            at: { x: FIELD.x + TOUCHING + gap, y: FIELD.y },
          },
        ],
        joinProtection: false,
      },
    });
    const pilot = world.pilot('Rammer');
    const client = new PredictingClient(pilot, await pilot.frame(), ONE_WAY_FRAMES);
    client.labour(PAINT_FRAMES);
    const coming: (number | undefined)[] = [];
    const after: { state: string | undefined; hull: number | undefined; marked: number }[] = [];
    // Until they have rammed it and the next few pictures have been painted.
    for (let paint = 0; paint < 40 && after.length < 3; paint++) {
      await flyTogether(world, [client], PAINT_FRAMES, () => thrustX(1));
      const price = client.forecast.price(client.paintedAt());
      if (client.diagnostics.report().localContacts === 0) {
        coming.push(price?.stakes.hull);
      } else {
        const marked = client.forecast.threats().length;
        after.push({ state: price?.state, hull: price?.stakes.hull, marked });
      }
    }
    const took = 100 - actor(latestFrame(pilot), pilot.id).health;
    expect(took, `${gap}`).toBeGreaterThan(0);
    expect(coming.at(-1), `${gap}`).toBe(took);
    const landed = { state: 'landed', hull: took, marked: 0 };
    expect(after, `${gap}`).toEqual([landed, landed, landed]);
  }
});
