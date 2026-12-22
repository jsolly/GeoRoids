/**
 * The shape of a rock: a height field cut by planes, one family of cuts per
 * mineral, so no two minerals share an outline or a relief. Over rock-local
 * (x, y) (unit radius) the height is the lowest of
 *
 * - the hull: steep side planes, whose foot is the convex part of the outline;
 * - the crown: the highest of a few blocks, each the lowest of its own planes
 *   (ice terraces, metal plates, rubble boulders, crystal prisms);
 * - the notches: V cuts that open real concavities in the outline. Damage bites
 *   more of them out of the rock.
 *
 * Where the height is below zero there is no rock. Every form is cut once from
 * its seed (`cutRock`) and fitted so its farthest point is exactly 1, the hit
 * size, and its outline never sinks under `ROCK_OUTLINE_FLOOR` while intact.
 * The WebGL2 rock shader reads the planes from `rockForms`'s texture rows and
 * finds the height, the face and the distance to its edges at every pixel
 * (`ROCK_FORM_GLSL`); the Canvas 2D twin and the title stage draw the same
 * faces as polygons (`rockFaces`).
 */

import { ROCK_MINERAL } from './rockMinerals';
import { facetHash } from './shading';

/** Floats per plane: height slope along x and y, height at the centre, tag. */
const PLANE_FLOATS = 4;
/** Texels per form: hull and notch counts, eight block ends, then the planes. */
export const ROCK_FORM_TEXELS = 72;
const HEADER_TEXELS = 3;
const MAX_PLANES = ROCK_FORM_TEXELS - HEADER_TEXELS;
const MAX_BLOCKS = 8;
/** A plane's tag is a seeded 0..1 tone; the dark matrix a crystal grows from adds this. */
export const ROCK_MATRIX_TAG = 1;
/** Planes of a damage bite add this. */
export const ROCK_BITE_TAG = 2;
/** Damage stages: bites opened out of the silhouette. */
const ROCK_WEAR_STAGES = [0.38, 0.68, 0.86] as const;
/** The nearest an intact outline comes to its centre, notches included: the canon's band. */
const ROCK_OUTLINE_FLOOR = 0.85;
const TAU = Math.PI * 2;

/** Seeded 0..1 value; `ROCK_HASH_GLSL`'s `rockHash` is the same number. */
export function rockHash(seed: number, salt: number): number {
  return facetHash(seed, salt) / 4294967296;
}

export const ROCK_HASH_GLSL = `
float rockHash(uint seed, uint salt) {
  return float(facetHash(seed, salt)) / 4294967296.0;
}`;

/** One cut rock. `planes` holds hull, crown and notch planes in that order. */
export interface RockForm {
  readonly planes: Float32Array;
  readonly hull: number;
  /** One past the last plane of each crown block. */
  readonly blockEnds: readonly number[];
  /** Notches, two planes each, after the crown. */
  readonly notches: number;
}

type Random = () => number;

class RockCutter {
  readonly hull: number[] = [];
  readonly blocks: number[][] = [];
  readonly notches: number[] = [];

  constructor(readonly random: Random) {}

  between(low: number, high: number): number {
    return low + (high - low) * this.random();
  }

  /** Side plane whose foot lies `distance` out along `angle`, rising inward at `slope`. */
  side(angle: number, distance: number, slope: number): void {
    this.hull.push(...this.rise(angle, distance, slope));
  }

  /** A plane that is zero at `distance` along `angle` and rises toward the centre at `slope`. */
  rise(angle: number, distance: number, slope: number, tag = this.random()): number[] {
    return [-Math.cos(angle) * slope, -Math.sin(angle) * slope, distance * slope, tag];
  }

  /** A face `height` high at (x, y), falling at `slope` along `angle`. */
  face(x: number, y: number, height: number, angle: number, slope: number): number[] {
    const gx = -Math.cos(angle) * slope;
    const gy = -Math.sin(angle) * slope;
    return [gx, gy, height - gx * x - gy * y, this.random()];
  }

  block(...planes: number[][]): void {
    this.blocks.push(planes.flat());
  }

  /**
   * A V cut with its bottom `depth` from the centre along `angle`, opening
   * outward to `spread` radians either side, its walls rising at `slope`.
   */
  notch(angle: number, depth: number, spread: number, slope: number, bite = false): void {
    const x = Math.cos(angle) * depth;
    const y = Math.sin(angle) * depth;
    for (const side of [1, -1]) {
      // The wall through the bottom, normal to its opening edge.
      const wall = angle + side * (Math.PI / 2 - spread) + Math.PI;
      const gx = Math.cos(wall) * slope;
      const gy = Math.sin(wall) * slope;
      this.notches.push(gx, gy, -(gx * x + gy * y), this.random() + (bite ? ROCK_BITE_TAG : 0));
    }
  }

  build(): RockForm {
    const blockEnds: number[] = [];
    let end = this.hull.length / PLANE_FLOATS;
    for (const block of this.blocks) {
      end += block.length / PLANE_FLOATS;
      blockEnds.push(end);
    }
    const planes = Float32Array.from([...this.hull, ...this.blocks.flat(), ...this.notches]);
    if (planes.length / PLANE_FLOATS > MAX_PLANES || blockEnds.length > MAX_BLOCKS) {
      throw new Error(`A rock form holds at most ${MAX_PLANES} planes in ${MAX_BLOCKS} blocks`);
    }
    return {
      planes,
      hull: this.hull.length / PLANE_FLOATS,
      blockEnds,
      notches: this.notches.length / (2 * PLANE_FLOATS),
    };
  }
}

