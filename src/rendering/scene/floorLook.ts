/**
 * The contour floor's look, shared by the WebGL2 backend and the Canvas 2D twin.
 *
 * - The void carries a faint hypsometric tint (valleys sink to deep navy, ridges
 *   lift to a teal grey), a hillshade lit by the objects' key light (slopes
 *   facing it brighten with a cool rim, the far sides sink) and a world-fixed
 *   nebula haze. All of it is baked once per terrain patch from the heights the
 *   patch was marched from, so the floor costs no extra terrain sampling and pans
 *   with the world (no parallax).
 * - Contour ink climbs from deep blue in valleys to pale teal on ridges; every
 *   fifth (index) line is half again as heavy, and a faint glowless hairline runs
 *   halfway between each pair of levels. Widths are CSS pixels, so lines stay
 *   crisp at every zoom and device pixel ratio.
 * - The ink is dim until something lights it: ships, rocks and hearths are floor
 *   lights that lift nearby lines toward full in their own color, pool a soft
 *   ground glow and cast a contact shadow (`FLOOR_LIGHT`).
 * - Contour lock lights the ridden level in the pilot's color around the ship
 *   on the frame the lock lands, sends a pulse running out along the rail, and
 *   fades over a short release when the lock lets go.
 */

import { TERRAIN } from '../../../shared/terrainConfig';
import { PALETTE } from '../../constants';
import type { TerrainHeights } from '../../physics/terrain/terrainSession';
import { glslFloat, glslVec3, hexToRgb, type Rgb, SHADOW_DIRECTION } from './shading';

/** Every 5th contour level is an index line, half again as heavy as the rest. */
const CONTOUR_INDEX_EVERY = 5;

const FLOOR = {
  /** Deepest valley and highest ridge tints of the void. */
  deep: [0.006, 0.012, 0.05] as Rgb,
  high: [0.05, 0.088, 0.112] as Rgb,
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
  /** Valley and ridge ink: deep steel blue climbing to a pale teal. */
  low: [0.16, 0.27, 0.52] as Rgb,
  high: [0.42, 0.66, 0.8] as Rgb,
  /**
   * Ordinary (lockable) line in full light: alpha, core half width and glow
   * radius (CSS px). Away from every floor light a line shows only
   * `FLOOR_LIGHT.ambient` of this, so the floor stays two value steps under the actors.
   */
  alpha: 0.5,
  halfWidth: 0.45,
  glow: 2.2,
  /** Index line: every fifth level, half again as heavy as an ordinary line. */
  indexAlpha: 0.78,
  indexHalfWidth: 0.68,
  indexGlow: 3.6,
  indexWhiteMix: 0.1,
  /** Hairline halfway between two levels: a faint, glowless thread that is never caught. */
  hairAlpha: 0.2,
  hairHalfWidth: 0.34,
  /** Glow strength relative to the core, for contour lines only. */
  glowAlpha: 0.26,
} as const;

/**
 * Floor lights: every ship, rock and hearth lights the floor around it. A light
 * lifts the contour ink inside its reach from `ambient` toward full, turns it
 * toward the light's color, pools a soft ground glow in that color on the void,
 * and a body's contact shadow darkens floor and ink right under it. Both
 * backends evaluate the same falloff from the same rows.
 */
