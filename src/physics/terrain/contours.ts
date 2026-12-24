import {
  createHeightGrid,
  type Heightfield,
  type SurfaceSample,
  sampleSurface,
} from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';

interface ContourSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /**
   * Which connected line of its level the segment belongs to (an index into
   * `ContourLevel.rails`), and how far along that line it starts. Set once
   * `traceContourRails` has traced the level.
   */
  rail?: number;
  along?: number;
}

/** One connected line of a level: a level can cross a patch as several separate lines. */
interface ContourRail {
  /** World units from end to end, or once round a closed loop. */
  length: number;
  closed: boolean;
}

export interface ContourLevel {
  index: number;
  height: number;
  segments: ContourSegment[];
  /** Empty until `traceContourRails` has traced the level. */
  rails: ContourRail[];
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
    levels.push({ index: li + phase, height: (li + phase) * interval, segments: [], rails: [] });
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
 * How a marched line becomes a drawn curve. Knots sit on the true level at least
 * `knotSpacing` world units apart; the curve between two of them leaves and enters along the
 * surface's own tangents, cut so that no joint turns more than `jointTurn` radians and no
 * piece leaves the curve by more than `bulge` world units (a quarter pixel on a 3x phone).
 */
const TRACE = {
  knotSpacing: 20,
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
  /** The most Newton steps onto the level, and the height error at which a point has arrived. */
  settleSteps: 6,
  settled: 1e-6,
  /** Below this slope the surface has no usable tangent and the line's own chord stands in. */
  flatSlope: 1e-5,
  /**
   * A closed loop shorter than this rings a knoll narrower than a hull: a speck, left out.
   */
  shortestLoop: 110,
} as const;

/** A closed loop shorter than this, about two seconds round, would only spin a locked ship. */
const SHORTEST_RIDE = 480;

/** Whether Contour Lock may catch `segment` of `level`: a knoll's small ring is drawn, never ridden. */
export function isRideable(level: ContourLevel, segment: ContourSegment): boolean {
  const rail = level.rails?.[segment.rail ?? -1];
  return rail === undefined || !rail.closed || rail.length >= SHORTEST_RIDE;
}

const surface: SurfaceSample = { height: 0, slopeX: 0, slopeY: 0 };

interface Knot {
  x: number;
  y: number;
  /** Unit tangent along the line. */
  tx: number;
  ty: number;
}

/** The lattice a patch was marched on: every marched point lies on one of its edges. */
interface MarchLattice {
  originX: number;
  originY: number;
  cell: number;
}

/**
 * Slide a marched point along its lattice edge to where the surface truly crosses the
 * level. The edge brackets the crossing, so the point can neither leave its edge nor
 * swap places with a neighbour.
 */
function crossEdge(
  field: Heightfield,
  lattice: MarchLattice,
  x: number,
  y: number,
  height: number
): Knot {
  const { originX, originY, cell } = lattice;
  const u = (x - originX) / cell;
  const v = (y - originY) / cell;
  const alongX = Math.abs(v - Math.round(v)) < Math.abs(u - Math.round(u));
  const base = Math.floor(alongX ? u : v);
  const fixed = alongX ? originY + Math.round(v) * cell : originX + Math.round(u) * cell;
  const from = (alongX ? originX : originY) + base * cell;
  const rise = (share: number) => {
    const at = from + share * cell;
    sampleSurface(field, alongX ? at : fixed, alongX ? fixed : at, surface);
    return surface.height - height;
  };
  let low = 0;
  let high = 1;
  const lowSign = Math.sign(rise(0));
  let t = (alongX ? u : v) - base;
  for (let step = 0; step < TRACE.settleSteps; step++) {
    const error = rise(t);
    if (Math.abs(error) < TRACE.settled) {
      break;
    }
    if (Math.sign(error) === lowSign) {
      low = t;
    } else {
      high = t;
    }
    const slope = (alongX ? surface.slopeX : surface.slopeY) * cell;
    const next = Math.abs(slope) > 1e-9 ? t - error / slope : (low + high) / 2;
    t = next > low && next < high ? next : (low + high) / 2;
  }
  const at = from + t * cell;
  return { x: alongX ? at : fixed, y: alongX ? fixed : at, tx: 0, ty: 0 };
}

/**
 * Walk `knot` down the slope onto the level; false when that would carry it farther than
 * `reach`, as it does across a saddle.
 */
function settle(field: Heightfield, knot: Knot, height: number, reach: number): boolean {
  const { x, y } = knot;
  for (let step = 0; step < TRACE.settleSteps; step++) {
    sampleSurface(field, knot.x, knot.y, surface);
    const steep = surface.slopeX * surface.slopeX + surface.slopeY * surface.slopeY;
    if (steep < TRACE.flatSlope * TRACE.flatSlope) {
      return false;
    }
    if (Math.abs(height - surface.height) < TRACE.settled) {
      break;
    }
    const share = (height - surface.height) / steep;
    knot.x += surface.slopeX * share;
    knot.y += surface.slopeY * share;
  }
  return Math.hypot(knot.x - x, knot.y - y) <= reach;
}

/** Aim a knot along the level through it, the way (`dx`, `dy`) runs. */
function tangentAt(field: Heightfield, knot: Knot, dx: number, dy: number): void {
  knot.tx = dx;
  knot.ty = dy;
  sampleSurface(field, knot.x, knot.y, surface);
  const steep = Math.hypot(surface.slopeX, surface.slopeY);
  if (steep < TRACE.flatSlope) {
    return;
  }
  const way = Math.sign(surface.slopeX * dy - surface.slopeY * dx) || 1;
  knot.tx = (-surface.slopeY * way) / steep;
  knot.ty = (surface.slopeX * way) / steep;
}

/** The knots of one chained line, on the level and evenly enough spaced to curve between. */
function knotsOf(
  field: Heightfield,
  lattice: MarchLattice,
  chain: readonly number[],
  height: number,
  closed: boolean
): Knot[] {
  const knots: Knot[] = [];
  const points = chain.length / 2 - (closed ? 1 : 0);
  for (let k = 0; k < points; k++) {
    const knot = crossEdge(
      field,
      lattice,
      chain[k * 2] as number,
      chain[k * 2 + 1] as number,
      height
    );
    const previous = knots.at(-1);
    if (
      previous !== undefined &&
      Math.hypot(knot.x - previous.x, knot.y - previous.y) < TRACE.knotSpacing
    ) {
      // An open line keeps its very end so neighbouring patches meet there.
      if (closed || k < points - 1 || knots.length < 2) {
        continue;
      }
      knots.pop();
    }
    knots.push(knot);
  }
  const first = knots[0];
  const last = knots.at(-1);
  if (
    closed &&
    knots.length > 3 &&
    first !== undefined &&
    last !== undefined &&
    Math.hypot(last.x - first.x, last.y - first.y) < TRACE.knotSpacing
  ) {
    knots.pop();
  }
  for (let k = 0; k < knots.length; k++) {
    const knot = knots[k] as Knot;
    const before = knots[closed ? (k + knots.length - 1) % knots.length : Math.max(0, k - 1)];
    const after = knots[closed ? (k + 1) % knots.length : Math.min(knots.length - 1, k + 1)];
    const cx = (after as Knot).x - (before as Knot).x;
    const cy = (after as Knot).y - (before as Knot).y;
    const chord = Math.hypot(cx, cy) || 1;
    tangentAt(field, knot, cx / chord, cy / chord);
  }
  return knots;
}

function angleBetween(ax: number, ay: number, bx: number, by: number): number {
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
}

/** Point `t` of the Hermite curve from `a` to `b` with tangents `pull` long. */
function curvePoint(a: Knot, b: Knot, pull: number, t: number): Knot {
  const t2 = t * t;
  const t3 = t2 * t;
  const h0 = 2 * t3 - 3 * t2 + 1;
  const h1 = (t3 - 2 * t2 + t) * pull;
  const h2 = 3 * t2 - 2 * t3;
  const h3 = (t3 - t2) * pull;
  return {
    x: h0 * a.x + h1 * a.tx + h2 * b.x + h3 * b.tx,
    y: h0 * a.y + h1 * a.ty + h2 * b.y + h3 * b.ty,
    tx: 0,
    ty: 0,
  };
}

/**
 * Append the curve from `a` to `b` to `out`; returns how far along the rail `b` lies. A bend
 * tighter than the knots around it can describe gets a knot of its own first.
 */
function curveSpan(
  field: Heightfield,
  height: number,
  a: Knot,
  b: Knot,
  rail: number,
  from: number,
  out: ContourSegment[],
  depth = 0
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6) {
    return from;
  }
  const turn = angleBetween(a.tx, a.ty, dx, dy) + angleBetween(dx, dy, b.tx, b.ty);
  // The Hermite tangent length that reproduces a circular arc of this turn.
  const pull = (2 * chord) / (1 + Math.cos(Math.min(turn, Math.PI) / 2));
  // Where a level pinches at a saddle two knots can all but touch: join them straight.
  const stub = chord < TRACE.shortestSpan && turn > TRACE.pinchTurn;
  if (depth < TRACE.splits && !stub) {
    const middle = curvePoint(a, b, pull, 0.5);
    const { x, y } = middle;
    if (
      settle(field, middle, height, chord * TRACE.reach) &&
      (turn > TRACE.splitTurn || Math.hypot(middle.x - x, middle.y - y) > TRACE.stray)
    ) {
      tangentAt(field, middle, dx / chord, dy / chord);
      const half = curveSpan(field, height, a, middle, rail, from, out, depth + 1);
      return curveSpan(field, height, middle, b, rail, half, out, depth + 1);
    }
  }
  const cuts = stub
    ? 1
    : Math.max(
        1,
        Math.ceil(turn / TRACE.jointTurn),
        Math.ceil(Math.sqrt((chord * turn) / 8 / TRACE.bulge))
      );
  let along = from;
  let px = a.x;
  let py = a.y;
  for (let cut = 1; cut <= cuts; cut++) {
    const q = cut < cuts ? curvePoint(a, b, pull, cut / cuts) : b;
    out.push({ ax: px, ay: py, bx: q.x, by: q.y, rail, along });
    along += Math.hypot(q.x - px, q.y - py);
    px = q.x;
    py = q.y;
  }
  return along;
}

