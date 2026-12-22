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
import { HERO, type HeroMaterial } from './solid';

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
    base: [0.58, 0.58, 0.6],
    gloss: 0.6,
    metal: 0,
    rough: 0.36,
    chip: 1,
    plates: 1,
    glow: 0,
  },
  [HERO.ceramic]: {
    base: [0.72, 0.74, 0.74],
    gloss: 0.42,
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
  [HERO.hot]: { base: [0, 0, 0], gloss: 0, metal: 0, rough: 1, chip: 0, plates: 0, glow: 1 },
  [HERO.light]: { base: [0, 0, 0], gloss: 0, metal: 0, rough: 1, chip: 0, plates: 0, glow: 1 },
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
  [HERO.lamp]: { base: [0, 0, 0], gloss: 0, metal: 0, rough: 1, chip: 0, plates: 0, glow: 1 },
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
  chipReach: 0.0055,
  /** Every hard edge catches a thin line of light. */
  edgeWidth: 0.0026,
  edgeGain: 0.5,
  /** Plates: length and height of the courses, seam half-width, rivet pitch and radius. */
  plateLength: 0.21,
  plateHeight: 0.105,
  seam: 0.0013,
  seamDepth: 0.62,
  plateTone: 0.16,
  rivetPitch: 0.021,
  rivetInset: 0.008,
  rivetRadius: 0.0021,
  /** Grime: how much it darkens, and how far soot reaches forward of the bells. */
  grime: 0.3,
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
  warmColor: [1, 0.62, 0.3] as Rgb,
  warmGain: 0.42,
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
  /** How dark the key's shadow falls. */
  shadow: 0.86,
  /** The bay is lit under the turntable's key, and fades into the dark with distance from it. */
  bayLevel: 0.5,
  fogColor: hexToRgb('#0A1424'),
  fogNear: 1.2,
  fogFar: 6.4,
  fogMost: 0.86,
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

function noise(x: number, y: number, z: number): number {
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
  /** Unit direction to the eye, world axes. */
  view: [number, number, number];
  /** Model units per pixel here, for soft-edged markings. */
  pixel: number;
  /** 1 lit by the key, 0 in its shadow. */
  key: number;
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
  const wave = Math.exp(-(((Math.hypot(x, y) - deck.ringRadius) / 0.05) ** 2)) * deck.ringStrength;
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
  /** The bay's strip lights mirrored in metal and gloss. */
  readonly mirror: number;
  /** Light rising from the pad under the model onto its belly. */
  readonly under: Readonly<Rgb>;
  /** The air between the model and the viewer, and the share of it that hides the model. */
  readonly haze: Readonly<Rgb>;
  readonly hazeShare: number;
}

/** The hangar: every light at full, nothing from below. */
export const OPEN_MOOD: HeroMood = {
  key: 1,
  fill: 1,
  rim: 1,
  warm: 1,
  mirror: 1,
  under: [0, 0, 0],
  haze: [0, 0, 0],
  hazeShare: 0,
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
    shadeDown *= 1 - seam * L.seamDepth * finish.plates * visible;
    // Rivets along each plate's long seams.
    const ru = (u / L.rivetPitch - Math.floor(u / L.rivetPitch) - 0.5) * L.rivetPitch;
    const rivet = Math.hypot(ru, dv - L.rivetInset);
    const head = 1 - smooth(L.rivetRadius - s.pixel * 0.5, L.rivetRadius + s.pixel, rivet);
    shadeDown *= 1 - head * 0.35 * (1 - smooth(0.0022, 0.0045, s.pixel));
  }
  // Grime streaks run aft; soot gathers round the bells.
  const dirt =
    noise(p[0] * 5 + 9, p[1] * 17, p[2] * 17) * 0.65 +
    noise(p[0] * 31, p[1] * 31, p[2] * 31 + 5) * 0.35;
  shadeDown *= 1 - L.grime * smooth(0.42, 0.8, dirt);
  if (finish.chip > 0 && s.edge < L.chipReach * 1.4) {
    const ragged = noise(p[0] * 46 + 3, p[1] * 46, p[2] * 46);
    const reach = L.chipReach * finish.chip * ragged * ragged * 1.5;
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
  const up = s.world[2] * 0.5 + 0.5;
  const rimward = Math.max(
    s.world[0] * L.rimDirection[0] +
      s.world[1] * L.rimDirection[1] +
      s.world[2] * L.rimDirection[2],
    0
  );
  const warmward = Math.max(
    s.world[0] * L.warmDirection[0] +
      s.world[1] * L.warmDirection[1] +
      s.world[2] * L.warmDirection[2],
    0
  );
  const facing = Math.max(
    s.world[0] * s.view[0] + s.world[1] * s.view[1] + s.world[2] * s.view[2],
    0
  );
  const grazing = (1 - facing) ** 4;
  // The pad's ring lights what faces down, and wraps a little way up the sides.
  const downward = Math.max(0.3 - s.world[2] * 0.7, 0);
  const rx = 2 * facing * s.world[0] - s.view[0];
  const ry = 2 * facing * s.world[1] - s.view[1];
  const rz = 2 * facing * s.world[2] - s.view[2];
  const mirrored = s.open * (0.35 + 0.65 * keyLight);
  for (const c of C) {
    const ambient =
      base[c] *
      (SHADING.ambientLow[c] +
        (SHADING.ambientHigh[c] - SHADING.ambientLow[c]) * Math.max(s.shade[2], 0));
    const key = (lit[c] - ambient) * keyLight * (0.55 + 0.45 * s.open);
    const fill = base[c] * (L.ground[c] + (L.sky[c] - L.ground[c]) * up) + ambient;
    const reflect = 0.045 + (base[c] * 1.15 - 0.045) * metal;
    const fresnel = reflect + (1 - reflect) * grazing * (1 - rough) * 0.8;
    out[c] =
      key * (1 - 0.35 * metal) * mood.key +
      fill * s.open * mood.fill +
      base[c] * L.rimColor[c] * rimward * L.rimDiffuse * s.open * mood.rim +
      L.rimColor[c] * rimward * (1 - facing) ** 3 * L.rimEdge * s.open * mood.rim +
      base[c] * L.warmColor[c] * warmward * L.warmGain * s.open * mood.warm +
      (base[c] + 0.03) * mood.under[c] * downward * (0.35 + 0.65 * s.open) +
      bay(rx, ry, rz, rough, c) * fresnel * mirrored * mood.mirror +
      (base[c] * 0.6 + 0.08) * line * L.edgeGain * s.open * (0.4 + 0.6 * keyLight) * mood.key +
      s.identity[c] *
        s.highlight *
        (L.highlightFill + L.highlightEdge * ((1 - facing) ** 2 + line * 0.5)) +
      L.flashColor[c] * s.flash;
    if (s.material === HERO.deck) {
      out[c] += deckLines(p[0], p[1], s.pixel, deck, c);
    }
    out[c] = haze(tonemapShoulder(out[c]), mood, c);
  }
  return out;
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
  float d = (length(at) - deck.y) / 0.05;
  return ${glslVec3(L.gridColor)} * (minor * 0.35 + major * 0.5)
    + ${glslVec3(L.foreColor)} * fore * 0.75 + ${glslVec3(L.portColor)} * port * 0.6
    + ${glslVec3(L.ringColor)} * exp(-d * d) * deck.z;
}
/**
 * p, n: model space. shade: the normal in shading axes. world, view: world axes.
 * mood: key, fill, rim, mirror; under: its color, then the warm lamps' gain. The caller applies the mood's haze.
 */
vec3 shadeHero(int material, float toneIn, float edge, vec3 p, vec3 n, vec3 shade, vec3 world,
               vec3 view, float pixel, float key, float open, vec3 identity, float glow,
               float highlight, float flash, vec3 deck, vec4 mood, vec4 under) {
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
    down *= 1.0 - seam * ${g(L.seamDepth)} * plates * visible;
    float ru = (fract(uv.x / ${g(L.rivetPitch)}) - 0.5) * ${g(L.rivetPitch)};
    float rivet = length(vec2(ru, dv - ${g(L.rivetInset)}));
    float head = 1.0 - smoothstep(${g(L.rivetRadius)} - pixel * 0.5, ${g(L.rivetRadius)} + pixel, rivet);
    down *= 1.0 - head * 0.35 * (1.0 - smoothstep(0.0022, 0.0045, pixel));
  }
  float dirt = valueNoise(p * vec3(5.0, 17.0, 17.0) + vec3(9.0, 0.0, 0.0)) * 0.65
    + valueNoise(p * 31.0 + vec3(0.0, 0.0, 5.0)) * 0.35;
  down *= 1.0 - ${g(L.grime)} * smoothstep(0.42, 0.8, dirt);
  float chips = FINISH_CHIP[material];
  if (chips > 0.0 && edge < ${g(L.chipReach * 1.4)}) {
    float ragged = valueNoise(p * 46.0 + vec3(3.0, 0.0, 0.0));
    float reach = ${g(L.chipReach)} * chips * ragged * ragged * 1.5;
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
  float up = world.z * 0.5 + 0.5;
  float rimward = max(dot(world, ${glslVec3(L.rimDirection)}), 0.0);
  float warmward = max(dot(world, ${glslVec3(L.warmDirection)}), 0.0);
  float facing = max(dot(world, view), 0.0);
  float away = 1.0 - facing;
  float downward = max(0.3 - world.z * 0.7, 0.0);
  float grazing = away * away * away * away;
  vec3 mirror = 2.0 * facing * world - view;
  float mirrored = open * (0.35 + 0.65 * keyLight);
  vec3 ambient = base * mix(${glslVec3(SHADING.ambientLow)}, ${glslVec3(SHADING.ambientHigh)}, max(shade.z, 0.0));
  vec3 keyed = (lit - ambient) * keyLight * (0.55 + 0.45 * open);
  vec3 fill = base * mix(${glslVec3(L.ground)}, ${glslVec3(L.sky)}, up) + ambient;
  vec3 reflectance = mix(vec3(0.045), base * 1.15, metal);
  vec3 fresnel = reflectance + (1.0 - reflectance) * grazing * (1.0 - rough) * 0.8;
  vec3 marks = material == ${HERO.deck} ? deckLines(p.xy, pixel, deck) : vec3(0.0);
  return marks + keyed * (1.0 - 0.35 * metal) * mood.x
    + fill * open * mood.y
    + base * ${glslVec3(L.rimColor)} * rimward * ${g(L.rimDiffuse)} * open * mood.z
    + ${glslVec3(L.rimColor)} * rimward * away * away * away * ${g(L.rimEdge)} * open * mood.z
    + base * ${glslVec3(L.warmColor)} * warmward * ${g(L.warmGain)} * open * under.w
    + (base + 0.03) * under.rgb * downward * (0.35 + 0.65 * open)
    + bay(mirror, rough) * fresnel * mirrored * mood.w
    + (base * 0.6 + 0.08) * line * ${g(L.edgeGain)} * open * (0.4 + 0.6 * keyLight) * mood.x
    + identity * highlight * (${g(L.highlightFill)} + ${g(L.highlightEdge)} * (away * away + line * 0.5))
    + ${glslVec3(L.flashColor)} * flash;
}`;
