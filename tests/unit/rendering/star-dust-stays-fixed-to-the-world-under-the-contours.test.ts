import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { ensureTerrain } from '../../../shared/terrainField';
import { Player } from '../../../src/entities/player/Player';
import { COMPOSITE_FRAGMENT } from '../../../src/rendering/gl/glShaders';
import { CanvasSceneRenderer } from '../../../src/rendering/scene/canvasSceneRenderer';
import { STAR_DUST } from '../../../src/rendering/scene/floorLook';
import { buildTestScene } from '../../support/sceneRows';

beforeAll(() => {
  ensureTerrain();
});

afterEach(() => {
  vi.restoreAllMocks();
});

interface SkyStar {
  /** World position of the star's centre. */
  x: number;
  y: number;
  /** Screen position (CSS px). */
  sx: number;
  sy: number;
  alpha: number;
}

/** The stars the 2D twin paints for a pilot at (`x`, `y`) on a 1080p screen. */
function sky(x: number, y: number, zoom = 1): SkyStar[] {
  const pilot = new Player({ id: 'sky', name: 'Vega', type: 'local' });
  pilot.ship.position = { x, y };
  pilot.ship.health = 0;
  const { frame } = buildTestScene(pilot, { width: 1920, height: 1080, zoom });
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Missing twin canvas');
  }
  const twin = new CanvasSceneRenderer();
  const painter = twin as unknown as { paintStarDust: (...args: unknown[]) => void };
  const paint = painter.paintStarDust.bind(twin);
  let inDust = false;
  vi.spyOn(painter, 'paintStarDust').mockImplementation((...args) => {
    inDust = true;
    try {
      paint(...args);
    } finally {
      inDust = false;
    }
  });
  const stars: SkyStar[] = [];
  const fillRect = ctx.fillRect.bind(ctx);
  vi.spyOn(ctx, 'fillRect').mockImplementation((left, top, width, height) => {
    if (inDust) {
      const cx = left + width / 2;
      const cy = top + height / 2;
      const alpha = Number(/(?<alpha>[\d.]+)\)$/u.exec(String(ctx.fillStyle))?.groups?.alpha ?? 1);
      stars.push({
        x: cx,
        y: cy,
        sx: (cx - x) * zoom + 960,
        sy: (cy - y) * zoom + 540,
        alpha,
      });
    }
    fillRect(left, top, width, height);
  });
  twin.render(ctx, frame, 1);
  return stars;
}

test('a pilot at launch or far out sees a faint, mostly dim sprinkle of stars across the whole screen', () => {
  for (const [x, y] of [
    [0, 0],
    [40_000, 24_000],
  ] as const) {
    const stars = sky(x, y);
    // Hundreds of points, like the flight backdrops, rather than a sparse handful.
    expect(stars.length).toBeGreaterThan(200);
    expect(stars.length).toBeLessThan(500);
    expect(stars.some((star) => star.sx < 200)).toBe(true);
    expect(stars.some((star) => star.sx > 1720)).toBe(true);
    expect(stars.some((star) => star.sy < 150)).toBe(true);
    expect(stars.some((star) => star.sy > 930)).toBe(true);
    // Never competing with the contour ink: most are dim, none is solid white.
    const dim = stars.filter((star) => star.alpha < 0.3).length;
    expect(dim / stars.length).toBeGreaterThan(0.6);
    expect(Math.max(...stars.map((star) => star.alpha))).toBeLessThanOrEqual(
      STAR_DUST.maxBrightness
    );
  }
});

test('flying across the sky leaves every star where it was in the world, with no parallax', () => {
  const before = sky(0, 0);
  const after = sky(700, -300);
  const key = (star: SkyStar) => `${star.x.toFixed(3)},${star.y.toFixed(3)}`;
  const seen = new Map(after.map((star) => [key(star), star]));
  // Stars in the overlap of both views are the same world points at the same brightness.
  const shared = before.filter((star) => star.x >= 700 - 960 + 60 && star.y <= -300 + 540 - 60);
  expect(shared.length).toBeGreaterThan(50);
  for (const star of shared) {
    expect(seen.get(key(star))?.alpha).toBe(star.alpha);
  }
  // Returning after a long trip rebuilds the same sky.
  for (let x = 4000; x < 50_000; x += 9000) {
    sky(x, 0);
  }
  expect(sky(0, 0)).toEqual(before);
});

test('the GL composite lights the same dust from the same lattice hash, under the scene only', () => {
  expect(COMPOSITE_FRAGMENT).toContain(
    'floorColor += starDust(world, u_dustScale.x, u_dustScale.y)'
  );
  expect(COMPOSITE_FRAGMENT).toContain('floorColor * (1.0 - scene.a)');
  for (const seed of STAR_DUST.seeds) {
    expect(COMPOSITE_FRAGMENT).toContain(`${seed}u`);
  }
  expect(COMPOSITE_FRAGMENT).toContain('374761393u');
});
