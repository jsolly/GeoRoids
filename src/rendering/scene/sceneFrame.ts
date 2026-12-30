/**
 * The draw list one frame submits. Scene builders fill preallocated typed rows;
 * the WebGL2 backend uploads them as instance buffers and the Canvas 2D twin
 * paints the same rows. Nothing here allocates per frame.
 */

import type { ContourSegment } from '../../physics/terrain/contourSegments';
import type { ContourLevel } from '../../physics/terrain/contours';
import { BURST_LIGHT_ROW, BURST_LIGHTS } from './burstLights';
import {
  type ContourFocus,
  FAR_CALM,
  type FarCalm,
  FLOOR_LIGHT,
  FLOOR_LIGHT_ROW,
  type FloorRelief,
} from './floorLook';
import { HEADLIGHT, HEADLIGHT_ROW } from './headlights';
import type { MeshEntry } from './meshes';
import { ParticleRing } from './particles';
import type { Turn, Vec3 } from './rockBodies';
import type { Rgb } from './shading';
import type { ShipHull } from './shipHulls';

export type ContourLayer = {
  index: number;
  segments: readonly ContourSegment[];
  /** The level's connected lines, by the `rail` its segments name. */
  rails: ContourLevel['rails'];
};

/** x, y, scale, angle | base, count, lift, draw height | r, g, b, gloss | albedo, flash, glow, alpha */
export const MESH_ROW = 16;
/**
 * Crew hulls a frame can hold. The WebGL2 backend draws each one into its own supersampled
 * tile (`heroHulls.ts`), whatever scale the quality governor renders the rest of the scene at.
 */
export const HULL_SLOTS = 16;

/** One crew hull: how it stands and what is happening to it. */
export interface HullRow {
  hull: ShipHull;
  x: number;
  y: number;
  /** World units per model unit. */
  scale: number;
  angle: number;
  bank: number;
  /** How far across, in model units, the tip of a Hauler's boom has swung out of line. */
  sway: number;
  /** How far across, in model units, its main nozzles have swung, and 0..1 how far a shot has driven its barrels back. */
  gimbal: number;
  recoil: number;
  /** 0..1: how bright its two strobes burn this instant. */
  beacon: number;
  /** World radius the finished hull is drawn to, its hit radius. */
  radius: number;
  /** World radius that holds all of it, a deploying hull's far-flung pieces too. */
  reach: number;
  /** A deploying hull: its pieces are this many model units out and close as it falls to 0. */
  spread: number;
  /** The pilot's own colour: the hull's enamel, its engines' light, its trail and shots. */
  identity: Readonly<Rgb>;
  /** 0..1 thrust: how much the engine bells light the plating round them. */
  engine: number;
  /** 0..1 how hard they burn, on the floor behind them. */
  fire: number;
  /** 0..1 how hot the bells are: an idling engine shows a low flame in the pilot's colour. */
  heat: number;
  /** 0..1 light a shot just fired throws back on the nose. */
  muzzle: number;
  /** 0..1 hit flash, and the world angle from the hull's centre toward the blow: that side flares. */
  flash: number;
  struck: number;
  /** 0..1 lost health, burnt into the plating, and the bearing of the last blow in the hull's own axes. */
  damage: number;
  wound: number;
  /** How full the cargo hold is, 0..1, and its crates' glow: 1, pulsing while the hold is full. */
  cargo: number;
  cargoLamp: number;
  /** 0..1 running lights. */
  glow: number;
  /** Whether the pilot on this screen flies it. */
  own: boolean;
  /** Which wing marking the pilot flies (`PILOT_MARKS`); -1 is none. */
  mark: number;
  /** The one bar of light over parts just fitted: 0..1 of its way along the hull; 0 is none. */
  glint: number;
  /** Which parts take it: a bit for each place in `hullParts`. */
  glintOn: number;
}

/** How far one hull lies over another, 0 to 1: none until they may touch, whole from half way in. */
export function crossingOf(a: HullRow, b: HullRow): number {
  const apart = Math.hypot(a.x - b.x, a.y - b.y) / (a.reach + b.reach);
  return Math.min(1, Math.max(0, 2 - 2 * apart));
}

