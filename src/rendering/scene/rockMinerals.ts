/**
 * What each mineral looks like as a lit rock: how its faces take the light and
 * what burns in it. Every mineral is one solid mass: a wide hot rim and bright
 * chipped planes toward the key, falling across the body to a deep tint of its
 * own color with light left in it. They differ in what the faces are made of:
 * cyan ice is dark and clear, near black at its heart, held in a web of fine white veins
 * with a few more sunk deeper in it, and it goes white with frost as it is hurt; gold metal
 * is a hammered nugget, dented all over, that mirrors a sky (`rockLight.ts`), so glints slip
 * over it as it turns; orange
 * rubble is dark, matte and pitted, and blows light the seams in it; violet crystal is
 * a cluster of prisms with light climbing them from the root. Damage has its
 * own form in each, and a rock about to go gapes and beats with light. The shapes are cut in `rockForms.ts`. Both world backends
 * read these tables, the WebGL2 shaders through `ROCK_MINERAL_GLSL`, which is
 * string-built from the same numbers.
 */

import type { AsteroidMaterial } from '../../../shared-types';
import { glslFloat, glslVec3, hexToRgb, type Rgb } from './shading';

/**
 * Row value of a rock's mineral; `plain` is a rock with no material, `slag` a falling meteor's
 * burning crust, which no deposit is made of.
 */
export const ROCK_MINERAL = {
  plain: 0,
  ice: 1,
  metal: 2,
  rubble: 3,
  crystal: 4,
  slag: 5,
} as const;
export type RockMineralId = (typeof ROCK_MINERAL)[keyof typeof ROCK_MINERAL];

interface RockSurface {
  identity: Rgb;
  /** A face square to the key light. Kept below white, so hits and heat have room above it. */
  lit: Rgb;
  /** A face turned away from it: the mineral's near-black. */
  deep: Rgb;
  /** The lambert a face starts to lighten at, and where it is fully lit. */
  litFrom: number;
  litTo: number;
  /** Hot light in the veins and at their joints. */
  veinColor: Rgb;
  /** Light along the few seams that burn, and along the faint rest. */
  vein: number;
  hairline: number;
  /** Share of seams that burn; the rest are faint or, past `hairShare`, not lit at all. */
  veinShare: number;
  hairShare: number;
  /** Burning seam core width, in rock-local units. */
  veinWidth: number;
  /** Darkening in the valley between two blocks. */
  cleft: number;
  /** Hot rim along the side of the outline that faces the key, gone on the far side. */
  rim: number;
  /** Sharp highlight strength and exponent. */
  glint: number;
  glintExponent: number;
  /** Fine grain darkening the faces: rough stone. */
  grit: number;
  /** How far a big face keeps its own slope, how far its chips tilt, and how the mass rounds off. */
  relief: number;
  chipTilt: number;
  dome: number;
  /** How deep each chip is dished: hammered metal. */
  dent: number;
  /** Chips per unit on a middling rock, and how short they are along the grain. */
  chips: number;
  stretch: number;
  /** Share of the chipped edges that burn, and how bright the lit ones' bevels are. */
  burn: number;
  bevel: number;
  /** Width of a wide-open crack, in rock-local units, and the share of cracks that open. */
  crackWidth: number;
  crackShare: number;
  /** Light the floor throws back on the far side. */
  fill: Rgb;
  /** Emissive core at the root, and the share of it that breathes. */
  core: number;
  pulse: number;
  /** Soft glow on the floor round the rock. */
  halo: number;
}