/** A block standing on an off-centre dome of `count` faces round (x, y), under a tilted top. */
function boulder(
  cut: RockCutter,
  x: number,
  y: number,
  radius: number,
  height: number,
  count: number
): void {
  const turn = cut.random() * TAU;
  const planes: number[][] = [cut.face(x, y, height, cut.random() * TAU, cut.between(0.1, 0.32))];
  for (let i = 0; i < count; i++) {
    const angle = turn + ((i + cut.between(-0.24, 0.24)) / count) * TAU;
    const slope = cut.between(0.75, 1.35);
    const reach = radius * cut.between(0.86, 1.1);
    // Zero `reach` out from the boulder's own centre.
    const plane = cut.rise(angle, reach + x * Math.cos(angle) + y * Math.sin(angle), slope);
    planes.push(plane);
  }
  cut.block(...planes);
}

/** Ice: a long slab cleaved in parallel terraces, one end sheared off, the other broken. */
function cutIce(cut: RockCutter): void {
  const axis = cut.random() * TAU;
  const across = axis + Math.PI / 2;
  // Two long cleaved flanks, parallel to each other.
  cut.side(across, 0.85, 2.6);
  cut.side(across + Math.PI + cut.between(-0.06, 0.06), 0.85, 2.6);
  // One clean sheared end, set askew.
  const shear = cut.random() < 0.5 ? 1 : -1;
  cut.side(axis + shear * cut.between(0.42, 0.5), 0.852, 1.1);
  cut.side(axis - shear * cut.between(0.36, 0.5), 0.9, 2.4);
  // The other end broken in short steps.
  cut.side(axis + Math.PI + cut.between(0.46, 0.62), 0.9, 1.9);
  cut.side(axis + Math.PI + cut.between(-0.08, 0.08), 0.95, 1.7);
  cut.side(axis + Math.PI - cut.between(0.46, 0.62), 0.89, 2.2);
  // Terraces: long strips along the axis, each stepping down across it.
  const lean = cut.random() < 0.5 ? 1 : -1;
  const ridge = lean * cut.between(0.02, 0.22);
  const strip = (from: number, to: number, height: number, tilt: number, along: number): void => {
    const mid = (from + to) / 2;
    const mx = Math.cos(across) * mid;
    const my = Math.sin(across) * mid;
    cut.block(
      cut.face(mx, my, height, across + (tilt < 0 ? Math.PI : 0), Math.abs(tilt)),
      cut.face(mx, my, height * 1.06, axis + (along < 0 ? Math.PI : 0), Math.abs(along)),
      cut.rise(across, to, 3.2),
      cut.rise(across + Math.PI, -from, 3.2)
    );
  };
  strip(ridge - 0.34, ridge + 0.3, 0.66, 0.24 * lean, 0.34);
  strip(ridge + 0.12, 1, 0.42, 0.62, -0.18);
  strip(-1, ridge - 0.16, 0.46, -0.66, 0.2);
  strip(ridge - 0.72, ridge + 0.66, 0.34, -0.1 * lean, -0.24);
  // A cleaved chip out of the broken end and one flank corner.
  cut.notch(axis + Math.PI + cut.between(-0.34, 0.34), cut.between(0.8, 0.84), 0.62, 2.2);
  cut.notch(axis - shear * cut.between(0.72, 0.86), cut.between(0.82, 0.87), 0.95, 2);
}

/** Metal: a squared block of folded plates, corners stepped out of it at right angles. */
function cutMetal(cut: RockCutter): void {
  const axis = cut.random() * TAU;
  const quarter = Math.PI / 2;
  for (let i = 0; i < 4; i++) {
    cut.side(axis + i * quarter + cut.between(-0.03, 0.03), 0.853, 2.2);
    cut.side(axis + (i + 0.5) * quarter + cut.between(-0.05, 0.05), cut.between(0.95, 0.975), 1.5);
  }
  metalPlates(cut, axis);
  // A corner stepped out square to the block, and a gouge scored into the opposite side.
  const corner = Math.floor(cut.random() * 4);
  cut.notch(axis + (corner + 0.5) * quarter, 0.8, Math.PI / 4, 3);
  cut.notch(axis + (corner + 2) * quarter + cut.between(-0.3, 0.3), 0.8, 0.5, 2.4);
}

/** The folded bed of a metal block and the plates that lie on it, square to `axis`. */
function metalPlates(cut: RockCutter, axis: number): void {
  const quarter = Math.PI / 2;
  // A plate: a rectangle square to the block, chamfered on two sides, its top nearly flat.
  const plate = (
    x: number,
    y: number,
    halfX: number,
    halfY: number,
    height: number,
    turn: number,
    tilt: number
  ): void => {
    const at = axis + turn;
    const planes: number[][] = [cut.face(x, y, height, at + cut.random() * TAU, tilt)];
    for (let i = 0; i < 4; i++) {
      const angle = at + i * quarter;
      const reach = i % 2 === 0 ? halfX : halfY;
      const slope = i === 1 || i === 2 ? 2.8 : 0.95;
      planes.push(
        cut.rise(
          angle,
          reach +
            height * 0.55 * (slope < 1 ? 1 : 0.35) +
            x * Math.cos(angle) +
            y * Math.sin(angle),
          slope
        )
      );
    }
    cut.block(...planes);
  };
  const cos = Math.cos(axis);
  const sin = Math.sin(axis);
  const at = (u: number, v: number): [number, number] => [cos * u - sin * v, sin * u + cos * v];
  const flip = cut.random() < 0.5 ? 1 : -1;
  // The bed the plates lie on, folded once along the block.
  const fold = axis + quarter + cut.between(-0.25, 0.25);
  cut.block(
    cut.face(0, 0, 0.36, fold, 0.3),
    cut.face(0, 0, 0.36, fold + Math.PI, 0.42),
    cut.face(0, 0, 0.42, axis, 0.2)
  );
  const [ax, ay] = at(cut.between(-0.24, -0.1), flip * cut.between(-0.28, -0.18));
  plate(ax, ay, 0.5, 0.36, 0.56, cut.between(-0.08, 0.08), 0.12);
  const [bx, by] = at(cut.between(0.24, 0.4), flip * cut.between(0.22, 0.36));
  plate(bx, by, 0.34, 0.34, 0.48, cut.between(-0.2, 0.2), 0.2);
  const [cx, cy] = at(cut.between(-0.55, -0.4), flip * cut.between(0.34, 0.5));
  plate(cx, cy, 0.24, 0.2, 0.42, cut.between(-0.15, 0.15), 0.26);
}