/**
 * x, y, size, lift | form row (`rockForms`), seed, flash, alpha |
 * hit x, y, z (view axes, on the surface), unused | mineral, core glow, damage, heat (under
 * zero: harmless litter, that much dimmer and with no shadow) |
 * struck x, y, z (first blow, body axes), scorch | turn x, y, z, w (body to view).
 */
export const ROCK_ROW = 24;
/**
 * ax, ay, bx, by | halfWidth, glow, r, g | b, alpha, occlusion, 0. The GL contour rows use the
 * last two for the distance along the rail and the level and rail (`contourRowKey`).
 */
export const LINE_ROW = 12;
/** One ribbon vertex: x, y, across (-1..1 over the width), heat | r, g, b, alpha | along, churn, grounded. */
export const RIBBON_VERTEX = 11;
/** A ribbon segment is two triangles. */
export const RIBBON_SEGMENT_VERTICES = 6;

/** One swell of the floor's surge: its start x, y and end x, y | light r, g, b, radius | height at start and end, light at start and end. */
export const SURGE_ROW = 12;

export interface SceneCapacity {
  meshes: number;
  rocks: number;
  /** Floor lines (stars, conduits, the boundary, legs) draw under every body. */
  floorLines: number;
  /** Air lines (shots, cables) draw over bodies at effect height. */
  lines: number;
  /** Additive light ribbons (engine exhaust) at effect height, in segments. */
  ribbonSegments: number;
  /** Swells of the floor's surge (`floorSurge.ts`). */
  surges: number;
  /** Pushes of the floor's heave (`floorHeave.ts`). */
  heaves: number;
  particles: number;
}

export interface SceneView {
  /** World point at the screen center. */
  centerX: number;
  centerY: number;
  zoom: number;
  /** CSS viewport size. */
  width: number;
  height: number;
}

/** Rows a frame had no room for, by kind. Any non-zero count is a capacity bug. */
export interface SceneDroppedRows {
  meshes: number;
  hulls: number;
  rocks: number;
  lines: number;
  ribbons: number;
  surges: number;
  heaves: number;
}

/**
 * Rows held back for the crew: until their turn (`openCrewRoom`) nothing else may fill them, so a
 * crowded field never costs a pilot their hull, exhaust, muzzle flash or shots.
 */
const CREW_ROOM = { meshes: 24, lines: 512, ribbonSegments: 3072 } as const;
const NO_ROOM = { meshes: 0, lines: 0, ribbonSegments: 0 } as const;