const SURFACES: readonly RockSurface[] = [
  // plain: slate, matte.
  {
    identity: hexToRgb('#94A3B8'),
    lit: [0.5, 0.56, 0.66],
    deep: [0.035, 0.042, 0.06],
    litFrom: 0.3,
    litTo: 0.92,
    veinColor: [0.66, 0.78, 0.92],
    vein: 0.2,
    hairline: 0.06,
    veinShare: 0.1,
    hairShare: 0.4,
    veinWidth: 0.012,
    cleft: 0.7,
    rim: 0.55,
    glint: 0.12,
    glintExponent: 12,
    grit: 0.35,
    relief: 0.8,
    chipTilt: 0.42,
    dome: 0.7,
    dent: 0,
    chips: 3.0,
    stretch: 1,
    burn: 0,
    bevel: 0.5,
    crackWidth: 0.022,
    crackShare: 0.45,
    fill: [0.05, 0.06, 0.09],
    core: 0,
    pulse: 0,
    halo: 0,
  },
  // ice
  {
    identity: hexToRgb('#A5F3FC'),
    lit: [0.12, 0.66, 0.98],
    deep: [0.004, 0.045, 0.14],
    litFrom: 0.42,
    litTo: 0.98,
    veinColor: [0.42, 0.9, 1.08],
    vein: 0.8,
    hairline: 0.34,
    veinShare: 1,
    hairShare: 1,
    veinWidth: 0.0105,
    cleft: 0.2,
    rim: 1.05,
    glint: 0.12,
    glintExponent: 90,
    grit: 0,
    relief: 0.75,
    chipTilt: 0.3,
    dome: 0.65,
    dent: 0,
    chips: 2.0,
    stretch: 0.75,
    burn: 0.3,
    bevel: 0.4,
    crackWidth: 0.02,
    crackShare: 0.45,
    fill: [0.006, 0.1, 0.22],
    core: 0.1,
    pulse: 0,
    halo: 0.55,
  },
  // metal
  {
    identity: hexToRgb('#FDE68A'),
    lit: [1.5, 0.98, 0.32],
    deep: [0.31, 0.158, 0.01],
    litFrom: 0.36,
    litTo: 0.88,
    veinColor: [1, 0.7, 0.22],
    vein: 0.95,
    hairline: 0.3,
    veinShare: 0.2,
    hairShare: 0.85,
    veinWidth: 0.013,
    cleft: 0.8,
    rim: 0.95,
    glint: 0.5,
    glintExponent: 60,
    grit: 0.08,
    relief: 0.8,
    chipTilt: 0.07,
    dome: 0.5,
    dent: 0.78,
    chips: 2.2,
    stretch: 1,
    burn: 0.05,
    bevel: 0.8,
    crackWidth: 0.1,
    crackShare: 0.8,
    fill: [0.23, 0.122, 0.01],
    core: 0,
    pulse: 0,
    halo: 0.3,
  },
  // rubble
  {
    identity: hexToRgb('#FDBA74'),
    lit: [0.68, 0.262, 0.125],
    deep: [0.046, 0.022, 0.018],
    litFrom: 0.28,
    litTo: 0.9,
    veinColor: [1, 0.2, 0.025],
    vein: 1.12,
    hairline: 0.1,
    veinShare: 0.07,
    hairShare: 0.2,
    veinWidth: 0.03,
    cleft: 0.95,
    rim: 0.75,
    glint: 0,
    glintExponent: 10,
    grit: 0.55,
    relief: 0.75,
    chipTilt: 0.5,
    dome: 0.8,
    dent: 0,
    chips: 3.4,
    stretch: 1,
    burn: 0.03,
    bevel: 0.35,
    crackWidth: 0.042,
    crackShare: 0.5,
    fill: [0.06, 0.026, 0.024],
    core: 0,
    pulse: 0,
    halo: 0.28,
  },
  // crystal
  {
    identity: hexToRgb('#D8B4FE'),
    lit: [0.7, 0.29, 1.22],
    deep: [0.075, 0.016, 0.22],
    litFrom: 0.26,
    litTo: 0.84,
    veinColor: [0.74, 0.38, 1],
    vein: 0.85,
    hairline: 0.2,
    veinShare: 0.3,
    hairShare: 0.8,
    veinWidth: 0.017,
    cleft: 0.7,
    rim: 1.1,
    glint: 0.4,
    glintExponent: 70,
    grit: 0,
    relief: 0.9,
    chipTilt: 0.22,
    dome: 0.3,
    dent: 0,
    chips: 3.6,
    stretch: 0.3,
    burn: 0.2,
    bevel: 0.6,
    crackWidth: 0.08,
    crackShare: 0.75,
    fill: [0.13, 0.03, 0.3],
    core: 1,
    pulse: 0.35,
    halo: 0.75,
  },
  // slag: a dark red crust split by white-hot seams, its rim on fire.
  {
    identity: hexToRgb('#FF5A1F'),
    lit: [0.92, 0.2, 0.08],
    deep: [0.1, 0.014, 0.008],
    litFrom: 0.28,
    litTo: 0.9,
    veinColor: [1, 0.66, 0.34],
    vein: 1.5,
    hairline: 0.3,
    veinShare: 0.45,
    hairShare: 0.6,
    veinWidth: 0.032,
    cleft: 0.95,
    rim: 1,
    glint: 0.1,
    glintExponent: 12,
    grit: 0.5,
    relief: 0.75,
    chipTilt: 0.5,
    dome: 0.8,
    dent: 0,
    chips: 3.4,
    stretch: 1,
    burn: 0.35,
    bevel: 0.35,
    crackWidth: 0.022,
    crackShare: 0.45,
    fill: [0.26, 0.05, 0.012],
    core: 0.6,
    pulse: 0,
    halo: 0,
  },
];

