/**
 * How the hangar's hero models take light (art canon, "Menu stage"): play's own
 * `shadeFacet` with its key, fill and highlight shoulder, on surfaces that have
 * a finish. Paint is plated, riveted and chipped to steel along its edges;
 * steel and copper mirror the bay's strip lights; mechanisms are rough and
 * dark. The stage adds the key's cast shadow, contact shadow between parts, a
 * cool rim from behind, a warm fill from the bay's lamps, the glow of a module
 * under the pointer and the spark of a module's mount as it seats.
 *
 * `shadeHero` and `HERO_LIGHT_GLSL` are the same expression, so the WebGL2
 * renderer and the Canvas 2D twin draw one picture.
 */

import {
  glslFloat,
  glslVec3,
  hexToRgb,
  type Rgb,
  SHADING,
  shadeFacet,
  tonemapShoulder,
} from '../../scene/shading';
import { STAGE_FLOOR_Z } from '../hangarModel';
import { HERO, type HeroMaterial, type Vec3 } from './solid';

interface Finish {
  readonly base: Readonly<Rgb>;
  /** Highlight tightness and strength, as play's `gloss`. */
  readonly gloss: number;
  /** 0 dielectric, 1 metal: a metal mirrors the bay in its own color. */
  readonly metal: number;
  /** Blur of the mirrored bay, 0 sharp to 1 matte. */
  readonly rough: number;
  /** How far paint chips back from an edge; 0 for bare materials. */
  readonly chip: number;
  /** Strength of plate seams, rivets and plate-to-plate tone. */
  readonly plates: number;
  readonly glow: number;
}

/** Paint, light and glow take the crew color; `base` scales it for those. */
const FINISH: Readonly<Record<HeroMaterial, Finish>> = {
  [HERO.paint]: {
    base: [0.5, 0.45, 0.47],
    gloss: 0.6,
    metal: 0,
    rough: 0.36,
    chip: 1,
    plates: 1,
    glow: 0,
  },
  [HERO.ceramic]: {
    base: [0.54, 0.53, 0.5],
    gloss: 0.34,
    metal: 0,
    rough: 0.48,
    chip: 0.7,
    plates: 1,
    glow: 0,
  },
  [HERO.steel]: {
    base: [0.5, 0.53, 0.57],
    gloss: 1.2,
    metal: 0.85,
    rough: 0.24,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.mech]: {
    base: [0.13, 0.145, 0.17],
    gloss: 0.55,
    metal: 0.45,
    rough: 0.5,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.glass]: {
    base: [0.015, 0.035, 0.055],
    gloss: 1.7,
    metal: 0,
    rough: 0.03,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.hot]: {
    base: [0, 0, 0],
    gloss: 0,
    metal: 0,
    rough: 1,
    chip: 0,
    plates: 0,
    glow: 1,
  },
  [HERO.light]: {
    base: [0, 0, 0],
    gloss: 0,
    metal: 0,
    rough: 1,
    chip: 0,
    plates: 0,
    glow: 1,
  },
  [HERO.rubber]: {
    base: [0.03, 0.034, 0.042],
    gloss: 0.2,
    metal: 0,
    rough: 0.8,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.copper]: {
    base: [0.62, 0.34, 0.2],
    gloss: 1.1,
    metal: 0.9,
    rough: 0.28,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.amber]: {
    base: [0.86, 0.5, 0.1],
    gloss: 0.6,
    metal: 0,
    rough: 0.45,
    chip: 0.6,
    plates: 0,
    glow: 0,
  },
  [HERO.slate]: {
    base: [0.13, 0.19, 0.24],
    gloss: 0.7,
    metal: 0,
    rough: 0.42,
    chip: 0.9,
    plates: 1,
    glow: 0,
  },
  [HERO.lamp]: {
    base: [0, 0, 0],
    gloss: 0,
    metal: 0,
    rough: 1,
    chip: 0,
    plates: 0,
    glow: 1,
  },
  [HERO.stencil]: {
    base: [0.8, 0.82, 0.82],
    gloss: 0.4,
    metal: 0,
    rough: 0.6,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.foil]: {
    base: [0.78, 0.52, 0.18],
    gloss: 1.2,
    metal: 0.9,
    rough: 0.2,
    chip: 0,
    plates: 0,
    glow: 0,
  },
  [HERO.deck]: {
    base: [0.05, 0.075, 0.105],
    gloss: 0.5,
    metal: 0,
    rough: 0.2,
    chip: 0,
    plates: 0,
    glow: 0,
  },
};

