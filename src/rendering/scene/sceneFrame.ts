/**
 * The draw list one frame submits. Scene builders fill preallocated typed rows;
 * the WebGL2 backend uploads them as instance buffers and the Canvas 2D twin
 * paints the same rows. Nothing here allocates per frame.
 */

import type { ContourLevel } from '../../physics/terrain/contours';
import { BURST_LIGHT_ROW, BURST_LIGHTS } from './burstLights';
import { FLOOR_LIGHT, FLOOR_LIGHT_ROW, type FloorRelief } from './floorLook';
import type { MeshEntry } from './meshes';
import { bankedReach } from './meshPlacement';
import { ParticleRing } from './particles';
import type { Rgb } from './shading';

type ContourSegment = ContourLevel['segments'][number];
export type ContourLayer = { index: number; segments: readonly ContourSegment[] };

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
 * x, y, size, angle | form row (`rockForms`), seed, flash, alpha |
 * damage, hit x, hit y, squash | mineral, core glow, lift, heat |
 * struck x, struck y (first blow, rock-local), scorch, contact.
 */
export const ROCK_ROW = 20;
/** ax, ay, bx, by | halfWidth, glow, r, g | b, alpha, occlusion, 0 */
export const LINE_ROW = 12;
/** One ribbon vertex: x, y, across (-1..1 over the width), heat | r, g, b, alpha. */
export const RIBBON_VERTEX = 8;
/** A ribbon segment is two triangles. */
export const RIBBON_SEGMENT_VERTICES = 6;

export interface SceneCapacity {
  meshes: number;
  rocks: number;
  /** Floor lines (stars, conduits, spokes, the boundary, legs) draw under every body. */
  floorLines: number;
  /** Air lines (shots, cables) draw over bodies at effect height. */
  lines: number;
  /** Additive light ribbons (engine exhaust) at effect height, in segments. */
  ribbonSegments: number;
  particles: number;
}

interface SceneView {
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
}

export class SceneFrame {
  readonly meshes: Float32Array;
  readonly rocks: Float32Array;
  readonly floorLines: Float32Array;
  readonly lines: Float32Array;
  readonly ribbons: Float32Array;
  meshCount = 0;
  /** Mesh rows marked as heroes, in priority order (the local hull first), and each one's world reach. */
  readonly heroRows = new Int32Array(HERO_SLOTS);
  readonly heroReach = new Float32Array(HERO_SLOTS);
  heroCount = 0;
  rockCount = 0;
  floorLineCount = 0;
  lineCount = 0;
  ribbonSegmentCount = 0;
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
  /** How many of those, the last rows, are flashes. */
  floorFlashCount = 0;
  /** Burst lights (`BURST_LIGHT_ROW` floats each): impacts lighting the bodies round them. */
  readonly burstLights = new Float32Array(BURST_LIGHTS * BURST_LIGHT_ROW);
  burstLightCount = 0;
  /**
   * Contour lock: the contour level `level` brightens around this point, in
   * `color`, which is how the catchable track reads. Strength 0 turns it off.
   * An engage pulse lights the same level in a ring `pulseRadius` from the
   * point, at `pulseStrength` (0 when no pulse runs).
   */
  readonly contourFocus = {
    x: 0,
    y: 0,
    level: 0,
    /** The connected line of `level` that lights; -1 lights every line of the level. */
    rail: -1,
    strength: 0,
    color: [0, 0, 0] as Rgb,
    pulseRadius: 0,
    pulseStrength: 0,
  };
  droppedMeshes = 0;
  droppedRocks = 0;
  droppedLines = 0;
  droppedRibbons = 0;

  constructor(readonly capacity: SceneCapacity) {
    this.meshes = new Float32Array(capacity.meshes * MESH_ROW);
    this.rocks = new Float32Array(capacity.rocks * ROCK_ROW);
    this.floorLines = new Float32Array(capacity.floorLines * LINE_ROW);
    this.lines = new Float32Array(capacity.lines * LINE_ROW);
    this.ribbons = new Float32Array(
      capacity.ribbonSegments * RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX
    );
    this.particles = new ParticleRing(capacity.particles);
  }

  begin(view: SceneView, time: number): void {
    this.meshCount = 0;
    this.heroCount = 0;
    this.rockCount = 0;
    this.floorLineCount = 0;
    this.lineCount = 0;
    this.floorLightCount = 0;
    this.floorFlashCount = 0;
    this.burstLightCount = 0;
    this.ribbonSegmentCount = 0;
    this.droppedMeshes = 0;
    this.droppedRocks = 0;
    this.droppedLines = 0;
    this.droppedRibbons = 0;
    this.view.centerX = view.centerX;
    this.view.centerY = view.centerY;
    this.view.zoom = view.zoom;
    this.view.width = view.width;
    this.view.height = view.height;
    this.time = time;
    this.contourFocus.strength = 0;
    this.contourFocus.pulseStrength = 0;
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
  /** 0..1 hit flash on the face struck along (hitX, hitY), a rock-local unit direction. */
  flash?: number;
  hitX?: number;
  hitY?: number;
  /** How far from the centre the outline lies where the blow landed (rock-local). */
  contact?: number;
  /** 0..1: the pit the last blow left, still glowing. */
  scorch?: number;
  /** 0..1: the form is pressed flatter along the hit direction (a wobble). */
  squash?: number;
  /** Rock-local unit direction of the first blow: cracks spread from there (0, 0: a seeded fault). */
  struckX?: number;
  struckY?: number;
}

/** Add one rock (or splinter) whose farthest point lies `size` from its centre. */
export function pushRock(
  frame: SceneFrame,
  x: number,
  y: number,
  size: number,
  angle: number,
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
  d[o + 4] = look.form;
  d[o + 5] = look.seed;
  d[o + 6] = look.flash ?? 0;
  d[o + 7] = look.alpha ?? 1;
  d[o + 8] = look.damage ?? 0;
  d[o + 9] = look.hitX ?? 1;
  d[o + 10] = look.hitY ?? 0;
  d[o + 11] = look.squash ?? 0;
  d[o + 12] = look.mineral;
  d[o + 13] = look.glow ?? 0;
  d[o + 14] = look.lift ?? 0.25;
  d[o + 15] = look.heat ?? 0;
  d[o + 16] = look.struckX ?? 0;
  d[o + 17] = look.struckY ?? 0;
  d[o + 18] = look.scorch ?? 0;
  d[o + 19] = look.contact ?? 1;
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
  rows[o + 7] = look.shadow ?? 0;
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

function writeRibbonVertex(d: Float32Array, o: number, k: RibbonKnot, side: number): void {
  d[o] = k.x + k.nx * k.halfWidth * side;
  d[o + 1] = k.y + k.ny * k.halfWidth * side;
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
 */
export function pushRibbonSegment(frame: SceneFrame, a: RibbonKnot, b: RibbonKnot): void {
  if (frame.ribbonSegmentCount >= frame.capacity.ribbonSegments) {
    frame.droppedRibbons += 1;
    return;
  }
  const d = frame.ribbons;
  const o = frame.ribbonSegmentCount * RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX;
  writeRibbonVertex(d, o, a, -1);
  writeRibbonVertex(d, o + RIBBON_VERTEX, a, 1);
  writeRibbonVertex(d, o + RIBBON_VERTEX * 2, b, 1);
  writeRibbonVertex(d, o + RIBBON_VERTEX * 3, a, -1);
  writeRibbonVertex(d, o + RIBBON_VERTEX * 4, b, 1);
  writeRibbonVertex(d, o + RIBBON_VERTEX * 5, b, -1);
  frame.ribbonSegmentCount += 1;
}
