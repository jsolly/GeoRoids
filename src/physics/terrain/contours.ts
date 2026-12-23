import { createHeightGrid, type Heightfield } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';

interface ContourSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /**
   * Which connected line (rail) of its level the segment belongs to, once
   * `smoothContourLevels` has chained the level; a level can cross a patch as
   * several separate lines.
   */
  rail?: number;
}

export interface ContourLevel {
  readonly index: number;
  readonly height: number;
  readonly segments: readonly ContourSegment[];
}

interface MarchedLevel extends ContourLevel {
  readonly segments: ContourSegment[];
}

/** Numbers per segment of a smoothed level: ax, ay, bx, by, rail. */
const ROW = 5;

/**
 * A smoothed level keeps its thousands of segments as one number array, so a patch adds a
 * few dozen objects to the heap instead of half a million, and makes a segment object only
 * for a line somebody reads.
 */
export class SmoothedLevel implements ContourLevel {
  readonly index: number;
  readonly height: number;
  private readonly rows: Float64Array;
  private made: readonly ContourSegment[] | null = null;

  constructor(index: number, height: number, rows: Float64Array) {
    this.index = index;
    this.height = height;
    this.rows = rows;
  }

  get count(): number {
    return this.rows.length / ROW;
  }

  segment(ordinal: number): ContourSegment {
    const at = ordinal * ROW;
    const rows = this.rows;
    return {
      ax: rows[at] as number,
      ay: rows[at + 1] as number,
      bx: rows[at + 2] as number,
      by: rows[at + 3] as number,
      rail: rows[at + 4] as number,
    };
  }

  /** Every segment of the level at once, for the rare reader without a viewport. */
  get segments(): readonly ContourSegment[] {
    this.made ??= Array.from({ length: this.count }, (_, ordinal) => this.segment(ordinal));
    return this.made;
  }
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
): MarchedLevel[] {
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
  const levels: MarchedLevel[] = [];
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
        const level = levels[li - first] as MarchedLevel;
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

/**
 * Quantized endpoint key: neighbouring cells compute a shared edge point to within
 * float noise. A number (x and y at 1/64 world unit, packed), so chaining a patch
 * builds no strings.
 */
const KEY_OFFSET = 2 ** 24;
const KEY_SPAN = 2 ** 25;
function pointKey(x: number, y: number): number {
  return (Math.round(x * 64) + KEY_OFFSET) * KEY_SPAN + (Math.round(y * 64) + KEY_OFFSET);
}

function endX(segment: ContourSegment, end: number): number {
  return end === 0 ? segment.ax : segment.bx;
}

function endY(segment: ContourSegment, end: number): number {
  return end === 0 ? segment.ay : segment.by;
}

/**
 * Chain one level's unordered marching-squares segments into polylines (x, y
 * pairs). Segment ends (`2 × segment + 0` for a, `+ 1` for b) sharing a point
 * are linked in a list per point key.
 */
function chainSegments(segments: readonly ContourSegment[]): number[][] {
  const count = segments.length;
  const firstAt = new Map<number, number>();
  const nextEnd = new Int32Array(count * 2).fill(-1);
  for (let end = 0; end < count * 2; end++) {
    const segment = segments[end >> 1] as ContourSegment;
    const key = pointKey(endX(segment, end & 1), endY(segment, end & 1));
    const head = firstAt.get(key);
    if (head !== undefined) {
      nextEnd[end] = head;
    }
    firstAt.set(key, end);
  }
  const used = new Uint8Array(count);
  // From the point at segment end `end`, step onto each next unused segment sharing it.
  const walk = (end: number, out: number[]) => {
    let at = end;
    for (;;) {
      const segment = segments[at >> 1] as ContourSegment;
      let other = firstAt.get(pointKey(endX(segment, at & 1), endY(segment, at & 1))) ?? -1;
      while (other >= 0 && used[other >> 1]) {
        other = nextEnd[other] as number;
      }
      if (other < 0) {
        return;
      }
      used[other >> 1] = 1;
      // Leave the joined segment by its far end.
      at = other ^ 1;
      const next = segments[at >> 1] as ContourSegment;
      out.push(endX(next, at & 1), endY(next, at & 1));
    }
  };
  const chains: number[][] = [];
  const behind: number[] = [];
  for (let index = 0; index < count; index++) {
    if (used[index]) {
      continue;
    }
    used[index] = 1;
    const segment = segments[index] as ContourSegment;
    const chain: number[] = [];
    behind.length = 0;
    walk(index * 2, behind);
    for (let k = behind.length - 2; k >= 0; k -= 2) {
      chain.push(behind[k] as number, behind[k + 1] as number);
    }
    chain.push(segment.ax, segment.ay, segment.bx, segment.by);
    walk(index * 2 + 1, chain);
    chains.push(chain);
  }
  return chains;
}

/**
 * A smoothed span is cut into pieces at most this long (world units), and into
 * at least one piece per `SMOOTH_TURN` radians the line turns across it, up to
 * `SMOOTH_MAX_CUTS`: long straight spans stay cheap, tight bends stay round.
 */
const SMOOTH_STEP = 9;
const SMOOTH_TURN = 0.2;
const SMOOTH_MAX_CUTS = 8;

function knot(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.hypot(bx - ax, by - ay) ** 0.5, 1e-4);
}

