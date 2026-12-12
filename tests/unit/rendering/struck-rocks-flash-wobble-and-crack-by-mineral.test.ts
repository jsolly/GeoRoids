import { afterEach, expect, test, vi } from 'vitest';
import { MATERIAL_OUTLINES } from '../../../shared/asteroidMaterials';
import type { AsteroidMaterial, ImpactEvent } from '../../../shared-types';
import { setMotionPreference } from '../../../src/constants/user-preferences';
import { createPlayer } from '../../../src/entities/player/createPlayer';
import { PlayerManager } from '../../../src/entities/player/PlayerManager';
import { Roid, RoidBelt } from '../../../src/entities/roid/Roid';
import { ConnectionManager } from '../../../src/network/services/ConnectionManager';
import { drawGame, presentRockHit, resetWorldScene } from '../../../src/rendering/canvas';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { CanvasSceneRenderer } from '../../../src/rendering/scene/canvasSceneRenderer';
import { PARTICLE_KIND } from '../../../src/rendering/scene/particles';
import { mineralLook } from '../../../src/rendering/scene/rockMinerals';
import { SceneBuilder } from '../../../src/rendering/scene/sceneBuilder';
import type { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { asteroidRow } from '../../support/asteroid-row';
import { buildTestScene, particleRows, rockRows } from '../../support/sceneRows';
import { TestPath2D } from '../../support/TestPath2D';
import { setWindowViewport } from '../../support/viewport';

// A pilot mining a deposit sees the blow land: the struck side of the rock
// flashes on the next frame and fades within a tenth of a second, chips fly
// out of that face, and the rock rocks about its spin and settles. Each
// mineral keeps its own surface, and each hit it survives opens more glowing
// seams across its facets.

let restoreViewport = () => {};

afterEach(() => {
  resetWorldScene();
  canvasManager.destroy();
  document.querySelector('#gameCanvas')?.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreViewport();
});

const HIT_AT = 1000;

function observer() {
  return createPlayer({ id: 'miner', name: 'Miner', type: 'remote', position: { x: 0, y: 0 } });
}

function deposit(material: AsteroidMaterial | undefined, id = 'deposit', radius = 30): Roid {
  const rock = new Roid(asteroidRow({ x: 120, y: 0 }, radius, id));
  rock.angle = 0.8;
  rock.offsets = [1, 0.92, 1, 0.95, 0.9, 1, 0.94, 0.97];
  rock.vertices = rock.offsets.length;
  if (material) {
    rock.material = material;
  }
  return rock;
}

/** The laser lands on the rock's left face, the side facing the miner. */
const leftFace = (rock: Roid) => ({ x: rock.position.x - rock.r, y: rock.position.y });

interface PaintedFacet {
  /** World-space centroid of the filled triangle. */
  x: number;
  y: number;
  rgb: [number, number, number];
  luminance: number;
}

interface PaintedRock {
  facets: PaintedFacet[];
  strokeWidths: number[];
}

/** Paint the frame through the Canvas 2D twin and record each rock facet's fill and each edge stroke. */
function paintRocks(frame: SceneFrame): PaintedRock {
  const canvas = document.createElement('canvas');
  canvas.width = frame.view.width;
  canvas.height = frame.view.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Missing twin canvas');
  }
  const twin = new CanvasSceneRenderer();
  const painters = twin as unknown as Record<'paintRocks', (...args: unknown[]) => void>;
  const paint = painters.paintRocks.bind(twin);
  let recording = false;
  painters.paintRocks = (...args: unknown[]) => {
    recording = true;
    try {
      paint(...args);
    } finally {
      recording = false;
    }
  };
  const painted: PaintedRock = { facets: [], strokeWidths: [] };
  let path: { x: number; y: number }[] = [];
  const beginPath = ctx.beginPath.bind(ctx);
  const moveTo = ctx.moveTo.bind(ctx);
  const lineTo = ctx.lineTo.bind(ctx);
  const fill = ctx.fill.bind(ctx) as () => void;
  const stroke = ctx.stroke.bind(ctx) as () => void;
  ctx.beginPath = () => {
    path = [];
    beginPath();
  };
  ctx.moveTo = (x, y) => {
    path.push({ x, y });
    moveTo(x, y);
  };
  ctx.lineTo = (x, y) => {
    path.push({ x, y });
    lineTo(x, y);
  };
  ctx.fill = () => {
    if (recording && path.length === 3) {
      const rgb = channels(String(ctx.fillStyle));
      painted.facets.push({
        x: path.reduce((sum, p) => sum + p.x, 0) / 3,
        y: path.reduce((sum, p) => sum + p.y, 0) / 3,
        rgb,
        luminance: 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2],
      });
    }
    fill();
  };
  ctx.stroke = () => {
    if (recording && path.length === 2) {
      painted.strokeWidths.push(ctx.lineWidth);
    }
    stroke();
  };
  twin.render(ctx, frame, 1);
  return painted;
}

