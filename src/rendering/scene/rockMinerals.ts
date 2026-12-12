/**
 * What each mineral looks like as a lit rock: the relief its facets are raised
 * with and the surface those facets are shaded with. Cyan ice is glassy and
 * specular with frosted edges and a faint inner light, gold metal is a low
 * polished nugget with a tinted metallic sheen, orange rubble is chunky and
 * matte with dark creases, and violet crystal rises in sharp ridges with
 * emissive veins and a pulsing core. Both world backends read these tables:
 * the Canvas 2D twin through `rockShape` and `rockSurface`, the WebGL2 shaders
 * through `ROCK_MINERAL_GLSL`, which is string-built from the same numbers.
 */

import type { AsteroidMaterial } from '../../../shared-types';
import { glslFloat, glslVec3, hexToRgb, type Rgb } from './shading';

/** Row value of a rock's mineral; `plain` is a rock with no material. */
const ROCK_MINERAL = { plain: 0, ice: 1, metal: 2, rubble: 3, crystal: 4 } as const;
type RockMineralId = (typeof ROCK_MINERAL)[keyof typeof ROCK_MINERAL];

/**
 * The raised form, in rock-local units (outline peak = 1). Facets rise in three
 * rings above the outline: a mid ring between outline vertices, an inner ring
 * and an apex. Heights are lifted toward the viewer only; the outline stays on
 * the floor, so relief never moves the silhouette.
 */
interface RockShape {
  /** Mid ring radius, as a share of the two neighbouring outline offsets. */
  midRadius: number;
  midHeight: number;
  /** Inner ring radius, as a share of its outline offset. */
  innerRadius: number;
  innerHeight: number;
  apexHeight: number;
  /** Seeded random height added to mid points: chunkiness of the bevel. */
  relief: number;
  /** Seeded random height added to inner points: unevenness of the crown. */
  crownRelief: number;
  /** Inner points alternate up and down by this much: crystal ridges. */
  ridge: number;
  /** Big rocks cut twice as many facets from their outline (crystal and metal keep broad faces). */
  fine: boolean;
  /** The inner ring turns this share of an outline step against the outline. */
  twist: number;
  /** The apex leans off centre by up to this much, seeded per rock. */
  lean: number;
}

/** How a mineral's facets are shaded on top of the shared model. */
interface RockSurface {
  identity: Rgb;
  /** Lit faces are the identity times this: deeper gold, burnt orange. Rims keep the identity. */
  body: Rgb;
  gloss: number;
  albedo: number;
  /** 0: white specular; 1: specular tinted by the mineral, like polished metal. */
  metal: number;
  /** A broad highlight in the mineral's color over faces turned toward the key: metallic sheen. */
  sheen: number;
  /** Emissive light along facet edges, in mineral color: frost, veins. */
  edgeLight: number;
  /** 0: edges glow in the identity color; 1: its grey share is pulled out (deeper, more saturated). */
  edgeSaturate: number;
  /** Darkening along facet edges: the creases between rubble chunks. */
  edgeDark: number;
  /** Emissive light inside the crown, strongest at the apex. */
  core: number;
  /** Share of the core light that breathes with a slow seeded pulse. */
  pulse: number;
  /** Multiplier on the shared per-facet tone jitter. */
  grain: number;
}