function lerpKnot(a: number, b: number, ta: number, tb: number, t: number): number {
  return (a * (tb - t) + b * (t - ta)) / (tb - ta);
}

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
  const t1 = knot(x0, y0, x1, y1);
  const t2 = t1 + knot(x1, y1, x2, y2);
  const t3 = t2 + knot(x2, y2, x3, y3);
  const t = t1 + (t2 - t1) * u;
  const a1x = lerpKnot(x0, x1, 0, t1, t);
  const a1y = lerpKnot(y0, y1, 0, t1, t);
  const a2x = lerpKnot(x1, x2, t1, t2, t);
  const a2y = lerpKnot(y1, y2, t1, t2, t);
  const a3x = lerpKnot(x2, x3, t2, t3, t);
  const a3y = lerpKnot(y2, y3, t2, t3, t);
  const b1x = lerpKnot(a1x, a2x, 0, t2, t);
  const b1y = lerpKnot(a1y, a2y, 0, t2, t);
  const b2x = lerpKnot(a2x, a3x, t1, t3, t);
  const b2y = lerpKnot(a2y, a3y, t1, t3, t);
  out[0] = lerpKnot(b1x, b2x, t1, t2, t);
  out[1] = lerpKnot(b1y, b2y, t1, t2, t);
}

/** The angle (radians) between the directions a→b and c→d; 0 when either is degenerate. */
function turnBetween(chain: readonly number[], a: number, b: number, c: number, d: number): number {
  const ux = (chain[b] as number) - (chain[a] as number);
  const uy = (chain[b + 1] as number) - (chain[a + 1] as number);
  const vx = (chain[d] as number) - (chain[c] as number);
  const vy = (chain[d + 1] as number) - (chain[c + 1] as number);
  const lengths = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (lengths < 1e-9) {
    return 0;
  }
  return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / lengths)));
}

const curvePoint = [0, 0];

/** Where a level's rows are written before they are cut to length; grows to the largest level. */
let scratch = new Float64Array(4096 * ROW);

/**
 * Smooth one level's lines: chain the cell segments into polylines and
 * run a centripetal Catmull-Rom spline through their points. The spline passes
 * through every marched point (each lies on the true iso-line), so the drawn rail
 * stays on the level the ship rides while the cell-sized kinks between them vanish.
 */
export function smoothContourLevel(level: ContourLevel): SmoothedLevel {
  let rows = 0;
  const chains = chainSegments(level.segments);
  for (let rail = 0; rail < chains.length; rail++) {
    const chain = chains[rail] as number[];
    const points = chain.length / 2;
    const closed =
      points > 3 &&
      pointKey(chain[0] as number, chain[1] as number) ===
        pointKey(chain[chain.length - 2] as number, chain[chain.length - 1] as number);
    // A closed loop repeats its first point last; its neighbours wrap around.
    const last = closed ? points - 2 : points - 1;
    const wrap = last + 1;
    const at = (k: number) =>
      (closed ? ((k % wrap) + wrap) % wrap : Math.min(last, Math.max(0, k))) * 2;
    const spans = closed ? wrap : last;
    for (let k = 0; k < spans; k++) {
      const i0 = at(k - 1);
      const i1 = at(k);
      const i2 = at(k + 1);
      const i3 = at(k + 2);
      const ax = chain[i1] as number;
      const ay = chain[i1 + 1] as number;
      const bx = chain[i2] as number;
      const by = chain[i2 + 1] as number;
      // The line turns across this span by about the bend between its neighbours' chords.
      const turn = turnBetween(chain, i0, i1, i2, i3);
      const cuts = Math.min(
        SMOOTH_MAX_CUTS,
        Math.max(
          Math.ceil(Math.hypot(bx - ax, by - ay) / SMOOTH_STEP),
          Math.ceil(turn / SMOOTH_TURN),
          1
        )
      );
      let px = ax;
      let py = ay;
      for (let c = 1; c <= cuts; c++) {
        if (c === cuts) {
          curvePoint[0] = bx;
          curvePoint[1] = by;
        } else {
          catmullRom(chain, i0, i1, i2, i3, c / cuts, curvePoint);
        }
        const qx = curvePoint[0] as number;
        const qy = curvePoint[1] as number;
        if (rows + ROW > scratch.length) {
          const larger = new Float64Array(scratch.length * 2);
          larger.set(scratch);
          scratch = larger;
        }
        scratch[rows] = px;
        scratch[rows + 1] = py;
        scratch[rows + 2] = qx;
        scratch[rows + 3] = qy;
        scratch[rows + 4] = rail;
        rows += ROW;
        px = qx;
        py = qy;
      }
    }
  }
  return new SmoothedLevel(level.index, level.height, scratch.slice(0, rows));
}
