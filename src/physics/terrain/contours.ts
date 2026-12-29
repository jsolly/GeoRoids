import {
  type ControlBlock,
  createHeightGrid,
  type Heightfield,
  type SurfacePoint,
  sampleBlock,
  sampleHeight,
} from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { type ContourSegment, ContourSegments } from './contourSegments';

/** One connected line of a level: a level can cross a patch as several separate lines. */
interface ContourRail {
  /** World units from end to end, or once round a closed loop. */
  length: number;
  closed: boolean;
}

export interface ContourLevel {
  index: number;
  height: number;
  segments: ContourSegments;
  /** Empty until `traceContourRails` has traced the level. */
  rails: ContourRail[];
}

export interface ContourBounds {
  cx: number;
  cy: number;
  radius: number;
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

/** A cell's sides, as the segments below name them. */
const BOTTOM = 0;
const RIGHT = 1;
const TOP = 2;
const LEFT = 3;

/** The sides each segment of a cell runs between, by which corners stand on or above the level. */
const CELL_SEGMENTS: readonly (readonly number[])[] = [
  [],
  [LEFT, BOTTOM],
  [BOTTOM, RIGHT],
  [LEFT, RIGHT],
  [RIGHT, TOP],
  [LEFT, TOP, BOTTOM, RIGHT],
  [BOTTOM, TOP],
  [LEFT, TOP],
  [LEFT, TOP],
  [BOTTOM, TOP],
  [LEFT, BOTTOM, TOP, RIGHT],
  [RIGHT, TOP],
  [LEFT, RIGHT],
  [BOTTOM, RIGHT],
  [LEFT, BOTTOM],
  [],
];

/** The number of the highest level at or under each of `heights`. */
function topLevels(heights: Float64Array, interval: number, phase: number): Int32Array {
  const levels = new Int32Array(heights.length);
  for (let k = 0; k < heights.length; k++) {
    const height = heights[k] as number;
    let level = Math.floor(height / interval - phase);
    // The division can round across a level the height all but stands on.
    if ((level + 1 + phase) * interval <= height) {
      level += 1;
    } else if ((level + phase) * interval > height) {
      level -= 1;
    }
    levels[k] = level;
  }
  return levels;
}

/** Where the level crosses each side of the cell being marched. */
const sideX = new Float64Array(4);
const sideY = new Float64Array(4);

/**
 * Marching squares over a height grid already sampled for `bounds` at `gridSize` cells.
 * Levels sit at `(index + phase) × interval`: phase 0 gives the lockable contours and
 * 0.5 the hairlines drawn halfway between them. Only cells a level crosses are marched, and
 * only for the levels that do, so the cost follows the grid and the lines, not grid × levels.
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
    levels.push({
      index: li + phase,
      height: (li + phase) * interval,
      segments: new ContourSegments(),
      rails: [],
    });
  }
  if (levels.length === 0) {
    return levels;
  }

  const topLevel = topLevels(heights, interval, phase);
  for (let j = 0; j < n; j++) {
    const y0 = originY + j * cell;
    const y1 = y0 + cell;
    for (let i = 0; i < n; i++) {
      const corner = j * dim + i;
      const l00 = topLevel[corner] as number;
      const l10 = topLevel[corner + 1] as number;
      const l11 = topLevel[corner + dim + 1] as number;
      const l01 = topLevel[corner + dim] as number;
      if (l00 === l10 && l00 === l11 && l00 === l01) {
        continue;
      }
      const h00 = heights[corner] as number;
      const h10 = heights[corner + 1] as number;
      const h11 = heights[corner + dim + 1] as number;
      const h01 = heights[corner + dim] as number;
      const x0 = originX + i * cell;
      const x1 = x0 + cell;
      let middle: number | null = null;
      const to = Math.max(l00, l10, l11, l01);
      for (let li = Math.min(l00, l10, l11, l01) + 1; li <= to; li++) {
        const { height, segments } = levels[li - first] as ContourLevel;
        const code =
          (l00 >= li ? 1 : 0) | (l10 >= li ? 2 : 0) | (l11 >= li ? 4 : 0) | (l01 >= li ? 8 : 0);
        // The level crosses the sides whose two corners it parts.
        const parted = code ^ ((code >> 1) | ((code & 1) << 3));
        if (parted & 1) {
          sideX[BOTTOM] = x0 + (x1 - x0) * ((height - h00) / (h10 - h00));
          sideY[BOTTOM] = y0;
        }
        if (parted & 2) {
          sideX[RIGHT] = x1;
          sideY[RIGHT] = y0 + (y1 - y0) * ((height - h10) / (h11 - h10));
        }
        if (parted & 4) {
          sideX[TOP] = x0 + (x1 - x0) * ((height - h01) / (h11 - h01));
          sideY[TOP] = y1;
        }
        if (parted & 8) {
          sideX[LEFT] = x0;
          sideY[LEFT] = y0 + (y1 - y0) * ((height - h00) / (h01 - h00));
        }
        let joins = code;
        if (code === 5 || code === 10) {
          // Two high corners face two low ones. The land between them says which pair meets.
          middle ??= sampleHeight(field, x0 + cell / 2, y0 + cell / 2);
          joins = middle >= height ? code : 15 - code;
        }
        const sides = CELL_SEGMENTS[joins] as readonly number[];
        for (let k = 0; k < sides.length; k += 2) {
          const a = sides[k] as number;
          const b = sides[k + 1] as number;
          const ax = sideX[a] as number;
          const ay = sideY[a] as number;
          const bx = sideX[b] as number;
          const by = sideY[b] as number;
          const mx = (ax + bx) * 0.5 - field.cx;
          const my = (ay + by) * 0.5 - field.cy;
          if (mx * mx + my * my <= field.radius * field.radius) {
            segments.add(ax, ay, bx, by);
          }
        }
      }
    }
  }

  return levels;
}

/** Neighbouring cells compute a shared edge point to within float noise: points match by 1/64 unit. */
function quantized(value: number): number {
  return Math.round(value * 64);
}

/** A level's marched segments joined end to end: line `k` is points `starts[k]` to `starts[k + 1]`. */
interface Chains {
  /** x and y of each point in turn. */
  points: Float64Array;
  starts: number[];
}

/**
 * Chain one level's unordered marching-squares segments into polylines. Segment ends
 * (`2 × segment + 0` for a, `+ 1` for b) sharing a point are linked in a list per point, found
 * through a hash table of the points.
 */
function chainSegments(segments: ContourSegments): Chains {
  const count = segments.length;
  const tableSize = 2 ** Math.ceil(Math.log2(count * 2 + 1));
  const pointX = new Int32Array(tableSize);
  const pointY = new Int32Array(tableSize);
  const firstAt = new Int32Array(tableSize).fill(-1);
  const pointOf = new Int32Array(count * 2);
  const nextEnd = new Int32Array(count * 2);
  for (let end = 0; end < count * 2; end++) {
    const x = quantized(segments.coordinate(end >> 1, (end & 1) * 2));
    const y = quantized(segments.coordinate(end >> 1, (end & 1) * 2 + 1));
    let point = Math.imul(Math.imul(x, 0x9e3779b1) ^ y, 0x85ebca6b) >>> 0;
    point = (point ^ (point >>> 15)) & (tableSize - 1);
    while (firstAt[point] !== -1 && (pointX[point] !== x || pointY[point] !== y)) {
      point = (point + 1) & (tableSize - 1);
    }
    pointX[point] = x;
    pointY[point] = y;
    pointOf[end] = point;
    nextEnd[end] = firstAt[point] as number;
    firstAt[point] = end;
  }
  const used = new Uint8Array(count);
  // A line of n segments has n + 1 points.
  const points = new Float64Array(count * 4);
  let length = 0;
  const addEnd = (end: number) => {
    points[length * 2] = segments.coordinate(end >> 1, (end & 1) * 2);
    points[length * 2 + 1] = segments.coordinate(end >> 1, (end & 1) * 2 + 1);
    length += 1;
  };
  // From the point at segment end `end`, step onto each next unused segment sharing it.
  const walk = (end: number) => {
    let at = end;
    for (;;) {
      let other = firstAt[pointOf[at] as number] as number;
      while (other >= 0 && used[other >> 1]) {
        other = nextEnd[other] as number;
      }
      if (other < 0) {
        return;
      }
      used[other >> 1] = 1;
      // Leave the joined segment by its far end.
      at = other ^ 1;
      addEnd(at);
    }
  };
  const starts = [0];
  for (let index = 0; index < count; index++) {
    if (used[index]) {
      continue;
    }
    used[index] = 1;
    const start = length;
    walk(index * 2);
    for (let a = start, b = length - 1; a < b; a++, b--) {
      for (let k = 0; k < 2; k++) {
        const near = points[a * 2 + k] as number;
        points[a * 2 + k] = points[b * 2 + k] as number;
        points[b * 2 + k] = near;
      }
    }
    addEnd(index * 2);
    addEnd(index * 2 + 1);
    walk(index * 2 + 1);
    starts.push(length);
  }
  return { points, starts };
}

/**
 * How a marched line becomes a drawn curve. Knots sit on the true level at least
 * `knotSpacing` world units apart; the curve between two of them leaves and enters along the
 * surface's own tangents, cut so that no joint turns more than `jointTurn` radians and no
 * piece leaves the curve by more than `bulge` world units (a quarter pixel on a 3x phone).
 */
const TRACE = {
  knotSpacing: 20,
  /** The least knots round a closed loop: a small ring's stand closer than `knotSpacing`. */
  ringKnots: 8,
  jointTurn: 0.09,
  bulge: 0.08,
  /**
   * A span turning more than `splitTurn`, or whose middle strays more than `stray` world units
   * from the level, is split there, at most `splits` times over. The middle may move `reach`
   * of the span's chord to arrive; farther is another branch of the level.
   */
  splitTurn: 0.35,
  stray: 0.3,
  reach: 0.5,
  splits: 4,
  /** A shorter span that turns more than `pinchTurn` is a level pinching at a saddle. */
  shortestSpan: 3,
  pinchTurn: 1.6,
  /**
   * Two knots turned farther than `pinchTurn` may stand on either flank of a narrow tongue whose tip
   * no cell of the grid saw. The tracer walks the level round it, `walkStep` world units at a time
   * and at most `walkSteps`; a walk that never comes to the second knot is a saddle, left as marched.
   * What the grid saw of the tip it marched as a loop of its own: a loop that lies within `walkedNear`
   * of such a walk all the way round is that tip again.
   */
  walkStep: 4,
  walkSteps: 500,
  walkedNear: 3,
  /** The most Newton steps onto the level, and the height error at which a point has arrived. */
  settleSteps: 6,
  settled: 1e-6,
  /** Below this slope the surface has no usable tangent and the line's own chord stands in. */
  flatSlope: 1e-5,
  /** A closed loop shorter than this has no ledge to see. */
  shortestLoop: 6,
} as const;

/** A closed loop shorter than this, about two seconds round, would only spin a locked ship. */
const SHORTEST_RIDE = 480;

/** Whether Contour Lock may catch `segment` of `level`: a knoll's small ring is drawn, never ridden. */
export function isRideable(level: ContourLevel, segment: ContourSegment): boolean {
  const rail = level.rails[segment.rail];
  return rail === undefined || !rail.closed || rail.length >= SHORTEST_RIDE;
}

/** The ground a patch was marched over: every marched point lies on one of its grid's edges. */
export interface MarchedGround {
  field: Heightfield;
  /** The control heights under the patch. */
  controls: ControlBlock;
  originX: number;
  originY: number;
  cell: number;
  /** Cells per side, and the height at each of the (gridSize + 1)² grid points. */
  gridSize: number;
  heights: Float64Array;
}

/**
 * `Math.hypot` of two numbers. That is a call that returns its answer as an object: over the
 * lengths of one patch, a fifth of the whole cost.
 */
function lengthOf(dx: number, dy: number): number {
  const across = Math.abs(dx);
  const down = Math.abs(dy);
  const longer = Math.max(across, down);
  const share = Math.min(across, down) / (longer || 1);
  return longer * Math.sqrt(1 + share * share);
}

function angleBetween(ax: number, ay: number, bx: number, by: number): number {
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
}

/** How long the marched line through `points` `from` to `to` is. */
function marchedLength(points: Float64Array, from: number, to: number): number {
  let length = 0;
  for (let k = from + 1; k < to; k++) {
    length += lengthOf(
      (points[k * 2] as number) - (points[k * 2 - 2] as number),
      (points[k * 2 + 1] as number) - (points[k * 2 - 1] as number)
    );
  }
  return length;
}

/** One chained line: points `from` to `to`, and whether it ends where it began. */
interface MarchedLine {
  from: number;
  to: number;
  closed: boolean;
}

/**
 * A level's lines in the order they are traced: open lines, then loops from the longest down, so the
 * land a tongue belongs to is always traced before the loose tip of it.
 */
function longestFirst(points: Float64Array, starts: readonly number[]): MarchedLine[] {
  const lines: MarchedLine[] = [];
  for (let line = 0; line + 1 < starts.length; line++) {
    const from = starts[line] as number;
    const to = starts[line + 1] as number;
    const meets = (axis: number) =>
      quantized(points[from * 2 + axis] as number) ===
      quantized(points[(to - 1) * 2 + axis] as number);
    lines.push({ from, to, closed: to - from > 3 && meets(0) && meets(1) });
  }
  const size = ({ from, to, closed }: MarchedLine) => (closed ? to - from : Infinity);
  return lines.sort((a, b) => (size(a) === size(b) ? 0 : size(b) - size(a)));
}

/** One knot's row: x, y, then the unit tangent along the line, then the slope of the ground there. */
const KNOT = 6;

/**
 * Turns marched cell segments into the smooth lines they sample: chain them, settle the points
 * onto the true level and curve between them along the surface's own tangents. The result
 * follows the very line a locked ship flies and the very edge the relief shades, with no corner
 * to see at any zoom. It works in numbers side by side: an object for every point of a patch
 * would be megabytes to collect.
 */
class RailTracer {
  /** The knots of the line being traced; past them, the middle knot of a split at each depth. */
  private knots = new Float64Array(128 * KNOT);
  private knotCount = 0;
  /** The knots of the walk round one tongue. */
  private readonly walked = new Float64Array(TRACE.walkSteps * KNOT);
  /** x and y of every point walked so far on the level being traced. */
  private rounded: number[] = [];
  private readonly point: SurfacePoint = { x: 0, y: 0, height: 0, slopeX: 0, slopeY: 0 };
  private along = 0;
  private readonly traced = new ContourSegments();
  private readonly ground: MarchedGround;
  private height = 0;

