import { PASSAGES, passageStrength } from './passages';
import { TERRAIN } from './terrainConfig';

interface Landmark {
  x: number;
  y: number;
  amp: number;
  sigma: number;
}

export interface Heightfield {
  seed: number;
  cx: number;
  cy: number;
  radius: number;
  landmarks: Landmark[];
  /** Control heights already computed (see `controlHeight`). */
  controls: ControlCache;
}

/**
 * A direct-mapped cache of the surface's control heights, so sampling near a pilot
 * never repeats the noise. It is bounded: a slot covers one lattice point in every
 * `CONTROL_CACHE_SIDE` lattice points each way, whatever the size of the world.
 */
interface ControlCache {
  keys: Float64Array;
  heights: Float64Array;
}

/** The terrain surface at one point: its height and its exact slope (height per world unit). */
export interface SurfaceSample {
  height: number;
  slopeX: number;
  slopeY: number;
}

/** A point to sample in place. */
export interface SurfacePoint extends SurfaceSample {
  x: number;
  y: number;
}

interface HeightfieldBounds {
  cx?: number;
  cy?: number;
  radius: number;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + (seed | 0);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function latticeNoise(ix: number, iy: number, fx: number, fy: number, seed: number): number {
  const v00 = hash2(ix, iy, seed);
  const v10 = hash2(ix + 1, iy, seed);
  const v01 = hash2(ix, iy + 1, seed);
  const v11 = hash2(ix + 1, iy + 1, seed);
  return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy) * 2 - 1;
}

interface NoiseOctave {
  amplitude: number;
  frequency: number;
  seedOffset: number;
}

function noiseOctaves(): {
  octaves: NoiseOctave[];
  normalization: number;
} {
  const octaves: NoiseOctave[] = [];
  let amplitude = 1;
  let frequency = 1;
  let normalization = 0;
  for (let i = 0; i < TERRAIN.OCTAVES; i++) {
    octaves.push({ amplitude, frequency, seedOffset: i * 1013 });
    normalization += amplitude;
    amplitude *= TERRAIN.PERSISTENCE;
    frequency *= TERRAIN.LACUNARITY;
  }
  return { octaves, normalization };
}

const NOISE = noiseOctaves();

/** Lattice points per side of the control cache; a power of two. */
const CONTROL_CACHE_SIDE = 128;
/** Packs a lattice column and row into one exact number. */
const CONTROL_KEY_SPAN = 2 ** 24;

function fbm(x: number, y: number, seed: number): number {
  let sum = 0;
  for (const octave of NOISE.octaves) {
    const nx = x * octave.frequency;
    const ny = y * octave.frequency;
    const ix = Math.floor(nx);
    const iy = Math.floor(ny);
    sum +=
      octave.amplitude *
      latticeNoise(ix, iy, fade(nx - ix), fade(ny - iy), seed + octave.seedOffset);
  }
  return NOISE.normalization > 0 ? sum / NOISE.normalization : 0;
}

function buildLandmarks(seed: number, radius: number): Landmark[] {
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const landmarks: Landmark[] = [];
  const span = TERRAIN.LANDMARK_MAX_RADIUS - TERRAIN.LANDMARK_MIN_RADIUS;
  const sigmaSpan = TERRAIN.LANDMARK_SIGMA_MAX - TERRAIN.LANDMARK_SIGMA_MIN;
  for (let i = 0; i < TERRAIN.LANDMARK_COUNT; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = (TERRAIN.LANDMARK_MIN_RADIUS + rng() * span) * radius;
    landmarks.push({
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      amp: (rng() * 2 - 1) * TERRAIN.LANDMARK_AMP,
      sigma: TERRAIN.LANDMARK_SIGMA_MIN + rng() * sigmaSpan,
    });
  }
  return landmarks;
}

