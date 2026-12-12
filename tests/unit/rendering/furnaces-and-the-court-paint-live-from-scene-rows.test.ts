import { afterEach, expect, test, vi } from 'vitest';
import { WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { ExplorationMap } from '../../../shared/exploration';
import { CIVIC_LOTS, TOWN_HEARTH } from '../../../shared/furnaces';
import { COURT_REFLECTORS, RICOCHET_COURT } from '../../../shared/ricochetCourt';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import {
  resetWorldExploration,
  setWorldExploration,
  worldFurnaces,
} from '../../../src/network/worldExploration';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { drawRicochetCourtLabels } from '../../../src/rendering/ricochetCourtRenderer';
import { PARTICLE_KIND } from '../../../src/rendering/scene/particles';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import {
  buildFurnaceScene,
  buildTestScene,
  lineRows,
  particleRows,
  sameColor,
} from '../../support/sceneRows';
import { setWindowViewport } from '../../support/viewport';

let restoreViewport = () => {};
afterEach(() => {
  canvasManager.destroy();
  resetWorldExploration();
  worldFurnaces.replaceLit([]);
  vi.restoreAllMocks();
  restoreViewport();
});

function revealAround(points: ReadonlyArray<{ x: number; y: number }>): void {
  const exploration = new ExplorationMap();
  for (const point of points) {
    exploration.reveal(point, 800);
  }
  setWorldExploration(exploration.snapshot());
}

function watchCanvases(): HTMLCanvasElement[] {
  const surfaces: HTMLCanvasElement[] = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const element = create(tag, options);
    if (element instanceof HTMLCanvasElement) {
      surfaces.push(element);
    }
    return element;
  });
  return surfaces;
}

test('warm furnaces allocate no artwork while flame geometry and ring opacity stay live', () => {
  revealAround([TOWN_HEARTH.position]);
  const surfaces = watchCanvases();
  const ringColor = hexToRgb(WIRE_PALETTE.SATELLITE);
  const intake = (frame: ReturnType<typeof buildFurnaceScene>) =>
    lineRows(frame, 'floor').find(
      (line) =>
        sameColor(line.color, ringColor) &&
        Math.abs(
          Math.hypot(line.ax - TOWN_HEARTH.position.x, line.ay - TOWN_HEARTH.position.y) -
            TOWN_HEARTH.radius * 0.88
        ) < 0.01
    );
  const first = buildFurnaceScene(TOWN_HEARTH.position, { nowMs: 0, emit: 2 });
  const later = buildFurnaceScene(TOWN_HEARTH.position, { nowMs: 1000, emit: 2 });
  const flames = (frame: ReturnType<typeof buildFurnaceScene>) =>
    particleRows(frame)
      .filter((particle) => particle.kind === PARTICLE_KIND.fire)
      .map((particle) => [particle.vx, particle.vy]);
  expect(flames(first)).toHaveLength(10);
  expect(flames(later)).toHaveLength(10);
  expect(flames(later)).not.toEqual(flames(first));
  expect(intake(first)).toBeDefined();
  expect(intake(later)?.alpha).not.toBeCloseTo(intake(first)?.alpha ?? 0, 4);
  expect(surfaces).toHaveLength(0);
});

test('every lit world furnace fits the scene rows without allocating artwork', () => {
  const surfaces = watchCanvases();
  revealAround(CIVIC_LOTS.map((lot) => lot.position));
  for (const lot of CIVIC_LOTS) {
    worldFurnaces.light(lot.id);
  }
  for (const lot of CIVIC_LOTS) {
    const frame = buildFurnaceScene(lot.position, { width: 800, height: 1094, emit: 2 });
    expect(frame.droppedLines).toBe(0);
    expect(frame.droppedMeshes).toBe(0);
  }
  expect(surfaces).toHaveLength(0);
});

test('court reflectors emit as live floor beams and its name plate paints on every visit', () => {
  restoreViewport = setWindowViewport(800, 1094, 1.5);
  canvasManager.initialize(document.querySelector<HTMLCanvasElement>('#gameCanvas'));
  const surfaces = watchCanvases();
  const pilot = createPlayer({
    id: 'court-visitor',
    name: 'Visitor',
    type: 'local',
    position: { ...RICOCHET_COURT.center },
  });
  const remote = hexToRgb(WIRE_PALETTE.REMOTE);
  const beams = lineRows(buildTestScene(pilot, { width: 800, height: 1094 }).frame, 'floor').filter(
    (line) => sameColor(line.color, remote)
  );
  for (const reflector of COURT_REFLECTORS) {
    // The field line spans each reflector end to end.
    expect(
      beams.some(
        (line) =>
          line.ax === reflector.start.x &&
          line.ay === reflector.start.y &&
          line.bx === reflector.end.x &&
          line.by === reflector.end.y
      )
    ).toBe(true);
  }
  const labels = vi.spyOn(canvasManager.requireContext(), 'fillText');
  drawRicochetCourtLabels(RICOCHET_COURT.center);
  drawRicochetCourtLabels({ ...RICOCHET_COURT.center, x: RICOCHET_COURT.center.x + 0.25 });
  expect(labels).toHaveBeenCalledTimes(4);
  expect(surfaces).toHaveLength(0);
});