/** Rubble: a few boulders fused into a lump, parted by deep clefts and pitted. */
function cutRubble(cut: RockCutter): void {
  const sides = 11;
  const turn = cut.random() * TAU;
  for (let i = 0; i < sides; i++) {
    const angle = turn + ((i + cut.between(-0.22, 0.22)) / sides) * TAU;
    cut.side(angle, cut.between(0.89, 0.965), cut.between(1.4, 2.4));
  }
  const lumps = cut.random() < 0.5 ? 3 : 4;
  const start = cut.random() * TAU;
  let angle = start;
  const steps: number[] = [];
  for (let i = 0; i < lumps; i++) {
    steps.push(cut.between(0.7, 1.35));
  }
  const total = steps.reduce((sum, step) => sum + step, 0);
  for (let i = 0; i < lumps; i++) {
    const half = ((steps[i] as number) / total) * Math.PI;
    angle += half;
    const reach = cut.between(0.42, 0.56);
    boulder(
      cut,
      Math.cos(angle) * reach,
      Math.sin(angle) * reach,
      cut.between(0.56, 0.72),
      cut.between(0.46, 0.7),
      5
    );
    angle += half;
    // The cleft between this boulder and the next, down to the outline's floor.
    cut.notch(angle, cut.between(0.8, 0.83), cut.between(0.7, 1), cut.between(1.3, 1.9));
  }
  // A cap boulder wedged on top, off centre.
  const cap = cut.random() * TAU;
  boulder(cut, Math.cos(cap) * 0.12, Math.sin(cap) * 0.12, 0.42, 0.74, 5);
}

/** Crystal: a cluster of pointed prisms fanned out of one off-centre root, in a dark matrix. */
function cutCrystal(cut: RockCutter): void {
  const root = cut.random() * TAU;
  const rootX = Math.cos(root) * 0.17;
  const rootY = Math.sin(root) * 0.17;
  const start = cut.random() * TAU;
  // The matrix the prisms stand in: a low, broken, near-black bed.
  const bed: number[][] = [];
  for (let i = 0; i < 8; i++) {
    bed.push(
      cut.rise(
        start + ((i + 0.5 + cut.between(-0.2, 0.2)) / 8) * TAU,
        cut.between(0.8, 0.83),
        cut.between(0.55, 0.9),
        ROCK_MATRIX_TAG + cut.random() * 0.99
      )
    );
  }
  cut.block(...bed);
  const prisms = 6;
  for (let i = 0; i < prisms; i++) {
    const long = i % 2 === 0;
    const angle = start + ((i + cut.between(-0.2, 0.2)) / prisms) * TAU;
    const tip = long ? cut.between(0.97, 1) : cut.between(0.88, 0.94);
    const half = long ? cut.between(0.24, 0.32) : cut.between(0.15, 0.21);
    const tipX = Math.cos(angle) * tip;
    const tipY = Math.sin(angle) * tip;
    // The prism lies along the line from the root to its tip.
    const axis = Math.atan2(tipY - rootY, tipX - rootX);
    const side = axis + Math.PI / 2;
    const middle = Math.cos(side) * tipX + Math.sin(side) * tipY;
    const reach = Math.cos(axis) * tipX + Math.sin(axis) * tipY;
    const heel = Math.cos(axis) * rootX + Math.sin(axis) * rootY;
    const wide = long ? 2.1 : 2.4;
    const skew = cut.between(-0.4, 0.4);
    const point = cut.between(0.5, 0.72);
    // Two flanks under a ridge, two facets meeting in the point, and a heel buried in the root.
    cut.block(
      cut.rise(side, middle + half, wide * (1 + skew)),
      cut.rise(side + Math.PI, -middle + half, wide * (1 - skew)),
      cut.rise(axis + point, reach * Math.cos(point) + middle * Math.sin(point), 1.3),
      cut.rise(axis - point, reach * Math.cos(point) - middle * Math.sin(point), 1.7),
      cut.rise(axis + Math.PI, 0.3 - heel, 2.2),
      cut.face(rootX, rootY, long ? 0.8 : 0.66, axis, long ? 0.38 : 0.34)
    );
  }
  // One prism stands up at the root, seen from its point.
  const crown: number[][] = [];
  for (let i = 0; i < 5; i++) {
    const angle = start + 0.4 + ((i + cut.between(-0.15, 0.15)) / 5) * TAU;
    const base = 0.42 + rootX * 1.2 * Math.cos(angle) + rootY * 1.2 * Math.sin(angle);
    crown.push(cut.rise(angle, base, cut.between(1.9, 2.5)));
  }
  cut.block(...crown);
}

/** A rock with no mineral: a plain, evenly broken stone. */
function cutPlain(cut: RockCutter): void {
  const turn = cut.random() * TAU;
  for (let i = 0; i < 11; i++) {
    cut.side(turn + ((i + cut.between(-0.2, 0.2)) / 11) * TAU, cut.between(0.89, 0.95), 1.7);
  }
  const lean = cut.random() * TAU;
  boulder(cut, Math.cos(lean) * 0.18, Math.sin(lean) * 0.18, 0.82, 0.6, 6);
  boulder(cut, -Math.cos(lean) * 0.4, -Math.sin(lean) * 0.4, 0.62, 0.5, 5);
  cut.notch(cut.random() * TAU, 0.83, 0.8, 1.6);
}

