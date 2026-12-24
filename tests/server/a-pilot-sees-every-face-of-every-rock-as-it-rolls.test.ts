/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { ROID } from '../../shared/constants/gameplay';
import { METEOR } from '../../shared/meteors';
import { rock } from '../helpers/rocks';
import { rocksWithHoles } from './server.helpers';

const MINERALS = ['ice', 'metal', 'rubble', 'crystal'] as const;
/** From a break's small fragment to a colossal deposit. */
const SIZES = [12, 30, ROID.SIZE, ROID.COLOSSAL_SIZE];
/** Whole, and worn past each of the points where it loses a chunk. */
const HEALTHS = [1, 0.6, 0.4, 0.1];
const HERE = { x: 0, y: 0 };

test('A pilot sees every face of every rock, whatever its mineral, size and wear, as it rolls, and none has a hole in it', () => {
  const rocks = MINERALS.flatMap((mineral) =>
    SIZES.flatMap((size) =>
      HEALTHS.map((health) => {
        const whole = rock(`${mineral}-${size}-at-${health}`, mineral, size, HERE);
        return { ...whole, health: whole.maxHealth * health };
      })
    )
  );
  const { material: _, ...bare } = rock('of-no-mineral', 'metal', ROID.SIZE, HERE);
  const mirror = {
    ...rock('mirror', 'metal', ROID.SIZE, HERE, HERE, 0, [1, 0.8, 1, 1, 0.8, 1]),
    phenomenon: { kind: 'reflective', clusterId: 'mirrors', energy: 0, maxEnergy: 3 },
  } as const;
  const meteors = ['meteor-1', 'meteor-2'].map((id) => ({
    id,
    position: HERE,
    velocity: { x: 0, y: METEOR.speed },
    r: METEOR.radius,
  }));

  expect(rocksWithHoles([...rocks, bare, mirror], meteors)).toEqual([]);
});
