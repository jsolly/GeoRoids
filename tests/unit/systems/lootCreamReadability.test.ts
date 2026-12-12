import { afterEach, expect, test, vi } from 'vitest';
import { GROWTH } from '../../../shared/shipGrowth';
import type { LootData } from '../../../shared-types';
import { PALETTE, VISUAL } from '../../../src/constants';
import { LootField } from '../../../src/entities/loot/LootField';
import { drawLootLabels, lootScreenRadius } from '../../../src/entities/loot/lootRenderer';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { meshAtlas } from '../../../src/rendering/scene/meshes';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { buildTestScene, meshRows, sameColor } from '../../support/sceneRows';

afterEach(() => {
  LootField.getInstance().clear();
  vi.restoreAllMocks();
});

/** A pilot parked so world and screen coordinates coincide on an 800x600 view. */
function viewer() {
  return createPlayer({
    id: 'reader',
    name: 'Reader',
    type: 'local',
    position: { x: 400, y: 300 },
  });
}

function lootRows(loot: readonly LootData[], nowMs = 0) {
  return meshRows(buildTestScene(viewer(), { loot, nowMs, width: 800, height: 600 }).frame).filter(
    (row) => row.id.startsWith('loot-')
  );
}

function labelContext() {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas context unavailable');
  }
  vi.spyOn(canvasManager, 'getContext').mockReturnValue(ctx);
  vi.spyOn(canvasManager, 'worldToScreenInto').mockImplementation((out, position) =>
    Object.assign(out, position)
  );
  return ctx;
}

test('loot geometry rejects invalid radii and keeps tiny valid drops visible', () => {
  expect(lootScreenRadius(Number.NaN, 1)).toBeNull();
  expect(lootScreenRadius(0, 1)).toBeNull();
  expect(lootScreenRadius(-1, 1)).toBeNull();
  expect(lootScreenRadius(GROWTH.LOOT_RADIUS, 0)).toBeNull();
  expect(lootScreenRadius(GROWTH.LOOT_RADIUS, 0.1)).toBe(VISUAL.LOOT_MIN_SCREEN_PX);
  expect(lootScreenRadius(80, 0.1)).toBe(8);
});

test('ordinary loot is lit in cream while rare salvage is lit in laser gold', () => {
  const rows = lootRows([
    {
      id: 'chip',
      position: { x: 300, y: 300 },
      mass: 0,
      radius: GROWTH.LOOT_RADIUS,
      kind: 'points',
    },
    { id: 'coupling', position: { x: 500, y: 300 }, mass: 0, radius: 22, kind: 'boost_coupling' },
  ]);
  expect(rows.map((row) => row.id)).toEqual(['loot-crate', 'loot-crate']);
  expect(sameColor(rows[0]?.identity ?? [], hexToRgb(PALETTE.LOOT))).toBe(true);
  expect(sameColor(rows[1]?.identity ?? [], hexToRgb(PALETTE.LASER_LOCAL))).toBe(true);
});

test('dense metal shards carry a second readable core diamond', () => {
  const rows = lootRows([
    {
      id: 'normal-shard',
      position: { x: 380, y: 300 },
      mass: 0.25,
      radius: GROWTH.LOOT_RADIUS,
      kind: 'shard',
    },
    {
      id: 'dense-shard',
      position: { x: 420, y: 300 },
      mass: 0.75,
      radius: GROWTH.LOOT_RADIUS,
      kind: 'shard',
    },
  ]);
  expect(rows.map((row) => row.id)).toEqual(['loot-gem', 'loot-gem-dense']);
  const atlas = meshAtlas().entries;
  // The same outer diamond, with the core raised on top of it.
  expect(Array.from(atlas['loot-gem-dense'].silhouette)).toEqual(
    Array.from(atlas['loot-gem'].silhouette)
  );
  expect(atlas['loot-gem-dense'].count).toBeGreaterThan(atlas['loot-gem'].count);
});

test('silk snapshots draw a hexagonal cocoon instead of a mineral diamond', () => {
  const field = LootField.getInstance();
  field.applySnapshot([
    { id: 'silk-1', position: { x: 430, y: 330 }, mass: 0, radius: 20, kind: 'silk' },
  ]);
  const [row] = lootRows(field.getAll());
  expect(field.getAll()[0]?.kind).toBe('silk');
  expect(row?.id).toBe('loot-silk');
  expect(meshAtlas().entries['loot-silk'].silhouette.length / 2).toBe(6);
  expect(sameColor(row?.identity ?? [], hexToRgb(PALETTE.LOOT))).toBe(true);
});

test('ordinary loot keeps edge drops, culls far ones and allocates no artwork', () => {
  const created: HTMLCanvasElement[] = [];
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((name, options) => {
    const element = createElement(name, options);
    if (element instanceof HTMLCanvasElement) {
      created.push(element);
    }
    return element;
  });
  const drops: LootData[] = [
    { id: 'left-edge', position: { x: -15, y: 40 }, mass: 0, radius: 14, kind: 'points' },
    { id: 'center', position: { x: 40, y: 40 }, mass: 0, radius: 14, kind: 'points' },
    { id: 'offscreen', position: { x: -100, y: 40 }, mass: 0, radius: 14, kind: 'points' },
  ];
  for (let frame = 0; frame < 3; frame++) {
    expect(lootRows(drops, frame * 16).map((row) => row.x)).toEqual([-15, 40]);
  }
  expect(created).toHaveLength(0);

  const ctx = labelContext();
  const fillText = vi.spyOn(ctx, 'fillText');
  drawLootLabels({ x: 0, y: 0 }, [
    { id: 'edge-label', position: { x: -30, y: 40 }, mass: 0, radius: 22, kind: 'boost_coupling' },
  ]);
  expect(fillText).toHaveBeenCalledWith('BOOST COUPLING', -30, expect.any(Number));
});

test('rare equipment retains its identity and floats with a large labeled model', () => {
  const ctx = labelContext();
  const fillText = vi.spyOn(ctx, 'fillText');
  const media = vi
    .spyOn(window, 'matchMedia')
    .mockReturnValue({ matches: false } as MediaQueryList);
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const field = LootField.getInstance();
  field.applySnapshot([
    {
      id: 'equipment-1',
      position: { x: 400, y: 300 },
      mass: 0,
      radius: 22,
      kind: 'boost_coupling',
    },
  ]);
  const drops = field.getAll();
  expect(drops[0]?.kind).toBe('boost_coupling');
  drawLootLabels({ x: 0, y: 0 }, drops);
  expect(fillText).toHaveBeenCalledWith('BOOST COUPLING', 400, expect.any(Number));
  const resting = lootRows(drops, 0)[0];
  expect(resting?.radius).toBeCloseTo(22, 4);
  const floated = lootRows(drops, (450 * Math.PI) / 2)[0];
  expect(floated?.y).toBeGreaterThan(resting?.y ?? 0);
  media.mockReturnValue({ matches: true } as MediaQueryList);
  expect(lootRows(drops, (450 * Math.PI) / 2)[0]?.y).toBe(300);
});