export class SceneFrame {
  readonly meshes: Float32Array;
  readonly rocks: Float32Array;
  readonly floorLines: Float32Array;
  readonly lines: Float32Array;
  readonly ribbons: Float32Array;
  readonly surges: Float32Array;
  readonly heaves: Float32Array;
  meshCount = 0;
  /** The crew's hulls, the first on top. */
  readonly hulls: HullRow[] = [];
  rockCount = 0;
  floorLineCount = 0;
  lineCount = 0;
  ribbonSegmentCount = 0;
  surgeCount = 0;
  heaveCount = 0;
  readonly particles: ParticleRing;
  readonly view: SceneView = { centerX: 0, centerY: 0, zoom: 1, width: 1, height: 1 };
  /** Effects-clock seconds; particles are evaluated at this time. */
  time = 0;
  /** The pilot's own hull: no burst's glow washes over it. Its radius is 0 while there is none. */
  readonly ownHull = { x: 0, y: 0, radius: 0 };
  /** Whether the renderer holds the film fireballs are played from; without it a blast is made of puffs. */
  filmed = false;
  contours: readonly ContourLayer[] = [];
  /** The relief under the visible contours (shaded by `shadeRelief`), or plain void when null. */
  floor: FloorRelief | null = null;
  /** How far the light over the flats has drifted (`sheenDrift`), in turns of its two tiles. */
  readonly sheenDrift: [number, number] = [0, 0];
  /** How far its contours step back away from the crew. */
  readonly calm: FarCalm = {
    crowd: 0,
    zoom: 1,
    ships: new Float32Array(FAR_CALM.ships * 2),
    count: 0,
  };
  /** How far the slow light along the index lines has run (`idleRun`), in waves. */
  idleRun = 0;
  /**
   * The one building whose shadow falls over whole terraces (Town Square's deck): its middle and
   * radius, and the height of the ground it stands on. `radius` 0: none in view.
   */
  readonly cast = { x: 0, y: 0, radius: 0, ground: 0 };
  /** Floor lights (`FLOOR_LIGHT_ROW` floats each): ships, rocks and hearths lighting the ground. */
  readonly floorLights = new Float32Array(FLOOR_LIGHT.capacity * FLOOR_LIGHT_ROW);
  floorLightCount = 0;
  /** How many of those, the last rows, are flashes. */
  floorFlashCount = 0;
  /** Burst lights (`BURST_LIGHT_ROW` floats each): impacts lighting the bodies round them. */
  readonly burstLights = new Float32Array(BURST_LIGHTS * BURST_LIGHT_ROW);
  burstLightCount = 0;
  /** Headlight beams (`HEADLIGHT_ROW` floats each) on the floor, under every body. */
  readonly headlights = new Float32Array(HEADLIGHT.capacity * HEADLIGHT_ROW);
  headlightCount = 0;
  /** Contour lock: the rail that brightens, and how its light runs along it. */
  readonly contourFocus: ContourFocus = {
    level: 0,
    rail: 0,
    along: 0,
    loop: 0,
    length: 0,
    way: 1,
    strength: 0,
    ahead: 1,
    behind: 1,
    dark: 0,
    darkShare: 0,
    color: [0, 0, 0],
    pulseReach: 0,
    pulseStrength: 0,
    pulseBack: 1,
    contact: 0,
    flowAt: 0,
    flowStrength: 0,
    hush: 0,
    blocked: 0,
  };
  droppedMeshes = 0;
  droppedHulls = 0;
  droppedRocks = 0;
  droppedLines = 0;
  droppedRibbons = 0;
  droppedSurges = 0;
  droppedHeaves = 0;
  /** Rows not yet open to what is being drawn. */
  held: Readonly<Record<keyof typeof CREW_ROOM, number>> = CREW_ROOM;

  constructor(readonly capacity: SceneCapacity) {
    this.meshes = new Float32Array(capacity.meshes * MESH_ROW);
    this.rocks = new Float32Array(capacity.rocks * ROCK_ROW);
    this.floorLines = new Float32Array(capacity.floorLines * LINE_ROW);
    this.lines = new Float32Array(capacity.lines * LINE_ROW);
    this.ribbons = new Float32Array(
      capacity.ribbonSegments * RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX
    );
    this.surges = new Float32Array(capacity.surges * SURGE_ROW);
    this.heaves = new Float32Array(capacity.heaves * SURGE_ROW);
    this.particles = new ParticleRing(capacity.particles);
  }

  begin(view: SceneView, time: number): void {
    this.held = CREW_ROOM;
    this.meshCount = 0;
    this.hulls.length = 0;
    this.ownHull.radius = 0;
    this.droppedHulls = 0;
    this.rockCount = 0;
    this.floorLineCount = 0;
    this.lineCount = 0;
    this.floorLightCount = 0;
    this.floorFlashCount = 0;
    this.burstLightCount = 0;
    this.headlightCount = 0;
    this.ribbonSegmentCount = 0;
    this.surgeCount = 0;
    this.heaveCount = 0;
    this.droppedMeshes = 0;
    this.droppedRocks = 0;
    this.droppedLines = 0;
    this.droppedRibbons = 0;
    this.droppedSurges = 0;
    this.droppedHeaves = 0;
    this.view.centerX = view.centerX;
    this.view.centerY = view.centerY;
    this.view.zoom = view.zoom;
    this.view.width = view.width;
    this.view.height = view.height;
    this.time = time;
    this.contourFocus.strength = 0;
    this.contourFocus.pulseStrength = 0;
    this.contourFocus.flowStrength = 0;
    this.contourFocus.hush = 0;
    this.cast.radius = 0;
    this.contourFocus.blocked = 0;
    this.contourFocus.contact = 0;
    this.particles.retire(time);
  }

