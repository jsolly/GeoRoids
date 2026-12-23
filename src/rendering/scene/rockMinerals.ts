/**
 * What each mineral looks like as a lit rock: the relief its facets are raised
 * with and the surface those facets and their pixels are shaded with. Cyan
 * ice is translucent glass with a cold heart, a frost crackle and a sharp
 * glint; gold metal is a low nugget of brushed plates with an anisotropic
 * gleam; orange rubble is rough, gritty and matte with ember cracks; violet
 * crystal rises in sharp ridges round glowing veins and a pulsing core. Both world backends read these tables:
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
  /** The outline is resampled to at least this many corners, so no mineral is a hexagon token. */
  corners: number;
  /** Seeded outline lumps and stretch (`pushRock`), before the outline is fitted to the band. */
  lump: number;
  stretch: number;
}

/** How a mineral's facets and pixels are shaded on top of the shared model. */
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
  /** Darkening along a crease: the cracks between rubble chunks and metal plates. */
  edgeDark: number;
  /** Share of inner facet edges (seeded per edge) that crease; the rest stay smooth. */
  crease: number;
  /** A crisp rim along the silhouette, brightest on the side away from the key light. */
  rimLine: number;
  /** Emissive light inside the crown, strongest at the apex. */
  core: number;
  /** A soft glow on the floor round the rock, in its saturated color: crystal and ice shine. */
  halo: number;
  /** Share of the core light that breathes with a slow seeded pulse. */
  pulse: number;
  /** Multiplier on the shared per-facet tone jitter. */
  grain: number;
  /** Sites of the fissure network (`rockVeins.ts`): more sites, finer cells. */
  veinSites: number;
  /** Emissive light along the fissures of a pristine rock: crystal veins, ice frost. */
  vein: number;
  /** Fissure core width, in rock-local units. */
  veinWidth: number;
  /** Emissive light along the fine crackle between the veins, and its cells per rock-local unit. */
  crackle: number;
  crackleScale: number;
  /** A dark lip round each fissure: rubble's cracks between chunks. */
  veinLip: number;
  /**
   * The light that burns in the fissures: a saturated, hotter cousin of the
   * identity (frost cyan, molten gold, ember orange, electric violet), so the
   * cracks glow against a darker body instead of fading into it.
   */
  veinColor: Rgb;
  /** Light inside the body, strongest at its heart: ice and crystal are translucent. */
  inner: number;
  /** Glassy lightening toward the silhouette (a Fresnel edge). */
  fresnel: number;
  /** A sharp per-pixel specular glint, and how tight it is (exponent). */
  glint: number;
  glintExponent: number;
  /** Share of a rounded normal blended into the flat facet's for the glint. */
  smooth: number;
  /** 1: the glint is a brushed, anisotropic streak across the plates (polished metal). */
  aniso: number;
  /** Smooth per-pixel noise darkening the surface: rough, matte stone. */
  grit: number;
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
    corners: 9,
    lump: 0.3,
    stretch: 0.3,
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
    corners: 9,
    lump: 0.22,
    stretch: 0.35,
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
    corners: 10,
    lump: 0.18,
    stretch: 0.3,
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
    corners: 12,
    lump: 0.45,
    stretch: 0.25,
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
    corners: 7,
    lump: 0.12,
    stretch: 0.45,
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
    edgeDark: 0.3,
    crease: 0.35,
    rimLine: 0.7,
    core: 0,
    halo: 0,
    pulse: 0,
    grain: 1.3,
    veinSites: 5,
    vein: 0,
    crackle: 0.08,
    crackleScale: 3,
    veinWidth: 0.012,
    veinLip: 0.45,
    veinColor: [0.66, 0.78, 0.92],
    inner: 0,
    fresnel: 0,
    glint: 0.12,
    glintExponent: 14,
    smooth: 0.2,
    aniso: 0,
    grit: 0.2,
  },
  // ice: deep glassy blue-cyan, translucent with a cold heart, a frost crackle and a sharp glint.
  {
    identity: hexToRgb('#A5F3FC'),
    body: [0.3, 0.64, 1],
    gloss: 1.45,
    albedo: 0.46,
    metal: 0.15,
    sheen: 0.12,
    edgeDark: 0,
    crease: 0,
    rimLine: 2.4,
    core: 0.22,
    halo: 0.5,
    pulse: 0.25,
    grain: 0.8,
    veinSites: 8,
    vein: 1.1,
    crackle: 0.5,
    crackleScale: 3.4,
    veinWidth: 0.012,
    veinLip: 0,
    veinColor: [0.45, 0.92, 1],
    inner: 0.55,
    fresnel: 0.7,
    glint: 2.4,
    glintExponent: 160,
    smooth: 0.6,
    aniso: 0,
    grit: 0,
  },
  // metal: gold plates with a brushed, anisotropic gleam and bright seams between some of them.
  {
    identity: hexToRgb('#FDE68A'),
    body: [1, 0.72, 0.26],
    gloss: 0.85,
    albedo: 0.55,
    metal: 1,
    sheen: 0.42,
    edgeDark: 0.3,
    crease: 0.35,
    rimLine: 2,
    core: 0,
    halo: 0.35,
    pulse: 0,
    grain: 1.6,
    veinSites: 5,
    vein: 1.1,
    crackle: 0.3,
    crackleScale: 2.6,
    veinWidth: 0.009,
    veinLip: 0.35,
    veinColor: [1, 0.74, 0.22],
    inner: 0,
    fresnel: 0,
    glint: 1.3,
    glintExponent: 70,
    smooth: 0.5,
    aniso: 1,
    grit: 0.05,
  },
  // rubble: rough matte burnt orange, chunks parted by deep cracks with embers deep inside.
  {
    identity: hexToRgb('#FDBA74'),
    body: [0.85, 0.4, 0.18],
    gloss: 0.1,
    albedo: 0.5,
    metal: 0,
    sheen: 0,
    edgeDark: 0.45,
    crease: 0.45,
    rimLine: 1.8,
    core: 0,
    halo: 0.3,
    pulse: 0,
    grain: 1.7,
    veinSites: 6,
    vein: 1.2,
    crackle: 0.55,
    crackleScale: 3.8,
    veinWidth: 0.014,
    veinLip: 0.55,
    veinColor: [1, 0.42, 0.08],
    inner: 0,
    fresnel: 0,
    glint: 0.06,
    glintExponent: 10,
    smooth: 0.15,
    aniso: 0,
    grit: 0.32,
  },
  // crystal: deep violet gem, glowing violet veins through a translucent body, a breathing core.
  {
    identity: hexToRgb('#D8B4FE'),
    body: [0.42, 0.18, 0.95],
    gloss: 1,
    albedo: 0.3,
    metal: 0.3,
    sheen: 0.15,
    edgeDark: 0,
    crease: 0,
    rimLine: 2.4,
    core: 0.7,
    halo: 1.5,
    pulse: 0.45,
    grain: 1.2,
    veinSites: 7,
    vein: 3.1,
    crackle: 0.7,
    crackleScale: 3.1,
    veinWidth: 0.016,
    veinLip: 0,
    veinColor: [0.74, 0.36, 1],
    inner: 0.5,
    fresnel: 0.3,
    glint: 0.85,
    glintExponent: 110,
    smooth: 0.35,
    aniso: 0,
    grit: 0,
  },
];

