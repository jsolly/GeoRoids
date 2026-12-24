import type { Position } from '../../shared-types';
import type {
  ContourSegments,
  ContourSegment as Segment,
} from '../physics/terrain/contourSegments';
import type { ContourLevel } from '../physics/terrain/contours';

interface View {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  pad: number;
}
interface LevelIndex {
  /** `ordinals[starts[c]]` to `ordinals[starts[c + 1]]` are the segments in cell c, row by row. */
  starts: Int32Array;
  ordinals: Int32Array;
  columns: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface QueryResult {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  candidates: readonly Segment[];
}

const CELL_SIZE = 256;
// Terrain sessions replace this array when their immutable contour geometry changes.
const cache = new WeakMap<readonly ContourLevel[], (LevelIndex | undefined)[]>();

function indexFor(levels: readonly ContourLevel[], ordinal: number): LevelIndex | undefined {
  let indices = cache.get(levels);
  if (!indices) {
    indices = [];
    cache.set(levels, indices);
  }
  const level = levels[ordinal];
  if (level) {
    indices[ordinal] ??= buildIndex(level.segments);
  }
  return indices[ordinal];
}

/** Build one level's viewport candidate grid off the crossing frame. */
export function warmContourSpatialIndex(levels: readonly ContourLevel[], ordinal: number): void {
  indexFor(levels, ordinal);
}

function cellOf(coordinate: number): number {
  return Math.floor(coordinate / CELL_SIZE);
}

function buildIndex(segments: ContourSegments): LevelIndex {
  // The cells each segment's bounding box covers: endpoint-only buckets would lose crossing lines.
  const boxes = new Int32Array(segments.length * 4);
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let ordinal = 0; ordinal < segments.length; ordinal++) {
    const ax = segments.coordinate(ordinal, 0);
    const ay = segments.coordinate(ordinal, 1);
    const bx = segments.coordinate(ordinal, 2);
    const by = segments.coordinate(ordinal, 3);
    const minX = cellOf(Math.min(ax, bx));
    const maxX = cellOf(Math.max(ax, bx));
    const minY = cellOf(Math.min(ay, by));
    const maxY = cellOf(Math.max(ay, by));
    boxes[ordinal * 4] = minX;
    boxes[ordinal * 4 + 1] = maxX;
    boxes[ordinal * 4 + 2] = minY;
    boxes[ordinal * 4 + 3] = maxY;
    left = Math.min(left, minX);
    right = Math.max(right, maxX);
    top = Math.min(top, minY);
    bottom = Math.max(bottom, maxY);
  }
  const columns = segments.length > 0 ? right - left + 1 : 0;
  const rows = segments.length > 0 ? bottom - top + 1 : 0;
  const starts = new Int32Array(columns * rows + 1);
  const eachCell = (visit: (cell: number, ordinal: number) => void) => {
    for (let ordinal = 0; ordinal < segments.length; ordinal++) {
      const minX = boxes[ordinal * 4] as number;
      const maxX = boxes[ordinal * 4 + 1] as number;
      const minY = boxes[ordinal * 4 + 2] as number;
      const maxY = boxes[ordinal * 4 + 3] as number;
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          visit((y - top) * columns + x - left, ordinal);
        }
      }
    }
  };
  eachCell((cell) => {
    starts[cell + 1] = (starts[cell + 1] as number) + 1;
  });
  for (let cell = 0; cell < columns * rows; cell++) {
    starts[cell + 1] = (starts[cell + 1] as number) + (starts[cell] as number);
  }
  const ordinals = new Int32Array(starts[columns * rows] as number);
  const filled = starts.slice();
  eachCell((cell, ordinal) => {
    const at = filled[cell] as number;
    ordinals[at] = ordinal;
    filled[cell] = at + 1;
  });
  return { starts, ordinals, columns, minX: left, maxX: right, minY: top, maxY: bottom };
}

/** Marks the segments one query has found, by the query's number; grows to the largest level. */
let foundBy = new Int32Array(1024);
let queryNumber = 0;

/** The segments in the cells from (`minX`, `minY`) to (`maxX`, `maxY`), each once, in source order. */
function segmentsIn(
  segments: ContourSegments,
  index: LevelIndex,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): Segment[] {
  if (minX > maxX) {
    return [];
  }
  if (foundBy.length < segments.length) {
    foundBy = new Int32Array(segments.length * 2);
  }
  queryNumber += 1;
  let first = segments.length;
  let last = -1;
  for (let y = minY; y <= maxY; y++) {
    const row = (y - index.minY) * index.columns - index.minX;
    // A row's cells lie side by side.
    const from = index.starts[row + minX] as number;
    const to = index.starts[row + maxX + 1] as number;
    for (let at = from; at < to; at++) {
      const ordinal = index.ordinals[at] as number;
      foundBy[ordinal] = queryNumber;
      first = Math.min(first, ordinal);
      last = Math.max(last, ordinal);
    }
  }
  const found: Segment[] = [];
  for (let ordinal = first; ordinal <= last; ordinal++) {
    if (foundBy[ordinal] === queryNumber) {
      found.push(segments.at(ordinal));
    }
  }
  return found;
}

