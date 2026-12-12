import { afterEach, expect, test, vi } from 'vitest';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { Roid } from '../../../src/entities/roid/Roid';
import { clearAsteroidLatches, drawRoidsRelative } from '../../../src/entities/roid/roidRenderer';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { meshAtlas } from '../../../src/rendering/scene/meshes';
import { mineralLook } from '../../../src/rendering/scene/rockMinerals';
import { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { asteroidRow } from '../../support/asteroid-row';
import { buildTestScene, rockRows } from '../../support/sceneRows';

// Ported from the retired silhouette sprite cache. Rocks are numeric rows in a
// preallocated frame, so motion, spin, damage, reshaping and zoom rewrite a row
// instead of repainting or allocating artwork, and a crowd is bounded by capacity.

afterEach(() => {
  clearAsteroidLatches();
  vi.restoreAllMocks();
});

const pilot = () =>
  createPlayer({ id: 'observer', name: 'Observer', type: 'remote', position: { x: 0, y: 0 } });
const f32 = (rgb: readonly number[]) => rgb.map((channel) => Math.fround(channel));

function asteroid(id: string, radius = 30): Roid {
  const roid = new Roid(asteroidRow({ x: 0, y: 0 }, radius, id));
  roid.angle = 0;
  roid.vertices = 4;
  roid.offsets = [1, 0.8, 1.1, 0.9];
  return roid;
}

test('moving, spinning, damaged and reshaped rocks rewrite one numeric row and surveyed rocks stay unlabeled', () => {
  const local = pilot();
  const frame = new SceneFrame({
    meshes: 64,
    rocks: 64,
    floorLines: 4096,
    lines: 64,
    particles: 64,
  });
  const buffer = frame.rocks;
  const atlas = meshAtlas();
  const roid = asteroid('surveyed-metal');
  roid.material = 'metal';
  roid.ore = 'metal';
  roid.surveyedBy = ['pilot'];
  roid.maxHealth = 100;
  roid.health = 100;
  buildTestScene(local, { roids: [roid], frame });
  const healthy = rockRows(frame)[0];

  roid.position = { x: 12, y: -8 };
  roid.angle = 0.7;
  roid.health = 40;
  buildTestScene(local, { roids: [roid], frame });
  const moved = rockRows(frame)[0];
  expect(moved).toMatchObject({ x: 12, y: -8, angle: Math.fround(0.7) });
  // Damage rides in the row's damage field, which dims the lit surface and
  // opens glowing seams in the shader; it never repaints a sprite.
  expect(healthy?.damage).toBe(0);
  expect(moved?.damage).toBeCloseTo(0.6, 5);
  expect(moved?.albedo).toBe(healthy?.albedo);

  roid.offsets[1] = 0.6;
  roid.r = 50;
  delete roid.material;
  buildTestScene(local, { roids: [roid], frame });
  const reshaped = rockRows(frame)[0];
  expect(reshaped?.size).toBe(50);
  expect(reshaped?.offsets).not.toEqual(moved?.offsets);
  expect(reshaped?.identity).toEqual(f32(mineralLook(undefined).identity));
  // Same buffers and the same mesh atlas: nothing was rebuilt.
  expect(frame.rocks).toBe(buffer);
  expect(meshAtlas()).toBe(atlas);

  // The overlay pass paints cues only; a surveyed rock carries no caption.
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas unavailable');
  }
  vi.spyOn(canvasManager, 'getContext').mockReturnValue(ctx);
  vi.spyOn(canvasManager, 'getViewportSize').mockReturnValue({ width: 500, height: 500 });
  vi.spyOn(canvasManager, 'getPlayfieldScale').mockReturnValue(1);
  vi.spyOn(canvasManager, 'worldToScreenInto').mockImplementation((out, world) =>
    Object.assign(out, { x: 250 + world.x, y: 250 + world.y })
  );
  const captions = vi.spyOn(ctx, 'fillText');
  const barren = asteroid('surveyed-barren', 40);
  barren.ore = null;
  barren.surveyedBy = ['pilot'];
  drawRoidsRelative(local.ship, [roid, barren]);
  expect(captions).not.toHaveBeenCalled();
});

test('zoom and viewport changes move only the view: rock rows stay in world units', () => {
  const local = pilot();
  const rock = asteroid('scan-rock');
  rock.position = { x: -100, y: 0 };
  const flight = rockRows(
    buildTestScene(local, { roids: [rock], zoom: 1, width: 800, height: 600 }).frame
  );
  for (const zoom of [0.73, 0.3, 0.5000001]) {
    const scanned = buildTestScene(local, { roids: [rock], zoom, width: 1200, height: 900 }).frame;
    expect(rockRows(scanned)).toEqual(flight);
    expect(scanned.view.zoom).toBe(zoom);
  }
});

test.each([
  { name: 'a crowd of ordinary rocks', count: 300, radius: 30 },
  { name: 'colossal rocks', count: 40, radius: 120 },
])('$name stays inside the fixed rock capacity and counts what it drops', ({ count, radius }) => {
  const local = pilot();
  const frame = new SceneFrame({
    meshes: 16,
    rocks: 32,
    floorLines: 4096,
    lines: 16,
    particles: 16,
  });
  const buffer = frame.rocks;
  const rocks = Array.from({ length: count }, (_, index) => asteroid(`visible-${index}`, radius));
  for (let tick = 0; tick < 3; tick++) {
    for (const rock of rocks) {
      rock.angle += 0.1;
    }
    buildTestScene(local, { roids: rocks, frame });
    expect(frame.rockCount).toBe(Math.min(count, 32));
    expect(frame.droppedRocks).toBe(Math.max(0, count - 32));
    expect(frame.rocks).toBe(buffer);
  }
});

test('travel through many asteroid IDs keeps no per-rock artwork, and an oversized rock stays full size', () => {
  const local = pilot();
  const frame = new SceneFrame({
    meshes: 16,
    rocks: 32,
    floorLines: 4096,
    lines: 16,
    particles: 16,
  });
  for (let index = 0; index < 200; index++) {
    buildTestScene(local, { roids: [asteroid(`passing-${index}`)], frame });
    expect(frame.rockCount).toBe(1);
  }
  const oversized = asteroid('oversized', 1000);
  oversized.position = { x: 1000, y: 0 };
  buildTestScene(local, { roids: [oversized], frame, width: 500, height: 500 });
  expect(rockRows(frame).map((row) => [row.x, row.size])).toEqual([[1000, 1000]]);
});