  /** From here on the crew is drawn: give them the rows held back for them. */
  openCrewRoom(): void {
    this.held = NO_ROOM;
  }

  /** Half extent of the visible world rectangle, padded by `pad` world units. */
  isVisible(x: number, y: number, radius: number): boolean {
    const halfWidth = this.view.width / (2 * this.view.zoom) + radius;
    const halfHeight = this.view.height / (2 * this.view.zoom) + radius;
    return (
      Math.abs(x - this.view.centerX) <= halfWidth && Math.abs(y - this.view.centerY) <= halfHeight
    );
  }
}

interface MeshLook {
  identity: Readonly<Rgb>;
  gloss: number;
  albedo: number;
  flash?: number;
  /** World angle from a crew hull's centre toward the blow that lit `flash`: only that side flares. */
  struck?: number;
  glow?: number;
  alpha?: number;
  /** Height above the floor, in units of the instance scale; offsets the drop shadow. */
  lift?: number;
  /** Extra draw height in world units; the local ship uses it to stay above every effect. */
  depthBias?: number;
}

/** Add one lit model whose farthest solid point lands on radius `scale`. */
export function pushMesh(
  frame: SceneFrame,
  mesh: MeshEntry,
  x: number,
  y: number,
  scale: number,
  angle: number,
  look: MeshLook
): void {
  if (frame.meshCount >= frame.capacity.meshes - frame.held.meshes) {
    frame.droppedMeshes += 1;
    return;
  }
  const o = frame.meshCount * MESH_ROW;
  const d = frame.meshes;
  d[o] = x;
  d[o + 1] = y;
  d[o + 2] = scale;
  d[o + 3] = angle;
  d[o + 4] = mesh.base;
  d[o + 5] = mesh.count;
  d[o + 6] = look.lift ?? 0.3;
  d[o + 7] = look.depthBias ?? 0;
  d[o + 8] = look.identity[0];
  d[o + 9] = look.identity[1];
  d[o + 10] = look.identity[2];
  d[o + 11] = look.gloss;
  d[o + 12] = look.albedo;
  d[o + 13] = look.flash ?? 0;
  d[o + 14] = look.glow ?? 1;
  d[o + 15] = look.alpha ?? 1;
  frame.meshCount += 1;
}

/** Add one crew hull; the first added is drawn on top. */
export function pushHull(frame: SceneFrame, row: HullRow): void {
  if (frame.hulls.length >= HULL_SLOTS) {
    frame.droppedHulls += 1;
    return;
  }
  frame.hulls.push(row);
}

interface RockLook {
  /** Row of the rock's cut form in `rockForms`. */
  form: number;
  /** `ROCK_MINERAL` id: picks the surface both backends light it with. */
  mineral: number;
  seed: number;
  /** Core light at the root, breathing. */
  glow?: number;
  alpha?: number;
  lift?: number;
  /** 0..1 lost health: dims faces, opens seams and cracks. */
  damage?: number;
  /** 0..1: every seam blazes, for a rock about to give, a shard just thrown, a fragment just born. */
  heat?: number;
  /** 0..1 hit flash on the face struck at `hit`, a point of the surface in view axes (unit radius). */
  flash?: number;
  hit?: Readonly<Vec3>;
  /** 1..0 as the pit of a bolt cools; under zero, the dark dent of a knock. */
  scorch?: number;
  /** Body direction of the first blow: cracks spread from there (omitted: a seeded fault). */
  struck?: Readonly<Vec3>;
}