export const HERO_LIGHT = {
  /** Crew paint deepens the identity color by this power. */
  paintPower: 1.55,
  chipColor: [0.62, 0.65, 0.68] as Rgb,
  /** Chips reach this far in from an edge at most, in hull radii. */
  chipReach: 0.0062,
  /** Edges that meet the oncoming dust wear this many times further back. */
  leadingWear: 2.8,
  /** The flanks wear a deeper coat than the decks: its share of the paint, and its tint. */
  flankPaint: [0.5, 0.42, 0.52] as Rgb,
  /** One plate in this many was replaced and never painted to match; how far it fades to grey. */
  patchShare: 0.08,
  patchFade: 0.4,
  patchColor: [0.3, 0.34, 0.36] as Rgb,
  /** Sun and dust bleach the coat in broad patches: how far toward its own grey, and how much darker. */
  weather: 0.2,
  weatherDark: 0.2,
  /** Dirt gathers this far in from each seam, and this dark; each plate bows a little to the light. */
  seamDirt: 0.4,
  seamDirtReach: 0.011,
  bow: 0.22,
  /**
   * Access hatches: each plate splits into this many cells along and across, this share of them
   * holds a hatch `hatchInset` in from its cell, and some hatches are vents with slats.
   */
  hatchCells: [3, 2] as const,
  hatchShare: 0.13,
  hatchInset: 0.0075,
  hatchDepth: 0.42,
  hatchTone: 0.2,
  ventShare: 0.04,
  ventPitch: 0.0072,
  ventDepth: 0.62,
  /** Fine scratches along the hull, down to primer. */
  scratch: 0.14,
  /** Soot: where it starts, forward of the bells, where it is thickest, and how dark. */
  sootFrom: -0.22,
  sootFull: -0.72,
  soot: 0.62,
  /** Patches of dulled and rubbed finish break every reflection up. */
  roughen: 0.42,
  /** Every hard edge catches a thin line of light. */
  edgeWidth: 0.0026,
  edgeGain: 0.26,
  /** Plates: length and height of the courses, seam half-width, rivet pitch and radius. */
  plateLength: 0.31,
  plateHeight: 0.135,
  seam: 0.0016,
  seamDepth: 0.55,
  /** The far lip of each seam catches the key. */
  seamLip: 0.16,
  plateTone: 0.1,
  /** How far one plate's finish differs from the next: some satin, some worn to a gloss. */
  plateRough: 0.3,
  rivetPitch: 0.021,
  rivetInset: 0.008,
  rivetRadius: 0.0021,
  /** Grime: how much it darkens, and how far soot reaches forward of the bells. */
  grime: 0.42,
  /** Fill from the whole bay, above and below. */
  sky: [0.2, 0.27, 0.36] as Rgb,
  ground: [0.05, 0.08, 0.1] as Rgb,
  /** Cool rim from behind the model, world axes. */
  rimDirection: unitRgb(0.5, 0.76, 0.42),
  rimColor: hexToRgb('#7DD3FC'),
  rimDiffuse: 0.55,
  rimEdge: 1.5,
  /** Warm fill from the bay's lamps, low on the near right. */
  warmDirection: unitRgb(0.78, -0.6, 0.12),
  warmColor: [1, 0.52, 0.2] as Rgb,
  warmGain: 0.42,
  /** The share of the low-key fire's edge light that washes over whole faces. */
  warmWash: 0.42,
  /** The share of it that edges turned to the fire catch. */
  warmLine: 0.3,
  /** The bay mirrored in metal and gloss: overhead strip lights, a lit horizon, a dark floor. */
  strip: [2.3, 2.45, 2.6] as Rgb,
  stripOffsets: [-0.95, 0.12, 1.25] as const,
  stripHalfWidth: 0.17,
  horizon: [0.34, 0.44, 0.52] as Rgb,
  ceiling: [0.05, 0.07, 0.1] as Rgb,
  deck: [0.04, 0.075, 0.09] as Rgb,
  hotColor: [1.5, 1.95, 2.05] as Rgb,
  lampColor: [2, 1.35, 0.7] as Rgb,
  lightGain: 1.75,
  /** A module under the pointer. */
  highlightFill: 0.04,
  highlightEdge: 0.26,
  /** Seat flash: a hot collar at the mount, not the whole part. */
  flashColor: [2.4, 1.9, 1.2] as Rgb,
  flashReach: 0.13,
  /** Firelight: how far it wraps past the edge of the light, and its glint on gloss and metal. */
  fireWrap: 0.12,
  fireGlint: 3.2,
  fireSheen: 0.16,
  /** How dark the key's shadow falls. */
  shadow: 0.86,
  /** The bay is lit under the turntable's key, and fades into the dark with distance from it. */
  bayLevel: 0.5,
  fogColor: hexToRgb('#0A1424'),
  fogNear: 1.2,
  fogFar: 6.4,
  fogMost: 0.86,
  /** Behind the glass: the console's top, how far a sight line is followed, the lights and the crew. */
  consoleTop: 0.168,
  cabinDepth: 0.3,
  cabin: [0.012, 0.03, 0.036] as Rgb,
  consoleCool: [0.35, 1.5, 1.45] as Rgb,
  consoleWarm: [1.7, 0.85, 0.25] as Rgb,
  cabinLamp: [1.5, 1.22, 0.88] as Rgb,
  helmet: [0.82, 0.8, 0.74] as Rgb,
  suit: [0.8, 0.3, 0.06] as Rgb,
  skin: [0.78, 0.47, 0.32] as Rgb,
  /** The pad's ring of lamps: how far from the middle, and the distance its light halves over. */
  ringRadius: 1.12,
  ringReach: 0.34,
  ringWidth: 0.026,
  /** The deck's grid: line half-widths in model units, minor and every fourth. */
  gridMinor: 0.0022,
  gridMajor: 0.0042,
  gridColor: [0.26, 0.4, 0.5] as Rgb,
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

export interface HeroSurface {
  material: HeroMaterial;
  /** 0..1 facet tone. */
  tone: number;
  /** Distance to the nearest hard edge. */
  edge: number;
  /** Model-space position and unit normal, facing the viewer. */
  p: [number, number, number];
  n: [number, number, number];
  /** The same normal in shading axes (x right, y down, z to the viewer) and in the world. */
  shade: [number, number, number];
  world: [number, number, number];
  /** The point itself in hero space, whose origin is the middle of the turntable. */
  at: [number, number, number];
  /** Unit direction to the eye, model space. */
  sight: [number, number, number];
  /** Unit direction to the eye, world axes. */
  view: [number, number, number];
  /** Model units per pixel here, for soft-edged markings. */
  pixel: number;
  /** 1 lit by the key, 0 in its shadow. */
  key: number;
  /** The share of the mood's fire that reaches here past the model's own parts. */
  fire: number;
  /** 1 open, 0 closed in by other parts. */
  open: number;
  identity: Readonly<Rgb>;
  glow: number;
  highlight: number;
  /** Seat flash, already falling off with distance from the mount. */
  flash: number;
}

const base: Rgb = [0, 0, 0];
const lit: Rgb = [0, 0, 0];
const inner: Rgb = [0, 0, 0];
const NONE: Rgb = [0, 0, 0];

/** The bay as a mirror sees it along (x, y, z), blurred by `rough`. */
function bay(x: number, y: number, z: number, rough: number, channel: 0 | 1 | 2): number {
  const L = HERO_LIGHT;
  const horizon = Math.exp(-((z * (4.2 - 2.6 * rough)) ** 2));
  let value =
    z > 0
      ? L.ceiling[channel] + (L.horizon[channel] - L.ceiling[channel]) * horizon
      : L.deck[channel] + (L.horizon[channel] * 0.55 - L.deck[channel]) * horizon;
  if (z > 0.08) {
    const q = y / z;
    const soft = 0.05 + rough * 0.75;
    let strips = 0;
    for (const offset of L.stripOffsets) {
      strips +=
        1 - smooth(L.stripHalfWidth - soft * 0.5, L.stripHalfWidth + soft, Math.abs(q - offset));
    }
    const ends = 1 - smooth(2.4, 4.2, Math.abs(x / z));
    value += L.strip[channel] * strips * ends * smooth(0.08, 0.3, z) * (1 - 0.72 * rough);
  }
  return value;
}

/** Fade a bay color toward the dark, `distance` from the turntable's axis. */
export function bayFog(color: Rgb, distance: number): Rgb {
  const L = HERO_LIGHT;
  const fog = smooth(L.fogNear, L.fogFar, distance) * L.fogMost;
  for (const c of C) {
    const dim = color[c] * L.bayLevel;
    color[c] = dim + (L.fogColor[c] - dim) * fog;
  }
  return color;
}

/**
 * What sits under the glass, in model space: middle, radii, and what it is made of. The Scout's
 * pilot, then the Hauler's crew of two: a seat behind each, a suit and a helmet.
 */
const SCOUT_CREW = figure(0.225, 0, 0.23, 1.12);
const HAULER_CREW = [...figure(-0.03, 0.078, 0.25, 1.2), ...figure(-0.03, -0.078, 0.25, 1.2)];
const CREW_FIGURES = [...SCOUT_CREW, ...HAULER_CREW];

type CrewFigure = readonly [Vec3, Vec3, 0 | 1 | 2];

function figure(x: number, y: number, z: number, size: number): CrewFigure[] {
  return [
    [[x - 0.042 * size, y, z - 0.012 * size], [0.014 * size, 0.034 * size, 0.05 * size], 0],
    [[x - 0.012 * size, y, z - 0.068 * size], [0.036 * size, 0.054 * size, 0.042 * size], 1],
    [[x, y, z], [0.036 * size, 0.032 * size, 0.036 * size], 2],
  ];
}

/** Forward of this is the Scout's cockpit; the Hauler's cab lies wholly behind it. */
const SCOUT_CABIN = 0.0885;

/** The instrument banks ahead of each seat: from x to x, and half their width. */
const CONSOLES = [
  [0.3, 0.43, 0.068],
  [0.012, 0.07, 0.115],
] as const;

/**
 * What shows through a pane at `p`, looking along -`sight`, both in model space: banks of lit
 * screens on the console, and the crew in their seats under a warm cabin lamp.
 */
function cabin(p: Vec3, sight: Vec3, out: Rgb): Rgb {
  const L = HERO_LIGHT;
  const wash = Math.exp(-Math.max(0, p[2] - L.consoleTop) / 0.035);
  for (const c of C) {
    out[c] = L.cabin[c] + L.consoleCool[c] * 0.045 * wash;
  }
  const scout = p[0] > SCOUT_CABIN;
  let nearest: number = L.cabinDepth;
  const down = (p[2] - L.consoleTop) / Math.max(1e-3, sight[2]);
  if (down > 0 && down < nearest) {
    nearest = down;
    const x = p[0] - sight[0] * down;
    const y = p[1] - sight[1] * down;
    const [from, to, half] = CONSOLES[scout ? 0 : 1];
    const u = (x - from) / (to - from);
    const v = Math.abs(y) / half;
    const deep = smooth(0, 0.08, u) * (1 - smooth(0.82, 0.92, u));
    const middle = 1 - smooth(0.3, 0.36, v);
    const outer = smooth(0.42, 0.48, v) * (1 - smooth(0.88, 0.96, v));
    const row = u * 5 - Math.floor(u * 5);
    const rows = 0.62 + 0.38 * smooth(0.25, 0.6, Math.abs(row - 0.5) * 2);
    for (const c of C) {
      out[c] += deep * rows * (L.consoleCool[c] * middle * 0.5 + L.consoleWarm[c] * outer * 0.34);
    }
  }
  for (const [at, radii, kind] of scout ? SCOUT_CREW : HAULER_CREW) {
    const [ox, oy, oz] = [
      (p[0] - at[0]) / radii[0],
      (p[1] - at[1]) / radii[1],
      (p[2] - at[2]) / radii[2],
    ];
    const [sx, sy, sz] = [sight[0] / radii[0], sight[1] / radii[1], sight[2] / radii[2]];
    const along = sx * sx + sy * sy + sz * sz;
    const toward = (ox * sx + oy * sy + oz * sz) / along;
    const inside = toward * toward - (ox * ox + oy * oy + oz * oz - 1) / along;
    const reach = toward - Math.sqrt(Math.max(0, inside));
    if (inside > 0 && reach > 0 && reach < nearest) {
      nearest = reach;
      const [nx, ny, nz] = [ox - sx * reach, oy - sy * reach, oz - sz * reach];
      // A warm lamp over the seat, and the screens' teal from ahead and below.
      const lamp = 0.24 + 0.95 * Math.max(0, nz * 0.8 + Math.abs(ny) * 0.2);
      const screens = Math.max(0, nx * 0.8 - nz * 0.45 + 0.1);
      const pane =
        kind === 2 ? smooth(0.12, 0.2, nx) * (1 - smooth(0.52, 0.6, Math.abs(nz + 0.08))) : 0;
      const brow = smooth(-0.04, 0.02, nz);
      const stripe = kind === 2 ? 1 - smooth(0.16, 0.22, Math.abs(ny)) : 0;
      for (const c of C) {
        const cloth =
          kind === 0
            ? L.cabin[c]
            : kind === 1
              ? L.suit[c]
              : L.helmet[c] + (L.suit[c] - L.helmet[c]) * stripe;
        const skin = L.skin[c] * (1 - 0.8 * brow) + L.consoleCool[c] * 0.16 * brow;
        out[c] =
          (cloth + (skin - cloth) * pane) *
            (lamp * L.cabinLamp[c] * (1 - 0.35 * pane) + 0.5 * pane) +
          L.consoleCool[c] * 0.11 * screens * (0.3 + cloth);
      }
    }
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
  const wave =
    Math.exp(-(((Math.hypot(x, y) - deck.ringRadius) / L.ringWidth) ** 2)) * deck.ringStrength;
  return (
    L.gridColor[c] * (minor * 0.35 + major * 0.5) +
    L.foreColor[c] * fore * 0.75 +
    L.portColor[c] * port * 0.6 +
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
  readonly fill: number;
  readonly rim: number;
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
  readonly fire: HeroFire;
}

/** A fire burning beside the model, in hero space: its light falls off with distance. */
export interface HeroFire {
  readonly at: Vec3;
  readonly color: Readonly<Rgb>;
  /** The distance its light halves over, in hull radii. */
  readonly reach: number;
}

export const NO_FIRE: HeroFire = { at: [0, 0, 0], color: [0, 0, 0], reach: 1 };

/** The hangar: every light at full, nothing from below. */
export const OPEN_MOOD: HeroMood = {
  key: 1,
  fill: 1,
  rim: 1,
  warm: 1,
  warmFrom: HERO_LIGHT.warmDirection,
  warmRim: 0,
  contact: 1,
  mirror: 1,
  under: [0, 0, 0],
  haze: [0, 0, 0],
  hazeShare: 0,
  fire: NO_FIRE,
};

/** The lit, tone-mapped color of one point on a hero model. */
export function shadeHero(s: HeroSurface, deck: DeckState, mood: HeroMood, out: Rgb): Rgb {
  const L = HERO_LIGHT;
  const finish = FINISH[s.material];
  if (finish.glow > 0) {
    const flat = Math.max(0.45, s.shade[2]);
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
  let gloss = finish.gloss;
  let metal = finish.metal;
  let rough = finish.rough;
  const tone = 0.94 + s.tone * 0.12;
  for (const c of C) {
    base[c] =
      (s.material === HERO.paint
        ? s.identity[c] ** L.paintPower * finish.base[c]
        : finish.base[c]) * tone;
  }
  let shadeDown = 1;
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
    rough = Math.max(0.12, rough + (hash3(row, column, 19) - 0.6) * L.plateRough * finish.plates);
    shadeDown *= 1 - seam * L.seamDepth * finish.plates * visible;
    // The lip across the seam from the key shows bright, so a joint reads as cut metal.
    const lip =
      Math.exp(-(((dv - L.seam * 2.6) / (L.seam + s.pixel)) ** 2)) *
      (v > row * L.plateHeight ? 1 : 0);
    shadeDown *= 1 + lip * L.seamLip * finish.plates * visible * (1 - seam);
    shadeDown *= 1 - L.seamDirt * finish.plates * Math.exp(-Math.min(du, dv) / L.seamDirtReach);
    shadeDown *= 1 + L.bow * finish.plates * (v / L.plateHeight - row) * (level ? 0.6 : 1);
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
      const bleached = smooth(0.35, 0.75, valueNoise(p[0] * 3.1 + 17, p[1] * 5.3, p[2] * 5.3));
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
    const ru = (u / L.rivetPitch - Math.floor(u / L.rivetPitch) - 0.5) * L.rivetPitch;
    const rivet = Math.hypot(ru, dv - L.rivetInset);
    const head = 1 - smooth(L.rivetRadius - s.pixel * 0.5, L.rivetRadius + s.pixel, rivet);
    shadeDown *= 1 - head * 0.35 * (1 - smooth(0.0022, 0.0045, s.pixel));
  }
  // Grime streaks run aft; soot gathers round the bells.
  const dirt =
    valueNoise(p[0] * 5 + 9, p[1] * 17, p[2] * 17) * 0.65 +
    valueNoise(p[0] * 31, p[1] * 31, p[2] * 31 + 5) * 0.35;
  shadeDown *= 1 - L.grime * smooth(0.42, 0.8, dirt);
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
  gloss *= 1 - 0.7 * soot;
  const reachMost = L.chipReach * (1 + (L.leadingWear - 1) * smooth(0.15, 0.6, n[0]));
  if (finish.chip > 0 && s.edge < reachMost * 1.4) {
    const ragged = valueNoise(p[0] * 46 + 3, p[1] * 46, p[2] * 46);
    const reach = reachMost * finish.chip * ragged * ragged * 1.5;
    const chip = 1 - smooth(reach - s.pixel * 0.6, reach + s.pixel * 0.6, s.edge);
    for (const c of C) {
      base[c] += (L.chipColor[c] - base[c]) * chip * 0.7;
    }
    metal += (0.6 - metal) * chip;
    rough += (0.3 - rough) * chip;
    gloss += (1 - gloss) * chip;
  }
  for (const c of C) {
    base[c] *= shadeDown;
  }
  const line = 1 - smooth(L.edgeWidth * 0.4, L.edgeWidth + s.pixel, s.edge);
  // Play's light: the key with its highlight, cut by its shadow; the ambient cut by contact.
  shadeFacet(
    {
      nx: s.shade[0],
      ny: s.shade[1],
      nz: s.shade[2],
      base,
      gloss,
      edge: 0,
      identity: s.identity,
      rimStrength: 0,
      flash: 0,
      emissive: NONE,
      metal: 0,
    },
    lit
  );
  const keyLight = 1 - (1 - s.key) * L.shadow;
  const open = s.open ** mood.contact;
  const up = s.world[2] * 0.5 + 0.5;
  const rimward = Math.max(
    s.world[0] * L.rimDirection[0] +
      s.world[1] * L.rimDirection[1] +
      s.world[2] * L.rimDirection[2],
    0
  );
  const warmDot =
    s.world[0] * mood.warmFrom[0] + s.world[1] * mood.warmFrom[1] + s.world[2] * mood.warmFrom[2];
  const warmward = Math.max(warmDot, 0);
  const facing = Math.max(
    s.world[0] * s.view[0] + s.world[1] * s.view[1] + s.world[2] * s.view[2],
    0
  );
  const grazing = (1 - facing) ** 4;
  const warmEdge =
    smooth(-0.3, 0.4, warmDot) * ((1 - facing) ** 2.5 + line * L.warmLine) + warmward * L.warmWash;
  // The end nearest the fire takes most of it.
  const warmNear =
    0.3 +
    0.7 *
      smooth(
        -0.6,
        0.9,
        s.at[0] * mood.warmFrom[0] + s.at[1] * mood.warmFrom[1] + s.at[2] * mood.warmFrom[2]
      );
  const ring = padRing(s.at, s.world);
  const rx = 2 * facing * s.world[0] - s.view[0];
  const ry = 2 * facing * s.world[1] - s.view[1];
  const rz = 2 * facing * s.world[2] - s.view[2];
  const mirrored = open * (0.35 + 0.65 * keyLight);
  const seen = s.material === HERO.glass ? cabin(p, s.sight, inner) : NONE;
  const { fire } = mood;
  const [lx, ly, lz] = [fire.at[0] - s.at[0], fire.at[1] - s.at[1], fire.at[2] - s.at[2]];
  const far = Math.max(1e-3, Math.hypot(lx, ly, lz));
  const burning =
    fire.color[0] > 0 ? (s.fire * (0.35 + 0.65 * s.open)) / (1 + (far / fire.reach) ** 2) : 0;
  const toFire = (s.world[0] * lx + s.world[1] * ly + s.world[2] * lz) / far;
  const [hx, hy, hz] = [lx / far + s.view[0], ly / far + s.view[1], lz / far + s.view[2]];
  const half =
    Math.max(0, s.world[0] * hx + s.world[1] * hy + s.world[2] * hz) /
    Math.max(1e-3, Math.hypot(hx, hy, hz));
  const fireDiffuse = Math.max(0, toFire * (1 - L.fireWrap) + L.fireWrap);
  const fireGlint =
    half ** (L.fireGlint / (0.06 + rough)) *
    (L.fireSheen + metal) *
    (1 - 0.6 * rough) *
    smooth(-0.1, 0.25, toFire);
  for (const c of C) {
    const ambient =
      base[c] *
      (SHADING.ambientLow[c] +
        (SHADING.ambientHigh[c] - SHADING.ambientLow[c]) * Math.max(s.shade[2], 0));
    const key = (lit[c] - ambient) * keyLight * (0.55 + 0.45 * open);
    const fill = base[c] * (L.ground[c] + (L.sky[c] - L.ground[c]) * up) + ambient;
    const reflect = 0.045 + (base[c] * 1.15 - 0.045) * metal;
    const fresnel = reflect + (1 - reflect) * grazing * (1 - rough) * 0.8;
    out[c] =
      key * (1 - 0.35 * metal) * mood.key +
      fill * open * mood.fill +
      base[c] * L.rimColor[c] * rimward * L.rimDiffuse * open * mood.rim +
      L.rimColor[c] * rimward * (1 - facing) ** 3 * L.rimEdge * open * mood.rim +
      base[c] * L.warmColor[c] * warmward * L.warmGain * open * mood.warm +
      (base[c] * 0.6 + 0.14) * L.warmColor[c] * warmEdge * warmNear * open * mood.warmRim +
      (base[c] + 0.03) * mood.under[c] * ring * (0.35 + 0.65 * open) +
      bay(rx, ry, rz, rough, c) * fresnel * mirrored * mood.mirror +
      (base[c] * 0.6 + 0.08) * line * L.edgeGain * open * (0.4 + 0.6 * keyLight) * mood.key +
      s.identity[c] *
        s.highlight *
        (L.highlightFill + L.highlightEdge * ((1 - facing) ** 2 + line * 0.5)) +
      L.flashColor[c] * s.flash +
      fire.color[c] * burning * ((base[c] + 0.02) * (fireDiffuse + line * 0.3) + fireGlint) +
      seen[c] * (1 - fresnel);
    if (s.material === HERO.deck) {
      // A hull standing over the lines hides their light, as it does the key's.
      out[c] += deckLines(p[0], p[1], s.pixel, deck, c) * open * (0.45 + 0.55 * s.key);
    }
    out[c] = haze(tonemapShoulder(out[c]), mood, c);
  }
  return out;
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
export const HERO_LIGHT_GLSL = `
const vec3 FINISH_BASE[${count}] = vec3[${count}](${table('base')});
const float FINISH_GLOSS[${count}] = float[${count}](${table('gloss')});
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
  if (r.z > 0.08) {
    float q = r.y / r.z;
    float soft = 0.05 + rough * 0.75;
    float from = ${g(L.stripHalfWidth)} - soft * 0.5;
    float to = ${g(L.stripHalfWidth)} + soft;
    float strips = 0.0;
${L.stripOffsets.map((offset) => `    strips += 1.0 - smoothstep(from, to, abs(q - ${g(offset)}));`).join('\n')}
    float ends = 1.0 - smoothstep(2.4, 4.2, abs(r.x / r.z));
    value += ${glslVec3(L.strip)} * strips * ends * smoothstep(0.08, 0.3, r.z) * (1.0 - 0.72 * rough);
  }
  return value;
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
const vec3 CREW_AT[${CREW_FIGURES.length}] = vec3[${CREW_FIGURES.length}](${CREW_FIGURES.map(([at]) => glslVec3(at)).join(', ')});
const vec3 CREW_RADII[${CREW_FIGURES.length}] = vec3[${CREW_FIGURES.length}](${CREW_FIGURES.map(([, radii]) => glslVec3(radii)).join(', ')});
const vec3 CONSOLES[${CONSOLES.length}] = vec3[${CONSOLES.length}](${CONSOLES.map((bank) => glslVec3(bank)).join(', ')});
vec3 cabin(vec3 p, vec3 sight) {
  float wash = exp(-max(0.0, p.z - ${g(L.consoleTop)}) / 0.035);
  vec3 color = ${glslVec3(L.cabin)} + ${glslVec3(L.consoleCool)} * 0.045 * wash;
  bool scout = p.x > ${g(SCOUT_CABIN)};
  float nearest = ${g(L.cabinDepth)};
  float down = (p.z - ${g(L.consoleTop)}) / max(1e-3, sight.z);
  if (down > 0.0 && down < nearest) {
    nearest = down;
    vec2 at = p.xy - sight.xy * down;
    vec3 bank = CONSOLES[scout ? 0 : 1];
    float u = (at.x - bank.x) / (bank.y - bank.x);
    float v = abs(at.y) / bank.z;
    float deep = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.82, 0.92, u));
    float middle = 1.0 - smoothstep(0.3, 0.36, v);
    float outer = smoothstep(0.42, 0.48, v) * (1.0 - smoothstep(0.88, 0.96, v));
    float rows = 0.62 + 0.38 * smoothstep(0.25, 0.6, abs(fract(u * 5.0) - 0.5) * 2.0);
    color += deep * rows * (${glslVec3(L.consoleCool)} * middle * 0.5 + ${glslVec3(L.consoleWarm)} * outer * 0.34);
  }
  for (int i = scout ? 0 : ${SCOUT_CREW.length}; i < (scout ? ${SCOUT_CREW.length} : ${CREW_FIGURES.length}); i++) {
    int kind = i % 3; // seat, suit, helmet
    vec3 o = (p - CREW_AT[i]) / CREW_RADII[i];
    vec3 s = sight / CREW_RADII[i];
    float along = dot(s, s);
    float toward = dot(o, s) / along;
    float inside = toward * toward - (dot(o, o) - 1.0) / along;
    float reach = toward - sqrt(max(0.0, inside));
    if (inside > 0.0 && reach > 0.0 && reach < nearest) {
      nearest = reach;
      vec3 n = o - s * reach;
      float lamp = 0.24 + 0.95 * max(0.0, n.z * 0.8 + abs(n.y) * 0.2);
      float screens = max(0.0, n.x * 0.8 - n.z * 0.45 + 0.1);
      float pane = kind == 2 ? smoothstep(0.12, 0.2, n.x) * (1.0 - smoothstep(0.52, 0.6, abs(n.z + 0.08))) : 0.0;
      float brow = smoothstep(-0.04, 0.02, n.z);
      float stripe = kind == 2 ? 1.0 - smoothstep(0.16, 0.22, abs(n.y)) : 0.0;
      vec3 cloth = kind == 0 ? ${glslVec3(L.cabin)} : kind == 1 ? ${glslVec3(L.suit)}
        : mix(${glslVec3(L.helmet)}, ${glslVec3(L.suit)}, stripe);
      vec3 skin = ${glslVec3(L.skin)} * (1.0 - 0.8 * brow) + ${glslVec3(L.consoleCool)} * 0.16 * brow;
      color = mix(cloth, skin, pane) * (lamp * ${glslVec3(L.cabinLamp)} * (1.0 - 0.35 * pane) + 0.5 * pane)
        + ${glslVec3(L.consoleCool)} * 0.11 * screens * (0.3 + cloth);
    }
  }
  return color;
}
vec3 bayFog(vec3 color, float distance_) {
  float fog = smoothstep(${g(L.fogNear)}, ${g(L.fogFar)}, distance_) * ${g(L.fogMost)};
  return mix(color * ${g(L.bayLevel)}, ${glslVec3(L.fogColor)}, fog);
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
  return ${glslVec3(L.gridColor)} * (minor * 0.35 + major * 0.5)
    + ${glslVec3(L.foreColor)} * fore * 0.75 + ${glslVec3(L.portColor)} * port * 0.6
    + ${glslVec3(L.ringColor)} * exp(-d * d) * deck.z;
}
/**
 * p, n: model space. shade: the normal in shading axes. world, view: world axes.
 * mood: key, fill, rim, mirror; under: its color, then the warm lamps' gain; warm: the way to
 * them and how hard they catch edges. fire: where it burns, then its reach; fireLight: its color,
 * then the share that reaches here. The caller applies the mood's haze.
 */
vec3 shadeHero(int material, float toneIn, float edge, vec3 p, vec3 n, vec3 shade, vec3 world, vec3 at, vec3 sight,
               vec3 view, float pixel, float key, float open, vec3 identity, float glow,
               float highlight, float flash, vec3 deck, vec4 mood, vec4 under, vec4 warm, float contact,
               vec4 fire, vec4 fireLight) {
  if (FINISH_GLOW[material] > 0.0) {
    vec3 color = material == ${HERO.hot} ? ${glslVec3(L.hotColor)} * glow
      : material == ${HERO.lamp} ? ${glslVec3(L.lampColor)} : identity * ${g(L.lightGain)};
    return color * max(0.45, shade.z);
  }
  float gloss = FINISH_GLOSS[material];
  float metal = FINISH_METAL[material];
  float rough = FINISH_ROUGH[material];
  vec3 base = FINISH_BASE[material] * (0.94 + toneIn * 0.12);
  if (material == ${HERO.paint}) {
    base *= pow(identity, vec3(${g(L.paintPower)}));
  }
  float down = 1.0;
  float plates = FINISH_PLATES[material];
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
    rough = max(0.12, rough + (hash3(ivec3(int(row), int(column), 19)) - 0.6) * ${g(L.plateRough)} * plates);
    down *= 1.0 - seam * ${g(L.seamDepth)} * plates * visible;
    float l = (dv - ${g(L.seam * 2.6)}) / (${g(L.seam)} + pixel);
    float lip = exp(-l * l) * (uv.y > row * ${g(L.plateHeight)} ? 1.0 : 0.0);
    down *= 1.0 + lip * ${g(L.seamLip)} * plates * visible * (1.0 - seam);
    down *= 1.0 - ${g(L.seamDirt)} * plates * exp(-min(du, dv) / ${g(L.seamDirtReach)});
    down *= 1.0 + ${g(L.bow)} * plates * (uv.y / ${g(L.plateHeight)} - row) * (flatTop ? 0.6 : 1.0);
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
      float bleached = smoothstep(0.35, 0.75, valueNoise(p * vec3(3.1, 5.3, 5.3) + vec3(17.0, 0.0, 0.0)));
      base = mix(base, vec3(dot(base, vec3(0.3, 0.5, 0.2))), bleached * ${g(L.weather)});
      base *= 1.0 - ${g(L.weatherDark)} * bleached;
      float flank = 1.0 - smoothstep(0.35, 0.7, n.z);
      float patched = hash3(ivec3(int(column), int(row), 29)) < ${g(L.patchShare)} ? ${g(L.patchFade)} : 0.0;
      float grey = (base.r + base.g + base.b) / 3.0;
      base *= mix(vec3(1.0), ${glslVec3(L.flankPaint)}, flank);
      base = mix(base, ${glslVec3(L.patchColor)} * (0.55 + grey), patched * (1.0 - 0.6 * flank));
    }
    float ru = (fract(uv.x / ${g(L.rivetPitch)}) - 0.5) * ${g(L.rivetPitch)};
    float rivet = length(vec2(ru, dv - ${g(L.rivetInset)}));
    float head = 1.0 - smoothstep(${g(L.rivetRadius)} - pixel * 0.5, ${g(L.rivetRadius)} + pixel, rivet);
    down *= 1.0 - head * 0.35 * (1.0 - smoothstep(0.0022, 0.0045, pixel));
  }
  float dirt = valueNoise(p * vec3(5.0, 17.0, 17.0) + vec3(9.0, 0.0, 0.0)) * 0.65
    + valueNoise(p * 31.0 + vec3(0.0, 0.0, 5.0)) * 0.35;
  down *= 1.0 - ${g(L.grime)} * smoothstep(0.42, 0.8, dirt);
  rough = clamp(rough + (dirt - 0.42) * (material == ${HERO.glass} ? ${g(L.roughen * 0.1)} : ${g(L.roughen)}), 0.02, 1.0);
  if (plates > 0.0) {
    float scratch = smoothstep(0.8, 0.9, valueNoise(p * vec3(7.0, 150.0, 150.0) + vec3(31.0, 0.0, 0.0)));
    base = mix(base, ${glslVec3(L.chipColor)} * 0.7, scratch * ${g(L.scratch)} * (1.0 - smoothstep(0.004, 0.009, pixel)));
  }
  float soot = (1.0 - smoothstep(${g(L.sootFull)}, ${g(L.sootFrom)}, p.x)) * smoothstep(0.2, 0.62, dirt + 0.12)
    * (plates > 0.0 ? 1.0 : 0.5);
  down *= 1.0 - ${g(L.soot)} * soot;
  gloss *= 1.0 - 0.7 * soot;
  float chips = FINISH_CHIP[material];
  float reachMost = ${g(L.chipReach)} * mix(1.0, ${g(L.leadingWear)}, smoothstep(0.15, 0.6, n.x));
  if (chips > 0.0 && edge < reachMost * 1.4) {
    float ragged = valueNoise(p * 46.0 + vec3(3.0, 0.0, 0.0));
    float reach = reachMost * chips * ragged * ragged * 1.5;
    float chip = 1.0 - smoothstep(reach - pixel * 0.6, reach + pixel * 0.6, edge);
    base = mix(base, ${glslVec3(L.chipColor)}, chip * 0.7);
    metal = mix(metal, 0.6, chip);
    rough = mix(rough, 0.3, chip);
    gloss = mix(gloss, 1.0, chip);
  }
  base *= down;
  float line = 1.0 - smoothstep(${g(L.edgeWidth * 0.4)}, ${g(L.edgeWidth)} + pixel, edge);
  vec3 lit = shadeFacet(shade, base, gloss, 0.0, identity, 0.0, 0.0, vec3(0.0), 0.0);
  float keyLight = 1.0 - (1.0 - key) * ${g(L.shadow)};
  vec3 toFire = fire.xyz - at;
  float far = max(1e-3, length(toFire));
  toFire /= far;
  float burning = fireLight.a * (0.35 + 0.65 * open) / (1.0 + far * far / (fire.w * fire.w));
  float flame = dot(world, toFire);
  float fireDiffuse = max(0.0, flame * ${g(1 - L.fireWrap)} + ${g(L.fireWrap)});
  float fireGlint = pow(max(1e-4, dot(world, normalize(toFire + view))), ${g(L.fireGlint)} / (0.06 + rough))
    * (${g(L.fireSheen)} + metal) * (1.0 - 0.6 * rough) * smoothstep(-0.1, 0.25, flame);
  open = pow(open, contact);
  float up = world.z * 0.5 + 0.5;
  float rimward = max(dot(world, ${glslVec3(L.rimDirection)}), 0.0);
  float warmDot = dot(world, warm.xyz);
  float warmward = max(warmDot, 0.0);
  float facing = max(dot(world, view), 0.0);
  float away = 1.0 - facing;
  float warmEdge = smoothstep(-0.3, 0.4, warmDot) * (pow(away, 2.5) + line * ${g(L.warmLine)}) + warmward * ${g(L.warmWash)};
  float warmNear = 0.3 + 0.7 * smoothstep(-0.6, 0.9, dot(at, warm.xyz));
  float grazing = away * away * away * away;
  vec3 mirror = 2.0 * facing * world - view;
  float mirrored = open * (0.35 + 0.65 * keyLight);
  vec3 ambient = base * mix(${glslVec3(SHADING.ambientLow)}, ${glslVec3(SHADING.ambientHigh)}, max(shade.z, 0.0));
  vec3 keyed = (lit - ambient) * keyLight * (0.55 + 0.45 * open);
  vec3 fill = base * mix(${glslVec3(L.ground)}, ${glslVec3(L.sky)}, up) + ambient;
  vec3 reflectance = mix(vec3(0.045), base * 1.15, metal);
  vec3 fresnel = reflectance + (1.0 - reflectance) * grazing * (1.0 - rough) * 0.8;
  vec3 marks = material == ${HERO.deck} ? deckLines(p.xy, pixel, deck) * open * (0.45 + 0.55 * key) : vec3(0.0);
  return marks + keyed * (1.0 - 0.35 * metal) * mood.x
    + fill * open * mood.y
    + base * ${glslVec3(L.rimColor)} * rimward * ${g(L.rimDiffuse)} * open * mood.z
    + ${glslVec3(L.rimColor)} * rimward * away * away * away * ${g(L.rimEdge)} * open * mood.z
    + base * ${glslVec3(L.warmColor)} * warmward * ${g(L.warmGain)} * open * under.w
    + (base * 0.6 + 0.14) * ${glslVec3(L.warmColor)} * warmEdge * warmNear * open * warm.w
    + (base + 0.03) * under.rgb * padRing(at, world) * (0.35 + 0.65 * open)
    + bay(mirror, rough) * fresnel * mirrored * mood.w
    + (base * 0.6 + 0.08) * line * ${g(L.edgeGain)} * open * (0.4 + 0.6 * keyLight) * mood.x
    + identity * highlight * (${g(L.highlightFill)} + ${g(L.highlightEdge)} * (away * away + line * 0.5))
    + ${glslVec3(L.flashColor)} * flash
    + fireLight.rgb * burning * ((base + 0.02) * (fireDiffuse + line * 0.3) + fireGlint)
    + (material == ${HERO.glass} ? cabin(p, sight) * (1.0 - fresnel) : vec3(0.0));
}`;
