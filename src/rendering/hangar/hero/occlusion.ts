/**
 * Contact shadow between parts: how much of the space just off a surface is
 * filled by something else. A part's faces are splatted into a coarse grid and
 * blurred at two widths; a renderer looks the grid up a little way out along
 * the surface normal, where a bare plate reads empty and a joint, a socket or
 * the underside of a pod reads full. WebGL2 samples it as a 3D texture, the
 * Canvas 2D twin through `occlusionAt`.
 */

import { HERO_FLOATS, type HeroShape } from './heroShape';

export interface OcclusionGrid {
  /** Model-space corner of the grid and the size of one cell. */
  readonly origin: readonly [number, number, number];
  readonly cell: number;
  readonly size: readonly [number, number, number];
  /** Two bytes per cell: the narrow blur, then the wide one. */
  readonly data: Uint8Array;
}

export const OCCLUSION = {
  /** How far off the surface each blur is read, in cells. */
  nearCells: 2.6,
  farCells: 5.6,
  nearBlur: 2,
  farBlur: 5,
  nearGain: 1.5,
  farGain: 2.1,
  /** The darkest a crevice gets. */
  floor: 0.16,
} as const;

/** Heights over the deck (model units) at which the model above it is felt, and how much. */
export const GROUND = [
  [0.03, 1.1],
  [0.09, 1],
  [0.17, 0.8],
  [0.27, 0.6],
] as const;

/** Cells along the longest side of a grid. */
const RESOLUTION = 88;

/** Empty cells kept round the parts, so a blur never reaches the edge of its grid. */
const MARGIN = OCCLUSION.farBlur + 3;

/**
 * How many filled cells lie within `radius` of each cell along the axis whose cells lie `stride`
 * apart, `length` of them. The first and the last stay empty, and stand for what lies past them.
 */
function sumAxis(
  source: Uint16Array,
  target: Uint16Array,
  stride: number,
  length: number,
  radius: number
): void {
  const from = MARGIN - radius;
  const sums = new Uint16Array(stride);
  // A whole row or layer steps along together, so the grid is read in the order it is stored.
  for (let base = 0; base < source.length; base += stride * length) {
    sums.fill(0);
    for (let i = from; i < length - from; i++) {
      const enters = base + Math.min(length - 1, i + radius) * stride;
      const leaves = base + Math.max(0, i - radius - 1) * stride;
      const at = base + i * stride;
      for (let k = 0; k < stride; k++) {
        const sum =
          (sums[k] as number) + (source[enters + k] as number) - (source[leaves + k] as number);
        sums[k] = sum;
        target[at + k] = sum;
      }
    }
  }
}

/** `sumAxis` along the cells of each row, which lie side by side. */
function sumRows(source: Uint16Array, target: Uint16Array, length: number, radius: number): void {
  const from = MARGIN - radius;
  for (let base = 0; base < source.length; base += length) {
    let sum = 0;
    for (let i = from; i < length - from; i++) {
      sum +=
        (source[base + Math.min(length - 1, i + radius)] as number) -
        (source[base + Math.max(0, i - radius - 1)] as number);
      target[base + i] = sum;
    }
  }
}

/**
 * The share of the cells within `radius` that are filled, as a byte times `gain`, into every other
 * byte of `data` from `channel` on.
 */
function* blur(
  filled: Uint16Array,
  [nx, ny, nz]: readonly [number, number, number],
  radius: number,
  gain: number,
  data: Uint8Array,
  channel: 0 | 1
): Generator<void, void> {
  const along = new Uint16Array(filled.length);
  const across = new Uint16Array(filled.length);
  sumRows(filled, along, nx, radius);
  yield;
  sumAxis(along, across, nx, ny, radius);
  yield;
  sumAxis(across, along, nx * ny, nz, radius);
  yield;
  const cells = (2 * radius + 1) ** 3;
  const bytes = Uint8Array.from({ length: cells + 1 }, (_, count) =>
    Math.min(255, Math.round((count / cells) * 255 * gain))
  );
  for (let i = 0; i < along.length; i++) {
    data[i * 2 + channel] = bytes[along[i] as number] as number;
  }
}

/** The grids last asked for, the latest first: a ship opened up needs one for each part, and one whole. */
const KEPT = 24;
const kept: { readonly solids: readonly Float32Array[]; readonly grid: OcclusionGrid }[] = [];

/** Every part's faces in one grid, worked out once while it is in use. */
export function occlusionGrid(parts: readonly HeroShape[]): OcclusionGrid {
  const working = workOutGrid(parts);
  let step = working.next();
  while (!step.done) {
    step = working.next();
  }
  return step.value;
}

/** `occlusionGrid` in short steps, for a page with a picture to keep moving meanwhile. */
export function* workOutGrid(parts: readonly HeroShape[]): Generator<void, OcclusionGrid> {
  const known = kept.findIndex(
    ({ solids }) =>
      solids.length === parts.length && solids.every((solid, i) => solid === parts[i]?.vertices)
  );
  const found =
    known < 0
      ? { solids: parts.map((part) => part.vertices), grid: yield* splat(parts) }
      : (kept.splice(known, 1)[0] as (typeof kept)[number]);
  kept.unshift(found);
  kept.length = Math.min(kept.length, KEPT);
  return found.grid;
}

