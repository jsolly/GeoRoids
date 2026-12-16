import { createHeightGrid, type Heightfield } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';

interface ContourSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface ContourLevel {
  index: number;
  height: number;
  segments: ContourSegment[];
}

export interface ContourBounds {
  cx: number;
  cy: number;
  radius: number;
}

function interp(
  x0: number,
  y0: number,
  h0: number,
  x1: number,
  y1: number,
  h1: number,
  level: number
): { x: number; y: number } {
  const t = (level - h0) / (h1 - h0 || 1e-9);
  return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t };
}

function addSegment(
  segments: ContourSegment[],
  a: { x: number; y: number },
  b: { x: number; y: number },
  field: Heightfield
): void {
  const mx = (a.x + b.x) * 0.5 - field.cx;
  const my = (a.y + b.y) * 0.5 - field.cy;
  if (mx * mx + my * my > field.radius * field.radius) {
    return;
  }
  segments.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
}

/**
 * Marching squares on a regular grid of the original terrain shape. Same seed → same lines
 * on every client and the server.
 */
export function extractIsoContours(
  field: Heightfield,
  gridSize: number = TERRAIN.GRID_SIZE,
  interval: number = TERRAIN.CONTOUR_INTERVAL,
  bounds: ContourBounds = field
): ContourLevel[] {
  return marchHeightGrid(
    field,
    createHeightGrid(field, gridSize, bounds),
    gridSize,
    interval,
    bounds
  );
}

/**
 * Marching squares over a height grid already sampled for `bounds` at `gridSize` cells.
 * Levels sit at `(index + phase) × interval`: phase 0 gives the lockable contours and
 * 0.5 the hairlines drawn halfway between them. Each cell visits only the levels its
 * corners span, so the cost follows the grid and the lines, not grid × levels.
 */
export function marchHeightGrid(
  field: Heightfield,
  grid: ReturnType<typeof createHeightGrid>,
  gridSize: number,
  interval: number,
  bounds: ContourBounds,
  phase = 0
): ContourLevel[] {
  const n = gridSize;
  const cell = (2 * bounds.radius) / n;
  const originX = bounds.cx - bounds.radius;
  const originY = bounds.cy - bounds.radius;
  const dim = n + 1;
  const { heights, minH, maxH } = grid;

  const span = maxH - minH;
  if (!Number.isFinite(span) || span < 1e-6) {
    return [];
  }

  const first = Math.ceil(minH / interval - phase);
  const last = Math.floor(maxH / interval - phase);
  const levels: ContourLevel[] = [];
  for (let li = first; li <= last; li++) {
    levels.push({ index: li + phase, height: (li + phase) * interval, segments: [] });
  }
  if (levels.length === 0) {
    return levels;
  }

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const h00 = heights[j * dim + i] ?? 0;
      const h10 = heights[j * dim + i + 1] ?? 0;
      const h11 = heights[(j + 1) * dim + i + 1] ?? 0;
      const h01 = heights[(j + 1) * dim + i] ?? 0;
      const low = Math.min(h00, h10, h11, h01);
      const high = Math.max(h00, h10, h11, h01);
      // One level of slack each way: the corner codes below decide exactly.
      const from = Math.max(first, Math.ceil(low / interval - phase) - 1);
      const to = Math.min(last, Math.floor(high / interval - phase) + 1);
      if (from > to) {
        continue;
      }
      const x0 = originX + i * cell;
      const y0 = originY + j * cell;
      const x1 = x0 + cell;
      const y1 = y0 + cell;
      for (let li = from; li <= to; li++) {
        const level = levels[li - first] as ContourLevel;
        const height = level.height;
        let code = 0;
        if (h00 >= height) {
          code |= 1;
        }
        if (h10 >= height) {
          code |= 2;
        }
        if (h11 >= height) {
          code |= 4;
        }
        if (h01 >= height) {
          code |= 8;
        }
        if (code === 0 || code === 15) {
          continue;
        }
        marchCell(level.segments, field, code, x0, y0, x1, y1, h00, h10, h11, h01, height);
      }
    }
  }

  return levels;
}