/** How a hit, damage and the rock's own light read, shared by both backends. */
export const ROCK_LIGHT = {
  /**
   * Flash lifetime: the feel spec asks 50 to 100 ms. It burns at full strength
   * for `flashHold` of that, so even a 30 fps frame catches the peak, then fades.
   */
  flashMs: 100,
  flashHold: 0.55,
  /** The hot spot a blow leaves on the surface: its light at full flash, and how far it falls off over, in radii. */
  flashGain: 0.6,
  flashReach: 0.52,
  /** The blow's light spilling over the faces turned toward it, and how far it reaches. */
  spillGain: 1.5,
  spillReach: 0.75,
  /** It shines from this far above the struck point, this far out along the blow. */
  spillHeight: 0.42,
  spillOut: 1.12,
  /** The burning contact point, just inside the rim: hot core and bloom (squared radii). */
  spotCore: 0.006,
  spotBloom: 0.04,
  spotGain: 2.2,
  /** On a rock wider than this radius (world units) the contact point grows no further. */
  spotFullSize: 46,
  /** Light thrown on a face lifts its brightest channel no higher: it keeps its mineral's hue. */
  thrownPeak: 1.15,
  /** Nor past this many times what it was, plus a little: a rock lit by a blow keeps its dark side. */
  thrownLift: 1.7,
  thrownFloor: 0.2,
  /** The pit it leaves glows, cooling, for `scorchMs`. */
  scorchMs: 880,
  scorchSize: 0.02,
  scorchGain: 1.5,
  /** The dent a hard knock leaves, as a share of the rock's radius. */
  scarReach: 0.34,
  /** Rim band: this share of the radius wide, within the clamp (device pixels). */
  rimWidth: 0.045,
  rimWidthMin: 1.2,
  rimWidthMax: 5,
  /** A share of the rim's light stays on the side facing the key. */
  rimFloor: 0.08,
  /** Seams never draw under this many device pixels wide; thinner ones fade instead. */
  veinMinPixels: 1,
  /** A burning seam's soft glow reaches this many core widths. */
  veinGlow: 4,
  /** Hairline seams fade in as the rock grows from the first to the second radius (device pixels). */
  hairFromPixels: 14,
  hairFullPixels: 44,
  /** Damage lights this many times more seams, this much brighter, near where it spread. */
  veinDamage: 0.3,
  /** Cracks across the faces: cells per unit, and light at full damage. */
  crackScale: 1.9,
  crackGain: 0.95,
  /** A bite's walls glow, hottest at the bottom of the cut. */
  biteGlow: 1.1,
  /** Faces dim by up to this share as damage rises, so the burning cracks carry a failing rock. */
  damageDim: 0.35,
  /**
   * Past the first of these shares of lost health a rock is about to go: its joints gape, and light
   * beats in it `failBeats` times a second, between the two heats.
   */
  failFrom: 0.74,
  failFull: 0.8,
  failBeats: 2,
  failHeat: [0.12, 0.62],
  /** It trembles by this share of its radius. */
  failTremble: 0.014,
  /** Core pulse period, in seconds. */
  pulsePeriod: 2.6,
  /** Heat (a rock about to give, a shard just thrown) opens every seam and lifts the faces a little. */
  heatVein: 0.9,
  heatLift: 0.45,
  /** Rough stone's grain is about this many device pixels across. */
  gritPixels: 2.4,
  /** A rock's halo reaches this many radii (the glow's falloff radius). */
  haloReach: 1.25,
  /** A hit lights a halo this bright round any rock at full flash. */
  flashHalo: 0.7,
  /** Light from a burst nearby, on faces turned toward it, at the body's own color. */
  burstGain: 1.7,
  /** A burst shines from this high over the floor, in world units. */
  burstHeight: 34,
} as const;

