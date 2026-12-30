/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { GAME } from '../../shared/constants/gameplay';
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

test('A rail rider is warned of exactly what the boulder that ends the ride then takes, and never of the rocks the hull shoulders aside or the wave clears', async () => {
  // A beat of the ride's wave has just gone out on both ends, and none is due for most of a second.
  const { world, client, rail } = await riding('scout', {
    frames: GAME.FPS + RIDE_SCENE.oneWayFrames + 3,
  });
  const { position } = client.ship;
  for (const [id, material, size, distance, aside] of [
    ['shouldered', 'rubble', 13, 165, 3],
    ['cleared', 'rubble', 34, 420, 4],
    ['boulder', HEAVY.material, HEAVY.size, 900, 4],
  ] as const) {
    world.addRock({ id, material, size, at: besideRail(position, rail, distance, aside) });
  }
  const warned = new Map<string, { ore: number; hull: number }>();
  const shoulders: number[] = [];
  let health = 0;
  for (let frame = 0; frame < 6 * GAME.FPS && client.ship.contourLock; frame++) {
    health = actor(latestFrame(client.pilot), client.pilot.id).health;
    await flyTogether(world, [client], 1, () => cruise(Math.PI));
    shoulders.push(client.diagnostics.report().localContacts);
    for (const { id, stakes } of client.forecast.threats()) {
      warned.set(id, { ore: stakes.ore, hull: Math.round(stakes.hull) });
    }
  }
  await flyTogether(world, [client], 2 * RIDE_SCENE.oneWayFrames, () => cruise(Math.PI));
  const lost = Math.round(health - actor(latestFrame(client.pilot), client.pilot.id).health);

  // The ride shouldered one rock on its way, went by the second and ended on the third.
  expect(shoulders[GAME.FPS]).toBe(1);
  expect(client.ship.contourLock).toBeNull();
  expect(lost).toBeGreaterThan(0);
  expect([...warned]).toEqual([['boulder', { ore: 0, hull: lost }]]);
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