  constructor(ground: MarchedGround) {
    this.ground = ground;
  }

  /** Trace `level` in place. Yields after each line. */
  *trace(level: ContourLevel): Generator<void> {
    const { traced } = this;
    this.height = level.height;
    traced.truncate(0);
    const rails: ContourRail[] = [];
    this.rounded.length = 0;
    const { points, starts } = chainSegments(level.segments);
    for (const { from, to, closed } of longestFirst(points, starts)) {
      if (closed && this.alreadyWalked(points, from, to)) {
        continue;
      }
      this.placeKnots(points, from, closed ? to - 1 : to, closed);
      const start = traced.length;
      const rail = rails.length;
      this.along = 0;
      for (let k = 1; k < this.knotCount; k++) {
        this.curveSpan(k - 1, k, rail, 0);
      }
      if (closed && this.knotCount > 2) {
        this.curveSpan(this.knotCount - 1, 0, rail, 0);
      }
      if (closed && this.along < TRACE.shortestLoop) {
        traced.truncate(start);
      } else if (traced.length > start) {
        rails.push({ length: this.along, closed });
      }
      yield;
    }
    level.segments = traced.copy();
    level.rails = rails;
  }

  /** Write `point` into row `knot`. */
  private keep(knot: number): void {
    const { knots, point } = this;
    const at = knot * KNOT;
    knots[at] = point.x;
    knots[at + 1] = point.y;
    knots[at + 4] = point.slopeX;
    knots[at + 5] = point.slopeY;
  }