export function createHeightfield(seed: number, bounds: HeightfieldBounds): Heightfield {
  return {
    seed,
    cx: bounds.cx ?? 0,
    cy: bounds.cy ?? 0,
    radius: bounds.radius,
    landmarks: buildLandmarks(seed, bounds.radius),
    controls: {
      keys: new Float64Array(CONTROL_CACHE_SIDE * CONTROL_CACHE_SIDE).fill(Number.NaN),
      heights: new Float64Array(CONTROL_CACHE_SIDE * CONTROL_CACHE_SIDE),
    },
  };
}

/**
 * The shaping noise under the surface: scrolling hills, landmarks and passages, before the
 * surface smooths them. The origin has zero gradient so spawn keeps ordinary cruise;
 * landmarks sit in the mid-ring.
 */
function shapingHeight(field: Heightfield, lx: number, ly: number): number {
  const r2 = lx * lx + ly * ly;
  if (r2 > field.radius * field.radius) {
    return 0;
  }
  let h = fbm(lx / TERRAIN.FEATURE_SCALE, ly / TERRAIN.FEATURE_SCALE, field.seed);
  for (const landmark of field.landmarks) {
    const dx = lx - landmark.x;
    const dy = ly - landmark.y;
    const q = (dx * dx + dy * dy) / (2 * landmark.sigma * landmark.sigma);
    if (q < 12) {
      h += landmark.amp * Math.exp(-q);
    }
  }
  const flatten = 1 - Math.exp(-r2 / (2 * TERRAIN.FLATTEN_SIGMA * TERRAIN.FLATTEN_SIGMA));
  const rim = Math.min(1, Math.max(0, (field.radius - Math.sqrt(r2)) / TERRAIN.RIM_FADE_WIDTH));
  const passages = passageStrength(field, lx + field.cx, ly + field.cy);
  const cut = 1 - (1 - PASSAGES.RELIEF_RETAINED) * passages;
  return h * flatten * fade(rim) * cut;
}

/**
 * The control height at lattice point (`column`, `row`), which sits at
 * (cx + column × SURFACE_CELL, cy + row × SURFACE_CELL). The terrain surface is the uniform
 * cubic B-spline over these heights, everywhere: the ship's rail, the marched contours and
 * the shaded relief all evaluate it, so they can never disagree about where a level runs.
 */
export function controlHeight(field: Heightfield, column: number, row: number): number {
  const { keys, heights } = field.controls;
  const mask = CONTROL_CACHE_SIDE - 1;
  const slot = (row & mask) * CONTROL_CACHE_SIDE + (column & mask);
  const key = row * CONTROL_KEY_SPAN + column;
  if (keys[slot] !== key) {
    keys[slot] = key;
    heights[slot] = shapingHeight(field, column * TERRAIN.SURFACE_CELL, row * TERRAIN.SURFACE_CELL);
  }
  return heights[slot] as number;
}

/** The four cubic B-spline weights at share `t` of a cell, from `at` on. */
export function splineWeights(t: number, out: Float64Array, at: number): void {
  const t2 = t * t;
  const t3 = t2 * t;
  out[at] = (1 - 3 * t + 3 * t2 - t3) / 6;
  out[at + 1] = (4 - 6 * t2 + 3 * t3) / 6;
  out[at + 2] = (1 + 3 * t + 3 * t2 - 3 * t3) / 6;
  out[at + 3] = t3 / 6;
}

/** The derivatives of `splineWeights` by `t`. */
export function splineSlopes(t: number, out: Float64Array): void {
  const t2 = t * t;
  out[0] = (-1 + 2 * t - t2) / 2;
  out[1] = (-4 * t + 3 * t2) / 2;
  out[2] = (1 + 2 * t - 3 * t2) / 2;
  out[3] = t2 / 2;
}

const weightX = new Float64Array(4);
const weightY = new Float64Array(4);
const slopeX = new Float64Array(4);
const slopeY = new Float64Array(4);

/**
 * The surface at shares `s` and `t` of a lattice cell, blended from the 4 × 4 control heights
 * round it: rows of `controls` from `at` on, `stride` apart.
 */
