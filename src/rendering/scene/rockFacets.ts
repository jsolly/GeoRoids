/**
 * A turned rock body as flat polygons, for the backends that cannot find its
 * surface per pixel: the Canvas 2D twin fills the faces that look at the
 * viewer from the farthest to the nearest, so the near blocks cover the far.
 */

import { BITE_HEADER, PLANE_FLOATS } from './rockBodies';
import { type RockForm, sampleRock } from './rockForms';

/** One face, or the wall of a bite, in view axes (unit radius). */
export interface RockFacet {
  /** View x, y per corner. */
  readonly points: readonly number[];
  /** What lies across each edge (corner k to k + 1): the tag of the next face, or a `ROCK_EDGE`. */
  readonly across: readonly number[];
  /** Row of its plane, and its tag. */
  readonly row: number;
  readonly tag: number;
  /** Height slopes and height at the centre. */
  readonly gx: number;
  readonly gy: number;
  readonly c: number;
  /** Middle of the face. */
  readonly x: number;
  readonly y: number;
}

/** x, y, and the tag across the edge that starts there. */
type Corner = readonly [number, number, number];
/** gx, gy, c of the line where gx·x + gy·y + c is zero, and the tag across it. */
type Line = readonly [number, number, number, number];

/** An edge with no face of its own block across it. */
export const ROCK_EDGE = {
  /** On the outline of the rock. */
  outline: -1,
  /** Where the block meets one that stands under or over it. */
  valley: -2,
  /** Under another block. */
  hidden: -3,
} as const;

const drawings = new WeakMap<RockForm, readonly RockFacet[]>();
const OUTLINE = ROCK_EDGE.outline;
/** An outline edge has no rock this far past it. */
const PAST_EDGE = 0.03;
/** A point this far under the surface is covered by another block. */
const COVERED = 0.02;
/** Pieces smaller than this are thinner than any drawn line. */
const SMALLEST_FACE = 4e-4;

function tagOf(form: RockForm, row: number): number {
  const { rows } = form.body;
  const o = row * PLANE_FLOATS;
  return Math.hypot(rows[o] as number, rows[o + 1] as number, rows[o + 2] as number) - 1;
}

/** Where row `a` is the higher of the two. */
function above(form: RockForm, a: number, b: number, across: number): Line {
  const { slopes } = form;
  const at = (row: number, k: number): number => slopes[row * 3 + k] as number;
  return [at(a, 0) - at(b, 0), at(a, 1) - at(b, 1), at(a, 2) - at(b, 2), across];
}

/** Cut a convex polygon along a line; the new edge carries the line's tag. */
function clip(points: readonly Corner[], line: Line): [front: Corner[], back: Corner[]] {
  const front: Corner[] = [];
  const back: Corner[] = [];
  const side = (at: Corner): number => line[0] * at[0] + line[1] * at[1] + line[2];
  for (const [k, from] of points.entries()) {
    const to = points[(k + 1) % points.length] as Corner;
    const a = side(from);
    const b = side(to);
    if (a >= 0) {
      front.push(from);
    } else {
      back.push(from);
    }
    if (a >= 0 !== b >= 0) {
      const t = a / (a - b);
      const x = from[0] + (to[0] - from[0]) * t;
      const y = from[1] + (to[1] - from[1]) * t;
      front.push([x, y, a >= 0 ? line[3] : from[2]]);
      back.push([x, y, a >= 0 ? from[2] : line[3]]);
    }
  }
  return [front, back];
}

const WHOLE: readonly Corner[] = [
  [-1.2, -1.2, OUTLINE],
  [1.2, -1.2, OUTLINE],
  [1.2, 1.2, OUTLINE],
  [-1.2, 1.2, OUTLINE],
];

/** Whether view point (x, y) of the plane (gx, gy, c) lies under another block. */
function covered(form: RockForm, x: number, y: number, gx: number, gy: number, c: number): boolean {
  return sampleRock(form, x, y).height > gx * x + gy * y + c + COVERED;
}

