/**
 * How the hangar's hero models take light (art canon, "Menu stage"): play's own
 * key, fill and highlight shoulder, on surfaces that have a finish. The model
 * itself carries the form: its rounded edges, its panel breaks and the soft
 * shadow its pieces lay on each other. This adds what light does to it: broad,
 * quiet paint that shows its panels, seams and doors only close up and is worn
 * where something rubs it, bare steel, copper and
 * heat-stained bells that mirror the bay's lamps in their own color, lamps with
 * a hot core that spill on the metal round them, and dirt where no hand
 * reaches. The stage adds the key's cast shadow, contact shadow between parts,
 * light off the deck from below, a cool rim from behind, a warm fill from the
 * bay's lamps, the scan over a module held up for comparison and the spark of a
 * module's mount as it seats.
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
import {
  CABIN_IDLE,
  type CabinLight,
  GLASS,
  SCREENS_GLSL,
  SLIDE,
  screenGlow,
  smudged,
  visorGlow,
} from './heroCrew';
import { DECK_GLSL, deckPlate } from './heroDeck';
import { FACE_GLSL, faceBehind } from './heroFace';
import { C, HERO_NOISE_GLSL, hash3, normalize, smooth, valueNoise } from './heroNoise';
import { footprint, HERO_PLATES_GLSL, plated } from './heroPlates';
import { HERO, type HeroMaterial, UNBAKED, type Vec3 } from './solid';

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
  readonly glow: number;
}

/** Paint, light and glow take the crew color; `base` scales it for those. */
const FINISH: Readonly<Record<HeroMaterial, Finish>> = {
  [HERO.paint]: {
    base: [0.56, 0.43, 0.455],
    metal: 0,
    rough: 0.56,
    coat: 0.22,
    chip: 0.55,
    glow: 0,
  },
  [HERO.ceramic]: {
    base: [0.58, 0.56, 0.52],
    metal: 0,
    rough: 0.66,
    coat: 0.1,
    chip: 0.1,
    glow: 0,
  },
  [HERO.steel]: {
    base: [0.4, 0.41, 0.43],
    metal: 1,
    rough: 0.42,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.mech]: {
    base: [0.085, 0.09, 0.1],
    metal: 0.35,
    rough: 0.6,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.glass]: {
    base: [0.015, 0.035, 0.055],
    metal: 0,
    rough: 0.03,
    coat: 1,
    chip: 0,
    glow: 0,
  },
  [HERO.hot]: {
    base: [0, 0, 0],
    metal: 0,
    rough: 1,
    coat: 0,
    chip: 0,
    glow: 1,
  },
  [HERO.light]: {
    base: [0, 0, 0],
    metal: 0,
    rough: 1,
    coat: 0,
    chip: 0,
    glow: 1,
  },
  [HERO.rubber]: {
    base: [0.022, 0.024, 0.028],
    metal: 0,
    rough: 0.82,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.copper]: {
    base: [0.72, 0.38, 0.22],
    metal: 1,
    rough: 0.3,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.amber]: {
    base: [0.8, 0.42, 0.06],
    metal: 0,
    rough: 0.46,
    coat: 0.5,
    chip: 0.25,
    glow: 0,
  },
  [HERO.slate]: {
    base: [0.075, 0.09, 0.108],
    metal: 0,
    rough: 0.55,
    coat: 0.2,
    chip: 0.6,
    glow: 0,
  },
  [HERO.lamp]: {
    base: [0, 0, 0],
    metal: 0,
    rough: 1,
    coat: 0,
    chip: 0,
    glow: 1,
  },
  [HERO.stencil]: {
    base: [0.5, 0.52, 0.53],
    metal: 0,
    rough: 0.7,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.foil]: {
    base: [0.86, 0.58, 0.2],
    metal: 0.72,
    rough: 0.3,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.deck]: {
    base: [0.015, 0.021, 0.029],
    metal: 0,
    rough: 0.62,
    coat: 0.05,
    chip: 0,
    glow: 0,
  },
  [HERO.heat]: {
    base: [0.6, 0.6, 0.6],
    metal: 1,
    rough: 0.28,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.carbon]: {
    base: [0.026, 0.028, 0.032],
    metal: 0,
    rough: 0.42,
    coat: 0.8,
    chip: 0.35,
    glow: 0,
  },
  [HERO.bore]: {
    base: [0.075, 0.07, 0.068],
    metal: 0.5,
    rough: 0.62,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.enamel]: {
    base: [0.56, 0.56, 0.58],
    metal: 0,
    rough: 0.4,
    coat: 0.7,
    chip: 0.6,
    glow: 0,
  },
  [HERO.bone]: {
    base: [0.66, 0.65, 0.61],
    metal: 0,
    rough: 0.5,
    coat: 0.35,
    chip: 0.12,
    glow: 0,
  },
  [HERO.cell]: {
    base: [0.012, 0.028, 0.105],
    metal: 0.25,
    rough: 0.2,
    coat: 0.55,
    chip: 0,
    glow: 0,
  },
  [HERO.lens]: {
    base: [0.05, 0.03, 0.09],
    metal: 0.6,
    rough: 0.08,
    coat: 1,
    chip: 0,
    glow: 0,
  },
  [HERO.floor]: {
    base: [0.05, 0.056, 0.066],
    metal: 0,
    rough: 0.5,
    coat: 0.12,
    chip: 0,
    glow: 0,
  },
  [HERO.gold]: {
    // Redder than the metal is, for its shade: see `gildedShade`.
    base: [0.95, 0.535, 0.15],
    metal: 0.86,
    rough: 0.24,
    coat: 0.2,
    chip: 0,
    glow: 0,
  },
  [HERO.cloth]: {
    base: [0.62, 0.2, 0.05],
    metal: 0,
    rough: 0.86,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.visor]: {
    base: [0.075, 0.07, 0.1],
    metal: 0.82,
    rough: 0.06,
    coat: 1,
    chip: 0,
    glow: 0,
  },
  [HERO.screen]: {
    base: [0.012, 0.02, 0.024],
    metal: 0,
    rough: 0.2,
    coat: 0.6,
    chip: 0,
    glow: 0,
  },
  [HERO.faded]: {
    base: [0.092, 0.1, 0.108],
    metal: 0,
    rough: 0.7,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.stone]: {
    base: [0.135, 0.115, 0.105],
    metal: 0,
    rough: 0.86,
    coat: 0,
    chip: 0,
    glow: 0,
  },
  [HERO.ice]: {
    base: [0.24, 0.72, 0.82],
    metal: 0.1,
    rough: 0.2,
    coat: 0.9,
    chip: 0,
    glow: 0,
  },
  [HERO.rubble]: {
    base: [0.66, 0.25, 0.07],
    metal: 0,
    rough: 0.62,
    coat: 0.12,
    chip: 0,
    glow: 0,
  },
  [HERO.crystal]: {
    base: [0.4, 0.17, 0.78],
    metal: 0.2,
    rough: 0.16,
    coat: 1,
    chip: 0,
    glow: 0,
  },
};