/** Add one rock (or splinter) whose farthest point lies `size` from its centre. */
export function pushRock(
  frame: SceneFrame,
  x: number,
  y: number,
  size: number,
  turn: Readonly<Turn>,
  look: RockLook
): void {
  if (frame.rockCount >= frame.capacity.rocks) {
    frame.droppedRocks += 1;
    return;
  }
  const o = frame.rockCount * ROCK_ROW;
  const d = frame.rocks;
  d[o] = x;
  d[o + 1] = y;
  d[o + 2] = size;
  d[o + 3] = look.lift ?? 0.25;
  d[o + 4] = look.form;
  d[o + 5] = look.seed;
  d[o + 6] = look.flash ?? 0;
  d[o + 7] = look.alpha ?? 1;
  d[o + 8] = look.hit?.[0] ?? 0.9;
  d[o + 9] = look.hit?.[1] ?? 0;
  d[o + 10] = look.hit?.[2] ?? 0;
  d[o + 11] = 0;
  d[o + 12] = look.mineral;
  d[o + 13] = look.glow ?? 0;
  d[o + 14] = look.damage ?? 0;
  d[o + 15] = look.heat ?? 0;
  d[o + 16] = look.struck?.[0] ?? 0;
  d[o + 17] = look.struck?.[1] ?? 0;
  d[o + 18] = look.struck?.[2] ?? 0;
  d[o + 19] = look.scorch ?? 0;
  d.set(turn, o + 20);
  frame.rockCount += 1;
}

/** Light every body within `reach` of (x, y) this frame, on the faces turned toward it. */
export function pushBurstLight(
  frame: SceneFrame,
  x: number,
  y: number,
  reach: number,
  intensity: number,
  color: Readonly<Rgb>
): void {
  if (!(intensity > 0) || !frame.isVisible(x, y, reach)) {
    return;
  }
  const rows = frame.burstLights;
  let slot = frame.burstLightCount;
  if (slot >= BURST_LIGHTS) {
    slot = weakestLight(rows, 0, BURST_LIGHTS, BURST_LIGHT_ROW, intensity * reach * reach);
    if (slot < 0) {
      return;
    }
  } else {
    frame.burstLightCount += 1;
  }
  const o = slot * BURST_LIGHT_ROW;
  rows[o] = x;
  rows[o + 1] = y;
  rows[o + 2] = reach;
  rows[o + 3] = intensity;
  rows[o + 4] = color[0];
  rows[o + 5] = color[1];
  rows[o + 6] = color[2];
}

/** Index of the weakest light row in `from`..`to` (reach at +2, intensity at +3) under `weight`, or -1. */
function weakestLight(
  rows: Float32Array,
  from: number,
  to: number,
  stride: number,
  weight: number
): number {
  let weakest = weight;
  let slot = -1;
  for (let i = from; i < to; i++) {
    const reach = rows[i * stride + 2] as number;
    const other = (rows[i * stride + 3] as number) * reach * reach;
    if (other < weakest) {
      weakest = other;
      slot = i;
    }
  }
  return slot;
}

export interface LineLook {
  color: Readonly<Rgb>;
  /** Half the solid core width, in world units. */
  halfWidth: number;
  /** Glow falloff radius, in world units. */
  glow: number;
  alpha: number;
  /** 1: the core hides what is below it; 0: purely additive light. */
  occlusion: number;
}

type LineLayer = 'floor' | 'air';

/** Add one capsule segment from (ax, ay) to (bx, by). */
export function pushLine(
  frame: SceneFrame,
  layer: LineLayer,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  look: LineLook
): void {
  const floor = layer === 'floor';
  const count = floor ? frame.floorLineCount : frame.lineCount;
  if (count >= (floor ? frame.capacity.floorLines : frame.capacity.lines - frame.held.lines)) {
    frame.droppedLines += 1;
    return;
  }
  const o = count * LINE_ROW;
  const d = floor ? frame.floorLines : frame.lines;
  d[o] = ax;
  d[o + 1] = ay;
  d[o + 2] = bx;
  d[o + 3] = by;
  d[o + 4] = look.halfWidth;
  d[o + 5] = look.glow;
  d[o + 6] = look.color[0];
  d[o + 7] = look.color[1];
  d[o + 8] = look.color[2];
  d[o + 9] = look.alpha;
  d[o + 10] = look.occlusion;
  d[o + 11] = 0;
  if (floor) {
    frame.floorLineCount += 1;
  } else {
    frame.lineCount += 1;
  }
}

interface FloorLightLook {
  color: Readonly<Rgb>;
  /** World radius the light reaches on the floor. */
  reach: number;
  intensity: number;
  /** How a body presses the ground round it down; none for pure light. */
  shade?: FloorShade;
  /** How many times the usual light it throws on the ground, against the ink (1). */
  pool?: number;
}

