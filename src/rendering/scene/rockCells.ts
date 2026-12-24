/**
 * Which planes of a rock body each part of the view can meet. A grid lies over
 * the view of a turned rock; each cell holds the list of rows (`rockBodies.ts`)
 * that can show, or bound what shows, within `SEAM_REACH` of any point in it,
 * so a pixel of the WebGL2 rock shader tests some twenty planes, not a hundred.
 *
 * A list never misses a plane, or whole square cells of a rock would drop out
 * and blink as it rolls. It is built from the body's own faces as polygons in
 * space: no point of a body lies farther than 1 from its centre, so while the
 * rock turns `HOLDS` either way no point of a face moves farther than that, and
 * a cell lists every face that comes within its own reach, that turn and
 * `SEAM_REACH` of its middle. A line that misses a convex block near a cell
 * leaves it through an outline edge in the same reach, so a block's listed
 * faces also tell every pixel past its outline that it is outside. Only a block
 * none of whose bare surface comes that near is left out whole.
 */

import {
  BITE_HEADER,
  BLOCK_HEADER,
  clipped,
  type Face,
  MAX_PLANES,
  PLANE_FLOATS,
  type RockBody,
  sidesOf,
  type Turn,
  turned,
  type Vec3,
} from './rockBodies';
import { glslFloat } from './shading';

/** Cells each way, and how far out from the centre they cover; beyond it the border cells serve. */
const GRID = 12;
const GRID_REACH = 1.1;
const CELLS = GRID * GRID;
/** No point of a cell lies farther than this from its middle. */
const CELL_REACH = (GRID_REACH / GRID) * Math.SQRT2;
/** Lists hold while a rock turns up to this far (radians) from where they were written. */
export const LISTS_HOLD = 0.06;
/** Every seam, valley, rim and soft shadow edge ends this near the edge it runs along (unit radius). */
export const SEAM_REACH = 0.17;

/** Entries of one list at most, end mark and all: rows are three to a float. */
const LIST_ENTRIES = 12 * 11;
const ENTRIES_PER_TEXEL = 12;
const END_MARK = 255;
/** One float a cell says where its list starts. The lists come last, each from a texel of its own. */
const START_TEXELS = CELLS / 4;
const LIST_TEXELS = 700;
/**
 * A finer map says how far each of its points lies inside the outline or, under zero, outside it, at
 * the least: only a pixel near the outline need ask the planes where it runs. Three to a float, in
 * `DEPTH_STEP`s from `DEPTH_ZERO`, which is what a point says that cannot tell.
 */
const MAP = GRID * 2;
const MAP_TEXELS = MAP ** 2 / ENTRIES_PER_TEXEL;
const MAP_AT = MAX_PLANES + START_TEXELS;
const DEPTH_STEP = 1 / 100;
const DEPTH_ZERO = 160;
const LISTS_AT = MAP_AT + MAP_TEXELS;
/** Texels of a row of the form texture: the body's planes, then its cells. */
export const ROCK_FORM_TEXELS = LISTS_AT + LIST_TEXELS;
/** A body of one block this small is listed whole in every cell: it may turn any way. */
const WHOLE_ROWS = 24;

type Listed = Face & { row: number };

/** A bit of bare surface: the way it faces and its corners, x, y, z in turn. */
interface Bare {
  readonly n: Readonly<Vec3>;
  readonly points: readonly number[];
}

/** One block or bite as polygons in body axes. */
interface Part {
  readonly header: number;
  readonly bite: boolean;
  readonly faces: readonly (Listed & { points: readonly number[] })[];
  /** What of a block lies in no other block and in no bite, and the walls bites leave in it. */
  readonly bare: readonly Bare[];
}

const EPS = 1e-4;
/** Bits of surface smaller than this are thinner than any drawn line. */
const CRUMB = 1e-5;

