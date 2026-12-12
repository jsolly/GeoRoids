import { afterEach, expect, test, vi } from 'vitest';
import type { LootData } from '../../../shared-types';
import { PALETTE } from '../../../src/constants';
import { Laser } from '../../../src/entities/laser/Laser';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { CanvasSceneRenderer } from '../../../src/rendering/scene/canvasSceneRenderer';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import { laserBoltColor } from '../../../src/utils/colorUtils';
import { buildTestScene, lineRows, meshRows, sameColor } from '../../support/sceneRows';

afterEach(() => {
  vi.restoreAllMocks();
});

function watchCanvasAllocations(): HTMLCanvasElement[] {
  const created: HTMLCanvasElement[] = [];
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((name, options) => {
    const element = createElement(name, options);
    if (element instanceof HTMLCanvasElement) {
      created.push(element);
    }
    return element;
  });
  return created;
}

function pilotAt(x: number, y: number) {
  return createPlayer({ id: 'scanner', name: 'Scanner', type: 'local', position: { x, y } });
}

test('a scanning pilot keeps mixed pickup styles independent and repaints them identically at any pixel ratio', () => {
  const pilot = pilotAt(200, 100);
  const drops: LootData[] = [
    { id: 'points-a', position: { x: 50, y: 60 }, kind: 'points', radius: 14, mass: 0 },
    { id: 'dense-shard', position: { x: 110, y: 60 }, kind: 'shard', radius: 14, mass: 1 },
    { id: 'silk', position: { x: 180, y: 60 }, kind: 'silk', radius: 22, mass: 0 },
    { id: 'points-b', position: { x: 250, y: 60 }, kind: 'points', radius: 14, mass: 0 },
    { id: 'thin-shard', position: { x: 320, y: 60 }, kind: 'shard', radius: 14, mass: 0.1 },
  ];
  const target = document.createElement('canvas');
  const created = watchCanvasAllocations();
  const { frame } = buildTestScene(pilot, { loot: drops, width: 400, height: 200 });
  const loot = meshRows(frame).filter((row) => row.id.startsWith('loot-'));
  expect(loot.map(({ id, x, radius }) => [id, x, Math.round(radius)])).toEqual([
    ['loot-crate', 50, 14],
    ['loot-gem-dense', 110, 14],
    ['loot-silk', 180, 22],
    ['loot-crate', 250, 14],
    ['loot-gem', 320, 14],
  ]);

  const twin = new CanvasSceneRenderer();
  const paint = (dpr: number) => {
    target.width = Math.round(400 * dpr);
    target.height = Math.round(200 * dpr);
    const ctx = target.getContext('2d');
    if (!ctx) {
      throw new Error('Missing scene canvas');
    }
    // State a previous painter leaked must not hide the pickups.
    ctx.globalAlpha = 0;
    ctx.globalCompositeOperation = 'destination-out';
    twin.render(ctx, frame, dpr);
    expect(ctx.globalAlpha).toBe(0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    return [...ctx.getImageData(0, 0, target.width, target.height).data];
  };
  const baseline = paint(1);
  // Each pickup centre is lit, not void.
  for (const x of [50, 110, 180, 250, 320]) {
    const index = (60 * 400 + x) * 4;
    expect(
      (baseline[index] ?? 0) + (baseline[index + 1] ?? 0) + (baseline[index + 2] ?? 0)
    ).toBeGreaterThan(60);
  }
  for (const dpr of [1.123456, 1.123457, 3, 1]) {
    paint(dpr);
  }
  expect(paint(1)).toEqual(baseline);
  expect(created).toHaveLength(0);
});

test('a scanning pilot sees friendly and bounced shots in their own colours without any cached artwork', () => {
  const pilot = pilotAt(150, 60);
  const created = watchCanvasAllocations();
  const bounced = new Laser({ x: 150, y: 60 }, { x: 0, y: 1 }, 0, 0);
  bounced.bounceCount = 1;
  const lasers = [
    new Laser({ x: 70, y: 60 }, { x: 1, y: 0 }, 0, 0),
    bounced,
    new Laser({ x: 230, y: 60 }, { x: 1, y: 0 }, 0, 0),
  ];
  pilot.ship.lasers.push(...lasers);
  for (const zoom of [1, 0.5, 2]) {
    const streaks = lineRows(
      buildTestScene(pilot, { zoom, width: 400, height: 200 }).frame,
      'air'
    ).filter((row) => row.by === 60 || row.bx === 150);
    expect(streaks).toHaveLength(3);
    const [first, bouncedStreak, third] = streaks;
    expect(sameColor(first?.color ?? [], hexToRgb(PALETTE.LASER_LOCAL))).toBe(true);
    expect(sameColor(third?.color ?? [], first?.color ?? [])).toBe(true);
    expect(
      sameColor(bouncedStreak?.color ?? [], hexToRgb(laserBoltColor(PALETTE.LASER_LOCAL, 1)))
    ).toBe(true);
    expect(sameColor(bouncedStreak?.color ?? [], first?.color ?? [])).toBe(false);
    // Each streak trails behind its bolt along its own velocity.
    expect(first?.ax).toBeLessThan(70);
    expect(first?.ay).toBe(60);
    expect(bouncedStreak?.ax).toBe(150);
    expect(bouncedStreak?.ay).toBeLessThan(60);
  }
  expect(created).toHaveLength(0);
});

test('authoritative charged energy lengthens the streak without allocating anything per charge', () => {
  const pilot = pilotAt(70, 60);
  const created = watchCanvasAllocations();
  const laser = new Laser({ x: 70, y: 60 }, { x: 1, y: 0 }, 0, 0);
  pilot.ship.lasers.push(laser);
  const streak = () => {
    const row = lineRows(buildTestScene(pilot).frame, 'air').find(
      (line) => line.bx === 70 && line.by === 60
    );
    return row ? row.bx - row.ax : 0;
  };
  const single = streak();
  expect(single).toBeGreaterThan(0);
  laser.energy = 4;
  expect(streak()).toBeCloseTo(single * 4, 4);
  expect(created).toHaveLength(0);
});
