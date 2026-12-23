/**
 * The draw list one frame submits. Scene builders fill preallocated typed rows;
 * the WebGL2 backend uploads them as instance buffers and the Canvas 2D twin
 * paints the same rows. Nothing here allocates per frame.
 */

import type { ContourLevel } from '../../physics/terrain/contours';
import { type ContourFocus, FLOOR_LIGHT, FLOOR_LIGHT_ROW, type FloorRelief } from './floorLook';
import type { MeshEntry } from './meshes';
import { bankedReach } from './meshPlacement';
import { ParticleRing } from './particles';
import { type RockForm, rockHash } from './rockGeometry';
import type { Rgb } from './shading';

type ContourSegment = ContourLevel['segments'][number];
export type ContourLayer = {
  index: number;
  segments: readonly ContourSegment[];
  /** The level's connected lines, by the `rail` its segments name. */
  rails: ContourLevel['rails'];
};

/**
 * x, y, scale, angle | base, count, bank, lift | r, g, b, gloss | albedo, flash, glow, alpha |
 * depth bias, assembly spread, rim strength, hero (1: drawn in a full-resolution hero tile) |
 * cargo fill, cargo lamp, muzzle light, unused | callsign r, g, b, engine level
 */
export const MESH_ROW = 28;
/** Where a mesh row keeps its rim strength. */
export const MESH_RIM = 18;
/** Where a mesh row's hero flag sits. */
export const MESH_HERO = 19;
/** Where a mesh row keeps its cargo hold's fill (0..1) and the loaded crates' glow. */
export const MESH_CARGO = 20;
/** Where a mesh row keeps the light its own guns throw on the hull (0..1). */
const MESH_MUZZLE = 22;
/** Where a mesh row keeps its callsign color, then the engine level (0..1) that lights its tail. */
export const MESH_ACCENT = 24;
/**
 * Crew hulls a frame can mark as heroes. The WebGL2 backend draws each one into
 * its own supersampled tile (`heroHulls.ts`), whatever scale the quality
 * governor renders the rest of the scene at.
 */
export const HERO_SLOTS = 8;
/**
 * x, y, size, angle | vertices, seed, flash, alpha | r, g, b, gloss | albedo, glow, lift, mineral |
 * damage, hit x, hit y, squash | heat, 0, 0, 0 | 16 normalized outline offsets.
 */
export const ROCK_ROW = 40;
/** Where a rock row's normalized outline offsets start. */
export const ROCK_OFFSETS = 24;
export const ROCK_MAX_VERTICES = 16;
/**
 * ax, ay, bx, by | halfWidth, glow, r, g | b, alpha, occlusion, 0. The GL contour rows use the
 * last two for the distance along the rail and the level and rail (`contourRowKey`).
 */
export const LINE_ROW = 12;
/** One ribbon vertex: x, y, across (-1..1 over the width), heat | r, g, b, alpha. */
export const RIBBON_VERTEX = 8;
/** A ribbon segment is two triangles. */
export const RIBBON_SEGMENT_VERTICES = 6;

/** One swell of the floor's surge: x, y, radius, height | light r, g, b, 0. */
export const SURGE_ROW = 8;

export interface SceneCapacity {
  meshes: number;
  rocks: number;
  /** Floor lines (stars, conduits, spokes, the boundary, legs) draw under every body. */
  floorLines: number;
  /** Air lines (shots, cables) draw over bodies at effect height. */
  lines: number;
  /** Additive light ribbons (engine exhaust) at effect height, in segments. */
  ribbonSegments: number;
  /** Swells of the floor's surge (`floorSurge.ts`). */
  surges: number;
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
  rocks: number;
  lines: number;
  ribbons: number;
  surges: number;
}