/** A body's soft shade on the ground: how far across it is (world units) and how dark at its middle, 0..1. */
export interface FloorShade {
  radius: number;
  depth: number;
}

/**
 * Add one floor light at (x, y). Lights out of view are skipped; when its slots
 * are full, the new light replaces the weakest (by intensity × reach²) if it is stronger.
 * A `flash` has slots of its own after every steady light, so push flashes last:
 * a blow must never put out the light and shadow of a rock across the screen.
 */
export function pushFloorLight(
  frame: SceneFrame,
  x: number,
  y: number,
  look: FloorLightLook,
  flash = false
): void {
  if (!(look.reach > 0) || !(look.intensity > 0) || !frame.isVisible(x, y, look.reach)) {
    return;
  }
  const rows = frame.floorLights;
  const weight = look.intensity * look.reach * look.reach;
  const count = frame.floorLightCount;
  let slot = count;
  if (count >= (flash ? FLOOR_LIGHT.capacity : FLOOR_LIGHT.steady)) {
    const from = flash ? count - frame.floorFlashCount : 0;
    slot = weakestLight(rows, from, count, FLOOR_LIGHT_ROW, weight);
    if (slot < 0) {
      return;
    }
  } else {
    frame.floorLightCount += 1;
    frame.floorFlashCount += flash ? 1 : 0;
  }
  const o = slot * FLOOR_LIGHT_ROW;
  rows[o] = x;
  rows[o + 1] = y;
  rows[o + 2] = look.reach;
  rows[o + 3] = look.intensity;
  rows[o + 4] = look.color[0];
  rows[o + 5] = look.color[1];
  rows[o + 6] = look.color[2];
  rows[o + 7] = look.shade?.radius ?? 0;
  rows[o + 8] = look.shade?.depth ?? 0;
  rows[o + 9] = look.pool ?? 1;
}

/** Where a swell's gaussian ends, in radii from its middle line. */
export const SURGE_EDGE = 2.2;

/**
 * Add one swell of the floor's surge, a ridge from (`fromX`, `fromY`) to (`toX`, `toY`), two
 * different points: ground `height` world units up along its middle, falling off as a
 * gaussian of `radius`, lit `light` strong in `color`. Height and light run evenly from their
 * values at the start to those at the end, so ridges laid end to end add up to one without a seam;
 * one shorter than its radius alone is lower than `height`.
 * Swells out of view are skipped.
 */
export function pushSurge(
  frame: SceneFrame,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  radius: number,
  height: number,
  color: Readonly<Rgb>,
  light: number,
  fromHeight = height,
  fromLight = light
): void {
  const reach = radius * SURGE_EDGE + Math.hypot(toX - fromX, toY - fromY) / 2;
  if (!frame.isVisible((fromX + toX) / 2, (fromY + toY) / 2, reach)) {
    return;
  }
  if (frame.surgeCount >= frame.capacity.surges) {
    frame.droppedSurges += 1;
    return;
  }
  const o = frame.surgeCount * SURGE_ROW;
  const d = frame.surges;
  d[o] = fromX;
  d[o + 1] = fromY;
  d[o + 2] = toX;
  d[o + 3] = toY;
  d[o + 4] = color[0];
  d[o + 5] = color[1];
  d[o + 6] = color[2];
  d[o + 7] = radius;
  d[o + 8] = fromHeight;
  d[o + 9] = height;
  d[o + 10] = fromLight;
  d[o + 11] = light;
  frame.surgeCount += 1;
}

/**
 * Add one push of the floor's heave: the ground along the line from (`fromX`, `fromY`) to (`toX`,
 * `toY`), dying out over `radius` to either side, is shoved by the first push at its start and
 * the second at its end (world units). A row is a swell's, drawn by the same shader into a field of
 * its own: the push along x is its height, and along y the green of its light.
 */