/** A splinter of a broken rock. Debris has no hit size, so it is as long and jagged as it likes. */
function cutShard(cut: RockCutter, mineral: number): void {
  const axis = cut.random() * TAU;
  const long = mineral === ROCK_MINERAL.crystal ? 0.3 : mineral === ROCK_MINERAL.ice ? 0.4 : 0.62;
  const ends = mineral === ROCK_MINERAL.crystal ? 0.5 : 0.75;
  cut.side(axis + Math.PI / 2, long * cut.between(0.85, 1.15), 2.4);
  cut.side(axis - Math.PI / 2, long * cut.between(0.85, 1.15), 2.4);
  for (const end of [0, Math.PI]) {
    cut.side(axis + end + ends * cut.between(0.7, 1.1), cut.between(0.68, 0.9), 1.8);
    cut.side(axis + end - ends * cut.between(0.7, 1.1), cut.between(0.68, 0.9), 1.8);
  }
  const tilt = axis + cut.between(0.9, 2.2);
  cut.block(
    cut.face(0, 0, 0.34, tilt, cut.between(0.5, 0.9)),
    cut.face(0, 0, 0.34, tilt + Math.PI + cut.between(-0.5, 0.5), cut.between(0.5, 1)),
    cut.face(0, 0, 0.42, axis, cut.between(0.2, 0.5))
  );
}

/**
 * A mirror rock: bolts bounce off the very polygon its offsets draw, so its
 * hull is that polygon, whole, with folded plates standing on it.
 */
function cutMirror(cut: RockCutter, offsets: readonly number[]): void {
  const count = offsets.length;
  const corner = (k: number): [number, number] => {
    const angle = ((k % count) / count) * TAU;
    const reach = offsets[k % count] as number;
    return [Math.cos(angle) * reach, Math.sin(angle) * reach];
  };
  for (let k = 0; k < count; k++) {
    const [ax, ay] = corner(k);
    const [bx, by] = corner(k + 1);
    const outward = Math.atan2(ax - bx, by - ay);
    cut.side(outward, ax * Math.cos(outward) + ay * Math.sin(outward), 1.6);
  }
  metalPlates(cut, 0);
}

const CUTS: Readonly<Record<number, (cut: RockCutter) => void>> = {
  [ROCK_MINERAL.plain]: cutPlain,
  [ROCK_MINERAL.ice]: cutIce,
  [ROCK_MINERAL.metal]: cutMetal,
  [ROCK_MINERAL.rubble]: cutRubble,
  [ROCK_MINERAL.crystal]: cutCrystal,
};

/** How a height sample came about: outside the rock the height is below zero. `index` is the winning plane. */
interface RockSample {
  height: number;
  index: number;
}

const sampled: RockSample = { height: 0, index: -1 };

function planeAt(planes: Float32Array, i: number, x: number, y: number): number {
  const o = i * PLANE_FLOATS;
  return (planes[o] as number) * x + (planes[o + 1] as number) * y + (planes[o + 2] as number);
}

/** Height and winning plane at rock-local (x, y); the TypeScript twin of `rockSurface` in GLSL. */
function sampleRock(form: RockForm, x: number, y: number, out: RockSample): RockSample {
  const { planes, hull, blockEnds, notches } = form;
  let height = Number.POSITIVE_INFINITY;
  let index = -1;
  for (let i = 0; i < hull; i++) {
    const h = planeAt(planes, i, x, y);
    if (h < height) {
      height = h;
      index = i;
    }
  }
  let from = hull;
  let crown = Number.NEGATIVE_INFINITY;
  let crownIndex = -1;
  for (const end of blockEnds) {
    let low = Number.POSITIVE_INFINITY;
    let lowIndex = -1;
    for (let i = from; i < end; i++) {
      const h = planeAt(planes, i, x, y);
      if (h < low) {
        low = h;
        lowIndex = i;
      }
    }
    if (low > crown) {
      crown = low;
      crownIndex = lowIndex;
    }
    from = end;
  }
  if (crown < height) {
    height = crown;
    index = crownIndex;
  }
  for (let n = 0; n < notches; n++) {
    const a = planeAt(planes, from + n * 2, x, y);
    const b = planeAt(planes, from + n * 2 + 1, x, y);
    const h = Math.max(a, b);
    if (h < height) {
      height = h;
      index = from + n * 2 + (a > b ? 0 : 1);
    }
  }
  out.height = height;
  out.index = index;
  return out;
}

/** Radius of a form's outline along the unit direction (cos, sin): every notch opens outward. */
function outlineRadius(form: RockForm, cos: number, sin: number): number {
  let low = 0;
  let high = 1.6;
  for (let step = 0; step < 11; step++) {
    const middle = (low + high) / 2;
    if (sampleRock(form, cos * middle, sin * middle, sampled).height >= 0) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return low;
}

/** Farthest and nearest outline radius of a form over `rays` directions. */
function outlineReach(form: RockForm, rays: number): { near: number; far: number } {
  let near = Number.POSITIVE_INFINITY;
  let far = 0;
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * TAU;
    const radius = outlineRadius(form, Math.cos(angle), Math.sin(angle));
    near = Math.min(near, radius);
    far = Math.max(far, radius);
  }
  return { near, far };
}

/** Scale a form's footprint by 1 / `far`, so its farthest point is the hit size. */
function fitted(form: RockForm, far: number): RockForm {
  const planes = form.planes.slice();
  for (let o = 0; o < planes.length; o += PLANE_FLOATS) {
    planes[o] = (planes[o] as number) * far;
    planes[o + 1] = (planes[o + 1] as number) * far;
  }
  return { ...form, planes };
}

/**
 * Push out every plane that cuts nearer the centre than `floor`, until the
 * outline passes through it there. Only the cuts that went too deep move, so a
 * mineral keeps its notches and steps.
 */