  /** How far `point` lies from row `knot`. */
  private distanceTo(knot: number): number {
    const at = knot * KNOT;
    const dx = this.point.x - (this.knots[at] as number);
    return lengthOf(dx, this.point.y - (this.knots[at + 1] as number));
  }

  /**
   * The knots of the line through `points` `from` to `to`, on the level and evenly enough spaced
   * to curve between.
   */
  private placeKnots(points: Float64Array, from: number, to: number, closed: boolean): void {
    const room = (to - from + TRACE.splits) * KNOT;
    if (this.knots.length < room) {
      this.knots = new Float64Array(room * 2);
    }
    const spacing = closed
      ? Math.min(TRACE.knotSpacing, marchedLength(points, from, to) / TRACE.ringKnots)
      : TRACE.knotSpacing;
    let count = 0;
    for (let k = from; k < to; k++) {
      this.crossEdge(points[k * 2] as number, points[k * 2 + 1] as number);
      if (count > 0 && this.distanceTo(count - 1) < spacing) {
        // An open line keeps its very end so neighbouring patches meet there.
        if (closed || k < to - 1 || count < 2) {
          continue;
        }
        count -= 1;
      }
      this.keep(count);
      count += 1;
    }
    const { knots } = this;
    const gap = (a: number, b: number, axis: number) =>
      (knots[b * KNOT + axis] as number) - (knots[a * KNOT + axis] as number);
    if (closed && count > 3 && lengthOf(gap(0, count - 1, 0), gap(0, count - 1, 1)) < spacing) {
      count -= 1;
    }
    this.knotCount = count;
    for (let k = 0; k < count; k++) {
      const before = closed ? (k + count - 1) % count : Math.max(0, k - 1);
      const after = closed ? (k + 1) % count : Math.min(count - 1, k + 1);
      const cx = gap(before, after, 0);
      const cy = gap(before, after, 1);
      const chord = lengthOf(cx, cy) || 1;
      this.aim(k, cx / chord, cy / chord);
    }
    this.roundTongues(closed);
  }

