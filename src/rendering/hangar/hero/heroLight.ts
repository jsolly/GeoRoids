/**
 * How the hangar's hero models take light (art canon, "Menu stage"): play's own
 * key, fill and highlight shoulder, on surfaces that have a finish and a
 * relief. Every hard edge is rounded, so it catches a line of light; plates bow a
 * hair, tilt and meet in grooves, so no two answer a lamp alike; paint is a flat
 * coat with hard-edged chips through its primer to steel; bare steel, copper
 * and heat-stained bells mirror the bay's lamps in their own color; mechanisms
 * and rubber stay rough and dark. The stage adds the key's cast shadow, contact
 * shadow between parts, a cool rim from behind, a warm fill from the bay's
 * lamps, the glow of a module under the pointer and the spark of a module's
 * mount as it seats.
 *
 * `shadeHero` and `HERO_LIGHT_GLSL` are the same expression, so the WebGL2
 * renderer and the Canvas 2D twin draw one picture.
 */

import {
  glslFloat,
  glslVec3,
  hexToRgb,
  KEY_LIGHT,
  type Rgb,
  SHADING,
  tonemapShoulder,
} from '../../scene/shading';
import { STAGE_FLOOR_Z } from '../hangarModel';
import { HERO, type HeroMaterial, type Vec3 } from './solid';

interface Finish {
  readonly base: Readonly<Rgb>;
  /** 0 dielectric, 1 metal: a metal mirrors the bay in its own color. */
  readonly metal: number;
  /** Spread of its highlight and of the mirrored bay, 0 sharp to 1 matte. */
  readonly rough: number;
  /** Strength of a clear glossy coat over it. */
  readonly coat: number;
  /** How far paint chips back from an edge; 0 for bare materials. */
  readonly chip: number;
  /** Strength of plate seams, rivets and plate-to-plate tone. */
  readonly plates: number;
  readonly glow: number;
}

/** Paint, light and glow take the crew color; `base` scales it for those. */
const FINISH: Readonly<Record<HeroMaterial, Finish>> = {
  [HERO.paint]: {
    base: [0.56, 0.43, 0.455],
    metal: 0,
    rough: 0.56,
    coat: 0.22,
    chip: 1,
    plates: 1,
    glow: 0,
  },
  [HERO.ceramic]: {
    base: [0.58, 0.56, 0.52],
    metal: 0,
    rough: 0.66,
    coat: 0.1,
    chip: 0.8,
    plates: 1,
    glow: 0,
  },
  [HERO.steel]: {
    base: [0.4, 0.41, 0.43],
    metal: 1,
    rough: 0.42,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.mech]: {
    base: [0.085, 0.09, 0.1],
    metal: 0.35,
    rough: 0.6,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.glass]: {
    base: [0.015, 0.035, 0.055],
    metal: 0,
    rough: 0.03,
    coat: 1,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.hot]: {
    base: [0, 0, 0],
    metal: 0,
    rough: 1,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 1,
  },
  [HERO.light]: {
    base: [0, 0, 0],
    metal: 0,
    rough: 1,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 1,
  },
  [HERO.rubber]: {
    base: [0.022, 0.024, 0.028],
    metal: 0,
    rough: 0.82,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.copper]: {
    base: [0.72, 0.38, 0.22],
    metal: 1,
    rough: 0.3,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.amber]: {
    base: [0.8, 0.42, 0.06],
    metal: 0,
    rough: 0.46,
    coat: 0.5,
    chip: 0.7,
    plates: 0,
    glow: 0,
  },
  [HERO.slate]: {
    base: [0.075, 0.09, 0.108],
    metal: 0,
    rough: 0.55,
    coat: 0.2,
    chip: 0.9,
    plates: 1,
    glow: 0,
  },
  [HERO.lamp]: {
    base: [0, 0, 0],
    metal: 0,
    rough: 1,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 1,
  },
  [HERO.stencil]: {
    base: [0.5, 0.52, 0.53],
    metal: 0,
    rough: 0.7,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.foil]: {
    base: [0.86, 0.58, 0.2],
    metal: 0.72,
    rough: 0.3,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.deck]: {
    base: [0.015, 0.021, 0.029],
    metal: 0,
    rough: 0.62,
    coat: 0.05,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.heat]: {
    base: [0.6, 0.6, 0.6],
    metal: 1,
    rough: 0.28,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.carbon]: {
    base: [0.026, 0.028, 0.032],
    metal: 0,
    rough: 0.42,
    coat: 0.8,
    chip: 0.35,
    plates: 0,
    glow: 0,
  },
  [HERO.bore]: {
    base: [0.075, 0.07, 0.068],
    metal: 0.5,
    rough: 0.62,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.enamel]: {
    base: [0.56, 0.56, 0.58],
    metal: 0,
    rough: 0.4,
    coat: 0.7,
    chip: 0.9,
    plates: 0,
    glow: 0,
  },
  [HERO.bone]: {
    base: [0.66, 0.65, 0.61],
    metal: 0,
    rough: 0.5,
    coat: 0.35,
    chip: 0.7,
    plates: 0,
    glow: 0,
  },
  [HERO.cell]: {
    base: [0.012, 0.028, 0.105],
    metal: 0.25,
    rough: 0.2,
    coat: 0.55,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.lens]: {
    base: [0.05, 0.03, 0.09],
    metal: 0.6,
    rough: 0.08,
    coat: 1,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.floor]: {
    base: [0.05, 0.056, 0.066],
    metal: 0,
    rough: 0.5,
    coat: 0.12,
    chip: 0,
    plates: 0,
    glow: 0,
  },
};

/** Heat stains on a bell, from its cool throat flange (0) to the lip (1): bare, straw, bronze, violet, blue. */
const HEAT_STOPS: readonly (readonly [at: number, color: Readonly<Rgb>])[] = [
  [0, [0.58, 0.59, 0.6]],
  [0.24, [0.66, 0.53, 0.33]],
  [0.44, [0.56, 0.33, 0.2]],
  [0.62, [0.34, 0.24, 0.42]],
  [0.8, [0.2, 0.33, 0.52]],
  [1, [0.46, 0.49, 0.52]],
];

export const HERO_LIGHT = {
  /** Crew paint deepens the identity color by this power. */
  paintPower: 1.5,
  chipColor: [0.36, 0.37, 0.39] as Rgb,
  /** The primer that shows round a chip, before the bare steel. */
  primer: [0.14, 0.105, 0.085] as Rgb,
  primerReach: 0.0008,
  /** Chips reach this far in from an edge at most, in hull radii. */
  chipReach: 0.0062,
  /** Edges that meet the oncoming dust wear this many times further back. */
  leadingWear: 1.5,
  /** The flanks wear a deeper coat than the decks: its share of the paint, and its tint. */
  flankPaint: [0.72, 0.64, 0.72] as Rgb,
  /** One plate in this many was replaced and never painted to match; how far it fades to grey. */
  patchShare: 0.2,
  patchFade: 0.55,
  patchColor: [0.3, 0.34, 0.36] as Rgb,
  /** Sun and dust fade whole plates, each its own amount: how far toward its own grey, and how much darker. */
  weather: 0.42,
  weatherDark: 0.22,
  /** Dirt gathers in a ragged, hard-edged margin this far in from each seam at most, and this dark. */
  seamDirt: 0.26,
  seamDirtReach: 0.012,
  /** Paint also flakes where plates meet, this far in at most. */
  seamChip: 0.0036,
  /** Streaks the slipstream drags aft out of the seams: this dark. */
  streak: 0.18,
  /**
   * Access hatches: each plate splits into this many cells along and across, this share of them
   * holds a hatch `hatchInset` in from its cell, and some hatches are vents with slats.
   */
  hatchCells: [3, 2] as const,
  hatchShare: 0.36,
  hatchInset: 0.0075,
  hatchDepth: 0.5,
  hatchTone: 0.34,
  ventShare: 0.1,
  ventPitch: 0.0072,
  ventDepth: 0.62,
  /** Fine scratches along the hull, down to primer. */
  scratch: 0.3,
  /** Soot: where it starts, forward of the bells, where it is thickest, and how dark. */
  sootFrom: -0.22,
  sootFull: -0.72,
  soot: 0.55,
  /** Patches of dulled and rubbed finish break every reflection up. */
  roughen: 0.2,
  /** Every hard edge is rounded over this width, and its normal leans this far out at the corner. */
  bevel: 0.0052,
  bevelLean: 0.95,
  /** The thin line of worn light along it. */
  edgeWidth: 0.0026,
  edgeGain: 0.07,
  /** Plates bow outward, sit a little askew, and fall into the grooves between them. */
  pillow: 0.03,
  askew: 0.03,
  groove: 0.0042,
  grooveLean: 0.6,
  rivetLean: 0.55,
  /** Sheet metal is never quite flat: how far, and how often, a surface wanders. */
  warp: 0.016,
  warpScale: 9,
  /** Foil is crumpled over its blanket: how far it leans, and how fine the creases are. */
  crumple: 0.62,
  crumpleScale: 19,
  /** Width of one tow of carbon twill. */
  weave: 0.0065,
  /** Plates: length and height of the courses, seam half-width, rivet pitch and radius. */
  plateLength: 0.21,
  plateHeight: 0.105,
  seam: 0.0016,
  seamDepth: 0.5,
  /** The far lip of each seam catches the key. */
  seamLip: 0.12,
  plateTone: 0.16,
  rivetPitch: 0.021,
  rivetInset: 0.008,
  rivetRadius: 0.0021,
  /** Grime: how much it darkens, and how far soot reaches forward of the bells. */
  grime: 0.42,
  /** Fill from the whole bay, above and below. */
  sky: [0.15, 0.2, 0.28] as Rgb,
  ground: [0.035, 0.055, 0.07] as Rgb,
  /** Cool rim from behind the model, world axes. */
  rimDirection: unitRgb(0.5, 0.76, 0.42),
  rimColor: hexToRgb('#7DD3FC'),
  rimDiffuse: 0.75,
  rimEdge: 2.2,
  rimSpecular: 2.4,
  /** Warm fill from the bay's lamps, low on the near right. */
  warmDirection: unitRgb(0.78, -0.6, 0.12),
  warmColor: [1, 0.52, 0.2] as Rgb,
  warmGain: 0.42,
  warmSpecular: 0.7,
  /** The share of the low-key fire's edge light that washes over whole faces. */
  warmWash: 0.3,
  /** The key: its color and strength on a surface turned full to it, and its highlight's. */
  keyColor: [1.66, 1.46, 1.2] as Rgb,
  keySpecular: 2.6,
  specularMost: 5,
  /**
   * The bay mirrored in metal and gloss: rows of overhead lamps, by how far behind the zenith each
   * hangs (y over z) and how bright it burns, a lit horizon, wall lamps and a dark floor.
   */
  strip: [5.6, 5.9, 6.3] as Rgb,
  strips: [
    [-0.95, 0.5],
    [0.12, 0.8],
    [1.22, 1],
    [2.5, 0.85],
  ] as const,
  stripHalfWidth: 0.15,
  /** Each row is broken into lamps this far apart (x over z), lit for this share of it. */
  lampPitch: 1.35,
  lampShare: 0.74,
  horizon: [0.34, 0.44, 0.52] as Rgb,
  ceiling: [0.05, 0.07, 0.1] as Rgb,
  deck: [0.04, 0.075, 0.09] as Rgb,
  hotColor: [1.5, 1.95, 2.05] as Rgb,
  /** What a hot throat paints on the wall of its bell: near it, then where the metal only glows. */
  boreNear: [0.75, 1.15, 1.25] as Rgb,
  boreFar: [0.62, 0.17, 0.045] as Rgb,
  lampColor: [2, 1.35, 0.7] as Rgb,
  lightGain: 1.75,
  /** A module under the pointer. */
  highlightFill: 0.008,
  highlightEdge: 0.085,
  /** A module held up for comparison: how much of its own surface goes, its glow and its lit edges. */
  ghostClear: 0.62,
  ghostFill: 0.05,
  ghostLine: 0.9,
  /** Seat flash: a hot collar at the mount, not the whole part. */
  flashColor: [2.4, 1.9, 1.2] as Rgb,
  flashReach: 0.13,
  /** How dark the key's shadow falls. */
  shadow: 0.86,
  /**
   * The bay is dark but for pools of light: each lamp's middle on the floor (x, y), its reach and
   * its color. Between them only this much is left, and all of it fades into the haze with distance.
   */
  bayLevel: 0.1,
  pools: [
    { at: [0, 0.1], reach: 2, color: [0.3, 0.36, 0.42] },
    { at: [-2.5, 2.1], reach: 0.95, color: [0.74, 0.42, 0.19] },
    { at: [2.5, 2.1], reach: 0.95, color: [0.74, 0.42, 0.19] },
    { at: [0, 3.9], reach: 1.5, color: [0.36, 0.72, 0.95] },
    { at: [-5, 3.4], reach: 1.3, color: [0.2, 0.42, 0.62] },
    { at: [5, 3.4], reach: 1.3, color: [0.2, 0.42, 0.62] },
  ] as readonly { at: readonly [number, number]; reach: number; color: Rgb }[],
  fogColor: hexToRgb('#070E1A'),
  fogNear: 1.6,
  fogFar: 7,
  fogMost: 0.82,
  /** Behind the glass: the unlit cabin, its instruments' two lights, and what the glow of the panel reaches. */
  cabin: [0.006, 0.013, 0.018] as Rgb,
  consoleCool: [0.35, 1.5, 1.45] as Rgb,
  consoleWarm: [1.7, 0.85, 0.25] as Rgb,
  cabinLight: [1.35, 1.36, 1.34] as Rgb,
  panelReach: 0.05,
  /** Switches stand this far apart on a console, and this share of them is lit. */
  switchPitch: 0.0085,
  switchLit: 0.42,
  /** The pad's ring of lamps: how far from the middle, and the distance its light halves over. */
  ringRadius: 1.12,
  ringReach: 0.34,
  ringWidth: 0.026,
  /** The deck's grid: line half-widths in model units, minor and every fourth. */
  gridMinor: 0.0022,
  gridMajor: 0.0042,
  gridColor: [0.2, 0.33, 0.42] as Rgb,
  /** The lines sink toward the middle, so the machine standing there owns the light: the share left, and where they are whole. */
  gridSunk: 0.34,
  gridWhole: 1.02,
  /** The key's pool on the deck: how much brighter its middle is, and how far it reaches. */
  deckPool: 2.6,
  deckPoolReach: 0.8,
  foreColor: hexToRgb('#5EEAD4'),
  portColor: hexToRgb('#C4B5FD'),
  ringColor: hexToRgb('#CCFBF1'),
} as const;

