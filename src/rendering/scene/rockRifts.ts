/**
 * How a hurt rock comes apart. A few flat fractures stand on the line through the
 * side it was first struck and its middle, like the cuts between the segments of
 * an orange, so the fissures they open run out from that spot, jagged, over the
 * rock to its far side and part it into slabs. A fissure is a real cut: it has two
 * walls that close toward its bottom, which slide past each other as the rock
 * rolls, and at the outline the floor shows through it. They open one after
 * another, widest near the blow, so most of a rock's surface stays whole; the last of
 * its health sets the slabs leaning apart, and it breaks into those slabs.
 *
 * `ROCK_RIFT_GLSL` finds them at each pixel of the WebGL2 rock shader. The Canvas
 * 2D twin strokes the same lines (`rockRiftLines`), and a break throws its big
 * pieces the way the slabs lie (`rockSlabs`).
 */

import { rockHash, type Vec3 } from './rockBodies';
import { glslFloat } from './shading';

const TAU = Math.PI * 2;

const RIFT = {
  /**
   * Where round the struck side each fissure sets out, as shares of a turn, and how far that strays.
   * A rock's axis leans about a sixth of a turn away from the eye, so a blow in the plane of the
   * floor lands with one of two lines uppermost, that far either side of the axis (0.75): there run
   * the two that open first. The last splits its back.
   */
  ways: [0.25, 0.575, 0.75, 0.925],
  stray: 0.03,
  /** Damage each starts to open at, and its width against the first. */
  from: [0.45, 0.05, 0.2, 0.08],
  width: [0.7, 1, 0.8, 1],
  /** How far their common line leans from the blow and lies off the middle. */
  lean: 0.24,
  off: 0.1,
  /** Half width when they first show and when the rock is all but gone (radii). */
  least: 0.03,
  most: 0.095,
  /** How much wider still in the last stage. */
  gape: 0.2,
  /** How far one has run (along the surface, the far side being 2) at full damage, and its tapering end. */
  reach: 2.9,
  haste: 0.45,
  tip: 0.7,
  /** Its walls close by this much for each radius down. */
  closes: 0.24,
  /** Its line breaks every so far along, thrown this far aside: big jogs with small ones on them. */
  jogs: [
    { every: 0.21, aside: 0.085 },
    { every: 0.067, aside: 0.022 },
  ],
  /** Twigs: one leaves the line in every stretch this long, this far aside for each radius on, and is this long and thick. */
  twig: { every: 0.5, aside: 0.8, runs: 0.46, thick: 0.62 },
  /** Its width swells and pinches along the way between these shares, `swells` times a radius. */
  pinch: [0.3, 1.5],
  swells: 4.2,
  /** How far a slab leans once its fissures are open, and from what damage to what. */
  tilt: 0.3,
  tiltFrom: 0.55,
  tiltFull: 0.88,
} as const;
/**
 * How a hurt rock's skin is worn, as a share of its damage: whole within `reach` of a fissure and
 * `wound` of the blow, `least` away from them (radii).
 */
export const RIFT_WEAR = { reach: 0.18, wound: 0.42, least: 0.1 } as const;
/** Salt of the side a rock no blow has reached parts from. */
const FAULT_SALT = 190;
const SALT = {
  way: 51_000,
  lean: 51_010,
  off: 51_013,
  jog: 52_000,
  slab: 51_020,
  twig: 53_000,
} as const;
const COUNT = RIFT.ways.length;

/** Body direction damage spreads from: the first blow's, or a seeded one. */
export function rockFault(seed: number, struck: Readonly<Vec3> | undefined): Readonly<Vec3> {
  if (struck) {
    return struck;
  }
  const angle = rockHash(seed, FAULT_SALT) * TAU;
  return [Math.cos(angle), Math.sin(angle), 0];
}

interface RiftFrame {
  /** From the struck side through the rock, and the two axes across it. */
  axis: Vec3;
  u: Vec3;
  v: Vec3;
  offU: number;
  offV: number;
  angles: number[];
}

