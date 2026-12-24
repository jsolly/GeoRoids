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
 * (`ROCK_FORM_GLSL`), walking only the planes its grid cell lists
 * (`nearPlanes`); the Canvas 2D twin and the title stage draw the same faces as
 * polygons (`rockFaces`).
 */

import { ROCK_MINERAL } from './rockMinerals';
import { facetHash, glslFloat } from './shading';

/** Floats per plane: height slope along x and y, height at the centre, tag. */
const PLANE_FLOATS = 4;
/**
 * A row lists, for each cell of a grid laid over the rock, the planes that can
 * show or meet another within it: a pixel tests about ten planes, not fifty.
 * A list holds plane numbers in groups, six bits each and four to a float: the
 * hull sides, then every block's planes after a `BLOCK_MARK`, then the notch
 * walls in pairs after `NOTCH_MARK`, up to `END_MARK`.
 */
const GRID = 12;
/** The grid covers this far out from the centre; beyond it the border cells serve. */
const GRID_REACH = 1.1;
const LIST_TEXELS = 3;
const LIST_ENTRIES = LIST_TEXELS * 16;
const NOTCH_MARK = 61;
const BLOCK_MARK = 62;
const END_MARK = 63;
/** Planes that meet the visible one this close count: past every seam, cleft and soft shadow edge. */
const LIST_MARGIN = 0.22;
const MAX_PLANES = NOTCH_MARK;
/** Texels per form: the planes, then the grid's lists. */
export const ROCK_FORM_TEXELS = MAX_PLANES + GRID * GRID * LIST_TEXELS;
/** A plane's tag is a seeded 0..1 tone; the dark matrix a crystal grows from adds this. */
export const ROCK_MATRIX_TAG = 1;
/** Planes of a damage bite add this. */
export const ROCK_BITE_TAG = 2;
/** Damage stages: bites opened out of the silhouette. */
const ROCK_WEAR_STAGES = [0.26, 0.56, 0.8] as const;
/** Damage below this leaves the outline whole. */
export const ROCK_FIRST_BITE = ROCK_WEAR_STAGES[0];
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
  // Two long cleaved flanks, parallel to each other, and a point at either end set askew: six
  // straight sides and hard corners, where every other rock is rounder or notched.
  cut.side(across, 0.85, 2.6);
  cut.side(across + Math.PI + cut.between(-0.04, 0.04), 0.85, 2.6);
  const shear = cut.random() < 0.5 ? 1 : -1;
  cut.side(axis + shear * cut.between(0.44, 0.52), 0.855, 1.1);
  cut.side(axis - shear * cut.between(0.5, 0.58), 0.875, 2.4);
  cut.side(axis + Math.PI + cut.between(0.46, 0.56), 0.87, 1.9);
  cut.side(axis + Math.PI - cut.between(0.46, 0.56), 0.86, 2.2);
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
  // A cleaved chip out of one corner.
  cut.notch(axis - shear * cut.between(0.86, 0.98), cut.between(0.86, 0.88), 1.02, 2);
}

/** Metal: a squared block of folded plates, corners stepped out of it at right angles. */
function cutMetal(cut: RockCutter): void {
  const axis = cut.random() * TAU;
  const quarter = Math.PI / 2;
  for (let i = 0; i < 4; i++) {
    cut.side(axis + i * quarter + cut.between(-0.015, 0.015), 0.866, 2.2);
  }
  metalPlates(cut, axis);
  // Every corner is stepped out square to the block: a cross-cut casting, never a disc.
  for (let i = 0; i < 4; i++) {
    cut.notch(
      axis + (i + 0.5) * quarter + cut.between(-0.025, 0.025),
      cut.between(0.866, 0.885),
      cut.between(1.2, 1.26),
      2.8
    );
  }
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
  // Four big boulders or five smaller ones, within the planes a form may hold once bitten.
  const lumps = cut.random() < 0.5 ? 4 : 5;
  const sides = lumps === 4 ? 13 : 11;
  const turn = cut.random() * TAU;
  for (let i = 0; i < sides; i++) {
    const angle = turn + ((i + cut.between(-0.2, 0.2)) / sides) * TAU;
    cut.side(angle, cut.between(0.94, 0.985), cut.between(1.4, 2.4));
  }
  const start = cut.random() * TAU;
  let angle = start;
  const steps: number[] = [];
  for (let i = 0; i < lumps; i++) {
    steps.push(cut.between(0.75, 1.3));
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
      cut.between(0.54, 0.68),
      cut.between(0.46, 0.7),
      lumps === 4 ? 5 : 4
    );
    angle += half;
    // The cleft between this boulder and the next, down to the outline's floor.
    cut.notch(angle, cut.between(0.82, 0.845), cut.between(0.84, 1.02), cut.between(1.3, 1.9));
  }
  // A cap boulder wedged on top, off centre.
  const cap = cut.random() * TAU;
  boulder(cut, Math.cos(cap) * 0.12, Math.sin(cap) * 0.12, 0.42, 0.74, 4);
}