const SHAPES: readonly RockShape[] = [
  // plain: an ordinary grey stone.
  {
    midRadius: 0.8,
    midHeight: 0.2,
    innerRadius: 0.5,
    innerHeight: 0.36,
    apexHeight: 0.44,
    relief: 0.08,
    crownRelief: 0.05,
    ridge: 0,
    fine: true,
    twist: 0.1,
    lean: 0.14,
  },
  // ice: broad smooth facets under a high glassy crown.
  {
    midRadius: 0.8,
    midHeight: 0.24,
    innerRadius: 0.48,
    innerHeight: 0.46,
    apexHeight: 0.56,
    relief: 0.04,
    crownRelief: 0.03,
    ridge: 0,
    fine: true,
    twist: 0.18,
    lean: 0.1,
  },
  // metal: a low, polished nugget with a flat plateau.
  {
    midRadius: 0.84,
    midHeight: 0.2,
    innerRadius: 0.58,
    innerHeight: 0.32,
    apexHeight: 0.36,
    relief: 0.03,
    crownRelief: 0.02,
    ridge: 0,
    fine: false,
    twist: 0,
    lean: 0.06,
  },
  // rubble: chunky, uneven lumps.
  {
    midRadius: 0.72,
    midHeight: 0.22,
    innerRadius: 0.42,
    innerHeight: 0.36,
    apexHeight: 0.42,
    relief: 0.2,
    crownRelief: 0.08,
    ridge: 0,
    fine: true,
    twist: 0.14,
    lean: 0.14,
  },
  // crystal: sharp ridges rising to a tall point.
  {
    midRadius: 0.7,
    midHeight: 0.1,
    innerRadius: 0.5,
    innerHeight: 0.42,
    apexHeight: 0.7,
    relief: 0.03,
    crownRelief: 0.02,
    ridge: 0.26,
    fine: false,
    twist: 0,
    lean: 0,
  },
];

const SURFACES: readonly RockSurface[] = [
  // plain: slate, matte, dark creases.
  {
    identity: hexToRgb('#94A3B8'),
    body: [1, 1, 1],
    gloss: 0.3,
    albedo: 0.6,
    metal: 0,
    sheen: 0,
    edgeLight: 0,
    edgeSaturate: 0,
    edgeDark: 0.35,
    core: 0,
    pulse: 0,
    grain: 1.3,
  },
  // ice: deep glassy cyan, frosted bright edges, a faint cold core.
  {
    identity: hexToRgb('#A5F3FC'),
    body: [0.42, 0.78, 1],
    gloss: 1.35,
    albedo: 0.62,
    metal: 0.15,
    sheen: 0.12,
    edgeLight: 1.0,
    edgeSaturate: 0.45,
    edgeDark: 0,
    core: 0.32,
    pulse: 0.25,
    grain: 0.8,
  },
  // metal: gold with a sheen in its own color, dark seams between plates.
  {
    identity: hexToRgb('#FDE68A'),
    body: [1, 0.76, 0.34],
    gloss: 1.05,
    albedo: 0.58,
    metal: 1,
    sheen: 0.85,
    edgeLight: 0,
    edgeSaturate: 0,
    edgeDark: 0.3,
    core: 0,
    pulse: 0,
    grain: 1.5,
  },
  // rubble: rough matte burnt orange with dark creases.
  {
    identity: hexToRgb('#FDBA74'),
    body: [1, 0.62, 0.32],
    gloss: 0.1,
    albedo: 0.7,
    metal: 0,
    sheen: 0,
    edgeLight: 0,
    edgeSaturate: 0,
    edgeDark: 0.45,
    core: 0,
    pulse: 0,
    grain: 2.2,
  },
  // crystal: deep violet gem, glowing violet veins along every edge, a breathing core.
  {
    identity: hexToRgb('#D8B4FE'),
    body: [0.6, 0.38, 1],
    gloss: 0.95,
    albedo: 0.5,
    metal: 0.3,
    sheen: 0.15,
    edgeLight: 3,
    edgeSaturate: 0.85,
    edgeDark: 0,
    core: 0.9,
    pulse: 0.45,
    grain: 1.2,
  },
];

/**
 * How a hit, damage and the rock's own light read, shared by both backends.
 * A hit flashes the facets facing the blow white-hot, tinted by the mineral,
 * and fades over `flashMs`; damage opens glowing seams along facet edges.
 */
export const ROCK_LIGHT = {
  /** Flash lifetime: the feel spec asks 50–100 ms. */
  flashMs: 90,
  /** Light added at full flash on the facet facing the blow. */
  flashGain: 2,
  /** How tightly the flash hugs the hit direction (cosine power). */
  flashFocus: 3,
  /** The whole rock lifts this share of the flash, so a hit reads at a glance. */
  flashFloor: 0.06,
  /** The flash is the canon's hot orange, leaning this far toward the mineral. */
  flashTint: 0.25,
  /** Edge lines are this share of the rock's radius wide, within the clamp, never under a pixel. */
  edgeWidth: 0.016,
  edgeWidthMin: 0.3,
  edgeWidthMax: 0.85,
  /** Edge light fades toward the crown, so spokes never outshine the silhouette. */
  edgeCrownFade: 0.65,
  /** Damage seams are this many times wider than ordinary edges. */
  seamWidth: 2.2,
  /**
   * Seam light: the mineral color with its grey share pulled out (more
   * saturated), then brightened past white so it blooms.
   */
  seamSaturate: 0.72,
  seamGain: 2.3,
  /** Facets dim by up to this share as damage rises. */
  damageDim: 0.32,
  /** Exponent of the broad sheen lobe. */
  sheenExponent: 7,
  /** Core pulse period, in seconds. */
  pulsePeriod: 2.6,
} as const;

