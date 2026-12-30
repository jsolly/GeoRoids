/**
 * The floor's surface material: one small repeating tile, built once from hashed noise, that
 * the GL composite samples per pixel (mipmapped, so it never shimmers when the camera pulls
 * out). Red is the rock grain's height, green and blue its slopes, which tilt the ground so
 * the key light and every floor light rake across it; alpha is unused. The Canvas 2D twin
 * paints samples far wider than a grain, where the tile averages to nothing, so it draws none.
 */

/** Texels per side of the tile; a power of two. */
export const GRAIN_SIZE = 256;

function cellHash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Gradient noise, about -1..1, at texel (`x`, `y`) with `cells` cells to the tile, so
 * opposite edges meet. Each lattice point leans its own way, so no grid shows through.
 */
function tileNoise(x: number, y: number, cells: number, seed: number): number {
  const u = (x / GRAIN_SIZE) * cells;
  const v = (y / GRAIN_SIZE) * cells;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fx = u - i;
  const fy = v - j;
  const corner = (di: number, dj: number) => {
    const angle = cellHash((i + di) % cells, (j + dj) % cells, seed) * Math.PI * 2;
    return Math.cos(angle) * (fx - di) + Math.sin(angle) * (fy - dj);
  };
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const sx = ease(fx);
  const low = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * sx;
  const high = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * sx;
  return (low + (high - low) * ease(fy)) * 1.5;
}

/** Rock grain, about 0..1: worn lumps, broken by finer ones and by sharp creases between slabs. */
function rockGrain(x: number, y: number): number {
  // Bending the coordinates first keeps the lumps from lining up.
  const wx = x + tileNoise(x, y, 5, 0x3a71) * 16;
  const wy = y + tileNoise(x, y, 5, 0x91c5) * 16;
  const at = (cells: number, seed: number) =>
    tileNoise((wx + GRAIN_SIZE) % GRAIN_SIZE, (wy + GRAIN_SIZE) % GRAIN_SIZE, cells, seed);
  const crease = 1 - Math.abs(at(9, 0x5e0d));
  return (
    0.46 + at(8, 0x17b3) * 0.24 + at(19, 0x4c55) * 0.13 + at(43, 0x2ee1) * 0.06 - crease ** 6 * 0.16
  );
}

/** Height difference per texel, times this, is the slope stored around mid grey. */
const GRAIN_SLOPE = 9;

/** Rows of the tile worked out in one go. */
const GRAIN_BAND = 32;

let tile: Uint8Array | null = null;

/** The tile's RGBA8 texels, built on first use. */
export function floorGrainTile(): Uint8Array {
  Array.from(floorGrainSteps());
  return tile as Uint8Array;
}

/** Builds the tile a band of rows at a time, for a page that has to answer meanwhile. */
export function* floorGrainSteps(): Generator<void, void> {
  if (tile) {
    return;
  }
  const heights = new Float32Array(GRAIN_SIZE * GRAIN_SIZE);
  for (let y = 0; y < GRAIN_SIZE; y++) {
    for (let x = 0; x < GRAIN_SIZE; x++) {
      heights[y * GRAIN_SIZE + x] = rockGrain(x, y);
    }
    if (y % GRAIN_BAND === GRAIN_BAND - 1) {
      yield;
    }
  }
  const wrap = (value: number) => (value + GRAIN_SIZE) % GRAIN_SIZE;
  const at = (x: number, y: number) => heights[wrap(y) * GRAIN_SIZE + wrap(x)] as number;
  const byte = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);
  const texels = new Uint8Array(GRAIN_SIZE * GRAIN_SIZE * 4);
  for (let y = 0; y < GRAIN_SIZE; y++) {
    for (let x = 0; x < GRAIN_SIZE; x++) {
      const k = (y * GRAIN_SIZE + x) * 4;
      texels[k] = byte(at(x, y));
      texels[k + 1] = byte(0.5 + ((at(x + 1, y) - at(x - 1, y)) / 2) * GRAIN_SLOPE);
      texels[k + 2] = byte(0.5 + ((at(x, y + 1) - at(x, y - 1)) / 2) * GRAIN_SLOPE);
      texels[k + 3] = 255;
    }
    if (y % GRAIN_BAND === GRAIN_BAND - 1) {
      yield;
    }
  }
  tile = texels;
}