  /** Walk the level round every tongue the knots stand on either side of, and add its knots. */
  private roundTongues(closed: boolean): void {
    const spans = this.knotCount - (closed ? 0 : 1);
    if (this.knotCount < 3) {
      return;
    }
    for (let k = spans - 1; k >= 0; k--) {
      const next = (k + 1) % this.knotCount;
      const walked = this.turnBetween(k, next) > TRACE.pinchTurn ? this.walk(k, next) : 0;
      if (walked === 0) {
        continue;
      }
      const at = (k + 1) * KNOT;
      const room = (this.knotCount + walked + TRACE.splits) * KNOT;
      if (this.knots.length < room) {
        const grown = new Float64Array(room * 2);
        grown.set(this.knots);
        this.knots = grown;
      }
      this.knots.copyWithin(at + walked * KNOT, at, this.knotCount * KNOT);
      this.knots.set(this.walked.subarray(0, walked * KNOT), at);
      this.knotCount += walked;
      for (let step = 0; step < walked; step++) {
        this.rounded.push(
          this.walked[step * KNOT] as number,
          this.walked[step * KNOT + 1] as number
        );
      }
    }
  }

  /** Whether the loop through `points` `from` to `to` is the tip of a tongue a line before it went round. */
  private alreadyWalked(points: Float64Array, from: number, to: number): boolean {
    const { point, rounded } = this;
    for (let k = from; k < to; k++) {
      this.crossEdge(points[k * 2] as number, points[k * 2 + 1] as number);
      let near = false;
      for (let at = 0; at < rounded.length && !near; at += 2) {
        const dx = (rounded[at] as number) - point.x;
        const dy = (rounded[at + 1] as number) - point.y;
        near = dx * dx + dy * dy < TRACE.walkedNear * TRACE.walkedNear;
      }
      if (!near) {
        return false;
      }
    }
    return true;
  }