export const FLOOR_LIGHT = {
  /** Lights one frame carries; when full, a stronger light replaces the weakest. */
  capacity: 16,
  /** Contour ink brightness with no light near it, as a share of its lit look. */
  ambient: 0.3,
  /** The most light can lift a line, as a share of its lit look. */
  maxGain: 1.4,
  /** How far a fully lit line turns toward the light's color. */
  tint: 0.6,
  /** Ground glow on the void, per unit of light intensity, and how much tighter it falls off. */
  groundGlow: 0.2,
  /** Contact shadow: how dark the floor and its ink get right under a body. */
  shadow: 0.78,
  /**
   * Light sources. Reach is world units (a hull or rock reach also grows with
   * its radius); shadow is the contact shadow's radius in body radii.
   */
  localShip: { reach: 300, intensity: 0.7, shadow: 2.6 },
  /**
   * Ship pools are sized for a view whose short side spans this many world
   * units (a desktop window); a narrower view (a phone) shrinks them in
   * proportion, down to `minPoolShare`, so the pool stays a pool, not the screen.
   */
  poolView: 900,
  minPoolShare: 0.5,
  crewShip: { reach: 250, intensity: 1, shadow: 2.4 },
  rock: { reach: 90, reachPerRadius: 2.6, intensity: 0.85, shadow: 1.4 },
  hearth: { reach: 220, reachPerRadius: 1.6, intensity: 0.95 },
  /** A streamline wake lights the contours it passes: reach and intensity at full ride. */
  wake: { reach: 130, intensity: 0.55 },
} as const;

/** x, y, reach, intensity | r, g, b, contact shadow radius (0: none). */
export const FLOOR_LIGHT_ROW = 8;

export interface FloorLightSample {
  /** Summed light (0 when nothing is near). */
  gain: number;
  /** Light color weighted by its contribution. */
  tint: Rgb;
  /** Ground glow color to add to the void. */
  ground: Rgb;
  /** 0..1 contact shadow. */
  shade: number;
}

/**
 * The floor light at a world point from `count` rows of `lights`. A light
 * falls off as (1 - d²/R²)² on the ink and as its square on the ground glow.
 */
export function floorLightAt(
  lights: Float32Array,
  count: number,
  x: number,
  y: number,
  out: FloorLightSample
): FloorLightSample {
  out.gain = 0;
  out.shade = 0;
  for (let c = 0; c < 3; c++) {
    out.tint[c] = 0;
    out.ground[c] = 0;
  }
  for (let i = 0; i < count; i++) {
    const o = i * FLOOR_LIGHT_ROW;
    const dx = x - (lights[o] as number);
    const dy = y - (lights[o + 1] as number);
    const d2 = dx * dx + dy * dy;
    const reach = lights[o + 2] as number;
    const t = Math.max(0, 1 - d2 / (reach * reach));
    const f = t * t * (lights[o + 3] as number);
    out.gain += f;
    for (let c = 0; c < 3; c++) {
      const color = lights[o + 4 + c] as number;
      out.tint[c] = (out.tint[c] as number) + color * f;
      out.ground[c] = (out.ground[c] as number) + color * f * t * t * FLOOR_LIGHT.groundGlow;
    }
    const shadow = lights[o + 7] as number;
    if (shadow > 0) {
      const s = Math.max(0, 1 - d2 / (shadow * shadow));
      out.shade = Math.max(out.shade, s * s);
    }
  }
  return out;
}

/**
 * Light the ink of one contour line point: the same arithmetic as the GL line
 * shader's `litInk` with its contact shadow applied. (The twin paints the
 * contact shadows over the lock afterwards, as the shader applies it after
 * the lock.) Writes into `out`, starting from the line's own ink.
 */
export function litInk(
  ink: Readonly<ContourInkStyle>,
  light: Readonly<FloorLightSample>,
  out: ContourInkStyle
): ContourInkStyle {
  const lift =
    Math.min(FLOOR_LIGHT.maxGain, FLOOR_LIGHT.ambient + light.gain) *
    (1 - FLOOR_LIGHT.shadow * light.shade);
  const turn = light.gain > 1e-4 ? Math.min(1, light.gain) * FLOOR_LIGHT.tint : 0;
  for (let c = 0; c < 3; c++) {
    const base = ink.color[c] as number;
    const toward = turn > 0 ? (light.tint[c] as number) / light.gain : base;
    out.color[c] = base + (toward - base) * turn;
  }
  out.alpha = ink.alpha * lift;
  out.halfWidth = ink.halfWidth;
  out.glow = ink.glow;
  return out;
}

