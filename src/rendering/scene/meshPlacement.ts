/**
 * Where a model-space vertex lands in the world. Both backends place every
 * mesh and rock vertex through these steps: the Canvas 2D twin evaluates them on
 * numbers, and the WebGL2 vertex shaders run GLSL generated from the very same
 * functions (`PLACEMENT_GLSL`), so a changed bank, turn or scale cannot reach one
 * backend without the other.
 *
 * Steps, in order:
 * 1. Assemble: a deploying hull's facets start pushed out along their centroid
 *    direction by `spread` model units and converge as it falls to 0.
 * 2. Bank: roll about the model's long (x) axis, its heights counted `ROLL_DEPTH`
 *    times, so a turn shows a hull's flank.
 * 3. Turn: rotate in the floor plane to the heading.
 * 4. Place: scale to world units and move to the instance position.
 */

import { type MeshEntry, meshAtlas } from './meshes';
import { MESH_FLOATS_PER_VERTEX } from './meshGeometry';

/** The arithmetic the placement steps need; numbers for the twin, GLSL text for the shaders. */
interface Algebra<T> {
  add(a: T, b: T): T;
  sub(a: T, b: T): T;
  mul(a: T, b: T): T;
  min(a: T, b: T): T;
  of(value: number): T;
}

type Vec3<T> = readonly [T, T, T];

/**
 * How many times its own height a model counts while it rolls. A model seen straight down
 * hides its height, and a flat hull rolled 25 degrees only narrows by a tenth on both sides
 * alike. Counting its height for more slides the spine and pods across the wings, so the side
 * that dips closes up, the side that rises opens and the ship plainly leans. A level model is
 * drawn the same whatever this is.
 */
const ROLL_DEPTH = 1.9;

function assemble<T>(A: Algebra<T>, x: T, y: T, z: T, towardX: T, towardY: T, spread: T): Vec3<T> {
  return [A.add(x, A.mul(towardX, spread)), A.add(y, A.mul(towardY, spread)), z];
}

/** Bank about x by (cos, sin) = (cb, sb), then turn by (ca, sa). Also orients normals. */
function orient<T>(A: Algebra<T>, x: T, y: T, z: T, cb: T, sb: T, ca: T, sa: T): Vec3<T> {
  const by = A.sub(A.mul(cb, y), A.mul(sb, z));
  const bz = A.add(A.mul(sb, y), A.mul(cb, z));
  return [A.sub(A.mul(ca, x), A.mul(sa, by)), A.add(A.mul(sa, x), A.mul(ca, by)), bz];
}

/**
 * How much of its reach a rolling hull's dropped side loses, per unit of that reach at a roll of
 * sine 1. A thin wing hardly narrows when it dips 25 degrees; closing the low one up while the high
 * one stays open is what makes a flat hull plainly lean. Level, it is nothing, and it never widens.
 */
const ROLL_CLOSE = 0.95;

/** Bank and turn a point of the model: `orient` with its height counted for more and its low side closed up. */
function bank<T>(A: Algebra<T>, x: T, y: T, z: T, cb: T, sb: T, ca: T, sa: T): Vec3<T> {
  const dip = A.min(A.of(0), A.mul(sb, y));
  const closed = A.mul(y, A.add(A.of(1), A.mul(A.of(ROLL_CLOSE), dip)));
  return orient(A, x, closed, A.mul(z, A.of(ROLL_DEPTH)), cb, sb, ca, sa);
}

function place<T>(A: Algebra<T>, atX: T, atY: T, x: T, y: T, scale: T): readonly [T, T] {
  return [A.add(atX, A.mul(x, scale)), A.add(atY, A.mul(y, scale))];
}

const numbers: Algebra<number> = {
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  min: Math.min,
  of: (value) => value,
};

const glsl: Algebra<string> = {
  add: (a, b) => `(${a} + ${b})`,
  sub: (a, b) => `(${a} - ${b})`,
  mul: (a, b) => `${a} * ${b}`,
  min: (a, b) => `min(${a}, ${b})`,
  of: (value) => value.toFixed(3),
};

/** Step 1 on numbers: `(towardX, towardY)` is the facet's unit centroid direction. */
export function assembleVertex(
  x: number,
  y: number,
  z: number,
  towardX: number,
  towardY: number,
  spread: number,
  out: [number, number, number, number]
): void {
  const [ax, ay, az] = assemble(numbers, x, y, z, towardX, towardY, spread);
  out[0] = ax;
  out[1] = ay;
  out[2] = az;
}

/** Steps 2 and 3 on a point, in place on `out` (x, y, z; the fourth lane is left alone). */
export function bankVertex(
  out: [number, number, number, number],
  cb: number,
  sb: number,
  ca: number,
  sa: number
): void {
  const [x, y, z] = bank(numbers, out[0], out[1], out[2], cb, sb, ca, sa);
  out[0] = x;
  out[1] = y;
  out[2] = z;
}