function blend(
  controls: Float64Array,
  at: number,
  stride: number,
  s: number,
  t: number,
  out: SurfaceSample
): void {
  splineWeights(s, weightX, 0);
  splineWeights(t, weightY, 0);
  splineSlopes(s, slopeX);
  splineSlopes(t, slopeY);
  const w0 = weightX[0] as number;
  const w1 = weightX[1] as number;
  const w2 = weightX[2] as number;
  const w3 = weightX[3] as number;
  const s0 = slopeX[0] as number;
  const s1 = slopeX[1] as number;
  const s2 = slopeX[2] as number;
  const s3 = slopeX[3] as number;
  let height = 0;
  let gx = 0;
  let gy = 0;
  for (let j = 0; j < 4; j++) {
    const c0 = controls[at + j * stride] as number;
    const c1 = controls[at + j * stride + 1] as number;
    const c2 = controls[at + j * stride + 2] as number;
    const c3 = controls[at + j * stride + 3] as number;
    const along = w0 * c0 + w1 * c1 + w2 * c2 + w3 * c3;
    const rise = s0 * c0 + s1 * c1 + s2 * c2 + s3 * c3;
    height += (weightY[j] as number) * along;
    gx += (weightY[j] as number) * rise;
    gy += (slopeY[j] as number) * along;
  }
  out.height = height;
  out.slopeX = gx / TERRAIN.SURFACE_CELL;
  out.slopeY = gy / TERRAIN.SURFACE_CELL;
}

/** The control heights round the point `sampleSurface` was asked for. */
const around = new Float64Array(16);

/** The terrain surface at a world point: height and exact slope, flat beyond the field. */
export function sampleSurface(
  field: Heightfield,
  x: number,
  y: number,
  out: SurfaceSample
): SurfaceSample {
  const lx = x - field.cx;
  const ly = y - field.cy;
  if (!(lx * lx + ly * ly < field.radius * field.radius)) {
    out.height = 0;
    out.slopeX = 0;
    out.slopeY = 0;
    return out;
  }
  const u = lx / TERRAIN.SURFACE_CELL;
  const v = ly / TERRAIN.SURFACE_CELL;
  const column = Math.floor(u);
  const row = Math.floor(v);
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      around[j * 4 + i] = controlHeight(field, column - 1 + i, row - 1 + j);
    }
  }
  blend(around, 0, 4, u - column, v - row, out);
  return out;
}

/** The control heights under a square of ground: `dim` × `dim` from lattice point (`column`, `row`) on. */
export interface ControlBlock {
  heights: Float64Array;
  dim: number;
  column: number;
  row: number;
}

/** The control heights the surface needs anywhere within `bounds`, and one more cell on every side. */
export function controlBlock(
  field: Heightfield,
  bounds: Pick<Heightfield, 'cx' | 'cy' | 'radius'>
): ControlBlock {
  const column = Math.floor((bounds.cx - bounds.radius - field.cx) / TERRAIN.SURFACE_CELL) - 1;
  const row = Math.floor((bounds.cy - bounds.radius - field.cy) / TERRAIN.SURFACE_CELL) - 1;
  const dim = Math.ceil((2 * bounds.radius) / TERRAIN.SURFACE_CELL) + 4;
  const heights = new Float64Array(dim * dim);
  for (let j = 0; j < dim; j++) {
    for (let i = 0; i < dim; i++) {
      heights[j * dim + i] = controlHeight(field, column + i, row + j);
    }
  }
  return { heights, dim, column, row };
}

/** `sampleSurface` for the many samples of one square of ground: fills in `point` from its own control heights. */
export function sampleBlock(field: Heightfield, block: ControlBlock, point: SurfacePoint): void {
  const lx = point.x - field.cx;
  const ly = point.y - field.cy;
  const u = lx / TERRAIN.SURFACE_CELL;
  const v = ly / TERRAIN.SURFACE_CELL;
  const column = Math.floor(u);
  const row = Math.floor(v);
  const { heights, dim } = block;
  const i = column - 1 - block.column;
  const j = row - 1 - block.row;
  if (
    !(i >= 0 && j >= 0 && i + 4 <= dim && j + 4 <= dim) ||
    !(lx * lx + ly * ly < field.radius * field.radius)
  ) {
    sampleSurface(field, point.x, point.y, point);
    return;
  }
  blend(heights, j * dim + i, dim, u - column, v - row, point);
}