/** The light the screens throw round a cabin: bluer than any hull, so the crew sits in a glow of its own. */
const CABIN_SPILL: Rgb = [0.4, 1.25, 2.6];
/** How much of the warm lamps' wash a visor takes. */
const VISOR_WASH = 0.12;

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
  /** The coat under the paint, bared in a ring round a chip, and the share of the chip that goes through to metal. */
  primer: [0.13, 0.125, 0.12] as Rgb,
  chipThrough: 0.55,
  /**
   * Paint wears through only where something rubs it: this far in from an edge at most, in runs
   * with sound stretches between them. A piece says how worn it is: a hatch, a wing root and a
   * leading edge far more than a plate no one touches. Edges that meet the oncoming dust go further.
   */
  chipReach: [0.0016, 0.0092] as const,
  chipRuns: [0.54, 0.24] as const,
  leadingWear: 1.7,
  /**
   * What `heroPlates.ts` gives a sheet is worth this much: up to a tenth of its brightness as
   * seen either way, a slight drift of its hue, and a clearly different gloss, so highlights break as the ship turns.
   */
  sheetTone: 0.38,
  sheetTint: [0.1, 0.0, -0.09] as Rgb,
  sheetGloss: 0.4,
  sheetCoat: 1.7,
  sheetDark: 0.86,
  /** How far its rims, rivets and doors lean the surface. */
  sheetLean: 1,
  /** Dirt gathers this far either side of a seam. */
  seamReach: 0.006,
  seamGrime: 0.34,
  /** What runs off seams and vents: how much of the paint it hides, and its color. */
  grimeRun: 0.55,
  grimeColor: [0.052, 0.046, 0.04] as Rgb,
  /** Dust lies on what faces up, thin and pale. */
  dust: 0.16,
  dustColor: [0.3, 0.28, 0.25] as Rgb,
  /** Rain and coolant drag it down a flank in thin lines. */
  weep: 0.16,
  /** Broad, soft change across a painted surface: how much darker its dull patches are. */
  mottle: 0.13,
  /** The slipstream's faint streaks aft. */
  streak: 0.1,
  /** Soot, licked forward from the bells in long tongues: where it starts, where it is thickest, and how dark. */
  sootFrom: -0.2,
  sootFull: -0.6,
  soot: 0.6,
  /** Patches of dulled and rubbed finish break every reflection up. */
  roughen: 0.08,
  /** A shape without modelled bevels has its hard edges rounded over this width, its normal leaning this far out at the corner. */
  bevel: 0.0052,
  bevelLean: 0.95,
  /** The thin line of worn light along it. */
  edgeWidth: 0.0026,
  edgeGain: 0.07,
  /** Sheet metal is never quite flat: how far, and how often, a surface wanders. */
  warp: 0.016,
  warpScale: 9,
  /**
   * Foil is a thin sheet crushed and pulled flat again: it billows between sharp creases. Each
   * scale of them: how many to a unit, and how far the sheet leans off them.
   */
  creases: [
    [9, 0.34],
    [21, 0.42],
    [52, 0.2],
  ] as const,
  /** A pressure suit hangs in soft folds with small ones between: how many to a unit, and how deep. */
  folds: [
    [26, 0.2],
    [64, 0.16],
  ] as const,
  /** Under a fierce coloured light crew paint keeps this much of its own hue, and takes the light's at its edges instead. */
  trueHue: 0.86,
  warmedEdge: 0.5,
  /** Creases go flat once they are this many to a pixel, from the first to the last, or far foil sparkles. */
  creaseFine: [0.25, 0.8] as const,
  /** Width of one tow of carbon twill. */
  weave: 0.0065,
  /** Dirt settles where air and hands do not reach: how dark, in a corner shut in on all sides. */
  grime: 0.5,
  /** How much of the shadow between seated parts a baked surface still takes, and the bake's contrast. */
  bakedContact: 0.6,
  bakedPower: 1.35,
  /**
   * What light reaches a crease has bounced off its walls, and brings their color: a joint in cream
   * paint is brown and one in rubber black. How much of it a white crease would get back.
   */
  bounce: 0.9,
  /** A lamp's glass is deep in its own color at the rim and near white at the core. */
  lampRim: 0.62,
  lampCore: [1.5, 1.6, 1.6] as Rgb,
  /** What a recessed lamp throws on the metal round it. */
  spill: 2.6,
  /** Fill from the whole bay, above and below. */
  sky: [0.15, 0.2, 0.28] as Rgb,
  ground: [0.075, 0.105, 0.12] as Rgb,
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
  /** The same while raw fire fills it, before the drive burns clean: coal red, and white-gold as it swells. */
  rawNear: [2.3, 0.56, 0.13] as Rgb,
  rawFar: [0.9, 0.1, 0.02] as Rgb,
  rawHot: [2.6, 0.7, 0.18] as Rgb,
  lampColor: [2, 1.35, 0.7] as Rgb,
  lightGain: 1.75,
  /** A module in hand is lit from where the pilot stands, in its own colors, with a thread of light at its edge. */
  inspect: [0.6, 0.58, 0.54] as Rgb,
  highlightEdge: 0.07,
  /** Under the pointer its edges burn this much brighter. */
  pointedEdge: 0.75,
  /**
   * A module held up for comparison: its thin lit outline, and the bar of light that crosses it once.
   * The bar is light and not paint: it shows what it crosses in its own color, and only the edges
   * under it burn.
   */
  heldRim: 0.5,
  scanColor: [1, 0.97, 0.9] as Rgb,
  scanGain: 0.8,
  scanWidth: 0.038,
  scanEdge: 0.3,
  /** Seat flash: a hot light at the mount that falls on the part's own paint, hottest on its edges. */
  flashColor: [2.4, 1.75, 1] as Rgb,
  flashGain: 0.55,
  flashEdge: 0.35,
  flashReach: 0.13,
  /**
   * Gold in shade answers with its own hue, however blue the light it stands in: teal light on true
   * gold turns moss green. It keeps this much of its hue, up to the brightness where glints begin,
   * and never falls darker than `gildedDeep` of itself, less in its corners.
   */
  gildedShade: 0.88,
  gildedGlint: [0.5, 1.3] as const,
  gildedDeep: 0.42,
  /** How dark the key's shadow falls. */
  shadow: 0.86,
  /**
   * The bay is dark but for pools of light: each lamp's middle on the floor (x, y), its reach and
   * its color. Between them only this much is left, and all of it fades into the haze with distance.
   */
  bayLevel: 0.24,
  pools: [
    { at: [0, 0.1], reach: 2, color: [0.3, 0.36, 0.42] },
    { at: [-2.5, 2.1], reach: 1.15, color: [1.35, 0.78, 0.36] },
    { at: [2.5, 2.1], reach: 1.15, color: [1.35, 0.78, 0.36] },
    { at: [0, 3.9], reach: 1.9, color: [0.75, 1.3, 1.6] },
    { at: [-4.6, 3.9], reach: 1.7, color: [0.5, 0.86, 1.1] },
    { at: [4.6, 3.9], reach: 1.7, color: [0.5, 0.86, 1.1] },
  ] as readonly { at: readonly [number, number]; reach: number; color: Rgb }[],
  fogColor: hexToRgb('#0C1828'),
  fogNear: 1.6,
  fogFar: 8.5,
  fogMost: 0.6,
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