/**
 * Turn every level's marched cell segments into the smooth lines they sample, in place:
 * chain them, settle the points onto the true level and curve between them along the
 * surface's own tangents. The result follows the very line a locked ship flies and the very
 * edge the relief shades, with no corner to see at any zoom.
 */
export function traceContourRails(
  field: Heightfield,
  lattice: MarchLattice,
  levels: readonly ContourLevel[]
): void {
  for (const level of levels) {
    const traced: ContourSegment[] = [];
    level.rails = [];
    for (const chain of chainSegments(level.segments)) {
      const closed =
        chain.length > 6 &&
        pointKey(chain[0] as number, chain[1] as number) ===
          pointKey(chain[chain.length - 2] as number, chain[chain.length - 1] as number);
      const knots = knotsOf(field, lattice, chain, level.height, closed);
      const start = traced.length;
      const rail = level.rails.length;
      let along = 0;
      for (let k = 1; k < knots.length; k++) {
        along = curveSpan(
          field,
          level.height,
          knots[k - 1] as Knot,
          knots[k] as Knot,
          rail,
          along,
          traced
        );
      }
      if (closed && knots.length > 2) {
        along = curveSpan(
          field,
          level.height,
          knots.at(-1) as Knot,
          knots[0] as Knot,
          rail,
          along,
          traced
        );
      }
      if (traced.length === start) {
        continue;
      }
      if (closed && along < TRACE.shortestLoop) {
        traced.length = start;
        continue;
      }
      level.rails.push({ length: along, closed });
    }
    level.segments = traced;
  }
}
