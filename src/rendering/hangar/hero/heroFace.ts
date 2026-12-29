/**
 * The person behind a pilot's smoked visor. No mesh: where a ray goes in through the visor, this
 * walks it to a small solid face (brow, nose, cheekbones, eyes that blink and look about, in a flight
 * cap with a mic) and lights that from below by the panel, so most of it stays in shade.
 *
 * Measured from the helmet's middle in its own frame, x ahead, y to the left, z up, `UNIT` to one.
 * `FACE_GLSL` is the twin of `faceBehind`.
 */

import { glslFloat as g, glslVec3, type Rgb } from '../../scene/shading';
import { C, smooth } from './heroNoise';
import type { Vec3 } from './solid';

/** The helmet's middle in the seat, `HELMET` in crew.py, and the size one of the face's units is there. */
const HELMET: Vec3 = [0.046, 0, 0.158];
const UNIT = 0.034;

const STEPS = 18;
const FAR = 2;
/** The eye: how far off the middle, how big the ball and the lid that slides over it, and how far up it opens. */
const EYE = { at: [0.5, 0.225, 0.02] as Vec3, ball: 0.15, lid: 0.168, open: 0.042, iris: 0.082 };
/** The flight cap: what of the face it leaves bare, across and up, and how thick it is. */
const CAP = { across: 0.42, up: 0.56, low: -0.1, thick: 0.05 };
/** The panel's light on it, from ahead and well below; and the last of the light through the canopy. */
const FROM_PANEL: Vec3 = [0.55, 0.12, -0.826];
const FROM_SKY: Vec3 = [0.35, -0.55, 0.758];
const LOOK = {
  skin: [0.5, 0.25, 0.155] as Rgb,
  lips: [0.36, 0.13, 0.1] as Rgb,
  cap: [0.05, 0.055, 0.066] as Rgb,
  brow: [0.06, 0.035, 0.025] as Rgb,
  white: [0.23, 0.22, 0.21] as Rgb,
  iris: [0.03, 0.022, 0.018] as Rgb,
  sky: [0.1, 0.14, 0.2] as Rgb,
  /** How bright the panel lights it through the smoke. */
  panel: 1.5,
  glint: 1.6,
};
/** How white the panel's light is by the time it is through the smoke. */
const PALE = 0.62;
/** The eyebrows, over each eye: how far up, how deep, and how far out they run. */
const HAIR = { up: 0.205, bend: 1.7, deep: 0.03, from: 0.07, to: 0.37 };

function blob(x: number, y: number, z: number, at: Vec3, r: Vec3): number {
  const far = Math.hypot((x - at[0]) / r[0], (y - at[1]) / r[1], (z - at[2]) / r[2]);
  return (far - 1) * Math.min(r[0], r[1], r[2]);
}

function rod(x: number, y: number, z: number, a: Vec3, b: Vec3, from: number, to: number): number {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [px, py, pz] = [x - a[0], y - a[1], z - a[2]];
  const t = Math.min(1, Math.max(0, (px * ux + py * uy + pz * uz) / (ux * ux + uy * uy + uz * uz)));
  return Math.hypot(px - ux * t, py - uy * t, pz - uz * t) - (from + (to - from) * t);
}

