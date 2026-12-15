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
  /** Big rocks cut twice as many facets from their outline; the minerals keep broad faces. */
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
  /** Darkening along a crease: the cracks between rubble chunks and metal plates. */
  edgeDark: number;
  /** Share of inner facet edges (seeded per edge) that crease; the rest stay smooth. */
  crease: number;
  /** A crisp rim line along the silhouette, brightest on the side away from the key light. */
  rimLine: number;
  /** Emissive light inside the crown, strongest at the apex. */
  core: number;
  /** A soft glow on the floor round the rock, in its saturated color: crystal and ice shine. */
  halo: number;
  /** Share of the core light that breathes with a slow seeded pulse. */
  pulse: number;
  /** Multiplier on the shared per-facet tone jitter. */
  grain: number;
}

const SHAPES: readonly RockShape[] = [
  // plain: an ordinary grey stone.
  {
    midRadius: 0.8,
    midHeight: 0.3,
    innerRadius: 0.5,
    innerHeight: 0.5,
    apexHeight: 0.6,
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
    midHeight: 0.32,
    innerRadius: 0.48,
    innerHeight: 0.6,
    apexHeight: 0.72,
    relief: 0.04,
    crownRelief: 0.03,
    ridge: 0,
    fine: false,
    twist: 0.18,
    lean: 0.1,
  },
  // metal: a low, polished nugget with a flat plateau.
  {
    midRadius: 0.84,
    midHeight: 0.28,
    innerRadius: 0.58,
    innerHeight: 0.44,
    apexHeight: 0.5,
    relief: 0.03,
    crownRelief: 0.02,
    ridge: 0,
    fine: false,
    twist: 0,
    lean: 0.06,
  },
  // rubble: chunky, uneven lumps on broad facets.
  {
    midRadius: 0.72,
    midHeight: 0.34,
    innerRadius: 0.42,
    innerHeight: 0.52,
    apexHeight: 0.6,
    relief: 0.24,
    crownRelief: 0.12,
    ridge: 0,
    fine: false,
    twist: 0.14,
    lean: 0.14,
  },
  // crystal: sharp ridges rising to a tall point.
  {
    midRadius: 0.7,
    midHeight: 0.14,
    innerRadius: 0.5,
    innerHeight: 0.52,
    apexHeight: 0.85,
    relief: 0.03,
    crownRelief: 0.02,
    ridge: 0.26,
    fine: false,
    twist: 0,
    lean: 0,
  },
];

const SURFACES: readonly RockSurface[] = [
  // plain: slate, matte, a few dark creases.
  {
    identity: hexToRgb('#94A3B8'),
    body: [1, 1, 1],
    gloss: 0.3,
    albedo: 0.6,
    metal: 0,
    sheen: 0,
    edgeLight: 0,
    edgeSaturate: 0,
    edgeDark: 0.4,
    crease: 0.4,
    rimLine: 0.45,
    core: 0,
    halo: 0,
    pulse: 0,
    grain: 1.3,
  },
  // ice: deep glassy blue-cyan, frosted bright edges, a faint cold core.
  {
    identity: hexToRgb('#A5F3FC'),
    body: [0.3, 0.64, 1],
    gloss: 1.45,
    albedo: 0.6,
    metal: 0.15,
    sheen: 0.12,
    edgeLight: 1.15,
    edgeSaturate: 0.55,
    edgeDark: 0,
    crease: 0,
    rimLine: 1.1,
    core: 0.3,
    halo: 0.5,
    pulse: 0.25,
    grain: 0.8,
  },
  // metal: gold with a sheen in its own color, dark seams between some plates.
  {
    identity: hexToRgb('#FDE68A'),
    body: [1, 0.72, 0.26],
    gloss: 1.15,
    albedo: 0.6,
    metal: 1,
    sheen: 1.05,
    edgeLight: 0,
    edgeSaturate: 0,
    edgeDark: 0.42,
    crease: 0.4,
    rimLine: 0.75,
    core: 0,
    halo: 0,
    pulse: 0,
    grain: 1.6,
  },
  // rubble: rough matte burnt orange, chunks parted by deep creases.
  {
    identity: hexToRgb('#FDBA74'),
    body: [1, 0.56, 0.24],
    gloss: 0.1,
    albedo: 0.8,
    metal: 0,
    sheen: 0,
    edgeLight: 0,
    edgeSaturate: 0,
    edgeDark: 0.6,
    crease: 0.5,
    rimLine: 0.55,
    core: 0,
    halo: 0,
    pulse: 0,
    grain: 1.7,
  },
  // crystal: deep violet gem, glowing violet veins along every edge, a breathing core.
  {
    identity: hexToRgb('#D8B4FE'),
    body: [0.55, 0.26, 1],
    gloss: 1,
    albedo: 0.52,
    metal: 0.3,
    sheen: 0.15,
    edgeLight: 3.2,
    edgeSaturate: 0.95,
    edgeDark: 0,
    crease: 0,
    rimLine: 1.2,
    core: 0.75,
    halo: 1.5,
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
  /**
   * Damage seams are a dark crack round a hot core, this share of the rock's
   * radius wide within the clamp, so a big rock's cracks read as far as a
   * small one's.
   */
  seamWidth: 0.045,
  seamWidthMin: 1.2,
  seamWidthMax: 5,
  /** The glowing core of a seam is this share of its width; the rest is the crack's dark lip. */
  seamCore: 0.4,
  /** How dark a seam's lip goes at full opening. */
  seamLip: 0.8,
  /** A rock's halo reaches this many radii (the glow's falloff radius). */
  haloReach: 1.3,
  /** A hit lights a halo this bright round any rock at full flash: the blow's burst of light. */
  flashHalo: 2.2,
  /** The silhouette's rim line keeps this share of its light on the side facing the key. */
  rimLineFloor: 0.25,
  /**
   * Seam light: the mineral color with its grey share pulled out (more
   * saturated), brightened and lifted toward white so it burns hotter than
   * the mineral's own edge light.
   */
  seamSaturate: 0.72,
  seamGain: 1.9,
  seamWhite: 0.35,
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

/** Damage seam width of a rock of radius `size`, in world units. */
export function rockSeamWidth(size: number): number {
  return Math.min(
    ROCK_LIGHT.seamWidthMax,
    Math.max(ROCK_LIGHT.seamWidthMin, size * ROCK_LIGHT.seamWidth)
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
  table(SURFACES, (s) => s.crease, 'SURFACE_CREASE'),
  table(SURFACES, (s) => s.rimLine, 'SURFACE_RIM_LINE'),
  table(SURFACES, (s) => s.core, 'SURFACE_CORE'),
  table(SURFACES, (s) => s.pulse, 'SURFACE_PULSE'),
  table(SURFACES, (s) => s.grain, 'SURFACE_GRAIN'),
  vectorTable(SURFACES, (s) => s.body, 'SURFACE_BODY'),
].join('\n');