/**
 * How a hit, damage and the rock's own light read, shared by both backends.
 * A hit lights the struck point white-hot (a burning spot with a soft bloom
 * round it, the facets nearest it glowing a little) and fades over `flashMs`;
 * damage spreads glowing fissures from a fault on its rim.
 */
export const ROCK_LIGHT = {
  /**
   * Flash lifetime: the feel spec asks 50–100 ms. It burns at full strength
   * for `flashHold` of that, so even a 30 fps frame catches the peak, then fades.
   */
  flashMs: 90,
  flashHold: 0.35,
  /** Light added at full flash on the facet facing the blow. */
  flashGain: 0.95,
  /** How tightly the facet flash hugs the hit direction (cosine power). */
  flashFocus: 11,
  /** The whole rock lifts this share of the facet flash. */
  flashFloor: 0.03,
  /** The flash is the canon's hot orange, leaning this far toward the mineral. */
  flashTint: 0.4,
  /**
   * The burning spot where the bolt landed: a hot core `spotCore` wide (squared
   * rock-local radius) at `spotGain`, inside a bloom `spotBloom` wide at
   * `bloomGain`, just inside the rim at `spotInset` of the radius.
   */
  spotCore: 0.025,
  spotGain: 2.8,
  spotBloom: 0.12,
  bloomGain: 0.9,
  spotInset: 0.9,
  /** Crease lines are this share of the rock's radius wide, within the clamp, never under a pixel. */
  edgeWidth: 0.016,
  edgeWidthMin: 0.3,
  edgeWidthMax: 0.85,
  /** The silhouette rim fades inward over this share of the rock's radius, within the clamp (pixels). */
  rimWidth: 0.07,
  rimWidthMin: 1.5,
  rimWidthMax: 7,
  /**
   * Fissures burn this much brighter, and this much wider, at full damage:
   * the cracks that spread from a rock's fault are how wear reads.
   */
  veinDamage: 1.5,
  veinDamageWidth: 1.8,
  /**
   * Fissures never draw under this many device pixels wide; thinner ones fade
   * instead, but a major vein keeps at least `veinCoverageFloor` of its light,
   * so a small rock still shows its network.
   */
  veinMinPixels: 0.9,
  veinCoverageFloor: 0.5,
  /**
   * The fine crackle is this share of a vein's width, burns `crackleDamage`
   * brighter at full damage, and fades in as the rock grows from
   * `crackleFromPixels` to `crackleFullPixels` device pixels in radius, so a
   * pebble never turns to noise.
   */
  crackleWidth: 0.55,
  crackleDamage: 1.0,
  crackleFromPixels: 12,
  crackleFullPixels: 34,
  /** Rough stone's grain is about this many device pixels across. */
  gritPixels: 2.2,
  /** Brushed metal's grain runs this many soft bands per rock-local unit across the brushing. */
  brushCells: 7,
  /** A fissure's soft glow reaches this many core widths. */
  veinGlow: 3.5,
  /** A rock's halo reaches this many radii (the glow's falloff radius). */
  haloReach: 1.3,
  /** A hit lights a halo this bright round any rock at full flash: the blow's burst of light. */
  flashHalo: 0.8,
  /** The silhouette's rim keeps this share of its light on the side facing the key. */
  rimLineFloor: 0.38,
  /** Facets dim by up to this share as damage rises. */
  damageDim: 0.42,
  /** Exponent of the broad sheen lobe. */
  sheenExponent: 7,
  /** Core pulse period, in seconds. */
  pulsePeriod: 2.6,
  /** White-hot color of a rock about to shatter (and of fresh shards), times its heat. */
  heatColor: [1.7, 1.6, 1.5] as Rgb,
  /** Heat keeps this share of the mineral's hue. */
  heatTint: 0.3,
  /**
   * Heat multiplies the lit body by up to `1 + heatGain` and adds `heatLift` of
   * the heat color on top, so a white-hot rock keeps its facets instead of
   * going flat.
   */
  heatGain: 1.4,
  heatLift: 0.3,
} as const;

