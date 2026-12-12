import { afterEach, expect, test, vi } from 'vitest';
import { clientPerformance } from '../../../src/diagnostics/performanceMetrics';
import { Laser } from '../../../src/entities/laser/Laser';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import {
  BITMAP_BUDGET_BYTES,
  readBitmapBudget,
  releaseBitmap,
  resizeBitmap,
} from '../../../src/rendering/bitmapBudget';
import { configureRenderQuality } from '../../../src/rendering/renderQuality';
import { paintMapLegend } from '../../../src/ui/universeMap';
import { buildTestScene, lineRows, meshRows } from '../../support/sceneRows';

const canvases: HTMLCanvasElement[] = [];
const canvas = () => {
  const result = document.createElement('canvas');
  canvases.push(result);
  return result;
};
afterEach(() => {
  for (const item of canvases.splice(0)) {
    releaseBitmap(item);
  }
  vi.restoreAllMocks();
  configureRenderQuality('', 'desktop');
});

test('resizing credits the old bitmap and diagnostics report actual live, peak and mandatory excess', () => {
  const before = readBitmapBudget();
  const target = canvas();
  resizeBitmap(target, 100, 200, 'budget-test');
  expect(readBitmapBudget().liveBytes).toBe(before.liveBytes + 80_000);
  resizeBitmap(target, 50, 20, 'budget-test');
  expect(readBitmapBudget().liveBytes).toBe(before.liveBytes + 4000);
  expect(clientPerformance.read().bitmapBudget.owners['budget-test']).toBe(4000);
  resizeBitmap(target, 4097, 4096, 'budget-test');
  const live = readBitmapBudget();
  expect(live.liveBytes).toBe(before.liveBytes + 4097 * 4096 * 4);
  expect(live.overBudgetBytes).toBe(live.liveBytes - BITMAP_BUDGET_BYTES);
  expect(live.highWaterBytes).toBeGreaterThanOrEqual(live.liveBytes);
  releaseBitmap(target);
  releaseBitmap(target);
  expect(readBitmapBudget().liveBytes).toBe(before.liveBytes);
});

test('a recycled cache canvas earns resize credit, and a reset at equal size keeps one charge', () => {
  const before = readBitmapBudget().liveBytes;
  const target = canvas();
  expect(resizeBitmap(target, 30, 20, 'recycled-test', 'cache')).toBe(true);
  expect(resizeBitmap(target, 10, 10, 'recycled-test', 'cache')).toBe(true);
  expect(readBitmapBudget().liveBytes).toBe(before + 400);
  const context = target.getContext('2d');
  if (!context) {
    throw new Error('Expected painter');
  }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, 10, 10);
  expect(resizeBitmap(target, 10, 10, 'recycled-test', 'cache', true)).toBe(true);
  expect(context.getImageData(5, 5, 1, 1).data[3]).toBe(0);
  expect(readBitmapBudget().liveBytes).toBe(before + 400);
  releaseBitmap(target);
  expect(readBitmapBudget().liveBytes).toBe(before);
});

test('an exhausted shared budget denies optional caches while the world still paints from scene rows', () => {
  const reserve = canvas();
  resizeBitmap(reserve, 4096, 4096, 'presentation-test');
  const denied = readBitmapBudget().deniedAllocations;
  const cache = canvas();
  expect(resizeBitmap(cache, 100, 100, 'denied-test', 'cache')).toBe(false);
  expect(cache.width).toBe(0);
  expect(readBitmapBudget().deniedAllocations).toBe(denied + 1);
  const live = readBitmapBudget().liveBytes;

  // A pilot firing past a pickup: the shot and the drop are rows, so nothing asks the budget.
  const pilot = createPlayer({
    id: 'budget-pilot',
    name: 'Budget',
    type: 'local',
    position: { x: 0, y: 0 },
  });
  pilot.ship.lasers.push(new Laser({ x: 40, y: 0 }, { x: 9, y: 0 }, 0, 0));
  const { frame } = buildTestScene(pilot, {
    loot: [{ id: 'chip', position: { x: 80, y: 0 }, kind: 'points', radius: 14, mass: 0 }],
  });
  expect(lineRows(frame, 'air').length).toBeGreaterThan(0);
  expect(meshRows(frame).some((row) => row.id === 'loot-crate')).toBe(true);
  expect(readBitmapBudget().liveBytes).toBe(live);
  expect(readBitmapBudget().deniedAllocations).toBe(denied + 1);
});

test('a failed resize releases the old charge instead of keeping a phantom bitmap', () => {
  const before = readBitmapBudget().liveBytes;
  const target = canvas();
  resizeBitmap(target, 20, 30, 'context-loss-test', 'cache');
  expect(readBitmapBudget().liveBytes).toBe(before + 2400);
  vi.spyOn(target, 'width', 'set').mockImplementationOnce(() => {
    throw new Error('Resize refused');
  });
  expect(() => resizeBitmap(target, 30, 10, 'context-loss-test', 'cache')).toThrow(
    'Resize refused'
  );
  expect(readBitmapBudget().liveBytes).toBe(before);
});

test('map legends release their owned bitmap when initial painting fails', () => {
  const target = canvas();
  const before = readBitmapBudget().liveBytes;
  vi.spyOn(target, 'getContext').mockImplementationOnce(() => {
    throw new Error('Legend paint failed');
  });
  expect(() => paintMapLegend(target, 'Uncharted')).toThrow('Legend paint failed');
  expect(target.width).toBe(0);
  expect(readBitmapBudget().liveBytes).toBe(before);
});