export function pushHeave(
  frame: SceneFrame,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  radius: number,
  fromPushX: number,
  fromPushY: number,
  toPushX: number,
  toPushY: number
): void {
  const reach = radius * SURGE_EDGE + Math.hypot(toX - fromX, toY - fromY) / 2;
  if (!frame.isVisible((fromX + toX) / 2, (fromY + toY) / 2, reach)) {
    return;
  }
  if (frame.heaveCount >= frame.capacity.heaves) {
    frame.droppedHeaves += 1;
    return;
  }
  const o = frame.heaveCount * SURGE_ROW;
  const d = frame.heaves;
  d[o] = fromX;
  d[o + 1] = fromY;
  d[o + 2] = toX;
  d[o + 3] = toY;
  d[o + 4] = 0;
  d[o + 5] = 1;
  d[o + 6] = 0;
  d[o + 7] = radius;
  d[o + 8] = fromPushX;
  d[o + 9] = toPushX;
  d[o + 10] = fromPushY;
  d[o + 11] = toPushY;
  frame.heaveCount += 1;
}

/** Glow strength relative to the core for every line but the contours. */
export const LINE_GLOW_ALPHA = 0.22;

/**
 * How a ribbon's light falls across its width; the GL fragment and the Canvas 2D
 * twin both read it. The core is a hot streak down the middle in the ribbon's own hue at full
 * strength; only above `whiteFrom` does its heat turn it white.
 */
export const RIBBON_LOOK = {
  hazeFalloff: 1.9,
  hazeGain: 1.3,
  /** The core narrows from `hotFalloff` at full heat to `coreFalloff` as it cools. */
  coreFalloff: 16,
  hotFalloff: 9,
  /** Share of the width, squared, over which a hot core's body ends, and the haze it gives up. */
  bodyFrom: 0.08,
  bodyTo: 0.24,
  hotHazeLost: 0.45,
  coreGain: 1.9,
  core: [1, 0.96, 0.86] as Rgb,
  whiteFrom: 0.4,
  /** How bright a churning ribbon's thickest gas is, against the same light spread evenly. */
  billowGain: 1.45,
  /** What is left of it between two billows: thin gas, never a hole. */
  billowFloor: 0.3,
} as const;

/** One cross-section of a light ribbon. */
export interface RibbonKnot {
  x: number;
  y: number;
  /** Unit left normal of the ribbon's path here; neighbouring segments share it, so joints close. */
  nx: number;
  ny: number;
  halfWidth: number;
  /** 0..1: how much of the white-hot core shows at the centre. */
  heat: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  /** Where this gas is along its stream, in billows; it keeps the number as it drifts. */
  along: number;
  /** 0..1: how far the gas has broken up into billows. */
  churn: number;
  /** 1 for light that lies on the ground and moves with it (`movedGround.ts`), 0 in the air. */
  grounded: 0 | 1;
}

export function ribbonKnot(grounded: 0 | 1 = 0): RibbonKnot {
  return {
    x: 0,
    y: 0,
    nx: 0,
    ny: 1,
    halfWidth: 0,
    heat: 0,
    r: 0,
    g: 0,
    b: 0,
    alpha: 0,
    along: 0,
    churn: 0,
    grounded,
  };
}

function writeRibbonVertex(
  d: Float32Array,
  o: number,
  k: RibbonKnot,
  side: number,
  x: number,
  y: number
): void {
  d[o] = x;
  d[o + 1] = y;
  d[o + 2] = side;
  d[o + 3] = k.heat;
  d[o + 4] = k.r;
  d[o + 5] = k.g;
  d[o + 6] = k.b;
  d[o + 7] = k.alpha;
  d[o + 8] = k.along;
  d[o + 9] = k.churn;
  d[o + 10] = k.grounded;
}

/**
 * Add one additive ribbon segment between two knots. A ribbon is a run of
 * segments that share their knots, so it is continuous however hard its path bends.
 * On the inside of a bend tighter than the ribbon is wide an edge would run backwards and
 * fold the segment over itself; it pinches to a point there instead.
 */
