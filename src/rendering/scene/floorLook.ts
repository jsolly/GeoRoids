/**
 * The contour floor's look, shared by the WebGL2 backend and the Canvas 2D twin.
 *
 * - The void carries a faint hypsometric tint (valleys sink toward black, ridges
 *   lift toward night blue), a hillshade lit by the objects' key light (slopes
 *   facing it brighten with a cool rim, the far sides sink) and a world-fixed
 *   nebula haze. All of it is baked once per terrain patch from the heights the
 *   patch was marched from, so the floor costs no extra terrain sampling and pans
 *   with the world (no parallax).
 * - Contour ink climbs from deep blue in valleys to cyan-white on ridges; every
 *   third (index) line is wider, brighter and glows further, and a faint glowless
 *   hairline runs halfway between each pair of levels. Widths are CSS pixels, so
 *   lines stay crisp at every zoom and device pixel ratio.
 * - Contour lock lights the ridden level in the pilot's color around the ship
 *   on the frame the lock lands, sends a pulse running out along the rail, and
 *   fades over a short release when the lock lets go.
 */

import { TERRAIN } from '../../../shared/terrainConfig';
import { PALETTE } from '../../constants';
import type { TerrainHeights } from '../../physics/terrain/terrainSession';
import { glslFloat, glslVec3, hexToRgb, type Rgb, SHADOW_DIRECTION } from './shading';

/** Every 3rd contour level is an index line, stronger than the rest. */
const CONTOUR_INDEX_EVERY = 3;

const FLOOR = {
  /** Deepest valley and highest ridge tints of the void. */
  deep: [0.004, 0.01, 0.058] as Rgb,
  high: [0.03, 0.075, 0.165] as Rgb,
  /** Height at which the tint is ~76% of the way from the middle to an extreme. */
  elevationScale: 0.32,
  /** Nebula haze: world size of its largest wisps, coverage threshold and peak strength. */
  nebulaScale: 2600,
  nebulaFrom: 0.42,
  nebulaTo: 0.8,
  nebulaStrength: 0.3,
  /** World size over which the haze drifts between its two hues. */
  nebulaHueScale: 7000,
  nebulaCool: [0.18, 0.3, 0.75] as Rgb,
  nebulaWarm: [0.42, 0.2, 0.68] as Rgb,
  /**
   * Hillshade: the slope under each sample, lit by the same key light that casts
   * the objects' drop shadows. A slope this steep (height per world unit, along
   * the light) is ~76% of the way to fully lit or fully shaded.
   */
  shadeSlope: 0.0011,
  /** How far a fully lit slope brightens (and a fully shaded one darkens) the void. */
  shadeGain: 0.45,
  /** The cool rim a lit slope picks up on top of that. */
  shadeRim: [0.004, 0.012, 0.032] as Rgb,
} as const;

export const CONTOUR_INK = {
  /** Valley and ridge ink: steel blue climbing to pale ice. */
  low: [0.2, 0.31, 0.62] as Rgb,
  high: [0.55, 0.74, 0.95] as Rgb,
  /** Ordinary (lockable) line: alpha, core half width and glow radius (CSS px). */
  alpha: 0.46,
  halfWidth: 0.5,
  glow: 2.4,
  /** Index line: every third level, the strongest rail on the floor. */
  indexAlpha: 0.84,
  indexHalfWidth: 0.75,
  indexGlow: 5,
  indexWhiteMix: 0.16,
  /** Hairline halfway between two levels: a faint, glowless thread that is never caught. */
  hairAlpha: 0.2,
  hairHalfWidth: 0.4,
  /** Glow strength relative to the core, for contour lines only. */
  glowAlpha: 0.26,
} as const;

export const CONTOUR_LOCK_LOOK = {
  /** World radius (gaussian) over which a lock lights the ridden level. */
  radius: 320,
  /** A tighter hot spot right under the ship: world radius and extra lock strength. */
  hotRadius: 110,
  hotGain: 0.6,
  /** How far the lit line turns to the pilot's color, and how opaque it gets. */
  colorMix: 1,
  opacity: 0.95,
  /** Extra core half width (CSS px), glow radius factor and glow strength factor at full lock. */
  widen: 0.85,
  glowGrowth: 1.6,
  glowGain: 2.4,
  /** Above full lock (the pulse riding over the lit rail) the core runs toward white. */
  hotWhite: 0.55,
  /** A capture in reach breathes at this strength and rate. */
  candidate: 0.34,
  candidateSwing: 0.1,
  candidateHz: 1.1,
  /** Engage pulse: seconds, world reach, band half width and peak strength. */
  pulseSeconds: 0.5,
  pulseReach: 1100,
  pulseBand: 54,
  pulseGain: 1,
  /** A released lock fades over this long instead of snapping off. */
  releaseSeconds: 0.24,
} as const;