function area(points: readonly number[]): number {
  const [ax, ay, az] = points as [number, number, number];
  let x = 0;
  let y = 0;
  let z = 0;
  for (let k = 3; k + 5 < points.length; k += 3) {
    const ux = (points[k] as number) - ax;
    const uy = (points[k + 1] as number) - ay;
    const uz = (points[k + 2] as number) - az;
    const vx = (points[k + 3] as number) - ax;
    const vy = (points[k + 4] as number) - ay;
    const vz = (points[k + 5] as number) - az;
    x += uy * vz - uz * vy;
    y += uz * vx - ux * vz;
    z += ux * vy - uy * vx;
  }
  return Math.hypot(x, y, z) / 2;
}

/** What of a polygon lies in a convex block, or nothing. */
function within(points: readonly number[], block: readonly Face[]): readonly number[] | null {
  let kept = points;
  for (const { n, d } of block) {
    kept = clipped(kept, n, d - EPS);
    if (kept.length < 9) {
      return null;
    }
  }
  return area(kept) > CRUMB ? kept : null;
}

/** Take a convex block out of polygons; one the block does not touch stays whole. */
function clearOf(pieces: readonly (readonly number[])[], block: readonly Face[]) {
  return pieces.flatMap((piece) => {
    if (!within(piece, block)) {
      return [piece];
    }
    const kept: (readonly number[])[] = [];
    let rest = piece;
    for (const { n, d } of block) {
      const past = clipped(rest, [-n[0], -n[1], -n[2]], EPS - d);
      if (past.length >= 9 && area(past) > CRUMB) {
        kept.push(past);
      }
      rest = clipped(rest, n, d - EPS);
      if (rest.length < 9) {
        break;
      }
    }
    return kept;
  });
}

function partsOf({ rows, count }: RockBody): Part[] {
  const groups: { header: number; bite: boolean; faces: Listed[] }[] = [];
  for (let row = 0; row < count; row++) {
    const o = row * PLANE_FLOATS;
    const d = rows[o + 3] as number;
    if (d >= BLOCK_HEADER) {
      groups.push({ header: row, bite: d >= BITE_HEADER, faces: [] });
      continue;
    }
    const x = rows[o] as number;
    const y = rows[o + 1] as number;
    const z = rows[o + 2] as number;
    const scale = Math.hypot(x, y, z);
    (groups.at(-1) as (typeof groups)[number]).faces.push({
      n: [x / scale, y / scale, z / scale],
      d: d / scale,
      tag: scale - 1,
      row,
    });
  }
  const bites = groups.filter(({ bite }) => bite);
  return groups.map(({ header, bite, faces }) => {
    const sides = sidesOf(faces);
    const bare: Bare[] = [];
    if (!bite) {
      for (const { n, points } of sides) {
        let pieces: (readonly number[])[] = [points];
        for (const other of groups) {
          if (other.header !== header) {
            pieces = clearOf(pieces, other.faces);
          }
        }
        for (const piece of pieces) {
          bare.push({ n, points: piece });
        }
      }
      for (const gone of bites) {
        for (const { n, points } of sidesOf(gone.faces)) {
          const wall = within(points, faces);
          if (wall) {
            bare.push({ n: [-n[0], -n[1], -n[2]], points: wall });
          }
        }
      }
    }
    return { header, bite, faces: sides, bare };
  });
}

const parts = new WeakMap<RockBody, readonly Part[]>();

const spans = new Float64Array(CELLS);
const needed = new Uint8Array(CELLS);
const near = new Uint8Array(CELLS);
const lengths = new Uint16Array(CELLS);
const lists = new Uint8Array(CELLS * LIST_ENTRIES);
const opened = new Uint8Array(CELLS);
const depths = new Float64Array(MAP ** 2);
const inside = new Float64Array(MAP ** 2);
const bitten = new Uint8Array(CELLS);
let corners = new Float64Array(96);

function middle(k: number): number {
  return ((k + 0.5) * 2 * GRID_REACH) / GRID - GRID_REACH;
}

/** The column or row of cells whose middles lie at or past `at`. */
function cellFrom(at: number): number {
  return Math.ceil(((at + GRID_REACH) * GRID) / (2 * GRID_REACH) - 0.5);
}

/**
 * Set `near` for every cell whose middle a turned polygon comes within `reach`
 * of, or, where `spans` puts the middle outside the block, within `outside`.
 */
