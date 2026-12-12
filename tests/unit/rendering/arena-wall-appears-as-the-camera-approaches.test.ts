import { expect, test } from 'vitest';
import { WORLD_BOUNDARY } from '../../../shared/boundary';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { buildTestScene, lineRows, sameColor } from '../../support/sceneRows';

const WALL = hexToRgb('#FB923C');

function wallAt(x: number) {
  const pilot = createPlayer({
    id: 'wall-watcher',
    name: 'Watcher',
    type: 'local',
    position: { x, y: 0 },
  });
  return lineRows(buildTestScene(pilot, { width: 800, height: 600 }).frame, 'floor').filter(
    (line) => sameColor(line.color, WALL)
  );
}

test('the arena wall emits only its visible arc as the camera approaches it', () => {
  const { cx, cy, radius } = WORLD_BOUNDARY;
  expect(wallAt(cx)).toHaveLength(0);
  const near = wallAt(cx + radius - 100);
  expect(near.length).toBeGreaterThan(0);
  // Only the stretch of wall near the view, never the whole ring.
  expect(near.length).toBeLessThan(16);
  const viewX = cx + radius - 100;
  for (const line of near) {
    expect(Math.hypot(line.ax - cx, line.ay - cy)).toBeCloseTo(radius, 0);
    // Every emitted stretch passes through the 800x600 view (half-diagonal 500).
    const dx = line.bx - line.ax;
    const dy = line.by - line.ay;
    const t = Math.max(
      0,
      Math.min(1, ((viewX - line.ax) * dx + (cy - line.ay) * dy) / (dx * dx + dy * dy))
    );
    expect(Math.hypot(line.ax + dx * t - viewX, line.ay + dy * t - cy)).toBeLessThan(520);
  }
  expect(wallAt(cx + radius - 5000)).toHaveLength(0);
});
