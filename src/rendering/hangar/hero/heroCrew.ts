/**
 * The crew behind a hero ship's glass, and the light they sit in. The tub, the pilots and their
 * helmets are modelled in `scripts/models/hero/crew.py`; this turns the parts that move (a head, and
 * a throttle arm with its lever) about their joints, and draws what the cabin's screens show, on the
 * screens themselves and mirrored in the visors.
 *
 * A pilot is measured in its seat: x fore, y to its left, z up, the seat pan at the origin.
 * `SCREENS_GLSL` is the twin of `screenGlow` and `visorGlow`.
 */

import type { ShipKitId } from '../../../../shared-types';
import { glslFloat as g, type Rgb } from '../../scene/shading';
import { C, hash3, smooth, valueNoise } from './heroNoise';
import type { Vec3 } from './solid';

/** The parts of a pilot that move: the helmet, the throttle arm above and below its elbow, and the lever. */
export const LIMBS = ['head', 'reach', 'grip', 'lever'] as const;
export type CrewLimb = (typeof LIMBS)[number];

/** Where crew.py has them turn. */
const JOINTS = {
  neck: [0.03, 0, 0.121],
  shoulder: [0.02, 0.051, 0.1],
  elbow: [0.024, 0.072, 0.052],
  hand: [0.092, 0.058, 0.082],
  /** The lever's axle, under the top of its quadrant. */
  axle: [0.092, 0.058, 0.01],
} as const satisfies Readonly<Record<string, Vec3>>;

/** Each ship's seats: where a pilot sits, and whether as modelled (1) or mirrored (-1); `SCOUT_SEAT` and `HAULER_SEAT` in crew.py. */
export interface Seat {
  readonly at: Vec3;
  readonly side: 1 | -1;
}
export const SEATS: Readonly<Record<ShipKitId, readonly Seat[]>> = {
  scout: [{ at: [0.236, 0, 0.074], side: 1 }],
  hauler: [
    { at: [-0.112, 0.088, 0.088], side: -1 },
    { at: [-0.112, -0.088, 0.088], side: 1 },
  ],
};

/** What one pilot is doing. */
export interface PilotPose {
  /** The head's turn to the pilot's left, and down, in radians. */
  readonly aside: number;
  readonly down: number;
  /** The throttle: 0 drawn right back, 1 pushed home. */
  readonly throttle: number;
}

/** How far the hand moves the throttle, aft of where it is modelled and ahead of it. */
const THROTTLE = { back: -0.017, home: 0.024 } as const;

const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);

/** `a` after `b`, both column-major. */
export function compose(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += (a[k * 4 + r] as number) * (b[c * 4 + k] as number);
      }
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