/** Sides of the bed a crystal stands in, the prisms on it, and the planes of each. */
const CRYSTAL_BED = 7;
const CRYSTAL_PRISMS = 7;
const PRISM_PLANES = 6;
/** Prisms gone at each damage stage. */
const CRYSTAL_SNAPPED = [0, 2, 4, 6] as const;

/**
 * Snap the points off the prisms nearest the struck side: each ends in a stump,
 * its broken face tagged so it glows.
 */
function snapped(form: RockForm, seed: number, stage: number, struck: number): RockForm {
  const planes = form.planes.slice();
  const prisms = range(0, CRYSTAL_PRISMS).map((i) => {
    const o = (form.hull + CRYSTAL_BED + i * PRISM_PLANES + 2) * PLANE_FLOATS;
    // Its two point facets face either side of the way it lies.
    const x = -(planes[o] as number) / Math.hypot(planes[o] as number, planes[o + 1] as number);
    const y = -(planes[o + 1] as number) / Math.hypot(planes[o] as number, planes[o + 1] as number);
    const x2 =
      -(planes[o + 4] as number) / Math.hypot(planes[o + 4] as number, planes[o + 5] as number);
    const y2 =
      -(planes[o + 5] as number) / Math.hypot(planes[o + 4] as number, planes[o + 5] as number);
    const angle = Math.atan2(y + y2, x + x2);
    return {
      i,
      o,
      angle,
      off: Math.abs(Math.atan2(Math.sin(angle - struck), Math.cos(angle - struck))),
    };
  });
  prisms.sort((a, b) => a.off - b.off);
  for (const { i, o, angle } of prisms.slice(0, CRYSTAL_SNAPPED[stage])) {
    const stump = 0.42 + 0.24 * rockHash(seed, SNAP_SALT + i);
    for (const [k, lean] of [0.5, -0.25].entries()) {
      const slope = 2.4;
      const at = o + k * PLANE_FLOATS;
      planes[at] = -Math.cos(angle + lean) * slope;
      planes[at + 1] = -Math.sin(angle + lean) * slope;
      planes[at + 2] = stump * slope;
      planes[at + 3] = ROCK_BITE_TAG + rockHash(seed, SNAP_SALT + 20 + i * 2 + k);
    }
  }
  return { ...form, planes };
}

