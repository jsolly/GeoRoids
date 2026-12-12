import { beforeAll, expect, test } from 'vitest';
import { ensureTerrain } from '../../../shared/terrainField';
import { PALETTE, VISUAL } from '../../../src/constants';
import { Player } from '../../../src/entities/player/Player';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { buildTestScene, lineRows } from '../../support/sceneRows';

// Stars are glowing points on the scene floor: zero-length floor lines in the star colour.
const STAR = hexToRgb(PALETTE.STARS);

beforeAll(() => {
  ensureTerrain();
});

function sky(x: number, y: number, zoom = 1) {
  const pilot = new Player({ id: 'sky', name: 'Vega', type: 'local' });
  pilot.ship.position = { x, y };
  pilot.ship.health = 0;
  const { frame } = buildTestScene(pilot, { width: 1920, height: 1080, zoom });
  return lineRows(frame, 'floor')
    .filter(
      (row) =>
        row.ax === row.bx &&
        row.ay === row.by &&
        row.color.every((channel, index) => Math.abs(channel - (STAR[index] as number)) < 1e-6)
    )
    .map((row) => ({
      x: (row.ax - x) * zoom + 960,
      y: (row.ay - y) * zoom + 540,
      size: row.halfWidth * 2,
      alpha: row.alpha,
    }));
}

test('launch and distant sectors retain a sparse visible sky on a 1080p viewport', () => {
  for (const [x, y] of [
    [0, 0],
    [40_000, 24_000],
  ] as const) {
    const stars = sky(x, y);
    expect(stars.length).toBeGreaterThanOrEqual(15);
    expect(stars.length).toBeLessThanOrEqual(80);
    for (const star of stars) {
      expect(star.x).toBeGreaterThanOrEqual(-2);
      expect(star.x).toBeLessThanOrEqual(1922);
      expect(star.y).toBeGreaterThanOrEqual(-2);
      expect(star.y).toBeLessThanOrEqual(1082);
      expect(star.size).toBeCloseTo(VISUAL.STAR_SIZE, 6);
      expect(star.alpha).toBeGreaterThanOrEqual(VISUAL.STAR_ALPHA_MIN - 1e-6);
      expect(star.alpha).toBeLessThanOrEqual(VISUAL.STAR_ALPHA_MAX + 1e-6);
    }
  }
});

test('returning after distant travel reconstructs the same stars without drift', () => {
  const original = sky(0, 0);
  for (let x = 4000; x < 50_000; x += 4000) {
    sky(x, 0);
  }
  expect(sky(0, 0)).toEqual(original);
});

test('zooming out fills all visible world tiles, including the viewport edges', () => {
  const stars = sky(0, 0, 0.5);
  expect(stars.length).toBeGreaterThan(70);
  expect(stars.some((star) => star.x < 150)).toBe(true);
  expect(stars.some((star) => star.x > 1770)).toBe(true);
});