function unitRgb(x: number, y: number, z: number): Rgb {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

const C = [0, 1, 2] as const;

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function hash3(x: number, y: number, z: number): number {
  let h =
    (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash3(ix, iy, iz) * (1 - ux) + hash3(ix + 1, iy, iz) * ux;
  const b = hash3(ix, iy + 1, iz) * (1 - ux) + hash3(ix + 1, iy + 1, iz) * ux;
  const c = hash3(ix, iy, iz + 1) * (1 - ux) + hash3(ix + 1, iy, iz + 1) * ux;
  const d = hash3(ix, iy + 1, iz + 1) * (1 - ux) + hash3(ix + 1, iy + 1, iz + 1) * ux;
  return (a * (1 - uy) + b * uy) * (1 - uz) + (c * (1 - uy) + d * uy) * uz;
}

/** Ragged at two scales: what a flake, a scrape and a dirt line all follow. */
function wearNoise(p: Vec3): number {
  return (
    valueNoise(p[0] * 74 + 3, p[1] * 74, p[2] * 74) * 0.58 +
    valueNoise(p[0] * 197, p[1] * 197 + 7, p[2] * 197) * 0.42
  );
}

/** A roughness once the normal turns by `curve` within one pixel: the highlight spreads, so it never breaks into dashes. */
function spreadBy(rough: number, curve: number): number {
  return (rough ** 4 + Math.min(0.2, curve * curve * 0.5)) ** 0.25;
}

export interface HeroSurface {
  material: HeroMaterial;
  /** 0..1 facet tone. */
  tone: number;
  /** Distance to the nearest hard edge. */
  edge: number;
  /** Model-space position, and the unit normal of the rounded surface, facing the viewer. */
  p: [number, number, number];
  n: [number, number, number];
  /** The way in from the nearest hard edge, along the surface; zero where there is none. */
  inward: [number, number, number];
  /** Model axes into hero space, and hero space into shading axes (x right, y down, z to the viewer): 3 by 3, column-major. */
  turn: Float32Array;
  toShade: Float32Array;
  /** The point itself in hero space, whose origin is the middle of the turntable. */
  at: [number, number, number];
  /** Unit direction to the eye, model space. */
  sight: [number, number, number];
  /** Unit direction to the eye, world axes. */
  view: [number, number, number];
  /** Model units per pixel here, for soft-edged markings. */
  pixel: number;
  /** How far the smooth normal turns within one pixel, radians: a thin tube turns right round. */
  curve: number;
  /** 1 lit by the key, 0 in its shadow. */
  key: number;
  /** The share of the lamp's light that reaches here past the model's own parts. */
  lamp: number;
  /** 1 open, 0 closed in by other parts. */
  open: number;
  identity: Readonly<Rgb>;
  glow: number;
  /** Hover light to 1; past 1 the part is a module held up for comparison. */
  highlight: number;
  /** Seat flash, already falling off with distance from the mount. */
  flash: number;
}

const base: Rgb = [0, 0, 0];
const inner: Rgb = [0, 0, 0];
const NONE: Rgb = [0, 0, 0];
const relief: [number, number, number] = [0, 0, 1];
const world: [number, number, number] = [0, 0, 1];
const smoothWorld: [number, number, number] = [0, 0, 1];
const shade: [number, number, number] = [0, 0, 1];
const eye: [number, number, number] = [0, 0, 1];
const lampward: [number, number, number] = [0, 0, 0];
const mirror: Rgb = [0, 0, 0];
const clear: Rgb = [0, 0, 0];

/** How sharp the clear coat mirrors the bay, and how much of the relief under it the coat levels out. */
const COAT_ROUGH = 0.09;
const COAT_BLEND = 0.55;

function rotate(m: Float32Array, v: Vec3, out: [number, number, number]): void {
  for (const i of C) {
    out[i] = (m[i] as number) * v[0] + (m[3 + i] as number) * v[1] + (m[6 + i] as number) * v[2];
  }
}

function normalize(v: [number, number, number]): void {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  for (const i of C) {
    v[i] /= length;
  }
}

/** The highlight of a light toward `l` on a surface turned to `n`, seen from `v`, spread by `rough`. */
function gleam(n: Vec3, v: Vec3, l: Vec3, rough: number): number {
  const lightward = Math.max(n[0] * l[0] + n[1] * l[1] + n[2] * l[2], 0);
  const [hx, hy, hz] = [v[0] + l[0], v[1] + l[1], v[2] + l[2]];
  const half = Math.max(
    (n[0] * hx + n[1] * hy + n[2] * hz) / Math.max(1e-4, Math.hypot(hx, hy, hz)),
    0
  );
  const a2 = Math.max(0.012, rough * rough) ** 2;
  const d = half * half * (a2 - 1) + 1;
  const toEye = Math.max(n[0] * v[0] + n[1] * v[1] + n[2] * v[2], 0.05);
  const k = (rough + 1) ** 2 / 8;
  const seen = 1 / ((lightward * (1 - k) + k) * (toEye * (1 - k) + k));
  return Math.min(HERO_LIGHT.specularMost, (a2 / (Math.PI * d * d)) * seen * 0.25 * lightward);
}

/** The heat stain `along` a bell. */
function heatStain(along: number, out: Rgb): void {
  for (const c of C) {
    let value = (HEAT_STOPS[0] as (typeof HEAT_STOPS)[number])[1][c];
    for (let i = 1; i < HEAT_STOPS.length; i++) {
      const [from] = HEAT_STOPS[i - 1] as (typeof HEAT_STOPS)[number];
      const [to, color] = HEAT_STOPS[i] as (typeof HEAT_STOPS)[number];
      value += (color[c] - value) * smooth(from, to, along);
    }
    out[c] = value;
  }
}

/** The bay as a mirror sees it along (x, y, z), blurred by `rough`. */
function bay(x: number, y: number, z: number, rough: number, out: Rgb): void {
  const L = HERO_LIGHT;
  const horizon = Math.exp(-((z * (4.2 - 2.6 * rough)) ** 2));
  let lamps = 0;
  if (z > 0.05) {
    const q = y / z;
    const soft = 0.04 + rough * 0.8;
    for (const [offset, level] of L.strips) {
      lamps +=
        level *
        (1 - smooth(L.stripHalfWidth - soft * 0.5, L.stripHalfWidth + soft, Math.abs(q - offset)));
    }
    const along = x / z / L.lampPitch;
    const gap = Math.abs(along - Math.floor(along) - 0.5);
    lamps *= 1 - smooth(L.lampShare * 0.5 - soft * 0.2, L.lampShare * 0.5 + soft, gap);
    lamps *= (1 - smooth(3, 5, Math.abs(x / z))) * smooth(0.05, 0.22, z) * (1 - rough) ** 2;
  }
  for (const c of C) {
    out[c] =
      (z > 0
        ? L.ceiling[c] + (L.horizon[c] - L.ceiling[c]) * horizon
        : L.deck[c] + (L.horizon[c] * 0.55 - L.deck[c]) * horizon) +
      L.strip[c] * lamps;
  }
}

/** Light a bay color by the lamp pools it stands in, and fade it into the haze round the turntable. */
export function bayFog(color: Rgb, x: number, y: number): Rgb {
  const L = HERO_LIGHT;
  const fog = smooth(L.fogNear, L.fogFar, Math.hypot(x, y)) * L.fogMost;
  for (const c of C) {
    let level: number = L.bayLevel;
    for (const { at, reach, color: tint } of L.pools) {
      level += tint[c] * Math.exp(-((x - at[0]) ** 2 + (y - at[1]) ** 2) / (reach * reach));
    }
    const dim = color[c] * level;
    color[c] = dim + (L.fogColor[c] - dim) * fog;
  }
  return color;
}

/** What a cabin's shapes are made of. */
const CABIN = { shell: 0, suit: 1, seat: 2, panel: 3, console: 4 } as const;
type CabinFinish = (typeof CABIN)[keyof typeof CABIN];
const CABIN_COLOR: readonly Rgb[] = [
  [0.62, 0.59, 0.53],
  [0.46, 0.17, 0.035],
  [0.05, 0.048, 0.046],
  [0.05, 0.06, 0.068],
  [0.075, 0.085, 0.095],
];

interface CabinShape {
  readonly round: boolean;
  readonly at: Vec3;
  /** Half extents of a box, radii of an ellipsoid. */
  readonly half: Vec3;
  readonly finish: CabinFinish;
}

/** One strapped-in pilot: a seat with a headrest, legs and arms forward, a chest and a helmet of `radius` at `head`. */
function pilot(head: Vec3, radius: number): readonly CabinShape[] {
  const by = (x: number, y: number, z: number): Vec3 => [head[0] + x, head[1] + y, head[2] + z];
  const pair = (y: number, x: number, z: number, half: Vec3, finish: CabinFinish): CabinShape[] =>
    [-y, y].map((side) => ({ round: true, at: by(x, side, z), half, finish }));
  return [
    { round: false, at: by(-0.047, 0, -0.056), half: [0.01, 0.036, 0.06], finish: CABIN.seat },
    { round: false, at: by(-0.044, 0, 0.004), half: [0.009, 0.02, 0.02], finish: CABIN.seat },
    { round: true, at: by(-0.012, 0, -0.07), half: [0.028, 0.039, 0.044], finish: CABIN.suit },
    ...pair(0.035, 0.012, -0.066, [0.034, 0.012, 0.014], CABIN.suit),
    ...pair(0.027, 0.047, -0.078, [0.03, 0.01, 0.01], CABIN.suit),
    ...pair(0.017, 0.045, -0.102, [0.055, 0.015, 0.014], CABIN.seat),
    { round: true, at: head, half: [radius, radius * 0.94, radius], finish: CABIN.shell },
  ];
}

/** The Scout's single tub and the Hauler's side-by-side cab, in model space. The Scout's glass starts forward of the Hauler's. */
const SCOUT_GLASS_FROM = 0.08;
const CABS: readonly [readonly CabinShape[], readonly CabinShape[]] = [
  [
    ...pilot([0.196, 0, 0.244], 0.0315),
    { round: false, at: [0.335, 0, 0.176], half: [0.03, 0.06, 0.024], finish: CABIN.panel },
    { round: false, at: [0.25, -0.071, 0.166], half: [0.085, 0.015, 0.012], finish: CABIN.console },
    { round: false, at: [0.25, 0.071, 0.166], half: [0.085, 0.015, 0.012], finish: CABIN.console },
  ],
  [
    ...pilot([-0.03, 0.068, 0.236], 0.032),
    ...pilot([-0.03, -0.068, 0.236], 0.032),
    { round: false, at: [0.056, 0, 0.156], half: [0.016, 0.12, 0.022], finish: CABIN.panel },
    { round: false, at: [0.01, 0, 0.16], half: [0.045, 0.016, 0.014], finish: CABIN.console },
  ],
];

/**
 * What shows through a pane at `p`, looking along -`sight`, both in model space: the pilot
 * strapped in behind a lit instrument panel, all but its lamps and the light it throws dark.
 */
function cabin(p: Vec3, sight: Vec3, out: Rgb): Rgb {
  const L = HERO_LIGHT;
  const shapes = CABS[p[0] > SCOUT_GLASS_FROM ? 0 : 1];
  let nearest = Infinity;
  let hit: CabinShape | null = null;
  const local: [number, number, number] = [0, 0, 0];
  const facing: [number, number, number] = [0, 0, 1];
  for (const shape of shapes) {
    const { at, half } = shape;
    if (shape.round) {
      let [a, b, c] = [0, 0, -1];
      for (const i of C) {
        const from = (p[i] - at[i]) / half[i];
        const step = -sight[i] / half[i];
        a += step * step;
        b += from * step;
        c += from * from;
      }
      const inside = b * b - a * c;
      const reach = (-b - Math.sqrt(Math.max(0, inside))) / a;
      if (inside > 0 && reach > 0 && reach < nearest) {
        nearest = reach;
        hit = shape;
        for (const i of C) {
          local[i] = (p[i] - sight[i] * reach - at[i]) / half[i];
          facing[i] = local[i] / half[i];
        }
        normalize(facing);
      }
    } else {
      let [enter, leave, axis] = [-Infinity, Infinity, 0];
      for (const i of C) {
        const step = Math.abs(sight[i]) < 1e-4 ? 1e-4 : -sight[i];
        const one = (at[i] - half[i] - p[i]) / step;
        const two = (at[i] + half[i] - p[i]) / step;
        if (Math.min(one, two) > enter) {
          enter = Math.min(one, two);
          axis = i;
        }
        leave = Math.min(leave, Math.max(one, two));
      }
      if (enter > 0 && enter < leave && enter < nearest) {
        nearest = enter;
        hit = shape;
        for (const i of C) {
          local[i] = (p[i] - sight[i] * enter - at[i]) / half[i];
          facing[i] = i === axis ? Math.sign(local[i]) : 0;
        }
      }
    }
  }
  if (!hit) {
    for (const c of C) {
      out[c] = L.cabin[c];
    }
    return out;
  }
  const panel = shapes.find((shape) => shape.finish === CABIN.panel) as CabinShape;
  const over = facing[2] * 0.78 + facing[0] * 0.3 + facing[1] * 0.42;
  let near = 0;
  let toward = 0;
  for (const i of C) {
    // The panel's light spreads from its near edge, the height of the pilot's hands.
    const way =
      panel.at[i] +
      (i === 0
        ? -panel.half[0]
        : i === 1
          ? Math.min(panel.half[1], Math.max(-panel.half[1], local[1] * hit.half[1] + hit.at[1]))
          : panel.half[2]) -
      (local[i] * hit.half[i] + hit.at[i]);
    near += way * way;
    toward += way * facing[i];
  }
  const glow =
    (Math.max(0, toward / Math.sqrt(near + 1e-9)) + 0.15) / (1 + near / L.panelReach ** 2);
  const lift = 0.1 + 0.9 * Math.max(0, over);
  const color = CABIN_COLOR[hit.finish] as Rgb;
  let trim = 0;
  let lamp = 0;
  let warm = 0;
  if (hit.finish === CABIN.shell) {
    // A dark visor across the face, one bright streak of the bay in it, and a stripe over the crown.
    const visor = smooth(0.3, 0.38, local[0]) * (1 - smooth(0.46, 0.54, Math.abs(local[2] - 0.02)));
    const streak =
      visor * (1 - smooth(0.02, 0.1, Math.abs(local[2] - 0.3 + local[1] * 0.12))) * 0.5;
    trim = (1 - smooth(0.14, 0.2, Math.abs(local[1]))) * (1 - visor);
    for (const c of C) {
      const shell = color[c] + (L.consoleWarm[c] * 0.36 - color[c]) * trim;
      const lit = shell * (L.cabinLight[c] * lift + L.consoleCool[c] * glow * 0.8);
      const face = 0.01 + L.consoleCool[c] * glow * 0.22 + L.cabinLight[c] * streak;
      out[c] = L.cabin[c] + lit + (face - lit) * visor;
    }
    return out;
  }
  if (hit.finish === CABIN.suit) {
    // Harness webbing down the chest.
    trim = 1 - smooth(0.09, 0.14, Math.abs(Math.abs(local[1]) - 0.42));
  } else if (hit.finish === CABIN.panel && local[0] < 0.55 && facing[0] <= 0) {
    // Three screens on the face the pilot sees, sloped back over the top.
    const u = (local[1] * 0.5 + 0.5) * 3;
    const v = facing[2] > 0 ? (local[0] + 1) / 1.55 : local[2] * 0.5 + 0.5;
    const cell = Math.floor(u);
    const [du, dv] = [Math.abs(u - cell - 0.5), Math.abs(v - 0.5)];
    const written = hash3(cell, Math.floor(v * 9), 5) > du * 2.2 ? 0.5 : 0;
    lamp = (1 - smooth(0.36, 0.4, du)) * (1 - smooth(0.34, 0.4, dv)) * (0.16 + written);
    warm = cell === 1 ? 0 : hash3(cell, 3, 9) > 0.5 ? 1 : 0;
  } else if (hit.finish === CABIN.console && facing[2] > 0) {
    const u = (local[0] * hit.half[0]) / L.switchPitch;
    const v = (local[1] * hit.half[1]) / L.switchPitch;
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const pick = hash3(i, j, 41);
    lamp =
      pick < L.switchLit
        ? 0.8 *
          (1 - smooth(0.18, 0.28, Math.abs(u - i - 0.5))) *
          (1 - smooth(0.12, 0.22, Math.abs(v - j - 0.5)))
        : 0;
    warm = pick < L.switchLit * 0.4 ? 1 : 0;
  }
  for (const c of C) {
    const matter = color[c] + (0.42 - color[c]) * trim;
    const light = L.consoleCool[c] + (L.consoleWarm[c] - L.consoleCool[c]) * warm;
    out[c] =
      L.cabin[c] + matter * (L.cabinLight[c] * lift + L.consoleCool[c] * glow) + light * lamp;
  }
  return out;
}

/** The deck's painted light: grid, axes and the snap's shockwave at (x, y) on the turntable. */
function deckLines(x: number, y: number, pixel: number, deck: DeckState, c: 0 | 1 | 2): number {
  const L = HERO_LIGHT;
  const line = (d: number, half: number) => 1 - smooth(half, half + pixel * 1.4, d);
  const near = (v: number, step: number) => Math.abs(v - Math.round(v / step) * step);
  const minor = Math.max(
    line(near(x, deck.spacing), L.gridMinor),
    line(near(y, deck.spacing), L.gridMinor)
  );
  const major = Math.max(
    line(near(x, deck.spacing * 4), L.gridMajor),
    line(near(y, deck.spacing * 4), L.gridMajor)
  );
  const fore = x > 0 ? line(Math.abs(y), L.gridMajor * 1.3) : 0;
  const port = y > 0 ? line(Math.abs(x), L.gridMajor * 1.3) : 0;
  const sunk = L.gridSunk + (1 - L.gridSunk) * smooth(0.3, L.gridWhole, Math.hypot(x, y));
  const wave =
    Math.exp(-(((Math.hypot(x, y) - deck.ringRadius) / L.ringWidth) ** 2)) * deck.ringStrength;
  return (
    L.gridColor[c] * (minor * 0.3 + major * 0.5) * sunk +
    L.foreColor[c] * fore * 0.6 * sunk +
    L.portColor[c] * port * 0.5 * sunk +
    L.ringColor[c] * wave
  );
}

export interface DeckState {
  /** Model units per grid cell. */
  readonly spacing: number;
  readonly ringRadius: number;
  readonly ringStrength: number;
}

/** How strongly each light falls on a model: the hangar's even bay, or the title's low-key shot. */
export interface HeroMood {
  readonly key: number;
  readonly keyColor: Readonly<Rgb>;
  readonly fill: number;
  readonly rim: number;
  /** Unit direction to the cold light behind the model, hero space. */
  readonly rimFrom: Vec3;
  /** The warm lamps low on the near right. */
  readonly warm: number;
  /** Unit direction to the warm light, hero space, and how hard it catches edges turned to it. */
  readonly warmFrom: Vec3;
  readonly warmRim: number;
  /** How deep contact shadow falls: 1 as the hangar's open bay, more for a low-key shot. */
  readonly contact: number;
  /** The bay's strip lights mirrored in metal and gloss. */
  readonly mirror: number;
  /** The ring of lamps round the pad: it lights the belly and whatever faces outward and down. */
  readonly under: Readonly<Rgb>;
  /** The air between the model and the viewer, and the share of it that hides the model. */
  readonly haze: Readonly<Rgb>;
  readonly hazeShare: number;
}

/** One small light standing by the model for a moment: a seat's flash, a burning engine, a launch. */
export interface HeroLamp {
  /** Hero space. */
  readonly at: Vec3;
  /** Distance at which its light has fallen to a quarter. */
  readonly reach: number;
  /** Its color times its strength; black is out. */
  readonly color: Rgb;
}

export const LAMP_OUT: HeroLamp = { at: [0, 0, 0], reach: 1, color: [0, 0, 0] };

/** The hangar: one strong key over the turntable, nothing from below. */
export const OPEN_MOOD: HeroMood = {
  key: 1.42,
  keyColor: HERO_LIGHT.keyColor,
  fill: 1,
  rim: 1,
  rimFrom: HERO_LIGHT.rimDirection,
  warm: 1,
  warmFrom: HERO_LIGHT.warmDirection,
  warmRim: 0,
  contact: 1,
  mirror: 1,
  under: [0, 0, 0],
  haze: [0, 0, 0],
  hazeShare: 0,
};

/** The lit, tone-mapped color of one point on a hero model. */
export function shadeHero(
  s: HeroSurface,
  deck: DeckState,
  mood: HeroMood,
  light: HeroLamp,
  out: Rgb
): Rgb {
  const L = HERO_LIGHT;
  const finish = FINISH[s.material];
  const lit = Math.min(1, s.highlight);
  const ghost = Math.max(0, s.highlight - 1);
  if (finish.glow > 0) {
    rotate(s.turn, s.n, world);
    rotate(s.toShade, world, shade);
    const flat = Math.max(0.45, shade[2]);
    for (const c of C) {
      const color =
        s.material === HERO.hot
          ? L.hotColor[c] * s.glow
          : s.material === HERO.lamp
            ? L.lampColor[c]
            : s.identity[c] * L.lightGain;
      out[c] = haze(tonemapShoulder(color * flat), mood, c);
    }
    return out;
  }
  const { p, n } = s;
  let coat = finish.coat;
  let metal = finish.metal;
  let rough = finish.rough;
  const tone = 0.94 + s.tone * 0.12;
  for (const c of C) {
    base[c] =
      (s.material === HERO.paint || s.material === HERO.enamel
        ? s.identity[c] ** L.paintPower * finish.base[c]
        : finish.base[c]) * tone;
    relief[c] = n[c];
  }
  if (s.material === HERO.heat) {
    heatStain(s.tone + (valueNoise(p[0] * 23, p[1] * 23, p[2] * 23) - 0.5) * 0.16, base);
  }
  const lean = (axis: 0 | 1 | 2, amount: number) => {
    // Tilt toward an axis, kept along the surface.
    const off = n[axis];
    for (const c of C) {
      relief[c] += ((c === axis ? 1 : 0) - n[c] * off) * amount;
    }
  };
  let shadeDown = 1;
  if (s.material === HERO.deck) {
    shadeDown += L.deckPool * Math.exp(-(p[0] ** 2 + p[1] ** 2) / L.deckPoolReach ** 2);
  }
  const ragged = finish.chip > 0 ? wearNoise(p) : 0;
  // Paint fails in runs, with sound stretches between them.
  const run =
    finish.chip > 0 ? smooth(0.46, 0.62, valueNoise(p[0] * 11 + 5, p[1] * 11, p[2] * 11 + 2)) : 0;
  /** How far a flake or its primer reaches past this point; under zero the paint holds. */
  let flake = -1;
  if (finish.plates > 0) {
    const ax = Math.abs(n[0]);
    const ay = Math.abs(n[1]);
    const az = Math.abs(n[2]);
    const level = Math.max(ax, ay) <= az;
    const u = level || ay >= ax ? p[0] : p[1];
    const v = level ? p[1] : p[2];
    const row = Math.floor(v / L.plateHeight + 0.5);
    const offset = hash3(row, 7, 3);
    const along = u / L.plateLength + offset;
    const column = Math.floor(along);
    const du = Math.min(along - column, 1 - along + column) * L.plateLength;
    const dv = (0.5 - Math.abs(v / L.plateHeight - row)) * L.plateHeight;
    const seam = 1 - smooth(L.seam, L.seam + s.pixel * 1.2, Math.min(du, dv));
    const visible = 1 - smooth(0.004, 0.009, s.pixel);
    const plate = hash3(row, column, 11) - 0.5;
    shadeDown *= 1 + plate * L.plateTone * finish.plates;
    shadeDown *= 1 - seam * L.seamDepth * finish.plates * visible;
    // The lip across the seam from the key shows bright, so a joint reads as cut metal.
    const lip =
      Math.exp(-(((dv - L.seam * 2.6) / (L.seam + s.pixel)) ** 2)) *
      (v > row * L.plateHeight ? 1 : 0);
    shadeDown *= 1 + lip * L.seamLip * finish.plates * visible * (1 - seam);
    const gap = Math.min(du, dv);
    // Dirt creeps out of the seams to a ragged line, and paint flakes along them in runs.
    const crept = L.seamDirtReach * Math.max(0, ragged * 1.9 - 0.45) - gap;
    shadeDown *= 1 - L.seamDirt * finish.plates * smooth(-s.pixel - 0.0012, s.pixel, crept);
    flake = L.seamChip * run * finish.chip * Math.max(0, ragged * 2.4 - 0.8) - gap;
    const dragged = smooth(
      0.56,
      0.66,
      valueNoise(p[0] * 5, p[1] * 64 + 11, p[2] * 64) * 0.7 +
        valueNoise(p[0] * 8 + 21, p[1] * 7, p[2] * 7) * 0.3
    );
    shadeDown *= 1 - L.streak * dragged * finish.plates * visible;
    // The plate bows, sits askew, and rolls over into the groove round it.
    const across = v / L.plateHeight - row;
    const down = along - column - 0.5;
    const rollU = Math.exp(-(((0.5 - Math.abs(down)) * L.plateLength) / L.groove)) * L.grooveLean;
    const rollV = Math.exp(-(dv / L.groove)) * L.grooveLean;
    const ru = (u / L.rivetPitch - Math.floor(u / L.rivetPitch) - 0.5) * L.rivetPitch;
    const rv = dv - L.rivetInset;
    const rivet = Math.hypot(ru, rv);
    const dome =
      (1 - smooth(L.rivetRadius, L.rivetRadius + s.pixel, rivet)) *
      (1 - smooth(0.0016, 0.004, s.pixel)) *
      (L.rivetLean / L.rivetRadius);
    const outward = across > 0 ? 1 : -1;
    lean(
      level || ay >= ax ? 0 : 1,
      finish.plates *
        (down * 2 * L.pillow * 0.5 +
          (hash3(row, column, 71) - 0.5) * L.askew * 2 +
          (down > 0 ? rollU : -rollU) * visible +
          ru * dome)
    );
    lean(
      level ? 1 : 2,
      finish.plates *
        (across * 2 * L.pillow +
          (hash3(row, column, 73) - 0.5) * L.askew * 2 +
          outward * rollV * visible -
          outward * rv * dome)
    );
    // Hatches and vents let into the plates, clear of every hard edge.
    const [cu, cv] = L.hatchCells;
    const hu = (along - column) * cu;
    const hv = (v / L.plateHeight - row + 0.5) * cv;
    const [iu, iv] = [Math.floor(hu), Math.floor(hv)];
    const pick = hash3(row * cv + iv, column * cu + iu, 53);
    const inset = Math.min(
      (0.5 - Math.abs(hu - iu - 0.5)) * (L.plateLength / cu),
      (0.5 - Math.abs(hv - iv - 0.5)) * (L.plateHeight / cv)
    );
    const rim = inset - L.hatchInset;
    const cut =
      pick < L.hatchShare ? finish.plates * visible * smooth(L.hatchInset, 0.018, s.edge) : 0;
    const within = smooth(-s.pixel, s.pixel, rim);
    const groove = 1 - smooth(L.seam * 0.8, L.seam * 0.8 + s.pixel * 1.2, Math.abs(rim));
    const slat = Math.abs(v / L.ventPitch - Math.floor(v / L.ventPitch) - 0.5) * 2;
    const vent = pick < L.ventShare ? within * smooth(0.3, 0.7, slat) * L.ventDepth : 0;
    shadeDown *= 1 + (pick / L.hatchShare - 0.6) * L.hatchTone * within * cut;
    shadeDown *= 1 - Math.max(groove * L.hatchDepth, vent) * cut;
    if (s.material === HERO.paint) {
      const bleached = hash3(row, column, 61) ** 2;
      const own = base[0] * 0.3 + base[1] * 0.5 + base[2] * 0.2;
      for (const c of C) {
        base[c] += (own - base[c]) * bleached * L.weather;
        base[c] *= 1 - L.weatherDark * bleached;
      }
      const flank = 1 - smooth(0.35, 0.7, n[2]);
      const patched = hash3(column, row, 29) < L.patchShare ? L.patchFade : 0;
      const grey = (base[0] + base[1] + base[2]) / 3;
      for (const c of C) {
        base[c] *= 1 + (L.flankPaint[c] - 1) * flank;
        base[c] += (L.patchColor[c] * (0.55 + grey) - base[c]) * patched * (1 - 0.6 * flank);
      }
    }
    // Rivets along each plate's long seams.
    const head = 1 - smooth(L.rivetRadius - s.pixel * 0.5, L.rivetRadius + s.pixel, rivet);
    shadeDown *= 1 - head * 0.16 * (1 - smooth(0.0022, 0.0045, s.pixel));
  }
  // Grime streaks run aft; soot gathers round the bells.
  const dirt =
    valueNoise(p[0] * 5 + 9, p[1] * 17, p[2] * 17) * 0.65 +
    valueNoise(p[0] * 31, p[1] * 31, p[2] * 31 + 5) * 0.35;
  const soiled =
    finish.plates > 0 || s.material === HERO.deck || s.material === HERO.floor ? 0.4 : 1;
  shadeDown *= 1 - soiled * L.grime * smooth(0.42, 0.8, dirt);
  if (s.material === HERO.carbon) {
    // Twill: tows cross in steps, each catching the light its own way.
    const [i, j] = [Math.floor(p[0] / L.weave), Math.floor((p[1] + p[2]) / L.weave)];
    const over = (((i + j) % 4) + 4) % 4 < 2 ? 1 : -1;
    const near = 1 - smooth(0.0015, 0.004, s.pixel);
    lean(0, over * 0.16 * near);
    shadeDown *= 1 + over * 0.28 * near;
  }
  if (s.material !== HERO.glass) {
    const wander =
      L.warp *
      (s.material === HERO.deck || s.material === HERO.floor ? 0.1 : finish.metal > 0.9 ? 0.6 : 1);
    lean(
      1,
      (valueNoise(p[0] * L.warpScale, p[1] * L.warpScale + 50, p[2] * L.warpScale) - 0.5) *
        wander *
        2
    );
    lean(
      2,
      (valueNoise(p[0] * L.warpScale + 90, p[1] * L.warpScale, p[2] * L.warpScale) - 0.5) *
        wander *
        2
    );
  }
  if (s.material === HERO.foil) {
    // Creases are straight: the noise is folded, so each patch is a small flat turned its own way.
    for (const axis of C) {
      const at = L.crumpleScale;
      const fold = valueNoise(p[0] * at + axis * 31, p[1] * at, p[2] * at + axis * 17) - 0.5;
      lean(axis, (Math.abs(fold) * 4 - 0.5) * L.crumple);
    }
  }
  // Hard edges are rounded: the normal swings out over them.
  const roundOver = L.bevel + s.pixel * 0.7;
  const swing = s.edge < roundOver ? (1 - s.edge / roundOver) ** 1.5 * L.bevelLean : 0;
  for (const c of C) {
    relief[c] -= s.inward[c] * swing;
  }
  normalize(relief);
  const worn = finish.plates > 0 ? 1 : 0.5;
  rough = Math.min(
    1,
    Math.max(0.02, rough + (dirt - 0.42) * L.roughen * (s.material === HERO.glass ? 0.1 : 1))
  );
  if (finish.plates > 0) {
    const scratch = smooth(0.8, 0.9, valueNoise(p[0] * 7 + 31, p[1] * 150, p[2] * 150));
    for (const c of C) {
      base[c] +=
        (L.chipColor[c] * 0.7 - base[c]) *
        scratch *
        L.scratch *
        (1 - smooth(0.004, 0.009, s.pixel));
    }
  }
  const soot = smooth(L.sootFrom, L.sootFull, p[0]) * smooth(0.2, 0.62, dirt + 0.12) * worn;
  shadeDown *= 1 - L.soot * soot;
  coat *= 1 - 0.85 * soot;
  rough += (0.8 - rough) * soot * 0.5;
  const reachMost = L.chipReach * (1 + (L.leadingWear - 1) * smooth(0.15, 0.6, n[0]));
  if (finish.chip > 0) {
    flake = Math.max(
      flake,
      reachMost * finish.chip * (0.2 + 0.8 * run) * Math.max(0, ragged * 2.6 - 0.75) - s.edge
    );
    const soft = s.pixel * 0.6;
    const primed = smooth(-soft, soft, flake + L.primerReach);
    const chip = smooth(-soft, soft, flake);
    for (const c of C) {
      base[c] += (L.primer[c] - base[c]) * primed * 0.85;
      base[c] += (L.chipColor[c] - base[c]) * chip;
    }
    metal += (0.55 - metal) * chip;
    rough += (0.7 - rough) * primed;
    rough += (0.46 - rough) * chip;
    coat *= 1 - primed;
  }
  for (const c of C) {
    base[c] *= shadeDown;
  }
  // A line thinner than a pixel keeps its light, not its brightness.
  const line =
    (1 - smooth(L.edgeWidth * 0.4, L.edgeWidth + s.pixel, s.edge)) *
    (L.edgeWidth / (L.edgeWidth + s.pixel));
  const curve = s.curve + (swing > 0 ? (L.bevelLean * s.pixel) / roundOver : 0);
  rough = spreadBy(rough, curve);
  const coatRough = spreadBy(COAT_ROUGH, curve);
  rotate(s.turn, relief, world);
  rotate(s.turn, n, smoothWorld);
  rotate(s.toShade, world, shade);
  rotate(s.toShade, s.view, eye);
  const keyLight = 1 - (1 - s.key) * L.shadow;
  const open = s.open ** mood.contact;
  const up = world[2] * 0.5 + 0.5;
  const facing = Math.max(dot(world, s.view), 0);
  const away = 1 - facing;
  const rimward = Math.max(dot(world, mood.rimFrom), 0);
  const warmDot = dot(world, mood.warmFrom);
  const warmward = Math.max(warmDot, 0);
  const warmEdge = smooth(-0.3, 0.4, warmDot) * (away ** 2.5 + line * 0.8) + warmward * L.warmWash;
  // The end nearest the fire takes most of it.
  const warmNear = 0.3 + 0.7 * smooth(-0.6, 0.9, dot(s.at, mood.warmFrom));
  const ring = padRing(s.at, world);
  const lambert = Math.max(dot(shade, KEY_LIGHT), 0);
  const keyed = keyLight * (0.5 + 0.5 * open) * mood.key;
  const keyGleam = gleam(shade, eye, KEY_LIGHT, rough) * L.keySpecular * keyed;
  const rimGleam = gleam(world, s.view, mood.rimFrom, rough) * L.rimSpecular * open * mood.rim;
  const warmGleam =
    gleam(world, s.view, mood.warmFrom, rough) *
    L.warmSpecular *
    open *
    (mood.warm + mood.warmRim * warmNear);
  // The clear coat lies over the relief: a tighter highlight and a sharper mirror of the bay.
  const coatFacing = Math.max(dot(smoothWorld, s.view), 0);
  const coatShare = coat * (0.045 + 0.7 * (1 - coatFacing) ** 5);
  const coatGleam =
    coat * 0.05 * gleam(shade, eye, KEY_LIGHT, 0.12 + coatRough) * L.keySpecular * keyed;
  const mirrored = open * (0.3 + 0.7 * keyLight) * mood.mirror;
  bay(
    2 * facing * world[0] - s.view[0],
    2 * facing * world[1] - s.view[1],
    2 * facing * world[2] - s.view[2],
    rough,
    mirror
  );
  const half = COAT_BLEND;
  const [cx, cy, cz] = [
    world[0] * (1 - half) + smoothWorld[0] * half,
    world[1] * (1 - half) + smoothWorld[1] * half,
    world[2] * (1 - half) + smoothWorld[2] * half,
  ];
  const toward = 2 * Math.max(cx * s.view[0] + cy * s.view[1] + cz * s.view[2], 0);
  bay(toward * cx - s.view[0], toward * cy - s.view[1], toward * cz - s.view[2], coatRough, clear);
  const lampFar = Math.hypot(...C.map((c) => light.at[c] - s.at[c]));
  for (const c of C) {
    lampward[c] = (light.at[c] - s.at[c]) / Math.max(1e-3, lampFar);
  }
  const lampNear = (s.lamp * open) / (1 + (lampFar / light.reach) ** 2) ** 2;
  const lampFace = Math.max(dot(world, lampward), 0) * lampNear;
  const lampGleam = gleam(world, s.view, lampward, rough) * L.warmSpecular * lampNear;
  const seen = s.material === HERO.glass ? cabin(p, s.sight, inner) : NONE;
  const matte = 1 - metal;
  for (const c of C) {
    const ambient =
      SHADING.ambientLow[c] +
      (SHADING.ambientHigh[c] - SHADING.ambientLow[c]) * Math.max(shade[2], 0);
    const reflect = 0.04 + (base[c] - 0.04) * metal;
    const fresnel = reflect + (1 - reflect) * away ** 5 * (1 - rough) * 0.8;
    const body =
      base[c] * lambert * mood.keyColor[c] * keyed +
      base[c] * (L.ground[c] + (L.sky[c] - L.ground[c]) * up + ambient) * open * mood.fill +
      base[c] * L.rimColor[c] * rimward * L.rimDiffuse * open * mood.rim +
      base[c] * L.warmColor[c] * warmward * L.warmGain * open * mood.warm +
      base[c] * light.color[c] * lampFace;
    out[c] =
      body * (0.16 + 0.84 * matte) * (1 - coatShare) +
      (keyGleam * mood.keyColor[c] +
        rimGleam * L.rimColor[c] +
        warmGleam * L.warmColor[c] +
        lampGleam * light.color[c]) *
        fresnel +
      coatGleam * mood.keyColor[c] +
      mirror[c] * fresnel * mirrored +
      clear[c] * coatShare * mirrored +
      L.rimColor[c] * rimward * away ** 3 * L.rimEdge * open * mood.rim * (1 - 0.5 * rough) +
      (base[c] * 0.6 + 0.14) * L.warmColor[c] * warmEdge * warmNear * open * mood.warmRim +
      (base[c] + 0.03) * mood.under[c] * ring * (0.35 + 0.65 * open) +
      (base[c] * 0.6 + 0.08) * line * L.edgeGain * open * (0.4 + 0.6 * keyLight) * mood.key +
      s.identity[c] * lit * (L.highlightFill + L.highlightEdge * (away ** 3 + line * 0.8)) +
      L.flashColor[c] * s.flash +
      seen[c] * (1 - fresnel);
    if (s.material === HERO.bore) {
      out[c] += (L.boreNear[c] * s.tone ** 5 + L.boreFar[c] * s.tone ** 2) * s.glow;
    }
    if (s.material === HERO.deck) {
      // A hull standing over the lines hides their light, as it does the key's.
      out[c] += deckLines(p[0], p[1], s.pixel, deck, c) * open * (0.45 + 0.55 * s.key);
    }
    if (ghost > 0) {
      const outline = L.ghostFill + away ** 2 + line * L.ghostLine;
      out[c] += (s.identity[c] * outline - out[c] * L.ghostClear) * ghost;
    }
    out[c] = haze(tonemapShoulder(out[c]), mood, c);
  }
  return out;
}

function dot(a: Vec3 | Readonly<Rgb>, b: Vec3 | Readonly<Rgb>): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** How much of the pad's ring of lamps a point turned along `n` catches. */
function padRing(at: Vec3, n: Vec3): number {
  const L = HERO_LIGHT;
  const out = Math.max(1e-4, Math.hypot(at[0], at[1]));
  const over = Math.max(0.02, at[2] - STAGE_FLOOR_Z);
  const across = L.ringRadius - out;
  const near = Math.hypot(across, over);
  const facing = ((n[0] * at[0] + n[1] * at[1]) / out) * (across / near) - n[2] * (over / near);
  // The lit ring behind reaches the belly too.
  const below = Math.max(0.25 - n[2] * 0.75, 0) / (1 + (over / 0.3) ** 2);
  return Math.max(facing + 0.15, 0) / (1 + (near / L.ringReach) ** 2) + below * 0.55 * fade(out);
}

/** The lit deck ends at its ring. */
function fade(out: number): number {
  return 1 - smooth(HERO_LIGHT.ringRadius, HERO_LIGHT.ringRadius * 1.6, out);
}

function haze(value: number, mood: HeroMood, c: 0 | 1 | 2): number {
  return value + (mood.haze[c] - value) * mood.hazeShare;
}

const g = glslFloat;
const table = (key: keyof Finish) =>
  Object.values(HERO)
    .map((id) => FINISH[id][key])
    .map((value) => (typeof value === 'number' ? g(value) : glslVec3(value as Rgb)))
    .join(', ');
const count = Object.keys(HERO).length;
const L = HERO_LIGHT;

/** The intersections of one cab, unrolled; its panel is what lights it. */
function cabGlsl(shapes: readonly CabinShape[]): string {
  return shapes
    .map(({ round, at, half, finish }) => {
      const [middle, size] = [glslVec3([...at]), glslVec3([...half])];
      const hit = `    ${round ? 'cabinRound' : 'cabinBox'}(hit, p, way, ${middle}, ${size}, ${finish});`;
      return finish === CABIN.panel
        ? `${hit}\n    panelAt = ${middle};\n    panelSize = ${size};`
        : hit;
    })
    .join('\n');
}

/** GLSL twin of `shadeHero`; needs `SHADING_GLSL` before it. */
export const HERO_LIGHT_GLSL = `
const vec3 FINISH_BASE[${count}] = vec3[${count}](${table('base')});
const float FINISH_COAT[${count}] = float[${count}](${table('coat')});
const float FINISH_METAL[${count}] = float[${count}](${table('metal')});
const float FINISH_ROUGH[${count}] = float[${count}](${table('rough')});
const float FINISH_CHIP[${count}] = float[${count}](${table('chip')});
const float FINISH_PLATES[${count}] = float[${count}](${table('plates')});
const float FINISH_GLOW[${count}] = float[${count}](${table('glow')});
float hash3(ivec3 at) {
  uint h = uint(at.x) * 374761393u + uint(at.y) * 668265263u + uint(at.z) * 2147483647u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return float(h ^ (h >> 16u)) / 4294967296.0;
}
float valueNoise(vec3 p) {
  ivec3 i = ivec3(floor(p));
  vec3 f = p - floor(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + ivec3(1, 0, 0)), u.x),
        mix(hash3(i + ivec3(0, 1, 0)), hash3(i + ivec3(1, 1, 0)), u.x), u.y),
    mix(mix(hash3(i + ivec3(0, 0, 1)), hash3(i + ivec3(1, 0, 1)), u.x),
        mix(hash3(i + ivec3(0, 1, 1)), hash3(i + ivec3(1, 1, 1)), u.x), u.y), u.z);
}
vec3 bay(vec3 r, float rough) {
  float h = r.z * (4.2 - 2.6 * rough);
  float horizon = exp(-h * h);
  vec3 value = r.z > 0.0
    ? mix(${glslVec3(L.ceiling)}, ${glslVec3(L.horizon)}, horizon)
    : mix(${glslVec3(L.deck)}, ${glslVec3(L.horizon)} * 0.55, horizon);
  if (r.z > 0.05) {
    float q = r.y / r.z;
    float soft = 0.04 + rough * 0.8;
    float from = ${g(L.stripHalfWidth)} - soft * 0.5;
    float to = ${g(L.stripHalfWidth)} + soft;
    float lamps = 0.0;
${L.strips.map(([offset, level]) => `    lamps += ${g(level)} * (1.0 - smoothstep(from, to, abs(q - ${g(offset)})));`).join('\n')}
    float gap = abs(fract(r.x / r.z / ${g(L.lampPitch)}) - 0.5);
    lamps *= 1.0 - smoothstep(${g(L.lampShare * 0.5)} - soft * 0.2, ${g(L.lampShare * 0.5)} + soft, gap);
    lamps *= (1.0 - smoothstep(3.0, 5.0, abs(r.x / r.z))) * smoothstep(0.05, 0.22, r.z) * (1.0 - rough) * (1.0 - rough);
    value += ${glslVec3(L.strip)} * lamps;
  }
  return value;
}
float gleam(vec3 n, vec3 v, vec3 l, float rough) {
  float lightward = max(dot(n, l), 0.0);
  float half_ = max(dot(n, normalize(v + l)), 0.0);
  float a = max(0.012, rough * rough);
  float a2 = a * a;
  float d = half_ * half_ * (a2 - 1.0) + 1.0;
  float toEye = max(dot(n, v), 0.05);
  float k = (rough + 1.0) * (rough + 1.0) / 8.0;
  float seen = 1.0 / ((lightward * (1.0 - k) + k) * (toEye * (1.0 - k) + k));
  return min(${g(L.specularMost)}, a2 / (3.14159265 * d * d) * seen * 0.25 * lightward);
}
vec3 heatStain(float along) {
  vec3 value = ${glslVec3((HEAT_STOPS[0] as (typeof HEAT_STOPS)[number])[1])};
${HEAT_STOPS.slice(1)
  .map(
    ([to, color], i) =>
      `  value = mix(value, ${glslVec3(color)}, smoothstep(${g((HEAT_STOPS[i] as (typeof HEAT_STOPS)[number])[0])}, ${g(to)}, along));`
  )
  .join('\n')}
  return value;
}
float wearNoise(vec3 p) {
  return valueNoise(p * 74.0 + vec3(3.0, 0.0, 0.0)) * 0.58 + valueNoise(p * 197.0 + vec3(0.0, 7.0, 0.0)) * 0.42;
}
float spreadBy(float rough, float curve) {
  float r2 = rough * rough;
  return sqrt(sqrt(r2 * r2 + min(0.2, curve * curve * 0.5)));
}
/** A unit tilt toward an axis, kept along the surface. */
vec3 along_(vec3 axis, vec3 n) {
  return axis - n * dot(axis, n);
}
float padRing(vec3 at, vec3 n) {
  float out_ = max(1e-4, length(at.xy));
  float over = max(0.02, at.z - ${g(STAGE_FLOOR_Z)});
  float across = ${g(L.ringRadius)} - out_;
  float near = length(vec2(across, over));
  float facing = dot(n.xy, at.xy) / out_ * (across / near) - n.z * (over / near);
  float q = near / ${g(L.ringReach)};
  float h = over / 0.3;
  float below = max(0.25 - n.z * 0.75, 0.0) / (1.0 + h * h);
  return max(facing + 0.15, 0.0) / (1.0 + q * q)
    + below * 0.55 * (1.0 - smoothstep(${g(L.ringRadius)}, ${g(L.ringRadius * 1.6)}, out_));
}
struct CabinHit { float reach; vec3 local; vec3 facing; vec3 at; vec3 size; int finish; };
void cabinRound(inout CabinHit hit, vec3 p, vec3 way, vec3 at, vec3 size, int finish) {
  vec3 from = (p - at) / size;
  vec3 step_ = way / size;
  float a = dot(step_, step_);
  float b = dot(from, step_);
  float inside = b * b - a * (dot(from, from) - 1.0);
  float reach = (-b - sqrt(max(0.0, inside))) / a;
  if (inside > 0.0 && reach > 0.0 && reach < hit.reach) {
    vec3 local = from + step_ * reach;
    hit = CabinHit(reach, local, normalize(local / size), at, size, finish);
  }
}
void cabinBox(inout CabinHit hit, vec3 p, vec3 way, vec3 at, vec3 size, int finish) {
  vec3 one = (at - size - p) / way;
  vec3 two = (at + size - p) / way;
  vec3 near = min(one, two);
  vec3 far = max(one, two);
  float enter = max(near.x, max(near.y, near.z));
  if (enter > 0.0 && enter < min(far.x, min(far.y, far.z)) && enter < hit.reach) {
    vec3 local = (p + way * enter - at) / size;
    vec3 facing = near.x >= max(near.y, near.z) ? vec3(sign(local.x), 0.0, 0.0)
      : near.y >= near.z ? vec3(0.0, sign(local.y), 0.0) : vec3(0.0, 0.0, sign(local.z));
    hit = CabinHit(enter, local, facing, at, size, finish);
  }
}
const vec3 CABIN_COLOR[${CABIN_COLOR.length}] = vec3[${CABIN_COLOR.length}](${CABIN_COLOR.map((color) => glslVec3(color)).join(', ')});
vec3 cabin(vec3 p, vec3 sight) {
  vec3 way = -sight;
  way = vec3(abs(way.x) < 1e-4 ? 1e-4 : way.x, abs(way.y) < 1e-4 ? 1e-4 : way.y, abs(way.z) < 1e-4 ? 1e-4 : way.z);
  CabinHit hit = CabinHit(1e9, vec3(0.0), vec3(0.0, 0.0, 1.0), vec3(0.0), vec3(1.0), 0);
  vec3 panelAt;
  vec3 panelSize;
  if (p.x > ${g(SCOUT_GLASS_FROM)}) {
${cabGlsl(CABS[0])}
  } else {
${cabGlsl(CABS[1])}
  }
  if (hit.reach > 1e8) {
    return ${glslVec3(L.cabin)};
  }
  vec3 place = hit.local * hit.size + hit.at;
  vec3 toPanel = panelAt - vec3(panelSize.x, 0.0, -panelSize.z) - place;
  toPanel.y = panelAt.y + clamp(place.y, -panelSize.y, panelSize.y) - place.y;
  float near = dot(toPanel, toPanel);
  float glow = (max(0.0, dot(toPanel, hit.facing) / sqrt(near + 1e-9)) + 0.15) / (1.0 + near / ${g(L.panelReach ** 2)});
  float lift = 0.1 + 0.9 * max(0.0, dot(hit.facing, vec3(0.3, 0.42, 0.78)));
  vec3 color = CABIN_COLOR[hit.finish];
  vec3 light = ${glslVec3(L.cabinLight)} * lift;
  vec3 cool = ${glslVec3(L.consoleCool)};
  vec3 local = hit.local;
  if (hit.finish == ${CABIN.shell}) {
    float visor = smoothstep(0.3, 0.38, local.x) * (1.0 - smoothstep(0.46, 0.54, abs(local.z - 0.02)));
    float streak = visor * (1.0 - smoothstep(0.02, 0.1, abs(local.z - 0.3 + local.y * 0.12))) * 0.5;
    float stripe = (1.0 - smoothstep(0.14, 0.2, abs(local.y))) * (1.0 - visor);
    vec3 lit = mix(color, ${glslVec3(L.consoleWarm)} * 0.36, stripe) * (light + cool * glow * 0.8);
    return ${glslVec3(L.cabin)} + mix(lit, vec3(0.01) + cool * glow * 0.22 + ${glslVec3(L.cabinLight)} * streak, visor);
  }
  float trim = 0.0;
  float lamp = 0.0;
  float warm = 0.0;
  if (hit.finish == ${CABIN.suit}) {
    trim = 1.0 - smoothstep(0.09, 0.14, abs(abs(local.y) - 0.42));
  } else if (hit.finish == ${CABIN.panel} && local.x < 0.55 && hit.facing.x <= 0.0) {
    float u = (local.y * 0.5 + 0.5) * 3.0;
    float v = hit.facing.z > 0.0 ? (local.x + 1.0) / 1.55 : local.z * 0.5 + 0.5;
    float cell = floor(u);
    float off = abs(u - cell - 0.5);
    lamp = (1.0 - smoothstep(0.36, 0.4, off)) * (1.0 - smoothstep(0.34, 0.4, abs(v - 0.5)))
      * (0.16 + (hash3(ivec3(int(cell), int(floor(v * 9.0)), 5)) > off * 2.2 ? 0.5 : 0.0));
    warm = cell != 1.0 && hash3(ivec3(int(cell), 3, 9)) > 0.5 ? 1.0 : 0.0;
  } else if (hit.finish == ${CABIN.console} && hit.facing.z > 0.0) {
    vec2 uv = local.xy * hit.size.xy / ${g(L.switchPitch)};
    vec2 off = abs(fract(uv) - 0.5);
    float pick = hash3(ivec3(ivec2(floor(uv)), 41));
    lamp = pick < ${g(L.switchLit)} ? 0.8 * (1.0 - smoothstep(0.18, 0.28, off.x)) * (1.0 - smoothstep(0.12, 0.22, off.y)) : 0.0;
    warm = pick < ${g(L.switchLit * 0.4)} ? 1.0 : 0.0;
  }
  return ${glslVec3(L.cabin)} + mix(color, vec3(0.42), trim) * (light + cool * glow)
    + mix(cool, ${glslVec3(L.consoleWarm)}, warm) * lamp;
}
vec3 bayFog(vec3 color, vec2 at) {
  float fog = smoothstep(${g(L.fogNear)}, ${g(L.fogFar)}, length(at)) * ${g(L.fogMost)};
  vec3 level = vec3(${g(L.bayLevel)});
  vec2 off;
${L.pools
  .map(
    ({ at, reach, color }) =>
      `  off = (at - vec2(${g(at[0])}, ${g(at[1])})) / ${g(reach)};\n  level += ${glslVec3(color)} * exp(-dot(off, off));`
  )
  .join('\n')}
  return mix(color * level, ${glslVec3(L.fogColor)}, fog);
}
float deckLine(float d, float half_, float pixel) {
  return 1.0 - smoothstep(half_, half_ + pixel * 1.4, d);
}
float gridDistance(float v, float step_) {
  return abs(v - floor(v / step_ + 0.5) * step_);
}
/** deck: grid spacing, shockwave radius, shockwave strength. */
vec3 deckLines(vec2 at, float pixel, vec3 deck) {
  float minor = max(deckLine(gridDistance(at.x, deck.x), ${g(L.gridMinor)}, pixel),
                    deckLine(gridDistance(at.y, deck.x), ${g(L.gridMinor)}, pixel));
  float major = max(deckLine(gridDistance(at.x, deck.x * 4.0), ${g(L.gridMajor)}, pixel),
                    deckLine(gridDistance(at.y, deck.x * 4.0), ${g(L.gridMajor)}, pixel));
  float fore = at.x > 0.0 ? deckLine(abs(at.y), ${g(L.gridMajor * 1.3)}, pixel) : 0.0;
  float port = at.y > 0.0 ? deckLine(abs(at.x), ${g(L.gridMajor * 1.3)}, pixel) : 0.0;
  float d = (length(at) - deck.y) / ${g(L.ringWidth)};
  float sunk = mix(${g(L.gridSunk)}, 1.0, smoothstep(0.3, ${g(L.gridWhole)}, length(at)));
  return (${glslVec3(L.gridColor)} * (minor * 0.3 + major * 0.5)
    + ${glslVec3(L.foreColor)} * fore * 0.6 + ${glslVec3(L.portColor)} * port * 0.5) * sunk
    + ${glslVec3(L.ringColor)} * exp(-d * d) * deck.z;
}
/**
 * p, n: model space; inward: the way in from the nearest hard edge along the surface.
 * turn: model axes into hero space; toShade: hero space into shading axes.
 * mood: key, fill, rim, mirror; under: its color, then the warm lamps' gain; warm: the way to
 * them and how hard they catch edges; rimFrom: the way to the rim light. lampAt: where the lamp stands, then its reach; lampLight:
 * its color, then the share that reaches here. A highlight past 1 is a module held up for comparison. The
 * caller applies the mood's haze.
 */
vec3 shadeHero(int material, float toneIn, float edge, vec3 p, vec3 n, vec3 inward, mat3 turn, mat3 toShade, vec3 at, vec3 sight,
               vec3 view, float pixel, float curveIn, float key, float open, vec3 identity, float glow,
               float highlight, float flash, vec3 deck, vec4 mood, vec4 under, vec4 warm, vec3 keyColor, vec3 rimFrom, float contact,
               vec4 lampAt, vec4 lampLight) {
  if (FINISH_GLOW[material] > 0.0) {
    vec3 color = material == ${HERO.hot} ? ${glslVec3(L.hotColor)} * glow
      : material == ${HERO.lamp} ? ${glslVec3(L.lampColor)} : identity * ${g(L.lightGain)};
    return color * max(0.45, (toShade * (turn * n)).z);
  }
  float coat = FINISH_COAT[material];
  vec3 relief = n;
  float metal = FINISH_METAL[material];
  float rough = FINISH_ROUGH[material];
  vec3 base = FINISH_BASE[material] * (0.94 + toneIn * 0.12);
  if (material == ${HERO.paint} || material == ${HERO.enamel}) {
    base *= pow(identity, vec3(${g(L.paintPower)}));
  }
  if (material == ${HERO.heat}) {
    base = heatStain(toneIn + (valueNoise(p * 23.0) - 0.5) * 0.16);
  }
  float down = 1.0;
  if (material == ${HERO.deck}) {
    down += ${g(L.deckPool)} * exp(-dot(p.xy, p.xy) / ${g(L.deckPoolReach ** 2)});
  }
  float plates = FINISH_PLATES[material];
  float chips = FINISH_CHIP[material];
  float ragged = chips > 0.0 ? wearNoise(p) : 0.0;
  float run = chips > 0.0 ? smoothstep(0.46, 0.62, valueNoise(p * 11.0 + vec3(5.0, 0.0, 2.0))) : 0.0;
  float flake = -1.0;
  if (plates > 0.0) {
    vec3 a = abs(n);
    bool flatTop = a.z >= a.x && a.z >= a.y;
    vec2 uv = flatTop ? p.xy : (a.y >= a.x ? p.xz : p.yz);
    float row = floor(uv.y / ${g(L.plateHeight)} + 0.5);
    float along = uv.x / ${g(L.plateLength)} + hash3(ivec3(int(row), 7, 3));
    float column = floor(along);
    float du = min(along - column, 1.0 - along + column) * ${g(L.plateLength)};
    float dv = (0.5 - abs(uv.y / ${g(L.plateHeight)} - row)) * ${g(L.plateHeight)};
    float seam = 1.0 - smoothstep(${g(L.seam)}, ${g(L.seam)} + pixel * 1.2, min(du, dv));
    float visible = 1.0 - smoothstep(0.004, 0.009, pixel);
    down *= 1.0 + (hash3(ivec3(int(row), int(column), 11)) - 0.5) * ${g(L.plateTone)} * plates;
    down *= 1.0 - seam * ${g(L.seamDepth)} * plates * visible;
    float l = (dv - ${g(L.seam * 2.6)}) / (${g(L.seam)} + pixel);
    float lip = exp(-l * l) * (uv.y > row * ${g(L.plateHeight)} ? 1.0 : 0.0);
    down *= 1.0 + lip * ${g(L.seamLip)} * plates * visible * (1.0 - seam);
    float gap = min(du, dv);
    float crept = ${g(L.seamDirtReach)} * max(0.0, ragged * 1.9 - 0.45) - gap;
    down *= 1.0 - ${g(L.seamDirt)} * plates * smoothstep(-pixel - 0.0012, pixel, crept);
    flake = ${g(L.seamChip)} * run * chips * max(0.0, ragged * 2.4 - 0.8) - gap;
    float dragged = smoothstep(0.56, 0.66, valueNoise(p * vec3(5.0, 64.0, 64.0) + vec3(0.0, 11.0, 0.0)) * 0.7
      + valueNoise(p * vec3(8.0, 7.0, 7.0) + vec3(21.0, 0.0, 0.0)) * 0.3);
    down *= 1.0 - ${g(L.streak)} * dragged * plates * visible;
    vec2 within_ = vec2(along - column - 0.5, uv.y / ${g(L.plateHeight)} - row);
    vec2 roll = exp(-vec2((0.5 - abs(within_.x)) * ${g(L.plateLength)}, dv) / ${g(L.groove)}) * ${g(L.grooveLean)};
    vec2 outward = vec2(within_.x > 0.0 ? 1.0 : -1.0, within_.y > 0.0 ? 1.0 : -1.0);
    vec2 r = vec2((fract(uv.x / ${g(L.rivetPitch)}) - 0.5) * ${g(L.rivetPitch)}, dv - ${g(L.rivetInset)});
    float rivet = length(r);
    float dome = (1.0 - smoothstep(${g(L.rivetRadius)}, ${g(L.rivetRadius)} + pixel, rivet))
      * (1.0 - smoothstep(0.0016, 0.004, pixel)) * ${g(L.rivetLean / L.rivetRadius)};
    vec2 tilt = within_ * 2.0 * ${g(L.pillow)} * vec2(0.5, 1.0)
      + (vec2(hash3(ivec3(int(row), int(column), 71)), hash3(ivec3(int(row), int(column), 73))) - 0.5) * ${g(L.askew * 2)}
      + outward * roll * visible + r * dome * vec2(1.0, -outward.y);
    relief += plates * (tilt.x * along_(flatTop || a.y >= a.x ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0), n)
      + tilt.y * along_(flatTop ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0), n));
    vec2 cells = vec2(${L.hatchCells.map(g).join(', ')});
    vec2 h = vec2(along - column, uv.y / ${g(L.plateHeight)} - row + 0.5) * cells;
    vec2 cellAt = floor(h);
    float pick = hash3(ivec3(ivec2(row * cells.y + cellAt.y, column * cells.x + cellAt.x), 53));
    vec2 toCell = (0.5 - abs(h - cellAt - 0.5)) * vec2(${g(L.plateLength)}, ${g(L.plateHeight)}) / cells;
    float rim = min(toCell.x, toCell.y) - ${g(L.hatchInset)};
    float cut = pick < ${g(L.hatchShare)} ? plates * visible * smoothstep(${g(L.hatchInset)}, 0.018, edge) : 0.0;
    float within = smoothstep(-pixel, pixel, rim);
    float groove = 1.0 - smoothstep(${g(L.seam * 0.8)}, ${g(L.seam * 0.8)} + pixel * 1.2, abs(rim));
    float slat = abs(fract(uv.y / ${g(L.ventPitch)}) - 0.5) * 2.0;
    float vent = pick < ${g(L.ventShare)} ? within * smoothstep(0.3, 0.7, slat) * ${g(L.ventDepth)} : 0.0;
    down *= 1.0 + (pick / ${g(L.hatchShare)} - 0.6) * ${g(L.hatchTone)} * within * cut;
    down *= 1.0 - max(groove * ${g(L.hatchDepth)}, vent) * cut;
    if (material == ${HERO.paint}) {
      float bleached = hash3(ivec3(int(row), int(column), 61));
      bleached *= bleached;
      base = mix(base, vec3(dot(base, vec3(0.3, 0.5, 0.2))), bleached * ${g(L.weather)});
      base *= 1.0 - ${g(L.weatherDark)} * bleached;
      float flank = 1.0 - smoothstep(0.35, 0.7, n.z);
      float patched = hash3(ivec3(int(column), int(row), 29)) < ${g(L.patchShare)} ? ${g(L.patchFade)} : 0.0;
      float grey = (base.r + base.g + base.b) / 3.0;
      base *= mix(vec3(1.0), ${glslVec3(L.flankPaint)}, flank);
      base = mix(base, ${glslVec3(L.patchColor)} * (0.55 + grey), patched * (1.0 - 0.6 * flank));
    }
    float head = 1.0 - smoothstep(${g(L.rivetRadius)} - pixel * 0.5, ${g(L.rivetRadius)} + pixel, rivet);
    down *= 1.0 - head * 0.16 * (1.0 - smoothstep(0.0022, 0.0045, pixel));
  }
  float dirt = valueNoise(p * vec3(5.0, 17.0, 17.0) + vec3(9.0, 0.0, 0.0)) * 0.65
    + valueNoise(p * 31.0 + vec3(0.0, 0.0, 5.0)) * 0.35;
  down *= 1.0 - (plates > 0.0 || material == ${HERO.deck} || material == ${HERO.floor} ? ${g(L.grime * 0.4)} : ${g(L.grime)}) * smoothstep(0.42, 0.8, dirt);
  rough = clamp(rough + (dirt - 0.42) * (material == ${HERO.glass} ? ${g(L.roughen * 0.1)} : ${g(L.roughen)}), 0.02, 1.0);
  if (plates > 0.0) {
    float scratch = smoothstep(0.8, 0.9, valueNoise(p * vec3(7.0, 150.0, 150.0) + vec3(31.0, 0.0, 0.0)));
    base = mix(base, ${glslVec3(L.chipColor)} * 0.7, scratch * ${g(L.scratch)} * (1.0 - smoothstep(0.004, 0.009, pixel)));
  }
  if (material == ${HERO.carbon}) {
    ivec2 tow = ivec2(floor(vec2(p.x, p.y + p.z) / ${g(L.weave)}));
    float over = ((tow.x + tow.y) & 3) < 2 ? 1.0 : -1.0;
    float near = 1.0 - smoothstep(0.0015, 0.004, pixel);
    relief += over * 0.16 * near * along_(vec3(1.0, 0.0, 0.0), n);
    down *= 1.0 + over * 0.28 * near;
  }
  if (material != ${HERO.glass}) {
    float wander = ${g(L.warp * 2)} * (material == ${HERO.deck} || material == ${HERO.floor} ? 0.1 : metal > 0.9 ? 0.6 : 1.0);
    relief += (valueNoise(p * ${g(L.warpScale)} + vec3(0.0, 50.0, 0.0)) - 0.5) * wander * along_(vec3(0.0, 1.0, 0.0), n)
      + (valueNoise(p * ${g(L.warpScale)} + vec3(90.0, 0.0, 0.0)) - 0.5) * wander * along_(vec3(0.0, 0.0, 1.0), n);
  }
  if (material == ${HERO.foil}) {
    vec3 fold = vec3(
      valueNoise(p * ${g(L.crumpleScale)}),
      valueNoise(p * ${g(L.crumpleScale)} + vec3(31.0, 0.0, 17.0)),
      valueNoise(p * ${g(L.crumpleScale)} + vec3(62.0, 0.0, 34.0))) - 0.5;
    vec3 crease = (abs(fold) * 4.0 - 0.5) * ${g(L.crumple)};
    relief += crease - n * dot(crease, n);
  }
  float roundOver = ${g(L.bevel)} + pixel * 0.7;
  float swing = edge < roundOver ? pow(1.0 - edge / roundOver, 1.5) * ${g(L.bevelLean)} : 0.0;
  relief = normalize(relief - inward * swing);
  float soot = (1.0 - smoothstep(${g(L.sootFull)}, ${g(L.sootFrom)}, p.x)) * smoothstep(0.2, 0.62, dirt + 0.12)
    * (plates > 0.0 ? 1.0 : 0.5);
  down *= 1.0 - ${g(L.soot)} * soot;
  coat *= 1.0 - 0.85 * soot;
  rough = mix(rough, 0.8, soot * 0.5);
  float reachMost = ${g(L.chipReach)} * mix(1.0, ${g(L.leadingWear)}, smoothstep(0.15, 0.6, n.x));
  if (chips > 0.0) {
    flake = max(flake, reachMost * chips * (0.2 + 0.8 * run) * max(0.0, ragged * 2.6 - 0.75) - edge);
    float soft = pixel * 0.6;
    float primed = smoothstep(-soft, soft, flake + ${g(L.primerReach)});
    float chip = smoothstep(-soft, soft, flake);
    base = mix(base, ${glslVec3(L.primer)}, primed * 0.85);
    base = mix(base, ${glslVec3(L.chipColor)}, chip);
    metal = mix(metal, 0.55, chip);
    rough = mix(mix(rough, 0.7, primed), 0.46, chip);
    coat *= 1.0 - primed;
  }
  base *= down;
  float line = (1.0 - smoothstep(${g(L.edgeWidth * 0.4)}, ${g(L.edgeWidth)} + pixel, edge))
    * ${g(L.edgeWidth)} / (${g(L.edgeWidth)} + pixel);
  float curve = curveIn + (swing > 0.0 ? ${g(L.bevelLean)} * pixel / roundOver : 0.0);
  rough = spreadBy(rough, curve);
  float coatRough = spreadBy(${g(COAT_ROUGH)}, curve);
  vec3 world = turn * relief;
  vec3 smooth_ = turn * n;
  vec3 shade = toShade * world;
  vec3 eye = toShade * view;
  float keyLight = 1.0 - (1.0 - key) * ${g(L.shadow)};
  open = pow(open, contact);
  float up = world.z * 0.5 + 0.5;
  float facing = max(dot(world, view), 0.0);
  float away = 1.0 - facing;
  float rimward = max(dot(world, rimFrom), 0.0);
  float warmDot = dot(world, warm.xyz);
  float warmward = max(warmDot, 0.0);
  float warmEdge = smoothstep(-0.3, 0.4, warmDot) * (pow(away, 2.5) + line * 0.8) + warmward * ${g(L.warmWash)};
  float warmNear = 0.3 + 0.7 * smoothstep(-0.6, 0.9, dot(at, warm.xyz));
  float lambert = max(dot(shade, KEY_LIGHT), 0.0);
  float keyed = keyLight * (0.5 + 0.5 * open) * mood.x;
  float keyGleam = gleam(shade, eye, KEY_LIGHT, rough) * ${g(L.keySpecular)} * keyed;
  float rimGleam = gleam(world, view, rimFrom, rough) * ${g(L.rimSpecular)} * open * mood.z;
  float warmGleam = gleam(world, view, warm.xyz, rough) * ${g(L.warmSpecular)} * open * (under.w + warm.w * warmNear);
  float coatShare = coat * (0.045 + 0.7 * pow(1.0 - max(dot(smooth_, view), 0.0), 5.0));
  float coatGleam = coat * 0.05 * gleam(shade, eye, KEY_LIGHT, 0.12 + coatRough) * ${g(L.keySpecular)} * keyed;
  float mirrored = open * (0.3 + 0.7 * keyLight) * mood.w;
  float lampFar = length(lampAt.xyz - at);
  vec3 lampward = (lampAt.xyz - at) / max(1e-3, lampFar);
  float lampNear = lampFar / lampAt.w;
  lampNear = lampLight.a * open / ((1.0 + lampNear * lampNear) * (1.0 + lampNear * lampNear));
  float lampFace = max(dot(world, lampward), 0.0) * lampNear;
  float lampGleam = gleam(world, view, lampward, rough) * ${g(L.warmSpecular)} * lampNear;
  vec3 mirror = bay(2.0 * facing * world - view, rough);
  vec3 level_ = mix(world, smooth_, ${g(COAT_BLEND)});
  vec3 clear = bay(2.0 * max(dot(level_, view), 0.0) * level_ - view, coatRough);
  vec3 ambient = mix(${glslVec3(SHADING.ambientLow)}, ${glslVec3(SHADING.ambientHigh)}, max(shade.z, 0.0));
  vec3 reflectance = mix(vec3(0.04), base, metal);
  vec3 fresnel = reflectance + (1.0 - reflectance) * pow(away, 5.0) * (1.0 - rough) * 0.8;
  vec3 body = base * (lambert * keyColor * keyed
    + (mix(${glslVec3(L.ground)}, ${glslVec3(L.sky)}, up) + ambient) * open * mood.y
    + ${glslVec3(L.rimColor)} * rimward * ${g(L.rimDiffuse)} * open * mood.z
    + ${glslVec3(L.warmColor)} * warmward * ${g(L.warmGain)} * open * under.w + lampLight.rgb * lampFace);
  vec3 marks = material == ${HERO.deck} ? deckLines(p.xy, pixel, deck) * open * (0.45 + 0.55 * key) : vec3(0.0);
  if (material == ${HERO.bore}) {
    marks = (${glslVec3(L.boreNear)} * pow(toneIn, 5.0) + ${glslVec3(L.boreFar)} * toneIn * toneIn) * glow;
  }
  vec3 lit = marks + body * (1.0 - 0.84 * metal) * (1.0 - coatShare)
    + (keyGleam * keyColor + rimGleam * ${glslVec3(L.rimColor)} + warmGleam * ${glslVec3(L.warmColor)} + lampGleam * lampLight.rgb) * fresnel
    + coatGleam * keyColor
    + mirror * fresnel * mirrored
    + clear * coatShare * mirrored
    + ${glslVec3(L.rimColor)} * rimward * away * away * away * ${g(L.rimEdge)} * open * mood.z * (1.0 - 0.5 * rough)
    + (base * 0.6 + 0.14) * ${glslVec3(L.warmColor)} * warmEdge * warmNear * open * warm.w
    + (base + 0.03) * under.rgb * padRing(at, world) * (0.35 + 0.65 * open)
    + (base * 0.6 + 0.08) * line * ${g(L.edgeGain)} * open * (0.4 + 0.6 * keyLight) * mood.x
    + identity * min(highlight, 1.0) * (${g(L.highlightFill)} + ${g(L.highlightEdge)} * (away * away * away + line * 0.8))
    + ${glslVec3(L.flashColor)} * flash
    + (material == ${HERO.glass} ? cabin(p, sight) * (1.0 - fresnel) : vec3(0.0));
  float outline = ${g(L.ghostFill)} + away * away + line * ${g(L.ghostLine)};
  return mix(lit, lit * ${g(1 - L.ghostClear)} + identity * outline, max(0.0, highlight - 1.0));
}`;
