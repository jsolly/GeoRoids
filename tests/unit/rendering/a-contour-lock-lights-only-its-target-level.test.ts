import { afterEach, expect, test, vi } from 'vitest';
import { TERRAIN } from '../../../shared/terrainConfig';
import { ensureTerrain } from '../../../shared/terrainField';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { LINE_FRAGMENT } from '../../../src/rendering/gl/glShaders';
import { CanvasSceneRenderer } from '../../../src/rendering/scene/canvasSceneRenderer';
import { buildTestScene } from '../../support/sceneRows';

const BOUNDS = { cx: 0, cy: 0, radius: 3100 };

afterEach(() => {
  vi.restoreAllMocks();
  ensureTerrain(TERRAIN.DEFAULT_SEED, BOUNDS);
});

test('a contour lock brightens the level the ship rides and leaves its neighbours plain', () => {
  ensureTerrain(TERRAIN.DEFAULT_SEED, BOUNDS);
  const pilot = createPlayer({
    id: 'contour-rider',
    name: 'Rider',
    type: 'local',
    position: { x: 0, y: 0 },
  });
  const probe = buildTestScene(pilot, { width: 800, height: 600 }).frame;
  const levels = probe.contours.filter((layer) => layer.segments.length > 0);
  expect(levels.length).toBeGreaterThan(2);
  // Lock the level that passes nearest the ship, as a capture would.
  const reach = (layer: (typeof levels)[number]) =>
    Math.min(...layer.segments.map((segment) => Math.hypot(segment.ax, segment.ay)));
  const target = [...levels].sort((a, b) => reach(a) - reach(b))[0];
  if (!target) {
    throw new Error('Expected a visible contour level to lock');
  }

  const { frame } = buildTestScene(pilot, {
    width: 800,
    height: 600,
    contourFocus: { height: target.index * TERRAIN.CONTOUR_INTERVAL, locked: true },
  });
  expect(frame.contourFocus).toMatchObject({ x: 0, y: 0, level: target.index, strength: 1 });
  const candidate = buildTestScene(pilot, {
    width: 800,
    height: 600,
    contourFocus: { height: target.index * TERRAIN.CONTOUR_INTERVAL, locked: false },
  }).frame;
  expect(candidate.contourFocus.strength).toBeGreaterThan(0);
  expect(candidate.contourFocus.strength).toBeLessThan(1);

  // The 2D twin: every brightened stroke starts on a segment of the locked level.
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Missing twin canvas');
  }
  const contourLit: Array<{ x: number; y: number }> = [];
  let inContours = false;
  const twin = new CanvasSceneRenderer();
  const painter = twin as unknown as { paintContours: (...args: unknown[]) => void };
  const paintContours = painter.paintContours.bind(twin);
  vi.spyOn(painter, 'paintContours').mockImplementation((...args) => {
    inContours = true;
    try {
      paintContours(...args);
    } finally {
      inContours = false;
    }
  });
  const moveTo = ctx.moveTo.bind(ctx);
  vi.spyOn(ctx, 'moveTo').mockImplementation((x, y) => {
    if (inContours && ctx.globalCompositeOperation === 'lighter') {
      contourLit.push({ x, y });
    }
    moveTo(x, y);
  });
  twin.render(ctx, frame, 1);
  const targetStarts = new Set(target.segments.map((segment) => `${segment.ax},${segment.ay}`));
  expect(contourLit.length).toBeGreaterThan(0);
  for (const point of contourLit) {
    expect(targetStarts.has(`${point.x},${point.y}`)).toBe(true);
  }

  // The GL line shader applies the same level test to the level each contour row carries.
  expect(LINE_FRAGMENT).toContain('abs(v_tail.w - u_focus.w) < 0.5');
});