  /** How far the line turns from row `a` to row `b`. */
  private turnBetween(a: number, b: number): number {
    const { knots } = this;
    const of = (knot: number, column: number) => knots[knot * KNOT + column] as number;
    const dx = of(b, 0) - of(a, 0);
    const dy = of(b, 1) - of(a, 1);
    return angleBetween(of(a, 2), of(a, 3), dx, dy) + angleBetween(dx, dy, of(b, 2), of(b, 3));
  }

  /**
   * Follow the level from row `a` to row `b`, uphill always on the same hand. Returns how many knots
   * between the two it left in `walked`: 0 if it never got there.
   */
  private walk(a: number, b: number): number {
    const { knots, point, walked } = this;
    let tx = knots[a * KNOT + 2] as number;
    let ty = knots[a * KNOT + 3] as number;
    const hand = Math.sign(
      tx * (knots[a * KNOT + 5] as number) - ty * (knots[a * KNOT + 4] as number)
    );
    point.x = knots[a * KNOT] as number;
    point.y = knots[a * KNOT + 1] as number;
    for (let step = 0; step < TRACE.walkSteps; step++) {
      if (this.distanceTo(b) < TRACE.walkStep * 1.5) {
        return step;
      }
      point.x += tx * TRACE.walkStep;
      point.y += ty * TRACE.walkStep;
      if (!this.settle(TRACE.walkStep)) {
        return 0;
      }
      const steep = lengthOf(point.slopeX, point.slopeY);
      tx = (point.slopeY * hand) / steep;
      ty = (-point.slopeX * hand) / steep;
      walked.set([point.x, point.y, tx, ty, point.slopeX, point.slopeY], step * KNOT);
    }
    return 0;
  }