export function pushRibbonSegment(frame: SceneFrame, a: RibbonKnot, b: RibbonKnot): void {
  if (frame.ribbonSegmentCount >= frame.capacity.ribbonSegments - frame.held.ribbonSegments) {
    frame.droppedRibbons += 1;
    return;
  }
  const d = frame.ribbons;
  const o = frame.ribbonSegmentCount * RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX;
  for (let side = -1; side <= 1; side += 2) {
    let ax = a.x + a.nx * a.halfWidth * side;
    let ay = a.y + a.ny * a.halfWidth * side;
    let bx = b.x + b.nx * b.halfWidth * side;
    let by = b.y + b.ny * b.halfWidth * side;
    if ((bx - ax) * (b.x - a.x) + (by - ay) * (b.y - a.y) < 0) {
      ax = (ax + bx) / 2;
      ay = (ay + by) / 2;
      bx = ax;
      by = ay;
    }
    // The corners in draw order: a right, a left, b left | a right, b left, b right.
    if (side < 0) {
      writeRibbonVertex(d, o, a, side, ax, ay);
      writeRibbonVertex(d, o + RIBBON_VERTEX * 3, a, side, ax, ay);
      writeRibbonVertex(d, o + RIBBON_VERTEX * 5, b, side, bx, by);
    } else {
      writeRibbonVertex(d, o + RIBBON_VERTEX, a, side, ax, ay);
      writeRibbonVertex(d, o + RIBBON_VERTEX * 2, b, side, bx, by);
      writeRibbonVertex(d, o + RIBBON_VERTEX * 4, b, side, bx, by);
    }
  }
  frame.ribbonSegmentCount += 1;
}

/** A ribbon curve is cut so that no joint turns more than this (radians), into at most `cuts`. */
const RIBBON_CURVE = { jointTurn: 0.09, cuts: 8 } as const;

const curveFrom = ribbonKnot();
const curveTo = ribbonKnot();

/**
 * Add the ribbon between two knots as a curve that leaves and arrives square to their normals.
 * Knots evenly spaced along a path lie far apart on a lane sweeping round the outside of its
 * bend, where straight segments would show their corners.
 */
export function pushRibbonCurve(frame: SceneFrame, a: RibbonKnot, b: RibbonKnot): void {
  const turn = Math.atan2(a.nx * b.ny - a.ny * b.nx, a.nx * b.nx + a.ny * b.ny);
  const cuts = Math.min(RIBBON_CURVE.cuts, Math.ceil(Math.abs(turn) / RIBBON_CURVE.jointTurn));
  if (cuts <= 1) {
    pushRibbonSegment(frame, a, b);
    return;
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // The way along the ribbon is square to its normals, and the length of the end tangents is
  // the one that turns the curve into a circular arc.
  const way = a.ny * dx - a.nx * dy < 0 ? -1 : 1;
  const pull = ((2 * Math.hypot(dx, dy)) / (1 + Math.cos(turn / 2))) * way;
  Object.assign(curveFrom, a);
  for (let cut = 1; cut <= cuts; cut++) {
    const t = cut / cuts;
    const t2 = t * t;
    const t3 = t2 * t;
    const along = 3 * t2 - 2 * t3;
    const leave = (t3 - 2 * t2 + t) * pull;
    const arrive = (t3 - t2) * pull;
    const cos = Math.cos(turn * t);
    const sin = Math.sin(turn * t);
    curveTo.x = a.x + dx * along + a.ny * leave + b.ny * arrive;
    curveTo.y = a.y + dy * along - a.nx * leave - b.nx * arrive;
    curveTo.nx = a.nx * cos - a.ny * sin;
    curveTo.ny = a.nx * sin + a.ny * cos;
    curveTo.halfWidth = a.halfWidth + (b.halfWidth - a.halfWidth) * t;
    curveTo.heat = a.heat + (b.heat - a.heat) * t;
    curveTo.r = a.r + (b.r - a.r) * t;
    curveTo.g = a.g + (b.g - a.g) * t;
    curveTo.b = a.b + (b.b - a.b) * t;
    curveTo.alpha = a.alpha + (b.alpha - a.alpha) * t;
    curveTo.along = a.along + (b.along - a.along) * t;
    curveTo.churn = a.churn + (b.churn - a.churn) * t;
    curveTo.grounded = a.grounded;
    pushRibbonSegment(frame, curveFrom, curveTo);
    Object.assign(curveFrom, curveTo);
  }
}