function riftFrame(seed: number, struck: Readonly<Vec3>): RiftFrame {
  const lean = [0, 1, 2].map(
    (k) => (struck[k] as number) + RIFT.lean * (rockHash(seed, SALT.lean + k) - 0.5)
  );
  const length = Math.hypot(...lean);
  const [x, y, z] = lean.map((c) => c / length) as Vec3;
  // Square to the axis, off whichever of z and x it lies farther from.
  const [ux, uy, uz] = Math.abs(z) < 0.8 ? [y, -x, 0] : [0, z, -y];
  const flat = Math.hypot(ux, uy, uz);
  const u: Vec3 = [ux / flat, uy / flat, uz / flat];
  return {
    axis: [x, y, z],
    u,
    v: [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]],
    offU: RIFT.off * (rockHash(seed, SALT.off) - 0.5) * 2,
    offV: RIFT.off * (rockHash(seed, SALT.off + 1) - 0.5) * 2,
    angles: RIFT.ways.map(
      (way, k) => TAU * (way + RIFT.stray * (rockHash(seed, SALT.way + k) - 0.5) * 2)
    ),
  };
}

/** How worn the skin is at body point `at`, off any fissure. */
export function rockWearAt(fault: Readonly<Vec3>, at: Readonly<Vec3>, damage: number): number {
  const out = Math.hypot(...at) || 1;
  const facing = (at[0] * fault[0] + at[1] * fault[1] + at[2] * fault[2]) / out;
  const wound = Math.exp((2 * facing - 2) / RIFT_WEAR.wound ** 2);
  return damage * (RIFT_WEAR.least + (1 - RIFT_WEAR.least) * wound);
}

/** The slabs a rock first struck at `struck` parts into: which way each lies from its middle, and its share of the rock. */
export function rockSlabs(seed: number, struck: Readonly<Vec3>): { way: Vec3; share: number }[] {
  const { axis, u, v, angles } = riftFrame(seed, struck);
  return angles.map((from, k) => {
    const to = k + 1 < COUNT ? (angles[k + 1] as number) : (angles[0] as number) + TAU;
    const middle = (from + to) / 2;
    const deep = (rockHash(seed, SALT.slab + k) - 0.5) * 0.8;
    return {
      way: [0, 1, 2].map(
        (c) =>
          (u[c] as number) * Math.cos(middle) +
          (v[c] as number) * Math.sin(middle) +
          (axis[c] as number) * deep
      ) as Vec3,
      share: (to - from) / TAU,
    };
  });
}

function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** How far aside fissure `k` runs, `along` the surface from the blow. */
function jogAt(seed: number, k: number, along: number): number {
  let aside = 0;
  for (const [i, jog] of RIFT.jogs.entries()) {
    const at = along / jog.every;
    const knot = Math.floor(at);
    const salt = SALT.jog + k * 256 + i * 128 + knot;
    const from = rockHash(seed, salt);
    aside += (from + (rockHash(seed, salt + 1) - from) * (at - knot) - 0.5) * 2 * jog.aside;
  }
  return aside * smooth(0, 0.3, along);
}

/** Half the width of fissure `k` at `along`, in radii, at 0..1 `damage`; 0 where it has not come. */
function halfWidth(k: number, along: number, damage: number): number {
  const from = RIFT.from[k] as number;
  if (damage <= from) {
    return 0;
  }
  const reach = RIFT.reach * ((damage - from) / (1 - from)) ** RIFT.haste;
  const wide = RIFT.least + (RIFT.most - RIFT.least) * Math.min(1, damage / 0.9);
  return (RIFT.width[k] as number) * wide * smooth(0, RIFT.tip, reach - along);
}

/** One stretch of a fissure on the unit ball: where it starts and ends (body axes) and half its width. */
interface RiftLine {
  a: Vec3;
  b: Vec3;
  half: number;
}