/**
 * The tight dark shadow round a rock's foot, which pins it to the floor: its
 * outline spread `spread` times, set `offset` of its lift away from the key, at
 * `alpha` out to `core` of the spread outline and fading to nothing at its edge.
 * The rock's floor light carries the wide soft shadow past it (`FLOOR_LIGHT.rock`).
 */
export const ROCK_CONTACT_SHADOW = { spread: 1.14, core: 0.7, offset: 0.62, alpha: 0.7 } as const;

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

/** Rim band width of a rock `sizePixels` device pixels in radius, in device pixels. */
export function rockRimWidth(sizePixels: number): number {
  return Math.min(
    ROCK_LIGHT.rimWidthMax,
    Math.max(ROCK_LIGHT.rimWidthMin, sizePixels * ROCK_LIGHT.rimWidth)
  );
}

/** Crease line width of a rock of radius `size`, in world units. */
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
  table(SURFACES, (s) => s.edgeDark, 'SURFACE_EDGE_DARK'),
  table(SURFACES, (s) => s.crease, 'SURFACE_CREASE'),
  table(SURFACES, (s) => s.rimLine, 'SURFACE_RIM_LINE'),
  table(SURFACES, (s) => s.core, 'SURFACE_CORE'),
  table(SURFACES, (s) => s.pulse, 'SURFACE_PULSE'),
  table(SURFACES, (s) => s.grain, 'SURFACE_GRAIN'),
  table(SURFACES, (s) => s.veinSites, 'SURFACE_VEIN_SITES'),
  table(SURFACES, (s) => s.vein, 'SURFACE_VEIN'),
  table(SURFACES, (s) => s.veinWidth, 'SURFACE_VEIN_WIDTH'),
  table(SURFACES, (s) => s.crackle, 'SURFACE_CRACKLE'),
  table(SURFACES, (s) => s.crackleScale, 'SURFACE_CRACKLE_SCALE'),
  table(SURFACES, (s) => s.veinLip, 'SURFACE_VEIN_LIP'),
  table(SURFACES, (s) => s.inner, 'SURFACE_INNER'),
  table(SURFACES, (s) => s.fresnel, 'SURFACE_FRESNEL'),
  table(SURFACES, (s) => s.glint, 'SURFACE_GLINT'),
  table(SURFACES, (s) => s.glintExponent, 'SURFACE_GLINT_EXPONENT'),
  table(SURFACES, (s) => s.smooth, 'SURFACE_SMOOTH'),
  table(SURFACES, (s) => s.aniso, 'SURFACE_ANISO'),
  table(SURFACES, (s) => s.grit, 'SURFACE_GRIT'),
  vectorTable(SURFACES, (s) => s.body, 'SURFACE_BODY'),
  vectorTable(SURFACES, (s) => s.veinColor, 'SURFACE_VEIN_COLOR'),
].join('\n');