export class SceneFrame {
  readonly meshes: Float32Array;
  readonly rocks: Float32Array;
  readonly floorLines: Float32Array;
  readonly lines: Float32Array;
  readonly ribbons: Float32Array;
  readonly surges: Float32Array;
  meshCount = 0;
  /** Mesh rows marked as heroes, in priority order (the local hull first), and each one's world reach. */
  readonly heroRows = new Int32Array(HERO_SLOTS);
  readonly heroReach = new Float32Array(HERO_SLOTS);
  heroCount = 0;
  rockCount = 0;
  floorLineCount = 0;
  lineCount = 0;
  ribbonSegmentCount = 0;
  surgeCount = 0;
  readonly particles: ParticleRing;
  readonly view: SceneView = { centerX: 0, centerY: 0, zoom: 1, width: 1, height: 1 };
  /** Effects-clock seconds; particles are evaluated at this time. */
  time = 0;
  contours: readonly ContourLayer[] = [];
  /** The relief under the visible contours (shaded by `shadeRelief`), or plain void when null. */
  floor: FloorRelief | null = null;
  /** Half-length vector (world units) of the star dust's speed streak (`dustStreak`). */
  readonly dustStreak: [number, number] = [0, 0];
  /** Floor lights (`FLOOR_LIGHT_ROW` floats each): ships, rocks and hearths lighting the ground. */
  readonly floorLights = new Float32Array(FLOOR_LIGHT.capacity * FLOOR_LIGHT_ROW);
  floorLightCount = 0;
  /** Contour lock: the rail that brightens, and how its light runs along it. */
  readonly contourFocus: ContourFocus = {
    level: 0,
    rail: 0,
    along: 0,
    loop: 0,
    way: 1,
    strength: 0,
    ahead: 1,
    behind: 1,
    color: [0, 0, 0],
    pulseReach: 0,
    pulseStrength: 0,
    flowAt: 0,
    flowStrength: 0,
  };
  /** Post: screen-edge pulse when the local ship is hit (0..1). */
  damagePulse = 0;
  droppedMeshes = 0;
  droppedRocks = 0;
  droppedLines = 0;
  droppedRibbons = 0;
  droppedSurges = 0;

  constructor(readonly capacity: SceneCapacity) {
    this.meshes = new Float32Array(capacity.meshes * MESH_ROW);
    this.rocks = new Float32Array(capacity.rocks * ROCK_ROW);
    this.floorLines = new Float32Array(capacity.floorLines * LINE_ROW);
    this.lines = new Float32Array(capacity.lines * LINE_ROW);
    this.ribbons = new Float32Array(
      capacity.ribbonSegments * RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX
    );
    this.surges = new Float32Array(capacity.surges * SURGE_ROW);
    this.particles = new ParticleRing(capacity.particles);
  }

