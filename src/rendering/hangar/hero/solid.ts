/**
 * The hero models' solid modeller (art canon, "Menu stage"): bevelled boxes and
 * plates, lofted shells, turned parts, pipes, trusses and bolts, placed in 3D
 * and sharp-edged like every other object in the game: a turn sharper than 30° is a
 * hard edge, a gentler one is one smooth surface. It is what the hangar
 * needs beyond play's shallow relief: parts with a back, a bore and a socket.
 *
 * Model space: x forward (fore), y to port, z up, in hull radii.
 *
 * Corners are laid out as `heroShape.ts` says, with `UNBAKED` for the open sky
 * of a shape made here. The renderers chip paint and catch light along the
 * hard edges, so a plate reads as machined; an edge between nearly coplanar
 * faces (a round tube's sides) counts as no edge. A triangle's corners run
 * counterclockwise seen from the side its normals stand on; a renderer lights
 * whichever side is seen by that.
 */

import { facetHash } from '../../scene/shading';
import { heroMesh } from './heroMeshes';
import { HERO_FLOATS, type HeroShape, joined, PLATE_FLOATS } from './heroShape';

/**
 * Baked open sky runs 0..1; this marks a shape without one, which gets its
 * bevels, panel seams and rivets from the shader instead of its own geometry.
 */
export const UNBAKED = 2;
/** Stored for a face with no hard edge near: far beyond any wear width. */
const NO_EDGE = 1;
/** How worn a shape is unless told, 0..1. */
const WORN = 0.3;
/** A face narrower than this is left whole; a wider one is a plate the shader cuts into panels. */
const PLATE_LEAST = 0.05;

/** Surface kinds; `heroLight.ts` owns how each one takes light. */
export const HERO = {
  /** The crew's paint: semi-gloss, chipped along its edges. */
  paint: 0,
  /** Off-white ceramic armour. */
  ceramic: 1,
  /** Bare machined steel. */
  steel: 2,
  /** Rough gunmetal: frames, mechanisms, bays. */
  mech: 3,
  /** Dark canopy and lens glass. */
  glass: 4,
  /** White-hot engine throat. */
  hot: 5,
  /** Running light in the crew color. */
  light: 6,
  /** Matte black rubber, hoses and recesses. */
  rubber: 7,
  /** Heat-stained copper: coils, bells and coolant lines. */
  copper: 8,
  /** Amber enamel: warning marks and clamps. */
  amber: 9,
  /** Deep slate paint under the crew color. */
  slate: 10,
  /** Warm lamp. */
  lamp: 11,
  /** White stencil. */
  stencil: 12,
  /** Crinkled gold foil on tanks. */
  foil: 13,
  /** The turntable's top: glossy, with the measured grid lit into it. */
  deck: 14,
  /** Bell metal stained by heat: its facet tone says how far along the bell it is. */
  heat: 15,
  /** Glossy black composite, woven. */
  carbon: 16,
  /** The scorched wall inside a bell: its facet tone says how near the throat, and it glows there. */
  bore: 17,
  /** The crew's color on small hardware: smooth enamel, no hull plates. */
  enamel: 18,
  /** White enamel on small hardware. */
  bone: 19,
  /** A solar cell: deep blue glass. */
  cell: 20,
  /** Coated optics: a dark, sharp mirror. */
  lens: 21,
  /** The bay's sealed floor: dark, level and a little wet, so lamps lie on it as pools. */
  floor: 22,
  /** Gilded mirror: a still, deep gold. */
  gold: 23,
  /** A pressure suit's cloth, and dark padding below a tone of 0.2. */
  cloth: 24,
  /** A helmet's dark mirror: it shows the cabin's screens. */
  visor: 25,
  /** A lit display: its tone says what it shows. */
  screen: 26,
  /** What is left of the bay's big painted marks: thin, scuffed and never brighter than the ship. */
  faded: 27,
  /** Broken rock, dull and warm: what every mineral is dug out of. */
  stone: 28,
  /** The minerals of the belt, in the colors the map and the rocks give them. */
  ice: 29,
  rubble: 30,
  crystal: 31,
} as const;
export type HeroMaterial = (typeof HERO)[keyof typeof HERO];

export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];
type MaterialPick = HeroMaterial | ((band: number, side: number) => HeroMaterial);

export interface Face {
  /** Indices into the primitive's own points. */
  readonly at: readonly number[];
  readonly material: HeroMaterial;
  /** 0..1 tone at each corner, blended between them, instead of one random facet tone. */
  readonly tones?: readonly number[];
}

interface Placement {
  readonly at?: Vec3;
  /** Rotation about z, then y, then x, in degrees. */
  readonly turn?: Vec3;
  readonly scale?: number | Vec3;
  /** How worn what is built here is, 0..1. */
  readonly worn?: number;
}

/** Faces meeting flatter than this share a smooth surface: no edge between them. */
const CREASE = Math.cos((30 * Math.PI) / 180);

/** Tubes and tori are round however few sides they have. */
const ROUND = Math.cos((62 * Math.PI) / 180);