/**
 * The lit look of a contour line at lock strength `lock` (0 off, 1 full, above
 * 1 where the pulse rides over the lit rail), shared by both backends. It
 * writes into `out`, starting from the line's own ink.
 */
export function lockedInk(
  ink: Readonly<ContourInkStyle>,
  lock: number,
  focusColor: Readonly<Rgb>,
  out: ContourInkStyle
): ContourInkStyle {
  const look = CONTOUR_LOCK_LOOK;
  const lit = Math.min(1, lock);
  const hot = Math.min(1, Math.max(0, lock - 1)) * look.hotWhite;
  for (let c = 0; c < 3; c++) {
    const base = ink.color[c] as number;
    const toward = base + ((focusColor[c] as number) - base) * lit * look.colorMix;
    out.color[c] = toward + (1 - toward) * hot;
  }
  out.alpha = ink.alpha + (look.opacity - ink.alpha) * lit;
  out.halfWidth = ink.halfWidth + look.widen * lock;
  out.glow = ink.glow * (1 + look.glowGrowth * lock);
  return out;
}

/** 0 in the deepest valleys, 1 on the highest ridges, 0.5 at sea level. */
function elevationTone(height: number): number {
  return 0.5 + 0.5 * Math.tanh(height / FLOOR.elevationScale);
}

export interface ContourInkStyle {
  color: Rgb;
  alpha: number;
  /** CSS px. */
  halfWidth: number;
  /** CSS px. */
  glow: number;
}

/**
 * The ink of contour level `index`: elevation picks the hue, index lines are
 * stronger, and a half-integer index is a hairline between two levels.
 */
export function contourInk(index: number, out: ContourInkStyle): ContourInkStyle {
  const tone = elevationTone(index * TERRAIN.CONTOUR_INTERVAL);
  if (!Number.isInteger(index)) {
    for (let c = 0; c < 3; c++) {
      const low = CONTOUR_INK.low[c] as number;
      out.color[c] = low + ((CONTOUR_INK.high[c] as number) - low) * tone;
    }
    out.alpha = CONTOUR_INK.hairAlpha;
    out.halfWidth = CONTOUR_INK.hairHalfWidth;
    out.glow = 0;
    return out;
  }
  const major = index % CONTOUR_INDEX_EVERY === 0;
  const white = major ? CONTOUR_INK.indexWhiteMix : 0;
  for (let c = 0; c < 3; c++) {
    const low = CONTOUR_INK.low[c] as number;
    const high = CONTOUR_INK.high[c] as number;
    const hue = low + (high - low) * tone;
    out.color[c] = hue + (1 - hue) * white;
  }
  out.alpha = major ? CONTOUR_INK.indexAlpha : CONTOUR_INK.alpha;
  out.halfWidth = major ? CONTOUR_INK.indexHalfWidth : CONTOUR_INK.halfWidth;
  out.glow = major ? CONTOUR_INK.indexGlow : CONTOUR_INK.glow;
  return out;
}

function hash2(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + seed) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Wispy haze density 0..1 at a world point: three octaves, folded into ridges. */
function nebulaDensity(x: number, y: number): number {
  const u = x / FLOOR.nebulaScale;
  const v = y / FLOOR.nebulaScale;
  const n =
    valueNoise(u, v, 0x51ed) * 0.55 +
    valueNoise(u * 2.3 + 17.1, v * 2.3 - 4.7, 0x2a9b) * 0.3 +
    valueNoise(u * 5.1 - 9.3, v * 5.1 + 3.9, 0x7c13) * 0.15;
  const t = Math.min(1, Math.max(0, (n - FLOOR.nebulaFrom) / (FLOOR.nebulaTo - FLOOR.nebulaFrom)));
  return smooth(t);
}

/**
 * The floor color under a world point of the given height, whose slope rises by
 * `along` height units per world unit in the direction the key light shines.
 */
function floorColor(height: number, along: number, x: number, y: number, out: Rgb): Rgb {
  const tone = elevationTone(height);
  const haze = nebulaDensity(x, y) * FLOOR.nebulaStrength;
  const hue = valueNoise(x / FLOOR.nebulaHueScale, y / FLOOR.nebulaHueScale, 0x0b5e);
  // A slope rising away from the light faces it.
  const shade = Math.tanh(along / FLOOR.shadeSlope);
  const lift = 1 + FLOOR.shadeGain * shade;
  const rim = Math.max(0, shade);
  for (let c = 0; c < 3; c++) {
    const deep = FLOOR.deep[c] as number;
    const high = FLOOR.high[c] as number;
    const cool = FLOOR.nebulaCool[c] as number;
    const warm = FLOOR.nebulaWarm[c] as number;
    const ground = (deep + (high - deep) * tone) * lift + rim * (FLOOR.shadeRim[c] as number);
    out[c] = ground + haze * (cool + (warm - cool) * hue);
  }
  return out;
}