function markNear(
  points: readonly number[],
  turn: Readonly<Turn>,
  reach: number,
  outside: number
): void {
  const count = points.length / 3;
  if (corners.length < count * 2) {
    corners = new Float64Array(count * 2);
  }
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < count; k++) {
    const [x, y] = turned(
      turn,
      points[k * 3] as number,
      points[k * 3 + 1] as number,
      points[k * 3 + 2] as number
    );
    corners[k * 2] = x;
    corners[k * 2 + 1] = y;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  // The middle of a border cell serves the whole view past it.
  const x0 = Math.max(0, cellFrom(left - outside));
  const x1 = Math.min(GRID, cellFrom(right + outside));
  const y0 = Math.max(0, cellFrom(top - outside));
  const y1 = Math.min(GRID, cellFrom(bottom + outside));
  for (let row = y0; row < y1; row++) {
    const y = middle(row);
    for (let column = x0; column < x1; column++) {
      const cell = row * GRID + column;
      const from = (spans[cell] as number) < 0 ? outside : reach;
      if (polygonNear(count, middle(column), y, from * from)) {
        near[cell] = 1;
      }
    }
  }
}

/** Whether (x, y) lies in the convex polygon in `corners` or within the root of `square` of it. */
function polygonNear(count: number, x: number, y: number, square: number): boolean {
  let left = false;
  let right = false;
  let ax = corners[count * 2 - 2] as number;
  let ay = corners[count * 2 - 1] as number;
  for (let k = 0; k < count; k++) {
    const bx = corners[k * 2] as number;
    const by = corners[k * 2 + 1] as number;
    const ex = bx - ax;
    const ey = by - ay;
    const px = x - ax;
    const py = y - ay;
    const side = ex * py - ey * px;
    left ||= side > 0;
    right ||= side < 0;
    const t = Math.min(1, Math.max(0, (px * ex + py * ey) / Math.max(ex * ex + ey * ey, 1e-12)));
    const dx = px - ex * t;
    const dy = py - ey * t;
    if (dx * dx + dy * dy <= square) {
      return true;
    }
    ax = bx;
    ay = by;
  }
  return !(left && right);
}

/**
 * Into `spans`: how far each cell's middle lies inside the outline of a turned block, under zero
 * outside it. And into `depths`, for each point of the map, the most any block says.
 */
function measureInside(part: Part, turn: Readonly<Turn>): void {
  spans.fill(Number.POSITIVE_INFINITY);
  inside.fill(Number.POSITIVE_INFINITY);
  const flat: [number, number][] = [];
  for (const { points } of part.faces) {
    for (let k = 0; k < points.length; k += 3) {
      const [x, y] = turned(
        turn,
        points[k] as number,
        points[k + 1] as number,
        points[k + 2] as number
      );
      flat.push([x, y]);
    }
  }
  flat.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull: [number, number][] = [];
  for (const way of [1, -1]) {
    const from = hull.length;
    for (let i = 0; i < flat.length; i++) {
      const at = flat[way > 0 ? i : flat.length - 1 - i] as [number, number];
      while (hull.length >= from + 2) {
        const a = hull[hull.length - 2] as [number, number];
        const b = hull[hull.length - 1] as [number, number];
        if ((b[0] - a[0]) * (at[1] - a[1]) - (b[1] - a[1]) * (at[0] - a[0]) > 1e-12) {
          break;
        }
        hull.pop();
      }
      hull.push(at);
    }
    hull.pop();
  }
  for (const [corner, [ax, ay]] of hull.entries()) {
    const [bx, by] = hull[(corner + 1) % hull.length] as [number, number];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1e-9) {
      continue;
    }
    const dx = (bx - ax) / length;
    const dy = (by - ay) / length;
    for (let cell = 0; cell < CELLS; cell++) {
      const off = dx * (middle(Math.floor(cell / GRID)) - ay) - dy * (middle(cell % GRID) - ax);
      spans[cell] = Math.min(spans[cell] as number, off);
    }
    const step = (2 * GRID_REACH) / MAP;
    const first = step / 2 - GRID_REACH;
    for (let row = 0, k = 0; row < MAP; row++) {
      let off = dx * (first + row * step - ay) - dy * (first - ax);
      for (let column = 0; column < MAP; column++, k++) {
        if (off < (inside[k] as number)) {
          inside[k] = off;
        }
        off -= dy * step;
      }
    }
  }
  for (let k = 0; k < inside.length; k++) {
    // Where a bite may reach, being inside the block says nothing.
    const cell = (Math.floor(k / MAP) >> 1) * GRID + ((k % MAP) >> 1);
    const depth = inside[k] as number;
    depths[k] = Math.max(depths[k] as number, bitten[cell] === 0 ? depth : Math.min(0, depth));
  }
}

