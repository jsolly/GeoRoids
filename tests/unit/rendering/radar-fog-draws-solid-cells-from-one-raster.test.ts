import { expect, test, vi } from 'vitest';
import {
  cellWorldBounds,
  ExplorationMap,
  explorationCellAt,
  isCellExplored,
} from '../../../shared/exploration';
import { WORLD } from '../../../shared/world';
import { drawExplorationFog } from '../../../src/rendering/hud/minimap';

type Geometry = Parameters<typeof drawExplorationFog>[1];

const EXPLORED_INK = [23, 38, 59];
const FOG_INK = [0, 0, 17];
const WHITE = [255, 255, 255];
const SIZE = 120;
const CENTER = 60;
const CLIP_RADIUS = 40;

function raster(geometry: Geometry, angle: number, dpr: number) {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE * dpr;
  canvas.height = SIZE * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Expected native radar canvas');
  }
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.beginPath();
  ctx.arc(CENTER, CENTER, CLIP_RADIUS, 0, 2 * Math.PI);
  ctx.clip();
  ctx.translate(CENTER, CENTER);
  ctx.rotate(angle);
  ctx.translate(-CENTER, -CENTER);
  const fills = vi.spyOn(ctx, 'fillRect');
  const images = vi.spyOn(ctx, 'drawImage');
  drawExplorationFog(ctx, geometry);
  return {
    fills: fills.mock.calls.length,
    images: images.mock.calls.length,
    pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
  };
}

/** The device pixel under a world point, through the radar projection and the rotation. */
function pixelAt(
  geometry: Geometry,
  world: { x: number; y: number },
  angle: number,
  dpr: number
): { x: number; y: number; inside: boolean } {
  const scale = geometry.size / (geometry.radius * 2);
  const localX = geometry.x + geometry.size / 2 + (world.x - geometry.center.x) * scale - CENTER;
  const localY = geometry.y + geometry.size / 2 + (world.y - geometry.center.y) * scale - CENTER;
  const x = CENTER + localX * Math.cos(angle) - localY * Math.sin(angle);
  const y = CENTER + localX * Math.sin(angle) + localY * Math.cos(angle);
  return {
    x: Math.floor(x * dpr),
    y: Math.floor(y * dpr),
    // Keep clear of the clip's antialiased rim.
    inside: Math.hypot(x - CENTER, y - CENTER) < CLIP_RADIUS - 2,
  };
}

test.each([1, 2, 3])(
  'radar fog paints every cell its own solid ink in one image draw at DPR %i, rotated, up to the world edge',
  (dpr) => {
    for (const center of [
      { x: 10_000.35, y: 10_000.65 },
      { x: WORLD.radius - 81.35, y: WORLD.radius - 90.65 },
    ]) {
      const explored = new ExplorationMap();
      explored.reveal(center, 750);
      explored.reveal({ x: center.x + 900, y: center.y - 450 }, 400);
      const geometry = {
        center,
        radius: WORLD.minimapRadius,
        x: 20,
        y: 20,
        size: 80,
        exploration: explored.snapshot(),
        projection: { x: 0, y: 0 },
      };
      for (const angle of [0, Math.PI / 4, Math.PI / 2]) {
        const { fills, images, pixels } = raster(geometry, angle, dpr);
        expect(fills).toBe(0);
        expect(images).toBe(1);
        const width = SIZE * dpr;
        let checked = 0;
        let sawExplored = false;
        let sawFog = false;
        let sawBeyondWorld = false;
        for (let dy = -WORLD.minimapRadius; dy <= WORLD.minimapRadius; dy += 125) {
          for (let dx = -WORLD.minimapRadius; dx <= WORLD.minimapRadius; dx += 125) {
            const world = { x: center.x + dx, y: center.y + dy };
            const cell = explorationCellAt(world);
            let expected: number[];
            let probe = world;
            if (cell === null) {
              expected = WHITE;
            } else {
              const bounds = cellWorldBounds(cell);
              probe = { x: bounds.x + bounds.size / 2, y: bounds.y + bounds.size / 2 };
              expected = isCellExplored(geometry.exploration, cell) ? EXPLORED_INK : FOG_INK;
            }
            const pixel = pixelAt(geometry, probe, angle, dpr);
            if (!pixel.inside) {
              continue;
            }
            const o = (pixel.y * width + pixel.x) * 4;
            expect(
              Array.from(pixels.slice(o, o + 3)),
              JSON.stringify({ center, angle, world })
            ).toEqual(expected);
            checked += 1;
            sawExplored ||= expected === EXPLORED_INK;
            sawFog ||= expected === FOG_INK;
            sawBeyondWorld ||= expected === WHITE;
          }
        }
        expect(checked).toBeGreaterThan(100);
        expect(sawExplored && sawFog).toBe(true);
        if (center.x > WORLD.radius - 1000) {
          expect(sawBeyondWorld).toBe(true);
        }
      }
    }
  }
);

test('radar fog reuses its cell raster while the ship cruises and redraws when exploration arrives', () => {
  const explored = new ExplorationMap();
  const center = { x: 10_000, y: 10_000 };
  explored.reveal(center, 750);
  const geometry = {
    center,
    radius: WORLD.minimapRadius,
    x: 20,
    y: 20,
    size: 80,
    exploration: explored.snapshot(),
    projection: { x: 0, y: 0 },
  };
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) {
    throw new Error('Expected native radar canvas');
  }
  const rebuilds = vi.spyOn(Object.getPrototypeOf(ctx), 'putImageData');
  drawExplorationFog(ctx, geometry);
  const first = rebuilds.mock.calls.length;
  for (let step = 1; step <= 5; step++) {
    drawExplorationFog(ctx, { ...geometry, center: { x: center.x + step * 60, y: center.y } });
  }
  expect(rebuilds.mock.calls.length).toBe(first);
  explored.reveal({ x: center.x + 300, y: center.y }, 750);
  drawExplorationFog(ctx, { ...geometry, exploration: explored.snapshot() });
  expect(rebuilds.mock.calls.length).toBe(first + 1);
  rebuilds.mockRestore();
});