/**
 * The point of any level's lines nearest (`x`, `y`), or null when there are none. `penalty` is
 * added to the square of a point's distance, so a caller can prefer some points to others.
 * Searches outward cell by cell and stops where nothing farther can be nearer.
 */
export function nearestContourPoint(
  levels: readonly ContourLevel[],
  x: number,
  y: number,
  penalty: (x: number, y: number) => number
): Position | null {
  const column = cellOf(x);
  const row = cellOf(y);
  let rings = -1;
  for (let ordinal = 0; ordinal < levels.length; ordinal++) {
    const index = indexFor(levels, ordinal);
    if (index && index.columns > 0) {
      const across = Math.max(column - index.minX, index.maxX - column);
      rings = Math.max(rings, across, row - index.minY, index.maxY - row);
    }
  }
  let nearest = Infinity;
  const found = { x: 0, y: 0 };
  for (let ring = 0; ring <= rings; ring++) {
    for (let ordinal = 0; ordinal < levels.length; ordinal++) {
      const { segments } = levels[ordinal] as ContourLevel;
      const index = indexFor(levels, ordinal) as LevelIndex;
      const { starts, ordinals, columns, minX, maxX, minY, maxY } = index;
      for (let cy = Math.max(minY, row - ring); cy <= Math.min(maxY, row + ring); cy++) {
        const whole = Math.abs(cy - row) === ring;
        for (let cx = column - ring; cx <= column + ring; cx += whole ? 1 : ring * 2) {
          if (cx < minX || cx > maxX) {
            continue;
          }
          const cell = (cy - minY) * columns + cx - minX;
          const to = starts[cell + 1] as number;
          for (let at = starts[cell] as number; at < to; at++) {
            const segment = ordinals[at] as number;
            const ax = segments.coordinate(segment, 0);
            const ay = segments.coordinate(segment, 1);
            const dx = segments.coordinate(segment, 2) - ax;
            const dy = segments.coordinate(segment, 3) - ay;
            const square = dx * dx + dy * dy;
            const along = square > 0 ? ((x - ax) * dx + (y - ay) * dy) / square : 0;
            const share = Math.max(0, Math.min(1, along));
            const px = ax + dx * share;
            const py = ay + dy * share;
            const distance = (px - x) ** 2 + (py - y) ** 2;
            if (distance < nearest) {
              const score = distance + penalty(px, py);
              if (score < nearest) {
                nearest = score;
                found.x = px;
                found.y = py;
              }
            }
          }
        }
      }
    }
    const searched = Math.min(
      x - (column - ring) * CELL_SIZE,
      (column + ring + 1) * CELL_SIZE - x,
      y - (row - ring) * CELL_SIZE,
      (row + ring + 1) * CELL_SIZE - y
    );
    if (nearest <= searched * searched) {
      break;
    }
  }
  return nearest < Infinity ? found : null;
}

/** Each consumer retains one rectangle per level without competing with other queries. */
export function createContourQuery() {
  const queries = new WeakMap<readonly ContourLevel[], QueryResult[]>();
  return (levels: readonly ContourLevel[], levelOrdinal: number, view: View): readonly Segment[] =>
    contourCandidates(queries, levels, levelOrdinal, view);
}

/** Conservative viewport candidates in source order; Canvas clips the cached path. */
function contourCandidates(
  queries: WeakMap<readonly ContourLevel[], QueryResult[]>,
  levels: readonly ContourLevel[],
  levelOrdinal: number,
  view: View
): readonly Segment[] {
  const level = levels[levelOrdinal];
  const index = indexFor(levels, levelOrdinal);
  if (!level || !index) {
    return [];
  }
  const halfWidth = (view.width / 2 + view.pad) / view.scale;
  const halfHeight = (view.height / 2 + view.pad) / view.scale;
  // Inverting the screen transform can round across a cell boundary. Expand rather
  // than risk dropping a segment that the original screen-space predicate includes.
  const epsilon =
    Number.EPSILON * 16 * Math.max(1, Math.abs(view.x), Math.abs(view.y), halfWidth, halfHeight);
  const minX = Math.max(index.minX, Math.floor((view.x - halfWidth - epsilon) / CELL_SIZE));
  const maxX = Math.min(index.maxX, Math.floor((view.x + halfWidth + epsilon) / CELL_SIZE));
  const minY = Math.max(index.minY, Math.floor((view.y - halfHeight - epsilon) / CELL_SIZE));
  const maxY = Math.min(index.maxY, Math.floor((view.y + halfHeight + epsilon) / CELL_SIZE));
  // Candidate membership depends only on these cells. Reuse its identity so the
  // renderer can retain a world-space path while the camera moves within them.
  let results = queries.get(levels);
  if (!results) {
    results = [];
    queries.set(levels, results);
  }
  const previous = results[levelOrdinal];
  if (
    previous &&
    previous.minX === minX &&
    previous.maxX === maxX &&
    previous.minY === minY &&
    previous.maxY === maxY
  ) {
    return previous.candidates;
  }
  const candidates = segmentsIn(level.segments, index, minX, maxX, minY, maxY);
  // Retain one result per level, not every camera position. Publish a new array
  // when the cells change so a caller's previous result remains valid.
  results[levelOrdinal] = { minX, maxX, minY, maxY, candidates };
  return candidates;
}