function add(cell: number, row: number): boolean {
  const length = lengths[cell] as number;
  if (length >= LIST_ENTRIES - 1) {
    return false;
  }
  lists[cell * LIST_ENTRIES + length] = row;
  lengths[cell] = length + 1;
  return true;
}

/** Fill the lists of a body seen turned one way; false when they do not fit the texture. */
function fill(body: RockBody, turn: Readonly<Turn>, holds: number): boolean {
  let all = parts.get(body);
  if (!all) {
    all = partsOf(body);
    parts.set(body, all);
  }
  const reach = CELL_REACH + holds + SEAM_REACH;
  /** Past the outline a block's nearest face must be there however the rock turns, once any is. */
  const beside = reach + 2 * holds;
  /** Faces nearer edge-on than this may turn to either side while the lists hold. */
  const swing = Math.sin(holds);
  lengths.fill(0);
  bitten.fill(0);
  depths.fill(Number.NEGATIVE_INFINITY);
  for (const part of all) {
    needed.fill(part.bite ? 1 : 0);
    spans.fill(-1);
    if (!part.bite) {
      near.fill(0);
      for (const { n, points } of part.bare) {
        if (turned(turn, n[0], n[1], n[2])[2] > -swing) {
          markNear(points, turn, reach, reach);
        }
      }
      needed.set(near);
      measureInside(part, turn);
    }
    opened.fill(0);
    // The flattest face first: the walk bounds the outline by each pair of faces it passes, and
    // where a steep one came first it would hide the pair that cuts a corner off.
    const seen = part.faces
      .map((face) => ({ face, z: turned(turn, face.n[0], face.n[1], face.n[2])[2] }))
      .sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    for (const { face, z } of seen) {
      const { points, row } = face;
      near.fill(0);
      markNear(points, turn, reach, beside);
      for (let cell = 0; cell < CELLS; cell++) {
        if (near[cell] === 0 || needed[cell] === 0) {
          continue;
        }
        // Deep inside its outline a block's far side bounds nothing, unless a bite cuts down to it.
        if (
          !part.bite &&
          z < -swing &&
          (spans[cell] as number) > reach &&
          (bitten[cell] as number) === 0
        ) {
          continue;
        }
        if (part.bite) {
          bitten[cell] = 1;
        }
        if (opened[cell] === 0) {
          opened[cell] = 1;
          if (!add(cell, part.header)) {
            return false;
          }
        }
        if (!add(cell, row)) {
          return false;
        }
      }
    }
  }
  let texels = 0;
  for (let cell = 0; cell < CELLS; cell++) {
    texels += Math.floor((lengths[cell] as number) / ENTRIES_PER_TEXEL) + 1;
  }
  return texels <= LIST_TEXELS;
}

/** What the map holds for a point, whichever way the rock turns until it is written again. */
function depthByte(k: number): number {
  const depth = depths[k] as number;
  const least = Math.sign(depth) * Math.max(0, Math.abs(depth) - LISTS_HOLD);
  return Math.max(-DEPTH_ZERO, Math.trunc(least / DEPTH_STEP)) + DEPTH_ZERO;
}

/**
 * Write the cells of a body seen turned one way into `out`, a whole row of the
 * form texture. Returns how far (radians) it may turn before they must be
 * written again: `LISTS_HOLD`, or less where a body is too crowded to list for so
 * long.
 */
