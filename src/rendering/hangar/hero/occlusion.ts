/**
 * Contact shadow between parts: how much of the space just off a surface is
 * filled by something else. A part's faces are splatted into a coarse grid and
 * blurred at two widths; a renderer looks the grid up a little way out along
 * the surface normal, where a bare plate reads empty and a joint, a socket or
 * the underside of a pod reads full. WebGL2 samples it as a 3D texture, the
 * Canvas 2D twin through `occlusionAt`.
 */

import { HERO_FLOATS } from './solid';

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

function blurAxis(
  source: Float32Array,
  target: Float32Array,
  size: readonly [number, number, number],
  axis: 0 | 1 | 2,
  radius: number
): void {
  const [nx, ny] = size;
  const stride = axis === 0 ? 1 : axis === 1 ? nx : nx * ny;
  const length = size[axis];
  const [oa, ob] = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
  const strideOf = (k: number) => (k === 0 ? 1 : k === 1 ? nx : nx * ny);
  const scale = 1 / (2 * radius + 1);
  for (let a = 0; a < (size[oa as 0] as number); a++) {
    for (let b = 0; b < (size[ob as 0] as number); b++) {
      const base = a * strideOf(oa as number) + b * strideOf(ob as number);
      let sum = 0;
      for (let i = 0; i <= radius && i < length; i++) {
        sum += source[base + i * stride] as number;
      }
      for (let i = 0; i < length; i++) {
        target[base + i * stride] = sum * scale;
        if (i + radius + 1 < length) {
          sum += source[base + (i + radius + 1) * stride] as number;
        }
        if (i - radius >= 0) {
          sum -= source[base + (i - radius) * stride] as number;
        }
      }
    }
  }
}

function blurred(
  source: Float32Array,
  size: readonly [number, number, number],
  radius: number
): Float32Array {
  let from: Float32Array = Float32Array.from(source);
  let to: Float32Array = new Float32Array(source.length);
  for (const axis of [0, 1, 2] as const) {
    blurAxis(from, to, size, axis, radius);
    [from, to] = [to, from];
  }
  return from;
}

/** Splat every part's faces into one grid. */
export function occlusionGrid(parts: readonly Float32Array[]): OcclusionGrid {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const v of parts) {
    for (let i = 0; i < v.length; i += HERO_FLOATS) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k] as number, v[i + k] as number);
        max[k] = Math.max(max[k] as number, v[i + k] as number);
      }
    }
  }
  const span = Math.max(...[0, 1, 2].map((k) => (max[k] as number) - (min[k] as number)), 0.05);
  const cell = span / RESOLUTION;
  const margin = OCCLUSION.farBlur + 3;
  const origin = min.map((value) => (value as number) - margin * cell) as [number, number, number];
  const size = [0, 1, 2].map(
    (k) => Math.ceil(((max[k] as number) - (min[k] as number)) / cell) + margin * 2 + 1
  ) as [number, number, number];
  const [nx, ny, nz] = size;
  const filled = new Float32Array(nx * ny * nz);
  const step = cell * 0.7;
  for (const v of parts) {
    for (let i = 0; i < v.length; i += HERO_FLOATS * 3) {
      const [ax, ay, az] = [v[i] as number, v[i + 1] as number, v[i + 2] as number];
      const [ux, uy, uz] = [
        (v[i + HERO_FLOATS] as number) - ax,
        (v[i + HERO_FLOATS + 1] as number) - ay,
        (v[i + HERO_FLOATS + 2] as number) - az,
      ];
      const [wx, wy, wz] = [
        (v[i + HERO_FLOATS * 2] as number) - ax,
        (v[i + HERO_FLOATS * 2 + 1] as number) - ay,
        (v[i + HERO_FLOATS * 2 + 2] as number) - az,
      ];
      const rows = Math.max(1, Math.ceil(Math.hypot(ux, uy, uz) / step));
      const columns = Math.max(1, Math.ceil(Math.hypot(wx, wy, wz) / step));
      for (let r = 0; r <= rows; r++) {
        const s = r / rows;
        const last = Math.ceil(columns * (1 - s));
        for (let c = 0; c <= last; c++) {
          const t = Math.min(1 - s, c / columns);
          const x = Math.round((ax + ux * s + wx * t - origin[0]) / cell);
          const y = Math.round((ay + uy * s + wy * t - origin[1]) / cell);
          const z = Math.round((az + uz * s + wz * t - origin[2]) / cell);
          filled[x + nx * (y + ny * z)] = 1;
        }
      }
    }
  }
  const near = blurred(filled, size, OCCLUSION.nearBlur);
  const far = blurred(filled, size, OCCLUSION.farBlur);
  const data = new Uint8Array(filled.length * 2);
  for (let i = 0; i < filled.length; i++) {
    data[i * 2] = Math.min(255, Math.round((near[i] as number) * 255));
    data[i * 2 + 1] = Math.min(255, Math.round((far[i] as number) * 255 * 2));
  }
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
