/**
 * The menu stage's drifting rocks: play's faceted forms raised as solids, so
 * they can tumble under the stage's perspective camera and still read as the
 * rocks you mine. The ships, their pads and the foundry are hero models
 * (`../hangar/hero/`).
 *
 * Vertex layout (8 floats): x, y, z, nx, ny, nz, material + jitter, edge.
 */

import { MESH_MATERIAL } from '../scene/meshGeometry';
import {
  ROCK_FACETS_PER_VERTEX,
  type RockForm,
  rockCorner,
  rockFacetIsEmpty,
} from '../scene/rockGeometry';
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

/** Deterministic 0..1 sequence for rock outlines (mulberry32). */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A drifting stage rock: play's faceted rock crown, raised in `mineral`'s
 * relief by `rockCorner`, on top and its mirror below, so it can tumble in 3D
 * and still read as the rocks you mine. Radius 1.
 */
export function stageRockMesh(seed: number, mineral: number): StageMesh {
  const next = sequence(seed);
  const count = 7 + Math.floor(next() * 4);
  const offsets: number[] = [];
  for (let i = 0; i < count; i++) {
    offsets.push(0.74 + next() * 0.26);
  }
  const form: RockForm = { count, mineral, seed, squash: 0, dirX: 1, dirY: 0, chip: 0 };
  const builder = new StageMeshBuilder(seed);
  const corner: [number, number, number, number] = [0, 0, 0, 0];
  const facets = count * ROCK_FACETS_PER_VERTEX;
  for (const side of [1, -1] as const) {
    for (let facet = 0; facet < facets; facet++) {
      if (rockFacetIsEmpty(count, facet)) {
        continue;
      }
      const points: Vec3[] = [];
      const edges: number[] = [];
      for (let k = 0; k < 3; k++) {
        rockCorner(offsets, 0, form, facet, k, corner);
        points.push([corner[0], corner[1], corner[2] * side]);
        edges.push(corner[3]);
      }
      builder.facet(
        points[0] as Vec3,
        points[1] as Vec3,
        points[2] as Vec3,
        MESH_MATERIAL.body,
        edges as unknown as Vec3,
        side
      );
    }
  }
  return builder.build();
}