/** Sides that make a part of this radius look round from as near as the stage brings it. */
function roundness(radius: number): number {
  return Math.min(48, Math.max(8, 2 * Math.round(2 + Math.sqrt(radius) * 56)));
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function add(a: Vec3, b: Vec3, scale = 1): Vec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function unit(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** Two directions square to `dir`, the first as near to `up` as it can be. */
function frameOf(dir: Vec3, up: Vec3 = [0, 0, 1]): [Vec3, Vec3] {
  const reference: Vec3 =
    Math.abs(dir[0] * up[0] + dir[1] * up[1] + dir[2] * up[2]) > 0.95 ? [1, 0, 0] : up;
  const side = unit(cross(reference, dir));
  return [unit(cross(dir, side)), side];
}

/** A deterministic 0..1 value for spacing and tone. */
export function pick(seed: number, index: number): number {
  return facetHash(seed, index) / 4294967296;
}

export class Solid {
  /** What is built so far: primitives as they come, and whole parts from Blender. */
  private readonly corners: number[] = [];
  private readonly index: number[] = [];
  private readonly casts: HeroShape[] = [];
  private matrix: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  private worn = WORN;
  private facets = 0;

  constructor(private readonly seed: number) {}

  /** Build `parts` in a placed, turned and scaled local frame. */
  within(placement: Placement, parts: () => void): void {
    const [before, wornBefore] = [this.matrix, this.worn];
    this.worn = placement.worn ?? wornBefore;
    const [rz, ry, rx] = (placement.turn ?? [0, 0, 0]).map((degrees) => (degrees * Math.PI) / 180);
    const [cz, sz] = [Math.cos(rz as number), Math.sin(rz as number)];
    const [cy, sy] = [Math.cos(ry as number), Math.sin(ry as number)];
    const [cx, sx] = [Math.cos(rx as number), Math.sin(rx as number)];
    const s = placement.scale ?? 1;
    const [ax, ay, az] = typeof s === 'number' ? [s, s, s] : s;
    const at = placement.at ?? [0, 0, 0];
    const local = [
      cz * cy * ax,
      (cz * sy * sx - sz * cx) * ay,
      (cz * sy * cx + sz * sx) * az,
      at[0],
      sz * cy * ax,
      (sz * sy * sx + cz * cx) * ay,
      (sz * sy * cx - cz * sx) * az,
      at[1],
      -sy * ax,
      cy * sx * ay,
      cy * cx * az,
      at[2],
    ];
    const next: number[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        let value = c === 3 ? (before[r * 4 + 3] as number) : 0;
        for (let k = 0; k < 3; k++) {
          value += (before[r * 4 + k] as number) * (local[k * 4 + c] as number);
        }
        next.push(value);
      }
    }
    this.matrix = next;
    parts();
    this.matrix = before;
    this.worn = wornBefore;
  }

  /** Whether the current frame is a mirror image: lettering must then run the other way. */
  get mirrored(): boolean {
    const m = (i: number) => this.matrix[i] as number;
    return (
      m(0) * (m(5) * m(10) - m(6) * m(9)) -
        m(1) * (m(4) * m(10) - m(6) * m(8)) +
        m(2) * (m(4) * m(9) - m(5) * m(8)) <
      0
    );
  }

  /** Build once as given and once mirrored to the other side of the hull (y → −y). */
  pair(parts: (side: 1 | -1) => void): void {
    parts(1);
    this.within({ scale: [1, -1, 1] }, () => parts(-1));
  }

  private place(p: Vec3): Vec3 {
    const m = this.matrix as readonly [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return [
      m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
      m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
      m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
    ];
  }

  /** Everything built, ready to draw. */
  finish(): HeroShape {
    const built = {
      vertices: Float32Array.from(this.corners),
      index: Uint32Array.from(this.index),
    };
    // What is drawn here over a part from Blender is the lettering on it.
    const marks = this.casts.length > 0 ? this.corners.length / HERO_FLOATS : 0;
    return { ...joined([built, ...this.casts]), marks, closedFrom: this.index.length };
  }

  /** Place a part modelled in Blender (`heroMeshes.ts`). */
  cast(name: string): void {
    const { vertices: corners, index } = heroMesh(name);
    // Placements only ever turn, mirror and scale evenly, so normals follow the same matrix.
    const m = this.matrix as number[];
    const scale = Math.hypot(m[0] as number, m[4] as number, m[8] as number);
    const vertices = Float32Array.from(corners);
    for (let o = 0; o < corners.length; o += HERO_FLOATS) {
      const x = corners[o] as number;
      const y = corners[o + 1] as number;
      const z = corners[o + 2] as number;
      const nx = corners[o + 3] as number;
      const ny = corners[o + 4] as number;
      const nz = corners[o + 5] as number;
      for (let k = 0; k < 3; k++) {
        const a = m[k * 4] as number;
        const b = m[k * 4 + 1] as number;
        const c = m[k * 4 + 2] as number;
        vertices[o + k] = a * x + b * y + c * z + (m[k * 4 + 3] as number);
        vertices[o + 3 + k] = (a * nx + b * ny + c * nz) / scale;
      }
      const edge = corners[o + 7] as number;
      vertices[o + 7] = edge >= NO_EDGE ? NO_EDGE : edge * scale;
      for (let k = 0; k < 4; k++) {
        vertices[o + PLATE_FLOATS + k] = (corners[o + PLATE_FLOATS + k] as number) * scale;
      }
    }
    // A mirror image turns its triangles inside out: swap two corners to turn them back.
    this.casts.push({
      vertices,
      index: this.mirrored
        ? index.map((_, i) => index[i + ([0, 1, -1][i % 3] as number)] as number)
        : index,
    });
  }

  /** Emit a primitive: shared points and the convex faces over them. */
  mesh(points: readonly Vec3[], faces: readonly Face[], crease = CREASE): void {
    const placed = points.map((point) => this.place(point));
    const normals: Vec3[] = [];
    const weights: Vec3[] = [];
    const around = new Map<number, number[]>();
    const shared = new Map<number, number[]>();
    const key = (a: number, b: number) => Math.min(a, b) * points.length + Math.max(a, b);
    for (const [index, face] of faces.entries()) {
      let n: [number, number, number] = [0, 0, 0];
      for (let i = 0; i < face.at.length; i++) {
        const a = placed[face.at[i] as number] as Vec3;
        const b = placed[face.at[(i + 1) % face.at.length] as number] as Vec3;
        n = [
          n[0] + (a[1] - b[1]) * (a[2] + b[2]),
          n[1] + (a[2] - b[2]) * (a[0] + b[0]),
          n[2] + (a[0] - b[0]) * (a[1] + b[1]),
        ];
        const edge = key(face.at[i] as number, face.at[(i + 1) % face.at.length] as number);
        const owners = shared.get(edge);
        if (owners) {
          owners.push(index);
        } else {
          shared.set(edge, [index]);
        }
      }
      normals.push(unit(n));
      weights.push(n);
      for (const at of face.at) {
        const owners = around.get(at);
        if (owners) {
          owners.push(index);
        } else {
          around.set(at, [index]);
        }
      }
    }
    // Faces that meet gently share their normal, the larger one leading.
    const smoothAt = (index: number, at: number): Vec3 => {
      const n = normals[index] as Vec3;
      let sum: Vec3 = [0, 0, 0];
      for (const other of around.get(at) ?? []) {
        const along = dot(n, normals[other] as Vec3);
        if (Math.abs(along) > crease) {
          sum = add(sum, weights[other] as Vec3, along > 0 ? 1 : -1);
        }
      }
      return unit(sum);
    };
    for (const [index, face] of faces.entries()) {
      const n = normals[index] as Vec3;
      if (!(Math.hypot(n[0], n[1], n[2]) > 0.5)) {
        continue;
      }
      const roll = facetHash(this.seed, this.facets++) / 4294967296;
      const toneAt = (i: number) =>
        face.material + (face.tones?.[i % face.at.length] ?? roll) * 0.98;
      const middleTone = face.at.reduce((sum, _, i) => sum + toneAt(i), 0) / face.at.length;
      const corners = face.at.map((at) => smoothAt(index, at));
      const middle = unit(corners.reduce<Vec3>((sum, corner) => add(sum, corner), [0, 0, 0]));
      let centre: Vec3 = [0, 0, 0];
      for (const at of face.at) {
        centre = add(centre, placed[at] as Vec3, 1 / face.at.length);
      }
      const sides = face.at.map((ia, i) => {
        const ib = face.at[(i + 1) % face.at.length] as number;
        const a = placed[ia] as Vec3;
        const run = sub(placed[ib] as Vec3, a);
        const length = Math.hypot(run[0], run[1], run[2]);
        const hard =
          length > 1e-7 &&
          !(shared.get(key(ia, ib)) ?? []).some((other) => {
            const m = normals[other] as Vec3;
            return other !== index && Math.abs(dot(n, m)) > crease;
          });
        return { a, run, length, hard };
      });
      // How far a point lies from the nearest hard edge's line.
      const inset = (p: Vec3): number => {
        let least = NO_EDGE;
        for (const { a, run, length, hard } of sides) {
          if (hard) {
            const away = cross(run, sub(p, a));
            least = Math.min(least, Math.hypot(away[0], away[1], away[2]) / length);
          }
        }
        return least;
      };
      const plate = plateOf(sides, n);
      // A light told how bright its core is keeps to it, as a built part's does.
      const bake = face.material === HERO.light && face.tones ? 1 : UNBAKED;
      const lay = (p: Vec3, normal: Vec3, tone: number): number =>
        this.corners.push(...p, ...normal, tone, inset(p), bake, 0, ...plate(p), this.worn) /
          HERO_FLOATS -
        1;
      const spot = (i: number) => placed[face.at[i % face.at.length] as number] as Vec3;
      const facing = (i: number) => corners[i % face.at.length] as Vec3;
      const half = (i: number): [Vec3, Vec3, number] => [
        add(spot(i), sub(spot(i + 1), spot(i)), 0.5),
        unit(add(facing(i), facing(i + 1))),
        (toneAt(i) + toneAt(i + 1)) / 2,
      ];
      const whole = (i: number): [Vec3, Vec3, number] => [spot(i), facing(i), toneAt(i)];
      const triangle = (...t: [Vec3, Vec3, number][]) =>
        this.index.push(...t.map((each) => lay(...each)));
      const quad = (...q: [Vec3, Vec3, number][]) => {
        const [a, b, c, d] = q.map((each) => lay(...each)) as [number, number, number, number];
        this.index.push(a, b, c, a, c, d);
      };
      if (sides.length === 4 && sides.every((side) => side.length > 1e-7)) {
        const hard = sides.map((side) => side.hard);
        if (!hard.includes(true)) {
          quad(whole(0), whole(1), whole(2), whole(3));
          continue;
        }
        const first = hard[0] === true ? 0 : 1;
        if (
          hard[first] === hard[first + 2] &&
          hard[1 - first] !== true &&
          hard[3 - first] !== true
        ) {
          // Hard along two facing sides: the distance climbs to the middle line and falls again.
          quad(whole(first), whole(first + 1), half(first + 1), half(first + 3));
          quad(half(first + 3), half(first + 1), whole(first + 2), whole(first + 3));
          continue;
        }
      }
      for (const [i, side] of sides.entries()) {
        if (side.length < 1e-7) {
          continue;
        }
        const middlePoint: [Vec3, Vec3, number] = [centre, middle, middleTone];
        if (!side.hard && inset(spot(i)) < 1e-6 && inset(spot(i + 1)) < 1e-6) {
          // A gentle side between two hard ones: split where the distance peaks.
          triangle(whole(i), half(i), middlePoint);
          triangle(half(i), whole(i + 1), middlePoint);
          continue;
        }
        triangle(whole(i), whole(i + 1), middlePoint);
      }
    }
  }

  /**
   * Skin rings of equal point count into a shell, closed round each ring and
   * capped at the ends unless told not to.
   */
  skin(
    rings: readonly (readonly Vec3[])[],
    material: MaterialPick,
    options: {
      caps?: readonly [HeroMaterial | null, HeroMaterial | null];
      open?: boolean;
      /** 0..1 tone at each ring, blended between them, instead of random facet tones. */
      tone?: (ring: number) => number;
      /** Round each corner of the rings off over this share of its sides; the flats keep their materials. */
      round?: number;
      /** Cosine of the sharpest turn that still reads as one smooth surface. */
      crease?: number;
    } = {}
  ): void {
    if (options.round !== undefined) {
      const { round, ...rest } = options;
      this.skin(
        rings.map((corners) => roundedRing(corners, round)),
        typeof material === 'function'
          ? (band, side) => material(band, Math.floor(side / ROUND_STEPS))
          : material,
        rest
      );
      return;
    }
    const count = (rings[0] as readonly Vec3[]).length;
    const points = rings.flat();
    const faces: Face[] = [];
    const sides = options.open === true ? count - 1 : count;
    for (let r = 0; r + 1 < rings.length; r++) {
      for (let k = 0; k < sides; k++) {
        const next = (k + 1) % count;
        faces.push({
          at: [r * count + k, r * count + next, (r + 1) * count + next, (r + 1) * count + k],
          material: typeof material === 'function' ? material(r, k) : material,
          ...(options.tone
            ? {
                tones: [options.tone(r), options.tone(r), options.tone(r + 1), options.tone(r + 1)],
              }
            : {}),
        });
      }
    }
    const caps = options.caps ?? [
      typeof material === 'function' ? material(0, 0) : material,
      typeof material === 'function' ? material(rings.length - 2, 0) : material,
    ];
    const ring = Array.from({ length: count }, (_, k) => k);
    if (caps[0] !== null) {
      faces.push({ at: ring, material: caps[0] });
    }
    if (caps[1] !== null) {
      faces.push({ at: ring.map((k) => (rings.length - 1) * count + k), material: caps[1] });
    }
    this.mesh(points, faces, options.crease);
  }

  /** A box with bevelled edges. `taper` scales its top face about the centre. */
  box(
    centre: Vec3,
    size: Vec3,
    material: HeroMaterial,
    options: { bevel?: number; taper?: Vec2; shift?: Vec2; top?: HeroMaterial } = {}
  ): void {
    const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const bevel = Math.min(
      options.bevel ?? Math.min(hx, hy, hz) * 0.3,
      Math.min(hx, hy, hz) * 0.95
    );
    const [tx, ty] = options.taper ?? [1, 1];
    const [sx, sy] = options.shift ?? [0, 0];
    const ring = (z: number, inset: number): Vec3[] => {
      const t = (z + hz) / (2 * hz);
      const wx = (hx - inset) * (1 + (tx - 1) * t);
      const wy = (hy - inset) * (1 + (ty - 1) * t);
      const b = Math.min(bevel, wx * 0.9, wy * 0.9);
      const ox = centre[0] + sx * t;
      const oy = centre[1] + sy * t;
      const oz = centre[2] + z;
      return [
        [ox + wx - b, oy - wy, oz],
        [ox + wx, oy - wy + b, oz],
        [ox + wx, oy + wy - b, oz],
        [ox + wx - b, oy + wy, oz],
        [ox - wx + b, oy + wy, oz],
        [ox - wx, oy + wy - b, oz],
        [ox - wx, oy - wy + b, oz],
        [ox - wx + b, oy - wy, oz],
      ];
    };
    this.skin(
      [ring(-hz, bevel), ring(-hz + bevel, 0), ring(hz - bevel, 0), ring(hz, bevel)],
      material,
      {
        caps: [material, options.top ?? material],
      }
    );
  }

  /**
   * A bevelled plate cut to a convex outline. `plane` says which axes the
   * outline runs along; the plate stands from `from` to `to` on the third.
   */
  plate(
    outline: readonly Vec2[],
    plane: 'xy' | 'xz' | 'yz',
    from: number,
    to: number,
    material: HeroMaterial,
    options: { bevel?: number; edge?: HeroMaterial } = {}
  ): void {
    const bevel = options.bevel ?? Math.abs(to - from) * 0.3;
    const at = (point: Vec2, depth: number): Vec3 =>
      plane === 'xy'
        ? [point[0], point[1], depth]
        : plane === 'xz'
          ? [point[0], depth, point[1]]
          : [depth, point[0], point[1]];
    const inner = insetOutline(outline, bevel);
    const step = to > from ? bevel : -bevel;
    const rings = [
      inner.map((point) => at(point, from)),
      outline.map((point) => at(point, from + step)),
      outline.map((point) => at(point, to - step)),
      inner.map((point) => at(point, to)),
    ];
    this.skin(rings, options.edge ?? material, { caps: [material, material] });
  }

  /**
   * A part turned about the axis from `origin` along `dir`: `profile` lists
   * [distance along the axis, radius], and may fold back to bore a nozzle out.
   */
  turned(
    origin: Vec3,
    dir: Vec3,
    profile: readonly Vec2[],
    material: MaterialPick,
    options: {
      sides?: number;
      squash?: number;
      phase?: number;
      caps?: readonly [HeroMaterial | null, HeroMaterial | null];
      tone?: (ring: number) => number;
      crease?: number;
    } = {}
  ): void {
    const axis = unit(dir);
    const [up, side] = frameOf(axis);
    const sides =
      options.sides ?? Math.max(16, roundness(Math.max(...profile.map(([, radius]) => radius))));
    const squash = options.squash ?? 1;
    const phase = options.phase ?? 0.5;
    const rings = profile.map(([along, radius]) =>
      Array.from({ length: sides }, (_, k): Vec3 => {
        const angle = ((k + phase) / sides) * Math.PI * 2;
        const base = add(origin, axis, along);
        return add(
          add(base, up, Math.cos(angle) * radius * squash),
          side,
          Math.sin(angle) * radius
        );
      })
    );
    this.skin(rings, material, {
      ...(options.caps ? { caps: options.caps } : {}),
      ...(options.tone ? { tone: options.tone } : {}),
      ...(options.crease === undefined ? {} : { crease: options.crease }),
    });
  }

  /** A rod between two points, its ends chamfered. */
  rod(a: Vec3, b: Vec3, radius: number, material: HeroMaterial, sides = roundness(radius)): void {
    const run = sub(b, a);
    const length = Math.hypot(run[0], run[1], run[2]);
    const c = Math.min(radius * 0.4, length * 0.2);
    this.turned(
      a,
      run,
      [
        [0, radius - c],
        [c, radius],
        [length - c, radius],
        [length, radius - c],
      ],
      material,
      { sides, crease: ROUND }
    );
  }

  /**
   * A curved plate standing `lift` off a round body: from `along[0]` to `along[1]` on the axis
   * from `origin` along `dir`, over the angles `sweep` (degrees), on radii `radius[0]` to
   * `radius[1]`. Its sides fall to the body, so neighbours meet in a real groove.
   */
  shell(
    origin: Vec3,
    dir: Vec3,
    along: Vec2,
    radius: Vec2,
    sweep: Vec2,
    lift: number,
    material: HeroMaterial
  ): void {
    const axis = unit(dir);
    const [up, side] = frameOf(axis);
    const steps = Math.max(2, Math.ceil(Math.abs(sweep[1] - sweep[0]) / 9));
    const points: Vec3[] = [];
    for (let k = 0; k <= steps; k++) {
      const angle = ((sweep[0] + ((sweep[1] - sweep[0]) * k) / steps) * Math.PI) / 180;
      const out = add(scaleOf(up, Math.cos(angle)), side, Math.sin(angle));
      for (const [end, off] of [
        [0, -0.002],
        [0, lift],
        [1, lift],
        [1, -0.002],
      ] as const) {
        points.push(add(add(origin, axis, along[end]), out, radius[end] + off));
      }
    }
    const faces: Face[] = [
      { at: [0, 1, 2, 3], material },
      { at: [0, 1, 2, 3].map((i) => steps * 4 + i), material },
    ];
    for (let k = 0; k < steps; k++) {
      for (let i = 0; i < 3; i++) {
        const a = k * 4 + i;
        faces.push({ at: [a, a + 1, a + 5, a + 4], material });
      }
    }
    this.mesh(points, faces);
  }

  /** A pipe or hose curving through `points`. */
  pipe(
    points: readonly Vec3[],
    radius: number,
    material: HeroMaterial,
    sides = roundness(radius),
    steps = 7
  ): void {
    const path = curved(points, steps);
    let up: Vec3 = [0, 0, 1];
    const rings = path.map((point, index) => {
      const dir = unit(
        sub(
          path[Math.min(path.length - 1, index + 1)] as Vec3,
          path[Math.max(0, index - 1)] as Vec3
        )
      );
      const [u, v] = frameOf(dir, up);
      up = u;
      return Array.from({ length: sides }, (_, k): Vec3 => {
        const angle = (k / sides) * Math.PI * 2;
        return add(add(point, u, Math.cos(angle) * radius), v, Math.sin(angle) * radius);
      });
    });
    this.skin(rings, material, { crease: ROUND });
  }

  /** A torus: coils, collars and hatch rims. */
  ring(
    centre: Vec3,
    dir: Vec3,
    radius: number,
    thickness: number,
    material: HeroMaterial,
    options: { segments?: number; sides?: number; depth?: number } = {}
  ): void {
    const axis = unit(dir);
    const [up, side] = frameOf(axis);
    const segments = options.segments ?? roundness(radius + thickness);
    const sides = options.sides ?? Math.max(6, Math.round(roundness(thickness) * 0.7));
    const depth = options.depth ?? thickness;
    const points: Vec3[] = [];
    const faces: Face[] = [];
    for (let s = 0; s < segments; s++) {
      const angle = (s / segments) * Math.PI * 2;
      const out = add([0, 0, 0], up, Math.cos(angle));
      const radial = add(out, side, Math.sin(angle));
      for (let k = 0; k < sides; k++) {
        const turn = ((k + 0.5) / sides) * Math.PI * 2;
        points.push(
          add(
            add(centre, radial, radius + Math.cos(turn) * thickness),
            axis,
            Math.sin(turn) * depth
          )
        );
        faces.push({
          at: [
            s * sides + k,
            s * sides + ((k + 1) % sides),
            ((s + 1) % segments) * sides + ((k + 1) % sides),
            ((s + 1) % segments) * sides + k,
          ],
          material,
        });
      }
    }
    this.mesh(points, faces, ROUND);
  }

  /** Hex bolts in a circle round `dir`. */
  boltRing(
    centre: Vec3,
    dir: Vec3,
    radius: number,
    count: number,
    size: number,
    material: HeroMaterial = HERO.steel
  ): void {
    const axis = unit(dir);
    const [up, side] = frameOf(axis);
    for (let k = 0; k < count; k++) {
      const angle = ((k + 0.5) / count) * Math.PI * 2;
      const at = add(add(centre, up, Math.cos(angle) * radius), side, Math.sin(angle) * radius);
      this.turned(
        at,
        axis,
        [
          [0, size],
          [size * 0.7, size],
          [size, size * 0.7],
        ],
        material,
        {
          sides: 6,
          caps: [null, material],
        }
      );
    }
  }

  /** A row of hex bolts standing on a surface facing `normal`. */
  bolts(
    from: Vec3,
    to: Vec3,
    normal: Vec3,
    count: number,
    size: number,
    material: HeroMaterial = HERO.steel
  ): void {
    for (let k = 0; k < count; k++) {
      const t = count === 1 ? 0.5 : k / (count - 1);
      const at = add(from, sub(to, from), t);
      this.turned(
        at,
        normal,
        [
          [0, size],
          [size * 0.7, size],
          [size, size * 0.7],
        ],
        material,
        {
          sides: 6,
          caps: [null, material],
        }
      );
    }
  }

  /** A lattice boom: three chords with rings of braces between them. */
  truss(
    a: Vec3,
    b: Vec3,
    width: number,
    bays: number,
    radius: number,
    material: HeroMaterial
  ): void {
    const axis = unit(sub(b, a));
    const [up, side] = frameOf(axis);
    const chord = (k: number, t: number): Vec3 => {
      const angle = (k / 3) * Math.PI * 2 + Math.PI / 6;
      return add(
        add(add(a, sub(b, a), t), up, Math.sin(angle) * width),
        side,
        Math.cos(angle) * width
      );
    };
    for (let k = 0; k < 3; k++) {
      this.rod(chord(k, 0), chord(k, 1), radius, material);
      for (let i = 0; i < bays; i++) {
        const [t0, t1] = [i / bays, (i + 1) / bays];
        this.rod(chord(k, t0), chord((k + 1) % 3, t1), radius * 0.62, material, 6);
        this.rod(chord(k, t1), chord((k + 1) % 3, t1), radius * 0.62, material, 6);
      }
    }
  }

  /**
   * A flat marking laid on a surface: `centre` on it, `along` the marking's
   * length and `normal` off the surface.
   */
  mark(
    centre: Vec3,
    along: Vec3,
    normal: Vec3,
    size: Vec2,
    material: HeroMaterial,
    skew = 0
  ): void {
    const n = unit(normal);
    const u = unit(sub(along, scaleOf(n, dot(along, n))));
    const v = cross(n, u);
    const lift = add(centre, n, 0.0016);
    const [hx, hy] = [size[0] / 2, size[1] / 2];
    const corner = (x: number, y: number) => add(add(lift, u, x + y * skew), v, y);
    this.mesh(
      [corner(-hx, -hy), corner(hx, -hy), corner(hx, hy), corner(-hx, hy)],
      [{ at: [0, 1, 2, 3], material }]
    );
  }

  /** One corner of a level floor lit `lit` of the way, with no edge near it; its place in `corners`. */
  private flat(at: Vec3, material: HeroMaterial, lit: number): number {
    const corner = [...at, 0, 0, 1, material + 0.5, NO_EDGE, lit, 0, 0, 0, 0, 0, 0];
    return this.corners.push(...corner) / HERO_FLOATS - 1;
  }

  /** The dark something standing at `at` lays on a level floor: black under it, nothing at its rim. */
  shade(at: Vec3, reach: Vec2, material: HeroMaterial, turn = 0, open = 0): void {
    const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    const lay = (x: number, y: number, lit: number): number =>
      this.flat([at[0] + cos * x - sin * y, at[1] + sin * x + cos * y, at[2]], material, lit);
    const middle = lay(0, 0, open);
    const sides = 20;
    const ring = (share: number, lit: number) =>
      Array.from({ length: sides }, (_, k) => {
        const angle = (k / sides) * Math.PI * 2;
        return lay(Math.cos(angle) * reach[0] * share, Math.sin(angle) * reach[1] * share, lit);
      });
    const [inner, outer] = [ring(0.5, 0.12 + 0.88 * open), ring(1, 1)];
    for (let k = 0; k < sides; k++) {
      const next = (k + 1) % sides;
      const [a, b, c, d] = [inner[k], inner[next], outer[next], outer[k]] as [
        number,
        number,
        number,
        number,
      ];
      this.index.push(middle, a, b, d, c, b, d, b, a);
    }
  }

  /**
   * The shadow a hose `radius` thick lays along `points` on a level floor at `ground`: dark, with a
   * clean edge where the hose lies on it, and wider, fainter and softer only as far as it hangs over it.
   */
  hoseShadow(
    points: readonly Vec3[],
    radius: number,
    ground: number,
    material: HeroMaterial
  ): void {
    const path = curved(points, 9);
    const rails = path.map((at, k) => {
      const [before, after] = [path[Math.max(0, k - 1)] ?? at, path[k + 1] ?? at];
      const [dx, dy] = [after[0] - before[0], after[1] - before[1]];
      const length = Math.hypot(dx, dy) || 1;
      const over = Math.max(0, at[2] - radius - ground);
      const [soft, lit] = [0.003 + 0.2 * over, Math.min(0.85, 0.16 + 1.1 * over)];
      // The bay's key stands up and to the left.
      const [x, y] = [at[0] + 0.5 * (over + radius), at[1] - 0.33 * (over + radius)];
      return (
        [
          [-radius - soft, 1],
          [-radius, lit],
          [radius, lit],
          [radius + soft, 1],
        ] as const
      ).map(([out, tone]) =>
        this.flat([x - (dy / length) * out, y + (dx / length) * out, ground], material, tone)
      );
    });
    for (let k = 1; k < rails.length; k++) {
      const [from, to] = [rails[k - 1] as number[], rails[k] as number[]];
      for (const rail of [0, 1, 2]) {
        const [a, b, c, d] = [from[rail], from[rail + 1], to[rail + 1], to[rail]] as [
          number,
          number,
          number,
          number,
        ];
        this.index.push(a, d, c, a, c, b);
      }
    }
  }

  /** Amber and black hazard chevrons along a band. */
  hazard(centre: Vec3, along: Vec3, normal: Vec3, size: Vec2, count: number): void {
    const u = unit(along);
    const step = size[0] / count;
    this.mark(centre, along, normal, [size[0] + step * 0.4, size[1]], HERO.rubber);
    for (let k = 0; k < count; k++) {
      const at = add(add(centre, u, -size[0] / 2 + (k + 0.5) * step), unit(normal), 0.0012);
      this.mark(at, along, normal, [step * 0.48, size[1] * 0.96], HERO.amber, 0.6);
    }
  }

  /**
   * Louvres: a dark recess with `count` slats across it, on the surface facing
   * `normal`, `along` the row.
   */
  vent(
    centre: Vec3,
    along: Vec3,
    normal: Vec3,
    size: Vec2,
    count: number,
    slat: HeroMaterial = HERO.steel
  ): void {
    const n = unit(normal);
    const u = unit(sub(along, scaleOf(n, dot(along, n))));
    const v = cross(n, u);
    this.mark(centre, along, normal, size, HERO.rubber);
    const step = size[0] / count;
    for (let k = 0; k < count; k++) {
      const x = -size[0] / 2 + (k + 0.5) * step;
      const base = add(centre, u, x);
      const p = (dx: number, dy: number, dz: number): Vec3 =>
        add(add(add(base, u, dx), v, dy), n, dz);
      const h = size[1] / 2;
      const w = step * 0.36;
      this.skin(
        [
          [p(-w, -h, 0), p(w * 0.2, -h, 0), p(w, -h, step * 0.55), p(w * 0.1, -h, step * 0.55)],
          [p(-w, h, 0), p(w * 0.2, h, 0), p(w, h, step * 0.55), p(w * 0.1, h, step * 0.55)],
        ],
        slat
      );
    }
    // The frame round the recess.
    const lip = Math.min(size[0], size[1]) * 0.08 + 0.002;
    for (const s of [-1, 1]) {
      this.bar(
        add(centre, v, s * (size[1] / 2 + lip / 2)),
        u,
        v,
        n,
        [size[0] + lip * 2, lip, step * 0.6 + 0.003],
        HERO.mech
      );
      this.bar(
        add(centre, u, s * (size[0] / 2 + lip / 2)),
        v,
        u,
        n,
        [size[1], lip, step * 0.6 + 0.003],
        HERO.mech
      );
    }
  }

  /** A square bar lying on a surface, in the frame (`u`, `v`, `n`). */
  bar(centre: Vec3, u: Vec3, v: Vec3, n: Vec3, size: Vec3, material: HeroMaterial): void {
    const p = (x: number, y: number, z: number) =>
      add(add(add(centre, u, x * size[0]), v, y * size[1]), n, z * size[2]);
    this.skin(
      [
        [p(-0.5, -0.5, 0), p(0.5, -0.5, 0), p(0.5, 0.5, 0), p(-0.5, 0.5, 0)],
        [p(-0.5, -0.5, 0.75), p(0.5, -0.5, 0.75), p(0.5, 0.5, 0.75), p(-0.5, 0.5, 0.75)],
        [p(-0.47, -0.36, 1), p(0.47, -0.36, 1), p(0.47, 0.36, 1), p(-0.47, 0.36, 1)],
      ],
      material
    );
  }

  /** An access hatch: a raised plate with a dark seam, a handle and corner bolts. */
  hatch(centre: Vec3, along: Vec3, normal: Vec3, size: Vec2, material: HeroMaterial): void {
    const n = unit(normal);
    const u = unit(sub(along, scaleOf(n, dot(along, n))));
    const v = cross(n, u);
    this.mark(centre, along, normal, [size[0] + 0.012, size[1] + 0.012], HERO.rubber);
    this.bar(centre, u, v, n, [size[0], size[1], 0.007], material);
    const top = add(centre, n, 0.007);
    for (const [x, y] of [
      [-0.4, -0.36],
      [0.4, -0.36],
      [0.4, 0.36],
      [-0.4, 0.36],
    ] as const) {
      this.bolts(
        add(add(top, u, x * size[0]), v, y * size[1]),
        add(add(top, u, x * size[0]), v, y * size[1]),
        n,
        1,
        0.0035
      );
    }
    this.bar(top, u, v, n, [size[0] * 0.34, size[1] * 0.16, 0.005], HERO.amber);
  }
}

/**
 * Where a point lies on a face as a plate: along its longest side and across it, then the
 * plate's length and width; nothing for a face too narrow to cut into panels.
 */
function plateOf(
  sides: readonly { readonly a: Vec3; readonly run: Vec3; readonly length: number }[],
  normal: Vec3
): (p: Vec3) => readonly [number, number, number, number] {
  const longest = sides.reduce((most, side) => (side.length > most.length ? side : most));
  const u = unit(longest.run);
  const v = cross(normal, u);
  const [us, vs] = [u, v].map((axis) => sides.map(({ a }) => dot(a, axis))) as [number[], number[]];
  const [u0, v0] = [Math.min(...us), Math.min(...vs)];
  const [length, width] = [Math.max(...us) - u0, Math.max(...vs) - v0];
  return Math.min(length, width) < PLATE_LEAST
    ? () => [0, 0, 0, 0]
    : (p) => [dot(p, u) - u0, dot(p, v) - v0, length, width];
}

/** Points a rounded corner is cut into. */
const ROUND_STEPS = 4;

/**
 * A ring with its corners rounded over `share` of the sides that meet there. Corner k's points come
 * first and the flat of side k after them, so side k's material covers both.
 */
function roundedRing(ring: readonly Vec3[], share: number): Vec3[] {
  return ring.flatMap((corner, k) => {
    const before = ring[(k + ring.length - 1) % ring.length] as Vec3;
    const after = ring[(k + 1) % ring.length] as Vec3;
    const from = add(corner, sub(before, corner), share);
    const to = add(corner, sub(after, corner), share);
    return Array.from({ length: ROUND_STEPS }, (_, i): Vec3 => {
      const t = i / (ROUND_STEPS - 1);
      return [0, 1, 2].map(
        (c) =>
          (from[c] as number) * (1 - t) ** 2 +
          2 * (corner[c] as number) * t * (1 - t) +
          (to[c] as number) * t * t
      ) as unknown as Vec3;
    });
  });
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function scaleOf(a: Vec3, scale: number): Vec3 {
  return [a[0] * scale, a[1] * scale, a[2] * scale];
}

/** A smooth path through `points`, `steps` to each span. */
function curved(points: readonly Vec3[], steps: number): Vec3[] {
  const path: Vec3[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const p0 = points[Math.max(0, i - 1)] as Vec3;
    const p1 = points[i] as Vec3;
    const p2 = points[i + 1] as Vec3;
    const p3 = points[Math.min(points.length - 1, i + 2)] as Vec3;
    for (let s = 0; s < steps; s++) {
      path.push(catmullRom(p0, p1, p2, p3, s / steps));
    }
  }
  path.push(points[points.length - 1] as Vec3);
  return path;
}

function catmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const blend = (a: number, b: number, c: number, d: number) =>
    0.5 *
    (2 * b +
      (c - a) * t +
      (2 * a - 5 * b + 4 * c - d) * t * t +
      (3 * b - a - 3 * c + d) * t * t * t);
  return [
    blend(p0[0], p1[0], p2[0], p3[0]),
    blend(p0[1], p1[1], p2[1], p3[1]),
    blend(p0[2], p1[2], p2[2], p3[2]),
  ];
}

/** Move every side of a convex outline inward by `amount`. */
function insetOutline(outline: readonly Vec2[], amount: number): Vec2[] {
  let area = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i] as Vec2;
    const b = outline[(i + 1) % outline.length] as Vec2;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area > 0 ? 1 : -1;
  return outline.map((point, i) => {
    const before = outline[(i + outline.length - 1) % outline.length] as Vec2;
    const after = outline[(i + 1) % outline.length] as Vec2;
    const normal = (a: Vec2, b: Vec2): Vec2 => {
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const length = Math.hypot(dx, dy) || 1;
      return [(-dy / length) * sign, (dx / length) * sign];
    };
    const n0 = normal(before, point);
    const n1 = normal(point, after);
    const share = Math.max(0.35, 1 + n0[0] * n1[0] + n0[1] * n1[1]);
    return [
      point[0] + ((n0[0] + n1[0]) / share) * amount,
      point[1] + ((n0[1] + n1[1]) / share) * amount,
    ];
  });
}