/**
 * The shadow round a rock's foot and the one it casts. The contact is tight and
 * dark, which pins the rock to the floor: `contact` strong out to `core` of
 * `spread` times the outline, then gone at its edge; the rock's floor light
 * carries the wide soft shadow past it (`FLOOR_LIGHT.rock`). The cast shadow is
 * the outline set `reach` of the lift plus relief away from the key, feathered by `soft`.
 * A chip flies close over the floor and hides little light: under `smallTo` world units
 * a body's shadow thins, down to the share `small`, so debris never sits on a black disc.
 */
export const ROCK_SHADOW = {
  spread: 1.16,
  core: 0.7,
  contact: 0.7,
  reach: 0.34,
  soft: 0.13,
  small: 0.3,
  smallFrom: 4,
  smallTo: 26,
} as const;

/** How far a rock with this share of its health gone is into its last stage: 0 before it, 1 well in. */
export function rockFailing(damage: number): number {
  const t = (damage - ROCK_LIGHT.failFrom) / (ROCK_LIGHT.failFull - ROCK_LIGHT.failFrom);
  const at = Math.min(1, Math.max(0, t));
  return at * at * (3 - 2 * at);
}

export function rockMineralId(material: AsteroidMaterial | undefined): RockMineralId {
  return material ? ROCK_MINERAL[material] : ROCK_MINERAL.plain;
}

export function rockSurface(mineral: number): RockSurface {
  const surface = SURFACES[mineral];
  if (!surface) {
    throw new Error(`No rock surface for mineral ${mineral}`);
  }
  return surface;
}

/** How dark the shadow of a body `size` world units in radius is; the shadow's vertex shader has the same rule. */
export function rockShadowDepth(size: number): number {
  const t = Math.min(
    1,
    Math.max(0, (size - ROCK_SHADOW.smallFrom) / (ROCK_SHADOW.smallTo - ROCK_SHADOW.smallFrom))
  );
  return ROCK_SHADOW.small + (1 - ROCK_SHADOW.small) * t * t * (3 - 2 * t);
}

/** Rim band width of a rock `sizePixels` device pixels in radius, in device pixels. */
export function rockRimWidth(sizePixels: number): number {
  return Math.min(
    ROCK_LIGHT.rimWidthMax,
    Math.max(ROCK_LIGHT.rimWidthMin, sizePixels * ROCK_LIGHT.rimWidth)
  );
}

/** A mineral's look, for bursts and other effects in its color. */
export function mineralLook(material: AsteroidMaterial | undefined): RockSurface {
  return rockSurface(rockMineralId(material));
}

type NumberKey = {
  [K in keyof RockSurface]: RockSurface[K] extends number ? K : never;
}[keyof RockSurface];
type ColorKey = Exclude<keyof RockSurface, NumberKey>;

function table(key: NumberKey): string {
  return `const float ROCK_${constant(key)}[${SURFACES.length}] = float[${SURFACES.length}](${SURFACES.map(
    (row) => glslFloat(row[key])
  ).join(', ')});`;
}

function colorTable(key: ColorKey): string {
  return `const vec3 ROCK_${constant(key)}[${SURFACES.length}] = vec3[${SURFACES.length}](${SURFACES.map(
    (row) => glslVec3(row[key])
  ).join(', ')});`;
}

function constant(key: string): string {
  return key.replace(/[A-Z]/gu, (letter) => `_${letter}`).toUpperCase();
}

const NUMBERS: readonly NumberKey[] = [
  'litFrom',
  'litTo',
  'vein',
  'hairline',
  'veinShare',
  'hairShare',
  'veinWidth',
  'cleft',
  'rim',
  'glint',
  'glintExponent',
  'grit',
  'relief',
  'chipTilt',
  'dome',
  'dent',
  'chips',
  'stretch',
  'burn',
  'bevel',
  'crackWidth',
  'crackShare',
];

/** The table as GLSL constant arrays (`ROCK_LIT_FROM[m]`), indexed by the row's mineral id. */
export const ROCK_MINERAL_GLSL = [
  ...NUMBERS.map(table),
  ...(['identity', 'lit', 'deep', 'veinColor', 'fill'] as const).map(colorTable),
].join('\n');
