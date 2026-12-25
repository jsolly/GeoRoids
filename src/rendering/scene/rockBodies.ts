/**
 * The solid shape of a rock: a few convex blocks run together, each the space
 * under its own flat planes. Every mineral has families of builds, so no two
 * minerals share an outline or a relief and no two rocks of one mineral look
 * stamped: ice is split slabs, metal stepped plates, rubble fused boulders,
 * crystal crossing prisms. A rock is solid all the way round, because it rolls:
 * it turns about its own z axis, which leans away from the viewer
 * (`rockLean`), so its faces rise over one edge, cross the light and sink.
 *
 * Every body is cut once from its seed and fitted (`fitted`): its farthest
 * point is exactly 1, the hit size, and at every angle it can roll to its
 * outline stays above `OUTLINE_FLOOR`, but for clefts too narrow to shoot
 * through.
 */

import { isMirrorRock } from '../../../shared/asteroidReflection';
import type { AsteroidPhenomenon } from '../../../shared-types';
import { ROCK_MINERAL } from './rockMinerals';
import { facetHash } from './shading';

export type Vec3 = [number, number, number];
/** x, y, z, w: turns body axes into view axes (x right, y down, z toward the viewer). */
export type Turn = [number, number, number, number];

/** Floats per row entry: a plane is n · (1 + tag), d · (1 + tag); a header an axis and its mark. */
export const PLANE_FLOATS = 4;
/** Entries per body: planes and one header per block or bite. */
export const MAX_PLANES = 208;
/** The fourth float of a block's header, which no plane's reaches, and of a bite's. */
export const BLOCK_HEADER = 1000;
export const BITE_HEADER = 2000;
/** A plane's tag is a seeded 0..1 tone; the dark core the blocks stand in adds this. */
export const ROCK_MATRIX_TAG = 1;
/** Broken faces, of a bite or a snapped crystal, add this. */
export const ROCK_BITE_TAG = 2;
/** The nearest an intact outline comes to its centre, the canon's band: long rocks (ice, crystal) go slimmer. */
const OUTLINE_FLOOR = { stout: 0.7, long: 0.62 };
/** A cleft may cut deeper than the floor when it is narrower than this either way (radians). */
const CLEFT_REACH = 0.3;
const TAU = Math.PI * 2;

/** Seeded 0..1 value; `ROCK_HASH_GLSL`'s `rockHash` is the same number. */
export function rockHash(seed: number, salt: number): number {
  return facetHash(seed, salt) / 4294967296;
}

export const ROCK_HASH_GLSL = `
float rockHash(uint seed, uint salt) {
  return float(facetHash(seed, salt)) / 4294967296.0;
}`;

/** One cut rock: `rows` holds each bite and block as a header and its planes, bites first. */
export interface RockBody {
  readonly rows: Float32Array;
  readonly count: number;
}

type Random = () => number;

/** The plane n · p = d; its block lies under it, or its bite. */
export interface Face {
  n: Vec3;
  d: number;
  tag: number;
}

interface Block {
  faces: Face[];
  /** The way its grain runs. */
  axis: Vec3;
}