  begin(view: SceneView, time: number): void {
    this.meshCount = 0;
    this.heroCount = 0;
    this.rockCount = 0;
    this.floorLineCount = 0;
    this.lineCount = 0;
    this.floorLightCount = 0;
    this.ribbonSegmentCount = 0;
    this.surgeCount = 0;
    this.droppedMeshes = 0;
    this.droppedRocks = 0;
    this.droppedLines = 0;
    this.droppedRibbons = 0;
    this.droppedSurges = 0;
    this.view.centerX = view.centerX;
    this.view.centerY = view.centerY;
    this.view.zoom = view.zoom;
    this.view.width = view.width;
    this.view.height = view.height;
    this.time = time;
    this.contourFocus.strength = 0;
    this.contourFocus.pulseStrength = 0;
    this.contourFocus.flowStrength = 0;
    this.damagePulse = 0;
    this.particles.retire(time);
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
  glow?: number;
  alpha?: number;
  bank?: number;
  /** Height above the floor, in units of the instance scale; offsets the drop shadow. */
  lift?: number;
  /** Extra draw height in world units; the local ship uses it to stay above every effect. */
  depthBias?: number;
  /**
   * A deploying hull: each facet starts this many model units out along its
   * centroid direction and converges as the spread falls to 0.
   */
  spread?: number;
  /** Rim light strength (1 for props; crew hulls carry a stronger crew-colored rim). */
  rim?: number;
  /**
   * A crew hull: drawn at full backing resolution when a hero slot is free. A
   * deploying hull (spread above 0) stays in the scene, whose bounds its facets leave.
   */
  hero?: boolean;
  /** How full the hull's cargo hold is, 0..1: its bay cells light as gold crates aft to fore. */
  cargo?: number;
  /** The loaded crates' glow: 1, pulsing while the hold is full. */
  cargoLamp?: number;
  /** The pilot's callsign color for the hull's enamel panels; the identity color when left out. */
  accent?: Readonly<Rgb>;
  /** 0..1 thrust: how much the engine bells light the plating round them. */
  engine?: number;
  /** 0..1 light a shot just fired throws back on the nose. */
  muzzle?: number;
}

/** Add one lit model whose farthest solid point lands on radius `scale`, banked or level. */
export function pushMesh(
  frame: SceneFrame,
  mesh: MeshEntry,
  x: number,
  y: number,
  scale: number,
  angle: number,
  look: MeshLook
): void {
  if (frame.meshCount >= frame.capacity.meshes) {
    frame.droppedMeshes += 1;
    return;
  }
  const o = frame.meshCount * MESH_ROW;
  const d = frame.meshes;
  d[o] = x;
  d[o + 1] = y;
  const bank = look.bank ?? 0;
  d[o + 2] = scale / bankedReach(mesh, bank);
  d[o + 3] = angle;
  d[o + 4] = mesh.base;
  d[o + 5] = mesh.count;
  d[o + 6] = bank;
  d[o + 7] = look.lift ?? 0.3;
  d[o + 8] = look.identity[0];
  d[o + 9] = look.identity[1];
  d[o + 10] = look.identity[2];
  d[o + 11] = look.gloss;
  d[o + 12] = look.albedo;
  d[o + 13] = look.flash ?? 0;
  d[o + 14] = look.glow ?? 1;
  d[o + 15] = look.alpha ?? 1;
  d[o + 16] = look.depthBias ?? 0;
  d[o + 17] = look.spread ?? 0;
  d[o + MESH_RIM] = look.rim ?? 1;
  const hero = look.hero === true && frame.heroCount < HERO_SLOTS;
  d[o + MESH_HERO] = hero ? 1 : 0;
  d[o + MESH_CARGO] = look.cargo ?? 0;
  d[o + MESH_CARGO + 1] = look.cargoLamp ?? 1;
  d[o + MESH_MUZZLE] = look.muzzle ?? 0;
  d[o + 23] = 0;
  const accent = look.accent ?? look.identity;
  d[o + MESH_ACCENT] = accent[0];
  d[o + MESH_ACCENT + 1] = accent[1];
  d[o + MESH_ACCENT + 2] = accent[2];
  d[o + MESH_ACCENT + 3] = look.engine ?? 0;
  if (hero) {
    frame.heroRows[frame.heroCount] = frame.meshCount;
    // A deploying hull's facets start `spread` model units out, past its hit circle.
    frame.heroReach[frame.heroCount] = scale * (1 + (look.spread ?? 0));
    frame.heroCount += 1;
  }
  frame.meshCount += 1;
}

interface RockLook {
  /** `ROCK_MINERAL` id: picks the relief and surface both backends raise. */
  mineral: number;
  identity: Readonly<Rgb>;
  gloss: number;
  albedo: number;
  /** Core light inside the crown, in identity color. */
  glow?: number;
  alpha?: number;
  lift?: number;
  /** 0..1 lost health: dims facets, opens glowing seams and fissures and chips corners. */
  damage?: number;
  /**
   * 0..1 white-hot glow over the whole body: a rock held in the instant before
   * it shatters, a shard just thrown, a fragment just born.
   */
  heat?: number;
  /**
   * Smallest outline offset once normalized (default 0.85, the canon's rock
   * band). Shards are visual debris with no hit size, so they may be jagged
   * down to a lower floor.
   */
  band?: number;
  /** 0..1 hit flash on the facets facing (hitX, hitY), a rock-local unit direction. */
  flash?: number;
  hitX?: number;
  hitY?: number;
  /** 0..1: the form is pressed flatter along the hit direction (a wobble). */
  squash?: number;
  /** Rock-local unit direction of the first blow: damage fissures spread from there (0, 0: a seeded fault). */
  struckX?: number;
  struckY?: number;
  /** Facet density: the outline is resampled to this many vertices (0 keeps its own). */
  vertices?: number;
  /**
   * Seeded irregularity of the outline before it is fitted to the band: each
   * corner sinks by up to `lump` of its offset, and the rock is squeezed by up
   * to `stretch` across a seeded axis, so it reads lumpy or long.
   */
  lump?: number;
  stretch?: number;
}

/** The canon's rock band: the smallest normalized outline offset. */
const ROCK_BAND = 0.85;

const LUMP_SALT = 220;
const STRETCH_SALT = 221;

/**
 * Normalize a rock's outline offsets into `out` (16 slots): the largest offset
 * becomes 1 and the smallest at least `floor` (0.85 for rocks), so the rock
 * lies between 0.85×size and size. The outline is resampled around itself to `vertices` corners when
 * given, and always to at most 16; seeded lumps and a stretch shape it first.
 * Returns the vertex count used.
 */
function normalizeRockOffsets(
  offsets: readonly number[],
  out: Float32Array,
  at: number,
  vertices: number,
  floor: number,
  seed: number,
  lump: number,
  stretch: number
): number {
  const source = offsets.length > 0 ? offsets : [1, 1, 1, 1, 1, 1];
  const count = Math.min(Math.max(vertices > 0 ? vertices : source.length, 3), ROCK_MAX_VERTICES);
  const axis = rockHash(seed, STRETCH_SALT) * Math.PI;
  const squeeze = stretch * (0.35 + 0.65 * rockHash(seed, STRETCH_SALT + 1));
  let max = 0;
  let min = Infinity;
  for (let i = 0; i < count; i++) {
    const across = Math.sin((i / count) * Math.PI * 2 - axis);
    const value =
      sampleOffset(source, (i * source.length) / count) *
      (1 - lump * rockHash(seed, LUMP_SALT + i * 3)) *
      (1 - squeeze * across * across);
    out[at + i] = value;
    max = Math.max(max, value);
    min = Math.min(min, value);
  }
  if (!(max > 0) || !Number.isFinite(max)) {
    throw new Error('Rock outline offsets must be positive and finite');
  }
  const lowest = min / max;
  const fit = lowest < floor ? (1 - floor) / (1 - lowest) : 1;
  for (let i = 0; i < ROCK_MAX_VERTICES; i++) {
    if (i < count) {
      const value = (out[at + i] as number) / max;
      out[at + i] = 1 - (1 - value) * fit;
    } else {
      out[at + i] = 0;
    }
  }
  return count;
}

function sampleOffset(source: readonly number[], position: number): number {
  const index = Math.floor(position);
  const fraction = position - index;
  const a = source[index % source.length] ?? 1;
  if (fraction === 0) {
    return a;
  }
  const b = source[(index + 1) % source.length] ?? 1;
  return a + (b - a) * fraction;
}

/** Add one faceted rock (or rock fragment) whose outline peaks at radius `size`. */
export function pushRock(
  frame: SceneFrame,
  x: number,
  y: number,
  size: number,
  angle: number,
  offsets: readonly number[],
  seed: number,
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
  d[o + 3] = angle;
  d[o + 4] = normalizeRockOffsets(
    offsets,
    d,
    o + ROCK_OFFSETS,
    look.vertices ?? 0,
    look.band ?? ROCK_BAND,
    seed,
    look.lump ?? 0,
    look.stretch ?? 0
  );
  d[o + 5] = seed;
  d[o + 6] = look.flash ?? 0;
  d[o + 7] = look.alpha ?? 1;
  d[o + 8] = look.identity[0];
  d[o + 9] = look.identity[1];
  d[o + 10] = look.identity[2];
  d[o + 11] = look.gloss;
  d[o + 12] = look.albedo;
  d[o + 13] = look.glow ?? 0;
  d[o + 14] = look.lift ?? 0.25;
  d[o + 15] = look.mineral;
  d[o + 16] = look.damage ?? 0;
  d[o + 17] = look.hitX ?? 1;
  d[o + 18] = look.hitY ?? 0;
  d[o + 19] = look.squash ?? 0;
  d[o + 20] = look.heat ?? 0;
  d[o + 21] = look.struckX ?? 0;
  d[o + 22] = look.struckY ?? 0;
  d[o + 23] = 0;
  frame.rockCount += 1;
}

/** Read the form of the rock row starting at `o` (both backends raise it the same way). */
export function readRockForm(rows: Float32Array, o: number, out: RockForm): RockForm {
  out.count = rows[o + 4] as number;
  out.seed = rows[o + 5] as number;
  out.mineral = rows[o + 15] as number;
  out.dirX = rows[o + 17] as number;
  out.dirY = rows[o + 18] as number;
  out.squash = rows[o + 19] as number;
  out.chip = rows[o + 16] as number;
  return out;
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
  if (count >= (floor ? frame.capacity.floorLines : frame.capacity.lines)) {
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
  /** World radius of the body's contact shadow; 0 for pure light. */
  shadow?: number;
}

/**
 * Add one floor light at (x, y). Lights out of view are skipped; when the frame
 * is full, the new light replaces the weakest (by intensity × reach²) if it is stronger.
 */
export function pushFloorLight(
  frame: SceneFrame,
  x: number,
  y: number,
  look: FloorLightLook
): void {
  if (!(look.reach > 0) || !(look.intensity > 0) || !frame.isVisible(x, y, look.reach)) {
    return;
  }
  const rows = frame.floorLights;
  const weight = look.intensity * look.reach * look.reach;
  let slot = frame.floorLightCount;
  if (slot >= FLOOR_LIGHT.capacity) {
    let weakest = weight;
    slot = -1;
    for (let i = 0; i < FLOOR_LIGHT.capacity; i++) {
      const o = i * FLOOR_LIGHT_ROW;
      const reach = rows[o + 2] as number;
      const other = (rows[o + 3] as number) * reach * reach;
      if (other < weakest) {
        weakest = other;
        slot = i;
      }
    }
    if (slot < 0) {
      return;
    }
  } else {
    frame.floorLightCount += 1;
  }
  const o = slot * FLOOR_LIGHT_ROW;
  rows[o] = x;
  rows[o + 1] = y;
  rows[o + 2] = look.reach;
  rows[o + 3] = look.intensity;
  rows[o + 4] = look.color[0];
  rows[o + 5] = look.color[1];
  rows[o + 6] = look.color[2];
  rows[o + 7] = look.shadow ?? 0;
}

/**
 * Add one swell of the floor's surge: ground `height` world units up at its middle, falling off as
 * a gaussian of `radius`, lit `light` strong in `color`. Swells out of view are skipped.
 */
export function pushSurge(
  frame: SceneFrame,
  x: number,
  y: number,
  radius: number,
  height: number,
  color: Readonly<Rgb>,
  light: number
): void {
  if (!frame.isVisible(x, y, radius * 2)) {
    return;
  }
  if (frame.surgeCount >= frame.capacity.surges) {
    frame.droppedSurges += 1;
    return;
  }
  const o = frame.surgeCount * SURGE_ROW;
  const d = frame.surges;
  d[o] = x;
  d[o + 1] = y;
  d[o + 2] = radius;
  d[o + 3] = height;
  d[o + 4] = color[0] * light;
  d[o + 5] = color[1] * light;
  d[o + 6] = color[2] * light;
  d[o + 7] = 0;
  frame.surgeCount += 1;
}

/** Glow strength relative to the core for every line but the contours. */
export const LINE_GLOW_ALPHA = 0.22;

/**
 * How a ribbon's light falls across its width; the GL fragment and the Canvas 2D
 * twin both read it. The core is a hot white-blue streak down the middle.
 */
export const RIBBON_LOOK = {
  hazeFalloff: 2.6,
  hazeGain: 1.25,
  coreFalloff: 9,
  coreGain: 1.9,
  core: [1, 0.9, 0.72] as Rgb,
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
}

/**
 * Add one additive ribbon segment between two knots. A ribbon is a run of
 * segments that share their knots, so it is continuous however hard its path bends.
 * On the inside of a bend tighter than the ribbon is wide an edge would run backwards and
 * fold the segment over itself; it pinches to a point there instead.
 */
export function pushRibbonSegment(frame: SceneFrame, a: RibbonKnot, b: RibbonKnot): void {
  if (frame.ribbonSegmentCount >= frame.capacity.ribbonSegments) {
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

const curveFrom: RibbonKnot = {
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
};
const curveTo: RibbonKnot = { ...curveFrom };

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
    pushRibbonSegment(frame, curveFrom, curveTo);
    Object.assign(curveFrom, curveTo);
  }
}