  /**
   * Slide the marched point (`x`, `y`) along its lattice edge to where the surface truly
   * crosses the level, into `point`. The edge brackets the crossing, so the point can neither
   * leave its edge nor swap places with a neighbour.
   */
  private crossEdge(x: number, y: number): void {
    const { ground, point, height } = this;
    const { originX, originY, cell, gridSize, heights } = ground;
    const u = (x - originX) / cell;
    const v = (y - originY) / cell;
    const alongX = Math.abs(v - Math.round(v)) < Math.abs(u - Math.round(u));
    const base = Math.floor(alongX ? u : v);
    const line = Math.round(alongX ? v : u);
    const fixed = (alongX ? originY : originX) + line * cell;
    const from = (alongX ? originX : originY) + base * cell;
    const start = alongX ? line * (gridSize + 1) + base : base * (gridSize + 1) + line;
    const startsLow = (heights[start] as number) < height;
    let low = 0;
    let high = 1;
    let t = (alongX ? u : v) - base;
    for (let step = 0; ; step++) {
      const slid = from + t * cell;
      point.x = alongX ? slid : fixed;
      point.y = alongX ? fixed : slid;
      sampleBlock(ground.field, ground.controls, point);
      const error = point.height - height;
      if (step === TRACE.settleSteps || Math.abs(error) < TRACE.settled) {
        return;
      }
      if (error < 0 === startsLow) {
        low = t;
      } else {
        high = t;
      }
      const slope = (alongX ? point.slopeX : point.slopeY) * cell;
      const next = Math.abs(slope) > 1e-9 ? t - error / slope : (low + high) / 2;
      t = next > low && next < high ? next : (low + high) / 2;
    }
  }

  /**
   * Walk `point` down the slope onto the level; false when that would carry it farther than
   * `reach`, as it does across a saddle.
   */
  private settle(reach: number): boolean {
    const { ground, point, height } = this;
    const { x, y } = point;
    for (let step = 0; ; step++) {
      sampleBlock(ground.field, ground.controls, point);
      if (step === TRACE.settleSteps) {
        break;
      }
      const { slopeX, slopeY } = point;
      const steep = slopeX * slopeX + slopeY * slopeY;
      if (steep < TRACE.flatSlope * TRACE.flatSlope) {
        return false;
      }
      if (Math.abs(height - point.height) < TRACE.settled) {
        break;
      }
      const share = (height - point.height) / steep;
      point.x += slopeX * share;
      point.y += slopeY * share;
    }
    return lengthOf(point.x - x, point.y - y) <= reach;
  }