function filled(form: RockForm, floor: number, rays: number): RockForm {
  const planes = form.planes.slice();
  const raised = { ...form, planes };
  for (let i = 0; i < rays; i++) {
    const x = Math.cos((i / rays) * TAU) * floor;
    const y = Math.sin((i / rays) * TAU) * floor;
    // Behind one plane there may be another, at most a hull side, a block side and two notches.
    for (let behind = 0; behind < 4; behind++) {
      const { height, index } = sampleRock(raised, x, y, sampled);
      if (height >= 0) {
        break;
      }
      const o = index * PLANE_FLOATS + 2;
      planes[o] = (planes[o] as number) - height + 1e-4;
    }
  }
  return raised;
}

/** Attempts at a cut whose outline fits the band before the closest one is taken. */
const CUT_ATTEMPTS = 12;
const FIT_RAYS = 90;
/** Fine enough that the point of a notch cannot hide between two rays. */
const FILL_RAYS = 360;
const FIT_PASSES = 2;
/** Fitted a little above the floor, so a cut between two rays stays inside the band too. */
const FIT_FLOOR = ROCK_OUTLINE_FLOOR + 0.008;

/** Cut an intact rock: the first seeded cut whose fitted outline stays above the floor, else the closest. */
function cutIntact(seed: number, mineral: number): RockForm {
  const shape = CUTS[mineral];
  if (!shape) {
    throw new Error(`No rock cut for mineral ${mineral}`);
  }
  let best: RockForm | null = null;
  let bestNear = 0;
  for (let attempt = 0; attempt < CUT_ATTEMPTS; attempt++) {
    let salt = attempt * 1009;
    const cut = new RockCutter(() => rockHash(seed, salt++));
    shape(cut);
    let form = cut.build();
    // Pushing a side out lengthens the corners beside it, so fit and fill settle together.
    for (let pass = 0; pass < FIT_PASSES; pass++) {
      form = filled(fitted(form, outlineReach(form, FIT_RAYS).far), FIT_FLOOR, FILL_RAYS);
    }
    const { near, far } = outlineReach(form, FIT_RAYS);
    const share = near / far;
    if (share > bestNear) {
      bestNear = share;
      best = fitted(form, far);
    }
    if (share >= ROCK_OUTLINE_FLOOR) {
      break;
    }
  }
  if (!best) {
    throw new Error(`No rock cut for seed ${seed}, mineral ${mineral}`);
  }
  return best;
}

const BITE_SALT = 40_000;
/** Where each lost chunk sat, round from the side the rock was first struck. */
const BITE_TURNS = [0, 2.5, -1.6] as const;

/** Rock-local direction (radians) of the chunk lost at damage stage `bite` + 1. */
export function rockBiteAngle(seed: number, bite: number, struck: number): number {
  return struck + (BITE_TURNS[bite] as number) + (rockHash(seed, BITE_SALT - 1 - bite) - 0.5) * 0.4;
}

/**
 * Bite `stage` chunks out of a rock: the first where it was struck, the rest
 * round its rim. Each is a jagged V through the silhouette, deeper than any
 * natural notch, and its walls are tagged so they glow.
 */
function bitten(form: RockForm, seed: number, stage: number, struck: number): RockForm {
  let salt = BITE_SALT;
  const cut = new RockCutter(() => rockHash(seed, salt++));
  for (let i = 0; i < stage; i++) {
    const angle = rockBiteAngle(seed, i, struck);
    cut.notch(angle, cut.between(0.52, 0.6) + i * 0.05, cut.between(0.78, 1), 2.3, true);
    if (i > 0) {
      continue;
    }
    // A second, shallower cut beside the first, so it leaves a broken edge and not a clean V.
    cut.notch(
      angle + (cut.random() < 0.5 ? 0.5 : -0.5),
      cut.between(0.76, 0.82),
      cut.between(0.8, 1.05),
      2.6,
      true
    );
  }
  const planes = new Float32Array(form.planes.length + cut.notches.length);
  planes.set(form.planes);
  planes.set(cut.notches, form.planes.length);
  return {
    ...form,
    planes,
    notches: form.notches + cut.notches.length / (2 * PLANE_FLOATS),
  };
}

/** Bites a rock has lost at 0..1 `damage`. */
export function rockWearStage(damage: number): number {
  return ROCK_WEAR_STAGES.filter((from) => damage >= from).length;
}

/** Distinct splinter shapes per mineral. */
export const ROCK_SHARD_VARIANTS = 8;
const FORM_SLOTS = 512;
/** Struck directions are kept to this many steps, so a spinning fight never recuts a rock per hit. */
const STRUCK_STEPS = 32;

/**
 * Every rock form in use, one texture row each. A rock is cut when it is first
 * drawn and again when damage bites a chunk out of it; the row least recently
 * drawn makes room. `version` tells the GL backend which rows changed.
 */
class RockForms {
  readonly slots = FORM_SLOTS;
  readonly texels = new Float32Array(FORM_SLOTS * ROCK_FORM_TEXELS * 4);
  private readonly forms: (RockForm | undefined)[] = new Array(FORM_SLOTS);
  private readonly keys = new Float64Array(FORM_SLOTS).fill(-1);
  private readonly used = new Float64Array(FORM_SLOTS);
  private readonly slotOf = new Map<number, number>();
  private readonly changes = new Float64Array(FORM_SLOTS);
  private clock = 0;
  version = 0;

  /**
   * The row of a rock's form. `struck` is the rock-local direction (radians) of
   * its first blow, where the first chunk leaves.
   */
  rock(seed: number, mineral: number, stage: number, struck: number): number {
    const step = stage === 0 ? 0 : Math.round((struck / TAU) * STRUCK_STEPS) & (STRUCK_STEPS - 1);
    return this.slot(((seed * 8 + mineral) * 4 + stage) * STRUCK_STEPS + step, () => {
      const intact = cutIntact(seed, mineral);
      return stage === 0 ? intact : bitten(intact, seed, stage, (step / STRUCK_STEPS) * TAU);
    });
  }