/** The fissures of a rock at 0..1 `damage` as short straight lines over a ball of radius `surface`. */
export function rockRiftLines(
  seed: number,
  struck: Readonly<Vec3>,
  damage: number,
  surface: number
): RiftLine[] {
  const { axis, u, v, offU, offV, angles } = riftFrame(seed, struck);
  const lines: RiftLine[] = [];
  const step = RIFT.jogs[1].every;
  for (const [k, angle] of angles.entries()) {
    const at = (along: number): Vec3 => {
      // `along` is the chord from the pole of the ball the blow landed on.
      const z = 1 - (along * along) / 2;
      const flat = Math.sqrt(Math.max(0, 1 - z * z));
      const aside = -jogAt(seed, k, along);
      const x = offU + Math.cos(angle) * flat - Math.sin(angle) * aside;
      const y = offV + Math.sin(angle) * flat + Math.cos(angle) * aside;
      const way = [0, 1, 2].map(
        (c) => (u[c] as number) * x + (v[c] as number) * y + (axis[c] as number) * z
      );
      const length = Math.hypot(...way);
      return way.map((c) => (c / length) * surface) as Vec3;
    };
    let from = at(0);
    for (let along = 0; along < 2 - step; along += step) {
      const half = halfWidth(k, along + step / 2, damage);
      if (half <= 0) {
        break;
      }
      const to = at(along + step);
      lines.push({ a: from, b: to, half });
      from = to;
    }
  }
  return lines;
}

const f = glslFloat;

/**
 * Expects `rockHash`, `g_view` and `rockNoise`. `rockRift` is what the fissures do at body point
 * `at` of a rock's surface; `rockSlabLean` how far the slab that point is on leans, in view axes.
 */