/**
 * A part's highlight is 0..1 under the pointer. Held up for comparison it is `HELD` plus where the
 * scan line stands along the model's x.
 */
export const HELD = 10;

const slope: Rgb = [0, 0, 0];

/** How `valueNoise` climbs at a point, falling instead where it stands under its middle: a crease runs between. */
function creased(x: number, y: number, z: number): Rgb {
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [fx, fy, fz] = [x - ix, y - iy, z - iz];
  const [ux, uy, uz] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)];
  const a = hash3(ix, iy, iz);
  const ab = hash3(ix + 1, iy, iz) - a;
  const c = hash3(ix, iy + 1, iz);
  const cd = hash3(ix + 1, iy + 1, iz) - c;
  const e = hash3(ix, iy, iz + 1);
  const ef = hash3(ix + 1, iy, iz + 1) - e;
  const g = hash3(ix, iy + 1, iz + 1);
  const gh = hash3(ix + 1, iy + 1, iz + 1) - g;
  const [near, nearFar] = [a + ab * ux, c + cd * ux];
  const [over, overFar] = [e + ef * ux, g + gh * ux];
  const [low, high] = [near + (nearFar - near) * uy, over + (overFar - over) * uy];
  const side = low + (high - low) * uz < 0.5 ? -6 : 6;
  slope[0] = side * fx * (1 - fx) * ((ab + (cd - ab) * uy) * (1 - uz) + (ef + (gh - ef) * uy) * uz);
  slope[1] = side * fy * (1 - fy) * ((nearFar - near) * (1 - uz) + (overFar - over) * uz);
  slope[2] = side * fz * (1 - fz) * (high - low);
  // The sheet lies nearly flat from one crease to the next, whichever way it leans.
  const flat = 0.25 + Math.hypot(slope[0], slope[1], slope[2]);
  for (const axis of C) {
    slope[axis] /= flat;
  }
  return slope;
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
  /** The model's own soft shadow, 1 open to 0 shut in; `UNBAKED` for a shape without one. */
  baked: number;
  /** Light from the lamps set into the model: above 0 the crew's color, below it the warm lamps'. */
  spill: number;
  /** Where the point lies on its plate, along and across it, and the plate's size; no size for a piece left whole. */
  along: number;
  across: number;
  length: number;
  width: number;
  /** 0..1: how hard the piece is worn. */
  worn: number;
  /** Unit model-space directions along and across the plate; zero for a piece left whole. */
  runAlong: [number, number, number];
  runAcross: [number, number, number];
  identity: Readonly<Rgb>;
  glow: number;
  /** Hover light to 1; past 1 the part is a module held up for comparison. */
  highlight: number;
  /** Seat flash, already falling off with distance from the mount. */
  flash: number;
  /** Set for a part of the crew or its tub: model space taken into the pilot's seat, 4 by 4, column-major. */
  seat: Float32Array | null;
  /** The same before the part moved: where the pilot's head is still level and ahead. */
  still: Float32Array | null;
}

const base: Rgb = [0, 0, 0];
const inner: Rgb = [0, 0, 0];
const NONE: Rgb = [0, 0, 0];
const face: Rgb = [0, 0, 0];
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
const BRIGHTNESS: Rgb = [0.3, 0.55, 0.15];
const COAT_BLEND = 0.55;