/** The turn with `rows`, which takes `from` to `to`. */
function about(rows: readonly [Vec3, Vec3, Vec3], from: Vec3, to: Vec3): Float32Array {
  const out = Float32Array.from(IDENTITY);
  for (const r of C) {
    const row = rows[r];
    for (const c of C) {
      out[c * 4 + r] = row[c];
    }
    out[12 + r] = to[r] - (row[0] * from[0] + row[1] * from[1] + row[2] * from[2]);
  }
  return out;
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const reachOf = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** The shortest turn that lays direction `a` along `b`. */
function swing(a: Vec3, b: Vec3): [Vec3, Vec3, Vec3] {
  const [la, lb] = [reachOf(a), reachOf(b)];
  const c = dot(a, b) / (la * lb);
  const [x, y, z] = [
    (a[1] * b[2] - a[2] * b[1]) / (la * lb),
    (a[2] * b[0] - a[0] * b[2]) / (la * lb),
    (a[0] * b[1] - a[1] * b[0]) / (la * lb),
  ];
  const k = 1 / (1 + c);
  return [
    [c + x * x * k, x * y * k - z, x * z * k + y],
    [x * y * k + z, c + y * y * k, y * z * k - x],
    [x * z * k - y, y * z * k + x, c + z * z * k],
  ];
}

/** Each limb's turn from where it is modelled, in the seat's own space. */
function limbTurns({ aside, down, throttle }: PilotPose): Record<CrewLimb, Float32Array> {
  const { neck, shoulder, elbow, hand, axle } = JOINTS;
  const [ca, sa, cd, sd] = [Math.cos(aside), Math.sin(aside), Math.cos(down), Math.sin(down)];
  // Down about its own ears first, then aside about the neck.
  const head = about(
    [
      [ca * cd, -sa, ca * sd],
      [sa * cd, ca, sa * sd],
      [-sd, 0, cd],
    ],
    neck,
    neck
  );
  const run = THROTTLE.back + (THROTTLE.home - THROTTLE.back) * throttle;
  const lean = Math.asin(run / (hand[2] - axle[2]));
  const [cl, sl] = [Math.cos(lean), Math.sin(lean)];
  const lever: [Vec3, Vec3, Vec3] = [
    [cl, 0, sl],
    [0, 1, 0],
    [-sl, 0, cl],
  ];
  const held: Vec3 = [
    axle[0] + sl * (hand[2] - axle[2]),
    hand[1],
    axle[2] + cl * (hand[2] - axle[2]),
  ];
  // Two bones to the hand, the elbow kept on the side it is modelled on.
  const [upper, fore] = [reachOf(minus(elbow, shoulder)), reachOf(minus(hand, elbow))];
  const span = minus(held, shoulder);
  const far = Math.min(reachOf(span), (upper + fore) * 0.999);
  const along = (far * far + upper * upper - fore * fore) / (2 * far);
  const out = Math.sqrt(Math.max(0, upper * upper - along * along));
  const bone = minus(elbow, shoulder);
  const share = dot(bone, span) / dot(span, span);
  const off: Vec3 = [
    bone[0] - span[0] * share,
    bone[1] - span[1] * share,
    bone[2] - span[2] * share,
  ];
  const wide = out / reachOf(off);
  const bent: Vec3 = [
    shoulder[0] + (span[0] / far) * along + off[0] * wide,
    shoulder[1] + (span[1] / far) * along + off[1] * wide,
    shoulder[2] + (span[2] / far) * along + off[2] * wide,
  ];
  return {
    head,
    reach: about(swing(bone, minus(bent, shoulder)), shoulder, shoulder),
    grip: about(swing(minus(hand, elbow), minus(held, bent)), elbow, bent),
    lever: about(lever, axle, axle),
  };
}

/** A limb as posed: its turn within the ship's model, and that model's space taken into the pilot's seat. */
export interface PosedLimb {
  readonly turn: Float32Array;
  readonly toSeat: Float32Array;
}

/** Model space of a ship modelled `scale` times life size, taken into one of its seats. */
export function seatOf({ at, side }: Seat, scale: number): Float32Array {
  const back = Float32Array.from(IDENTITY);
  back.set([1 / scale, 0, 0, 0, 0, side / scale, 0, 0, 0, 0, 1 / scale, 0], 0);
  back.set([-at[0], -at[1] * side, -at[2]], 12);
  return back;
}

/** Every limb of the pilot in `seat` of a ship modelled `scale` times life size. */
export function posePilot(seat: Seat, scale: number, pose: PilotPose): Record<CrewLimb, PosedLimb> {
  const { at, side } = seat;
  const placed = Float32Array.from(IDENTITY);
  placed.set([scale, 0, 0, 0, 0, scale * side, 0, 0, 0, 0, scale, 0], 0);
  placed.set([at[0] * scale, at[1] * scale, at[2] * scale], 12);
  const back = seatOf(seat, scale);
  const turns = limbTurns(pose);
  const posed = (limb: CrewLimb): PosedLimb => {
    const toSeat = compose(turns[limb], back);
    return { turn: compose(placed, toSeat), toSeat };
  };
  return {
    head: posed('head'),
    reach: posed('reach'),
    grip: posed('grip'),
    lever: posed('lever'),
  };
}

/** The cabin's own light: how bright its screens burn, the clock they run on, and where along the glass a highlight slides (outside 0 to 1, nowhere). */
export interface CabinLight {
  readonly level: number;
  readonly seconds: number;
  readonly slide: number;
}
export const CABIN_IDLE: CabinLight = { level: 1, seconds: 0, slide: -1 };

/**
 * The main panel as a visor mirrors it: where its face stands before a seat, and how far it runs
 * across and up. About twice the size it is modelled at, so its pictures read on a helmet a few
 * dozen pixels wide.
 */
const PANEL = { x: 0.16, half: 0.11, low: 0.02, high: 0.15 } as const;
/** The side consoles' tops. */
const CONSOLE = {
  z: 0.035,
  inner: 0.042,
  outer: 0.078,
  from: -0.03,
  to: 0.17,
} as const;
/**
 * The three pictures a visor mirrors, port to starboard, by the tone their glass is modelled with:
 * drawn lines only, for a gauge of bars over a mouth reads as teeth.
 */
const PICTURES = [0.4, 0, 0.4] as const;
/** The visor and the panel's own light are brighter than the glass they are read on. */
const VISOR_GAIN = 3.2;
/** The glow over the consoles, as a visor mirrors it from its chin up. */
const UNDERGLOW = 0.02;

/** How lit a screen is at (`u`, `v`), each 0 to 1: `kind` picks a scope, bars, a contour chart or lines of text. */
function screenFigure(kind: number, u: number, v: number, seconds: number): number {
  if (kind < 0.12) {
    const [x, y] = [(u - 0.5) * 1.15, v - 0.5];
    const d = Math.hypot(x, y);
    const rings = 1 - smooth(0.05, 0.13, Math.abs(d * 7 - Math.floor(d * 7) - 0.5));
    const at = Math.atan2(y, x) / 6.2832 - seconds * 0.4;
    const swept = (at - Math.floor(at)) ** 5;
    const level = 1 - smooth(0.006, 0.02, Math.abs(y - x * 0.22 - 0.05));
    return (rings * 0.55 + swept * 0.9) * (1 - smooth(0.44, 0.47, d)) + level * 0.9;
  }
  if (kind < 0.3) {
    const bar = Math.floor(u * 9);
    const high =
      0.2 + 0.7 * valueNoise(bar * 7.3, seconds * 1.4, 3) * (0.6 + 0.4 * hash3(bar, 2, 5));
    const gap = Math.abs(u * 9 - bar - 0.5) < 0.36 ? 1 : 0;
    const step = Math.abs(v * 14 - Math.floor(v * 14) - 0.5) < 0.34 ? 1 : 0;
    return gap * step * (v < high ? 1 : 0.1);
  }
  if (kind < 0.5) {
    const high = valueNoise(u * 3.4 + seconds * 0.12, v * 3, 9) * 6;
    const line = 1 - smooth(0.05, 0.16, Math.abs(high - Math.floor(high) - 0.5));
    const cross = Math.min(Math.abs(u - 0.46), Math.abs(v - 0.55)) < 0.012 ? 0.5 : 0;
    return line * 0.8 + cross;
  }
  const row = Math.floor(v * 8);
  const long = 0.35 + 0.6 * hash3(row, 4, 1);
  const letter = hash3(Math.floor(u * 20), row, 2) > 0.24 && u < long ? 1 : 0;
  return letter * (Math.abs(v * 8 - row - 0.5) < 0.24 ? 0.95 : 0);
}

/** The light a screen gives at (`u`, `v`), in the crew's color `identity`. */
export function screenGlow(
  kind: number,
  u: number,
  v: number,
  { level, seconds }: CabinLight,
  identity: Readonly<Rgb>,
  out: Rgb
): Rgb {
  const inside = smooth(0, 0.05, Math.min(u, 1 - u)) * smooth(0, 0.05, Math.min(v, 1 - v));
  const figure = screenFigure(kind, u, v, seconds) * inside;
  // The top of a gauge and one line of a list warn in amber.
  const warm = (kind >= 0.12 && kind < 0.3 && v > 0.62) || (kind >= 0.5 && Math.floor(v * 8) === 2);
  for (const c of C) {
    const color = warm ? (AMBER[c] as number) : identity[c] * 0.86 + 0.14;
    out[c] = level * (color * (0.2 * inside + figure * 1.25) + 0.22 * figure * figure);
  }
  return out;
}
const AMBER: Rgb = [1.15, 0.6, 0.16];

/** What the visor mirrors of the cabin from `at` along `way`, both in the seat's space. */
export function visorGlow(
  at: Vec3,
  way: Vec3,
  light: CabinLight,
  identity: Readonly<Rgb>,
  out: Rgb
): Rgb {
  out.fill(0);
  if (way[0] > 0.04) {
    const t = (PANEL.x - at[0]) / way[0];
    const across = 1.5 - ((at[1] + way[1] * t) / PANEL.half) * 1.5;
    const v = (at[2] + way[2] * t - PANEL.low) / (PANEL.high - PANEL.low);
    if (across > 0 && across < 3 && v > 0 && v < 1) {
      const which = Math.floor(across);
      const u = (across - which) * 1.16 - 0.08;
      if (u > 0 && u < 1) {
        screenGlow(PICTURES[which] as number, u, v, light, identity, out);
      }
    }
  }
  if (way[2] < -0.04) {
    const t = (CONSOLE.z - at[2]) / way[2];
    const x = at[0] + way[0] * t;
    const y = Math.abs(at[1] + way[1] * t);
    if (x > CONSOLE.from && x < CONSOLE.to && y > CONSOLE.inner && y < CONSOLE.outer) {
      const [i, j] = [Math.floor(x / 0.0085), Math.floor(y / 0.0085)];
      const d = Math.hypot(x / 0.0085 - i - 0.5, y / 0.0085 - j - 0.5);
      const key = hash3(i, j, 6);
      const lamp = key > 0.45 ? 1 - smooth(0.2, 0.34, d) : 0;
      for (const c of C) {
        out[c] += lamp * light.level * (key > 0.78 ? (AMBER[c] as number) : identity[c]) * 0.9;
      }
    }
  }
  const low = smooth(-0.25, 0.75, -way[2]) * light.level * UNDERGLOW;
  for (const c of C) {
    out[c] = (out[c] + low * identity[c]) * VISOR_GAIN;
  }
  return out;
}

/** The clear canopy: how much of what is behind it a pane hides, seen `facing` it 1 to edge-on 0, and the film on it. */
export const GLASS = { tint: 0.1, edge: 0.7, smudge: 0.11 } as const;

/** A pane's film of dust and wiped streaks at a point, 0 to 1. */
export function smudged(p: Vec3): number {
  const wiped = valueNoise(p[0] * 9 + p[2] * 7, p[1] * 26 + p[0] * 14, 4);
  const spots = valueNoise(p[0] * 58, p[1] * 58, p[2] * 58 + 3);
  return smooth(0.42, 0.86, wiped) * (0.55 + 0.45 * smooth(0.4, 0.8, spots));
}

/** Where along the glass, in model units, a highlight that slides runs from and to, and how wide it is. */
export const SLIDE = { from: -0.18, to: 0.6, wide: 0.009 } as const;

/** GLSL twin; needs `HERO_NOISE_GLSL` before it. `cabin`: `CabinLight`'s level, clock and slide. */
export const SCREENS_GLSL = `
const vec3 AMBER = vec3(${AMBER.map(g).join(', ')});
float screenFigure(float kind, vec2 q, float seconds) {
  if (kind < 0.12) {
    vec2 o = vec2((q.x - 0.5) * 1.15, q.y - 0.5);
    float d = length(o);
    float rings = 1.0 - smoothstep(0.05, 0.13, abs(fract(d * 7.0) - 0.5));
    float swept = pow(fract(atan(o.y, o.x) / 6.2832 - seconds * 0.4), 5.0);
    float level = 1.0 - smoothstep(0.006, 0.02, abs(o.y - o.x * 0.22 - 0.05));
    return (rings * 0.55 + swept * 0.9) * (1.0 - smoothstep(0.44, 0.47, d)) + level * 0.9;
  }
  if (kind < 0.3) {
    float bar = floor(q.x * 9.0);
    float high = 0.2 + 0.7 * valueNoise(vec3(bar * 7.3, seconds * 1.4, 3.0)) * (0.6 + 0.4 * hash3(ivec3(int(bar), 2, 5)));
    float gap = abs(fract(q.x * 9.0) - 0.5) < 0.36 ? 1.0 : 0.0;
    float step_ = abs(fract(q.y * 14.0) - 0.5) < 0.34 ? 1.0 : 0.0;
    return gap * step_ * (q.y < high ? 1.0 : 0.1);
  }
  if (kind < 0.5) {
    float high = valueNoise(vec3(q.x * 3.4 + seconds * 0.12, q.y * 3.0, 9.0)) * 6.0;
    float line = 1.0 - smoothstep(0.05, 0.16, abs(fract(high) - 0.5));
    return line * 0.8 + (min(abs(q.x - 0.46), abs(q.y - 0.55)) < 0.012 ? 0.5 : 0.0);
  }
  int row = int(floor(q.y * 8.0));
  float long_ = 0.35 + 0.6 * hash3(ivec3(row, 4, 1));
  float letter = hash3(ivec3(int(floor(q.x * 20.0)), row, 2)) > 0.24 && q.x < long_ ? 1.0 : 0.0;
  return letter * (abs(fract(q.y * 8.0) - 0.5) < 0.24 ? 0.95 : 0.0);
}
vec3 screenGlow(float kind, vec2 q, vec3 cabin, vec3 identity) {
  vec2 rim = min(q, 1.0 - q);
  float inside = smoothstep(0.0, 0.05, rim.x) * smoothstep(0.0, 0.05, rim.y);
  float figure = screenFigure(kind, q, cabin.y) * inside;
  bool warm = (kind >= 0.12 && kind < 0.3 && q.y > 0.62) || (kind >= 0.5 && int(floor(q.y * 8.0)) == 2);
  vec3 color = warm ? AMBER : identity * 0.86 + 0.14;
  return cabin.x * (color * (0.2 * inside + figure * 1.25) + 0.22 * figure * figure);
}
vec3 visorGlow(vec3 at, vec3 way, vec3 cabin, vec3 identity) {
  vec3 seen = vec3(0.0);
  if (way.x > 0.04) {
    vec3 hit = at + way * ((${g(PANEL.x)} - at.x) / way.x);
    float across = 1.5 - hit.y / ${g(PANEL.half)} * 1.5;
    float v = (hit.z - ${g(PANEL.low)}) / ${g(PANEL.high - PANEL.low)};
    if (across > 0.0 && across < 3.0 && v > 0.0 && v < 1.0) {
      float u = fract(across) * 1.16 - 0.08;
      if (u > 0.0 && u < 1.0) {
        seen = screenGlow(across < 1.0 ? ${g(PICTURES[0])} : across < 2.0 ? ${g(PICTURES[1])} : ${g(PICTURES[2])}, vec2(u, v), cabin, identity);
      }
    }
  }
  if (way.z < -0.04) {
    vec3 hit = at + way * ((${g(CONSOLE.z)} - at.z) / way.z);
    float y = abs(hit.y);
    if (hit.x > ${g(CONSOLE.from)} && hit.x < ${g(CONSOLE.to)} && y > ${g(CONSOLE.inner)} && y < ${g(CONSOLE.outer)}) {
      vec2 cell = vec2(hit.x, y) / 0.0085;
      float key = hash3(ivec3(ivec2(floor(cell)), 6));
      float lamp = key > 0.45 ? 1.0 - smoothstep(0.2, 0.34, length(fract(cell) - 0.5)) : 0.0;
      seen += lamp * cabin.x * (key > 0.78 ? AMBER : identity) * 0.9;
    }
  }
  seen += smoothstep(-0.25, 0.75, -way.z) * cabin.x * ${g(UNDERGLOW)} * identity;
  return seen * ${g(VISOR_GAIN)};
}
float smudged(vec3 p) {
  float wiped = valueNoise(vec3(p.x * 9.0 + p.z * 7.0, p.y * 26.0 + p.x * 14.0, 4.0));
  float spots = valueNoise(p * 58.0 + vec3(0.0, 0.0, 3.0));
  return smoothstep(0.42, 0.86, wiped) * (0.55 + 0.45 * smoothstep(0.4, 0.8, spots));
}
`;