function channels(style: string): [number, number, number] {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(style);
  const rgb = hex
    ? [hex[1], hex[2], hex[3]].map((channel) => Number.parseInt(channel ?? '0', 16))
    : (/rgba?\(([^)]+)\)/u.exec(style)?.[1] ?? '')
        .split(',')
        .slice(0, 3)
        .map((channel) => Number(channel));
  if (rgb.length !== 3 || rgb.some((channel) => !Number.isFinite(channel))) {
    throw new Error(`Unreadable facet fill ${style}`);
  }
  return rgb as [number, number, number];
}

/** Mean facet brightness on the side of the rock facing world direction (dx, dy), and on the far side. */
function sides(painted: PaintedRock, rock: Roid, dx: number, dy: number) {
  const near: number[] = [];
  const far: number[] = [];
  for (const facet of painted.facets) {
    const along = (facet.x - rock.position.x) * dx + (facet.y - rock.position.y) * dy;
    if (along > rock.r * 0.4) {
      near.push(facet.luminance);
    } else if (along < -rock.r * 0.4) {
      far.push(facet.luminance);
    }
  }
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
  expect(near.length).toBeGreaterThan(3);
  expect(far.length).toBeGreaterThan(3);
  return { near: mean(near), far: mean(far) };
}

test('a laser chip flashes the struck face on the next frame, fades within 100 ms and throws chips from that face', () => {
  const builder = new SceneBuilder();
  const rock = deposit('metal');
  const pilot = observer();
  const at = (nowMs: number) =>
    buildTestScene(pilot, { roids: [rock], builder, nowMs, time: nowMs / 1000 }).frame;
  const calm = paintRocks(at(HIT_AT - 500));

  builder.queueRockHit(rock, leftFace(rock), HIT_AT);
  const struck = at(HIT_AT + 16);
  const [row] = rockRows(struck);
  expect(row?.flash).toBeGreaterThan(0.6);
  // The blow's direction is kept in the rock's own frame, so the flash stays on
  // the struck facets while the rock spins: world (-1, 0) turned back by 0.8 rad.
  expect(row?.hitX).toBeCloseTo(-Math.cos(0.8), 5);
  expect(row?.hitY).toBeCloseTo(Math.sin(0.8), 5);

  const lit = paintRocks(struck);
  const before = sides(calm, rock, -1, 0);
  const after = sides(lit, rock, -1, 0);
  const nearGain = after.near - before.near;
  const farGain = after.far - before.far;
  expect(nearGain).toBeGreaterThan(40);
  expect(nearGain).toBeGreaterThan(farGain * 3);

  // Chips leave the struck face, flying back toward the miner.
  const sparks = particleRows(struck).filter((p) => p.kind === PARTICLE_KIND.spark);
  expect(sparks.length).toBeGreaterThanOrEqual(7);
  for (const spark of sparks) {
    expect(spark.x).toBeCloseTo(rock.position.x - rock.r, 3);
    expect(spark.vx).toBeLessThan(0);
  }
  const ore = mineralLook('metal').identity.map((channel) => Math.fround(channel));
  expect(sparks.some((spark) => spark.color.every((c, i) => c === ore[i]))).toBe(true);

  // A tenth of a second later the flash is gone; the surface is as it was.
  expect(rockRows(at(HIT_AT + 100))[0]?.flash).toBe(0);
});