/**
 * Star dust: a faint, world-fixed (parallax-free) sprinkle of stars under the
 * contours. One cell of the world lattice holds at most one star; a hash of the
 * cell picks whether it does, where, how bright and how warm. The GL composite
 * evaluates it per pixel and the 2D twin per visible cell, from the same hash,
 * so the sky costs no per-frame state and is identical on every client.
 */
export const STAR_DUST = {
  /** World units per lattice cell. */
  cell: 54,
  /** Share of cells that hold a star. */
  presence: 0.4,
  /** Star centres keep this share of their cell clear of its edges. */
  margin: 0.18,
  /** Core radius range (CSS px): brighter stars are larger. */
  minRadius: 0.5,
  maxRadius: 1.25,
  /** Brightness spans this range, cubed toward faint so bright stars are rare. */
  minBrightness: 0.1,
  maxBrightness: 0.8,
  /** Share of stars with a warm tint, and the two tints. */
  warmShare: 0.18,
  cool: hexToRgb(PALETTE.STARS),
  warm: [1, 0.88, 0.74] as Rgb,
  /** Soft halo strength relative to the core. */
  halo: 0.22,
  /** Hash seeds for presence, position, brightness and tint. */
  seeds: [0x2f6b, 0x11c9, 0x5ad3, 0x7e41, 0x3b97],
} as const;

export interface DustStar {
  x: number;
  y: number;
  /** CSS px. */
  radius: number;
  brightness: number;
  warm: boolean;
}

/** The star of lattice cell (`cellX`, `cellY`), written to `out`, or false when the cell is empty. */
export function dustStarAt(cellX: number, cellY: number, out: DustStar): boolean {
  const dust = STAR_DUST;
  const [present, seedX, seedY, seedBright, seedTint] = dust.seeds;
  if (hash2(cellX, cellY, present) >= dust.presence) {
    return false;
  }
  const span = 1 - 2 * dust.margin;
  out.x = (cellX + dust.margin + span * hash2(cellX, cellY, seedX)) * dust.cell;
  out.y = (cellY + dust.margin + span * hash2(cellX, cellY, seedY)) * dust.cell;
  const u = hash2(cellX, cellY, seedBright);
  out.brightness = dust.minBrightness + (dust.maxBrightness - dust.minBrightness) * u * u * u;
  out.radius = dust.minRadius + (dust.maxRadius - dust.minRadius) * u;
  out.warm = hash2(cellX, cellY, seedTint) < dust.warmShare;
  return true;
}

/** GLSL twin of `dustStarAt`: the dust light at a world point. */
export const STAR_DUST_GLSL = `
float dustHash(ivec2 c, uint seed) {
  uint h = uint(c.x) * 374761393u + uint(c.y) * 668265263u + seed;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return float(h ^ (h >> 16u)) / 4294967296.0;
}
// world point, world units per device pixel, world units per CSS pixel.
vec3 starDust(vec2 world, float worldPerPixel, float worldPerCss) {
  ivec2 c = ivec2(floor(world / ${glslFloat(STAR_DUST.cell)}));
  if (dustHash(c, ${STAR_DUST.seeds[0]}u) >= ${glslFloat(STAR_DUST.presence)}) {
    return vec3(0.0);
  }
  float span = ${glslFloat(1 - 2 * STAR_DUST.margin)};
  vec2 centre = (vec2(c) + ${glslFloat(STAR_DUST.margin)}
    + span * vec2(dustHash(c, ${STAR_DUST.seeds[1]}u), dustHash(c, ${STAR_DUST.seeds[2]}u)))
    * ${glslFloat(STAR_DUST.cell)};
  float u = dustHash(c, ${STAR_DUST.seeds[3]}u);
  float brightness = ${glslFloat(STAR_DUST.minBrightness)}
    + ${glslFloat(STAR_DUST.maxBrightness - STAR_DUST.minBrightness)} * u * u * u;
  float radius = (${glslFloat(STAR_DUST.minRadius)}
    + ${glslFloat(STAR_DUST.maxRadius - STAR_DUST.minRadius)} * u) * worldPerCss / worldPerPixel;
  float d = length(world - centre) / worldPerPixel;
  float core = 1.0 - smoothstep(radius - 0.5, radius + 0.5, d);
  core *= min(1.0, radius * 2.0);
  float halo = exp(-(d * d) / (4.0 * radius * radius + 1.0)) * ${glslFloat(STAR_DUST.halo)};
  vec3 tint = dustHash(c, ${STAR_DUST.seeds[4]}u) < ${glslFloat(STAR_DUST.warmShare)}
    ? ${glslVec3(STAR_DUST.warm)} : ${glslVec3(STAR_DUST.cool)};
  return tint * (core + halo) * brightness;
}`;