/** Steps 2 and 3 on a direction, in place on `out` (x, y, z; the fourth lane is left alone). */
export function orientNormal(
  out: [number, number, number, number],
  cb: number,
  sb: number,
  ca: number,
  sa: number
): void {
  const [x, y, z] = orient(numbers, out[0], out[1], out[2], cb, sb, ca, sa);
  out[0] = x;
  out[1] = y;
  out[2] = z;
}

/** Step 4 on numbers: an oriented model point to world coordinates. */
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
  const [ax, ay, az] = assemble(glsl, 'p.x', 'p.y', 'p.z', 'toward.x', 'toward.y', 'spread');
  const [ox, oy, oz] = orient(glsl, 'p.x', 'p.y', 'p.z', 'cb', 'sb', 'ca', 'sa');
  const [bx, by, bz] = bank(glsl, 'p.x', 'p.y', 'p.z', 'cb', 'sb', 'ca', 'sa');
  const [px, py] = place(glsl, 'at.x', 'at.y', 'p.x', 'p.y', 'scale');
  return `
vec3 assembleVertex(vec3 p, vec2 toward, float spread) {
  return vec3(${ax}, ${ay}, ${az});
}
vec3 bankVertex(vec3 p, float bank, float angle) {
  float cb = cos(bank), sb = sin(bank), ca = cos(angle), sa = sin(angle);
  return vec3(${bx}, ${by}, ${bz});
}
vec3 orientNormal(vec3 p, float bank, float angle) {
  float cb = cos(bank), sb = sin(bank), ca = cos(angle), sa = sin(angle);
  return vec3(${ox}, ${oy}, ${oz});
}
vec2 placeVertex(vec2 at, vec2 p, float scale) {
  return vec2(${px}, ${py});
}`;
})();

/** The farthest a model point ever lands from the centre, whatever the bank. */
function farthest([x, y, z]: readonly [number, number, number]): number {
  return Math.hypot(x, y, z * ROLL_DEPTH);
}

/** Every mesh's vertices that can be its farthest point at some bank, as x, y, z triples. */
const extremes = new WeakMap<MeshEntry, Float64Array>();

/**
 * A vertex can only be the farthest point at some bank if its distance from the
 * model's centre reaches the shortest reach the mesh has at any bank, so the rest
 * are left out once instead of being measured every frame. The shortest reach is
 * sampled; between samples it moves by less than twice the step times the mesh's radius.
 */
function meshExtremes(mesh: MeshEntry): Float64Array {
  let found = extremes.get(mesh);
  if (!found) {
    const vertices = meshAtlas().vertices;
    const points = new Map<string, readonly [number, number, number]>();
    let radius = 0;
    for (let v = mesh.base; v < mesh.base + mesh.count; v++) {
      const o = v * MESH_FLOATS_PER_VERTEX;
      const point = [
        vertices[o] as number,
        vertices[o + 1] as number,
        vertices[o + 2] as number,
      ] as const;
      points.set(point.join(), point);
      radius = Math.max(radius, farthest(point));
    }
    const all = Float64Array.from([...points.values()].flat());
    const samples = 180;
    let shortest = Infinity;
    for (let i = 0; i < samples; i++) {
      shortest = Math.min(shortest, reachAt(all, (i / samples) * Math.PI));
    }
    const floor = shortest - ((2 * Math.PI) / samples) * radius;
    found = Float64Array.from([...points.values()].filter((p) => farthest(p) >= floor).flat());
    extremes.set(mesh, found);
  }
  return found;
}

function reachAt(points: Float64Array, roll: number): number {
  const cb = Math.cos(roll);
  const sb = Math.sin(roll);
  let squared = 0;
  for (let i = 0; i < points.length; i += 3) {
    const [x, y] = bank(
      numbers,
      points[i] as number,
      points[i + 1] as number,
      points[i + 2] as number,
      cb,
      sb,
      1,
      0
    );
    squared = Math.max(squared, x * x + y * y);
  }
  return Math.sqrt(squared);
}

/**
 * Farthest planar reach of a mesh banked by `roll`, in model units. Banking
 * tilts the hull, so its footprint narrows; `pushMesh` divides by this to keep
 * the drawn extent on the hit radius at every bank. A refitted hull takes its
 * stock hull's reach, so every fit of a kit is drawn at one scale; should a
 * module ever stand out past it in a bank, the refit shrinks to stay inside.
 */
export function bankedReach(mesh: MeshEntry, roll: number): number {
  const own = roll === 0 ? mesh.extent : reachAt(meshExtremes(mesh), roll);
  return mesh.stock ? Math.max(own, bankedReach(mesh.stock, roll)) : own;
}