test('a struck rock rocks about its spin, settles, and keeps its flash but not the wobble under reduced motion', () => {
  const builder = new SceneBuilder();
  const rock = deposit('ice');
  const pilot = observer();
  const at = (nowMs: number) =>
    rockRows(buildTestScene(pilot, { roids: [rock], builder, nowMs }).frame)[0];

  builder.queueRockHit(rock, leftFace(rock), HIT_AT);
  const pressed = at(HIT_AT);
  expect(pressed?.squash).toBeGreaterThan(0.05);
  const turns = [20, 40, 60, 80, 100, 120].map((ms) => (at(HIT_AT + ms)?.angle ?? 0) - rock.angle);
  // It swings one way, then back past rest, the way a knocked body rocks.
  expect(Math.max(...turns)).toBeGreaterThan(0.02);
  expect(Math.min(...turns)).toBeLessThan(-0.005);
  const settled = at(HIT_AT + 700);
  expect(settled?.angle).toBe(Math.fround(rock.angle));
  expect(settled?.squash).toBe(0);

  setMotionPreference(false);
  builder.queueRockHit(rock, leftFace(rock), HIT_AT + 1000);
  for (const ms of [0, 20, 40, 60]) {
    const still = at(HIT_AT + 1000 + ms);
    expect(still?.angle).toBe(Math.fround(rock.angle));
    expect(still?.squash).toBe(0);
  }
  expect(at(HIT_AT + 1016)?.flash).toBeGreaterThan(0.6);
});

test('a rock knocked by another rock flashes and wobbles while rocks out of reach stay still', () => {
  const builder = new SceneBuilder();
  const knocked = deposit('rubble', 'knocked');
  const bystander = deposit('rubble', 'bystander');
  bystander.position = { x: 400, y: 0 };
  const knock: ImpactEvent = {
    position: { x: knocked.position.x + knocked.r, y: 0 },
    normal: { x: 1, y: 0 },
    impulse: 120,
    speed: 0.9,
    kinds: ['rock', 'rock'],
  };
  const hull: ImpactEvent = { ...knock, position: { x: 400 - 30, y: 0 }, kinds: ['ship', 'ship'] };
  builder.queueRockImpacts([knock, hull]);
  const rows = rockRows(
    buildTestScene(observer(), { roids: [knocked, bystander], builder, nowMs: HIT_AT }).frame
  );
  expect(rows[0]?.flash).toBeGreaterThan(0.3);
  expect(rows[0]?.squash).toBeGreaterThan(0);
  expect(rows[1]).toMatchObject({ flash: 0, squash: 0, angle: Math.fround(bystander.angle) });
});

test('each hit a metal deposit survives opens more glowing seams across its facets', () => {
  const rock = deposit('metal', 'seamed', 40);
  rock.maxHealth = 90;
  const strokes = [90, 60, 30].map((health) => {
    rock.health = health;
    return paintRocks(buildTestScene(observer(), { roids: [rock] }).frame).strokeWidths;
  });
  // Seams are drawn wider than the edge light of the healthy rock.
  const edgeWidth = Math.max(...(strokes[0] ?? []));
  const seams = strokes.map((widths) => widths.filter((width) => width > edgeWidth * 1.5).length);
  expect(seams[0]).toBe(0);
  expect(seams[1]).toBeGreaterThan(0);
  expect(seams[2]).toBeGreaterThan(seams[1] ?? 0);
});

test('every mineral draws its own surface: glassy ice, metallic gold, matte rubble, glowing crystal', () => {
  const materials = [undefined, 'ice', 'metal', 'rubble', 'crystal'] as const;
  const rocks = materials.map((material, i) => {
    const rock = deposit(material, `mineral-${i}`);
    rock.position = { x: -300 + i * 150, y: 0 };
    return rock;
  });
  const rows = rockRows(buildTestScene(observer(), { roids: rocks }).frame);
  expect(new Set(rows.map((row) => row.mineral)).size).toBe(materials.length);
  expect(new Set(rows.map((row) => row.identity.join())).size).toBe(materials.length);
  const [plain, ice, metal, rubble, crystal] = rows;
  // Rubble is the matte one; glassy ice shines brightest, metal close behind.
  const gloss = rows.map((row) => row.gloss);
  expect(rubble?.gloss).toBe(Math.min(...gloss));
  expect(ice?.gloss).toBe(Math.max(...gloss));
  expect(metal?.gloss).toBeGreaterThan(Math.max(plain?.gloss ?? 0, crystal?.gloss ?? 0));
  // Ice and crystal carry light inside them; ore and rubble do not.
  expect(ice?.glow).toBeGreaterThan(0);
  expect(crystal?.glow).toBeGreaterThan(ice?.glow ?? 0);
  expect(metal?.glow).toBe(0);
  expect(rubble?.glow).toBe(0);
  expect(plain?.glow).toBe(0);
});