/** Crystal: a cluster of pointed prisms fanned out of one off-centre root, in a dark matrix. */
function cutCrystal(cut: RockCutter): void {
  const root = cut.random() * TAU;
  const rootX = Math.cos(root) * 0.17;
  const rootY = Math.sin(root) * 0.17;
  const start = cut.random() * TAU;
  // The matrix the prisms stand in: a low, broken, near-black bed.
  const bed: number[][] = [];
  for (let i = 0; i < CRYSTAL_BED; i++) {
    bed.push(
      cut.rise(
        start + ((i + 0.5 + cut.between(-0.06, 0.06)) / CRYSTAL_BED) * TAU,
        cut.between(0.864, 0.872),
        cut.between(0.5, 0.78),
        ROCK_MATRIX_TAG + cut.random() * 0.99
      )
    );
  }
  cut.block(...bed);
  for (let i = 0; i < CRYSTAL_PRISMS; i++) {
    const long = i % 2 === 0;
    const angle = start + ((i + cut.between(-0.16, 0.16)) / CRYSTAL_PRISMS) * TAU;
    const tip = long ? cut.between(0.98, 1) : cut.between(0.93, 0.98);
    const half = long ? cut.between(0.27, 0.33) : cut.between(0.18, 0.23);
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
    const point = cut.between(0.82, 1);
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
  for (let i = 0; i < 4; i++) {
    const angle = start + 0.4 + ((i + cut.between(-0.15, 0.15)) / 4) * TAU;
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
  [ROCK_MINERAL.slag]: cutRubble,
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

/** The planes that count near a point, one bit each: planes 0-30, then 31-61. */
const nearby = { low: 0, high: 0 };

function markNear(plane: number): void {
  if (plane < 31) {
    nearby.low |= 1 << plane;
  } else {
    nearby.high |= 1 << (plane - 31);
  }
}

/** How far from (x, y) two planes meet, given their heights there. */
function meetsWithin(planes: Float32Array, a: number, b: number, rise: number): number {
  const p = a * PLANE_FLOATS;
  const q = b * PLANE_FLOATS;
  const dx = (planes[p] as number) - (planes[q] as number);
  const dy = (planes[p + 1] as number) - (planes[q + 1] as number);
  return Math.abs(rise) / Math.max(Math.hypot(dx, dy), 0.02);
}

/** Mark in `nearby` every plane that shows, or meets what shows, within `margin` of (x, y). */
function nearPlanes(form: RockForm, x: number, y: number, margin: number): void {
  const { planes, hull, blockEnds, notches } = form;
  const { height, index } = sampleRock(form, x, y, sampled);
  const counts = (plane: number, against: number, base: number): boolean => {
    const h = planeAt(planes, plane, x, y);
    const o = plane * PLANE_FLOATS;
    const slope = Math.hypot(planes[o] as number, planes[o + 1] as number);
    return (
      plane === against ||
      meetsWithin(planes, plane, against, h - base) < margin ||
      Math.abs(h) < margin * slope
    );
  };
  for (let i = 0; i < hull; i++) {
    if (counts(i, index, height)) {
      markNear(i);
    }
  }
  let from = hull;
  let crown = Number.NEGATIVE_INFINITY;
  let crownIndex = hull;
  const lows: { from: number; end: number; low: number; plane: number }[] = [];
  for (const end of blockEnds) {
    let low = Number.POSITIVE_INFINITY;
    let plane = from;
    for (let i = from; i < end; i++) {
      const h = planeAt(planes, i, x, y);
      if (h < low) {
        low = h;
        plane = i;
      }
    }
    if (low > crown) {
      crown = low;
      crownIndex = plane;
    }
    lows.push({ from, end, low, plane });
    from = end;
  }
  for (const block of lows) {
    if (
      block.plane === crownIndex ||
      meetsWithin(planes, block.plane, crownIndex, crown - block.low) < margin
    ) {
      for (let i = block.from; i < block.end; i++) {
        if (counts(i, block.plane, block.low)) {
          markNear(i);
        }
      }
    }
  }
  for (let n = 0; n < notches; n++) {
    const a = from + n * 2;
    const higher = planeAt(planes, a, x, y) > planeAt(planes, a + 1, x, y) ? a : a + 1;
    if (counts(higher, index, height)) {
      markNear(a);
      markNear(a + 1);
    }
  }
}

function isNear(plane: number): boolean {
  return ((plane < 31 ? nearby.low >> plane : nearby.high >> (plane - 31)) & 1) === 1;
}

/** The planes in `nearby` as a cell's list, or null when it does not fit. */
function listNear(form: RockForm): number[] | null {
  const list: number[] = [];
  for (let i = 0; i < form.hull; i++) {
    if (isNear(i)) {
      list.push(i);
    }
  }
  let from = form.hull;
  for (const end of form.blockEnds) {
    const planes = range(from, end).filter(isNear);
    if (planes.length > 0) {
      list.push(BLOCK_MARK, ...planes);
    }
    from = end;
  }
  list.push(NOTCH_MARK);
  for (let i = from; i < from + form.notches * 2; i++) {
    if (isNear(i)) {
      list.push(i);
    }
  }
  return list.length <= LIST_ENTRIES ? list : null;
}

/** Points sampled along one side of the grid: every cell's corners, sides and middle. */
const LATTICE = GRID * 2 + 1;
const latticeLow = new Int32Array(LATTICE * LATTICE);
const latticeHigh = new Int32Array(LATTICE * LATTICE);
/** Neither the rock nor its soft shadow edge needs a list this far out. */
const LIST_REACH = 1.16;

/** Sample what counts at every lattice point within reach, for its cells to gather. */
function sampleLattice(form: RockForm, margin: number): void {
  const half = GRID_REACH / GRID;
  for (let point = 0; point < LATTICE * LATTICE; point++) {
    const x = (point % LATTICE) * half - GRID_REACH;
    const y = Math.floor(point / LATTICE) * half - GRID_REACH;
    nearby.low = 0;
    nearby.high = 0;
    if (x * x + y * y < LIST_REACH * LIST_REACH) {
      nearPlanes(form, x, y, margin);
    }
    latticeLow[point] = nearby.low;
    latticeHigh[point] = nearby.high;
  }
}

/** Write the lists of every grid cell of `form` into `out` from float `offset`. */
function writeLists(form: RockForm, out: Float32Array, offset: number): void {
  let margin = LIST_MARGIN;
  sampleLattice(form, margin);
  for (let cell = 0; cell < GRID * GRID; cell++) {
    const corner = Math.floor(cell / GRID) * 2 * LATTICE + (cell % GRID) * 2;
    nearby.low = 0;
    nearby.high = 0;
    for (let k = 0; k < 9; k++) {
      const point = corner + Math.floor(k / 3) * LATTICE + (k % 3);
      nearby.low |= latticeLow[point] as number;
      nearby.high |= latticeHigh[point] as number;
    }
    const list = listNear(form);
    if (!list) {
      // Where many edges crowd together, a tighter margin keeps the nearest.
      margin *= 0.7;
      sampleLattice(form, margin);
      cell--;
      continue;
    }
    const o = offset + cell * LIST_TEXELS * 4;
    for (let k = 0; k < LIST_ENTRIES; k++) {
      const float = o + (k >> 2);
      out[float] = (out[float] as number) + (list[k] ?? END_MARK) * 64 ** (k & 3);
    }
  }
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
/** Fine enough that the point of a notch cannot hide between two rays. */
const FILL_RAYS = 360;
const FIT_PASSES = 5;
/** Fitted a little above the floor, so a cut between two rays stays inside the band too. */
const FIT_FLOOR = ROCK_OUTLINE_FLOOR + 0.014;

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
    let { near, far } = outlineReach(form, FILL_RAYS);
    // Pushing a side out lengthens the corners beside it, so fit and fill settle together.
    for (let pass = 0; pass < FIT_PASSES && near < far * ROCK_OUTLINE_FLOOR; pass++) {
      form = filled(fitted(form, far), FIT_FLOOR, FILL_RAYS);
      ({ near, far } = outlineReach(form, FILL_RAYS));
    }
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
const SNAP_SALT = 41_000;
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
  private readonly texels = new Float32Array(ROCK_FORM_TEXELS * 4);
  private readonly forms: (RockForm | undefined)[] = new Array(FORM_SLOTS);
  private readonly keys = new Float64Array(FORM_SLOTS).fill(-1);
  private readonly used = new Float64Array(FORM_SLOTS);
  private readonly slotOf = new Map<number, number>();
  private readonly changes = new Float64Array(FORM_SLOTS);
  private clock = 0;
  private warmed = 0;
  version = 0;

  /**
   * The row of a rock's form. `struck` is the rock-local direction (radians) of
   * its first blow, where the first chunk leaves.
   */
  rock(seed: number, mineral: number, stage: number, struck: number): number {
    const step = stage === 0 ? 0 : Math.round((struck / TAU) * STRUCK_STEPS) & (STRUCK_STEPS - 1);
    return this.slot(((seed * 8 + mineral) * 4 + stage) * STRUCK_STEPS + step, () => {
      const intact = cutIntact(seed, mineral);
      if (stage === 0) {
        return intact;
      }
      const from = (step / STRUCK_STEPS) * TAU;
      const worn = mineral === ROCK_MINERAL.crystal ? snapped(intact, seed, stage, from) : intact;
      return bitten(worn, seed, stage, from);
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
      return fitted(form, outlineReach(form, FILL_RAYS).far);
    });
  }

  /**
   * Cut one more splinter shape, so a mineral's first break need not cut them all: once a frame.
   * A meteor bursts into fire, never into splinters.
   */
  warmShard(): void {
    if (this.warmed < ROCK_SHARD_VARIANTS * ROCK_MINERAL.slag) {
      this.shard(Math.floor(this.warmed / ROCK_SHARD_VARIANTS), this.warmed % ROCK_SHARD_VARIANTS);
      this.warmed += 1;
    }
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

  /** The texture row the shader reads form `slot` from, good until the next call. */
  row(slot: number): Float32Array {
    const form = this.form(slot);
    this.texels.fill(0);
    this.texels.set(form.planes);
    writeLists(form, this.texels, MAX_PLANES * 4);
    return this.texels;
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

/** One plane's share of a rock: every piece of it, lit as one flat face from its middle. */
export interface RockFacet extends Pick<RockFace, 'plane' | 'gx' | 'gy' | 'c' | 'tag'> {
  readonly pieces: readonly RockFace[];
  /** Rock-local middle. */
  readonly x: number;
  readonly y: number;
}

/** What the Canvas twin draws of a form: its facets, and its silhouette as corners in turn round the centre. */
export interface RockDrawing {
  readonly facets: readonly RockFacet[];
  readonly outline: readonly number[];
}

const drawings = new WeakMap<RockForm, RockDrawing>();
/** The surface is this close to the floor along the silhouette, in rock radii. */
const FOOT_HEIGHT = 1e-3;

export function rockDrawing(form: RockForm): RockDrawing {
  const cached = drawings.get(form);
  if (cached) {
    return cached;
  }
  const byPlane = Map.groupBy(rockFaces(form), (face) => face.plane);
  const facets: RockFacet[] = [];
  const rim: { angle: number; ax: number; ay: number; bx: number; by: number }[] = [];
  for (const pieces of byPlane.values()) {
    let x = 0;
    let y = 0;
    let area = 0;
    for (const { points } of pieces) {
      for (let k = 0; k < points.length; k += 2) {
        const ax = points[k] as number;
        const ay = points[k + 1] as number;
        const bx = points[(k + 2) % points.length] as number;
        const by = points[(k + 3) % points.length] as number;
        const cross = ax * by - bx * ay;
        x += (ax + bx) * cross;
        y += (ay + by) * cross;
        area += cross;
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        if (sampleRock(form, mx, my, sampled).height < FOOT_HEIGHT) {
          rim.push({ angle: Math.atan2(my, mx), ax, ay, bx, by });
        }
      }
    }
    const { plane, gx, gy, c, tag } = pieces[0] as RockFace;
    facets.push({ plane, gx, gy, c, tag, pieces, x: x / (3 * area), y: y / (3 * area) });
  }
  // Every notch opens outward, so the silhouette's edges follow one another by angle.
  rim.sort((a, b) => a.angle - b.angle);
  const drawing = { facets, outline: rim.flatMap(({ ax, ay, bx, by }) => [ax, ay, bx, by]) };
  drawings.set(form, drawing);
  return drawing;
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
  int group; // which block or notch it belongs to
  int kind;  // 0 hull, 1 crown, 2 notch
};
vec4 rockPlane(int row, int i) {
  return texelFetch(u_forms, ivec2(i, row), 0);
}
float rockPlaneAt(vec4 plane, vec2 p) {
  return dot(plane.xy, p) + plane.z;
}
// The first texel of the list of planes near p.
int rockList(vec2 p) {
  ivec2 cell = clamp(ivec2((p + ${glslFloat(GRID_REACH)}) * ${glslFloat(GRID / (2 * GRID_REACH))}), 0, ${GRID - 1});
  return ${MAX_PLANES} + (cell.y * ${GRID} + cell.x) * ${LIST_TEXELS};
}
int rockEntry(uvec4 words, int k) {
  return int((words[(k >> 2) & 3] >> uint(6 * (k & 3))) & 63u);
}
RockHit rockShape(int row, vec2 p) {
  RockHit hit = RockHit(vec4(0.0), 1e6, 1e6, -1, 0, 0);
  RockHit top = RockHit(vec4(0.0), -1e6, -1e6, -1, 0, 1);
  RockHit low = RockHit(vec4(0.0), 1e6, 1e6, -1, 0, 1);
  vec4 wall = vec4(0.0);
  int kind = 0;
  int group = 0;
  bool paired = false;
  int list = rockList(p);
  uvec4 words = uvec4(0u);
  for (int k = 0; k < ${LIST_ENTRIES}; k++) {
    if ((k & 15) == 0) { words = uvec4(rockPlane(row, list + (k >> 4))); }
    int i = rockEntry(words, k);
    if (i == ${END_MARK}) { break; }
    if (i >= ${NOTCH_MARK}) {
      // A block ends: the crown is the highest of them, each as high as its lowest plane.
      if (kind == 1) {
        float crownRim = max(top.rim, low.rim);
        if (low.height > top.height) { top = low; }
        top.rim = crownRim;
      }
      if (i == ${NOTCH_MARK}) {
        float rim = min(hit.rim, top.rim);
        if (top.height < hit.height) { hit = top; }
        hit.rim = rim;
        kind = 2;
      } else {
        kind = 1;
      }
      group++;
      low = RockHit(vec4(0.0), 1e6, 1e6, -1, group, 1);
      continue;
    }
    vec4 q = rockPlane(row, i);
    if (kind == 2) {
      if (!paired) { wall = q; paired = true; continue; }
      paired = false;
      float ha = rockPlaneAt(wall, p);
      float hb = rockPlaneAt(q, p);
      float h = max(ha, hb);
      hit.rim = min(hit.rim, h / length(q.xy));
      if (h < hit.height) { hit = RockHit(ha > hb ? wall : q, h, hit.rim, ha > hb ? i - 1 : i, group, 2); }
      group++;
      continue;
    }
    float h = rockPlaneAt(q, p);
    float rim = h / max(length(q.xy), 0.05);
    if (kind == 0) {
      hit.rim = min(hit.rim, rim);
      if (h < hit.height) { hit.plane = q; hit.height = h; hit.index = i; }
    } else {
      low.rim = min(low.rim, rim);
      if (h < low.height) { low.plane = q; low.height = h; low.index = i; }
    }
  }
  return hit;
}
float rockOutline(int row, vec2 p) {
  return rockShape(row, p).rim;
}`;

/** Expects `ROCK_FORM_GLSL` and a `void rockEdge(float, float, float, vec2)` before inclusion. */
export const ROCK_EDGE_GLSL = `
// One edge at most per entry, met in one place: a software renderer runs every copy of rockEdge.
void rockEdges(int row, vec2 p, RockHit hit) {
  vec4 low = vec4(0.0);
  float lowH = 1e6;
  vec4 top = vec4(0.0);
  float topH = -1e6;
  vec4 wall = vec4(0.0);
  int kind = 0;
  int group = 0;
  bool paired = false;
  int list = rockList(p);
  uvec4 words = uvec4(0u);
  for (int k = 0; k < ${LIST_ENTRIES}; k++) {
    if ((k & 15) == 0) { words = uvec4(rockPlane(row, list + (k >> 4))); }
    int i = rockEntry(words, k);
    if (i == ${END_MARK}) { break; }
    vec4 other = vec4(0.0);
    float h = 0.0;
    float valley = -1.0; // under zero: nothing meets here
    if (i >= ${NOTCH_MARK}) {
      // Another block: a valley where two of them meet, a ridge against hull and notch.
      if (kind == 1 && lowH < 1e5) {
        if (hit.kind == 1) { other = low; h = lowH; valley = 1.0; }
        else if (lowH > topH) { top = low; topH = lowH; }
      }
      lowH = 1e6;
      kind = i == ${NOTCH_MARK} ? 2 : 1;
      if (kind == 2 && topH > -1e5) { other = top; h = topH; valley = 0.0; }
      group++;
    } else {
      vec4 q = rockPlane(row, i);
      h = rockPlaneAt(q, p);
      if (kind == 2) {
        if (paired) {
          // Its own other wall lies across the bottom of the notch.
          bool own = hit.kind == 2 && hit.group == group;
          float hw = rockPlaneAt(wall, p);
          bool first = own ? hit.index == i : hw > h;
          other = first ? wall : q;
          h = first ? hw : h;
          valley = own ? 1.0 : 0.0;
          group++;
        }
        wall = q;
        paired = !paired;
      } else if (i != hit.index) {
        other = q;
        if (kind == 0 || (hit.kind == 1 && hit.group == group)) { valley = 0.0; }
        else if (h < lowH) { low = q; lowH = h; }
      }
    }
    if (valley >= 0.0) {
      rockEdge(abs(h - hit.height) / max(length(other.xy - hit.plane.xy), 0.02),
               fract((hit.plane.w + other.w) * 7.31 + hit.plane.w * other.w * 53.7), valley, other.xy);
    }
  }
}`;