const scratch: SurfaceSample = { height: 0, slopeX: 0, slopeY: 0 };

export function sampleHeight(field: Heightfield, x: number, y: number): number {
  return sampleSurface(field, x, y, scratch).height;
}

/** Where the samples of one grid axis fall on the control lattice: the first control and four weights each. */
function splineAxis(origin: number, cell: number, dim: number) {
  const first = new Int32Array(dim);
  const weights = new Float64Array(dim * 4);
  for (let index = 0; index < dim; index++) {
    const at = (origin + index * cell) / TERRAIN.SURFACE_CELL;
    const base = Math.floor(at);
    first[index] = base - 1;
    splineWeights(at - base, weights, index * 4);
  }
  return { first, weights };
}

/**
 * The surface on one bounded row-major grid. The spline separates by axis, so each control
 * row is blended along x once and every grid row then blends four of those.
 */
export function createHeightGrid(
  field: Heightfield,
  gridSize: number,
  bounds: Pick<Heightfield, 'cx' | 'cy' | 'radius'>
): { heights: Float64Array; minH: number; maxH: number } {
  const dim = gridSize + 1;
  const cell = (2 * bounds.radius) / gridSize;
  const originX = bounds.cx - bounds.radius - field.cx;
  const originY = bounds.cy - bounds.radius - field.cy;
  const across = splineAxis(originX, cell, dim);
  const down = splineAxis(originY, cell, dim);
  const rows = new Map<number, Float64Array>();
  const blendedRow = (row: number): Float64Array => {
    const known = rows.get(row);
    if (known) {
      return known;
    }
    const blended = new Float64Array(dim);
    for (let i = 0; i < dim; i++) {
      const column = across.first[i] as number;
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += (across.weights[i * 4 + k] as number) * controlHeight(field, column + k, row);
      }
      blended[i] = sum;
    }
    rows.set(row, blended);
    return blended;
  };
  const heights = new Float64Array(dim * dim);
  let minH = Number.POSITIVE_INFINITY;
  let maxH = Number.NEGATIVE_INFINITY;
  for (let j = 0; j < dim; j++) {
    const row = down.first[j] as number;
    const r0 = blendedRow(row);
    const r1 = blendedRow(row + 1);
    const r2 = blendedRow(row + 2);
    const r3 = blendedRow(row + 3);
    const w0 = down.weights[j * 4] as number;
    const w1 = down.weights[j * 4 + 1] as number;
    const w2 = down.weights[j * 4 + 2] as number;
    const w3 = down.weights[j * 4 + 3] as number;
    const ly = originY + j * cell;
    for (let i = 0; i < dim; i++) {
      const lx = originX + i * cell;
      const inside = lx * lx + ly * ly < field.radius * field.radius;
      const height = inside
        ? w0 * (r0[i] as number) +
          w1 * (r1[i] as number) +
          w2 * (r2[i] as number) +
          w3 * (r3[i] as number)
        : 0;
      heights[j * dim + i] = height;
      minH = Math.min(minH, height);
      maxH = Math.max(maxH, height);
    }
  }
  return { heights, minH, maxH };
}

export function sampleGradientInto(
  out: { x: number; y: number },
  field: Heightfield,
  x: number,
  y: number
): { x: number; y: number } {
  sampleSurface(field, x, y, scratch);
  out.x = scratch.slopeX;
  out.y = scratch.slopeY;
  return out;
}

export function sampleGradient(field: Heightfield, x: number, y: number): { x: number; y: number } {
  return sampleGradientInto({ x: 0, y: 0 }, field, x, y);
}