function marchCell(
  segments: ContourSegment[],
  field: Heightfield,
  code: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  h00: number,
  h10: number,
  h11: number,
  h01: number,
  height: number
): void {
  const bottom = interp(x0, y0, h00, x1, y0, h10, height);
  const right = interp(x1, y0, h10, x1, y1, h11, height);
  const top = interp(x0, y1, h01, x1, y1, h11, height);
  const left = interp(x0, y0, h00, x0, y1, h01, height);

  switch (code) {
    case 1:
    case 14:
      addSegment(segments, left, bottom, field);
      break;
    case 2:
    case 13:
      addSegment(segments, bottom, right, field);
      break;
    case 3:
    case 12:
      addSegment(segments, left, right, field);
      break;
    case 4:
    case 11:
      addSegment(segments, right, top, field);
      break;
    case 6:
    case 9:
      addSegment(segments, bottom, top, field);
      break;
    case 7:
    case 8:
      addSegment(segments, left, top, field);
      break;
    case 5:
      addSegment(segments, left, top, field);
      addSegment(segments, bottom, right, field);
      break;
    case 10:
      addSegment(segments, left, bottom, field);
      addSegment(segments, top, right, field);
      break;
    default:
      break;
  }
}

/** Quantized endpoint key: neighbouring cells compute a shared edge point to within float noise. */
function pointKey(x: number, y: number): string {
  return `${Math.round(x * 64)},${Math.round(y * 64)}`;
}

/** The first segment at a shared endpoint other than `current` not yet chained. */
function nextUnused(
  candidates: readonly number[] | undefined,
  current: number,
  used: Uint8Array
): number | undefined {
  for (const index of candidates ?? []) {
    if (index !== current && !used[index]) {
      return index;
    }
  }
  return undefined;
}

/** Chain one level's unordered marching-squares segments into polylines (x, y pairs). */
function chainSegments(segments: readonly ContourSegment[]): number[][] {
  const ends = new Map<string, number[]>();
  const link = (key: string, index: number) => {
    const list = ends.get(key);
    if (list) {
      list.push(index);
    } else {
      ends.set(key, [index]);
    }
  };
  segments.forEach((segment, index) => {
    link(pointKey(segment.ax, segment.ay), index);
    link(pointKey(segment.bx, segment.by), index);
  });
  const used = new Uint8Array(segments.length);
  const chains: number[][] = [];
  // Walk from (x, y) away from segment `from`, appending each next point to `out`.
  const walk = (from: number, x: number, y: number, out: number[]) => {
    let current = from;
    let px = x;
    let py = y;
    for (;;) {
      const next = nextUnused(ends.get(pointKey(px, py)), current, used);
      if (next === undefined) {
        return;
      }
      used[next] = 1;
      const segment = segments[next] as ContourSegment;
      const forward = pointKey(segment.ax, segment.ay) === pointKey(px, py);
      px = forward ? segment.bx : segment.ax;
      py = forward ? segment.by : segment.ay;
      out.push(px, py);
      current = next;
    }
  };
  for (let index = 0; index < segments.length; index++) {
    if (used[index]) {
      continue;
    }
    used[index] = 1;
    const segment = segments[index] as ContourSegment;
    const ahead: number[] = [];
    walk(index, segment.bx, segment.by, ahead);
    const behind: number[] = [];
    walk(index, segment.ax, segment.ay, behind);
    const chain: number[] = [];
    for (let k = behind.length - 2; k >= 0; k -= 2) {
      chain.push(behind[k] as number, behind[k + 1] as number);
    }
    chain.push(segment.ax, segment.ay, segment.bx, segment.by, ...ahead);
    chains.push(chain);
  }
  return chains;
}

/** World length a smoothed span is cut into, at most; short spans stay straight. */
const SMOOTH_STEP = 9;
const SMOOTH_MAX_CUTS = 4;

/**
 * One centripetal Catmull-Rom point between p1 and p2 at share `u` (Barry-Goldman form).
 * Centripetal knots never loop or cusp on the uneven spacing marching squares leaves.
 */
