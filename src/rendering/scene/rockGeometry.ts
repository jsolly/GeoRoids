/**
 * Faceted rocks are raised procedurally from their normalized outline offsets,
 * so no per-rock mesh is ever built or uploaded. Each outline vertex i owns
 * three facets: the outer bevel (Oi, Oi+1, Ii), the inner bevel (Ii, Oi+1, Ii+1)
 * and the crown (Ii, Ii+1, apex). `rockCorner` is the TypeScript definition the
 * Canvas twin uses; `ROCK_GEOMETRY_GLSL` is the same construction for the
 * WebGL2 vertex shader.
 */

const ROCK_SHAPE = {
  /** Inner ring radius as a share of the neighbouring outer offsets. */
  inner: 0.56,
  innerHeight: 0.2,
  apexHeight: 0.3,
  outerEdge: 1,
  innerEdge: 0.4,
} as const;

export const ROCK_FACETS_PER_VERTEX = 3;
/** Ring points per facet kind: 0 outer i, 1 outer j, 2 inner i, 3 inner j, 4 apex. */
const FACET_POINTS = [0, 1, 2, 2, 1, 3, 2, 3, 4] as const;

/** Writes x, y, z, edge of one facet corner in rock-local units (radius 1). */
export function rockCorner(
  offsets: ArrayLike<number>,
  offsetAt: number,
  count: number,
  facet: number,
  corner: number,
  out: [number, number, number, number]
): [number, number, number, number] {
  const i = Math.floor(facet / ROCK_FACETS_PER_VERTEX);
  const kind = facet % ROCK_FACETS_PER_VERTEX;
  const j = (i + 1) % count;
  const which = FACET_POINTS[kind * 3 + corner] as number;
  if (which === 4) {
    out[0] = 0;
    out[1] = 0;
    out[2] = ROCK_SHAPE.apexHeight;
    out[3] = 0;
    return out;
  }
  if (which <= 1) {
    const k = which === 0 ? i : j;
    const angle = (k / count) * Math.PI * 2;
    const radius = offsets[offsetAt + k] as number;
    out[0] = Math.cos(angle) * radius;
    out[1] = Math.sin(angle) * radius;
    out[2] = 0;
    out[3] = ROCK_SHAPE.outerEdge;
    return out;
  }
  const k = which === 2 ? i : j;
  const next = (k + 1) % count;
  const angle = ((k + 0.5) / count) * Math.PI * 2;
  const radius =
    (ROCK_SHAPE.inner *
      ((offsets[offsetAt + k] as number) + (offsets[offsetAt + next] as number))) /
    2;
  out[0] = Math.cos(angle) * radius;
  out[1] = Math.sin(angle) * radius;
  out[2] = ROCK_SHAPE.innerHeight;
  out[3] = ROCK_SHAPE.innerEdge;
  return out;
}

function glslFloat(value: number): string {
  const text = value.toPrecision(9);
  return text.includes('.') ? text : `${text}.0`;
}

/** Expects `float rockOffset(int k)` to be defined before inclusion. */
export const ROCK_GEOMETRY_GLSL = `
vec4 rockCorner(int count, int facet, int corner) {
  int i = facet / 3;
  int kind = facet - i * 3;
  int j = (i + 1) % count;
  int which = kind == 0 ? (corner == 0 ? 0 : corner == 1 ? 1 : 2)
            : kind == 1 ? (corner == 0 ? 2 : corner == 1 ? 1 : 3)
            : (corner == 0 ? 2 : corner == 1 ? 3 : 4);
  if (which == 4) {
    return vec4(0.0, 0.0, ${glslFloat(ROCK_SHAPE.apexHeight)}, 0.0);
  }
  if (which <= 1) {
    int k = which == 0 ? i : j;
    float angle = float(k) / float(count) * 6.28318530718;
    float radius = rockOffset(k);
    return vec4(cos(angle) * radius, sin(angle) * radius, 0.0, ${glslFloat(ROCK_SHAPE.outerEdge)});
  }
  int k = which == 2 ? i : j;
  int next = (k + 1) % count;
  float angle = (float(k) + 0.5) / float(count) * 6.28318530718;
  float radius = ${glslFloat(ROCK_SHAPE.inner)} * (rockOffset(k) + rockOffset(next)) * 0.5;
  return vec4(cos(angle) * radius, sin(angle) * radius, ${glslFloat(ROCK_SHAPE.innerHeight)},
              ${glslFloat(ROCK_SHAPE.innerEdge)});
}`;