/** Every face of `form` the viewer sees any of, farthest first. */
export function rockFacets(form: RockForm): readonly RockFacet[] {
  const cached = drawings.get(form);
  if (cached) {
    return cached;
  }
  const { body, facing } = form;
  const groups: { bite: boolean; front: number[]; back: number[] }[] = [];
  for (let i = 0; i < body.count; i++) {
    if (facing[i] === 2) {
      const bite = (body.rows[i * PLANE_FLOATS + 3] as number) >= BITE_HEADER;
      groups.push({ bite, front: [], back: [] });
      continue;
    }
    const group = groups.at(-1) as (typeof groups)[number];
    (facing[i] === 1 ? group.front : group.back).push(i);
  }
  const bites = groups.filter(({ bite }) => bite);
  const found: { facet: RockFacet; depth: number }[] = [];
  for (const block of groups) {
    if (block.bite) {
      continue;
    }
    for (const row of block.front) {
      let pieces: (readonly Corner[])[] = [
        [
          ...block.front.filter((i) => i !== row).map((i) => above(form, i, row, tagOf(form, i))),
          ...block.back.map((i) => above(form, row, i, OUTLINE)),
        ].reduce<readonly Corner[]>((kept, line) => clip(kept, line)[0], WHOLE),
      ];
      for (const bite of bites) {
        // The face is gone where it lies inside the bite.
        const lines = [
          ...bite.front.map((i) => above(form, i, row, tagOf(form, i))),
          ...bite.back.map((i) => above(form, row, i, tagOf(form, i))),
        ];
        pieces = pieces.flatMap((piece) => {
          const kept: (readonly Corner[])[] = [];
          let rest = piece;
          for (const line of lines) {
            const [inside, outside] = clip(rest, line);
            kept.push(outside);
            rest = inside;
          }
          return kept;
        });
      }
      for (const piece of pieces) {
        add(form, row, piece, found);
      }
    }
    for (const bite of bites) {
      for (const row of bite.back) {
        const wall = [
          ...bite.back.filter((i) => i !== row).map((i) => above(form, row, i, tagOf(form, i))),
          ...bite.front.map((i) => above(form, i, row, OUTLINE)),
          ...block.front.map((i) => above(form, i, row, tagOf(form, i))),
          ...block.back.map((i) => above(form, row, i, OUTLINE)),
        ].reduce<readonly Corner[]>((kept, line) => clip(kept, line)[0], WHOLE);
        add(form, row, wall, found);
      }
    }
  }
  found.sort((a, b) => a.depth - b.depth);
  const facets = found.map(({ facet }) => facet);
  drawings.set(form, facets);
  return facets;
}

function add(
  form: RockForm,
  row: number,
  corners: readonly Corner[],
  out: { facet: RockFacet; depth: number }[]
): void {
  if (corners.length < 3) {
    return;
  }
  let area = 0;
  let x = 0;
  let y = 0;
  for (const [k, [ax, ay]] of corners.entries()) {
    const [bx, by] = corners[(k + 1) % corners.length] as Corner;
    const cross = ax * by - bx * ay;
    area += cross / 2;
    x += ((ax + bx) * cross) / 6;
    y += ((ay + by) * cross) / 6;
  }
  if (Math.abs(area) < SMALLEST_FACE) {
    return;
  }
  x /= area;
  y /= area;
  const gx = form.slopes[row * 3] as number;
  const gy = form.slopes[row * 3 + 1] as number;
  const c = form.slopes[row * 3 + 2] as number;
  const seen = [
    [x, y] as const,
    ...corners.map(([px, py]) => [x + (px - x) * 0.85, y + (py - y) * 0.85] as const),
  ];
  if (seen.every(([px, py]) => covered(form, px, py, gx, gy, c))) {
    return;
  }
  const across = corners.map(([ax, ay, tag], k) => {
    const [bx, by] = corners[(k + 1) % corners.length] as Corner;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    if (covered(form, mx, my, gx, gy, c)) {
      return ROCK_EDGE.hidden;
    }
    if (tag !== OUTLINE) {
      return tag;
    }
    const past = 1 + PAST_EDGE / (Math.hypot(mx - x, my - y) || 1);
    return sampleRock(form, x + (mx - x) * past, y + (my - y) * past).inside
      ? ROCK_EDGE.valley
      : OUTLINE;
  });
  out.push({
    depth: gx * x + gy * y + c,
    facet: {
      points: corners.flatMap((corner) => corner.slice(0, 2)),
      across,
      row,
      tag: tagOf(form, row),
      gx,
      gy,
      c,
      x,
      y,
    },
  });
}