export const ROCK_RIFT_GLSL = `
struct RockRift {
  float gap;   // how far inside a fissure the point lies; under zero, how far off its lip
  float open;  // 0..1: how far the nearest one has got here, tapering out at its end
  float thick;  // half its width here
  float deep;  // how far down it the eye sees before a wall stops it
  vec3 wall;   // the way that wall faces, body axes
  vec3 lip;    // the way back into the fissure from the point, body axes
  float along; // how far over the surface from the blow
  int slab;
};
vec3 rockFault(uint seed, vec3 struck) {
  if (dot(struck, struck) > 0.0) { return struck; }
  float angle = rockHash(seed, ${FAULT_SALT}u) * 6.28318530718;
  return vec3(cos(angle), sin(angle), 0.0);
}
float rockJog(uint seed, int k, float along) {
  float aside = 0.0;
${RIFT.jogs
  .map(
    ({ every, aside }, i) => `  {
    float at = along * ${f(1 / every)};
    float knot = floor(at);
    uint salt = uint(${SALT.jog + i * 128} + k * 256 + int(knot));
    aside += (mix(rockHash(seed, salt), rockHash(seed, salt + 1u), at - knot) - 0.5) * ${f(2 * aside)};
  }`
  )
  .join('\n')}
  return aside * smoothstep(0.0, 0.3, along);
}
RockRift rockRift(vec3 at, uint seed, float damage, float failing, vec3 struck) {
  const float FROM[${COUNT}] = float[${COUNT}](${RIFT.from.map(f).join(', ')});
  const float WIDTH[${COUNT}] = float[${COUNT}](${RIFT.width.map(f).join(', ')});
  const float WAYS[${COUNT}] = float[${COUNT}](${RIFT.ways.map(f).join(', ')});
  RockRift rift = RockRift(-1e3, 0.0, 0.0, 0.0, vec3(0.0, 0.0, 1.0), vec3(0.0), 0.0, 0);
  vec3 axis = normalize(rockFault(seed, struck) + ${f(RIFT.lean)} * (vec3(rockHash(seed, ${SALT.lean}u), rockHash(seed, ${SALT.lean + 1}u), rockHash(seed, ${SALT.lean + 2}u)) - 0.5));
  vec3 u = normalize(abs(axis.z) < 0.8 ? vec3(axis.y, -axis.x, 0.0) : vec3(0.0, axis.z, -axis.y));
  vec3 v = cross(axis, u);
  vec2 flat2 = vec2(dot(at, u), dot(at, v)) - ${f(RIFT.off * 2)} * (vec2(rockHash(seed, ${SALT.off}u), rockHash(seed, ${SALT.off + 1}u)) - 0.5);
  vec2 seen = vec2(dot(g_view, u), dot(g_view, v));
  float along = sqrt(max(0.0, 2.0 - 2.0 * dot(at, axis) / max(length(at), 1e-3)));
  rift.along = along;
  float wide = mix(${f(RIFT.least)}, ${f(RIFT.most)}, min(1.0, damage / 0.9)) * (1.0 + ${f(RIFT.gape)} * failing);
  bool first = false;
  bool before = false;
  // Which slab a point lies on shows only once they lean.
  bool leaning = damage > ${f(RIFT.tiltFrom)};
  for (int k = 0; k < ${COUNT}; k++) {
    if (!leaning && damage <= FROM[k]) { continue; }
    float way = 6.28318530718 * (WAYS[k] + ${f(RIFT.stray * 2)} * (rockHash(seed, uint(${SALT.way} + k)) - 0.5));
    vec2 d = vec2(cos(way), sin(way));
    vec2 across = vec2(-d.y, d.x);
    float aside = dot(flat2, across) + rockJog(seed, k, along);
    bool past = aside > 0.0;
    if (k == 0) { first = past; } else if (before && !past) { rift.slab = k; }
    before = past;
    if (k == ${COUNT - 1} && past && !first) { rift.slab = 0; }
    if (damage <= FROM[k]) { continue; }
    float reach = ${f(RIFT.reach)} * pow((damage - FROM[k]) / (1.0 - FROM[k]), ${f(RIFT.haste)});
    float open = smoothstep(0.0, ${f(RIFT.tip)}, reach - along);
    if (open <= 0.0) { continue; }
    float ragged = mix(${f(RIFT.pinch[0])}, ${f(RIFT.pinch[1])}, rockNoise(vec2(along * ${f(RIFT.swells)}, float(k) * 7.0 + 3.0), seed + 301u));
    float thick = WIDTH[k] * wide * open * ragged * (1.0 - 0.2 * along);
    bool ahead = dot(flat2, d) > 0.0;
    float off = ahead ? abs(aside) : length(flat2);
    // Twigs split off it, one side or the other, and thin out to nothing.
    float stretch = floor(along * ${f(1 / RIFT.twig.every)});
    uint twig = uint(${SALT.twig} + k * 64 + int(stretch) * 2);
    float run = along - (stretch + 0.3 * rockHash(seed, twig)) * ${f(RIFT.twig.every)};
    if (ahead && run > 0.0 && run < ${f(RIFT.twig.runs)}) {
      float side = rockHash(seed, twig + 1u) < 0.5 ? -1.0 : 1.0;
      float bent = aside - side * ${f(RIFT.twig.aside)} * run * (1.0 - 0.5 * run);
      float slim = WIDTH[k] * wide * open * ${f(RIFT.twig.thick)} * (1.0 - run * ${f(1 / RIFT.twig.runs)});
      if (slim - abs(bent) > thick - off) { thick = slim; off = abs(bent); aside = bent; }
    }
    float gap = thick - off;
    if (gap <= rift.gap) { continue; }
    rift.gap = gap;
    rift.open = open;
    rift.thick = thick;
    vec3 square = u * across.x + v * across.y;
    rift.lip = square * (past ? -1.0 : 1.0);
    // The eye slides across the cut as it goes down it, till it meets the nearer of its two walls:
    // the one ahead of its slide, or the one behind where that closes in faster than the eye leaves it.
    float slide = dot(seen, across);
    float left = (thick + aside) / max(${f(RIFT.closes)} + slide, 1e-3);
    float right = (thick - aside) / max(${f(RIFT.closes)} - slide, 1e-3);
    rift.deep = max(0.0, min(left, right));
    rift.wall = square * (left < right ? 1.0 : -1.0);
  }
  return rift;
}
vec3 rockSlabLean(uint seed, int slab, float damage) {
  uint salt = uint(${SALT.slab + 8} + slab * 2);
  return vec3(vec2(rockHash(seed, salt), rockHash(seed, salt + 1u)) * 2.0 - 1.0, 0.0) * ${f(RIFT.tilt)} * smoothstep(${f(RIFT.tiltFrom)}, ${f(RIFT.tiltFull)}, damage);
}`;
