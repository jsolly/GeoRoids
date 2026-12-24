/**
 * Which planes of a rock body each part of the view can meet. A grid lies over
 * the view of a turned rock; each cell holds the list of rows (`rockBodies.ts`)
 * that can show, or bound what shows, within `SEAM_REACH` of any point in it,
 * so a pixel of the WebGL2 rock shader tests some fifteen planes, not a hundred.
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
const GRID = 24;
const GRID_REACH = 1.1;
const CELLS = GRID * GRID;
/** No point of a cell lies farther than this from its middle. */
const CELL_REACH = (GRID_REACH / GRID) * Math.SQRT2;
/** Lists hold while a rock turns up to this far (radians) from where they were written. */
export const LISTS_HOLD = 0.05;
/** Every seam, valley, rim and soft shadow edge ends this near the edge it runs along (unit radius). */
export const SEAM_REACH = 0.14;

/** Entries of one list at most, end mark and all: rows are three to a float. */
const LIST_ENTRIES = 12 * 11;
const ENTRIES_PER_TEXEL = 12;
const END_MARK = 255;
/** One float a cell says where its list starts. The lists come last, each from a texel of its own. */
const START_TEXELS = CELLS / 4;
/** With the rest of its row this stays within the 2048 texels every WebGL2 device can hold. */
const LIST_TEXELS = 1640;
/**
 * A map says how far the middle of each cell lies inside the outline or, under zero, outside it, at
 * the least: only a pixel near the outline need ask the planes where it runs. Three to a float, in
 * `DEPTH_STEP`s from `DEPTH_ZERO`, which is what a cell says that cannot tell.
 */
const MAP_TEXELS = CELLS / ENTRIES_PER_TEXEL;
const MAP_AT = MAX_PLANES + START_TEXELS;
const DEPTH_STEP = 1 / 100;
const DEPTH_ZERO = 160;
const LISTS_AT = MAP_AT + MAP_TEXELS;
/** Texels of a row of the form texture: the body's planes, then its cells. */
export const ROCK_FORM_TEXELS = LISTS_AT + LIST_TEXELS;
/** A body of one block this small is listed whole in every cell: it may turn any way. */
const WHOLE_ROWS = 24;

type Listed = Face & { row: number };

/** One flat polygon of a body: its row, the way it faces, and its corners `from`..`to` in the body's points. */
interface Side {
  readonly row: number;
  readonly n: Readonly<Vec3>;
  readonly from: number;
  readonly to: number;
}

/** One block or bite as polygons in body axes. */
interface Part {
  readonly header: number;
  readonly bite: boolean;
  readonly faces: readonly Side[];
  /** What of a block lies in no other block and in no bite, and the walls bites leave in it. */
  readonly bare: readonly Side[];
}