  /** The row of a mirror rock's form, whose outline is the polygon bolts bounce off. */
  mirror(seed: number, offsets: readonly number[]): number {
    return this.slot(-1000 - seed, () => {
      let salt = 0;
      const cut = new RockCutter(() => rockHash(seed, salt++));
      cutMirror(cut, offsets);
      return cut.build();
    });
  }

  /** The row of one of a mineral's splinter shapes. */
  shard(mineral: number, variant: number): number {
    const key = -2 - (mineral * ROCK_SHARD_VARIANTS + (variant % ROCK_SHARD_VARIANTS));
    return this.slot(key, () => {
      let salt = 0;
      const cut = new RockCutter(() => rockHash(9001 - key, salt++));
      cutShard(cut, mineral);
      const form = cut.build();
      return fitted(form, outlineReach(form, FIT_RAYS).far);
    });
  }

  /** How far the outline of row `slot` lies from its centre along `angle` (rock-local radians). */
  reach(slot: number, angle: number): number {
    return outlineRadius(this.form(slot), Math.cos(angle), Math.sin(angle));
  }

  form(slot: number): RockForm {
    const form = this.forms[slot];
    if (!form) {
      throw new Error(`Rock form row ${slot} is empty`);
    }
    return form;
  }

  /** Whether row `slot` changed after `version`. */
  changedSince(slot: number, version: number): boolean {
    return (this.changes[slot] as number) > version;
  }

  private slot(key: number, cut: () => RockForm): number {
    this.clock += 1;
    let slot = this.slotOf.get(key);
    if (slot === undefined) {
      slot = this.oldest();
      const previous = this.keys[slot] as number;
      if (previous !== -1) {
        this.slotOf.delete(previous);
      }
      const form = cut();
      this.write(slot, form);
      this.keys[slot] = key;
      this.slotOf.set(key, slot);
    }
    this.used[slot] = this.clock;
    return slot;
  }

  private oldest(): number {
    let oldest = 0;
    for (let i = 1; i < FORM_SLOTS; i++) {
      if ((this.used[i] as number) < (this.used[oldest] as number)) {
        oldest = i;
      }
    }
    return oldest;
  }

  private write(slot: number, form: RockForm): void {
    if (form.planes.length > MAX_PLANES * PLANE_FLOATS) {
      throw new Error(`A rock form holds at most ${MAX_PLANES} planes`);
    }
    this.forms[slot] = form;
    const o = slot * ROCK_FORM_TEXELS * 4;
    const d = this.texels;
    d.fill(0, o, o + ROCK_FORM_TEXELS * 4);
    d[o] = form.hull;
    d[o + 1] = form.notches;
    for (let i = 0; i < MAX_BLOCKS; i++) {
      // Blocks past the last repeat its end, so the shader's loop finds them empty.
      d[o + 4 + i] = form.blockEnds[Math.min(i, form.blockEnds.length - 1)] ?? form.hull;
    }
    d.set(form.planes, o + HEADER_TEXELS * 4);
    this.version += 1;
    this.changes[slot] = this.version;
  }
}

export const rockForms = new RockForms();

/** A convex piece of one face, flat, with what the twin and the stage light it by. */
export interface RockFace {
  /** Rock-local x, y per corner. */
  readonly points: readonly number[];
  /** The plane across each edge (corner k to k + 1), -1 where the edge lies on the silhouette. */
  readonly across: readonly number[];
  readonly plane: number;
  /** Height slopes and height at the centre. */
  readonly gx: number;
  readonly gy: number;
  readonly c: number;
  readonly tag: number;
}

const faceCache = new WeakMap<RockForm, readonly RockFace[]>();

/** Pieces smaller than this are thinner than any drawn line. */
const SMALLEST_FACE = 2e-4;

/**
 * A form's faces as flat convex polygons: for each plane, the part of the
 * ground where it sets the height. It must lie under every plane of its own
 * block and hull; where another block stands higher, or a notch cuts lower, that
 * convex patch is taken away, which leaves convex pieces.
 */
export function rockFaces(form: RockForm): readonly RockFace[] {
  const cached = faceCache.get(form);
  if (cached) {
    return cached;
  }
  const groups: number[][] = [];
  let from = form.hull;
  for (const end of form.blockEnds) {
    groups.push(range(from, end));
    from = end;
  }
  const hull = range(0, form.hull);
  const notches = Array.from({ length: form.notches }, (_, n) => [from + n * 2, from + n * 2 + 1]);
  const faces: RockFace[] = [];
  const cut = (plane: number, group: readonly number[], kind: 'hull' | 'crown' | 'notch'): void => {
    const under = (others: readonly number[]): Line[] =>
      others.filter((other) => other !== plane).map((other) => meeting(form, other, plane));
    const over = (others: readonly number[]): Line[] =>
      others.map((other) => meeting(form, plane, other));
    let pieces: Polygon[] = [[-1.1, -1.1, 1.1, -1.1, 1.1, 1.1, -1.1, 1.1]];
    pieces = inside(pieces, [footLine(form, plane), ...under(hull)]);
    if (kind === 'notch') {
      // The higher wall of a notch is the one that shows.
      pieces = inside(pieces, over(group.filter((other) => other !== plane)));
    }
    if (kind === 'crown') {
      pieces = inside(pieces, under(group));
      for (const other of groups) {
        if (other !== group) {
          pieces = outside(pieces, under(other));
        }
      }
    } else {
      // Hull and notch show wherever some block stands above them.
      const shown: Polygon[] = [];
      for (const block of groups) {
        shown.push(...inside(pieces, under(block)));
        pieces = outside(pieces, under(block));
      }
      pieces = shown;
    }
    for (const notch of notches) {
      if (notch !== group) {
        pieces = outside(pieces, over(notch));
      }
    }
    for (const points of pieces) {
      addFace(form, plane, points, faces);
    }
  };
  for (const plane of hull) {
    cut(plane, hull, 'hull');
  }
  for (const group of groups) {
    for (const plane of group) {
      cut(plane, group, 'crown');
    }
  }
  for (const notch of notches) {
    for (const plane of notch) {
      cut(plane, notch, 'notch');
    }
  }
  faceCache.set(form, faces);
  return faces;
}

