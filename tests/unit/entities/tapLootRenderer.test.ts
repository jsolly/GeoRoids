import { expect, test } from 'vitest';
import { GROWTH } from '../../../shared/shipGrowth';
import { PALETTE, VISUAL } from '../../../src/constants';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { meshAtlas } from '../../../src/rendering/scene/meshes';
import { buildTestScene, meshRows } from '../../support/sceneRows';

test('Tap loot is a lit canister model, not a gem, and is larger than ordinary chips', () => {
  expect(GROWTH.TAP_LOOT_RADIUS / GROWTH.LOOT_RADIUS).toBeGreaterThanOrEqual(2);
  expect(GROWTH.TAP_LOOT_RADIUS / GROWTH.LOOT_RADIUS).toBeLessThanOrEqual(2.5);
  expect(PALETTE.LASER_LOCAL).toBe('#FDE68A');
  expect(VISUAL.TAP_LOOT_PULSE_MS).toBe(1200);

  const pilot = createPlayer({
    id: 'tap-viewer',
    name: 'Viewer',
    type: 'local',
    position: { x: 0, y: 0 },
  });
  const rows = meshRows(
    buildTestScene(pilot, {
      players: [],
      loot: [
        {
          id: 'tap',
          position: { x: 60, y: 0 },
          kind: 'tap',
          radius: GROWTH.TAP_LOOT_RADIUS,
          mass: 0,
        },
        {
          id: 'chip',
          position: { x: -60, y: 0 },
          kind: 'shard',
          radius: GROWTH.LOOT_RADIUS,
          mass: 0,
        },
      ],
    }).frame
  );
  const tap = rows.find((row) => row.x === 60);
  const chip = rows.find((row) => row.x === -60);
  expect(tap?.id).toBe('loot-canister');
  expect(chip?.id).toBe('loot-gem');
  expect((tap?.radius ?? 0) / (chip?.radius ?? 1)).toBeGreaterThanOrEqual(2);

  // A canister: a narrow nose at one end and a broad body behind it.
  const silhouette = meshAtlas().entries['loot-canister'].silhouette;
  const points = Array.from({ length: silhouette.length / 2 }, (_, i) => [
    silhouette[i * 2] ?? 0,
    silhouette[i * 2 + 1] ?? 0,
  ]);
  const nose = Math.max(...points.map(([x]) => x ?? 0));
  const noseWidth = Math.max(
    ...points.filter(([x]) => (x ?? 0) > nose - 0.05).map(([, y]) => Math.abs(y ?? 0))
  );
  const bodyWidth = Math.max(...points.map(([, y]) => Math.abs(y ?? 0)));
  expect(noseWidth).toBeLessThan(bodyWidth / 2);
});
