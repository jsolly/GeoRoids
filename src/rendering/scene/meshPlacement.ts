/**
 * Where a model-space vertex of a mesh lands in the world: turned in the floor plane to its
 * heading, scaled to world units and moved to the instance's position. The Canvas 2D twin
 * evaluates the steps on numbers and the WebGL2 vertex shader runs GLSL generated from the very
 * same functions (`PLACEMENT_GLSL`), so a changed turn or scale cannot reach one backend
 * without the other. Crew hulls are not meshes; `shipLight.ts` places them.
 */

/** The arithmetic the placement steps need; numbers for the twin, GLSL text for the shaders. */
interface Algebra<T> {
  add(a: T, b: T): T;
  sub(a: T, b: T): T;
  mul(a: T, b: T): T;
}

type Vec2<T> = readonly [T, T];

/** Turn by (ca, sa). Also orients normals. */
function turn<T>(A: Algebra<T>, x: T, y: T, ca: T, sa: T): Vec2<T> {
  return [A.sub(A.mul(ca, x), A.mul(sa, y)), A.add(A.mul(sa, x), A.mul(ca, y))];
}

function place<T>(A: Algebra<T>, atX: T, atY: T, x: T, y: T, scale: T): Vec2<T> {
  return [A.add(atX, A.mul(x, scale)), A.add(atY, A.mul(y, scale))];
}

const numbers: Algebra<number> = {
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
};

const glsl: Algebra<string> = {
  add: (a, b) => `(${a} + ${b})`,
  sub: (a, b) => `(${a} - ${b})`,
  mul: (a, b) => `${a} * ${b}`,
};

/** Turn a point or a direction in place on `out` (x, y; the other lanes are left alone). */
export function turnVertex(out: [number, number, number, number], ca: number, sa: number): void {
  const [x, y] = turn(numbers, out[0], out[1], ca, sa);
  out[0] = x;
  out[1] = y;
}

/** A turned model point to world coordinates. */
export function placeVertex(
  atX: number,
  atY: number,
  x: number,
  y: number,
  scale: number,
  out: { x: number; y: number }
): void {
  const [wx, wy] = place(numbers, atX, atY, x, y, scale);
  out.x = wx;
  out.y = wy;
}

/** The same steps as GLSL functions, generated from the definitions above. */
export const PLACEMENT_GLSL = (() => {
  const [tx, ty] = turn(glsl, 'p.x', 'p.y', 'ca', 'sa');
  const [px, py] = place(glsl, 'at.x', 'at.y', 'p.x', 'p.y', 'scale');
  return `
vec3 turnVertex(vec3 p, float angle) {
  float ca = cos(angle), sa = sin(angle);
  return vec3(${tx}, ${ty}, p.z);
}
vec2 placeVertex(vec2 at, vec2 p, float scale) {
  return vec2(${px}, ${py});
}`;
})();