/** Corners as x, y pairs. */
type Polygon = number[];
/** gx, gy, c of the line where gx·x + gy·y + c is zero. */
type Line = readonly [number, number, number];

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from }, (_, i) => from + i);
}

/** The parts of `pieces` on the positive side of every line. */
function inside(pieces: readonly Polygon[], lines: readonly Line[]): Polygon[] {
  return pieces.flatMap((piece) => {
    let kept = piece;
    for (const line of lines) {
      kept = clip(kept, line)[0];
    }
    return kept.length >= 6 ? [kept] : [];
  });
}

/** The parts of `pieces` outside the convex patch on the positive side of every line. */
function outside(pieces: readonly Polygon[], lines: readonly Line[]): Polygon[] {
  return pieces.flatMap((piece) => {
    const parts: Polygon[] = [];
    let rest = piece;
    for (const line of lines) {
      const [front, back] = clip(rest, line);
      if (back.length >= 6) {
        parts.push(back);
      }
      rest = front;
    }
    return parts;
  });
}

function addFace(form: RockForm, plane: number, points: Polygon, out: RockFace[]): void {
  const count = points.length / 2;
  let cx = 0;
  let cy = 0;
  let area = 0;
  for (let k = 0; k < count; k++) {
    const x = points[k * 2] as number;
    const y = points[k * 2 + 1] as number;
    const nx = points[((k + 1) % count) * 2] as number;
    const ny = points[((k + 1) % count) * 2 + 1] as number;
    cx += x / count;
    cy += y / count;
    area += (x * ny - nx * y) / 2;
  }
  if (Math.abs(area) < SMALLEST_FACE) {
    return;
  }
  const across: number[] = [];
  for (let k = 0; k < count; k++) {
    const x = ((points[k * 2] as number) + (points[((k + 1) % count) * 2] as number)) / 2;
    const y = ((points[k * 2 + 1] as number) + (points[((k + 1) % count) * 2 + 1] as number)) / 2;
    const reach = Math.hypot(x - cx, y - cy) || 1;
    const beyond = sampleRock(
      form,
      x + ((x - cx) / reach) * 0.012,
      y + ((y - cy) / reach) * 0.012,
      sampled
    );
    across.push(beyond.height < 0 ? -1 : beyond.index);
  }
  const o = plane * PLANE_FLOATS;
  out.push({
    points,
    across,
    plane,
    gx: form.planes[o] as number,
    gy: form.planes[o + 1] as number,
    c: form.planes[o + 2] as number,
    tag: form.planes[o + 3] as number,
  });
}

/** The tag of one of a form's planes. */
export function rockPlaneTag(form: RockForm, plane: number): number {
  return form.planes[plane * PLANE_FLOATS + 3] as number;
}

/** Whether two faces meet in a valley: two crown blocks, or the walls of one notch. */
export function rockValley(form: RockForm, a: number, b: number): boolean {
  const crown = form.blockEnds.at(-1) ?? form.hull;
  if (a >= crown && b >= crown) {
    return Math.floor((a - crown) / 2) === Math.floor((b - crown) / 2);
  }
  if (a < form.hull || b < form.hull || a >= crown || b >= crown) {
    return false;
  }
  return form.blockEnds.findIndex((end) => a < end) !== form.blockEnds.findIndex((end) => b < end);
}

/** The line a plane meets the floor on. */
function footLine(form: RockForm, plane: number): Line {
  const o = plane * PLANE_FLOATS;
  return [form.planes[o] as number, form.planes[o + 1] as number, form.planes[o + 2] as number];
}

