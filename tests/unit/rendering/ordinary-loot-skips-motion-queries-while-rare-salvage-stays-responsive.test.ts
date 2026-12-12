import { expect, test, vi } from 'vitest';
import type { LootData } from '../../../shared-types';
import { LootField } from '../../../src/entities/loot/LootField';
import { drawLootLabels } from '../../../src/entities/loot/lootRenderer';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { buildTestScene, meshRows } from '../../support/sceneRows';
import { setWindowViewport } from '../../support/viewport';

test('ordinary loot skips motion queries while newly visible rare salvage follows current preferences', () => {
  const restoreViewport = setWindowViewport(800, 600);
  LootField.getInstance().clear();
  canvasManager.initialize(document.querySelector<HTMLCanvasElement>('#gameCanvas'));
  const ctx = canvasManager.requireContext();
  const pilot = createPlayer({
    id: 'collector',
    name: 'Collector',
    type: 'local',
    position: { x: 0, y: 0 },
  });
  const viewer = pilot.ship.position;
  let reduceMotion = false;
  const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    Object.assign(new window.EventTarget(), {
      matches: reduceMotion && query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
    })
  );
  const now = vi.spyOn(performance, 'now').mockReturnValue(300);
  const labels = vi.spyOn(ctx, 'fillText');
  const allocatingProjection = vi.spyOn(canvasManager, 'worldToScreen');
  const ordinary: LootData[] = [
    { id: 'shard-light', position: { x: -80, y: -30 }, mass: 0, radius: 14, kind: 'shard' },
    { id: 'shard', position: { x: 80, y: -30 }, mass: 0.75, radius: 14, kind: 'shard' },
  ];
  const malformed: LootData = {
    id: 'invalid-equipment-position',
    position: { x: Number.NaN, y: 0 },
    mass: 0,
    radius: 22,
    kind: 'boost_coupling',
  };
  const prominent: LootData[] = [
    { id: 'coupling', position: { x: 0, y: 40 }, mass: 0, radius: 22, kind: 'boost_coupling' },
    { id: 'canister', position: { x: 70, y: 40 }, mass: 0, radius: 22, kind: 'tap' },
  ];
  const scene = (loot: readonly LootData[], nowMs = 300) =>
    meshRows(buildTestScene(pilot, { loot, nowMs, width: 800, height: 600 }).frame).filter((row) =>
      row.id.startsWith('loot-')
    );
  const frame = (loot: readonly LootData[]) => {
    labels.mockClear();
    drawLootLabels(viewer, loot);
  };
  try {
    // Ordinary drops sit still on their own positions, frame after frame, with no preference read.
    const ordinaryRows = scene(ordinary);
    expect(ordinaryRows.map(({ id, x, y }) => [id, x, y])).toEqual([
      ['loot-gem', -80, -30],
      ['loot-gem-dense', 80, -30],
    ]);
    reduceMotion = true;
    for (let tick = 0; tick < 8; tick += 1) {
      const rows = scene([...ordinary, malformed], 300 + tick * 16);
      expect(rows.map(({ x, y }) => [x, y])).toEqual([
        [-80, -30],
        [80, -30],
      ]);
      frame([...ordinary, malformed]);
      expect(labels).not.toHaveBeenCalled();
    }
    expect(media).not.toHaveBeenCalled();
    // The plate painter reads no clock for ordinary drops either.
    now.mockClear();
    frame([...ordinary, malformed]);
    expect(now).not.toHaveBeenCalled();

    // Two valid prominent drops share one fresh preference read per painter.
    const stillRows = scene([...ordinary, malformed, ...prominent]);
    expect(media.mock.calls).toEqual([['(prefers-reduced-motion: reduce)']]);
    expect(
      stillRows.filter((row) => row.x === 0 || row.x === 70).map(({ id, y }) => [id, y])
    ).toEqual([
      ['loot-crate', 40],
      ['loot-canister', 40],
    ]);
    media.mockClear();
    frame([...ordinary, malformed, ...prominent]);
    expect(media.mock.calls).toEqual([['(prefers-reduced-motion: reduce)']]);
    expect(labels.mock.calls).toEqual([
      ['BOOST COUPLING', 400, 369],
      ['TAP CANISTER', 470, 369],
    ]);

    // Motion back on: the bodies bob by world x phase, and the plates follow them.
    reduceMotion = false;
    media.mockClear();
    const bobbing = scene(prominent);
    expect(media).toHaveBeenCalledOnce();
    expect(bobbing[0]?.y).toBeCloseTo(40 + Math.sin(2 / 3) * 6, 4);
    expect(bobbing[1]?.y).toBeCloseTo(40 + Math.sin(2 / 3 + 0.7) * 6, 4);
    frame(prominent);
    expect(media).toHaveBeenCalledTimes(2);
    // Fixed clock: 300 ms gives a 1.08 pulse; the two world x values set distinct bob phases.
    expect(labels.mock.calls[0]?.[0]).toBe('BOOST COUPLING');
    expect(labels.mock.calls[0]?.[1]).toBe(400);
    expect(labels.mock.calls[0]?.[2]).toBeCloseTo(340 + Math.sin(2 / 3) * 6 + 23.76 + 7, 10);
    expect(labels.mock.calls[1]?.[0]).toBe('TAP CANISTER');
    expect(labels.mock.calls[1]?.[1]).toBe(470);
    expect(labels.mock.calls[1]?.[2]).toBeCloseTo(340 + Math.sin(2 / 3 + 0.7) * 6 + 23.76 + 7, 10);
    expect(labels.mock.calls[0]?.[2]).not.toBe(labels.mock.calls[1]?.[2]);

    media.mockClear();
    reduceMotion = true;
    frame(ordinary);
    expect(media).not.toHaveBeenCalled();
    frame(prominent);
    expect(media).toHaveBeenCalledOnce();
    expect(labels.mock.calls).toEqual([
      ['BOOST COUPLING', 400, 369],
      ['TAP CANISTER', 470, 369],
    ]);

    // A nested paint mid-frame keeps its own projection; the outer plates stay put.
    const nestedCanvas = document.createElement('canvas');
    nestedCanvas.width = 800;
    nestedCanvas.height = 600;
    const nestedContext = nestedCanvas.getContext('2d');
    if (!nestedContext) {
      throw new Error('Nested loot canvas context unavailable');
    }
    const nestedLabels = vi.spyOn(nestedContext, 'fillText');
    const context = vi.spyOn(canvasManager, 'getContext');
    labels.mockImplementationOnce(() => {
      context.mockReturnValueOnce(nestedContext);
      drawLootLabels(viewer, [
        {
          id: 'nested-equipment',
          position: { x: -200, y: -40 },
          mass: 0,
          radius: 22,
          kind: 'boost_coupling',
        },
      ]);
    });
    frame(prominent);
    expect(nestedLabels.mock.calls).toEqual([['BOOST COUPLING', 200, 289]]);
    expect(labels.mock.calls).toEqual([
      ['BOOST COUPLING', 400, 369],
      ['TAP CANISTER', 470, 369],
    ]);
    expect(allocatingProjection).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    LootField.getInstance().clear();
    canvasManager.destroy();
    restoreViewport();
  }
});
