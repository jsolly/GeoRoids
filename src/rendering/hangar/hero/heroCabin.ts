/**
 * What shows behind a hero ship's glass: a pilot strapped in at a lit panel, and the tub round them.
 *
 * There is no mesh. A pane's shader follows the sight line on into the cabin and meets a few round
 * and square shapes there, so the crew costs nothing until a pane covers a pixel, and can move: the
 * arms bend to wherever the hands are (`crewRig`), the head turns, and behind the clear visor the
 * face, its eyes and the panel's reflection each move on their own.
 *
 * `cabin` and `CABIN_GLSL` are the same expression over the same rig.
 */

import { glslFloat, glslVec3, type Rgb } from '../../scene/shading';
import { C, normalize } from './heroMath';
import { hash3, smooth } from './heroNoise';
import type { Vec3 } from './solid';

/** What a crew is doing, all shares 0 to 1 but the angles. */
export interface CrewPose {
  /** Where they look: radians to port of ahead, and down from level. */
  readonly aside: number;
  readonly down: number;
  /** How far their eyes have closed. */
  readonly blink: number;
  /** The throttle hand: raised to the brow in greeting, on its lever, and the lever pushed home. */
  readonly greet: number;
  readonly throttle: number;
  readonly push: number;
  /** The other hand, off the yoke to a switch on the panel. */
  readonly reach: number;
  /** Shoved back into the seat. */
  readonly pressed: number;
  /** Where the instruments' light stands as it runs over the visor, 0 one side and 1 the other. */
  readonly sweep: number;
  /** How bright the panel burns: 1 idling. */
  readonly panel: number;
  /** Seconds the panel has been running. */
  readonly seconds: number;
}

/** At the controls, looking ahead: how a ship in the hangar is manned. */
const AT_THE_CONTROLS: CrewPose = {
  aside: 0,
  down: 0.12,
  blink: 0,
  greet: 0,
  throttle: 1,
  push: 0,
  reach: 0,
  pressed: 0,
  sweep: -1,
  panel: 1,
  seconds: 0,
};

/** What a cabin's shapes are made of. */
const CABIN = {
  helmet: 0,
  suit: 1,
  sleeve: 2,
  cuff: 3,
  glove: 4,
  rig: 5,
  seat: 6,
  panel: 7,
  console: 8,
  pack: 9,
} as const;
type CabinFinish = (typeof CABIN)[keyof typeof CABIN];
const CABIN_COLOR: readonly Rgb[] = [
  [0.9, 0.86, 0.78],
  [0.78, 0.27, 0.045],
  [0.78, 0.27, 0.045],
  [0.78, 0.27, 0.045],
  [0.1, 0.105, 0.115],
  [0.2, 0.21, 0.23],
  [0.085, 0.09, 0.1],
  [0.075, 0.09, 0.105],
  [0.085, 0.1, 0.115],
  [0.16, 0.17, 0.18],
];

function unit(x: number, y: number, z: number): Vec3 {
  const long = Math.hypot(x, y, z);
  return [x / long, y / long, z / long];
}

const LOOK = {
  /** Unit ways to the light over the shoulder and to the cold light behind. */
  key: unit(0.32, 0.44, 0.84),
  back: unit(-0.62, -0.52, 0.58),
  keyColor: [1.5, 1.42, 1.28] as Rgb,
  fill: [0.13, 0.19, 0.25] as Rgb,
  backColor: [0.34, 0.72, 1.05] as Rgb,
  cool: [0.35, 1.5, 1.45] as Rgb,
  warm: [1.7, 0.85, 0.25] as Rgb,
  /** The panel's light falls to half this far from it. */
  panelReach: 0.075,
  /** The tub's walls, and the night seen through the far pane. */
  wall: [0.058, 0.076, 0.092] as Rgb,
  night: [0.012, 0.032, 0.052] as Rgb,
  webbing: [0.5, 0.47, 0.38] as Rgb,
  crest: [0.86, 0.3, 0.05] as Rgb,
  hood: [0.035, 0.04, 0.05] as Rgb,
  mask: [0.1, 0.115, 0.13] as Rgb,
  eye: [0.62, 0.62, 0.6] as Rgb,
  skin: [0.66, 0.36, 0.22] as Rgb,
  mateSkin: [0.3, 0.155, 0.085] as Rgb,
  /** The face inside the helmet, in helmet radii: its middle and its half extents. */
  faceAt: [0.13, 0, -0.12] as Vec3,
  faceHalf: [0.66, 0.56, 0.8] as Vec3,
  /** Switches stand this far apart on a console, and this share of them is lit. */
  switchPitch: 0.0085,
  switchLit: 0.42,
} as const;

/** One place in a cab: where the helmet's middle is at ease, its radius, and the side its throttle is on. */
interface Seat {
  readonly head: Vec3;
  readonly radius: number;
  readonly throttle: 1 | -1;
}

const SEATS: readonly Seat[] = [
  { head: [0.302, 0, 0.226], radius: 0.041, throttle: 1 },
  { head: [-0.046, 0.062, 0.216], radius: 0.033, throttle: -1 },
  { head: [-0.046, -0.062, 0.216], radius: 0.033, throttle: 1 },
];

interface CabinShape {
  readonly round: boolean;
  readonly at: Vec3;
  /** Half extents of a box, radii of an ellipsoid. */
  readonly half: Vec3;
  readonly finish: CabinFinish;
}

/** The parts of a manned seat that stay put, by helmet radii from the head: seat, chest, legs and yoke. */
function manned({ head, radius }: Seat): readonly CabinShape[] {
  const part = (round: boolean, at: Vec3, half: Vec3, finish: CabinFinish): CabinShape => ({
    round,
    at: [head[0] + at[0] * radius, head[1] + at[1] * radius, head[2] + at[2] * radius],
    half: [half[0] * radius, half[1] * radius, half[2] * radius],
    finish,
  });
  const pair = (at: Vec3, half: Vec3, finish: CabinFinish) =>
    [-1, 1].map((side) => part(true, [at[0], at[1] * side, at[2]], half, finish));
  return [
    part(false, [-1.45, 0, -1.9], [0.3, 1.05, 2.1], CABIN.seat),
    part(false, [-1.4, 0, 0.1], [0.3, 0.66, 0.6], CABIN.seat),
    part(true, [-0.35, 0, -2.35], [0.92, 1.2, 1.4], CABIN.suit),
    part(true, [-0.08, 0, -1.0], [0.74, 0.8, 0.3], CABIN.rig),
    part(false, [0.62, 0, -2.2], [0.14, 0.38, 0.3], CABIN.pack),
    ...pair([0.9, 0.52, -3.35], [1.6, 0.5, 0.46], CABIN.cuff),
    ...pair([2.15, 0.58, -1.62], [0.17, 0.17, 0.46], CABIN.rig),
    part(false, [2.4, 0, -2.0], [0.13, 0.66, 0.12], CABIN.rig),
  ];
}

interface Cab {
  readonly seats: readonly number[];
  readonly shapes: readonly CabinShape[];
  readonly panel: CabinShape;
  /** The tub's far corners, and the height its glass starts at. */
  readonly from: Vec3;
  readonly to: Vec3;
  readonly sill: number;
}

/**
 * The Scout's single tub and the Hauler's side-by-side cab, in model space, where the Hauler's hull is
 * drawn at `HAULER_SCALE`. All of it stands clear inside the glass: whatever pokes through a pane is
 * cut off there. The Scout's glass starts forward of the Hauler's.
 */
