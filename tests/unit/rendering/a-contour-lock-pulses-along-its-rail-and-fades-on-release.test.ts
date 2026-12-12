import { afterEach, expect, test, vi } from 'vitest';
import { TERRAIN } from '../../../shared/terrainConfig';
import { ensureTerrain } from '../../../shared/terrainField';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { LINE_FRAGMENT } from '../../../src/rendering/gl/glShaders';
import { CanvasSceneRenderer } from '../../../src/rendering/scene/canvasSceneRenderer';
import { CONTOUR_LOCK_LOOK } from '../../../src/rendering/scene/floorLook';
import { SceneBuilder, type SceneInputs } from '../../../src/rendering/scene/sceneBuilder';
import { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { buildTestScene } from '../../support/sceneRows';

const BOUNDS = { cx: 0, cy: 0, radius: 3100 };

afterEach(() => {
  vi.restoreAllMocks();
  ensureTerrain(TERRAIN.DEFAULT_SEED, BOUNDS);
});

test('locking lights the rail on that frame, runs a pulse out along it, and letting go fades it', () => {
  ensureTerrain(TERRAIN.DEFAULT_SEED, BOUNDS);
  const pilot = createPlayer({ id: 'lock', name: 'Lock', type: 'local', position: { x: 0, y: 0 } });
  const probe = buildTestScene(pilot, { width: 800, height: 600 }).frame;
  const level = probe.contours.find((layer) => layer.segments.length > 20);
  if (!level) {
    throw new Error('Expected a visible contour level');
  }
  const height = level.index * TERRAIN.CONTOUR_INTERVAL;
  const context = {
    builder: new SceneBuilder(),
    frame: new SceneFrame({ meshes: 64, rocks: 16, floorLines: 4096, lines: 64, particles: 600 }),
    width: 800,
    height: 600,
  };
  const at = (time: number, contourFocus: SceneInputs['contourFocus']) =>
    buildTestScene(pilot, { ...context, time, contourFocus }).frame.contourFocus;

  // A capture in reach previews the level softly, with no pulse.
  const preview = at(0, { height, locked: false });
  expect(preview.level).toBe(level.index);
  expect(preview.strength).toBeGreaterThan(0);
  expect(preview.strength).toBeLessThan(0.6);
  expect(preview.pulseStrength).toBe(0);

  // The lock lands: full strength on that very frame, and the pulse starts at the ship.
  const landed = { ...at(1 / 60, { height, locked: true }) };
  expect(landed.strength).toBe(1);
  expect(landed.pulseStrength).toBeGreaterThan(0);
  expect(landed.pulseRadius).toBeLessThan(CONTOUR_LOCK_LOOK.pulseReach * 0.25);

  // The pulse runs outward and dims; the rail stays lit.
  const running = { ...at(0.25, { height, locked: true }) };
  expect(running.strength).toBe(1);
  expect(running.pulseRadius).toBeGreaterThan(landed.pulseRadius);
  expect(running.pulseStrength).toBeLessThan(landed.pulseStrength);
  expect(at(0.6, { height, locked: true }).pulseStrength).toBe(0);

  // Letting go fades the rail over the release rather than snapping it off.
  expect(at(1, null).strength).toBe(1);
  const releasing = { ...at(1.1, null) };
  expect(releasing.level).toBe(level.index);
  expect(releasing.strength).toBeGreaterThan(0);
  expect(releasing.strength).toBeLessThan(1);
  expect(at(1 + CONTOUR_LOCK_LOOK.releaseSeconds + 0.02, null).strength).toBe(0);

  // Hopping to another level is a new lock: it pulses again.
  const other = probe.contours.find(
    (layer) => layer.index !== level.index && layer.segments.length
  );
  if (!other) {
    throw new Error('Expected a second visible level');
  }
  at(2, { height, locked: true });
  at(2.6, { height, locked: true });
  const hop = at(2.6 + 1 / 60, { height: other.index * TERRAIN.CONTOUR_INTERVAL, locked: true });
  expect(hop.level).toBe(other.index);
  expect(hop.pulseStrength).toBeGreaterThan(0);
});

test('both backends draw the engage pulse on the locked level only, in a ring around the ship', () => {
  ensureTerrain(TERRAIN.DEFAULT_SEED, BOUNDS);
  const pilot = createPlayer({ id: 'ring', name: 'Ring', type: 'local', position: { x: 0, y: 0 } });
  const probe = buildTestScene(pilot, { width: 800, height: 600 }).frame;
  const level = [...probe.contours].sort((a, b) => b.segments.length - a.segments.length)[0];
  if (!level) {
    throw new Error('Expected a visible contour level');
  }
  const frame = buildTestScene(pilot, {
    width: 800,
    height: 600,
    time: 0,
    contourFocus: { height: level.index * TERRAIN.CONTOUR_INTERVAL, locked: true },
  }).frame;
  // Freeze the lock mid-pulse with the rail itself dark, so only the ring is lit.
  frame.contourFocus.strength = 0;
  frame.contourFocus.pulseRadius = 220;
  frame.contourFocus.pulseStrength = 0.6;

  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Missing twin canvas');
  }
  const twin = new CanvasSceneRenderer();
  const painter = twin as unknown as { paintContourLock: (...args: unknown[]) => void };
  const paint = painter.paintContourLock.bind(twin);
  let inLock = false;
  vi.spyOn(painter, 'paintContourLock').mockImplementation((...args) => {
    inLock = true;
    try {
      paint(...args);
    } finally {
      inLock = false;
    }
  });
  const lit: { x: number; y: number }[] = [];
  const moveTo = ctx.moveTo.bind(ctx);
  vi.spyOn(ctx, 'moveTo').mockImplementation((x, y) => {
    if (inLock) {
      lit.push({ x, y });
    }
    moveTo(x, y);
  });
  twin.render(ctx, frame, 1);

  const starts = new Map(level.segments.map((segment) => [`${segment.ax},${segment.ay}`, segment]));
  expect(lit.length).toBeGreaterThan(0);
  for (const point of lit) {
    const segment = starts.get(`${point.x},${point.y}`);
    expect(segment).toBeDefined();
    if (segment !== undefined) {
      const distance = Math.hypot((segment.ax + segment.bx) / 2, (segment.ay + segment.by) / 2);
      expect(Math.abs(distance - 220)).toBeLessThanOrEqual(CONTOUR_LOCK_LOOK.pulseBand);
    }
  }
  // The GL line shader lights the same ring from the pulse uniform.
  expect(LINE_FRAGMENT).toContain('uniform vec2 u_pulse');
  expect(LINE_FRAGMENT).toContain('contourLock(v_world, u_focus, u_pulse)');
});