/** GLSL twin of `floorLightAt` and `litInk`; `u_lights` holds two vec4 per light. */
export const FLOOR_LIGHT_GLSL = `
uniform vec4 u_lights[${FLOOR_LIGHT.capacity * 2}];
uniform int u_lightCount;
void floorLight(vec2 world, out float gain, out vec3 tint, out vec3 ground, out float shade) {
  gain = 0.0;
  tint = vec3(0.0);
  ground = vec3(0.0);
  shade = 0.0;
  for (int i = 0; i < ${FLOOR_LIGHT.capacity}; i++) {
    if (i >= u_lightCount) { break; }
    vec4 a = u_lights[i * 2];
    vec4 b = u_lights[i * 2 + 1];
    vec2 d = world - a.xy;
    float d2 = dot(d, d);
    float t = max(0.0, 1.0 - d2 / (a.z * a.z));
    float f = t * t * a.w;
    gain += f;
    tint += b.rgb * f;
    ground += b.rgb * f * t * t * ${glslFloat(FLOOR_LIGHT.groundGlow)};
    if (b.w > 0.0) {
      float s = max(0.0, 1.0 - d2 / (b.w * b.w));
      shade = max(shade, s * s);
    }
  }
}
// Lifts and tints the ink; returns how much the contact shadow keeps (1: none), which the
// caller applies after the lock, so a hull sits in a dark pocket even on its own lit rail.
float litInk(vec2 world, inout vec3 color, inout float alpha) {
  float gain;
  vec3 tint;
  vec3 ground;
  float shade;
  floorLight(world, gain, tint, ground, shade);
  float lift = min(${glslFloat(FLOOR_LIGHT.maxGain)}, ${glslFloat(FLOOR_LIGHT.ambient)} + gain);
  if (gain > 1e-4) {
    color = mix(color, tint / gain, min(1.0, gain) * ${glslFloat(FLOOR_LIGHT.tint)});
  }
  alpha *= lift;
  return 1.0 - ${glslFloat(FLOOR_LIGHT.shadow)} * shade;
}`;

/**
 * GL contour rows carry their level and rail in one float, `rail × stride +
 * level`, so the lock lights only the connected line the ship rides, not every
 * line of the same height. Levels stay well inside ±stride / 2.
 */
const CONTOUR_RAIL_STRIDE = 1024;

export function contourRowKey(level: number, rail: number | undefined): number {
  return (rail ?? 0) * CONTOUR_RAIL_STRIDE + level;
}

/** GLSL: split a contour row key into (level, rail). */
export const CONTOUR_RAIL_GLSL = `
vec2 contourRowLevelRail(float key) {
  float rail = floor((key + ${glslFloat(CONTOUR_RAIL_STRIDE / 2)}) / ${glslFloat(CONTOUR_RAIL_STRIDE)});
  return vec2(key - rail * ${glslFloat(CONTOUR_RAIL_STRIDE)}, rail);
}`;

export const CONTOUR_LOCK_LOOK = {
  /** World radius (gaussian) over which a lock lights the ridden level. */
  radius: 320,
  /**
   * A tighter hot spot right under the ship: world radius and extra lock
   * strength. Kept low so the hull's silhouette and rim stay on top of the rail.
   */
  hotRadius: 110,
  hotGain: 0.2,
  /** How far the lit line turns to the pilot's color, and how opaque it gets. */
  colorMix: 1,
  opacity: 0.95,
  /** Extra core half width (CSS px), glow radius factor and glow strength factor at full lock. */
  widen: 0.85,
  glowGrowth: 1.6,
  glowGain: 1.8,
  /** Above full lock (the pulse riding over the lit rail) the core runs toward white. */
  hotWhite: 0.3,
  /** A capture in reach breathes at this strength and rate. */
  candidate: 0.34,
  candidateSwing: 0.1,
  candidateHz: 1.1,
  /** Engage pulse: seconds, world reach, band half width and peak strength. */
  pulseSeconds: 0.38,
  pulseReach: 1100,
  pulseBand: 44,
  pulseGain: 1.1,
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