export function writeCells(body: RockBody, turn: Readonly<Turn>, out: Float32Array): number {
  let holds = Number.POSITIVE_INFINITY;
  if (body.count <= WHOLE_ROWS) {
    depths.fill(0);
    for (let cell = 0; cell < CELLS; cell++) {
      lengths[cell] = body.count;
      for (let row = 0; row < body.count; row++) {
        lists[cell * LIST_ENTRIES + row] = row;
      }
    }
  } else {
    holds = LISTS_HOLD;
    while (!fill(body, turn, holds)) {
      holds /= 2;
      if (holds < LISTS_HOLD / 16) {
        throw new Error('A rock body has more faces in one place than its cells can list');
      }
    }
  }
  for (let k = 0; k < depths.length; k += 3) {
    out[MAP_AT * 4 + k / 3] = depthByte(k) + depthByte(k + 1) * 256 + depthByte(k + 2) * 65_536;
  }
  let texel = LISTS_AT;
  for (let cell = 0; cell < CELLS; cell++) {
    out[MAX_PLANES * 4 + cell] = texel;
    const length = lengths[cell] as number;
    const from = cell * LIST_ENTRIES;
    const entry = (k: number): number => (k < length ? (lists[from + k] as number) : END_MARK);
    const words = (Math.floor(length / ENTRIES_PER_TEXEL) + 1) * 4;
    for (let k = 0; k < words; k++) {
      out[texel * 4 + k] = entry(k * 3) + entry(k * 3 + 1) * 256 + entry(k * 3 + 2) * 65_536;
    }
    texel += words / 4;
  }
  return holds;
}

/** How the shaders walk a list: entry by entry to the end mark. Expects `rockRow`. */
export const ROCK_CELLS_GLSL = `
// The first texel of the list of rows near p.
int rockList(int form, vec2 p) {
  ivec2 cell = clamp(ivec2((p + ${glslFloat(GRID_REACH)}) * ${glslFloat(GRID / (2 * GRID_REACH))}), 0, ${GRID - 1});
  int at = cell.y * ${GRID} + cell.x;
  return int(rockRow(form, ${MAX_PLANES} + at / 4)[at - (at / 4) * 4]);
}
// How far inside the outline p lies at least, under zero outside; 0 where the map cannot tell.
float rockDepth(int form, vec2 p) {
  ivec2 at = clamp(ivec2((p + ${glslFloat(GRID_REACH)}) * ${glslFloat(MAP / (2 * GRID_REACH))}), 0, ${MAP - 1});
  int k = at.y * ${MAP} + at.x;
  int three = k / 3;
  uint bytes = uint(rockRow(form, ${MAP_AT} + three / 4)[three - (three / 4) * 4]);
  float depth = (float((bytes >> uint(8 * (k - three * 3))) & 255u) - ${glslFloat(DEPTH_ZERO)}) * ${glslFloat(DEPTH_STEP)};
  vec2 middle = (vec2(at) + 0.5) * ${glslFloat((2 * GRID_REACH) / MAP)} - ${glslFloat(GRID_REACH)};
  return sign(depth) * max(0.0, abs(depth) - distance(p, middle));
}
// Entry k of a list, asked for in order: 'words' holds what is left of its texel.
int rockEntry(int form, int list, int k, inout uvec4 words) {
  int third = k / 3;
  if (k == third * 3) {
    words = third == (third / 4) * 4 ? uvec4(rockRow(form, list + third / 4)) : words.yzww;
  }
  int i = int(words.x & 255u);
  words.x >>= 8u;
  return i;
}
// What is left of its texel once entry k has been taken, to walk on from there.
uvec4 rockAfter(int form, int list, int k) {
  uvec4 words = uvec4(rockRow(form, list + k / ${ENTRIES_PER_TEXEL}));
  int skip = (k / 3) - (k / ${ENTRIES_PER_TEXEL}) * 4;
  words = skip == 0 ? words : skip == 1 ? words.yzww : skip == 2 ? words.zwww : words.wwww;
  words.x >>= uint(8 * (k - (k / 3) * 3 + 1));
  return words;
}`;

export const ROCK_LIST = { entries: LIST_ENTRIES, end: END_MARK };
