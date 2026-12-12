import { afterEach, expect, test, vi } from 'vitest';
import { ExplorationMap } from '../../../shared/exploration';
import { TOWN_HEARTH } from '../../../shared/furnaces';
import { PALETTE } from '../../../src/constants';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { RoidBelt } from '../../../src/entities/roid/Roid';
import * as shipRenderer from '../../../src/entities/ship/shipRenderer';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import {
  getSettlement,
  resetWorldExploration,
  setSettlement,
  setWorldExploration,
} from '../../../src/network/worldExploration';
import { drawGame } from '../../../src/rendering/canvas';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { drawFurnaceLabels } from '../../../src/rendering/furnaceRenderer';
import {
  FLAME_TONGUES,
  flameReach,
  flameRoar,
  HEARTH_SHARE,
} from '../../../src/rendering/scene/furnaceScene';
import { PARTICLE_KIND } from '../../../src/rendering/scene/particles';
import { hexToRgb } from '../../../src/rendering/scene/shading';
import {
  buildFurnaceScene,
  lineRows,
  meshRows,
  type ParticleRow,
  particleRows,
  sameColor,
} from '../../support/sceneRows';
import { TestPath2D } from '../../support/TestPath2D';
import { setWindowViewport } from '../../support/viewport';

let restoreViewport = () => {};
let canvas: HTMLCanvasElement | undefined;
let previousCanvas: HTMLElement | null = null;

const startingSettlement = getSettlement();

afterEach(() => {
  setSettlement(startingSettlement);
  resetWorldExploration();
  canvasManager.destroy();
  if (previousCanvas) {
    canvas?.replaceWith(previousCanvas);
  } else {
    canvas?.remove();
  }
  canvas = undefined;
  previousCanvas = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreViewport();
});

function recordingContext() {
  canvasManager.destroy();
  canvas = document.createElement('canvas');
  canvas.id = 'gameCanvas';
  previousCanvas = document.querySelector('#gameCanvas');
  if (previousCanvas) {
    previousCanvas.replaceWith(canvas);
  } else {
    document.body.append(canvas);
  }
  restoreViewport = setWindowViewport(800, 600);
  canvasManager.initialize(document.querySelector<HTMLCanvasElement>('#gameCanvas'));
  return { ctx: canvasManager.requireContext() };
}

function revealTownSquare(): void {
  const exploration = new ExplorationMap();
  exploration.reveal(TOWN_HEARTH.position, 800);
  setWorldExploration(exploration.snapshot());
}

/** Where a flame particle ends its life: the tip of its tongue. */
function apex(particle: ParticleRow): { x: number; y: number } {
  return {
    x: particle.x + particle.vx * particle.life,
    y: particle.y + particle.vy * particle.life,
  };
}

/** The Town Square hearth's fire as particles, at effects time `nowMs`. */
function fireAt(nowMs: number): ParticleRow[] {
  revealTownSquare();
  let seed = 0.13;
  const random = () => {
    seed = (seed * 9301 + 0.49297) % 1;
    return seed;
  };
  return particleRows(buildFurnaceScene(TOWN_HEARTH.position, { nowMs, emit: 4, random })).filter(
    (particle) => particle.kind === PARTICLE_KIND.fire
  );
}

test('a discovered furnace draws a blast column roaring off its grate', () => {
  revealTownSquare();
  const { x, y } = TOWN_HEARTH.position;
  const radius = TOWN_HEARTH.radius;
  const frame = buildFurnaceScene(TOWN_HEARTH.position, { emit: 4 });
  // The lit hearth model sits inside a dashed intake ring.
  const hearth = meshRows(frame).find((row) => row.id === 'furnace-hearth');
  expect(hearth?.radius).toBeCloseTo(radius * HEARTH_SHARE, 4);
  const intake = lineRows(frame, 'floor').filter(
    (line) => Math.abs(Math.hypot(line.ax - x, line.ay - y) - radius * 0.88) < 0.01
  );
  expect(intake.length).toBeGreaterThan(10);

  const fire = particleRows(frame).filter((particle) => particle.kind === PARTICLE_KIND.fire);
  expect(fire.length).toBe(FLAME_TONGUES.length * 4);
  const yellow = hexToRgb(PALETTE.LASER_LOCAL);
  const cream = hexToRgb(PALETTE.LOOT);
  expect(fire.some((particle) => sameColor(particle.color, yellow))).toBe(true);
  expect(fire.some((particle) => sameColor(particle.color, cream))).toBe(true);

  // Rises from a grate below center, up through the intake radius.
  for (const particle of fire) {
    expect(particle.y).toBeGreaterThan(y);
    expect(particle.vy).toBeLessThan(0);
  }
  const tallest = fire.reduce((best, particle) =>
    apex(particle).y < apex(best).y ? particle : best
  );
  expect(y - apex(tallest).y).toBeGreaterThan(radius * 0.5);

  // A column, not a bonfire: the draft is far taller than the grate is wide.
  const roots = fire.map((particle) => particle.x);
  const grateWidth = Math.max(...roots) - Math.min(...roots);
  expect(tallest.y - apex(tallest).y).toBeGreaterThan(grateWidth * 1.2);

  // Vortices curl off the base to either side of the column.
  expect(Math.min(...roots)).toBeLessThan(x - radius * 0.1);
  expect(Math.max(...roots)).toBeGreaterThan(x + radius * 0.1);
});