function catmullRom(
  chain: readonly number[],
  i0: number,
  i1: number,
  i2: number,
  i3: number,
  u: number,
  out: number[]
): void {
  const x0 = chain[i0] as number;
  const y0 = chain[i0 + 1] as number;
  const x1 = chain[i1] as number;
  const y1 = chain[i1 + 1] as number;
  const x2 = chain[i2] as number;
  const y2 = chain[i2 + 1] as number;
  const x3 = chain[i3] as number;
  const y3 = chain[i3 + 1] as number;
  const knot = (ax: number, ay: number, bx: number, by: number) =>
    Math.max(Math.hypot(bx - ax, by - ay) ** 0.5, 1e-4);
  const t1 = knot(x0, y0, x1, y1);
  const t2 = t1 + knot(x1, y1, x2, y2);
  const t3 = t2 + knot(x2, y2, x3, y3);
  const t = t1 + (t2 - t1) * u;
  const mix = (a: number, b: number, ta: number, tb: number) =>
    (a * (tb - t) + b * (t - ta)) / (tb - ta);
  const a1x = mix(x0, x1, 0, t1);
  const a1y = mix(y0, y1, 0, t1);
  const a2x = mix(x1, x2, t1, t2);
  const a2y = mix(y1, y2, t1, t2);
  const a3x = mix(x2, x3, t2, t3);
  const a3y = mix(y2, y3, t2, t3);
  const b1x = mix(a1x, a2x, 0, t2);
  const b1y = mix(a1y, a2y, 0, t2);
  const b2x = mix(a2x, a3x, t1, t3);
  const b2y = mix(a2y, a3y, t1, t3);
  out[0] = mix(b1x, b2x, t1, t2);
  out[1] = mix(b1y, b2y, t1, t2);
}

const curvePoint = [0, 0];

/**
 * Smooth every level's lines in place: chain the cell segments into polylines and
 * run a centripetal Catmull-Rom spline through their points. The spline passes
 * through every marched point (each lies on the true iso-line), so the drawn rail
 * stays on the level the ship rides while the cell-sized kinks between them vanish.
 */
export function smoothContourLevels(levels: readonly ContourLevel[]): void {
  for (const level of levels) {
    const smoothed: ContourSegment[] = [];
    for (const chain of chainSegments(level.segments)) {
      const points = chain.length / 2;
      const closed =
        points > 3 &&
        pointKey(chain[0] as number, chain[1] as number) ===
          pointKey(chain[chain.length - 2] as number, chain[chain.length - 1] as number);
      // A closed loop repeats its first point last; its neighbours wrap around.
      const last = closed ? points - 2 : points - 1;
      const at = (k: number) => {
        if (closed) {
          return (((k % (last + 1)) + last + 1) % (last + 1)) * 2;
        }
        return Math.min(last, Math.max(0, k)) * 2;
      };
      const spans = closed ? last + 1 : last;
      for (let k = 0; k < spans; k++) {
        const i1 = at(k);
        const i2 = at(k + 1);
        const ax = chain[i1] as number;
        const ay = chain[i1 + 1] as number;
        const bx = chain[i2] as number;
        const by = chain[i2 + 1] as number;
        const cuts = Math.min(
          SMOOTH_MAX_CUTS,
          Math.ceil(Math.hypot(bx - ax, by - ay) / SMOOTH_STEP)
        );
        let px = ax;
        let py = ay;
        for (let c = 1; c <= cuts; c++) {
          if (c === cuts) {
            curvePoint[0] = bx;
            curvePoint[1] = by;
          } else {
            catmullRom(chain, at(k - 1), i1, i2, at(k + 2), c / cuts, curvePoint);
          }
          const qx = curvePoint[0] as number;
          const qy = curvePoint[1] as number;
          smoothed.push({ ax: px, ay: py, bx: qx, by: qy });
          px = qx;
          py = qy;
        }
      }
    }
    level.segments = smoothed;
  }
}