const SCOUT_GLASS_FROM = 0.08;
const SCOUT_PANEL: CabinShape = {
  round: false,
  at: [0.446, 0, 0.158],
  half: [0.03, 0.052, 0.024],
  finish: CABIN.panel,
};
const HAULER_PANEL: CabinShape = {
  round: false,
  at: [0.046, 0, 0.144],
  half: [0.014, 0.088, 0.018],
  finish: CABIN.panel,
};
const CABS: readonly [Cab, Cab] = [
  {
    seats: [0],
    panel: SCOUT_PANEL,
    shapes: [
      SCOUT_PANEL,
      ...manned(SEATS[0] as Seat),
      { round: false, at: [0.32, -0.074, 0.146], half: [0.1, 0.014, 0.014], finish: CABIN.console },
      { round: false, at: [0.32, 0.074, 0.142], half: [0.1, 0.014, 0.014], finish: CABIN.console },
      { round: false, at: [0.16, 0, 0.17], half: [0.05, 0.05, 0.03], finish: CABIN.console },
    ],
    from: [0.09, -0.092, 0.08],
    to: [0.5, 0.092, 0.31],
    sill: 0.168,
  },
  {
    seats: [1, 2],
    panel: HAULER_PANEL,
    shapes: [
      HAULER_PANEL,
      ...manned(SEATS[1] as Seat),
      ...manned(SEATS[2] as Seat),
      { round: false, at: [-0.012, 0, 0.146], half: [0.044, 0.016, 0.014], finish: CABIN.console },
    ],
    from: [-0.091, -0.166, 0.08],
    to: [0.077, 0.166, 0.284],
    sill: 0.15,
  },
];

/** A pilot's moving parts: each a rod with round ends, thinner than the last toward the hand. */
const LIMBS = 10;
/** Vectors of four a pilot takes in the rig: the head's place and look, then two a rod. */
const PILOT_ROWS = 2 + LIMBS * 2;
/** One more row leads the rig: the light on the visor, the panel's level and its clock. */
const CREW_ROWS = 1 + SEATS.length * PILOT_ROWS;
const UPPER_ARM = 1.8;
const FOREARM = 1.62;

/** The crew of both cabs, posed, as the shader reads them. */
export type CrewRig = Float32Array;