/** The floor of one terrain patch: one RGBA8 color per height sample, on the same lattice. */
export interface FloorTint {
  readonly colors: Uint8Array;
  readonly dim: number;
  readonly originX: number;
  readonly originY: number;
  readonly cell: number;
}

const tints = new WeakMap<TerrainHeights, FloorTint>();
const scratch: Rgb = [0, 0, 0];

/** The baked floor of a patch, computed once per patch and reused while it stays current. */
export function floorTintFor(terrain: TerrainHeights): FloorTint {
  const cached = tints.get(terrain);
  if (cached) {
    return cached;
  }
  const { dim, originX, originY, cell, heights } = terrain;
  if (heights.length !== dim * dim) {
    throw new Error(`Floor tint needs ${dim * dim} heights, got ${heights.length}`);
  }
  const colors = new Uint8Array(dim * dim * 4);
  const [lightX, lightY] = SHADOW_DIRECTION;
  for (let j = 0; j < dim; j++) {
    const y = originY + j * cell;
    const up = Math.max(0, j - 1) * dim;
    const down = Math.min(dim - 1, j + 1) * dim;
    for (let i = 0; i < dim; i++) {
      const k = j * dim + i;
      const left = j * dim + Math.max(0, i - 1);
      const right = j * dim + Math.min(dim - 1, i + 1);
      const slopeX =
        ((heights[right] as number) - (heights[left] as number)) /
        (((right % dim) - (left % dim)) * cell);
      const slopeY =
        ((heights[down + i] as number) - (heights[up + i] as number)) /
        ((down / dim - up / dim) * cell);
      const along = slopeX * lightX + slopeY * lightY;
      floorColor(heights[k] as number, along, originX + i * cell, y, scratch);
      colors[k * 4] = Math.round(Math.min(1, scratch[0]) * 255);
      colors[k * 4 + 1] = Math.round(Math.min(1, scratch[1]) * 255);
      colors[k * 4 + 2] = Math.round(Math.min(1, scratch[2]) * 255);
      colors[k * 4 + 3] = 255;
    }
  }
  const tint: FloorTint = { colors, dim, originX, originY, cell };
  tints.set(terrain, tint);
  return tint;
}

/**
 * Shared GLSL for the contour lock's light on one line fragment: the lock
 * strength at a world point, then the same `lockedInk` the 2D twin applies.
 */
export const CONTOUR_LOCK_GLSL = `
float contourLock(vec2 world, vec4 focus, vec2 pulse) {
  vec2 f = world - focus.xy;
  float r2 = dot(f, f);
  float lock = (exp(-r2 / ${glslFloat(CONTOUR_LOCK_LOOK.radius * CONTOUR_LOCK_LOOK.radius)})
    + exp(-r2 / ${glslFloat(CONTOUR_LOCK_LOOK.hotRadius * CONTOUR_LOCK_LOOK.hotRadius)})
    * ${glslFloat(CONTOUR_LOCK_LOOK.hotGain)}) * focus.z;
  if (pulse.y > 0.0) {
    float band = (sqrt(r2) - pulse.x) / ${glslFloat(CONTOUR_LOCK_LOOK.pulseBand)};
    lock += exp(-band * band) * pulse.y;
  }
  return lock;
}
// color, alpha, half width (CSS px), glow radius (CSS px); returns the glow strength factor.
float lockedInk(float lock, vec3 focusColor, inout vec3 color, inout float alpha,
    inout float halfWidth, inout float glow) {
  float lit = min(1.0, lock);
  float hot = clamp(lock - 1.0, 0.0, 1.0) * ${glslFloat(CONTOUR_LOCK_LOOK.hotWhite)};
  color = mix(color, focusColor, lit * ${glslFloat(CONTOUR_LOCK_LOOK.colorMix)});
  color = mix(color, vec3(1.0), hot);
  alpha = mix(alpha, ${glslFloat(CONTOUR_LOCK_LOOK.opacity)}, lit);
  halfWidth += ${glslFloat(CONTOUR_LOCK_LOOK.widen)} * lock;
  glow *= 1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGrowth)} * lock;
  return 1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGain - 1)} * lit;
}`;
