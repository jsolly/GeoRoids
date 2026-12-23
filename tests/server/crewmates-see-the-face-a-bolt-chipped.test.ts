/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { LASER } from '../../shared/constants/gameplay';
import { chipsSince, rockIn, testWorld } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };
/** A metal boulder survives a chip, so the crew is told where it was struck. */
const BOULDER = { x: FIELD.x + 160, y: FIELD.y };
const SIZE = 40;
/** A chip lands on the rim: no nearer the centre than the boulder's radius, no farther than a bolt's reach past it. */
const RIM = { min: SIZE - 1, max: SIZE + LASER.HIT_RADIUS + 1 };

test('Two pilots can chip a metal boulder from two sides, and each chip shows the whole crew the face the bolt struck', async () => {
  const world = await testWorld({
    seed: 29,
    scene: {
      pilots: [
        { name: 'West', kit: 'scout', at: FIELD },
        { name: 'South', kit: 'scout', at: { x: BOULDER.x, y: BOULDER.y + 200 } },
      ],
      rocks: [{ id: 'boulder', material: 'metal', size: SIZE, at: BOULDER }],
      pickupsAt: { x: FIELD.x - 2_400, y: FIELD.y - 2_400 },
    },
  });
  const [west, south] = [world.pilot('West'), world.pilot('South')];

  // West fires east; the boulder survives and both pilots hear of one chip on its west face.
  const westMarks = [west.wire.mark(), south.wire.mark()] as const;
  await world.shoot(west, 'boulder');
  await south.settle();
  const afterWest = rockIn(await west.frame(), 'boulder');
  const westChips = chipsSince(west.wire, westMarks[0]);
  expect(chipsSince(south.wire, westMarks[1])).toEqual(westChips);
  expect(westChips.map((chip) => chip.asteroidId)).toEqual(['boulder']);
  expect(afterWest.health).toBeLessThan(afterWest.maxHealth);
  const westFace = {
    x: (westChips[0]?.position.x ?? Number.NaN) - afterWest.position.x,
    y: (westChips[0]?.position.y ?? Number.NaN) - afterWest.position.y,
  };
  expect(Math.hypot(westFace.x, westFace.y)).toBeGreaterThan(RIM.min);
  expect(Math.hypot(westFace.x, westFace.y)).toBeLessThan(RIM.max);
  expect(westFace.x).toBeLessThan(-RIM.min);

  // South fires north; this chip lands on the underside, the face toward South.
  const southMarks = [west.wire.mark(), south.wire.mark()] as const;
  await world.shoot(south, 'boulder');
  await west.settle();
  const afterSouth = rockIn(await south.frame(), 'boulder');
  const southChips = chipsSince(south.wire, southMarks[1]);
  expect(chipsSince(west.wire, southMarks[0])).toEqual(southChips);
  expect(southChips.map((chip) => chip.asteroidId)).toEqual(['boulder']);
  const southFace = {
    x: (southChips[0]?.position.x ?? Number.NaN) - afterSouth.position.x,
    y: (southChips[0]?.position.y ?? Number.NaN) - afterSouth.position.y,
  };
  expect(Math.hypot(southFace.x, southFace.y)).toBeGreaterThan(RIM.min);
  expect(Math.hypot(southFace.x, southFace.y)).toBeLessThan(RIM.max);
  expect(southFace.y).toBeGreaterThan(RIM.min);
});