function dot(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(v: Readonly<Vec3>): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** a·x + b·y + c·z. */
function mix3(
  x: Readonly<Vec3>,
  a: number,
  y: Readonly<Vec3>,
  b: number,
  z: Readonly<Vec3>,
  c: number
): Vec3 {
  return [
    x[0] * a + y[0] * b + z[0] * c,
    x[1] * a + y[1] * b + z[1] * c,
    x[2] * a + y[2] * b + z[2] * c,
  ];
}

export function turnAbout(axis: Readonly<Vec3>, angle: number): Turn {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

/** The turn that does `first`, then `then`. */
export function turnBoth(then: Readonly<Turn>, first: Readonly<Turn>): Turn {
  const [ax, ay, az, aw] = then;
  const [bx, by, bz, bw] = first;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function turned(q: Readonly<Turn>, x: number, y: number, z: number): Vec3 {
  const tx = 2 * (q[1] * z - q[2] * y);
  const ty = 2 * (q[2] * x - q[0] * z);
  const tz = 2 * (q[0] * y - q[1] * x);
  return [
    x + q[3] * tx + q[1] * tz - q[2] * ty,
    y + q[3] * ty + q[2] * tx - q[0] * tz,
    z + q[3] * tz + q[0] * ty - q[1] * tx,
  ];
}

/** View axes back to body axes. */
export function unturned(q: Readonly<Turn>, x: number, y: number, z: number): Vec3 {
  return turned([-q[0], -q[1], -q[2], q[3]], x, y, z);
}

const LEAN = { least: 0.95, range: 0.3, angleSalt: 310, waySalt: 311 } as const;

/** How a rock's spin axis leans away from the viewer: seeded, the same for every pilot. */
function rockLean(seed: number): Turn {
  const lean = LEAN.least + LEAN.range * rockHash(seed, LEAN.angleSalt);
  const way = TAU * rockHash(seed, LEAN.waySalt);
  return turnAbout([-Math.sin(way), Math.cos(way), 0], lean);
}

/** What decides the way a rock faces: its id, the angle the server has turned it to, and its kind. */
interface TurningRock {
  id: string;
  angle: number;
  phenomenon?: AsteroidPhenomenon;
}

/** A float carries whole numbers this far, and two rocks on one screen all but never share a seed. */
const SEEDS = 2 ** 24;

/** FNV-1a of an id: the seed everything about a rock's looks comes from. */
export function hashId(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  return (hash >>> 0) % SEEDS;
}

const UPRIGHT: Readonly<Vec3> = [0, 0, 1];

/**
 * The turn of a rock the server has spun to `angle`. It rolls about an axis
 * leaning away from the viewer, so every pilot sees the same face; a mirror
 * rock, whose drawn polygon is what bolts bounce off, turns flat.
 */
export function rollTurn(seed: number, angle: number, flat = false): Turn {
  const spun = turnAbout(UPRIGHT, angle);
  return flat ? spun : turnBoth(rockLean(seed), spun);
}

export function rockTurn(rock: TurningRock): Turn {
  return rollTurn(hashId(rock.id), rock.angle, isMirrorRock(rock));
}

class BodyCutter {
  readonly blocks: Block[] = [];
  /** Its points reach the hit size, chopped only at the very tip, and it may be slimmer. */
  long = false;

  constructor(readonly random: Random) {}

  get floor(): number {
    return this.long ? OUTLINE_FLOOR.long : OUTLINE_FLOOR.stout;
  }

  between(low: number, high: number): number {
    return low + (high - low) * this.random();
  }

  pick(count: number): number {
    return Math.min(count - 1, Math.floor(this.random() * count));
  }

  direction(): Vec3 {
    const z = this.between(-1, 1);
    const angle = this.random() * TAU;
    const flat = Math.sqrt(1 - z * z);
    return [Math.cos(angle) * flat, Math.sin(angle) * flat, z];
  }

  /** Three square axes, the first within `lean` of lying across the spin axis: it sweeps round as the rock rolls. */
  frame(lean: number): [Vec3, Vec3, Vec3] {
    return this.axes(this.between(-lean, lean));
  }

  /** Three square axes, the first within `lean` of the spin axis: the rock rolls about its own length, like a log. */
  axle(lean: number): [Vec3, Vec3, Vec3] {
    return this.axes(Math.PI / 2 - this.between(0, lean));
  }

  /** The first axis stands `tilt` up from lying across the spin axis. */
  private axes(tilt: number): [Vec3, Vec3, Vec3] {
    const angle = this.random() * TAU;
    const a: Vec3 = [
      Math.cos(angle) * Math.cos(tilt),
      Math.sin(angle) * Math.cos(tilt),
      Math.sin(tilt),
    ];
    const b = unit(cross(a, [0, 0, 1]));
    const c = cross(a, b);
    const roll = this.random() * TAU;
    return [
      a,
      mix3(b, Math.cos(roll), c, Math.sin(roll), a, 0),
      mix3(b, -Math.sin(roll), c, Math.cos(roll), a, 0),
    ];
  }

  face(n: Readonly<Vec3>, d: number, tag = this.random()): Face {
    return { n: unit(n), d, tag };
  }

  /** A face through `at` with normal `n`. */
  through(n: Readonly<Vec3>, at: Readonly<Vec3>, tag = this.random()): Face {
    const normal = unit(n);
    return { n: normal, d: dot(normal, at), tag };
  }

  block(axis: Readonly<Vec3>, faces: Face[]): Block {
    const block = { axis: [...axis] as Vec3, faces };
    this.blocks.push(block);
    return block;
  }

  /** A box round `at` along `frame`, `half` each way, its faces askew by up to `skew`. */
  box(
    at: Readonly<Vec3>,
    frame: readonly [Vec3, Vec3, Vec3],
    half: Readonly<Vec3>,
    skew: number
  ): Block {
    const faces: Face[] = [];
    for (let k = 0; k < 3; k++) {
      const along = frame[k] as Vec3;
      const u = frame[(k + 1) % 3] as Vec3;
      const v = frame[(k + 2) % 3] as Vec3;
      for (const side of [1, -1]) {
        const n = mix3(along, side, u, this.between(-skew, skew), v, this.between(-skew, skew));
        const reach = (half[k] as number) * side;
        faces.push(this.through(n, mix3(along, reach, at, 1, at, 0)));
      }
    }
    return this.block(frame[0], faces);
  }

  /** A boulder of about `sides` faces round `at`. */
  boulder(at: Readonly<Vec3>, radius: number, sides: number, tag = 0): Block {
    const faces: Face[] = [];
    const turn = this.random() * TAU;
    for (let i = 0; i < sides; i++) {
      // Spread evenly over the sphere, then shaken.
      const z = 1 - (2 * (i + 0.5)) / sides;
      const angle = turn + i * 2.39996;
      const flat = Math.sqrt(1 - z * z);
      const n = unit([
        Math.cos(angle) * flat + this.between(-0.22, 0.22),
        Math.sin(angle) * flat + this.between(-0.22, 0.22),
        z + this.between(-0.22, 0.22),
      ]);
      faces.push({
        n,
        d: dot(n, at) + radius * this.between(0.8, 1.02),
        tag: tag + this.random() * 0.99,
      });
    }
    return this.block(unit(at[0] === 0 && at[1] === 0 ? [1, 0, 0.2] : at), faces);
  }

  /** A spar through `at` along `way`, pointed at both ends `reach` out, `wide` and `thin` half across. */
  spar(at: Readonly<Vec3>, way: Readonly<Vec3>, reach: number, wide: number, thin: number): Block {
    const axis = unit(way);
    const side = unit(cross(axis, this.direction()));
    const over = cross(axis, side);
    const faces: Face[] = [];
    const turn = this.random() * TAU;
    for (const [k, half] of [wide, thin, wide, wide, thin].entries()) {
      const angle = turn + (k / 5) * TAU + this.between(-0.16, 0.16);
      const out = mix3(
        side,
        Math.cos(angle),
        over,
        Math.sin(angle),
        axis,
        this.between(-0.07, 0.07)
      );
      faces.push(this.through(out, mix3(out, half * this.between(0.9, 1.08), at, 1, at, 0)));
    }
    for (const end of [1, -1]) {
      const tip = mix3(axis, end * reach, at, 1, at, 0);
      const start = this.random() * TAU;
      for (let k = 0; k < 3; k++) {
        const angle = start + (k / 3) * TAU + this.between(-0.3, 0.3);
        const steep = k === 0 ? this.between(0.35, 0.5) : this.between(0.6, 0.95);
        const out = mix3(axis, end * steep, side, Math.cos(angle), over, Math.sin(angle));
        faces.push(this.through(out, tip));
      }
    }
    return this.block(axis, faces);
  }

  /** A prism from `heel` behind the centre to a point at `tip`, `wide` and `thin` half across. */
  prism(tip: Readonly<Vec3>, heel: number, wide: number, thin: number): Block {
    const axis = unit(tip);
    const side = unit(cross(axis, this.direction()));
    const over = cross(axis, side);
    const taper = this.between(0.06, 0.16);
    const faces: Face[] = [];
    const turn = this.between(-0.3, 0.3);
    for (const [k, reach] of [wide, thin, wide, thin].entries()) {
      const angle = turn + (k * Math.PI) / 2 + this.between(-0.2, 0.2);
      const out = mix3(side, Math.cos(angle), over, Math.sin(angle), axis, taper);
      faces.push(this.face(out, reach * this.between(0.9, 1.1) + 0.02));
    }
    // Three facets close the point, one of them long.
    const start = this.random() * TAU;
    for (let k = 0; k < 3; k++) {
      const angle = start + (k / 3) * TAU + this.between(-0.3, 0.3);
      const steep = k === 0 ? this.between(0.3, 0.45) : this.between(0.55, 0.85);
      faces.push(
        this.through(mix3(axis, steep, side, Math.cos(angle), over, Math.sin(angle)), tip)
      );
    }
    faces.push(this.face(mix3(axis, -1, side, 0, over, 0), heel));
    return this.block(axis, faces);
  }
}

/** An ice slab's breadth and thickness, against its length. */
const SLIM = 0.84;

/** Ice: long slabs cleaved along one grain, stepped, slipped, sheared at the ends and split. */
/** Corners broken off each slab of ice. */
const CALVED = 3;

function cutIce(cut: BodyCutter): void {
  cut.long = true;
  const family = cut.pick(5);
  const frame = cut.random() < 0.6 ? cut.axle(0.35) : cut.frame(0.5);
  const [long, broad, stack] = frame;
  // The long edges are worn off, so a berg is longer than it is thick from every side.
  const worn = [1, -1].flatMap((side) =>
    [1, -1].map((up) =>
      cut.face(
        mix3(broad, side * cut.between(0.7, 1.1), stack, up, long, 0),
        cut.between(0.62, 0.69)
      )
    )
  );
  // Every slab of a berg is sheared the same way at each end, one end long and one blunt.
  const hand = cut.random() < 0.5 ? 1 : -1;
  const bevels = [
    { end: 1, side: hand, tilt: cut.between(0.75, 1.0), d: cut.between(0.76, 0.84) },
    { end: 1, side: -hand, tilt: cut.between(0.3, 0.55), d: cut.between(0.88, 0.95) },
    { end: -1, side: -hand, tilt: cut.between(0.6, 0.9), d: cut.between(0.78, 0.86) },
    { end: -1, side: hand, tilt: cut.between(0.15, 0.45), d: cut.between(0.86, 0.94) },
  ];
  const slab = (from: number, to: number, slipLong: number, low: number, high: number): Block => {
    const at = mix3(
      stack,
      (SLIM * (from + to)) / 2,
      long,
      slipLong,
      broad,
      (SLIM * (low + high)) / 2
    );
    const half: Vec3 = [1.4, (SLIM * (high - low)) / 2, (SLIM * (to - from)) / 2];
    const block = cut.box(at, frame, half, 0.03);
    // The long faces first and last run free: the shears close the ends.
    block.faces.splice(0, 2);
    for (const { end, side, tilt, d } of bevels) {
      const n = mix3(
        long,
        end * Math.cos(tilt),
        broad,
        side * Math.sin(tilt),
        stack,
        cut.between(-0.16, 0.16)
      );
      block.faces.push(cut.face(n, d + end * slipLong * Math.cos(tilt) - cut.between(0, 0.05)));
    }
    block.faces.push(...worn.map(({ n, d }) => cut.face(n, d)));
    // Broken shoulders: a berg calves off its corners, never twice alike.
    for (let k = 0; k < CALVED; k++) {
      const side = (k + (hand > 0 ? 0 : 1)) % 2 === 0 ? 1 : -1;
      const n = mix3(
        long,
        (k < 2 ? 1 : -1) * cut.between(0.45, 0.8),
        broad,
        side * cut.between(0.5, 0.9),
        stack,
        cut.between(-0.7, 0.7)
      );
      block.faces.push(cut.face(n, cut.between(0.66, 0.8)));
    }
    return block;
  };
  if (family === 0) {
    // Three uneven slabs slipped along each other, the middle one longest.
    const a = cut.between(-0.34, -0.2);
    const b = cut.between(0.16, 0.34);
    slab(-0.76, a, hand * cut.between(0.08, 0.18), -0.5, cut.between(0.4, 0.6));
    slab(a - 0.02, b + 0.02, 0, -0.74, 0.76);
    slab(b, 0.74, -hand * cut.between(0.1, 0.22), cut.between(-0.62, -0.4), 0.46);
  } else if (family === 1) {
    // One berg split end to end by a wedge.
    const way = cut.between(0.16, 0.3) * hand;
    for (const side of [1, -1]) {
      const block = slab(-0.8, 0.8, 0, -0.78, 0.76);
      block.faces.push(
        cut.face(mix3(broad, -side, long, way - side * 0.1, stack, 0.12), side * -0.02 - 0.03)
      );
    }
    slab(-0.46, 0.4, 0, -0.42, 0.44);
  } else if (family === 2) {
    // A thick shard with a blade leaning on it.
    slab(-0.74, 0.3, 0, -0.76, 0.7);
    const lean = unit(mix3(stack, 1, broad, -0.55 * hand, long, cut.between(-0.2, 0.2)));
    const across = unit(cross(lean, long));
    cut.box(
      mix3(lean, 0.42, long, 0.08, broad, 0),
      [unit(cross(across, lean)), across, lean],
      [0.78, 0.36, 0.34],
      0.08
    );
  } else if (family === 3) {
    // Terraces climbing to one side, each shorter than the one below.
    let from = -0.76;
    for (let i = 0; i < 4; i++) {
      const thick = cut.between(0.34, 0.42);
      const inset = Math.max(0, i - 0.6) * cut.between(0.14, 0.2);
      slab(from, from + thick, hand * (0.1 - i * 0.08), -0.78 + inset, 0.76 - inset * 0.3);
      from += thick - 0.01;
    }
  } else {
    // Two slabs grown through each other.
    slab(-0.42, 0.44, 0, -0.78, 0.8);
    const askew = cut.between(1.1, 1.4) * hand;
    const over = unit(mix3(stack, Math.cos(askew), broad, Math.sin(askew), long, 0.12));
    const flat = unit(cross(over, long));
    cut.box([0, 0, 0], [unit(cross(flat, over)), flat, over], [0.54, 0.8, 0.3], 0.06);
  }
}

/** Corners worn off each block of metal. */
const WORN_CORNERS = 4;

/** Metal: a few heavy blocks grown into each other at right angles, their corners worn off. */
function cutMetal(cut: BodyCutter): void {
  const family = cut.pick(5);
  const frame = cut.frame(0.6);
  const skew = 0.015;
  const box = (at: Readonly<Vec3>, half: Readonly<Vec3>, axes = frame): void => {
    const middle = mix3(axes[0], at[0], axes[1], at[1], axes[2], at[2]);
    const block = cut.box(middle, axes as [Vec3, Vec3, Vec3], half, skew);
    const first = cut.pick(8);
    for (let k = 0; k < WORN_CORNERS; k++) {
      // Three of every four corners in turn are worn to a flat, each by a different depth.
      const corner = first + k + Math.floor(k / 3);
      const way = [1, 2, 4].map((bit) => (corner & bit ? 1 : -1) * cut.between(0.7, 1.3));
      const n = mix3(
        axes[0],
        way[0] as number,
        axes[1],
        way[1] as number,
        axes[2],
        way[2] as number
      );
      const reach = half.reduce((sum, h, i) => sum + h * Math.abs(way[i] as number), 0);
      block.faces.push(
        cut.face(n, dot(unit(n), middle) + (reach / Math.hypot(...way)) * cut.between(0.72, 0.86))
      );
    }
  };
  // A bar through the block along axis `k`: a plate stands out of the two sides it ends on.
  const bar = (k: number, low: number, high: number, u: number, v: number, slip: number): void => {
    const at: Vec3 = [0, 0, 0];
    const half: Vec3 = [0, 0, 0];
    at[k] = (high - low) / 2;
    half[k] = (high + low) / 2;
    half[(k + 1) % 3] = u;
    half[(k + 2) % 3] = v;
    at[(k + 1) % 3] = cut.between(-slip, slip);
    at[(k + 2) % 3] = cut.between(-slip, slip);
    box(at, half);
  };
  if (family === 0) {
    // A cube with a plate on every side.
    box([0, 0, 0], [0.6, 0.6, 0.6]);
    for (let k = 0; k < 3; k++) {
      bar(k, cut.between(0.76, 0.86), cut.between(0.76, 0.86), cut.between(0.34, 0.46), 0.42, 0.1);
    }
  } else if (family === 1) {
    // Two offset halves with a step between them.
    box([0.36, 0.16, 0.06], [0.44, 0.56, 0.62]);
    box([-0.38, -0.14, -0.04], [0.44, 0.58, 0.58]);
    bar(1, 0.8, 0.82, 0.42, 0.4, 0.06);
    bar(2, 0.82, 0.8, 0.44, 0.36, 0.06);
  } else if (family === 2) {
    // Three heavy bars crossed: a jack.
    box([0, 0, 0], [0.54, 0.54, 0.54]);
    bar(0, 0.88, 0.86, 0.36, 0.3, 0.05);
    bar(1, 0.86, 0.88, 0.3, 0.38, 0.05);
    bar(2, 0.88, 0.88, 0.38, 0.32, 0.05);
  } else if (family === 3) {
    // Two heavy slabs slipped on each other, a lump on one of them.
    const slip = cut.between(0.1, 0.18);
    box([slip, -slip * 0.5, -0.36], [0.68, 0.7, 0.42]);
    box([-slip, slip * 0.5, 0.34], [0.7, 0.62, 0.42]);
    box([-0.2, 0.25, 0.5], [0.4, 0.44, 0.4]);
    bar(0, 0.78, 0.78, 0.4, 0.3, 0.05);
  } else {
    // A block with a second one driven through it, turned.
    box([0, 0, 0], [0.6, 0.58, 0.62]);
    const angle = cut.between(0.6, 0.95);
    const u = mix3(frame[0], Math.cos(angle), frame[1], Math.sin(angle), frame[2], 0);
    const v = mix3(frame[0], -Math.sin(angle), frame[1], Math.cos(angle), frame[2], 0);
    box([0, 0, cut.between(-0.2, 0.2)], [0.84, 0.42, 0.34], [u, v, frame[2]]);
    bar(2, 0.84, 0.8, 0.4, 0.36, 0.08);
    bar(1, 0.8, 0.78, 0.36, 0.3, 0.08);
  }
}

/** Rubble: boulders fused in a lump round a burning core. */
function cutRubble(cut: BodyCutter): void {
  const family = cut.pick(5);
  const lump = (toward: Readonly<Vec3>, reach: number, radius: number): void => {
    const u = unit(toward);
    cut.boulder([u[0] * reach, u[1] * reach, u[2] * reach], radius, 10);
  };
  cut.boulder([0, 0, 0], 0.66, 12, ROCK_MATRIX_TAG);
  // A sheaf and a great prism roll about their own length, so they stay long.
  const [a, b, c] = family === 1 || family === 2 ? cut.axle(0.4) : cut.frame(0.4);
  const spread = (count: number, reach: () => number, radius: () => number): void => {
    const turn = cut.random() * TAU;
    for (let i = 0; i < count; i++) {
      const z = 1 - (2 * (i + 0.5)) / count;
      const angle = turn + i * 2.39996 + cut.between(-0.25, 0.25);
      const flat = Math.sqrt(1 - z * z);
      lump(mix3(a, Math.cos(angle) * flat, b, Math.sin(angle) * flat, c, z), reach(), radius());
    }
  };
  if (family === 0) {
    // One great boulder and a scatter of small ones.
    lump(a, 0.26, 0.74);
    lump(mix3(a, -1, b, 0.6, c, 0.2), 0.66, 0.36);
    lump(mix3(a, -0.7, b, -0.9, c, -0.3), 0.68, 0.34);
    lump(mix3(a, -0.4, b, 0.1, c, 1), 0.7, 0.32);
    lump(mix3(a, -0.3, b, 0.3, c, -1), 0.68, 0.34);
  } else if (family === 1) {
    // Two halves leaning together, a wedge between them.
    lump(a, 0.46, 0.56);
    lump(mix3(a, -1, b, 0.15, c, 0), 0.5, 0.52);
    lump(mix3(b, 1, c, 0.3, a, 0.1), 0.66, 0.34);
    lump(mix3(b, -0.8, c, -0.7, a, -0.1), 0.68, 0.32);
  } else if (family === 2) {
    spread(
      8,
      () => cut.between(0.6, 0.7),
      () => cut.between(0.3, 0.42)
    );
  } else if (family === 3) {
    spread(
      5,
      () => cut.between(0.5, 0.58),
      () => cut.between(0.42, 0.52)
    );
  } else {
    // A flat-topped slab of stone with boulders spilling off it.
    const slab = cut.boulder([0, 0, 0], 0.92, 13);
    slab.faces.push(cut.face(b, 0.5), cut.face(mix3(b, -1, a, 0.3, c, 0), 0.56));
    lump(mix3(b, 1, a, 0.4, c, 0.3), 0.68, 0.34);
    lump(mix3(b, -1, a, 0.6, c, -0.3), 0.68, 0.34);
    lump(mix3(b, -0.9, a, -0.8, c, 0.2), 0.66, 0.36);
  }
}

/** Crystal: a few bold spars grown through and out of each other, gaps between their points. */
function cutCrystal(cut: BodyCutter): void {
  cut.long = true;
  const family = cut.pick(5);
  // A sheaf and a great spar roll about their own length, so they stay long.
  const [a, b, c] = family === 1 || family === 2 ? cut.axle(0.35) : cut.frame(0.4);
  const grow = (toward: Readonly<Vec3>, reach: number, wide: number): void => {
    const u = unit(toward);
    const thin = wide * cut.between(0.75, 0.95);
    cut.prism([u[0] * reach, u[1] * reach, u[2] * reach], 0.25, wide, thin);
  };
  if (family === 0) {
    // A burst: points spread over the whole ball, every third one small.
    cut.boulder([0, 0, 0], 0.55, 9, ROCK_MATRIX_TAG);
    const turn = cut.random() * TAU;
    for (let i = 0; i < 10; i++) {
      const up = 1 - (2 * (i + 0.5)) / 10;
      const angle = turn + i * 2.39996 + cut.between(-0.2, 0.2);
      const flat = Math.sqrt(1 - up * up);
      const small = i % 3 === 1;
      grow(
        mix3(b, Math.cos(angle) * flat, c, Math.sin(angle) * flat, a, up),
        small ? 0.82 : 1,
        small ? 0.24 : cut.between(0.32, 0.4)
      );
    }
  } else if (family === 1) {
    // A sheaf: spars side by side along one way, slipped past each other.
    const turn = cut.random() * TAU;
    for (const [i, slip] of [0.08, -0.16, 0.2].entries()) {
      const angle = turn + (i / 3) * TAU + cut.between(-0.2, 0.2);
      const at = mix3(b, Math.cos(angle) * 0.34, c, Math.sin(angle) * 0.34, a, slip);
      const lean = mix3(a, 1, b, cut.between(-0.16, 0.16), c, cut.between(-0.16, 0.16));
      cut.spar(at, lean, 0.98 - Math.abs(slip) * 0.6, 0.38, 0.32);
      grow(mix3(b, Math.cos(angle + 1), c, Math.sin(angle + 1), a, slip * 3), 0.8, 0.25);
    }
  } else if (family === 2) {
    // One great spar with a collar of points standing out of its waist, to one end of it.
    cut.spar([0, 0, 0], a, 1, 0.46, 0.38);
    const turn = cut.random() * TAU;
    for (let i = 0; i < 6; i++) {
      const angle = turn + (i / 6) * TAU + cut.between(-0.2, 0.2);
      const up = i % 2 ? cut.between(-0.1, 0.25) : cut.between(0.5, 0.95);
      const reach = i % 2 ? cut.between(0.84, 0.94) : cut.between(0.9, 0.98);
      grow(mix3(b, Math.cos(angle), c, Math.sin(angle), a, up), reach, 0.27);
    }
  } else if (family === 3) {
    // A geode: a cracked half shell of dark stone, points bursting out of its open side.
    const shell = cut.boulder([a[0] * -0.2, a[1] * -0.2, a[2] * -0.2], 0.72, 10, ROCK_MATRIX_TAG);
    shell.axis = a;
    shell.faces.push(cut.face(a, 0, ROCK_MATRIX_TAG + 0.5));
    const turn = cut.random() * TAU;
    grow(a, 1, 0.38);
    for (let i = 0; i < 7; i++) {
      const angle = turn + (i / 7) * TAU + cut.between(-0.2, 0.2);
      const out = i % 2 ? cut.between(0.7, 1) : cut.between(1.6, 3);
      grow(mix3(a, 1, b, Math.cos(angle) * out, c, Math.sin(angle) * out), i % 2 ? 0.86 : 1, 0.29);
    }
    // One has grown right through the back of it.
    grow(mix3(a, -1, b, Math.cos(turn) * 0.7, c, Math.sin(turn) * 0.7), 1, 0.27);
  } else {
    // Blades crossing in one plane: a star from one side, a fin from the other.
    const turn = cut.random() * TAU;
    for (const [i, reach] of [1, 0.98, 0.9].entries()) {
      const angle = turn + (i / 3) * Math.PI + cut.between(-0.15, 0.15);
      const way = mix3(b, Math.cos(angle), c, Math.sin(angle), a, cut.between(-0.2, 0.2));
      cut.spar([0, 0, 0], way, reach, 0.34, 0.3);
    }
    cut.spar([0, 0, 0], mix3(a, 1, b, 0.3, c, -0.2), 0.94, 0.36, 0.32);
    grow(mix3(a, 1, b, -0.9, c, 0.5), 0.82, 0.24);
    grow(mix3(a, -1, b, -0.6, c, -0.8), 0.82, 0.24);
  }
}

/** A rock with no mineral: a plain, evenly broken stone. */
function cutPlain(cut: BodyCutter): void {
  cut.boulder([0, 0, 0], 0.96, 15);
  const [a, b] = cut.frame(0.5);
  cut.boulder([a[0] * 0.3, a[1] * 0.3, a[2] * 0.3], 0.7, 9);
  cut.boulder([b[0] * -0.4, b[1] * -0.4, b[2] * -0.4], 0.6, 9);
}

const CUTS: Readonly<Record<number, (cut: BodyCutter) => void>> = {
  [ROCK_MINERAL.plain]: cutPlain,
  [ROCK_MINERAL.ice]: cutIce,
  [ROCK_MINERAL.metal]: cutMetal,
  [ROCK_MINERAL.rubble]: cutRubble,
  [ROCK_MINERAL.crystal]: cutCrystal,
  [ROCK_MINERAL.slag]: cutRubble,
};

/** One side of a block as a flat polygon, corners as x, y, z triples in turn. */
interface BodyFace extends Readonly<Face> {
  readonly points: readonly number[];
}

/** Keep the part of a 3D polygon where n · p <= d. */
export function clipped(points: readonly number[], n: Readonly<Vec3>, d: number): number[] {
  const out: number[] = [];
  const count = points.length;
  for (let k = 0; k < count; k += 3) {
    const ax = points[k] as number;
    const ay = points[k + 1] as number;
    const az = points[k + 2] as number;
    const m = (k + 3) % count;
    const bx = points[m] as number;
    const by = points[m + 1] as number;
    const bz = points[m + 2] as number;
    const a = d - (n[0] * ax + n[1] * ay + n[2] * az);
    const b = d - (n[0] * bx + n[1] * by + n[2] * bz);
    if (a >= 0) {
      out.push(ax, ay, az);
    }
    if (a > 0 !== b > 0 && a !== b) {
      const t = a / (a - b);
      out.push(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t);
    }
  }
  return out;
}

/** The sides of a convex block; a plane that shows nowhere has none. */
export function sidesOf<F extends Face>(
  faces: readonly F[]
): (F & { points: readonly number[] })[] {
  const sides: (F & { points: readonly number[] })[] = [];
  for (const face of faces) {
    const { n, d } = face;
    const u = unit(cross(n, Math.abs(n[2]) < 0.8 ? [0, 0, 1] : [1, 0, 0]));
    const v = cross(n, u);
    let points: number[] = [];
    for (const [s, t] of [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ] as const) {
      points.push(...mix3(n, d, u, s * 4, v, t * 4));
    }
    for (const other of faces) {
      if (other !== face && points.length > 0) {
        points = clipped(points, other.n, other.d);
      }
    }
    if (points.length >= 9) {
      sides.push({ ...face, points });
    }
  }
  return sides;
}

/** Corners past the hit size are chopped off flat, which leaves a small facet there; a `long` rock keeps its reach. */
function chopped(block: Block, random: Random, long: boolean): BodyFace[] {
  let sides = sidesOf(block.faces);
  for (let round = 0; round < 14; round++) {
    let far = 1.001;
    let at: Vec3 | null = null;
    for (const { points } of sides) {
      for (let k = 0; k < points.length; k += 3) {
        const reach = Math.hypot(
          points[k] as number,
          points[k + 1] as number,
          points[k + 2] as number
        );
        if (reach > far) {
          far = reach;
          at = [points[k] as number, points[k + 1] as number, points[k + 2] as number];
        }
      }
    }
    if (!at) {
      break;
    }
    const tag = (sides[0] as BodyFace).tag >= ROCK_MATRIX_TAG ? ROCK_MATRIX_TAG : 0;
    block.faces.push({
      n: unit([
        at[0] + (random() - 0.5) * 0.6,
        at[1] + (random() - 0.5) * 0.6,
        at[2] + (random() - 0.5) * 0.6,
      ]),
      d: (long ? 0.94 : 0.86) + random() * 0.05,
      tag: tag + random() * 0.99,
    });
    sides = sidesOf(block.faces);
  }
  return sides;
}

const AZIMUTHS = 72;
/** Poses the fit looks at: a full roll about the spin axis. */
const ROLLS = 24;
const FIT_PASSES = 7;
/** Fitted this much above the floor, so a pose between two rolls stays inside the band too. */
const FIT_MARGIN = 0.012;
/** No cleft goes deeper than this. */
const CLEFT_FLOOR = 0.5;
/** One view's outline: every part's, the farthest. */
const profile = new Float64Array(AZIMUTHS);

/** The outline of one convex part over a full roll: its radius per roll and azimuth. */
function rollOutline(sides: readonly BodyFace[], poses: readonly Turn[]): Float64Array {
  const outline = new Float64Array(poses.length * AZIMUTHS);
  for (const [roll, q] of poses.entries()) {
    const radii = outline.subarray(roll * AZIMUTHS, (roll + 1) * AZIMUTHS);
    for (const { points, n } of sides) {
      // Only sides facing the viewer: their union is the whole silhouette.
      if (turned(q, n[0], n[1], n[2])[2] <= 0) {
        continue;
      }
      // Each corner's x, y and azimuth in the view.
      const corner = (k: number): Vec3 => {
        const [x, y] = turned(
          q,
          points[k] as number,
          points[k + 1] as number,
          points[k + 2] as number
        );
        return [x, y, (Math.atan2(y, x) / TAU) * AZIMUTHS];
      };
      let before = corner(points.length - 3);
      for (let k = 0; k < points.length; k += 3) {
        const at = corner(k);
        noteEdge(radii, before, at);
        before = at;
      }
    }
  }
  return outline;
}

const COS = Float64Array.from({ length: AZIMUTHS }, (_, k) => Math.cos((k / AZIMUTHS) * TAU));
const SIN = Float64Array.from({ length: AZIMUTHS }, (_, k) => Math.sin((k / AZIMUTHS) * TAU));

/** Every direction that crosses the edge from a to b, at azimuths `from` and `to`, reaches at least that far. */
function noteEdge(
  radii: Float64Array,
  [ax, ay, from]: Readonly<Vec3>,
  [bx, by, to]: Readonly<Vec3>
): void {
  let sweep = to - from;
  sweep -= Math.round(sweep / AZIMUTHS) * AZIMUTHS;
  const low = sweep < 0 ? from + sweep : from;
  const last = Math.floor(low + Math.abs(sweep));
  const turn = ax * by - ay * bx;
  for (let k = Math.ceil(low); k <= last; k++) {
    const slot = (k + 2 * AZIMUTHS) % AZIMUTHS;
    const across = (COS[slot] as number) * (by - ay) - (SIN[slot] as number) * (bx - ax);
    const reach = Math.abs(across) < 1e-9 ? 0 : turn / across;
    if (reach > (radii[slot] as number)) {
      radii[slot] = reach;
    }
  }
}

const REACH_STEPS = Math.floor((CLEFT_REACH / TAU) * AZIMUTHS);

/** The outline at azimuth `k` as a shot sees it: a cleft closes over when its lips are near. */
function closedAt(k: number): number {
  const own = profile[k] as number;
  if (own < CLEFT_FLOOR) {
    return own;
  }
  let before = own;
  let after = own;
  for (let step = 1; step <= REACH_STEPS; step++) {
    before = Math.max(before, profile[(k + AZIMUTHS - step) % AZIMUTHS] as number);
    after = Math.max(after, profile[(k + step) % AZIMUTHS] as number);
  }
  return Math.min(before, after);
}

/** Fit a body to the band at every roll; returns its parts and how far short it still falls. */
function fitted(cut: BodyCutter, lean: Readonly<Turn>): { parts: BodyFace[][]; near: number } {
  const parts = cut.blocks.map((block) => chopped(block, cut.random, cut.long));
  const poses = Array.from({ length: ROLLS }, (_, roll) =>
    turnBoth(lean, turnAbout([0, 0, 1], (roll / ROLLS) * TAU))
  );
  const outlines = parts.map((sides) => rollOutline(sides, poses));
  const floor = cut.floor + FIT_MARGIN;
  let near = 0;
  for (let pass = 0; pass < FIT_PASSES; pass++) {
    near = 1;
    const grown = new Set<number>();
    for (const [roll, q] of poses.entries()) {
      for (let k = 0; k < AZIMUTHS; k++) {
        let reach = 0;
        for (const outline of outlines) {
          reach = Math.max(reach, outline[roll * AZIMUTHS + k] as number);
        }
        profile[k] = reach;
      }
      let worst = floor;
      let at = -1;
      for (let k = 0; k < AZIMUTHS; k++) {
        const reach = closedAt(k);
        if (reach < worst) {
          worst = reach;
          at = k;
        }
      }
      near = Math.min(near, worst);
      if (at >= 0) {
        // Push out whichever block has least to give there, until it reaches the floor.
        const angle = (at / AZIMUTHS) * TAU;
        const goal = floor + 0.004;
        const v = unturned(q, Math.cos(angle) * goal, Math.sin(angle) * goal, 0);
        grown.add(raise(cut.blocks, v));
      }
    }
    if (grown.size === 0) {
      break;
    }
    for (const index of grown) {
      const sides = chopped(cut.blocks[index] as Block, cut.random, cut.long);
      parts[index] = sides;
      outlines[index] = rollOutline(sides, poses);
    }
  }
  return { parts, near };
}

/** Move the faces of the block nearest to holding `v` out until it does, never the dark core's; returns which block. */
function raise(blocks: readonly Block[], v: Readonly<Vec3>): number {
  let best = 0;
  let least = Number.POSITIVE_INFINITY;
  for (const [index, { faces }] of blocks.entries()) {
    if ((faces[0] as Face).tag >= ROCK_MATRIX_TAG) {
      continue;
    }
    let short = 0;
    for (const { n, d } of faces) {
      short = Math.max(short, dot(n, v) - d);
    }
    if (short < least) {
      least = short;
      best = index;
    }
  }
  for (const face of (blocks[best] as Block).faces) {
    face.d = Math.max(face.d, dot(face.n, v));
  }
  return best;
}

const CUT_ATTEMPTS = 3;
/** Rows kept free for the planes of a rock's bites and snapped points. */
const DAMAGE_ROWS = 40;

/** The parts of a cut rock, before damage: what bites and snapped points work on. */
export interface RockCut {
  readonly parts: readonly (readonly BodyFace[])[];
  readonly axes: readonly Vec3[];
}

/** Cut an intact rock: the first seeded cut that fits the band, else the closest. */
export function cutRock(seed: number, mineral: number): RockCut {
  const shape = CUTS[mineral];
  if (!shape) {
    throw new Error(`No rock cut for mineral ${mineral}`);
  }
  const lean = rockLean(seed);
  let best: RockCut | null = null;
  let bestNear = 0;
  let floor = 1;
  for (let attempt = 0; attempt < CUT_ATTEMPTS && bestNear < floor; attempt++) {
    let salt = attempt * 1009;
    const cut = new BodyCutter(() => rockHash(seed, salt++));
    shape(cut);
    floor = cut.floor;
    const { parts, near } = fitted(cut, lean);
    // One with no rows left for damage would not fit the texture once hurt.
    const count = parts.reduce((sum, sides) => sum + 1 + sides.length, 0);
    if (near > bestNear && count <= MAX_PLANES - DAMAGE_ROWS) {
      bestNear = near;
      best = { parts, axes: cut.blocks.map((block) => block.axis) };
    }
  }
  if (!best) {
    throw new Error(`No rock cut for seed ${seed}, mineral ${mineral}`);
  }
  return best;
}

const BITE_SALT = 40_000;
const SNAP_SALT = 41_000;
const SHEAR_SALT = 42_000;
/** Points gone from a crystal at each damage stage. */
const CRYSTAL_SNAPPED = [0, 3, 6, 9] as const;
/** How thick a slab metal loses with each chunk, off every side one was torn from. */
const METAL_SHEARED = [0, 0.16, 0.24, 0.32] as const;
/** Where each lost chunk sat, round from the side the rock was first struck, and how far fore or aft. */
const BITES = [
  { round: 0, lean: 0 },
  { round: 2.3, lean: 0.5 },
  { round: -1.7, lean: -0.5 },
] as const;

/** Body direction of the chunk lost at damage stage `bite` + 1 of a rock first struck along `struck`. */
export function rockBite(seed: number, bite: number, struck: Readonly<Vec3>): Vec3 {
  const { round, lean } = BITES[bite] as (typeof BITES)[number];
  const angle = round + (rockHash(seed, BITE_SALT - 1 - bite) - 0.5) * 0.5;
  // Round the spin axis, so every chunk's gap comes into view as the rock rolls.
  const [x, y, z] = struck;
  return unit([
    x * Math.cos(angle) - y * Math.sin(angle),
    x * Math.sin(angle) + y * Math.cos(angle),
    z + lean,
  ]);
}

/** How far from the centre a rock's outermost block ends along `way`. */
function surfaceAlong(parts: RockCut['parts'], way: Readonly<Vec3>): number {
  let far = 0;
  for (const sides of parts) {
    let enter = 0;
    let leave = Number.POSITIVE_INFINITY;
    for (const { n, d } of sides) {
      const rise = dot(n, way);
      if (rise > 0) {
        leave = Math.min(leave, d / rise);
      } else if (rise < 0) {
        enter = Math.max(enter, d / rise);
      } else if (d < 0) {
        leave = 0;
      }
    }
    if (enter < leave) {
      far = Math.max(far, leave);
    }
  }
  return far;
}

/** A three-sided pit driven in along `way` to `depth` from the centre: the space it takes away. */
function bitePlanes(
  way: Readonly<Vec3>,
  depth: number,
  spread: number,
  hash: (salt: number) => number
): Face[] {
  const side = unit(cross(way, Math.abs(way[2]) < 0.8 ? [0, 0, 1] : [1, 0, 0]));
  const over = cross(way, side);
  const apex: Vec3 = [way[0] * depth, way[1] * depth, way[2] * depth];
  const turn = hash(0) * TAU;
  return [0, 1, 2].map((k) => {
    const angle = turn + (k / 3) * TAU + (hash(1 + k) - 0.5) * 0.7;
    const open = spread * (0.8 + 0.5 * hash(4 + k));
    const out = mix3(side, Math.cos(angle), over, Math.sin(angle), way, 0);
    const n = unit(mix3(out, Math.cos(open), way, -Math.sin(open), way, 0));
    return { n, d: dot(n, apex), tag: ROCK_BITE_TAG + hash(8 + k) * 0.99 };
  });
}

/** Lay a rock's bites and blocks out as rows. */
function rows(
  bites: readonly (readonly Face[])[],
  blocks: readonly { axis: Readonly<Vec3>; faces: readonly Face[] }[]
): RockBody {
  const out: number[] = [];
  const put = (header: number, axis: Readonly<Vec3>, faces: readonly Face[]): void => {
    out.push(...axis, header);
    for (const { n, d, tag } of faces) {
      const scale = 1 + tag;
      out.push(n[0] * scale, n[1] * scale, n[2] * scale, d * scale);
    }
  };
  for (const faces of bites) {
    put(BITE_HEADER, [0, 0, 1], faces);
  }
  for (const { axis, faces } of blocks) {
    put(BLOCK_HEADER, axis, faces);
  }
  const count = out.length / PLANE_FLOATS;
  if (count > MAX_PLANES) {
    throw new Error(`A rock body holds at most ${MAX_PLANES} rows, this one has ${count}`);
  }
  return { rows: Float32Array.from(out), count };
}

/**
 * The body of a rock that has lost `stage` chunks: the first where it was
 * struck, the rest round it, each a jagged pit through the outline with walls
 * that glow. A crystal loses the points nearest the struck side as well, and
 * from metal the whole slab round each pit is torn away.
 */
export function rockBody(
  cut: RockCut,
  seed: number,
  mineral: number,
  stage: number,
  struck: Readonly<Vec3>
): RockBody {
  const blocks = cut.parts.map((faces, i) => ({
    axis: cut.axes[i] as Vec3,
    faces: [...faces] as Face[],
  }));
  const bites: Face[][] = [];
  for (let i = 0; i < stage; i++) {
    const hash = (salt: number): number => rockHash(seed, BITE_SALT + i * 40 + salt);
    const way = rockBite(seed, i, struck);
    // Driven in from the rock's own surface, so a slim slab loses as big a chunk as a stout block.
    const depth = Math.max(0.2, surfaceAlong(cut.parts, way) - 0.34 - 0.08 * hash(20));
    bites.push(bitePlanes(way, depth, 0.88, hash));
  }
  if (mineral === ROCK_MINERAL.metal) {
    for (let i = 0; i < stage; i++) {
      const hash = (salt: number): number => rockHash(seed, SHEAR_SALT + i * 9 + salt);
      const way = rockBite(seed, i, struck);
      const n = unit([0, 1, 2].map((k) => (way[k] as number) + (hash(k) - 0.5) * 0.4) as Vec3);
      const d =
        surfaceAlong(cut.parts, n) - (METAL_SHEARED[stage] as number) * (0.8 + 0.4 * hash(3));
      for (const { faces } of blocks) {
        faces.push({ n, d, tag: ROCK_BITE_TAG + hash(4) * 0.99 });
      }
    }
  }
  if (mineral === ROCK_MINERAL.crystal && stage > 0) {
    const points = blocks
      .filter(({ faces }) => (faces[0] as Face).tag < ROCK_MATRIX_TAG)
      .map((block) => ({ block, off: -dot(block.axis, struck) }))
      .sort((a, b) => a.off - b.off);
    for (const [i, { block }] of points.slice(0, CRYSTAL_SNAPPED[stage]).entries()) {
      const { axis, faces } = block;
      const hash = (salt: number): number => rockHash(seed, SNAP_SALT + i * 9 + salt);
      const n = unit([
        axis[0] + (hash(0) - 0.5) * 0.7,
        axis[1] + (hash(1) - 0.5) * 0.7,
        axis[2] + (hash(2) - 0.5) * 0.7,
      ]);
      faces.push({ n, d: 0.4 + 0.24 * hash(3), tag: ROCK_BITE_TAG + hash(4) * 0.99 });
    }
  }
  return rows(bites, blocks);
}

/** A splinter of a broken rock. Debris has no hit size, so it is as long and jagged as it likes. */
export function shardBody(seed: number, mineral: number): RockBody {
  let salt = 0;
  const cut = new BodyCutter(() => rockHash(seed, salt++));
  if (mineral === ROCK_MINERAL.crystal) {
    cut.prism([0.98, 0, 0], 0.86, 0.3, 0.24);
  } else if (mineral === ROCK_MINERAL.ice) {
    const block = cut.box([0, 0, 0], AXES, [1.2, 0.42, 0.2], 0.12);
    block.faces.push(
      cut.face([1, cut.between(0.5, 1), 0.1], 0.6),
      cut.face([-1, cut.between(-1, 0.6), 0.2], 0.62)
    );
  } else if (mineral === ROCK_MINERAL.metal) {
    const block = cut.box([0, 0, 0], AXES, [0.8, 0.52, 0.3], 0.1);
    block.faces.push(cut.face([1, 0.9, cut.between(-0.4, 0.4)], cut.between(0.6, 0.75)));
  } else {
    cut.boulder([0, 0, 0], 0.72, 8);
  }
  return single(cut);
}

/**
 * A big piece of a broken rock: a wedge of it, with the old crust of its mineral on the outside and
 * raw torn faces where it came away from the rest.
 */
export function wedgeBody(seed: number, mineral: number): RockBody {
  let salt = 0;
  const cut = new BodyCutter(() => rockHash(seed, salt++));
  // The heart of the rock lies behind it, at -x: the crust bulges to +x.
  const long = mineral === ROCK_MINERAL.ice || mineral === ROCK_MINERAL.crystal;
  const block =
    mineral === ROCK_MINERAL.rubble
      ? cut.boulder([0.05, 0, 0], 0.88, 12)
      : cut.box([0, 0, 0], AXES, long ? [0.66, 0.92, 0.5] : [0.7, 0.72, 0.6], 0.16);
  for (let k = 0; k < WEDGE_BEVELS && mineral !== ROCK_MINERAL.rubble; k++) {
    const angle = ((k + cut.random()) / WEDGE_BEVELS) * TAU;
    block.faces.push(
      cut.face([cut.between(0.5, 1.1), Math.cos(angle), Math.sin(angle)], cut.between(0.62, 0.78))
    );
  }
  const turn = cut.random() * TAU;
  for (let k = 0; k < WEDGE_TEARS; k++) {
    const angle = turn + (k / WEDGE_TEARS) * TAU + cut.between(-0.4, 0.4);
    const open = cut.between(0.5, 1.1);
    block.faces.push(
      cut.face(
        [-1, Math.cos(angle) * open, Math.sin(angle) * open],
        cut.between(0.16, 0.34),
        ROCK_BITE_TAG + cut.random() * 0.99
      )
    );
  }
  return single(cut);
}

const WEDGE_BEVELS = 4;
const WEDGE_TEARS = 3;

function single(cut: BodyCutter): RockBody {
  const [block] = cut.blocks as [Block];
  return rows([], [{ axis: block.axis, faces: chopped(block, cut.random, cut.long) }]);
}

const AXES: [Vec3, Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/**
 * A mirror rock: bolts bounce off the very polygon its offsets draw, so it is
 * that polygon stood upright, with plates on top. It turns flat, never rolls.
 */
export function mirrorBody(seed: number, offsets: readonly number[]): RockBody {
  let salt = 0;
  const cut = new BodyCutter(() => rockHash(seed, salt++));
  const count = offsets.length;
  const corner = (k: number): [number, number] => {
    const angle = ((k % count) / count) * TAU;
    const reach = offsets[k % count] as number;
    return [Math.cos(angle) * reach, Math.sin(angle) * reach];
  };
  // The polygon may be hollow in places, so it stands as one wedge per side.
  for (let k = 0; k < count; k++) {
    const [ax, ay] = corner(k);
    const [bx, by] = corner(k + 1);
    const out = unit([by - ay, ax - bx, 0]);
    const chamfer: Vec3 = [out[0] * 0.8, out[1] * 0.8, 1];
    cut.block(
      [out[1], -out[0], 0],
      [
        cut.through(out, [ax, ay, 0]),
        cut.through([ay, -ax, 0], [ax, ay, 0]),
        cut.through([-by, bx, 0], [bx, by, 0]),
        cut.through(chamfer, [ax * 0.82, ay * 0.82, 0.42]),
        cut.face([cut.between(-0.2, 0.2), cut.between(-0.2, 0.2), 1], cut.between(0.4, 0.5)),
        cut.face([0, 0, -1], 0.4),
      ]
    );
  }
  for (const [x, y, half, high] of [
    [-0.16, -0.2, 0.38, 0.62],
    [0.3, 0.26, 0.26, 0.56],
  ] as const) {
    cut.box([x, y, 0.2], AXES, [half, half * 0.8, high - 0.2], 0.05);
  }
  return rows(
    [],
    cut.blocks.map((block) => ({ axis: block.axis, faces: block.faces }))
  );
}