/** Mark every cell the faces of one part pass through. */
function fill(
  filled: Uint16Array,
  { vertices: v, index }: HeroShape,
  origin: readonly [number, number, number],
  cell: number,
  [nx, ny]: readonly [number, number, number]
): void {
  const [ox, oy, oz] = origin;
  // Half a cell on, so cutting the fraction off finds the nearest cell.
  const place = (x: number, y: number, z: number) =>
    (((x - ox) / cell + 0.5) | 0) +
    nx * ((((y - oy) / cell + 0.5) | 0) + ny * (((z - oz) / cell + 0.5) | 0));
  const step = cell * 0.7;
  for (let i = 0; i < v.length; i += HERO_FLOATS) {
    filled[place(v[i] as number, v[i + 1] as number, v[i + 2] as number)] = 1;
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = (index[i] as number) * HERO_FLOATS;
    const b = (index[i + 1] as number) * HERO_FLOATS;
    const d = (index[i + 2] as number) * HERO_FLOATS;
    const ax = v[a] as number;
    const ay = v[a + 1] as number;
    const az = v[a + 2] as number;
    const ux = (v[b] as number) - ax;
    const uy = (v[b + 1] as number) - ay;
    const uz = (v[b + 2] as number) - az;
    const wx = (v[d] as number) - ax;
    const wy = (v[d + 1] as number) - ay;
    const wz = (v[d + 2] as number) - az;
    // Most of a modelled part's faces are smaller than a cell: their corners have filled it.
    const reach = step * step;
    const u = ux * ux + uy * uy + uz * uz;
    const w = wx * wx + wy * wy + wz * wz;
    if (u <= reach && w <= reach) {
      continue;
    }
    const rows = Math.max(1, Math.ceil(Math.sqrt(u) / step));
    const columns = Math.max(1, Math.ceil(Math.sqrt(w) / step));
    for (let r = 0; r <= rows; r++) {
      const s = r / rows;
      const last = Math.ceil(columns * (1 - s));
      for (let c = 0; c <= last; c++) {
        const t = Math.min(1 - s, c / columns);
        filled[place(ax + ux * s + wx * t, ay + uy * s + wy * t, az + uz * s + wz * t)] = 1;
      }
    }
  }
}

function* splat(parts: readonly HeroShape[]): Generator<void, OcclusionGrid> {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { vertices: v } of parts) {
    for (let k = 0; k < 3; k++) {
      let [least, most] = [min[k] as number, max[k] as number];
      for (let i = k; i < v.length; i += HERO_FLOATS) {
        least = Math.min(least, v[i] as number);
        most = Math.max(most, v[i] as number);
      }
      min[k] = least;
      max[k] = most;
    }
  }
  const span = Math.max(...[0, 1, 2].map((k) => (max[k] as number) - (min[k] as number)), 0.05);
  const cell = span / RESOLUTION;
  const origin = min.map((value) => (value as number) - MARGIN * cell) as [number, number, number];
  const size = [0, 1, 2].map(
    (k) => Math.ceil(((max[k] as number) - (min[k] as number)) / cell) + MARGIN * 2 + 1
  ) as [number, number, number];
  const filled = new Uint16Array(size[0] * size[1] * size[2]);
  yield;
  for (const part of parts) {
    fill(filled, part, origin, cell, size);
    yield;
  }
  const data = new Uint8Array(filled.length * 2);
  yield* blur(filled, size, OCCLUSION.nearBlur, 1, data, 0);
  yield* blur(filled, size, OCCLUSION.farBlur, 2, data, 1);
  return { origin, cell, size, data };
}

function sample(grid: OcclusionGrid, x: number, y: number, z: number, channel: 0 | 1): number {
  const [nx, ny, nz] = grid.size;
  const gx = Math.min(nx - 1.001, Math.max(0, (x - grid.origin[0]) / grid.cell));
  const gy = Math.min(ny - 1.001, Math.max(0, (y - grid.origin[1]) / grid.cell));
  const gz = Math.min(nz - 1.001, Math.max(0, (z - grid.origin[2]) / grid.cell));
  const [ix, iy, iz] = [gx | 0, gy | 0, gz | 0];
  const [fx, fy, fz] = [gx - ix, gy - iy, gz - iz];
  const at = (a: number, b: number, c: number) =>
    grid.data[(ix + a + nx * (iy + b + ny * (iz + c))) * 2 + channel] as number;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return (
    lerp(
      lerp(lerp(at(0, 0, 0), at(1, 0, 0), fx), lerp(at(0, 1, 0), at(1, 1, 0), fx), fy),
      lerp(lerp(at(0, 0, 1), at(1, 0, 1), fx), lerp(at(0, 1, 1), at(1, 1, 1), fx), fy),
      fz
    ) / 255
  );
}

/** Open sky at a surface point, 1 in the clear to `OCCLUSION.floor` in a crevice. */
export function occlusionAt(
  grid: OcclusionGrid,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number
): number {
  const near = OCCLUSION.nearCells * grid.cell;
  const far = OCCLUSION.farCells * grid.cell;
  const filled =
    sample(grid, x + nx * near, y + ny * near, z + nz * near, 0) * OCCLUSION.nearGain +
    sample(grid, x + nx * far, y + ny * far, z + nz * far, 1) * 0.5 * OCCLUSION.farGain;
  return Math.max(OCCLUSION.floor, 1 - filled);
}

/**
 * Open sky at a point of the deck under a standing model: its own grid read straight up from
 * there, so the hull, its legs and its feet lay a soft shadow whatever the key does. `up` is
 * the deck's vertical in the grid's space.
 */
export function groundAt(
  grid: OcclusionGrid,
  x: number,
  y: number,
  z: number,
  up: readonly [number, number, number]
): number {
  let filled = 0;
  for (const [height, weight] of GROUND) {
    filled +=
      sample(grid, x + up[0] * height, y + up[1] * height, z + up[2] * height, 1) * 0.5 * weight;
  }
  return Math.max(OCCLUSION.floor, 1 - filled);
}
