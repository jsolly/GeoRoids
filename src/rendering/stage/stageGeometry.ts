/**
 * The menu stage's drifting rocks: the very solids play cuts, so they tumble
 * under the stage's perspective camera and still read as the rocks you mine,
 * with play's seams burning along the borders where their faces meet. The ships,
 * their pads and the foundry are hero models (`../hangar/hero/`).
 *
 * Vertex layout (11 floats): x, y, z, nx, ny, nz, facet tone, how far the
 * border it runs along is (0 on it), how strongly that border burns, how
 * faintly it shows otherwise, and the rock's own reach at this corner.
 */

import { cutRock, ROCK_MATRIX_TAG } from '../scene/rockBodies';
import { rockSeam } from '../scene/rockLight';

export const STAGE_FLOATS_PER_VERTEX = 11;

type Point = readonly [number, number, number];

/** One flat face, as the Canvas 2D twin paints it. */
interface StageFace {
  readonly normal: Point;
  readonly tone: number;
  readonly corners: readonly Point[];
  readonly middle: Point;
  /** The borders on it that burn: both ends, and how bright. */
  readonly seams: readonly { readonly a: Point; readonly b: Point; readonly burn: number }[];
}

export interface StageMesh {
  readonly vertices: Float32Array;
  readonly count: number;
  readonly faces: readonly StageFace[];
}

/** The dark core a rock's blocks stand in takes the darkest tone, and none of its borders burn. */
export const CORE_TONE = 0;
/** A border lies on the face across it to within this, in rock radii. */
const ON_FACE = 1e-6;

const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function cornersOf(points: readonly number[]): Point[] {
  return Array.from(
    { length: points.length / 3 },
    (_, k): Point => [
      points[k * 3] as number,
      points[k * 3 + 1] as number,
      points[k * 3 + 2] as number,
    ]
  );
}

/** How far `from` lies from the line through `p` and `q`. */
function wayTo(from: Point, p: Point, q: Point): number {
  const [ux, uy, uz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const [vx, vy, vz] = [from[0] - p[0], from[1] - p[1], from[2] - p[2]];
  const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  return area / (Math.hypot(ux, uy, uz) || 1);
}

/** A drifting stage rock: the solid play cuts for `mineral` (`cutRock`), radius 1. */
export function stageRockMesh(seed: number, mineral: number): StageMesh {
  const faces: StageFace[] = [];
  const data: number[] = [];
  const seam = { burn: 0, hair: 0 };
  for (const part of cutRock(seed, mineral).parts) {
    for (const face of part) {
      const { n, tag } = face;
      const core = tag >= ROCK_MATRIX_TAG;
      const tone = core ? CORE_TONE : Math.min(0.999, tag);
      const corners = cornersOf(face.points);
      const middle = [0, 1, 2].map(
        (c) => corners.reduce((sum, at) => sum + (at[c] as number), 0) / corners.length
      ) as unknown as Point;
      const seams: { a: Point; b: Point; burn: number }[] = [];
      for (const [k, a] of corners.entries()) {
        const b = corners[(k + 1) % corners.length] as Point;
        const across = part.find(
          (other) =>
            other !== face &&
            Math.abs(dot(other.n, a) - other.d) < ON_FACE &&
            Math.abs(dot(other.n, b) - other.d) < ON_FACE
        );
        seam.burn = 0;
        seam.hair = 0;
        if (across && !core) {
          rockSeam(mineral, tag, across.tag, false, 0, seam);
        }
        if (seam.burn > 0) {
          seams.push({ a, b, burn: seam.burn });
        }
        for (const [at, away] of [
          [middle, wayTo(middle, a, b)],
          [a, 0],
          [b, 0],
        ] as const) {
          data.push(...at, ...n, tone, away, seam.burn, seam.hair, Math.hypot(...at));
        }
      }
      faces.push({ normal: n, tone, corners, middle, seams });
    }
  }
  return {
    vertices: Float32Array.from(data),
    count: data.length / STAGE_FLOATS_PER_VERTEX,
    faces,
  };
}
