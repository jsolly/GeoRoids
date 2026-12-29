/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { hullRadiusForKit } from '../../shared/shipKits';
import {
  actor,
  latestFrame,
  PredictingClient,
  tellRams,
  testWorld,
  thrustX,
} from './server.helpers';

/** Level open floor far from Town Square and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
const BOULDER = 40;
const TOUCHING = hullRadiusForKit('scout') + BOULDER;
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

for (const { ram, gap, drift, costs } of RAMS) {
  test(`A pilot who rams a boulder ${ram} is warned of exactly what the ram then takes, laden or empty`, async () => {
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
    }
  });
}
