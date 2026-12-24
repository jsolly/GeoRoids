/**
 * The menu stage's drifting rocks: play's cut forms raised as solids, so
 * they can tumble under the stage's perspective camera and still read as the
 * rocks you mine. The ships, their pads and the foundry are hero models
 * (`../hangar/hero/`).
 *
 * Vertex layout (8 floats): x, y, z, nx, ny, nz, material + jitter, edge.
 */

import { MESH_MATERIAL } from '../scene/meshGeometry';
import { rockFaces, rockForms } from '../scene/rockForms';
import { facetJitter } from '../scene/shading';

export const STAGE_FLOATS_PER_VERTEX = 8;

type Vec3 = readonly [number, number, number];

interface StageTriangle {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly c: Vec3;
  readonly normal: Vec3;
  readonly tone: number;
  readonly edges: Vec3;
}

export interface StageMesh {
  readonly vertices: Float32Array;
  readonly count: number;
}

class StageMeshBuilder {
  private readonly triangles: StageTriangle[] = [];
  private facets = 0;

  constructor(private readonly seed: number) {}

  /**
   * One flat facet. `up` orients it: +1 faces it toward +z (the default for
   * tops), -1 toward -z (undersides), 0 keeps the winding's own normal.
   */
  facet(a: Vec3, b: Vec3, c: Vec3, material: number, edges: Vec3, up: 1 | 0 | -1 = 1): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-12) {
      return;
    }
    if ((up === 1 && nz < 0) || (up === -1 && nz > 0)) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    this.triangles.push({
      a,
      b,
      c,
      normal: [nx / length, ny / length, nz / length],
      tone: material + Math.min(0.999, facetJitter(this.seed, this.facets)),
      edges,
    });
    this.facets += 1;
  }

  build(): StageMesh {
    const vertices = new Float32Array(this.triangles.length * 3 * STAGE_FLOATS_PER_VERTEX);
    let at = 0;
    for (const { a, b, c, normal, tone, edges } of this.triangles) {
      for (const [index, corner] of [a, b, c].entries()) {
        vertices.set([...corner, ...normal, tone, edges[index] as number], at);
        at += STAGE_FLOATS_PER_VERTEX;
      }
    }
    return { vertices, count: this.triangles.length * 3 };
  }
}

/** A corner this close to the floor lies on the outline, where the rim light sits. */
const ROCK_RIM_HEIGHT = 0.02;

/**
 * A drifting stage rock: the very rock play cuts for `mineral` (`rockForms`),
 * its faces on top and their mirror below, so it can tumble in 3D and still
 * read as the rocks you mine. Radius 1.
 */
export function stageRockMesh(seed: number, mineral: number): StageMesh {
  const builder = new StageMeshBuilder(seed);
  for (const face of rockFaces(rockForms.form(rockForms.rock(seed, mineral, 0, 0)))) {
    const corners: Vec3[] = [];
    for (let k = 0; k < face.points.length; k += 2) {
      const x = face.points[k] as number;
      const y = face.points[k + 1] as number;
      corners.push([x, y, Math.max(0, face.gx * x + face.gy * y + face.c)]);
    }
    const first = corners[0] as Vec3;
    for (let k = 1; k + 1 < corners.length; k++) {
      const triangle = [first, corners[k] as Vec3, corners[k + 1] as Vec3] as const;
      const edges = triangle.map((at) => (at[2] < ROCK_RIM_HEIGHT ? 1 : 0)) as unknown as Vec3;
      for (const side of [1, -1] as const) {
        const [a, b, c] = triangle.map((at): Vec3 => [at[0], at[1], at[2] * side]);
        builder.facet(a as Vec3, b as Vec3, c as Vec3, MESH_MATERIAL.body, edges, side);
      }
    }
  }
  return builder.build();
}