/** A body's parts, and every corner of theirs, x, y, z in turn, so one pass turns them all. */
interface Polygons {
  readonly points: Float64Array;
  readonly parts: readonly Part[];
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

function polygonsOf({ rows, count }: RockBody): Polygons {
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
  const all: number[] = [];
  const side = (row: number, n: Readonly<Vec3>, points: readonly number[]): Side => {
    const from = all.length / 3;
    for (const value of points) {
      all.push(value);
    }
    return { row, n, from, to: all.length / 3 };
  };
  const parts = groups.map(({ header, bite, faces }): Part => {
    const sides = sidesOf(faces);
    const bare: Side[] = [];
    if (!bite) {
      for (const { row, n, points } of sides) {
        let pieces: (readonly number[])[] = [points];
        for (const other of groups) {
          if (other.header !== header) {
            pieces = clearOf(pieces, other.faces);
          }
        }
        for (const piece of pieces) {
          bare.push(side(row, n, piece));
        }
      }
      for (const gone of bites) {
        for (const { row, n, points } of sidesOf(gone.faces)) {
          const wall = within(points, faces);
          if (wall) {
            bare.push(side(row, [-n[0], -n[1], -n[2]], wall));
          }
        }
      }
    }
    return { header, bite, faces: sides.map(({ row, n, points }) => side(row, n, points)), bare };
  });
  return { points: Float64Array.from(all), parts };
}

const polygons = new WeakMap<RockBody, Polygons>();

const spans = new Float64Array(CELLS);
const needed = new Uint8Array(CELLS);
const lengths = new Uint16Array(CELLS);
const lists = new Uint8Array(CELLS * LIST_ENTRIES);
const opened = new Uint8Array(CELLS);
const depths = new Float64Array(CELLS);
const bitten = new Uint8Array(CELLS);
/** The corners of the body being listed, as the view sees them. */
let seenX = new Float64Array(1024);
let seenY = new Float64Array(1024);

/** Where the middle of each column, or row, of cells lies. */
const middles = Float64Array.from(
  { length: GRID },
  (_, k) => ((k + 0.5) * 2 * GRID_REACH) / GRID - GRID_REACH
);

/** The column or row of cells whose middles lie at or past `at`. */
function cellFrom(at: number): number {
  return Math.ceil(((at + GRID_REACH) * GRID) / (2 * GRID_REACH) - 0.5);
}

/** Fill `seenX` and `seenY` with every corner of a body turned one way: `turned`, without a list per corner. */
function look(points: Float64Array, [qx, qy, qz, qw]: Readonly<Turn>): void {
  const count = points.length / 3;
  if (seenX.length < count) {
    seenX = new Float64Array(count * 2);
    seenY = new Float64Array(count * 2);
  }
  for (let k = 0; k < count; k++) {
    const x = points[k * 3] as number;
    const y = points[k * 3 + 1] as number;
    const z = points[k * 3 + 2] as number;
    const tx = 2 * (qy * z - qz * y);
    const ty = 2 * (qz * x - qx * z);
    const tz = 2 * (qx * y - qy * x);
    seenX[k] = x + qw * tx + qy * tz - qz * ty;
    seenY[k] = y + qw * ty + qz * tx - qx * tz;
  }
}

/** Where a side grown by its two reaches begins and ends on the line through the middles of each row. */
const wideFrom = new Float64Array(GRID);
const wideTo = new Float64Array(GRID);
const tightFrom = new Float64Array(GRID);
const tightTo = new Float64Array(GRID);
/** The rows of cells the last side grown can touch: the first, and one past the last. */
let firstRow = 0;
let endRow = 0;

/** Move the edge from a to b, seen, out by `shift` of its length and stretch each row it crosses to it. */
function growEdge(a: number, b: number, shift: number, from: Float64Array, to: Float64Array): void {
  const ax = seenX[a] as number;
  const ay = seenY[a] as number;
  const ex = (seenX[b] as number) - ax;
  const ey = (seenY[b] as number) - ay;
  const y = ay + ex * shift;
  const end = Math.min(GRID, cellFrom(Math.max(y, y + ey)));
  for (let row = Math.max(0, cellFrom(Math.min(y, y + ey))); row < end; row++) {
    const x = ax - ey * shift + (ex * ((middles[row] as number) - y)) / ey;
    if (x < (from[row] as number)) {
      from[row] = x;
    }
    if (x > (to[row] as number)) {
      to[row] = x;
    }
  }
}

/**
 * The convex polygon of a side, seen, grown by `reach` into `tightFrom`..`tightTo` and by `beside`,
 * no less, into `wideFrom`..`wideTo`. Grown it is convex too, bounded by arcs round its corners and
 * by its edges moved outward.
 */
function grow({ from, to }: Side, reach: number, beside: number): void {
  let twist = 0;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (let k = from, before = to - 1; k < to; before = k++) {
    const y = seenY[k] as number;
    twist += (seenX[before] as number) * y - (seenX[k] as number) * (seenY[before] as number);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  firstRow = Math.max(0, cellFrom(top - beside));
  endRow = Math.min(GRID, cellFrom(bottom + beside));
  for (let row = firstRow; row < endRow; row++) {
    wideFrom[row] = tightFrom[row] = Number.POSITIVE_INFINITY;
    wideTo[row] = tightTo[row] = Number.NEGATIVE_INFINITY;
  }
  const out = twist < 0 ? 1 : -1;
  const both = reach < beside;
  for (let k = from, before = to - 1; k < to; before = k++) {
    const x = seenX[k] as number;
    const y = seenY[k] as number;
    const last = Math.min(endRow, cellFrom(y + beside));
    for (let row = Math.max(firstRow, cellFrom(y - beside)); row < last; row++) {
      const off = (middles[row] as number) - y;
      const half = Math.sqrt(Math.max(0, beside * beside - off * off));
      if (x - half < (wideFrom[row] as number)) {
        wideFrom[row] = x - half;
      }
      if (x + half > (wideTo[row] as number)) {
        wideTo[row] = x + half;
      }
      const short = reach * reach - off * off;
      if (both && short >= 0) {
        const less = Math.sqrt(short);
        if (x - less < (tightFrom[row] as number)) {
          tightFrom[row] = x - less;
        }
        if (x + less > (tightTo[row] as number)) {
          tightTo[row] = x + less;
        }
      }
    }
    const ex = x - (seenX[before] as number);
    const ey = y - (seenY[before] as number);
    const each = out / Math.sqrt(Math.max(ex * ex + ey * ey, 1e-18));
    growEdge(before, k, each * beside, wideFrom, wideTo);
    if (both) {
      growEdge(before, k, each * reach, tightFrom, tightTo);
    }
  }
}

/** Set `needed` for every cell whose middle a turned side comes within `reach` of. */
function need(side: Side, reach: number): void {
  grow(side, reach, reach);
  for (let row = firstRow; row < endRow; row++) {
    const from = Math.max(0, cellFrom(wideFrom[row] as number));
    const to = Math.min(GRID, cellFrom(wideTo[row] as number));
    if (from < to) {
      needed.fill(1, row * GRID + from, row * GRID + to);
    }
  }
}

/** The corners of a part in the order its outline is walked, and the outline: indices into `seenX`. */
const order: number[] = [];
const hull: number[] = [];
/** One edge's share of a cell's distance to it, by column. */
const across = new Float64Array(GRID);

/** The convex outline of a turned part, into `hull`. */
function outline(part: Part): void {
  order.length = 0;
  hull.length = 0;
  for (const { from, to } of part.faces) {
    for (let k = from; k < to; k++) {
      order.push(k);
    }
  }
  order.sort(
    (a, b) =>
      (seenX[a] as number) - (seenX[b] as number) || (seenY[a] as number) - (seenY[b] as number)
  );
  for (const way of [1, -1]) {
    const from = hull.length;
    for (let i = 0; i < order.length; i++) {
      const at = order[way > 0 ? i : order.length - 1 - i] as number;
      while (hull.length >= from + 2) {
        const a = hull[hull.length - 2] as number;
        const b = hull[hull.length - 1] as number;
        const ax = seenX[a] as number;
        const ay = seenY[a] as number;
        const turn =
          ((seenX[b] as number) - ax) * ((seenY[at] as number) - ay) -
          ((seenY[b] as number) - ay) * ((seenX[at] as number) - ax);
        if (turn > 1e-12) {
          break;
        }
        hull.pop();
      }
      hull.push(at);
    }
    hull.pop();
  }
}

/**
 * Into `spans`: how far each cell's middle lies inside the outline of a turned block, under zero
 * outside it. And into `depths` the most any block says.
 */
function measureInside(part: Part): void {
  spans.fill(Number.POSITIVE_INFINITY);
  outline(part);
  for (let corner = 0; corner < hull.length; corner++) {
    const a = hull[corner] as number;
    const b = hull[(corner + 1) % hull.length] as number;
    const ax = seenX[a] as number;
    const ay = seenY[a] as number;
    const ex = (seenX[b] as number) - ax;
    const ey = (seenY[b] as number) - ay;
    const length = Math.hypot(ex, ey);
    if (length < 1e-9) {
      continue;
    }
    const dx = ex / length;
    const dy = ey / length;
    for (let column = 0; column < GRID; column++) {
      across[column] = dy * ((middles[column] as number) - ax);
    }
    for (let row = 0, cell = 0; row < GRID; row++) {
      const up = dx * ((middles[row] as number) - ay);
      for (let column = 0; column < GRID; column++, cell++) {
        const off = up - (across[column] as number);
        if (off < (spans[cell] as number)) {
          spans[cell] = off;
        }
      }
    }
  }
  for (let cell = 0; cell < CELLS; cell++) {
    // Where a bite may reach, being inside the block says nothing.
    const depth = spans[cell] as number;
    const told = bitten[cell] === 0 ? depth : Math.min(0, depth);
    if (told > (depths[cell] as number)) {
      depths[cell] = told;
    }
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

/**
 * List one side of a part in every needed cell whose middle it comes within `reach` of, or, where
 * the middle lies outside the block, within `beside`. False when a cell is full.
 */
function list(part: Part, side: Side, hidden: boolean, reach: number, beside: number): boolean {
  grow(side, reach, beside);
  for (let row = firstRow; row < endRow; row++) {
    const from = Math.max(0, cellFrom(wideFrom[row] as number));
    const to = Math.min(GRID, cellFrom(wideTo[row] as number));
    const left = tightFrom[row] as number;
    const right = tightTo[row] as number;
    for (let column = from; column < to; column++) {
      const cell = row * GRID + column;
      const x = middles[column] as number;
      const inside = spans[cell] as number;
      if (needed[cell] === 0 || !(inside < 0 || (x >= left && x <= right))) {
        continue;
      }
      // Deep inside its outline a block's far side bounds nothing, unless a bite cuts down to it.
      if (hidden && inside > reach && bitten[cell] === 0) {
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
      if (!add(cell, side.row)) {
        return false;
      }
    }
  }
  return true;
}

/** Fill the lists of a body seen turned one way; false when they do not fit the texture. */
function fill(body: RockBody, turn: Readonly<Turn>, holds: number): boolean {
  let all = polygons.get(body);
  if (!all) {
    all = polygonsOf(body);
    polygons.set(body, all);
  }
  look(all.points, turn);
  const reach = CELL_REACH + holds + SEAM_REACH;
  /** Past the outline a block's nearest face must be there however the rock turns, once any is. */
  const beside = reach + 2 * holds;
  /** Faces nearer edge-on than this may turn to either side while the lists hold. */
  const swing = Math.sin(holds);
  const rise = ({ n }: Side): number => turned(turn, n[0], n[1], n[2])[2];
  lengths.fill(0);
  bitten.fill(0);
  depths.fill(Number.NEGATIVE_INFINITY);
  for (const part of all.parts) {
    needed.fill(part.bite ? 1 : 0);
    spans.fill(-1);
    if (!part.bite) {
      for (const side of part.bare) {
        if (rise(side) > -swing) {
          need(side, reach);
        }
      }
      measureInside(part);
    }
    opened.fill(0);
    // The flattest face first: the walk bounds the outline by each pair of faces it passes, and
    // where a steep one came first it would hide the pair that cuts a corner off.
    const seen = part.faces
      .map((side) => ({ side, z: rise(side) }))
      .sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    for (const { side, z } of seen) {
      if (!list(part, side, !part.bite && z < -swing, reach, beside)) {
        return false;
      }
    }
  }
  let texels = 0;
  for (let cell = 0; cell < CELLS; cell++) {
    texels += Math.floor((lengths[cell] as number) / ENTRIES_PER_TEXEL) + 1;
  }
  return texels <= LIST_TEXELS;
}

/** What the map holds for a cell, whichever way the rock turns until it is written again. */
function depthByte(cell: number): number {
  const depth = depths[cell] as number;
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
    const from = cell * LIST_ENTRIES;
    const length = lengths[cell] as number;
    const end = texel + Math.floor(length / ENTRIES_PER_TEXEL) + 1;
    lists.fill(END_MARK, from + length, from + (end - texel) * ENTRIES_PER_TEXEL);
    for (let word = texel * 4, k = from; word < end * 4; word++, k += 3) {
      out[word] =
        (lists[k] as number) + (lists[k + 1] as number) * 256 + (lists[k + 2] as number) * 65_536;
    }
    texel = end;
  }
  return holds;
}

/** How the shaders walk a list: entry by entry to the end mark. Expects `rockRow`. */
export const ROCK_CELLS_GLSL = `
ivec2 rockCell(vec2 p) {
  return clamp(ivec2((p + ${glslFloat(GRID_REACH)}) * ${glslFloat(GRID / (2 * GRID_REACH))}), 0, ${GRID - 1});
}
// The first texel of the list of rows near p.
int rockList(int form, vec2 p) {
  ivec2 cell = rockCell(p);
  int at = cell.y * ${GRID} + cell.x;
  return int(rockRow(form, ${MAX_PLANES} + at / 4)[at - (at / 4) * 4]);
}
// How far inside the outline p lies at least, under zero outside; 0 where the map cannot tell.
float rockDepth(int form, vec2 p) {
  ivec2 cell = rockCell(p);
  int k = cell.y * ${GRID} + cell.x;
  int three = k / 3;
  uint bytes = uint(rockRow(form, ${MAP_AT} + three / 4)[three - (three / 4) * 4]);
  float depth = (float((bytes >> uint(8 * (k - three * 3))) & 255u) - ${glslFloat(DEPTH_ZERO)}) * ${glslFloat(DEPTH_STEP)};
  vec2 middle = (vec2(cell) + 0.5) * ${glslFloat((2 * GRID_REACH) / GRID)} - ${glslFloat(GRID_REACH)};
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
}`;

export const ROCK_LIST = { entries: LIST_ENTRIES, end: END_MARK };