test('the fire surges up the intake without escaping the delivery zone', () => {
  const radius = TOWN_HEARTH.radius;
  const peaks: number[] = [];
  for (let frame = 0; frame < 24; frame += 1) {
    const fire = fireAt(frame * 50);
    peaks.push(Math.max(...fire.map((particle) => TOWN_HEARTH.position.y - apex(particle).y)));
  }
  // A surge climbs most of the intake radius; nothing spills past the ring.
  expect(Math.max(...peaks)).toBeGreaterThan(radius * 0.85);
  expect(Math.max(...peaks)).toBeLessThan(radius * 1.1);
  // It guts back down between surges rather than standing at one height.
  expect(Math.min(...peaks)).toBeLessThan(Math.max(...peaks) - radius * 0.15);
});

test('the furnace fire licks and breathes from frame to frame', () => {
  const first = fireAt(0);
  const second = fireAt(420);
  expect(second).toHaveLength(first.length);
  const reach = (particle: ParticleRow) => -particle.vy * particle.life;
  const heightChange = first.map((particle, index) =>
    Math.abs(reach(particle) - reach(second[index] ?? particle))
  );
  expect(Math.max(...heightChange)).toBeGreaterThan(4);
  // The fire breathes rather than teleporting: it stays inside the intake.
  for (const particle of second) {
    expect(TOWN_HEARTH.position.y - apex(particle).y).toBeLessThan(TOWN_HEARTH.radius * 1.1);
  }
});

test('the draft never falls back into the same pose on a short loop', () => {
  const pose = (seconds: number) =>
    FLAME_TONGUES.map((tongue) =>
      flameReach(100, tongue.heightScale, flameRoar(tongue.phase, seconds))
    );
  const opening = pose(0);
  // Fire that repeats on a short cycle reads as a looping decal; sample a long
  // stretch and require every later pose to stay visibly different.
  for (let seconds = 0.5; seconds <= 20; seconds += 0.5) {
    const later = pose(seconds);
    const drift = opening.map((reach, index) => Math.abs(reach - (later[index] ?? reach)));
    expect(Math.max(...drift)).toBeGreaterThan(2);
  }
});

test('Town Square docking arms and outlined label stay north-up', () => {
  const { ctx } = recordingContext();
  revealTownSquare();
  setSettlement({ ...getSettlement(), level: 1 });
  const arms = meshRows(buildFurnaceScene(TOWN_HEARTH.position)).filter(
    (row) => row.id === 'dock-arm'
  );
  expect(arms.length).toBeGreaterThanOrEqual(4);
  // The first arm points due east, and every arm keeps a fixed compass bearing.
  expect(arms[0]?.angle).toBeCloseTo(0, 5);
  const step = (Math.PI * 2) / arms.length;
  for (const arm of arms) {
    expect((arm.angle / step) % 1).toBeCloseTo(0, 5);
  }
  const labelAngles: number[] = [];
  vi.spyOn(ctx, 'fillText').mockImplementation(() => {
    const matrix = ctx.getTransform();
    labelAngles.push(Math.atan2(matrix.b, matrix.a));
  });
  const outline = vi.spyOn(ctx, 'strokeText');
  drawFurnaceLabels(TOWN_HEARTH.position);
  expect(outline).toHaveBeenCalledWith(TOWN_HEARTH.name, expect.any(Number), expect.any(Number));
  expect(labelAngles.length).toBeGreaterThan(0);
  expect(labelAngles.every((angle) => Math.abs(angle) < 0.001)).toBe(true);
});

test('furnace text paints after the lit scene and ship chrome in a live frame', () => {
  vi.stubGlobal('Path2D', TestPath2D);
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
  const { ctx } = recordingContext();
  const exploration = new ExplorationMap();
  exploration.reveal(TOWN_HEARTH.position, 800);
  setWorldExploration(exploration.snapshot());
  const pilot = createPlayer({
    id: 'label-observer',
    name: 'Observer',
    type: 'remote',
    position: { ...TOWN_HEARTH.position },
  });
  const ships = vi.spyOn(shipRenderer, 'drawShipAtPosition');
  const scene = vi.spyOn(canvasManager, 'presentScene');
  const text = vi.spyOn(ctx, 'fillText');
  drawGame(pilot, new RoidBelt(), [pilot]);
  const nameIndex = text.mock.calls.findIndex(([label]) => label === TOWN_HEARTH.name);
  const subtitleIndex = text.mock.calls.findIndex(([label]) => label === 'STORE');
  expect(nameIndex).toBeGreaterThanOrEqual(0);
  expect(subtitleIndex).toBeGreaterThanOrEqual(0);
  expect(ships).toHaveBeenCalled();
  expect(scene).toHaveBeenCalled();
  const lastWorldPaint = Math.max(
    ...ships.mock.invocationCallOrder,
    ...scene.mock.invocationCallOrder
  );
  expect(text.mock.invocationCallOrder[nameIndex]).toBeGreaterThan(lastWorldPaint);
  expect(text.mock.invocationCallOrder[subtitleIndex]).toBeGreaterThan(lastWorldPaint);
});