test('the playfield flashes the rock a server hit names on the frame after it arrives', () => {
  const network = ConnectionManager.getInstance();
  PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
  vi.stubGlobal('Path2D', TestPath2D);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(HIT_AT);
  restoreViewport = setWindowViewport(800, 600);
  const canvas = document.createElement('canvas');
  canvas.id = 'gameCanvas';
  document.body.append(canvas);
  canvasManager.initialize(canvas);
  const begin = vi.spyOn(canvasManager, 'beginScene');
  const pilot = observer();
  const belt = new RoidBelt();
  const rock = deposit('crystal');
  belt.add(rock);

  presentRockHit(rock, leftFace(rock));
  clock.mockReturnValue(HIT_AT + 16);
  drawGame(pilot, belt, [pilot]);

  const frame = begin.mock.results.at(-1)?.value as SceneFrame | null | undefined;
  if (!frame) {
    throw new Error('The playfield opened no scene frame');
  }
  expect(rockRows(frame)[0]?.flash).toBeGreaterThan(0.6);
});

test('size reads as mass: a rubble pebble keeps a few chunky facets and a boulder cuts the finest', () => {
  const sizes = [12, 25, 40, 70];
  const rocks = sizes.map((radius, i) => {
    const rock = new Roid(asteroidRow({ x: -300 + i * 180, y: 0 }, radius, `rubble-${radius}`));
    rock.material = 'rubble';
    rock.offsets = [...MATERIAL_OUTLINES.rubble];
    rock.vertices = rock.offsets.length;
    return rock;
  });
  const rows = rockRows(buildTestScene(observer(), { roids: rocks }).frame);
  expect(rows.map((row) => [row.size, row.vertices])).toEqual([
    [12, 6],
    [25, 10],
    [40, 16],
    [70, 16],
  ]);
  // Every size still peaks exactly at its hit radius.
  expect(rows.every((row) => Math.max(...row.offsets) === 1)).toBe(true);
});

test('in a busy field each mineral reads by color alone: blue ice, gold metal, orange rubble, violet crystal', () => {
  const materials = ['ice', 'metal', 'rubble', 'crystal'] as const;
  const hue = (material: (typeof materials)[number]) => {
    const rock = deposit(material, `hue-${material}`, 36);
    rock.offsets = [...MATERIAL_OUTLINES[material]];
    rock.vertices = rock.offsets.length;
    const painted = paintRocks(buildTestScene(observer(), { roids: [rock] }).frame);
    const mean = (channel: 0 | 1 | 2) =>
      painted.facets.reduce((total, facet) => total + facet.rgb[channel], 0) /
      painted.facets.length;
    const [r, g, b] = [mean(0), mean(1), mean(2)];
    return { r, g, b };
  };
  const ice = hue('ice');
  const metal = hue('metal');
  const rubble = hue('rubble');
  const crystal = hue('crystal');
  // Ice leans blue, so it never reads as the teal local pilot (whose green leads its blue).
  expect(ice.b).toBeGreaterThan(ice.g * 1.12);
  expect(ice.g).toBeGreaterThan(ice.r * 1.5);
  // Gold and orange are both warm; gold keeps far more green than burnt orange.
  expect(metal.r).toBeGreaterThan(metal.b * 2.5);
  expect(rubble.r).toBeGreaterThan(rubble.b * 2.5);
  expect(metal.g / metal.r).toBeGreaterThan(rubble.g / rubble.r + 0.15);
  // Crystal is violet: blue leads, red over green.
  expect(crystal.b).toBeGreaterThan(crystal.r);
  expect(crystal.r).toBeGreaterThan(crystal.g * 1.2);
});