export function rockMineralId(material: AsteroidMaterial | undefined): RockMineralId {
  return material ? ROCK_MINERAL[material] : ROCK_MINERAL.plain;
}

export function rockShape(mineral: number): RockShape {
  const shape = SHAPES[mineral];
  if (!shape) {
    throw new Error(`No rock shape for mineral ${mineral}`);
  }
  return shape;
}

export function rockSurface(mineral: number): RockSurface {
  const surface = SURFACES[mineral];
  if (!surface) {
    throw new Error(`No rock surface for mineral ${mineral}`);
  }
  return surface;
}

/** Edge line width of a rock of radius `size`, in world units. */
export function rockEdgeWidth(size: number): number {
  return Math.min(
    ROCK_LIGHT.edgeWidthMax,
    Math.max(ROCK_LIGHT.edgeWidthMin, size * ROCK_LIGHT.edgeWidth)
  );
}

/** A mineral's identity, gloss and albedo, for bursts and other effects in its color. */
export function mineralLook(material: AsteroidMaterial | undefined): RockSurface {
  return rockSurface(rockMineralId(material));
}

function table<T>(rows: readonly T[], pick: (row: T) => number, name: string): string {
  return `const float ${name}[${rows.length}] = float[${rows.length}](${rows
    .map((row) => glslFloat(pick(row)))
    .join(', ')});`;
}

function vectorTable<T>(rows: readonly T[], pick: (row: T) => Rgb, name: string): string {
  return `const vec3 ${name}[${rows.length}] = vec3[${rows.length}](${rows
    .map((row) => glslVec3(pick(row)))
    .join(', ')});`;
}

/** The two tables as GLSL constant arrays, indexed by the row's mineral id. */
export const ROCK_MINERAL_GLSL = [
  table(SHAPES, (s) => s.midRadius, 'SHAPE_MID_RADIUS'),
  table(SHAPES, (s) => s.midHeight, 'SHAPE_MID_HEIGHT'),
  table(SHAPES, (s) => s.innerRadius, 'SHAPE_INNER_RADIUS'),
  table(SHAPES, (s) => s.innerHeight, 'SHAPE_INNER_HEIGHT'),
  table(SHAPES, (s) => s.apexHeight, 'SHAPE_APEX_HEIGHT'),
  table(SHAPES, (s) => s.relief, 'SHAPE_RELIEF'),
  table(SHAPES, (s) => s.crownRelief, 'SHAPE_CROWN_RELIEF'),
  table(SHAPES, (s) => s.ridge, 'SHAPE_RIDGE'),
  table(SHAPES, (s) => s.twist, 'SHAPE_TWIST'),
  table(SHAPES, (s) => s.lean, 'SHAPE_LEAN'),
  table(SURFACES, (s) => s.metal, 'SURFACE_METAL'),
  table(SURFACES, (s) => s.sheen, 'SURFACE_SHEEN'),
  table(SURFACES, (s) => s.edgeLight, 'SURFACE_EDGE_LIGHT'),
  table(SURFACES, (s) => s.edgeSaturate, 'SURFACE_EDGE_SATURATE'),
  table(SURFACES, (s) => s.edgeDark, 'SURFACE_EDGE_DARK'),
  table(SURFACES, (s) => s.core, 'SURFACE_CORE'),
  table(SURFACES, (s) => s.pulse, 'SURFACE_PULSE'),
  table(SURFACES, (s) => s.grain, 'SURFACE_GRAIN'),
  vectorTable(SURFACES, (s) => s.body, 'SURFACE_BODY'),
].join('\n');
