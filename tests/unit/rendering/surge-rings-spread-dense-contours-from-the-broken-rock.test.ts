import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { drawRoidInteractionCues } from '../../../src/entities/roid/roidRenderer';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import {
  clearSurgeRings,
  drawSurgeRings,
  noteSurgeRing,
} from '../../../src/rendering/surgeRingRenderer';
import { setWindowViewport } from '../../support/viewport';

let restoreViewport: () => void;
beforeEach(() => {
  restoreViewport = setWindowViewport(800, 600);
  const canvas = document.createElement('canvas');
  canvas.id = 'gameCanvas';
  document.body.append(canvas);
  canvasManager.initialize(canvas);
});
afterEach(() => {
  clearSurgeRings();
  canvasManager.destroy();
  document.querySelector('#gameCanvas')?.remove();
  restoreViewport();
  vi.restoreAllMocks();
});

interface Stroke {
  points: Array<{ x: number; y: number }>;
  color: string;
  alpha: number;
}

function recordStrokes(): Stroke[] {
  const ctx = canvasManager.requireContext();
  const strokes: Stroke[] = [];
  let points: Array<{ x: number; y: number }> = [];
  vi.spyOn(ctx, 'beginPath').mockImplementation(() => {
    points = [];
  });
  vi.spyOn(ctx, 'moveTo').mockImplementation((x, y) => {
    points.push({ x, y });
  });
  vi.spyOn(ctx, 'lineTo').mockImplementation((x, y) => {
    points.push({ x, y });
  });
  vi.spyOn(ctx, 'arc').mockImplementation((x, y, radius) => {
    points.push({ x: x + radius, y });
  });
  vi.spyOn(ctx, 'stroke').mockImplementation(() => {
    strokes.push({ points, color: String(ctx.strokeStyle), alpha: ctx.globalAlpha });
  });
  return strokes;
}

test('a ring half a second old is a dense band of fading contours 210 units out', () => {
  const strokes = recordStrokes();
  // World (100, 50) from a viewer at the origin is screen (500, 350) at 800×600.
  noteSurgeRing({ x: 100, y: 50 }, 1_000);
  drawSurgeRings({ x: 0, y: 0 }, 1_500);

  // 30 frames at 7 units per frame; five lines nine units apart, ±2.5 wobble.
  expect(strokes).toHaveLength(5);
  for (const [line, stroke] of strokes.entries()) {
    expect(stroke.color).toBe('#7dd3fc');
    expect(stroke.points).toHaveLength(73);
    const expected = 210 - line * 9;
    for (const point of stroke.points) {
      const distance = Math.hypot(point.x - 500, point.y - 350);
      expect(distance).toBeGreaterThanOrEqual(expected - 2.5 - 1e-9);
      expect(distance).toBeLessThanOrEqual(expected + 2.5 + 1e-9);
    }
  }
  // Inner lines are fainter, and the whole band has faded by half its life.
  const alphas = strokes.map((stroke) => stroke.alpha);
  expect(alphas[0]).toBeCloseTo(0.425, 6);
  expect([...alphas].sort((a, b) => b - a)).toEqual(alphas);
});

test('a ring is gone once its front reaches full size, and a new session drops it early', () => {
  const strokes = recordStrokes();
  noteSurgeRing({ x: 0, y: 0 }, 0);
  drawSurgeRings({ x: 0, y: 0 }, 999);
  expect(strokes.length).toBeGreaterThan(0);
  strokes.length = 0;
  drawSurgeRings({ x: 0, y: 0 }, 1_000);
  expect(strokes).toEqual([]);

  noteSurgeRing({ x: 0, y: 0 }, 2_000);
  clearSurgeRings();
  drawSurgeRings({ x: 0, y: 0 }, 2_300);
  expect(strokes).toEqual([]);
});

test('a ring entirely off screen is not painted', () => {
  const strokes = recordStrokes();
  noteSurgeRing({ x: 2_000, y: 0 }, 0);
  drawSurgeRings({ x: 0, y: 0 }, 500);
  expect(strokes).toEqual([]);
  // The same ring is drawn for a viewer it can reach.
  drawSurgeRings({ x: 1_700, y: 0 }, 500);
  expect(strokes).toHaveLength(5);
});

test('a surge rock wears three tight contour rings around its outline', () => {
  const strokes = recordStrokes();
  const ctx = canvasManager.requireContext();
  drawRoidInteractionCues(ctx, { phenomenon: { kind: 'surge' } }, 20, 125, 240);
  expect(strokes.map((stroke) => stroke.color)).toEqual(['#7dd3fc', '#7dd3fc', '#7dd3fc']);
  // Arc centres are local to the translated rock; record their radii.
  expect(strokes.map((stroke) => stroke.points[0]?.x)).toEqual([
    expect.closeTo(23.6, 6),
    expect.closeTo(26.4, 6),
    expect.closeTo(29.2, 6),
  ]);
});