  /** Aim row `knot` along the level through it, the way (`dx`, `dy`) runs. */
  private aim(knot: number, dx: number, dy: number): void {
    const { knots } = this;
    const at = knot * KNOT;
    const slopeX = knots[at + 4] as number;
    const slopeY = knots[at + 5] as number;
    const steep = lengthOf(slopeX, slopeY);
    const way = Math.sign(slopeX * dy - slopeY * dx) || 1;
    knots[at + 2] = steep < TRACE.flatSlope ? dx : (-slopeY * way) / steep;
    knots[at + 3] = steep < TRACE.flatSlope ? dy : (slopeX * way) / steep;
  }

  /**
   * Add the curve from row `a` to row `b`. A bend tighter than the knots around it can describe
   * gets a knot of its own first.
   */
  private curveSpan(a: number, b: number, rail: number, depth: number): void {
    const { knots, point, traced } = this;
    const ax = knots[a * KNOT] as number;
    const ay = knots[a * KNOT + 1] as number;
    const atx = knots[a * KNOT + 2] as number;
    const aty = knots[a * KNOT + 3] as number;
    const bx = knots[b * KNOT] as number;
    const by = knots[b * KNOT + 1] as number;
    const btx = knots[b * KNOT + 2] as number;
    const bty = knots[b * KNOT + 3] as number;
    const dx = bx - ax;
    const dy = by - ay;
    const chord = lengthOf(dx, dy);
    if (chord < 1e-6) {
      return;
    }
    const turn = angleBetween(atx, aty, dx, dy) + angleBetween(dx, dy, btx, bty);
    // The Hermite tangent length that reproduces a circular arc of this turn.
    const pull = (2 * chord) / (1 + Math.cos(Math.min(turn, Math.PI) / 2));
    // Where a level pinches at a saddle two knots can all but touch: join them straight.
    const stub = chord < TRACE.shortestSpan && turn > TRACE.pinchTurn;
    const cuts = stub
      ? 1
      : Math.max(
          1,
          Math.ceil(turn / TRACE.jointTurn),
          Math.ceil(Math.sqrt((chord * turn) / 8 / TRACE.bulge))
        );
    // Cut 0 is the middle of the curve, tried first as a knot of its own.
    let px = ax;
    let py = ay;
    for (let cut = depth < TRACE.splits && !stub ? 0 : 1; cut <= cuts; cut++) {
      let x = bx;
      let y = by;
      if (cut < cuts) {
        const t = cut === 0 ? 0.5 : cut / cuts;
        const t2 = t * t;
        const t3 = t2 * t;
        const h0 = 2 * t3 - 3 * t2 + 1;
        const h1 = (t3 - 2 * t2 + t) * pull;
        const h2 = 3 * t2 - 2 * t3;
        const h3 = (t3 - t2) * pull;
        x = h0 * ax + h1 * atx + h2 * bx + h3 * btx;
        y = h0 * ay + h1 * aty + h2 * by + h3 * bty;
      }
      if (cut === 0) {
        point.x = x;
        point.y = y;
        if (
          this.settle(chord * TRACE.reach) &&
          (turn > TRACE.splitTurn || lengthOf(point.x - x, point.y - y) > TRACE.stray)
        ) {
          const middle = this.knotCount + depth;
          this.keep(middle);
          this.aim(middle, dx / chord, dy / chord);
          this.curveSpan(a, middle, rail, depth + 1);
          this.curveSpan(middle, b, rail, depth + 1);
          return;
        }
        continue;
      }
      traced.add(px, py, x, y, rail, this.along);
      this.along += lengthOf(x - px, y - py);
      px = x;
      py = y;
    }
  }
}

/** Turn the marched `levels` into rails, in place. Yields after each line of a level. */
export function* traceContourRails(
  ground: MarchedGround,
  levels: readonly ContourLevel[]
): Generator<void> {
  const tracer = new RailTracer(ground);
  for (const level of levels) {
    yield* tracer.trace(level);
  }
}
