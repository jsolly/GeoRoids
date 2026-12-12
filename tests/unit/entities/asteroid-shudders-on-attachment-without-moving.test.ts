import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { ensureTerrain } from '../../../shared/terrainField';
import { Player } from '../../../src/entities/player/Player';
import { Roid } from '../../../src/entities/roid/Roid';
import { clearAsteroidLatches, recordAsteroidLatch } from '../../../src/entities/roid/roidRenderer';
import { asteroidRow } from '../../support/asteroid-row';
import { buildTestScene, rockRows } from '../../support/sceneRows';

beforeAll(() => {
  ensureTerrain();
});

afterEach(() => {
  clearAsteroidLatches();
  vi.restoreAllMocks();
});

test('a latch shakes only the drawn asteroid and settles after a quarter second', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const pilot = new Player({ id: 'latcher', name: 'Vega', type: 'local' });
  pilot.ship.position = { x: 0, y: 0 };
  const roid = new Roid(asteroidRow({ x: 100, y: 50 }, 20, 'cargo'));
  const pose = { ...roid.position };
  const velocity = { ...roid.velocity };
  const drawn = () => {
    const [row] = rockRows(buildTestScene(pilot, { roids: [roid] }).frame);
    return { x: row?.x, y: row?.y };
  };
  const resting = drawn();
  expect(resting).toEqual({ x: 100, y: 50 });
  recordAsteroidLatch('cargo');
  clock.mockReturnValue(1015);
  expect(drawn()).not.toEqual(resting);
  expect(roid.position).toEqual(pose);
  expect(roid.velocity).toEqual(velocity);
  clock.mockReturnValue(1240);
  expect(drawn()).toEqual(resting);
});
