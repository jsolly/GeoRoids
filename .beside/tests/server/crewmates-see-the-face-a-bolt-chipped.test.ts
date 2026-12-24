/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { LASER } from '../../shared/constants/gameplay';
import { chipsSince, drawnShot, rockIn, testWorld } from './server.helpers';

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

/** A jagged boulder's outline: spikes at its full size with hollows cut halfway in between them. */
const SPIKES = [1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5];

test('A bolt fired into a hollow of a jagged boulder chips it at the edge a hull would bump, not deep inside', async () => {
  const world = await testWorld({
    seed: 31,
    scene: {
      pilots: [
        // Due west, facing a spike, and south-west, facing the hollow beside it.
        { name: 'Spike', kit: 'scout', at: FIELD },
        { name: 'Hollow', kit: 'scout', at: { x: BOULDER.x - 150, y: BOULDER.y + 150 } },
      ],
      rocks: [{ id: 'boulder', material: 'metal', size: SIZE, at: BOULDER, outline: SPIKES }],
      pickupsAt: { x: FIELD.x - 2_400, y: FIELD.y - 2_400 },
    },
  });
  for (const name of ['Spike', 'Hollow']) {
    const pilot = world.pilot(name);
    const mark = pilot.wire.mark();
    await world.shoot(pilot, 'boulder');
    const boulder = rockIn(await pilot.frame(), 'boulder');
    const depths = chipsSince(pilot.wire, mark).map((chip) =>
      Math.hypot(chip.position.x - boulder.position.x, chip.position.y - boulder.position.y)
    );
    expect(depths, name).toHaveLength(1);
    expect(depths[0], name).toBeGreaterThan(RIM.min);
    expect(depths[0], name).toBeLessThan(RIM.max);
  }
});

test('A pilot on a slow phone sees a bolt stop at the boulder it strikes, never come out of the far side', async () => {
  const world = await testWorld({
    seed: 37,
    scene: {
      pilots: [{ name: 'West', kit: 'scout', at: FIELD }],
      rocks: [{ id: 'boulder', material: 'metal', size: SIZE, at: BOULDER }],
      pickupsAt: { x: FIELD.x - 2_400, y: FIELD.y - 2_400 },
    },
  });
  // Sixty, ten and three repaints a second: on the slowest a bolt crosses the boulder between two.
  for (const ticksPerRepaint of [1, 6, 20]) {
    const { toRock, size, drawn } = await drawnShot(
      world,
      world.pilot('West'),
      'boulder',
      ticksPerRepaint
    );
    await world.step(60);
    const shown = drawn.filter((along) => along !== null);
    expect(shown.length, `${ticksPerRepaint} ticks a repaint`).toBeGreaterThan(0);
    expect(Math.max(...shown), `${ticksPerRepaint} ticks a repaint`).toBeLessThan(
      toRock - size + LASER.HIT_RADIUS
    );
  }
});