/** The nearer of two solids, run together over `k`. */
function joined(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Every solid of the head, by its joints: shared by the twins so they cannot part. */
const HEAD = {
  crown: [
    [0.02, 0, 0.12],
    [0.7, 0.55, 0.78],
  ],
  jaw: [
    [0.24, 0, -0.42],
    [0.44, 0.36, 0.42],
  ],
  brow: [
    [0.665, 0.03, 0.19],
    [0.52, 0.36, 0.17],
  ],
  nose: [
    [0.69, 0, 0.12],
    [0.865, 0, -0.19],
  ],
  wing: [
    [0.76, 0.07, -0.21],
    [0.055, 0.045, 0.045],
  ],
  cheek: [
    [0.44, 0.29, -0.15],
    [0.17, 0.15, 0.13],
  ],
  socket: [
    [0.8, 0.22, 0.02],
    [0.2, 0.17, 0.12],
  ],
  lips: [
    [0.665, 0, -0.43],
    [0.58, 0.14, -0.44],
  ],
  mic: [
    [0.3, 0.52, -0.34],
    [0.75, 0.2, -0.5],
  ],
} as const satisfies Readonly<Record<string, readonly [Vec3, Vec3]>>;

function bare(y: number, z: number): number {
  return smooth(0.9, 1.04, Math.hypot(y / CAP.across, (z - CAP.low) / CAP.up));
}

/** How far a point is from the skin, cap and mic, and from the eyes; `shut` is how far the lids are down. */
function headAt(x: number, side: number, z: number, shut: number, out: [number, number]): void {
  const y = Math.abs(side);
  let d = joined(
    blob(x, y, z, HEAD.crown[0], HEAD.crown[1]),
    blob(x, y, z, HEAD.jaw[0], HEAD.jaw[1]),
    0.16
  );
  d = joined(d, blob(x, y, z, HEAD.cheek[0], HEAD.cheek[1]), 0.14);
  d = joined(d, rod(x, y, z, HEAD.brow[0], HEAD.brow[1], 0.075, 0.05), 0.12);
  d = -joined(-d, blob(x, y, z, HEAD.socket[0], HEAD.socket[1]), 0.07);
  d = joined(d, rod(x, y, z, HEAD.nose[0], HEAD.nose[1], 0.04, 0.075), 0.07);
  d = joined(d, blob(x, y, z, HEAD.wing[0], HEAD.wing[1]), 0.05);
  d = joined(d, rod(x, y, z, HEAD.lips[0], HEAD.lips[1], 0.05, 0.025), 0.04);
  const [ex, ey, ez] = EYE.at;
  const eye = Math.hypot(x - ex, y - ey, z - ez);
  const over = Math.max(eye - EYE.lid, ez + EYE.open * (1 - 2.4 * shut) - z);
  const under = Math.max(eye - EYE.lid, z - ez + EYE.open * 1.1);
  d = joined(d, Math.min(over, under), 0.02);
  d -= CAP.thick * bare(y, z);
  out[0] = Math.min(d, rod(x, side, z, HEAD.mic[0], HEAD.mic[1], 0.022, 0.03));
  out[1] = eye - EYE.ball;
}

/** How far down the lids of the pilot `who` are at a moment, and which way the eyes look: left, up. */
function eyesAt(seconds: number, who: number): readonly [number, number, number] {
  const beat = seconds * 0.31 + who;
  const into = (beat - Math.floor(beat)) / 0.31;
  const dart = Math.floor(seconds * 0.9 + who * 3);
  return [
    1 - smooth(0.03, 0.1, Math.abs(into - 0.12)),
    0.05 * Math.sin(dart * 2.4 + who),
    -0.02 + 0.025 * Math.sin(dart * 4.1),
  ];
}

const near: [number, number] = [0, 0];

/**
 * The visor's mirror is graded: this much of it is left at a height, full under the chin and clear by
 * the nose. Over bare skin it is clear all the way down, so the panel never lies across a mouth.
 */
const GRADED = { from: -0.5, to: -0.1, left: 0.14, skin: 0.015 };

/**
 * The face seen through the visor at `at` along `way`, both in the seat's own space before the head
 * turns. `light` is how bright the panel burns, and `identity` its color. Returns how much of the
 * visor's mirror lies over it.
 */
export function faceBehind(
  at: Vec3,
  way: Vec3,
  light: { readonly level: number; readonly seconds: number },
  who: number,
  identity: Readonly<Rgb>,
  out: Rgb
): number {
  out.fill(0);
  const long = Math.hypot(way[0], way[1], way[2]);
  const [dx, dy, dz] = [way[0] / long, way[1] / long, way[2] / long];
  const [shut, left, up] = eyesAt(light.seconds, who);
  let [x, y, z] = [
    (at[0] - HELMET[0]) / UNIT,
    (at[1] - HELMET[1]) / UNIT,
    (at[2] - HELMET[2]) / UNIT,
  ];
  const mirrored = 1 - (1 - GRADED.left) * smooth(GRADED.from, GRADED.to, z);
  let gone = 0;
  let step = 1;
  for (let k = 0; k < STEPS && step > 0.004 && gone < FAR; k++) {
    headAt(x, y, z, shut, near);
    step = Math.min(near[0], near[1]);
    x += dx * step;
    y += dy * step;
    z += dz * step;
    gone += step;
  }
  if (step > 0.03) {
    return mirrored;
  }
  headAt(x, y, z, shut, near);
  const eye = near[1] < near[0];
  const here = Math.min(near[0], near[1]);
  const slope = (ex: number, ey: number, ez: number): number => {
    headAt(x + ex, y + ey, z + ez, shut, near);
    return Math.min(near[0], near[1]) - here;
  };
  const e = 0.012;
  let [nx, ny, nz] = [slope(e, 0, 0), slope(0, e, 0), slope(0, 0, e)];
  const n = Math.max(1e-6, Math.hypot(nx, ny, nz));
  [nx, ny, nz] = [nx / n, ny / n, nz / n];
  const open = (to: Vec3, far: number): number =>
    Math.min(1, Math.max(0, (slope(to[0] * far, to[1] * far, to[2] * far) + here) / far));
  const below =
    Math.max(0, nx * FROM_PANEL[0] + ny * FROM_PANEL[1] + nz * FROM_PANEL[2]) *
    open(FROM_PANEL, 0.14);
  const above = Math.max(0, nx * FROM_SKY[0] + ny * FROM_SKY[1] + nz * FROM_SKY[2]);
  const edge = (1 - Math.abs(nx * dx + ny * dy + nz * dz)) ** 3;
  const covered = bare(Math.abs(y), z);
  const seen = Math.hypot(
    y - Math.sign(y) * EYE.at[1] - left * EYE.ball * 4,
    z - EYE.at[2] - up * 4 * EYE.ball
  );
  const iris = 1 - smooth(EYE.iris * 0.85, EYE.iris, seen);
  const lip =
    (1 - smooth(0.05, 0.075, Math.abs(z + 0.435))) * (1 - smooth(0.12, 0.17, Math.abs(y)));
  // Thick by the nose, thinning as it arches out over the eye.
  const run = (Math.abs(y) - HAIR.from) / (HAIR.to - HAIR.from);
  const arch = z - HAIR.up + HAIR.bend * (Math.abs(y) - 0.2) ** 2;
  const hair =
    (1 - smooth(0.5, 1.3, Math.abs(arch) / (HAIR.deep * (1.15 - 0.75 * run)))) *
    smooth(0, 0.14, run) *
    (1 - smooth(0.8, 1, run));
  // The upper lid shades the ball under it.
  const shaded = 1 - 0.75 * smooth(-0.035, EYE.open, z - EYE.at[2]);
  const gloss = eye
    ? Math.max(0, nx * FROM_PANEL[0] + ny * FROM_PANEL[1] + (nz + 0.3) * -0.35) ** 40
    : 0;
  for (const c of C) {
    const plain = LOOK.skin[c] + (LOOK.lips[c] - LOOK.skin[c]) * lip;
    const flesh = plain + (LOOK.brow[c] - plain) * hair;
    const base = eye
      ? (LOOK.white[c] + (LOOK.iris[c] - LOOK.white[c]) * iris) * shaded
      : flesh + (LOOK.cap[c] - flesh) * covered;
    const panel = (PALE + (1 - PALE) * identity[c]) * LOOK.panel * light.level;
    out[c] =
      base * (panel * (below + 0.05) + LOOK.sky[c] * (above + edge)) + gloss * LOOK.glint * panel;
  }
  return mirrored * (GRADED.skin + (1 - GRADED.skin) * covered);
}

const pair = ([a, b]: readonly [Vec3, Vec3]): string => `${v(a)}, ${v(b)}`;
const v = (a: Vec3): string => `vec3(${a.map(g).join(', ')})`;

/** GLSL twin of `faceBehind`. */
export const FACE_GLSL = `
float blob(vec3 q, vec3 at, vec3 r) {
  return (length((q - at) / r) - 1.0) * min(r.x, min(r.y, r.z));
}
float rod(vec3 q, vec3 a, vec3 b, float from, float to) {
  vec3 u = b - a;
  float t = clamp(dot(q - a, u) / dot(u, u), 0.0, 1.0);
  return length(q - a - u * t) - mix(from, to, t);
}
float joined(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
float capped(vec2 yz) {
  return smoothstep(0.9, 1.04, length(vec2(yz.x / ${g(CAP.across)}, (yz.y - ${g(CAP.low)}) / ${g(CAP.up)})));
}
vec2 headAt(vec3 at, float shut) {
  vec3 q = vec3(at.x, abs(at.y), at.z);
  float d = joined(blob(q, ${pair(HEAD.crown)}), blob(q, ${pair(HEAD.jaw)}), 0.16);
  d = joined(d, blob(q, ${pair(HEAD.cheek)}), 0.14);
  d = joined(d, rod(q, ${pair(HEAD.brow)}, 0.075, 0.05), 0.12);
  d = -joined(-d, blob(q, ${pair(HEAD.socket)}), 0.07);
  d = joined(d, rod(q, ${pair(HEAD.nose)}, 0.04, 0.075), 0.07);
  d = joined(d, blob(q, ${pair(HEAD.wing)}), 0.05);
  d = joined(d, rod(q, ${pair(HEAD.lips)}, 0.05, 0.025), 0.04);
  float eye = length(q - ${v(EYE.at)});
  float over = max(eye - ${g(EYE.lid)}, ${g(EYE.at[2])} + ${g(EYE.open)} * (1.0 - 2.4 * shut) - q.z);
  float under = max(eye - ${g(EYE.lid)}, q.z - ${g(EYE.at[2])} + ${g(EYE.open * 1.1)});
  d = joined(d, min(over, under), 0.02) - ${g(CAP.thick)} * capped(q.yz);
  return vec2(min(d, rod(at, ${pair(HEAD.mic)}, 0.022, 0.03)), eye - ${g(EYE.ball)});
}
float headFar(vec3 q, float shut) {
  vec2 d = headAt(q, shut);
  return min(d.x, d.y);
}
/** Its light, and how much of the visor's mirror lies over it. */
vec4 faceBehind(vec3 at, vec3 way, vec3 cabin, float who, vec3 identity) {
  vec3 dir = normalize(way);
  vec3 q = (at - ${v(HELMET)}) / ${g(UNIT)};
  float mirrored = 1.0 - ${g(1 - GRADED.left)} * smoothstep(${g(GRADED.from)}, ${g(GRADED.to)}, q.z);
  float into = fract(cabin.y * 0.31 + who) / 0.31;
  float dart = floor(cabin.y * 0.9 + who * 3.0);
  float shut = 1.0 - smoothstep(0.03, 0.1, abs(into - 0.12));
  vec2 look = vec2(0.05 * sin(dart * 2.4 + who), -0.02 + 0.025 * sin(dart * 4.1));
  float gone = 0.0;
  float step_ = 1.0;
  for (int k = 0; k < ${STEPS} && step_ > 0.004 && gone < ${g(FAR)}; k++) {
    step_ = headFar(q, shut);
    q += dir * step_;
    gone += step_;
  }
  if (step_ > 0.03) return vec4(vec3(0.0), mirrored);
  vec2 d = headAt(q, shut);
  bool eye = d.y < d.x;
  float here = min(d.x, d.y);
  const vec2 e = vec2(0.012, 0.0);
  vec3 n = vec3(headFar(q + e.xyy, shut), headFar(q + e.yxy, shut), headFar(q + e.yyx, shut)) - here;
  n /= max(1e-6, length(n));
  const vec3 panelward = ${v(FROM_PANEL)};
  float below = max(0.0, dot(n, panelward)) * clamp(headFar(q + panelward * 0.14, shut) / 0.14, 0.0, 1.0);
  float above = max(0.0, dot(n, ${v(FROM_SKY)}));
  float edge = pow(1.0 - abs(dot(n, dir)), 3.0);
  float seen = length(vec2(q.y - sign(q.y) * ${g(EYE.at[1])}, q.z - ${g(EYE.at[2])}) - look * ${g(EYE.ball * 4)});
  float iris = 1.0 - smoothstep(${g(EYE.iris * 0.85)}, ${g(EYE.iris)}, seen);
  float lip = (1.0 - smoothstep(0.05, 0.075, abs(q.z + 0.435))) * (1.0 - smoothstep(0.12, 0.17, abs(q.y)));
  float run = (abs(q.y) - ${g(HAIR.from)}) / ${g(HAIR.to - HAIR.from)};
  float arch = q.z - ${g(HAIR.up)} + ${g(HAIR.bend)} * (abs(q.y) - 0.2) * (abs(q.y) - 0.2);
  float hair = (1.0 - smoothstep(0.5, 1.3, abs(arch) / (${g(HAIR.deep)} * (1.15 - 0.75 * run))))
    * smoothstep(0.0, 0.14, run) * (1.0 - smoothstep(0.8, 1.0, run));
  float shaded = 1.0 - 0.75 * smoothstep(-0.035, ${g(EYE.open)}, q.z - ${g(EYE.at[2])});
  float gloss = eye ? pow(max(0.0, dot(n.xy, panelward.xy) - (n.z + 0.3) * 0.35), 40.0) : 0.0;
  float covered = capped(vec2(abs(q.y), q.z));
  vec3 base = eye
    ? mix(${glslVec3(LOOK.white)}, ${glslVec3(LOOK.iris)}, iris) * shaded
    : mix(mix(mix(${glslVec3(LOOK.skin)}, ${glslVec3(LOOK.lips)}, lip), ${glslVec3(LOOK.brow)}, hair), ${glslVec3(LOOK.cap)}, covered);
  vec3 panel = mix(identity, vec3(1.0), ${g(PALE)}) * ${g(LOOK.panel)} * cabin.x;
  vec3 light = base * (panel * (below + 0.05) + ${glslVec3(LOOK.sky)} * (above + edge)) + gloss * ${g(LOOK.glint)} * panel;
  return vec4(light, mirrored * mix(${g(GRADED.skin)}, 1.0, covered));
}
`;