function rotate(m: Float32Array, v: Vec3, out: [number, number, number]): void {
  for (const i of C) {
    out[i] = (m[i] as number) * v[0] + (m[3 + i] as number) * v[1] + (m[6 + i] as number) * v[2];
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

/** A deck landed on for years: bare metal plates, in model units and shares. */
const DECK_WEAR = {
  plate: [0.062, 0.078, 0.096] as Rgb,
  metal: 0.6,
  rough: 0.5,
  /** How much smoother the steel is where it is polished. */
  polish: 0.24,
  burn: 0.72,
} as const;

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
  /** 0 a fresh coat of deck paint, 1 bare plates: bolted, scuffed and burnt where engines light. */
  readonly wear?: number;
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
  /** How raw the fire in the engines is: 0, or left out, the clean drive, 1 coal and gold. */
  readonly burning?: number;
  /** What the cabin's screens give; steady when left out. */
  readonly cabin?: CabinLight;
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

/** The hangar: one strong key over the turntable, and the lit deck's dim bounce from below. */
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
  under: [0.2, 0.3, 0.38],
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
  const held = s.highlight > HELD / 2;
  const lit = held ? 0 : Math.min(1, s.highlight);
  const edgeLight = held ? 0 : lit * L.highlightEdge + Math.max(0, s.highlight - 1) * L.pointedEdge;
  if (finish.glow > 0) {
    rotate(s.turn, s.n, world);
    rotate(s.toShade, world, shade);
    const core = s.baked < UNBAKED && s.tone > 0.01 ? s.tone : Math.max(0, dot(world, s.view)) ** 2;
    const lift = Math.max(0.7, shade[2]);
    for (const c of C) {
      if (s.material === HERO.hot) {
        const hot = lerp(L.hotColor[c], L.rawHot[c], mood.burning ?? 0);
        out[c] = haze(tonemapShoulder(hot * s.glow * lift), mood, c);
        continue;
      }
      const own = s.material === HERO.lamp ? L.lampColor[c] : s.identity[c] * L.lightGain;
      const glass = own * L.lampRim * lift;
      out[c] = haze(
        tonemapShoulder(glass + (own * 0.5 + L.lampCore[c] - glass) * core ** 2),
        mood,
        c
      );
    }
    return out;
  }
  const { p, n } = s;
  let coat = finish.coat;
  let metal = finish.metal;
  let rough = finish.rough;
  // A suit's cloth is bright; what is padded with it is dark.
  const tone =
    s.material === HERO.cloth ? 0.32 + 0.78 * smooth(0.2, 0.3, s.tone) : 0.94 + s.tone * 0.12;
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
    const wear = deck.wear ?? 0;
    if (wear > 0) {
      const D = DECK_WEAR;
      const steel = deckPlate(p[0], p[1], deck.spacing, s.pixel);
      metal += D.metal * wear;
      rough += (D.rough - D.polish * steel.polish - rough) * wear;
      shadeDown *= 1 - D.burn * steel.burnt * wear;
      for (const c of C) {
        base[c] += (D.plate[c] * steel.tone - base[c]) * wear;
      }
    }
  }
  const sculpted = s.baked < UNBAKED;
  const painted = finish.chip > 0;
  const ragged = painted ? wearNoise(p) : 0;
  // Paint fails in runs, with long sound stretches between them.
  const sound = L.chipRuns[0] - L.chipRuns[1] * s.worn;
  const run = painted
    ? smooth(sound, sound + 0.2, valueNoise(p[0] * 9 + 5, p[1] * 9, p[2] * 9 + 2))
    : 0;
  const dirt =
    valueNoise(p[0] * 5 + 9, p[1] * 17, p[2] * 17) * 0.65 +
    valueNoise(p[0] * 31, p[1] * 31, p[2] * 31 + 5) * 0.35;
  let dusted = 0;
  rotate(s.turn, n, smoothWorld);
  if (painted) {
    const dull = valueNoise(p[0] * 3.1 + 17, p[1] * 5.3, p[2] * 5.3);
    const dragged = valueNoise(p[0] * 3.5, p[1] * 58 + 11, p[2] * 58);
    const up = smoothWorld[2];
    const flank = 1 - smooth(0.35, 0.8, Math.abs(up));
    const wept = valueNoise(p[0] * 64 + 7, p[1] * 64, p[2] * 6);
    shadeDown *=
      1 -
      L.mottle * smooth(0.3, 0.75, dull) -
      L.streak * smooth(0.55, 0.85, dragged) * (1 - flank) -
      L.weep * smooth(0.5, 0.85, wept) * flank;
    dusted = L.dust * smooth(0.35, 0.95, up) * smooth(0.3, 0.7, dull);
  }
  const sheet = plated(
    s.along,
    s.across,
    s.length,
    s.width,
    -s.runAlong[0],
    -s.runAcross[0],
    s.worn,
    s.pixel,
    footprint(s.pixel, s.runAlong, n, s.sight),
    footprint(s.pixel, s.runAcross, n, s.sight)
  );
  const cutIn = painted ? sheet.near : 0;
  let soiled = 0;
  if (cutIn > 0) {
    const gathered = Math.exp(-Math.min(sheet.seam, sheet.rim) / L.seamReach);
    const streaks = valueNoise(p[0] * 6 + 3, p[1] * 120, p[2] * 120);
    soiled =
      cutIn *
      (gathered * L.seamGrime * smooth(0.25, 0.7, dirt) +
        sheet.grime * L.grimeRun * smooth(0.36, 0.74, streaks));
    for (const c of C) {
      base[c] *= 1 + cutIn * (sheet.tone * L.sheetTone + sheet.tint * L.sheetTint[c]);
      relief[c] +=
        (s.runAlong[c] * sheet.leanX + s.runAcross[c] * sheet.leanY) * L.sheetLean * cutIn;
    }
    shadeDown *= 1 - L.sheetDark * sheet.dark * cutIn;
    rough = Math.min(1, rough + sheet.gloss * L.sheetGloss * cutIn);
    coat *= 1 + sheet.gloss * L.sheetCoat * cutIn;
  }
  // Dirt settles in the corners; the open faces stay clean.
  const shut = 1 - (sculpted ? s.baked : s.open);
  shadeDown *= 1 - L.grime * smooth(0.12, 0.75, shut) * (0.45 + 0.55 * smooth(0.3, 0.7, dirt));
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
    // The creases run aslant and stretch along their run, so no face of a box shows a tiling.
    const x = p[0] * 0.62 + p[1] * 0.41 - p[2] * 0.3;
    const y = p[1] * 1.12 - p[0] * 0.55 + p[2] * 0.37;
    const z = p[2] * 1.05 + p[0] * 0.33 - p[1] * 0.48;
    const crushed: Rgb = [0, 0, 0];
    for (const [per, depth] of L.creases) {
      const seen = 1 - smooth(...L.creaseFine, s.pixel * per);
      if (seen <= 0) {
        break;
      }
      const climb = creased(x * per + depth * 50, y * per, z * per);
      for (const c of C) {
        crushed[c] += climb[c] * depth * seen;
      }
    }
    for (const c of C) {
      lean(c, crushed[c]);
    }
  }
  if (s.material === HERO.cloth) {
    const hung: Rgb = [0, 0, 0];
    for (const [per, depth] of L.folds) {
      const climb = creased(p[0] * per + depth * 50, p[1] * per, p[2] * per * 1.7);
      for (const c of C) {
        hung[c] += climb[c] * depth;
      }
    }
    for (const c of C) {
      lean(c, hung[c]);
    }
  }
  // Hard edges are rounded: the normal swings out over them, unless the model's own bevel does it.
  const roundOver = L.bevel + s.pixel * 0.7;
  const swing = !sculpted && s.edge < roundOver ? (1 - s.edge / roundOver) ** 1.5 * L.bevelLean : 0;
  for (const c of C) {
    relief[c] -= s.inward[c] * swing;
  }
  normalize(relief);
  rough = Math.min(
    1,
    Math.max(0.02, rough + (dirt - 0.42) * L.roughen * (s.material === HERO.glass ? 0.1 : 1))
  );
  // Only a ship's own parts are sooted, not the bay that stands past its tail.
  const soot = sculpted
    ? smooth(
        0.42,
        1.05,
        smooth(L.sootFrom, L.sootFull, p[0]) * 0.75 +
          valueNoise(p[0] * 4, p[1] * 27 + 3, p[2] * 27) * 0.5
      ) * (painted ? 1 : 0.5)
    : 0;
  shadeDown *= 1 - L.soot * soot;
  coat *= 1 - 0.85 * soot;
  rough += (0.8 - rough) * soot * 0.5;
  if (painted) {
    const reach =
      (L.chipReach[0] + (L.chipReach[1] - L.chipReach[0]) * s.worn) *
      (1 + (L.leadingWear - 1) * smooth(0.15, 0.6, n[0])) *
      Math.sqrt(finish.chip) *
      run *
      Math.max(0, ragged * 2.6 - 0.7);
    // Seams are handled less than edges, a door's rim nearly as much.
    const rubbed = cutIn > 0 ? Math.min(s.edge, sheet.seam * 3.4, sheet.rim * 1.7) : s.edge;
    // One thinner than a pixel covers only its share of it.
    const covers = Math.min(1, (reach * 1.5) / s.pixel);
    const flaked = (flake: number) =>
      smooth(-s.pixel * 0.6, s.pixel * 0.6, flake) * smooth(0, 0.3, run) * covers;
    const bared = flaked(reach - rubbed);
    const chip = flaked(reach * L.chipThrough - rubbed);
    for (const c of C) {
      base[c] += (L.primer[c] - base[c]) * bared;
      base[c] += (L.chipColor[c] - base[c]) * chip;
    }
    metal += (0.7 - metal) * chip;
    rough += (0.4 - rough) * chip;
    coat *= 1 - chip;
  }
  for (const c of C) {
    base[c] += (L.dustColor[c] - base[c]) * dusted;
    base[c] += (L.grimeColor[c] - base[c]) * soiled;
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
  rotate(s.toShade, world, shade);
  rotate(s.toShade, s.view, eye);
  const keyLight = 1 - (1 - s.key) * L.shadow;
  const open =
    (sculpted ? s.baked ** L.bakedPower * (1 - L.bakedContact * (1 - s.open)) : s.open) **
    mood.contact;
  const up = world[2] * 0.5 + 0.5;
  const facing = Math.max(dot(world, s.view), 0);
  const away = 1 - facing;
  const rimward = Math.max(dot(world, mood.rimFrom), 0);
  const warmDot = dot(world, mood.warmFrom);
  const warmward = Math.max(warmDot, 0);
  // A visor is a black mirror: it shows its room, not the light that falls on it.
  const warmEdge =
    (smooth(-0.3, 0.4, warmDot) * (away ** 2.5 + line * 0.8) + warmward * L.warmWash) *
    (s.material === HERO.visor ? VISOR_WASH : 1);
  // The end nearest the fire takes most of it.
  const warmNear = 0.3 + 0.7 * smooth(-0.6, 0.9, dot(s.at, mood.warmFrom));
  const ring = padRing(s.at, world);
  const lambert = Math.max(dot(shade, KEY_LIGHT), 0);
  const keyed = keyLight * mood.key;
  const gleamed = keyed * (0.5 + 0.5 * open);
  const keyGleam = gleam(shade, eye, KEY_LIGHT, rough) * L.keySpecular * gleamed;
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
    coat * 0.05 * gleam(shade, eye, KEY_LIGHT, 0.12 + coatRough) * L.keySpecular * gleamed;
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
  const cabin = mood.cabin ?? CABIN_IDLE;
  const seen = cabinShows(s, world, facing, cabin);
  // The tub is lit by its screens, and dims with them.
  const spilt = s.spill * (s.seat ? cabin.level : 1);
  const trueHue =
    s.material === HERO.paint || s.material === HERO.enamel ? L.trueHue * (1 - metal) : 0;
  const keyLevel = strength(mood.keyColor);
  const lampLevel = strength(light.color);
  const warmLevel = strength(L.warmColor);
  const matte = 1 - metal;
  const inspected = (held ? 1 : lit) * facing;
  const bar = held ? Math.exp(-(((s.highlight - HELD - p[0]) / L.scanWidth) ** 2)) : 0;
  const walls = L.bounce * (1 - open) * Math.sqrt(open);
  for (const c of C) {
    const bounced = open + walls * base[c];
    const keyShare = keyed * (0.5 + 0.5 * bounced);
    const ambient =
      SHADING.ambientLow[c] +
      (SHADING.ambientHigh[c] - SHADING.ambientLow[c]) * Math.max(shade[2], 0);
    const reflect = 0.04 + (base[c] - 0.04) * metal;
    const fresnel = reflect + (1 - reflect) * away ** 5 * (1 - rough) * 0.8;
    const body =
      base[c] * lambert * lerp(mood.keyColor[c], keyLevel, trueHue) * keyShare +
      base[c] * (L.ground[c] + (L.sky[c] - L.ground[c]) * up + ambient) * bounced * mood.fill +
      base[c] * L.rimColor[c] * rimward * L.rimDiffuse * open * mood.rim +
      base[c] *
        lerp(L.warmColor[c], warmLevel, trueHue) *
        warmward *
        L.warmGain *
        open *
        mood.warm +
      (base[c] * lerp(light.color[c], lampLevel, trueHue) +
        (trueHue > 0 ? 0.1 * light.color[c] * away ** 2 * L.warmedEdge : 0)) *
        lampFace +
      base[c] * L.inspect[c] * inspected * open +
      (base[c] + 0.02) *
        (spilt > 0
          ? (s.seat ? CABIN_SPILL[c] : s.identity[c]) * spilt
          : L.lampColor[c] * -0.5 * spilt) *
        L.spill;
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
      (base[c] + 0.03) *
        lerp(mood.under[c], strength(mood.under), trueHue) *
        ring *
        (0.35 + 0.65 * open) +
      (base[c] * 0.6 + 0.08) * line * L.edgeGain * open * (0.4 + 0.6 * keyLight) * mood.key +
      s.identity[c] * edgeLight * (away ** 3 + line * 0.8) +
      L.flashColor[c] * s.flash * (base[c] * L.flashGain + line * L.flashEdge) +
      seen[c] * (1 - fresnel);
    if (s.material === HERO.bore) {
      const raw = mood.burning ?? 0;
      const near = lerp(L.boreNear[c], L.rawNear[c], raw) * s.tone ** 5;
      out[c] += (near + lerp(L.boreFar[c], L.rawFar[c], raw) * s.tone ** 2) * s.glow;
    }
    if (s.material === HERO.deck) {
      // A hull standing over the lines hides their light, as it does the key's.
      out[c] += deckLines(p[0], p[1], s.pixel, deck, c) * open * (0.45 + 0.55 * s.key);
    }
    if (held) {
      out[c] +=
        s.identity[c] * L.heldRim * away ** 6 +
        L.scanColor[c] * bar * ((base[c] + 0.015) * L.scanGain + line * L.scanEdge);
    }
  }
  if (s.material === HERO.gold) {
    const level = dot(out, BRIGHTNESS) / Math.max(1e-3, dot(base, BRIGHTNESS));
    const kept = L.gildedShade * (1 - smooth(...L.gildedGlint, level));
    const deep = Math.max(level, L.gildedDeep * (0.4 + 0.6 * open));
    for (const c of C) {
      out[c] += (base[c] * deep - out[c]) * kept;
    }
  }
  for (const c of C) {
    out[c] = haze(tonemapShoulder(out[c]), mood, c);
  }
  return out;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** How strong a coloured light is, as one number. */
function strength(color: Readonly<Rgb>): number {
  return color[0] * 0.34 + color[1] * 0.5 + color[2] * 0.16;
}

/** What a screen gives, a visor mirrors of the cabin, or a film and a sliding highlight add to clear glass. */
function cabinShows(s: HeroSurface, turned: Vec3, facing: number, cabin: CabinLight): Rgb {
  if (s.material === HERO.screen) {
    const { along, across, length, width } = s;
    // A dial let into metal has no plate of its own: it glows as one lamp.
    return length > 0
      ? screenGlow(s.tone, along / length, across / width, cabin, s.identity, inner)
      : screenGlow(0.9, 0.5, 0.5, cabin, s.identity, inner);
  }
  if (s.material === HERO.visor && s.seat && s.still) {
    /** A point of the part and a world direction off it, taken through `m`. */
    const through = (m: Float32Array, ray: Vec3): [Vec3, Vec3] => {
      const own = C.map(
        (c) =>
          (s.turn[c * 3] as number) * ray[0] +
          (s.turn[c * 3 + 1] as number) * ray[1] +
          (s.turn[c * 3 + 2] as number) * ray[2]
      ) as unknown as Vec3;
      const rows = (v: Vec3): Vec3 =>
        C.map(
          (r) => (m[r] as number) * v[0] + (m[4 + r] as number) * v[1] + (m[8 + r] as number) * v[2]
        ) as unknown as Vec3;
      const [x, y, z] = rows(s.p);
      return [[x + (m[12] as number), y + (m[13] as number), z + (m[14] as number)], rows(own)];
    };
    const back = C.map((c) => 2 * facing * turned[c] - s.view[c]) as unknown as Vec3;
    const inward = C.map((c) => -s.view[c]) as unknown as Vec3;
    visorGlow(...through(s.seat, back), cabin, s.identity, inner);
    const who = (s.still[5] as number) < 0 ? 0.37 : 0;
    const [at, way] = through(s.still, inward);
    const mirrored = faceBehind(at, way, cabin, who, s.identity, face);
    for (const c of C) {
      inner[c] = inner[c] * mirrored + face[c];
    }
    return inner;
  }
  if (s.material === HERO.glass) {
    const slid = (s.p[0] - SLIDE.from) / (SLIDE.to - SLIDE.from) - cabin.slide;
    const glint =
      cabin.slide > 0 && cabin.slide < 1
        ? 0.55 * Math.exp(-(((slid * (SLIDE.to - SLIDE.from)) / SLIDE.wide) ** 2))
        : 0;
    for (const c of C) {
      inner[c] = glint;
    }
    return inner;
  }
  return NONE;
}

/** How much of what is behind a clear pane it hides at this point. */
export function glassCover(p: Vec3, n: Vec3, sight: Vec3): number {
  const away = 1 - Math.max(0, dot(n, sight));
  return Math.min(1, GLASS.tint + GLASS.smudge * smudged(p) + GLASS.edge * away ** 3);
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

/** GLSL twin of `shadeHero`; needs `SHADING_GLSL` before it. */
export const HERO_LIGHT_GLSL = `${HERO_NOISE_GLSL}
uniform vec3 u_cabin; // the cabin's light: its level, its clock, and where a highlight slides on the glass
uniform mat4 u_seat; // model space into the pilot's seat, for a part of the crew
uniform mat4 u_still; // the same before the part moved
uniform float u_seated; // 1 for a part of the crew or its tub
uniform float u_burning; // how raw the engines' fire is
${HERO_PLATES_GLSL}
const vec3 FINISH_BASE[${count}] = vec3[${count}](${table('base')});
const float FINISH_COAT[${count}] = float[${count}](${table('coat')});
const float FINISH_METAL[${count}] = float[${count}](${table('metal')});
const float FINISH_ROUGH[${count}] = float[${count}](${table('rough')});
const float FINISH_CHIP[${count}] = float[${count}](${table('chip')});
const float FINISH_GLOW[${count}] = float[${count}](${table('glow')});
vec3 creased(vec3 p) {
  ivec3 i = ivec3(floor(p));
  vec3 f = p - floor(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  vec4 left = vec4(hash3(i), hash3(i + ivec3(0, 1, 0)), hash3(i + ivec3(0, 0, 1)), hash3(i + ivec3(0, 1, 1)));
  vec4 across = vec4(hash3(i + ivec3(1, 0, 0)), hash3(i + ivec3(1, 1, 0)),
    hash3(i + ivec3(1, 0, 1)), hash3(i + ivec3(1, 1, 1))) - left;
  vec4 mid = left + across * u.x;
  vec2 row = mix(mid.xz, mid.yw, u.y);
  vec2 run = mix(across.xz, across.yw, u.y);
  float side = mix(row.x, row.y, u.z) < 0.5 ? -6.0 : 6.0;
  vec3 climb = side * f * (1.0 - f)
    * vec3(mix(run.x, run.y, u.z), mix(mid.y - mid.x, mid.w - mid.z, u.z), row.y - row.x);
  return climb / (0.25 + length(climb));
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
${SCREENS_GLSL}${FACE_GLSL}${DECK_GLSL}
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
/** deck: grid spacing, shockwave radius, shockwave strength, wear. */
vec3 deckLines(vec2 at, float pixel, vec4 deck) {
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
/** A light as crew paint takes it: its strength, and only a share of its colour. */
vec3 held_(vec3 light, float trueHue) {
  return mix(light, vec3(dot(light, vec3(0.34, 0.5, 0.16))), trueHue);
}
vec3 cabinShows(int material, float tone, vec3 p, vec3 view, vec3 back, mat3 turn, vec2 spot, vec3 plate, vec3 identity) {
  if (material == ${HERO.screen}) {
    return plate.x > 0.0 ? screenGlow(tone, spot / plate.xy, u_cabin.xyz, identity) : screenGlow(0.9, vec2(0.5), u_cabin.xyz, identity);
  }
  if (material == ${HERO.visor} && u_seated > 0.5) {
    vec3 glow = visorGlow((u_seat * vec4(p, 1.0)).xyz, mat3(u_seat) * (transpose(turn) * back), u_cabin.xyz, identity);
    vec3 still = (u_still * vec4(p, 1.0)).xyz;
    vec4 behind = faceBehind(still, mat3(u_still) * -(transpose(turn) * view), u_cabin, u_still[1].y < 0.0 ? 0.37 : 0.0, identity);
    return glow * behind.a + behind.rgb;
  }
  if (material == ${HERO.glass} && u_cabin.z > 0.0 && u_cabin.z < 1.0) {
    float slid = (p.x - ${g(SLIDE.from)} - u_cabin.z * ${g(SLIDE.to - SLIDE.from)}) / ${g(SLIDE.wide)};
    return vec3(0.55 * exp(-slid * slid));
  }
  return vec3(0.0);
}
float glassCover(vec3 p, vec3 n, vec3 sight) {
  float away = 1.0 - max(0.0, dot(n, sight));
  return min(1.0, ${g(GLASS.tint)} + ${g(GLASS.smudge)} * smudged(p) + ${g(GLASS.edge)} * away * away * away);
}
/**
 * p, n: model space; inward: the way in from the nearest hard edge along the surface.
 * turn: model axes into hero space; toShade: hero space into shading axes.
 * mood: key, fill, rim, mirror; under: its color, then the warm lamps' gain; warm: the way to
 * them and how hard they catch edges; rimFrom: the way to the rim light. lampAt: where the lamp stands, then its reach; lampLight:
 * its color, then the share that reaches here; highlight: see HELD. spot: along and across the
 * plate the point lies on; plate: its length and width, and how worn the piece is; runAlong,
 * runAcross: the unit ways along and across it. The caller applies the mood's haze.
 */
vec3 shadeHero(int material, float toneIn, float edge, vec3 p, vec3 n, vec3 inward, mat3 turn, mat3 toShade, vec3 at, vec3 sight,
               vec3 view, float pixel, float curveIn, float key, float open, vec3 identity, float glow,
               float highlight, float flash, vec4 deck, vec4 mood, vec4 under, vec4 warm, vec3 keyColor, vec3 rimFrom, float contact,
               vec4 lampAt, vec4 lampLight, vec2 bake, vec2 spot, vec3 plate, vec3 runAlong, vec3 runAcross) {
  bool sculpted = bake.x < ${g((1 + UNBAKED) / 2)};
  bool held = highlight > ${g(HELD / 2)};
  if (FINISH_GLOW[material] > 0.0) {
    vec3 lampWorld = turn * n;
    float lift = max(0.7, (toShade * lampWorld).z);
    if (material == ${HERO.hot}) {
      return mix(${glslVec3(L.hotColor)}, ${glslVec3(L.rawHot)}, u_burning) * glow * lift;
    }
    float core = max(0.0, dot(lampWorld, view));
    core = sculpted && toneIn > 0.01 ? toneIn : core * core;
    vec3 own = material == ${HERO.lamp} ? ${glslVec3(L.lampColor)} : identity * ${g(L.lightGain)};
    return mix(own * ${g(L.lampRim)} * lift, own * 0.5 + ${glslVec3(L.lampCore)}, core * core);
  }
  float coat = FINISH_COAT[material];
  vec3 relief = n;
  float metal = FINISH_METAL[material];
  float rough = FINISH_ROUGH[material];
  vec3 base = FINISH_BASE[material] * (material == ${HERO.cloth} ? 0.32 + 0.78 * smoothstep(0.2, 0.3, toneIn) : 0.94 + toneIn * 0.12);
  if (material == ${HERO.paint} || material == ${HERO.enamel}) {
    base *= pow(identity, vec3(${g(L.paintPower)}));
  }
  if (material == ${HERO.heat}) {
    base = heatStain(toneIn + (valueNoise(p * 23.0) - 0.5) * 0.16);
  }
  float down = 1.0;
  if (material == ${HERO.deck}) {
        down += ${g(L.deckPool)} * exp(-dot(p.xy, p.xy) / ${g(L.deckPoolReach ** 2)});
    if (deck.w > 0.0) {
      vec3 steel = deckPlate(p.xy, deck.x, pixel);
      metal += ${g(DECK_WEAR.metal)} * deck.w;
      rough = mix(rough, ${g(DECK_WEAR.rough)} - ${g(DECK_WEAR.polish)} * steel.y, deck.w);
      down *= 1.0 - ${g(DECK_WEAR.burn)} * steel.z * deck.w;
      base = mix(base, ${glslVec3(DECK_WEAR.plate)} * steel.x, deck.w);
    }

  }
  bool painted = FINISH_CHIP[material] > 0.0;
  float ragged = painted ? wearNoise(p) : 0.0;
  float sound = ${g(L.chipRuns[0])} - ${g(L.chipRuns[1])} * plate.z;
  float run = painted ? smoothstep(sound, sound + 0.2, valueNoise(p * 9.0 + vec3(5.0, 0.0, 2.0))) : 0.0;
  float dirt = valueNoise(p * vec3(5.0, 17.0, 17.0) + vec3(9.0, 0.0, 0.0)) * 0.65
    + valueNoise(p * 31.0 + vec3(0.0, 0.0, 5.0)) * 0.35;
  float dusted = 0.0;
  if (painted) {
    float dull = valueNoise(p * vec3(3.1, 5.3, 5.3) + vec3(17.0, 0.0, 0.0));
    float dragged = valueNoise(p * vec3(3.5, 58.0, 58.0) + vec3(0.0, 11.0, 0.0));
    float up_ = dot(vec3(turn[0].z, turn[1].z, turn[2].z), n);
    float flank = 1.0 - smoothstep(0.35, 0.8, abs(up_));
    float wept = valueNoise(p * vec3(64.0, 64.0, 6.0) + vec3(7.0, 0.0, 0.0));
    down *= 1.0 - ${g(L.mottle)} * smoothstep(0.3, 0.75, dull)
      - ${g(L.streak)} * smoothstep(0.55, 0.85, dragged) * (1.0 - flank)
      - ${g(L.weep)} * smoothstep(0.5, 0.85, wept) * flank;
    dusted = ${g(L.dust)} * smoothstep(0.35, 0.95, up_) * smoothstep(0.3, 0.7, dull);
  }
  Plated sheet = plated(spot, plate, vec2(-runAlong.x, -runAcross.x), pixel,
    vec2(footprint(pixel, runAlong, n, sight), footprint(pixel, runAcross, n, sight)));
  float cutIn = painted ? sheet.near : 0.0;
  float soiled = 0.0;
  if (cutIn > 0.0) {
    float gathered = exp(-min(sheet.seam, sheet.rim) / ${g(L.seamReach)});
    float streaks = valueNoise(p * vec3(6.0, 120.0, 120.0) + vec3(3.0, 0.0, 0.0));
    soiled = cutIn * (gathered * ${g(L.seamGrime)} * smoothstep(0.25, 0.7, dirt)
      + sheet.grime * ${g(L.grimeRun)} * smoothstep(0.36, 0.74, streaks));
    base *= 1.0 + cutIn * (sheet.tone * ${g(L.sheetTone)} + sheet.tint * ${glslVec3(L.sheetTint)});
    relief += (runAlong * sheet.lean.x + runAcross * sheet.lean.y) * ${g(L.sheetLean)} * cutIn;
    down *= 1.0 - ${g(L.sheetDark)} * sheet.dark * cutIn;
    rough = min(1.0, rough + sheet.gloss * ${g(L.sheetGloss)} * cutIn);
    coat *= 1.0 + sheet.gloss * ${g(L.sheetCoat)} * cutIn;
  }
  float shut = 1.0 - (sculpted ? bake.x : open);
  down *= 1.0 - ${g(L.grime)} * smoothstep(0.12, 0.75, shut) * (0.45 + 0.55 * smoothstep(0.3, 0.7, dirt));
  rough = clamp(rough + (dirt - 0.42) * (material == ${HERO.glass} ? ${g(L.roughen * 0.1)} : ${g(L.roughen)}), 0.02, 1.0);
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
    vec3 q = vec3(
      dot(p, vec3(0.62, 0.41, -0.3)),
      dot(p, vec3(-0.55, 1.12, 0.37)),
      dot(p, vec3(0.33, -0.48, 1.05)));
    vec3 crease = vec3(0.0);
    float seen;
${L.creases
  .map(
    ([
      per,
      depth,
    ]) => `    seen = 1.0 - smoothstep(${g(L.creaseFine[0])}, ${g(L.creaseFine[1])}, pixel * ${g(per)});
    if (seen > 0.0) {
      crease += creased(q * ${g(per)} + vec3(${g(depth * 50)}, 0.0, 0.0)) * ${g(depth)} * seen;
    }`
  )
  .join('\n')}
    relief += crease - n * dot(crease, n);
  }
  if (material == ${HERO.cloth}) {
    vec3 hung = ${L.folds
      .map(
        ([per, depth]) =>
          `creased(p * vec3(${g(per)}, ${g(per)}, ${g(per * 1.7)}) + vec3(${g(depth * 50)}, 0.0, 0.0)) * ${g(depth)}`
      )
      .join('\n      + ')};
    relief += hung - n * dot(hung, n);
  }
  float roundOver = ${g(L.bevel)} + pixel * 0.7;
  float swing = !sculpted && edge < roundOver ? pow(1.0 - edge / roundOver, 1.5) * ${g(L.bevelLean)} : 0.0;
  relief = normalize(relief - inward * swing);
  float soot = !sculpted ? 0.0 : smoothstep(0.42, 1.05,
    (1.0 - smoothstep(${g(L.sootFull)}, ${g(L.sootFrom)}, p.x)) * 0.75
      + valueNoise(vec3(p.x * 4.0, p.y * 27.0 + 3.0, p.z * 27.0)) * 0.5)
    * (painted ? 1.0 : 0.5);
  down *= 1.0 - ${g(L.soot)} * soot;
  coat *= 1.0 - 0.85 * soot;
  rough = mix(rough, 0.8, soot * 0.5);
  if (painted) {
    float reach = mix(${g(L.chipReach[0])}, ${g(L.chipReach[1])}, plate.z) * mix(1.0, ${g(L.leadingWear)}, smoothstep(0.15, 0.6, n.x))
      * sqrt(FINISH_CHIP[material]) * run * max(0.0, ragged * 2.6 - 0.7);
    float rubbed = cutIn > 0.0 ? min(edge, min(sheet.seam * 3.4, sheet.rim * 1.7)) : edge;
    float there = smoothstep(0.0, 0.3, run) * min(1.0, reach * 1.5 / pixel);
    float bared = smoothstep(-pixel * 0.6, pixel * 0.6, reach - rubbed) * there;
    float chip = smoothstep(-pixel * 0.6, pixel * 0.6, reach * ${g(L.chipThrough)} - rubbed) * there;
    base = mix(base, ${glslVec3(L.primer)}, bared);
    base = mix(base, ${glslVec3(L.chipColor)}, chip);
    metal = mix(metal, 0.7, chip);
    rough = mix(rough, 0.4, chip);
    coat *= 1.0 - chip;
  }
  base = mix(mix(base, ${glslVec3(L.dustColor)}, dusted), ${glslVec3(L.grimeColor)}, soiled) * down;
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
  open = pow(sculpted ? pow(bake.x, ${g(L.bakedPower)}) * (1.0 - ${g(L.bakedContact)} * (1.0 - open)) : open, contact);
  float up = world.z * 0.5 + 0.5;
  float facing = max(dot(world, view), 0.0);
  float away = 1.0 - facing;
  float rimward = max(dot(world, rimFrom), 0.0);
  float warmDot = dot(world, warm.xyz);
  float warmward = max(warmDot, 0.0);
  float warmEdge = (smoothstep(-0.3, 0.4, warmDot) * (pow(away, 2.5) + line * 0.8) + warmward * ${g(L.warmWash)})
    * (material == ${HERO.visor} ? ${g(VISOR_WASH)} : 1.0);
  float warmNear = 0.3 + 0.7 * smoothstep(-0.6, 0.9, dot(at, warm.xyz));
  float lambert = max(dot(shade, KEY_LIGHT), 0.0);
  float keyed = keyLight * mood.x;
  float gleamed = keyed * (0.5 + 0.5 * open);
  vec3 bounced = open + ${g(L.bounce)} * (1.0 - open) * sqrt(open) * base;
  float keyGleam = gleam(shade, eye, KEY_LIGHT, rough) * ${g(L.keySpecular)} * gleamed;
  float rimGleam = gleam(world, view, rimFrom, rough) * ${g(L.rimSpecular)} * open * mood.z;
  float warmGleam = gleam(world, view, warm.xyz, rough) * ${g(L.warmSpecular)} * open * (under.w + warm.w * warmNear);
  float coatShare = coat * (0.045 + 0.7 * pow(1.0 - max(dot(smooth_, view), 0.0), 5.0));
  float coatGleam = coat * 0.05 * gleam(shade, eye, KEY_LIGHT, 0.12 + coatRough) * ${g(L.keySpecular)} * gleamed;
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
  float trueHue = material == ${HERO.paint} || material == ${HERO.enamel} ? ${g(L.trueHue)} * (1.0 - metal) : 0.0;
  vec2 bakeIn = vec2(bake.x, bake.y * (u_seated > 0.5 ? u_cabin.x : 1.0));
  vec3 body = base * (lambert * held_(keyColor, trueHue) * keyed * (0.5 + 0.5 * bounced)
    + (mix(${glslVec3(L.ground)}, ${glslVec3(L.sky)}, up) + ambient) * bounced * mood.y
    + ${glslVec3(L.rimColor)} * rimward * ${g(L.rimDiffuse)} * open * mood.z
    + held_(${glslVec3(L.warmColor)}, trueHue) * warmward * ${g(L.warmGain)} * open * under.w + held_(lampLight.rgb, trueHue) * lampFace
    + ${glslVec3(L.inspect)} * (held ? 1.0 : min(highlight, 1.0)) * facing * open)
    + (trueHue > 0.0 ? 0.1 * lampLight.rgb * away * away * ${g(L.warmedEdge)} * lampFace : vec3(0.0))
    + (base + 0.02) * (bakeIn.y > 0.0 ? (u_seated > 0.5 ? ${glslVec3(CABIN_SPILL)} : identity) * bakeIn.y : ${glslVec3(L.lampColor)} * -0.5 * bakeIn.y) * ${g(L.spill)};
  vec3 marks = material == ${HERO.deck} ? deckLines(p.xy, pixel, deck) * open * (0.45 + 0.55 * key) : vec3(0.0);
  if (material == ${HERO.bore}) {
    marks = (mix(${glslVec3(L.boreNear)}, ${glslVec3(L.rawNear)}, u_burning) * pow(toneIn, 5.0)
      + mix(${glslVec3(L.boreFar)}, ${glslVec3(L.rawFar)}, u_burning) * toneIn * toneIn) * glow;
  }
  vec3 lit = marks + body * (1.0 - 0.84 * metal) * (1.0 - coatShare)
    + (keyGleam * keyColor + rimGleam * ${glslVec3(L.rimColor)} + warmGleam * ${glslVec3(L.warmColor)} + lampGleam * lampLight.rgb) * fresnel
    + coatGleam * keyColor
    + mirror * fresnel * mirrored
    + clear * coatShare * mirrored
    + ${glslVec3(L.rimColor)} * rimward * away * away * away * ${g(L.rimEdge)} * open * mood.z * (1.0 - 0.5 * rough)
    + (base * 0.6 + 0.14) * ${glslVec3(L.warmColor)} * warmEdge * warmNear * open * warm.w
    + (base + 0.03) * held_(under.rgb, trueHue) * padRing(at, world) * (0.35 + 0.65 * open)
    + (base * 0.6 + 0.08) * line * ${g(L.edgeGain)} * open * (0.4 + 0.6 * keyLight) * mood.x
    + identity * (held ? 0.0 : min(highlight, 1.0) * ${g(L.highlightEdge)} + max(highlight - 1.0, 0.0) * ${g(L.pointedEdge)}) * (away * away * away + line * 0.8)
    + ${glslVec3(L.flashColor)} * flash * (base * ${g(L.flashGain)} + line * ${g(L.flashEdge)})
    + cabinShows(material, toneIn, p, view, 2.0 * facing * world - view, turn, spot, plate, identity) * (1.0 - fresnel);
  if (held) {
    float rim = away * away;
    float scan = (highlight - ${g(HELD)} - p.x) / ${g(L.scanWidth)};
    lit += identity * ${g(L.heldRim)} * rim * rim * rim
      + ${glslVec3(L.scanColor)} * exp(-scan * scan) * ((base + 0.015) * ${g(L.scanGain)} + line * ${g(L.scanEdge)});
  }
  if (material == ${HERO.gold}) {
    float level = dot(lit, ${glslVec3(BRIGHTNESS)}) / max(1e-3, dot(base, ${glslVec3(BRIGHTNESS)}));
    lit = mix(lit, base * max(level, ${g(L.gildedDeep)} * (0.4 + 0.6 * open)),
      ${g(L.gildedShade)} * (1.0 - smoothstep(${g(L.gildedGlint[0])}, ${g(L.gildedGlint[1])}, level)));
  }
  return lit;
}`;