/** The line two planes meet on, positive where `a` is the higher. */
function meeting(form: RockForm, a: number, b: number): Line {
  const p = footLine(form, a);
  const q = footLine(form, b);
  return [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
}

/** Cut a convex polygon along the line where gx·x + gy·y + c is zero. */
function clip(points: readonly number[], line: Line): [front: number[], back: number[]] {
  const front: number[] = [];
  const back: number[] = [];
  const count = points.length / 2;
  for (let k = 0; k < count; k++) {
    const ax = points[k * 2] as number;
    const ay = points[k * 2 + 1] as number;
    const bx = points[((k + 1) % count) * 2] as number;
    const by = points[((k + 1) % count) * 2 + 1] as number;
    const a = line[0] * ax + line[1] * ay + line[2];
    const b = line[0] * bx + line[1] * by + line[2];
    if (a >= 0) {
      front.push(ax, ay);
    }
    if (a <= 0) {
      back.push(ax, ay);
    }
    if ((a > 0 && b < 0) || (a < 0 && b > 0)) {
      const t = a / (a - b);
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      front.push(x, y);
      back.push(x, y);
    }
  }
  return [front, back];
}

/**
 * The same height field per pixel. `rockOutline` is the signed distance to the
 * outline alone (positive inside). `rockShape` fills `RockHit`: the winning
 * plane (slope and tag), its height, its index, and `rim`. `rockEdges` then
 * walks every plane the winner can meet and calls `rockEdge(distance, pair,
 * valley, across)` for each: the distance in rock-local units to the line they
 * share, a symmetric 0..1 id of that seam, whether it is a valley, and the
 * slope across it. Expects `uniform highp sampler2D u_forms`.
 */
export const ROCK_FORM_GLSL = `
struct RockHit {
  vec4 plane;
  float height;
  float rim;
  int index;
  int from; // planes of the winner's own group: [from, to)
  int to;
  int kind; // 0 hull, 1 crown, 2 notch
};
vec4 rockTexel(int row, int texel) {
  return texelFetch(u_forms, ivec2(texel, row), 0);
}
vec4 rockPlane(int row, int i) {
  return texelFetch(u_forms, ivec2(${HEADER_TEXELS} + i, row), 0);
}
float rockPlaneAt(vec4 plane, vec2 p) {
  return dot(plane.xy, p) + plane.z;
}
RockHit rockShape(int row, vec2 p) {
  vec4 head = rockTexel(row, 0);
  vec4 endsA = rockTexel(row, 1);
  vec4 endsB = rockTexel(row, 2);
  int hull = int(head.x);
  int notches = int(head.y);
  RockHit hit;
  hit.plane = vec4(0.0);
  hit.height = 1e6;
  hit.rim = 1e6;
  hit.index = -1;
  hit.from = 0;
  hit.to = hull;
  hit.kind = 0;
  for (int i = 0; i < hull; i++) {
    vec4 q = rockPlane(row, i);
    float h = rockPlaneAt(q, p);
    hit.rim = min(hit.rim, h / length(q.xy));
    if (h < hit.height) { hit.plane = q; hit.height = h; hit.index = i; }
  }
  // The crown: the highest block, each as high as its lowest plane.
  vec4 top = vec4(0.0);
  float topH = -1e6;
  float crownRim = -1e6;
  int topAt = -1;
  int topFrom = hull;
  int topTo = hull;
  int from = hull;
  for (int b = 0; b < ${MAX_BLOCKS}; b++) {
    int end = int(b < 4 ? endsA[b] : endsB[b - 4]);
    if (end <= from) { break; }
    vec4 low = vec4(0.0);
    float lowH = 1e6;
    float blockRim = 1e6;
    int lowAt = -1;
    for (int i = from; i < end; i++) {
      vec4 q = rockPlane(row, i);
      float h = rockPlaneAt(q, p);
      blockRim = min(blockRim, h / max(length(q.xy), 0.05));
      if (h < lowH) { low = q; lowH = h; lowAt = i; }
    }
    crownRim = max(crownRim, blockRim);
    if (lowH > topH) { top = low; topH = lowH; topAt = lowAt; topFrom = from; topTo = end; }
    from = end;
  }
  hit.rim = min(hit.rim, crownRim);
  if (topH < hit.height) {
    hit.plane = top; hit.height = topH; hit.index = topAt; hit.from = topFrom; hit.to = topTo; hit.kind = 1;
  }
  for (int n = 0; n < notches; n++) {
    int i = from + n * 2;
    vec4 qa = rockPlane(row, i);
    vec4 qb = rockPlane(row, i + 1);
    float ha = rockPlaneAt(qa, p);
    float hb = rockPlaneAt(qb, p);
    float h = max(ha, hb);
    hit.rim = min(hit.rim, h / length(qa.xy));
    if (h < hit.height) {
      bool first = ha > hb;
      hit.plane = first ? qa : qb; hit.height = h; hit.index = first ? i : i + 1; hit.from = i; hit.to = i + 2; hit.kind = 2;
    }
  }
  return hit;
}
float rockOutline(int row, vec2 p) {
  return rockShape(row, p).rim;
}`;

/** Expects `ROCK_FORM_GLSL` and a `void rockEdge(float, float, float, vec2)` before inclusion. */
export const ROCK_EDGE_GLSL = `
void rockMeet(RockHit hit, vec4 q, float h, float valley) {
  float pair = fract((hit.plane.w + q.w) * 7.31 + hit.plane.w * q.w * 53.7);
  rockEdge(abs(h - hit.height) / max(length(q.xy - hit.plane.xy), 0.02), pair, valley, q.xy);
}
void rockEdges(int row, vec2 p, RockHit hit) {
  vec4 head = rockTexel(row, 0);
  vec4 endsA = rockTexel(row, 1);
  vec4 endsB = rockTexel(row, 2);
  int hull = int(head.x);
  int notches = int(head.y);
  // Planes of its own group: a ridge, or the bottom of its notch.
  for (int i = hit.from; i < hit.to; i++) {
    if (i == hit.index) { continue; }
    vec4 q = rockPlane(row, i);
    rockMeet(hit, q, rockPlaneAt(q, p), hit.kind == 2 ? 1.0 : 0.0);
  }
  if (hit.kind != 0) {
    for (int i = 0; i < hull; i++) {
      vec4 q = rockPlane(row, i);
      rockMeet(hit, q, rockPlaneAt(q, p), 0.0);
    }
  }
  // Every other block: a valley where two of them meet, a ridge against hull and notch.
  int from = hull;
  float topH = -1e6;
  vec4 top = vec4(0.0);
  for (int b = 0; b < ${MAX_BLOCKS}; b++) {
    int end = int(b < 4 ? endsA[b] : endsB[b - 4]);
    if (end <= from) { break; }
    if (hit.kind != 1 || from != hit.from) {
      vec4 low = vec4(0.0);
      float lowH = 1e6;
      for (int i = from; i < end; i++) {
        vec4 q = rockPlane(row, i);
        float h = rockPlaneAt(q, p);
        if (h < lowH) { low = q; lowH = h; }
      }
      if (hit.kind == 1) { rockMeet(hit, low, lowH, 1.0); }
      else if (lowH > topH) { top = low; topH = lowH; }
    }
    from = end;
  }
  if (hit.kind != 1 && topH > -1e5) { rockMeet(hit, top, topH, 0.0); }
  for (int n = 0; n < notches; n++) {
    int i = from + n * 2;
    if (hit.kind == 2 && hit.from == i) { continue; }
    vec4 qa = rockPlane(row, i);
    vec4 qb = rockPlane(row, i + 1);
    float ha = rockPlaneAt(qa, p);
    float hb = rockPlaneAt(qb, p);
    if (ha > hb) { rockMeet(hit, qa, ha, 0.0); } else { rockMeet(hit, qb, hb, 0.0); }
  }
}`;
