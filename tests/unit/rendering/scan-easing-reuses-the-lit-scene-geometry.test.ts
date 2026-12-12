import { afterEach, expect, test, vi } from 'vitest';
import type { LootData } from '../../../shared-types';
import { Laser } from '../../../src/entities/laser/Laser';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { Roid } from '../../../src/entities/roid/Roid';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { meshAtlas } from '../../../src/rendering/scene/meshes';
import { SceneBuilder } from '../../../src/rendering/scene/sceneBuilder';
import { asteroidRow } from '../../support/asteroid-row';
import { lineRows, meshRows, rockRows } from '../../support/sceneRows';

// Ported from the retired reduced-glow raster caches (rock silhouettes, loot and
// laser sprites). Scan easing now changes only the scene view: rocks, loot and
// bolts stay numeric rows in world units, the mesh atlas is built once, and the
// frame's buffers are reused, at any DPR and with no glow tier to invalidate.

afterEach(() => {
  canvasManager.destroy();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function scene(physicalDpr = 1.5) {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800);
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600);
  const dpr = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(physicalDpr);
  const resizeFrames: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    resizeFrames.push(callback);
    return resizeFrames.length;
  });
  const canvas = document.createElement('canvas');
  canvasManager.initialize(canvas);
  const local = createPlayer({
    id: 'scanner',
    name: 'Scanner',
    type: 'local',
    position: { x: 0, y: 0 },
  });
  local.ship.lasers.push(new Laser({ x: 100, y: 0 }, { x: 8, y: 0 }, 0, 0));
  const rock = new Roid(asteroidRow({ x: -100, y: 0 }, 30, 'scan-rock'));
  const loot: LootData = {
    id: 'scan-loot',
    position: { x: 0, y: 40 },
    kind: 'points',
    radius: 14,
    mass: 0,
  };
  const builder = new SceneBuilder();
  return {
    dpr,
    resize() {
      window.dispatchEvent(new Event('resize'));
      for (const callback of resizeFrames.splice(0)) {
        callback(0);
      }
    },
    frame(now: number, target: number) {
      canvasManager.easeZoomToward(target, now);
      const frame = canvasManager.beginScene({ x: 0, y: 0, vx: 0, vy: 0, cruiseSpeed: 10 }, now);
      if (!frame) {
        throw new Error('No scene frame');
      }
      builder.build(frame, {
        localPlayer: local,
        players: [local],
        roids: [rock],
        loot: [loot],
        pickups: [],
        contourFocus: null,
        dtMs: 16,
        nowMs: now,
      });
      canvasManager.presentScene(now);
      return {
        frame,
        zoom: frame.view.zoom,
        rocks: rockRows(frame),
        // Loot spins on the effects clock; its place, size and look must not move.
        loot: meshRows(frame)
          .filter((row) => row.id.startsWith('loot-'))
          .map(({ angle: _spin, ...row }) => row),
        bolts: lineRows(frame, 'air'),
      };
    },
  };
}

test('scan easing reuses the rows, buffers and mesh atlas from flight through the return', () => {
  const view = scene();
  const atlas = meshAtlas();
  const flight = view.frame(0, 1);
  expect(flight.rocks).toHaveLength(1);
  expect(flight.loot.map((row) => [row.x, row.y, row.radius])).toEqual([[0, 40, 14]]);
  expect(flight.bolts).toHaveLength(1);
  let narrowest = flight.zoom;
  for (let tick = 1; tick <= 90; tick++) {
    const zoomed = view.frame(tick * 16, tick < 45 ? 0.3 : 1);
    narrowest = Math.min(narrowest, zoomed.zoom);
    expect(zoomed.frame).toBe(flight.frame);
    expect(zoomed.rocks).toEqual(flight.rocks);
    expect(zoomed.loot).toEqual(flight.loot);
    expect(zoomed.bolts).toEqual(flight.bolts);
  }
  expect(narrowest).toBeLessThan(flight.zoom);
  expect(meshAtlas()).toBe(atlas);
});

test('a real DPR change resizes the render target but leaves the scene rows unchanged', () => {
  const view = scene();
  const before = view.frame(0, 0.5);
  view.dpr.mockReturnValue(2);
  view.resize();
  const after = view.frame(16, 0.5);
  expect(after.rocks).toEqual(before.rocks);
  expect(after.loot).toEqual(before.loot);
  expect(canvasManager.readWorldDiagnostics()?.backend).toBe('canvas2d');
});
