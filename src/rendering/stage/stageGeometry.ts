/**
 * The menu stage's drifting rocks: the very solids play cuts, so they tumble
 * under the stage's perspective camera and still read as the rocks you mine.
 * The ships, their pads and the foundry are hero models (`../hangar/hero/`).
 *
 * Vertex layout (8 floats): x, y, z, nx, ny, nz, material + tone, edge.
 */

import { MESH_MATERIAL } from '../scene/meshGeometry';
import { cutRock, ROCK_MATRIX_TAG } from '../scene/rockBodies';

export const STAGE_FLOATS_PER_VERTEX = 8;

export interface StageMesh {
  readonly vertices: Float32Array;
  readonly count: number;
}

/** The dark core a rock's blocks stand in takes the darkest tone. */
const CORE_TONE = 0;

/** A drifting stage rock: the solid play cuts for `mineral` (`cutRock`), radius 1. */
export function stageRockMesh(seed: number, mineral: number): StageMesh {
  const vertices: number[] = [];
  for (const { points, n, tag } of cutRock(seed, mineral).parts.flat()) {
    const tone = tag >= ROCK_MATRIX_TAG ? CORE_TONE : Math.min(0.999, tag);
    for (let k = 3; k + 3 < points.length; k += 3) {
      for (const at of [0, k, k + 3]) {
        // No edge of a solid lies on its outline for good: the rim is the angle it is seen at.
        vertices.push(...points.slice(at, at + 3), ...n, MESH_MATERIAL.body + tone, 0);
      }
    }
  }
  return {
    vertices: Float32Array.from(vertices),
    count: vertices.length / STAGE_FLOATS_PER_VERTEX,
  };
}