function blend(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Bend an arm from the shoulder to the wrist, its elbow falling toward `out`. */
function elbow(shoulder: Vec3, wrist: Vec3, out: Vec3): Vec3 {
  const way: Vec3 = [wrist[0] - shoulder[0], wrist[1] - shoulder[1], wrist[2] - shoulder[2]];
  const span = Math.hypot(...way);
  const along = (span * span + UPPER_ARM ** 2 - FOREARM ** 2) / (2 * span);
  const bend = Math.sqrt(Math.max(0, UPPER_ARM ** 2 - along * along));
  const lean = (out[0] * way[0] + out[1] * way[1] + out[2] * way[2]) / (span * span);
  const side: [number, number, number] = [
    out[0] - way[0] * lean,
    out[1] - way[1] * lean,
    out[2] - way[2] * lean,
  ];
  normalize(side);
  return [0, 1, 2].map(
    (k) =>
      (shoulder[k] as number) +
      ((way[k] as number) / span) * along +
      (side[k as 0 | 1 | 2] as number) * bend
  ) as unknown as Vec3;
}

/** Pose both cabs' crews. The Hauler's second pilot minds the panel while the first looks about. */
export function crewRig(pose: CrewPose, rig: CrewRig = new Float32Array(CREW_ROWS * 4)): CrewRig {
  rig.set([pose.sweep, pose.panel, pose.seconds, 0]);
  SEATS.forEach(({ head, radius, throttle: side }, index) => {
    const mate = index === 2;
    const share = mate ? 0.35 : 1;
    const breath = Math.sin(pose.seconds * 1.35 + index * 1.9);
    // Everything below is in helmet radii from the head at ease.
    const back: Vec3 = [-0.34 * pose.pressed, 0, 0.03 * breath + 0.05 * pose.pressed];
    let row = 4 * (1 + index * PILOT_ROWS);
    rig.set(
      [
        head[0] + back[0] * radius,
        head[1],
        head[2] + back[2] * radius,
        pose.aside * share,
        pose.down + (mate ? 0.1 * (1 - pose.throttle) : 0),
        pose.blink,
        radius,
        mate ? 1 : 0,
      ],
      row
    );
    row += 8;
    const rod = (a: Vec3, wide: number, b: Vec3, finish: CabinFinish) => {
      rig.set([head[0] + a[0] * radius, head[1] + a[1] * radius, head[2] + a[2] * radius], row);
      rig[row + 3] = wide * radius;
      rig.set([head[0] + b[0] * radius, head[1] + b[1] * radius, head[2] + b[2] * radius], row + 4);
      rig[row + 7] = finish;
      row += 8;
    };
    const lever: Vec3 = [1.0 + 1.15 * pose.push, 1.5 * side, -1.42 - 0.12 * pose.push];
    const greeting = mate ? 0 : pose.greet;
    for (const arm of [side, -side]) {
      const works = arm === side;
      const shoulder: Vec3 = [-0.4 + back[0] * 0.5, 1.12 * arm, -1.62 + 0.06 * breath];
      const grip: Vec3 = [1.95, 0.6 * arm, -1.5];
      const busy = blend(
        grip,
        works ? lever : [2.45, 0.5 * arm, -1.4],
        works ? pose.throttle : pose.reach * (mate ? 0 : 1)
      );
      // A hand on its way anywhere is lifted clear of what it left.
      const lift = Math.sin(Math.PI * (works ? pose.throttle : pose.reach)) * 0.5;
      // The greeting is the starboard hand's: from the lens it stands clear beside the visor.
      const saluting = arm < 0 ? greeting : 0;
      const [ca, sa] = [Math.cos(pose.aside), Math.sin(pose.aside)];
      const brow: Vec3 = [0.94 * ca + 0.86 * sa, 0.94 * sa - 0.86 * ca, 0.02];
      const wrist = blend([busy[0], busy[1], busy[2] + lift], brow, saluting);
      const bent = elbow(shoulder, wrist, [0.1, (0.75 - saluting * 0.35) * arm, -0.75]);
      const reaching = blend(
        [0.5, -0.05 * arm, -0.1],
        [-0.05 * ca - 0.24 * sa, 0.24 * ca - 0.05 * sa, 0.34],
        saluting
      );
      rod(shoulder, 0.46, bent, CABIN.sleeve);
      rod(bent, 0.35, wrist, CABIN.cuff);
      rod(
        wrist,
        0.3,
        [wrist[0] + reaching[0], wrist[1] + reaching[1], wrist[2] + reaching[2]],
        CABIN.glove
      );
      // The thumb, up beside the palm.
      rod(
        [wrist[0] + 0.1, wrist[1] - 0.12 * arm, wrist[2] + 0.12],
        0.12,
        [wrist[0] + 0.38, wrist[1] - 0.3 * arm, wrist[2] + 0.3],
        CABIN.glove
      );
    }
    // The mask's hose hangs from wherever the face has turned to.
    const [turned, nodded] = [Math.cos(pose.aside * share), Math.sin(pose.aside * share)];
    rod(
      [back[0] + 0.7 * turned - 0.2 * nodded, 0.7 * nodded + 0.2 * turned, back[2] - 0.62],
      0.1,
      [0.4, 0.42, -2.0],
      CABIN.rig
    );
    // The throttle's lever, under the hand or waiting for it.
    rod(
      [lever[0] * 0.4 + 0.75, 1.55 * side, -2.5],
      0.11,
      [lever[0] + 0.3, lever[1], lever[2] + 0.04],
      CABIN.rig
    );
  });
  return rig;
}

export const CREW_AT_THE_CONTROLS = crewRig(AT_THE_CONTROLS);

/** The panel's picture in the visor stands this much larger than life, or a small helmet would lose it. */
const MIRRORED = { wide: 1.9, high: 4.4 } as const;

interface Hit {
  reach: number;
  finish: CabinFinish | -1;
  /** On a round part or a box -1 to 1 each way; on a rod the share along it. */
  readonly local: [number, number, number];
  readonly facing: [number, number, number];
  readonly half: [number, number, number];
  /** The rig row of the pilot whose helmet it is. */
  row: number;
}

const hit: Hit = {
  reach: 0,
  finish: -1,
  local: [0, 0, 0],
  facing: [0, 0, 1],
  half: [1, 1, 1],
  row: 0,
};
const way: [number, number, number] = [0, 0, 0];
const place: [number, number, number] = [0, 0, 0];

function meetRound(p: Vec3, at: Vec3, half: Vec3, finish: CabinFinish): boolean {
  let [a, b, c] = [0, 0, -1];
  for (const i of C) {
    const from = (p[i] - at[i]) / half[i];
    const step = way[i] / half[i];
    a += step * step;
    b += from * step;
    c += from * from;
  }
  const inside = b * b - a * c;
  const reach = (-b - Math.sqrt(Math.max(0, inside))) / a;
  if (inside <= 0 || reach <= 0 || reach >= hit.reach) {
    return false;
  }
  hit.reach = reach;
  hit.finish = finish;
  for (const i of C) {
    hit.local[i] = (p[i] + way[i] * reach - at[i]) / half[i];
    hit.facing[i] = hit.local[i] / half[i];
    hit.half[i] = half[i];
  }
  normalize(hit.facing);
  return true;
}

function meetBox(p: Vec3, { at, half, finish }: CabinShape): void {
  let [enter, leave, axis] = [-Infinity, Infinity, 0];
  for (const i of C) {
    const one = (at[i] - half[i] - p[i]) / way[i];
    const two = (at[i] + half[i] - p[i]) / way[i];
    if (Math.min(one, two) > enter) {
      enter = Math.min(one, two);
      axis = i;
    }
    leave = Math.min(leave, Math.max(one, two));
  }
  if (enter > 0 && enter < leave && enter < hit.reach) {
    hit.reach = enter;
    hit.finish = finish;
    for (const i of C) {
      hit.local[i] = (p[i] + way[i] * enter - at[i]) / half[i];
      hit.facing[i] = i === axis ? Math.sign(hit.local[i]) : 0;
      hit.half[i] = half[i];
    }
  }
}

/** A rod with round ends: `rig` holds one end and its radius, then the other end and its finish. */
function meetRod(p: Vec3, rig: CrewRig, row: number): void {
  const wide = rig[row + 3] as number;
  let [bb, bw, bo, wo, oo] = [0, 0, 0, 0, 0];
  for (const i of C) {
    const b = (rig[row + 4 + i] as number) - (rig[row + i] as number);
    const o = p[i] - (rig[row + i] as number);
    bb += b * b;
    bw += b * way[i];
    bo += b * o;
    wo += way[i] * o;
    oo += o * o;
  }
  const a = bb - bw * bw;
  const b = bb * wo - bo * bw;
  const inside = b * b - a * (bb * oo - bo * bo - wide * wide * bb);
  if (inside < 0) {
    return;
  }
  let reach = (-b - Math.sqrt(inside)) / a;
  let along = (bo + reach * bw) / bb;
  if (along <= 0 || along >= 1) {
    along = along <= 0 ? 0 : 1;
    const toward = wo - along * bw;
    const h = toward * toward - (oo - 2 * along * bo + along * along * bb - wide * wide);
    if (h <= 0) {
      return;
    }
    reach = -toward - Math.sqrt(h);
  }
  if (reach <= 0 || reach >= hit.reach) {
    return;
  }
  hit.reach = reach;
  hit.finish = rig[row + 7] as CabinFinish;
  hit.local[0] = along;
  for (const i of C) {
    const from = rig[row + i] as number;
    hit.facing[i] =
      (p[i] + way[i] * reach - from - ((rig[row + 4 + i] as number) - from) * along) / wide;
  }
  hit.local[1] = hit.facing[1];
  hit.local[2] = hit.facing[2];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Turn a way in the cabin into the head's own: ahead, to port, up. */
function headward(v: Vec3, row: number, rig: CrewRig): [number, number, number] {
  const aside = rig[row + 3] as number;
  const down = rig[row + 4] as number;
  const ahead = v[0] * Math.cos(aside) + v[1] * Math.sin(aside);
  return [
    ahead * Math.cos(down) - v[2] * Math.sin(down),
    v[1] * Math.cos(aside) - v[0] * Math.sin(aside),
    v[2] * Math.cos(down) + ahead * Math.sin(down),
  ];
}

/**
 * The panel's three screens at (`u` across, 0 to 3, `v` along their figures, 0 to 1), into `lamp`:
 * the middle one's figures run.
 */
function screens(u: number, v: number, seconds: number, level: number, out: Rgb): void {
  const L = LOOK;
  const cell = Math.floor(u);
  const [du, dv] = [Math.abs(u - cell - 0.5), Math.abs(v - 0.5)];
  const line = Math.floor(v * 9) + (cell === 1 ? Math.floor(seconds * 5) : 0);
  const written = hash3(cell, line, 5) > du * 2.2 ? 0.75 : 0;
  const lit =
    cell < 0 || cell > 2
      ? 0
      : (1 - smooth(0.36, 0.4, du)) * (1 - smooth(0.34, 0.4, dv)) * (0.2 + written) * level;
  const color = cell !== 1 && hash3(cell, 3, 9) > 0.5 ? L.warm : L.cool;
  for (const c of C) {
    out[c] = color[c] * lit;
  }
}

/** The screens as the visor at `from` mirrors them along `r`: a little picture of the panel that slides as the head moves. */
function mirroredPanel(
  from: Vec3,
  r: Vec3,
  panel: CabinShape,
  seconds: number,
  level: number,
  out: Rgb
): void {
  const far = (panel.at[0] - panel.half[0] - from[0]) / Math.max(0.05, r[0]);
  const u = ((from[1] + r[1] * far - panel.at[1]) / (panel.half[1] * MIRRORED.wide)) * 1.5 + 1.5;
  const v = (from[2] + r[2] * far - panel.at[2]) / (panel.half[2] * MIRRORED.high) + 0.5;
  screens(u, v, seconds, r[0] > 0.05 ? level : 0, out);
}

const reflected: Rgb = [0, 0, 0];

const inward: [number, number, number] = [0, 0, 1];

/** The face behind the visor at `d` on it, seen along `v`, both the head's own ways: its color, and its normal in `inward`. */
function face(d: Vec3, v: Vec3, row: number, rig: CrewRig, out: Rgb): void {
  const L = LOOK;
  let [a, b, c0] = [0, 0, -1];
  for (const i of C) {
    const from = (d[i] - L.faceAt[i]) / L.faceHalf[i];
    const step = v[i] / L.faceHalf[i];
    a += step * step;
    b += from * step;
    c0 += from * from;
  }
  const inside = b * b - a * c0;
  if (inside <= 0) {
    // Past the cheek is the helmet's own padding.
    for (const i of C) {
      inward[i] = -v[i];
      out[i] = L.mask[i] * 0.8;
    }
    return;
  }
  const t = (-b - Math.sqrt(inside)) / a;
  const [x, y, z] = [0, 1, 2].map((i) => {
    const k = i as 0 | 1 | 2;
    return (d[k] + v[k] * t - L.faceAt[k]) / L.faceHalf[k];
  }) as unknown as Vec3;
  const skin = (rig[row + 7] as number) > 0.5 ? L.mateSkin : L.skin;
  const side = y < 0 ? -1 : 1;
  const nose = Math.exp(-((y / 0.13) ** 2)) * (1 - smooth(0.02, 0.3, z));
  inward[0] = x / L.faceHalf[0] + nose * 0.6;
  inward[1] = y / L.faceHalf[1] + side * smooth(0.02, 0.12, Math.abs(y)) * nose * 1.3;
  inward[2] = z / L.faceHalf[2];
  normalize(inward);
  const ey = y - 0.37 * side;
  const ez = z - 0.15;
  const socket = Math.exp(-((ey / 0.24) ** 2) - (ez / 0.17) ** 2);
  const lid = (ey / 0.165) ** 2 + (ez / (0.078 * (1 - 0.92 * (rig[row + 5] as number)))) ** 2;
  const white = 1 - smooth(0.75, 1.1, lid);
  const ix = ey - 0.07 * Math.sin(rig[row + 3] as number);
  const iris = 1 - smooth(0.06, 0.085, Math.hypot(ix, ez));
  const spark = 1 - smooth(0.012, 0.03, Math.hypot(ix - 0.028, ez - 0.028));
  const lash = smooth(0.75, 1.05, lid) * (1 - smooth(1.4, 2, lid)) * smooth(-0.02, 0.04, ez);
  const brow =
    (1 - smooth(0.03, 0.058, Math.abs(z - 0.33 + 2.2 * (Math.abs(ey) - 0.02) ** 2))) *
    (1 - smooth(0.17, 0.23, Math.abs(ey)));
  const hood = smooth(0.5, 0.56, z + 0.12 * y * y);
  const mask = smooth(-0.02, 0.02, -0.14 - 1.1 * y * y - z);
  const valve = Math.hypot(y, z + 0.52);
  const ring = smooth(0.19, 0.23, valve) * (1 - smooth(0.26, 0.3, valve));
  for (const c of C) {
    let color = skin[c] * (1 - 0.38 * socket) * (1 + 0.15 * nose);
    color += (L.eye[c] - color) * white;
    color *= 1 - 0.93 * iris * white;
    color += spark * white * 1.6;
    color *= 1 - 0.85 * Math.max(brow, lash);
    color += (L.hood[c] - color) * hood;
    const rubber = L.mask[c] * (1 + 1.6 * ring) + L.crest[c] * (1 - smooth(0.1, 0.14, valve));
    out[c] = color + (rubber - color) * mask;
  }
}

const matter: Rgb = [0, 0, 0];
const lamp: Rgb = [0, 0, 0];
const facing: [number, number, number] = [0, 0, 1];

/** The first thing in the cab on the sight line that comes in at `p`. */
function meet(p: Vec3, sight: Vec3, { shapes, seats }: Cab, rig: CrewRig): Hit {
  hit.reach = Infinity;
  hit.finish = -1;
  for (const i of C) {
    way[i] = Math.abs(sight[i]) < 1e-4 ? 1e-4 : -sight[i];
  }
  for (const shape of shapes) {
    if (shape.round) {
      meetRound(p, shape.at, shape.half, shape.finish);
    } else {
      meetBox(p, shape);
    }
  }
  for (const seat of seats) {
    const row = 4 * (1 + seat * PILOT_ROWS);
    for (let limb = 0; limb < LIMBS; limb++) {
      meetRod(p, rig, row + 8 + limb * 8);
    }
    const r = rig[row + 6] as number;
    const at: Vec3 = [rig[row] as number, rig[row + 1] as number, rig[row + 2] as number];
    if (meetRound(p, at, [r, r * 0.95, r], CABIN.helmet)) {
      hit.row = row;
    }
  }
  return hit;
}

/** What shows through a pane at `p`, looking along -`sight`, both in model space. */
export function cabin(p: Vec3, sight: Vec3, rig: CrewRig, out: Rgb): Rgb {
  const L = LOOK;
  const cab = CABS[p[0] > SCOUT_GLASS_FROM ? 0 : 1];
  const { panel, sill } = cab;
  const [sweep, level, seconds] = [rig[0] as number, rig[1] as number, rig[2] as number];
  const { finish } = meet(p, sight, cab, rig);
  lamp.fill(0);
  let shine = 0;
  let mirrored = 0;
  if (finish < 0) {
    // Nobody in the way: the tub's far side, or the night through the far pane.
    let [leave, axis] = [Infinity, 0];
    for (const i of C) {
      const far = ((way[i] > 0 ? cab.to[i] : cab.from[i]) - p[i]) / way[i];
      if (far < leave) {
        [leave, axis] = [far, i];
      }
    }
    hit.reach = Math.max(0, leave);
    for (const i of C) {
      place[i] = p[i] + way[i] * hit.reach;
      hit.facing[i] = i === axis ? -Math.sign(way[i]) : 0;
    }
    const open = smooth(sill - 0.001, sill + 0.001, place[2]) * (axis === 0 && way[0] < 0 ? 0 : 1);
    const rail = Math.exp(-(((place[2] - sill) / 0.0035) ** 2)) * (axis === 1 ? 1 : 0);
    const run = axis === 1 ? place[0] : place[1];
    const rib = Math.abs(run / 0.034 - Math.floor(run / 0.034) - 0.5);
    const plate = 0.75 + 0.5 * hash3(Math.floor(run / 0.034), axis, 12);
    const seam = smooth(0.4, 0.46, rib);
    for (const c of C) {
      matter[c] = L.wall[c] * plate * (1 + 0.9 * seam) * (1 - open) + 0.4 * rail;
      lamp[c] = L.night[c] * open;
    }
  } else {
    for (const i of C) {
      place[i] = p[i] + way[i] * hit.reach;
      matter[i] = (CABIN_COLOR[finish] as Rgb)[i];
    }
  }
  const local = hit.local;
  for (const i of C) {
    facing[i] = hit.facing[i];
  }
  // The two edges of a box a hand has rubbed, and the edge a lamp finds.
  const [ax, ay, az] = [Math.abs(local[0]), Math.abs(local[1]), Math.abs(local[2])];
  const edge = ax + ay + az - Math.max(ax, ay, az) - Math.min(ax, ay, az);
  let glowOnly = 0;
  switch (finish) {
    // The tub or the night, painted above.
    case -1:
      break;
    case CABIN.helmet: {
      const d = headward(local, hit.row, rig);
      const w = (Math.abs(d[1]) / 0.84) ** 3 + (Math.abs(d[2] + 0.1) / 0.6) ** 3;
      const glass = (1 - smooth(0.93, 0.99, w)) * (d[0] > 0 ? 1 : 0);
      const gasket = (1 - smooth(1.2, 1.28, w)) * (d[0] > 0 ? 1 : 0);
      const crest = (1 - smooth(0.17, 0.2, Math.abs(d[1]))) * smooth(0.3, 0.34, d[2]);
      const seam = 1 - smooth(0.015, 0.035, Math.abs(d[0] + 0.12));
      const ear = Math.hypot(d[0] + 0.1, d[2] + 0.08);
      const cup = Math.abs(d[1]) > 0.6 ? 1 - smooth(0.3, 0.34, ear) : 0;
      const seen = headward(way, hit.row, rig);
      if (glass > 0) {
        face(d, seen, hit.row, rig, reflected);
      }
      for (const c of C) {
        let shell = matter[c] + (L.crest[c] - matter[c]) * crest;
        shell *= 1 - 0.45 * seam;
        shell += (L.mask[c] * (1 + smooth(0.2, 0.24, ear)) - shell) * cup;
        shell += (L.hood[c] - shell) * gasket;
        matter[c] = shell + (reflected[c] - shell) * glass;
      }
      shine = 1 - glass;
      mirrored = glass;
      if (glass > 0) {
        // Back out of the head's own ways: the way its turn is undone.
        const [ca, sa] = [
          Math.cos(rig[hit.row + 3] as number),
          Math.sin(rig[hit.row + 3] as number),
        ];
        const [cd, sd] = [
          Math.cos(rig[hit.row + 4] as number),
          Math.sin(rig[hit.row + 4] as number),
        ];
        const ahead = inward[0] * cd + inward[2] * sd;
        const turned: Vec3 = [
          ahead * ca - inward[1] * sa,
          inward[1] * ca + ahead * sa,
          inward[2] * cd - inward[0] * sd,
        ];
        for (const i of C) {
          facing[i] += (turned[i] - facing[i]) * glass;
        }
        const across = d[1] + 0.35 * d[2];
        const bar = Math.exp(-(((across - (sweep * 3 - 1.5)) / 0.2) ** 2));
        const trail = Math.exp(-(((across - (sweep * 3 - 1.95)) / 0.1) ** 2));
        const streak = 1 - smooth(0.02, 0.08, Math.abs(d[2] - 0.3 + 0.16 * d[1] * d[1]));
        const short = 1 - smooth(0.25, 0.6, Math.abs(d[1] - 0.2));
        const back = 2 * -dot(hit.facing, way);
        mirroredPanel(
          place,
          [
            way[0] + hit.facing[0] * back,
            way[1] + hit.facing[1] * back,
            way[2] + hit.facing[2] * back,
          ],
          panel,
          seconds,
          level,
          reflected
        );
        const graze = (1 + Math.min(0, dot(hit.facing, way))) ** 3;
        for (const c of C) {
          lamp[c] =
            glass *
            (reflected[c] * 0.5 +
              L.keyColor[c] * streak * short * 0.34 +
              L.cool[c] * (0.05 + 0.3 * graze + 0.75 * bar) +
              L.warm[c] * 0.45 * trail);
        }
        glowOnly = 1.6 * bar;
      }
      break;
    }
    case CABIN.suit: {
      const strap = Math.abs(ay - 0.4);
      const buckle = 1 - smooth(0.08, 0.1, Math.abs(local[2] + 0.12));
      const web = (1 - smooth(0.1, 0.12, strap)) * smooth(-0.3, -0.1, local[0]);
      const hem = (1 - smooth(0.17, 0.2, strap)) * (1 - web);
      const fold = smooth(0.4, 1, Math.sin(local[2] * 13 + ay * 5));
      for (const c of C) {
        const cloth = matter[c] * (1 - 0.3 * fold) * (1 - 0.5 * hem);
        matter[c] = cloth + (L.webbing[c] * (1 + 0.5 * buckle) - cloth) * web;
      }
      break;
    }
    case CABIN.sleeve:
    case CABIN.cuff: {
      const upper = finish === CABIN.sleeve;
      const near = upper ? local[0] : 1 - local[0];
      const fold = smooth(0.2, 1, Math.sin(near * 40 + local[2] * 2)) * smooth(0.45, 0.9, near);
      const band = upper
        ? smooth(0.24, 0.26, near) * (1 - smooth(0.38, 0.4, near))
        : 1 - smooth(0.1, 0.12, near);
      for (const c of C) {
        const cloth = matter[c] * (1 - 0.35 * fold);
        const trim = upper ? L.webbing[c] * 1.3 : L.mask[c];
        matter[c] = cloth + (trim - cloth) * band;
      }
      break;
    }
    case CABIN.glove:
      shine = 0.25;
      break;
    case CABIN.rig:
      shine = 0.6;
      break;
    case CABIN.pack: {
      const dial = Math.hypot(ay - 0.5, local[2] * 0.8);
      const on = facing[0] > 0.5 ? 1 - smooth(0.2, 0.3, dial) : 0;
      for (const c of C) {
        lamp[c] = (local[1] > 0 ? L.cool[c] : L.warm[c]) * on * 0.7;
        matter[c] *= 1 + 1.4 * smooth(0.82, 0.9, edge);
      }
      break;
    }
    case CABIN.panel: {
      if (local[0] < 0.55 && facing[0] <= 0) {
        // On the face the pilot sees, sloped back over the top.
        const v = facing[2] > 0 ? (local[0] + 1) / 1.55 : local[2] * 0.5 + 0.5;
        screens((local[1] * 0.5 + 0.5) * 3, v, seconds, level, lamp);
      }
      for (const c of C) {
        matter[c] *= 1 + 2.5 * smooth(0.9, 0.95, edge);
      }
      break;
    }
    case CABIN.seat:
    case CABIN.console: {
      let lit = 0;
      let warm = 0;
      if (finish === CABIN.console && facing[2] > 0) {
        const u = (local[0] * hit.half[0]) / L.switchPitch;
        const v = (local[1] * hit.half[1]) / L.switchPitch;
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const pick = hash3(i, j, 41);
        // One in a few of them blinks.
        const blinks =
          pick < 0.07 && seconds * 1.3 + pick * 40 - Math.floor(seconds * 1.3 + pick * 40) > 0.6;
        lit =
          pick < L.switchLit && !blinks
            ? 0.9 *
              level *
              (1 - smooth(0.18, 0.28, Math.abs(u - i - 0.5))) *
              (1 - smooth(0.12, 0.22, Math.abs(v - j - 0.5)))
            : 0;
        warm = pick < L.switchLit * 0.4 ? 1 : 0;
      }
      for (const c of C) {
        lamp[c] = (L.cool[c] + (L.warm[c] - L.cool[c]) * warm) * lit;
        matter[c] *= 1 + 1.8 * smooth(0.9, 0.95, edge);
      }
      break;
    }
    default:
      throw new Error(`No cabin finish ${finish}`);
  }
  // The panel's light spreads from its near edge, the height of the pilot's hands.
  const ux = panel.at[0] - panel.half[0] - place[0];
  const uy = panel.at[1] + Math.min(panel.half[1], Math.max(-panel.half[1], place[1])) - place[1];
  const uz = panel.at[2] + panel.half[2] - place[2];
  const near = ux * ux + uy * uy + uz * uz;
  const toward = (ux * facing[0] + uy * facing[1] + uz * facing[2]) / Math.sqrt(near + 1e-9);
  const glow = ((Math.max(0, toward) + 0.12) * level) / (1 + near / L.panelReach ** 2) + glowOnly;
  // A helmet shades the chest under it.
  let sun = 1;
  for (const seat of cab.seats) {
    const row = 4 * (1 + seat * PILOT_ROWS);
    if (finish !== CABIN.helmet || row !== hit.row) {
      const over: Vec3 = [
        (rig[row] as number) - place[0],
        (rig[row + 1] as number) - place[1],
        (rig[row + 2] as number) - place[2],
      ];
      const along = dot(over, L.key);
      const off =
        Math.sqrt(Math.max(0, dot(over, over) - along * along)) / (rig[row + 6] as number);
      sun *= along > 0 ? 0.2 + 0.8 * smooth(0.7, 1.35, off) : 1;
    }
  }
  const sunk = smooth(-0.075, 0.015, place[2] - sill);
  sun *= 0.2 + 0.8 * sunk;
  const lambert = Math.max(0, dot(facing, L.key)) * sun;
  const turnedAway = Math.max(0, 1 + dot(hit.facing, way));
  const rim = turnedAway ** 3 * Math.max(0, 0.3 + dot(hit.facing, L.back)) * (0.35 + 0.65 * sunk);
  const wayKey: [number, number, number] = [
    L.key[0] - way[0],
    L.key[1] - way[1],
    L.key[2] - way[2],
  ];
  normalize(wayKey);
  const gloss = Math.max(0, dot(hit.facing, wayKey)) ** 42 * sun * Math.max(shine, mirrored * 1.4);
  const lifted = (0.62 + 0.38 * facing[2]) * (0.45 + 0.55 * sunk);
  for (const c of C) {
    out[c] =
      matter[c] * (L.keyColor[c] * lambert + L.fill[c] * 1.6 * lifted + L.cool[c] * glow) +
      L.backColor[c] * rim * (0.3 + matter[c]) * (finish < 0 ? 0 : 1) +
      L.keyColor[c] * gloss * 0.7 +
      lamp[c];
  }
  return out;
}

const g = glslFloat;
const v3 = glslVec3;
const L = LOOK;

/** The parts of one cab that stay put, unrolled. */
function cabGlsl({ shapes, panel, from, to, sill, seats }: Cab): string {
  const parts = shapes.map(
    ({ round, at, half, finish }) =>
      `    ${round ? 'cabinRound' : 'cabinBox'}(hit, p, way, ${v3([...at])}, ${v3([...half])}, ${finish});`
  );
  return `${parts.join('\n')}
    panelAt = ${v3([...panel.at])};
    panelSize = ${v3([...panel.half])};
    tubFrom = ${v3([...from])};
    tubTo = ${v3([...to])};
    sill = ${g(sill)};
    seat = ${seats[0]};
    seats = ${seats.length};`;
}

/** GLSL twin of `cabin`; needs `hash3` and `KEY_LIGHT`'s module before it. */
export const CABIN_GLSL = `
uniform vec4 u_crew[${CREW_ROWS}];
const vec3 CABIN_COLOR[${CABIN_COLOR.length}] = vec3[${CABIN_COLOR.length}](${CABIN_COLOR.map((color) => v3(color)).join(', ')});
struct CabinHit { float reach; vec3 local; vec3 facing; vec3 size; int finish; int row; };
bool cabinRound(inout CabinHit hit, vec3 p, vec3 way, vec3 at, vec3 size, int finish) {
  vec3 from = (p - at) / size;
  vec3 step_ = way / size;
  float a = dot(step_, step_);
  float b = dot(from, step_);
  float inside = b * b - a * (dot(from, from) - 1.0);
  float reach = (-b - sqrt(max(0.0, inside))) / a;
  if (inside <= 0.0 || reach <= 0.0 || reach >= hit.reach) {
    return false;
  }
  vec3 local = from + step_ * reach;
  hit = CabinHit(reach, local, normalize(local / size), size, finish, 0);
  return true;
}
void cabinBox(inout CabinHit hit, vec3 p, vec3 way, vec3 at, vec3 size, int finish) {
  vec3 one = (at - size - p) / way;
  vec3 two = (at + size - p) / way;
  vec3 near = min(one, two);
  vec3 far = max(one, two);
  float enter = max(near.x, max(near.y, near.z));
  if (enter > 0.0 && enter < min(far.x, min(far.y, far.z)) && enter < hit.reach) {
    vec3 local = (p + way * enter - at) / size;
    vec3 facing = near.x >= max(near.y, near.z) ? vec3(sign(local.x), 0.0, 0.0)
      : near.y >= near.z ? vec3(0.0, sign(local.y), 0.0) : vec3(0.0, 0.0, sign(local.z));
    hit = CabinHit(enter, local, facing, size, finish, 0);
  }
}
void cabinRod(inout CabinHit hit, vec3 p, vec3 way, vec4 one, vec4 two) {
  vec3 rod = two.xyz - one.xyz;
  vec3 from = p - one.xyz;
  float bb = dot(rod, rod);
  float bw = dot(rod, way);
  float bo = dot(rod, from);
  float wo = dot(way, from);
  float oo = dot(from, from) - one.w * one.w;
  float a = bb - bw * bw;
  float b = bb * wo - bo * bw;
  float inside = b * b - a * (bb * oo - bo * bo);
  if (inside < 0.0) {
    return;
  }
  float reach = (-b - sqrt(inside)) / a;
  float along = (bo + reach * bw) / bb;
  if (along <= 0.0 || along >= 1.0) {
    along = along <= 0.0 ? 0.0 : 1.0;
    float toward = wo - along * bw;
    float h = toward * toward - (oo - 2.0 * along * bo + along * along * bb);
    if (h <= 0.0) {
      return;
    }
    reach = -toward - sqrt(h);
  }
  if (reach > 0.0 && reach < hit.reach) {
    vec3 facing = (from + way * reach - rod * along) / one.w;
    hit = CabinHit(reach, vec3(along, facing.yz), facing, vec3(1.0), int(two.w + 0.5), 0);
  }
}
vec3 cabinHeadward(vec3 v, vec4 head, vec4 look) {
  float ahead = v.x * cos(head.w) + v.y * sin(head.w);
  return vec3(ahead * cos(look.x) - v.z * sin(look.x), v.y * cos(head.w) - v.x * sin(head.w),
    v.z * cos(look.x) + ahead * sin(look.x));
}
vec3 cabinScreens(float u, float v, float seconds, float level) {
  float cell = floor(u);
  if (cell < 0.0 || cell > 2.0) {
    return vec3(0.0);
  }
  float off = abs(u - cell - 0.5);
  int line = int(floor(v * 9.0)) + (cell == 1.0 ? int(floor(seconds * 5.0)) : 0);
  return (cell != 1.0 && hash3(ivec3(int(cell), 3, 9)) > 0.5 ? ${v3(L.warm)} : ${v3(L.cool)})
    * (1.0 - smoothstep(0.36, 0.4, off)) * (1.0 - smoothstep(0.34, 0.4, abs(v - 0.5)))
    * (0.2 + (hash3(ivec3(int(cell), line, 5)) > off * 2.2 ? 0.75 : 0.0)) * level;
}
vec3 cabinMirror(vec3 from, vec3 r, vec3 at, vec3 size, float seconds, float level) {
  vec3 seen = from + r * ((at.x - size.x - from.x) / max(0.05, r.x)) - at;
  return r.x > 0.05
    ? cabinScreens(seen.y / (size.y * ${g(MIRRORED.wide)}) * 1.5 + 1.5, seen.z / (size.z * ${g(MIRRORED.high)}) + 0.5, seconds, level)
    : vec3(0.0);
}
vec3 cabinFace(vec3 d, vec3 v, float aside, vec4 look, out vec3 n) {
  vec3 from = (d - ${v3([...L.faceAt])}) / ${v3([...L.faceHalf])};
  vec3 step_ = v / ${v3([...L.faceHalf])};
  float a = dot(step_, step_);
  float b = dot(from, step_);
  float inside = b * b - a * (dot(from, from) - 1.0);
  if (inside <= 0.0) {
    n = -v;
    return ${v3(L.mask)} * 0.8;
  }
  vec3 f = from + step_ * ((-b - sqrt(inside)) / a);
  float side = f.y < 0.0 ? -1.0 : 1.0;
  float nose = exp(-f.y * f.y / 0.0169) * (1.0 - smoothstep(0.02, 0.3, f.z));
  n = normalize(f / ${v3([...L.faceHalf])}
    + vec3(0.6, side * smoothstep(0.02, 0.12, abs(f.y)) * 1.3, 0.0) * nose);
  vec2 e = vec2(f.y - 0.37 * side, f.z - 0.15);
  float socket = exp(-e.x * e.x / 0.0576 - e.y * e.y / 0.0289);
  vec2 open = e / vec2(0.165, 0.078 * (1.0 - 0.92 * look.y));
  float lid = dot(open, open);
  float white = 1.0 - smoothstep(0.75, 1.1, lid);
  vec2 i = vec2(e.x - 0.07 * sin(aside), e.y);
  float iris = 1.0 - smoothstep(0.06, 0.085, length(i));
  float spark = 1.0 - smoothstep(0.012, 0.03, length(i - vec2(0.028, 0.028)));
  float lash = smoothstep(0.75, 1.05, lid) * (1.0 - smoothstep(1.4, 2.0, lid)) * smoothstep(-0.02, 0.04, e.y);
  float arch = abs(e.x) - 0.02;
  float brow = (1.0 - smoothstep(0.03, 0.058, abs(f.z - 0.33 + 2.2 * arch * arch))) * (1.0 - smoothstep(0.17, 0.23, abs(e.x)));
  float valve = length(vec2(f.y, f.z + 0.52));
  vec3 color = (look.w > 0.5 ? ${v3(L.mateSkin)} : ${v3(L.skin)}) * (1.0 - 0.38 * socket) * (1.0 + 0.15 * nose);
  color = mix(color, ${v3(L.eye)}, white);
  color *= 1.0 - 0.93 * iris * white;
  color += spark * white * 1.6;
  color *= 1.0 - 0.85 * max(brow, lash);
  color = mix(color, ${v3(L.hood)}, smoothstep(0.5, 0.56, f.z + 0.12 * f.y * f.y));
  vec3 rubber = ${v3(L.mask)} * (1.0 + 1.6 * smoothstep(0.19, 0.23, valve) * (1.0 - smoothstep(0.26, 0.3, valve)))
    + ${v3(L.crest)} * (1.0 - smoothstep(0.1, 0.14, valve));
  return mix(color, rubber, smoothstep(-0.02, 0.02, -0.14 - 1.1 * f.y * f.y - f.z));
}
vec3 cabin(vec3 p, vec3 sight) {
  vec3 way = -sight;
  way = vec3(abs(way.x) < 1e-4 ? 1e-4 : way.x, abs(way.y) < 1e-4 ? 1e-4 : way.y, abs(way.z) < 1e-4 ? 1e-4 : way.z);
  CabinHit hit = CabinHit(1e9, vec3(0.0), vec3(0.0, 0.0, 1.0), vec3(1.0), -1, 0);
  vec3 panelAt;
  vec3 panelSize;
  vec3 tubFrom;
  vec3 tubTo;
  float sill;
  int seat;
  int seats;
  if (p.x > ${g(SCOUT_GLASS_FROM)}) {
${cabGlsl(CABS[0])}
  } else {
${cabGlsl(CABS[1])}
  }
  float sweep = u_crew[0].x;
  float level = u_crew[0].y;
  float seconds = u_crew[0].z;
  for (int k = 0; k < seats; k++) {
    int row = 1 + (seat + k) * ${PILOT_ROWS};
    for (int limb = 0; limb < ${LIMBS}; limb++) {
      cabinRod(hit, p, way, u_crew[row + 2 + limb * 2], u_crew[row + 3 + limb * 2]);
    }
    vec4 head = u_crew[row];
    float r = u_crew[row + 1].z;
    if (cabinRound(hit, p, way, head.xyz, vec3(r, r * 0.95, r), ${CABIN.helmet})) {
      hit.row = row;
    }
  }
  vec3 lamp = vec3(0.0);
  vec3 matter;
  vec3 place;
  float shine = 0.0;
  float glowOnly = 0.0;
  vec3 local = hit.local;
  vec3 facing = hit.facing;
  if (hit.finish < 0) {
    vec3 far = (mix(tubFrom, tubTo, step(0.0, way)) - p) / way;
    float leave = min(far.x, min(far.y, far.z));
    int axis = far.x <= leave ? 0 : far.y <= leave ? 1 : 2;
    place = p + way * max(0.0, leave);
    facing = axis == 0 ? vec3(-sign(way.x), 0.0, 0.0) : axis == 1 ? vec3(0.0, -sign(way.y), 0.0) : vec3(0.0, 0.0, -sign(way.z));
    hit.facing = facing;
    float open = smoothstep(sill - 0.001, sill + 0.001, place.z) * (axis == 0 && way.x < 0.0 ? 0.0 : 1.0);
    float rail = (place.z - sill) / 0.0035;
    rail = axis == 1 ? exp(-rail * rail) : 0.0;
    float run = (axis == 1 ? place.x : place.y) / 0.034;
    float plate = 0.75 + 0.5 * hash3(ivec3(int(floor(run)), axis, 12));
    matter = ${v3(L.wall)} * plate * (1.0 + 0.9 * smoothstep(0.4, 0.46, abs(fract(run) - 0.5))) * (1.0 - open) + 0.4 * rail;
    lamp = ${v3(L.night)} * open;
  } else {
    place = p + way * hit.reach;
    matter = CABIN_COLOR[hit.finish];
  }
  vec3 a = abs(local);
  float edge = a.x + a.y + a.z - max(a.x, max(a.y, a.z)) - min(a.x, min(a.y, a.z));
  if (hit.finish == ${CABIN.helmet}) {
    vec4 head = u_crew[hit.row];
    vec4 look = u_crew[hit.row + 1];
    vec3 d = cabinHeadward(local, head, look);
    float w = pow(abs(d.y) / 0.84, 3.0) + pow(abs(d.z + 0.1) / 0.6, 3.0);
    float glass = d.x > 0.0 ? 1.0 - smoothstep(0.93, 0.99, w) : 0.0;
    float gasket = d.x > 0.0 ? 1.0 - smoothstep(1.2, 1.28, w) : 0.0;
    float crest = (1.0 - smoothstep(0.17, 0.2, abs(d.y))) * smoothstep(0.3, 0.34, d.z);
    float ear = length(vec2(d.x + 0.1, d.z + 0.08));
    matter = mix(matter, ${v3(L.crest)}, crest) * (0.55 + 0.45 * smoothstep(0.015, 0.035, abs(d.x + 0.12)));
    matter = mix(matter, ${v3(L.mask)} * (1.0 + smoothstep(0.2, 0.24, ear)), abs(d.y) > 0.6 ? 1.0 - smoothstep(0.3, 0.34, ear) : 0.0);
    matter = mix(matter, ${v3(L.hood)}, gasket);
    shine = 1.0 - glass;
    if (glass > 0.0) {
      vec3 n;
      matter = mix(matter, cabinFace(d, cabinHeadward(way, head, look), head.w, look, n), glass);
      float ahead = n.x * cos(look.x) + n.z * sin(look.x);
      vec3 turned = vec3(ahead * cos(head.w) - n.y * sin(head.w), n.y * cos(head.w) + ahead * sin(head.w),
        n.z * cos(look.x) - n.x * sin(look.x));
      facing = mix(facing, turned, glass);
      float across = d.y + 0.35 * d.z - sweep * 3.0;
      float bar = exp(-(across + 1.5) * (across + 1.5) / 0.04);
      float trail = exp(-(across + 1.95) * (across + 1.95) / 0.01);
      float streak = (1.0 - smoothstep(0.02, 0.08, abs(d.z - 0.3 + 0.16 * d.y * d.y))) * (1.0 - smoothstep(0.25, 0.6, abs(d.y - 0.2)));
      float graze = 1.0 + min(0.0, dot(hit.facing, way));
      lamp = glass * (cabinMirror(place, reflect(way, hit.facing), panelAt, panelSize, seconds, level) * 0.5 + ${v3(L.keyColor)} * streak * 0.34
        + ${v3(L.cool)} * (0.05 + 0.3 * graze * graze * graze + 0.75 * bar) + ${v3(L.warm)} * 0.45 * trail);
      glowOnly = 1.6 * bar;
    }
    shine = max(shine, glass * 1.4);
  } else if (hit.finish == ${CABIN.suit}) {
    float strap = abs(a.y - 0.4);
    float web = (1.0 - smoothstep(0.1, 0.12, strap)) * smoothstep(-0.3, -0.1, local.x);
    float hem = (1.0 - smoothstep(0.17, 0.2, strap)) * (1.0 - web);
    float buckle = 1.0 - smoothstep(0.08, 0.1, abs(local.z + 0.12));
    matter *= (1.0 - 0.3 * smoothstep(0.4, 1.0, sin(local.z * 13.0 + a.y * 5.0))) * (1.0 - 0.5 * hem);
    matter = mix(matter, ${v3(L.webbing)} * (1.0 + 0.5 * buckle), web);
  } else if (hit.finish == ${CABIN.sleeve} || hit.finish == ${CABIN.cuff}) {
    bool upper = hit.finish == ${CABIN.sleeve};
    float near = upper ? local.x : 1.0 - local.x;
    matter *= 1.0 - 0.35 * smoothstep(0.2, 1.0, sin(near * 40.0 + local.z * 2.0)) * smoothstep(0.45, 0.9, near);
    matter = upper ? mix(matter, ${v3(L.webbing)} * 1.3, smoothstep(0.24, 0.26, near) * (1.0 - smoothstep(0.38, 0.4, near)))
      : mix(matter, ${v3(L.mask)}, 1.0 - smoothstep(0.1, 0.12, near));
  } else if (hit.finish == ${CABIN.glove}) {
    shine = 0.25;
  } else if (hit.finish == ${CABIN.rig}) {
    shine = 0.6;
  } else if (hit.finish == ${CABIN.pack}) {
    float on = facing.x > 0.5 ? 1.0 - smoothstep(0.2, 0.3, length(vec2(a.y - 0.5, local.z * 0.8))) : 0.0;
    lamp = (local.y > 0.0 ? ${v3(L.cool)} : ${v3(L.warm)}) * on * 0.7;
    matter *= 1.0 + 1.4 * smoothstep(0.82, 0.9, edge);
  } else if (hit.finish == ${CABIN.panel}) {
    if (local.x < 0.55 && facing.x <= 0.0) {
      float v = facing.z > 0.0 ? (local.x + 1.0) / 1.55 : local.z * 0.5 + 0.5;
      lamp = cabinScreens((local.y * 0.5 + 0.5) * 3.0, v, seconds, level);
    }
    matter *= 1.0 + 2.5 * smoothstep(0.9, 0.95, edge);
  } else if (hit.finish >= 0) {
    if (hit.finish == ${CABIN.console} && facing.z > 0.0) {
      vec2 uv = local.xy * hit.size.xy / ${g(L.switchPitch)};
      vec2 off = abs(fract(uv) - 0.5);
      float pick = hash3(ivec3(ivec2(floor(uv)), 41));
      bool blinks = pick < 0.07 && fract(seconds * 1.3 + pick * 40.0) > 0.6;
      lamp = pick < ${g(L.switchLit)} && !blinks
        ? (pick < ${g(L.switchLit * 0.4)} ? ${v3(L.warm)} : ${v3(L.cool)}) * 0.9 * level
          * (1.0 - smoothstep(0.18, 0.28, off.x)) * (1.0 - smoothstep(0.12, 0.22, off.y))
        : vec3(0.0);
    }
    matter *= 1.0 + 1.8 * smoothstep(0.9, 0.95, edge);
  }
  vec3 toPanel = panelAt - vec3(panelSize.x, 0.0, -panelSize.z) - place;
  toPanel.y = panelAt.y + clamp(place.y, -panelSize.y, panelSize.y) - place.y;
  float near = dot(toPanel, toPanel);
  float glow = (max(0.0, dot(toPanel, facing) / sqrt(near + 1e-9)) + 0.12) * level / (1.0 + near / ${g(L.panelReach ** 2)}) + glowOnly;
  const vec3 key = ${v3([...L.key])};
  float sun = 1.0;
  for (int k = 0; k < seats; k++) {
    int row = 1 + (seat + k) * ${PILOT_ROWS};
    if (hit.finish != ${CABIN.helmet} || row != hit.row) {
      vec3 over = u_crew[row].xyz - place;
      float along = dot(over, key);
      float off = sqrt(max(0.0, dot(over, over) - along * along)) / u_crew[row + 1].z;
      sun *= along > 0.0 ? 0.2 + 0.8 * smoothstep(0.7, 1.35, off) : 1.0;
    }
  }
  float sunk = smoothstep(-0.075, 0.015, place.z - sill);
  sun *= 0.2 + 0.8 * sunk;
  float turnedAway = max(0.0, 1.0 + dot(hit.facing, way));
  float rim = hit.finish < 0 ? 0.0
    : turnedAway * turnedAway * turnedAway * max(0.0, 0.3 + dot(hit.facing, ${v3([...L.back])})) * (0.35 + 0.65 * sunk);
  float gloss = pow(max(0.0, dot(hit.facing, normalize(key - way))), 42.0) * sun * shine;
  return matter * (${v3(L.keyColor)} * max(0.0, dot(facing, key)) * sun
      + ${v3(L.fill)} * 1.6 * (0.62 + 0.38 * facing.z) * (0.45 + 0.55 * sunk) + ${v3(L.cool)} * glow)
    + ${v3(L.backColor)} * rim * (0.3 + matter) + ${v3(L.keyColor)} * gloss * 0.7 + lamp;
}`;
