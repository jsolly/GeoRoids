/**
 * The inventory's hero models: the hold's ore pod and silk spool, the six
 * observation satellites, and the tools a pilot switches between. Each is
 * built round the origin at about unit size, +z up, by the same modeller and
 * in the same materials as the ships. They are small hardware seen close, so
 * their shells are cut into real plates with grooves between them rather than
 * carrying the hulls' printed plating.
 */

import type { ScoutUtilityId, ShipKitId } from '../../../../shared-types';
import {
  add,
  HERO,
  type HeroMaterial,
  pick,
  type Solid,
  unit,
  type Vec2,
  type Vec3,
} from './solid';
import { stencilLength, stencilText } from './stencil';

const {
  steel,
  mech,
  lens,
  light,
  rubber,
  copper,
  amber,
  carbon,
  lamp,
  foil,
  stencil,
  enamel,
  bone,
  cell,
  heat,
  gold,
  stone,
  ice,
  rubble,
  crystal,
} = HERO;
const FORE: Vec3 = [1, 0, 0];
const AFT: Vec3 = [-1, 0, 0];
const PORT: Vec3 = [0, 1, 0];
const STBD: Vec3 = [0, -1, 0];
const UP: Vec3 = [0, 0, 1];
const DOWN: Vec3 = [0, 0, -1];

/**
 * A course of `count` curved plates round a body lying along x at height `z`, with a groove
 * between neighbours and a bolt near each corner.
 */
function plating(
  s: Solid,
  z: number,
  x: Vec2,
  radius: Vec2,
  count: number,
  material: (k: number) => HeroMaterial,
  options: { lift?: number; from?: number; gap?: number; bolt?: number } = {}
): void {
  const { lift = 0.012, from = 0, gap = 3.2, bolt = 0.0065 } = options;
  const step = 360 / count;
  for (let k = 0; k < count; k++) {
    const sweep: Vec2 = [from + k * step + gap / 2, from + (k + 1) * step - gap / 2];
    s.shell([0, 0, z], FORE, x, radius, sweep, lift, material(k));
    for (const edge of [sweep[0] + 5, sweep[1] - 5]) {
      const angle = (edge * Math.PI) / 180;
      // The modeller measures round +x from +z toward -y.
      const out: Vec3 = [0, -Math.sin(angle), Math.cos(angle)];
      for (const [end, inset] of [
        [0, 0.018],
        [1, -0.018],
      ] as const) {
        const at: Vec3 = [
          x[end] + inset,
          out[1] * (radius[end] + lift - 0.001),
          z + out[2] * (radius[end] + lift - 0.001),
        ];
        s.bolts(at, at, out, 1, bolt, mech);
      }
    }
  }
}

/** Text on a surface, its middle at `centre`. */
function label(
  s: Solid,
  text: string,
  centre: Vec3,
  along: Vec3,
  normal: Vec3,
  height: number,
  material: HeroMaterial = stencil
): void {
  const run = unit(along);
  const n = unit(normal);
  // The text's up is square to its run, across the surface.
  const up: Vec3 = [
    n[1] * run[2] - n[2] * run[1],
    n[2] * run[0] - n[0] * run[2],
    n[0] * run[1] - n[1] * run[0],
  ];
  // `stencilText` starts at the top corner.
  const at = add(add(centre, run, -stencilLength(text, height) / 2), up, height / 2);
  stencilText(s, text, at, along, normal, height, material);
}

/** The belt's minerals, how much of a lump each fills, and whether it grows in points. */
const ORES = [
  { mineral: gold, share: 0.6, points: false },
  { mineral: ice, share: 0.75, points: true },
  { mineral: rubble, share: 0.65, points: false },
  { mineral: crystal, share: 0.7, points: true },
] as const;

/** A lump of ore: one mineral breaking out of the stone it was dug from. */
function nugget(s: Solid, at: Vec3, size: number, seed: number): void {
  const { mineral, share, points } = ORES[seed % ORES.length] as (typeof ORES)[number];
  const sides = 7;
  const rings: Vec3[][] = [];
  for (const [r, z] of [
    [0.3, -0.85],
    [0.82, -0.5],
    [1, -0.05],
    [0.84, 0.42],
    [0.36, 0.86],
  ] as const) {
    rings.push(
      Array.from({ length: sides }, (_, k): Vec3 => {
        const angle = ((k + z * 0.5) / sides) * Math.PI * 2 + seed;
        const jitter = 0.7 + 0.5 * pick(seed * 97, k * 7 + Math.round(z * 10) + 20);
        return [
          at[0] + Math.cos(angle) * r * size * jitter,
          at[1] + Math.sin(angle) * r * size * jitter,
          at[2] + z * size * (0.78 + 0.34 * pick(seed * 31, k)),
        ];
      })
    );
  }
  s.skin(rings, (band, side) => (pick(seed * 13, band * sides + side) < share ? mineral : stone));
  if (points) {
    for (let k = 0; k < 4; k++) {
      const angle = pick(seed, k) * Math.PI * 2;
      const dir: Vec3 = [Math.cos(angle) * 0.8, Math.sin(angle) * 0.8, 0.5 + pick(seed, k + 9)];
      const width = size * (0.12 + 0.1 * pick(seed, k + 20));
      s.turned(
        add(at, unit(dir), size * 0.55),
        dir,
        [
          [0, width],
          [size * 0.45, width * 0.9],
          [size * 0.75, 0.001],
        ],
        mineral,
        { sides: 5, crease: 0.99 }
      );
    }
  }
}

/** Where the load lies, from the bottom of the pod up. */
const LOAD: readonly (readonly [number, number, number, number])[] = [
  [-0.4, -0.12, 0.2, 0.17],
  [0.38, 0.1, 0.2, 0.17],
  [0.02, -0.1, 0.19, 0.16],
  [-0.2, 0.16, 0.21, 0.14],
  [0.2, 0.2, 0.2, 0.12],
  [0.44, -0.18, 0.21, 0.13],
  [-0.48, 0.17, 0.25, 0.12],
  [0.2, -0.2, 0.27, 0.13],
  [-0.2, -0.2, 0.3, 0.13],
  [-0.38, 0.03, 0.42, 0.17],
  [0.02, 0.1, 0.4, 0.17],
  [0.36, -0.03, 0.42, 0.16],
  [-0.14, -0.14, 0.47, 0.15],
  [0.2, 0.16, 0.45, 0.13],
  [0.16, -0.1, 0.55, 0.13],
  [-0.24, 0.1, 0.57, 0.12],
  [0.02, 0.0, 0.64, 0.13],
  [0.34, 0.1, 0.57, 0.1],
];

/** How full a pod is drawn: 0 is bare gratings, the last is heaped. */
const POD_FILLS = [0, 1, 2, 3, 4, 5, 6] as const;
type PodFill = (typeof POD_FILLS)[number];

/** A ship's pod for a hold with `cargo` of `capacity` aboard. Only a hold with nothing in it is bare. */
export function podModel(kitId: ShipKitId, cargo: number, capacity: number): OrePodId {
  const share = Math.min(1, cargo / capacity);
  const filled = POD_FILLS[Math.ceil(share * (POD_FILLS.length - 1))];
  if (filled === undefined) {
    throw new Error(`No ore pod holds ${cargo} of ${capacity}`);
  }
  return `ore-pod-${kitId}-${filled}`;
}

type OrePodId = `ore-pod-${ShipKitId}-${PodFill}`;

/** Where the Scout's load lies, from the bottom of its drum up. */
const DRUM_LOAD: readonly (readonly [number, number, number, number])[] = [
  [-0.11, -0.1, 0.28, 0.17],
  [0.14, 0.02, 0.28, 0.16],
  [-0.06, 0.15, 0.3, 0.14],
  [0.08, -0.17, 0.36, 0.13],
  [-0.16, 0.05, 0.46, 0.15],
  [0.12, 0.12, 0.47, 0.15],
  [0.03, -0.1, 0.52, 0.16],
  [-0.05, 0.08, 0.62, 0.14],
];

/** The Scout's ore hold: one small drum on three feet, a third of what the Hauler's crate takes. */
function oreDrum(s: Solid, filled: PodFill): void {
  const [floor, lip, wide] = [0.06, 0.56, 0.36];
  s.turned(
    [0, 0, 0],
    UP,
    [
      [floor - 0.03, 0.2],
      [floor, wide - 0.05],
      [floor + 0.035, wide],
      [floor + 0.09, wide],
      [floor + 0.095, wide - 0.016],
      [floor + 0.165, wide - 0.016],
      [floor + 0.17, wide - 0.006],
      [floor + 0.4, wide - 0.006],
      [floor + 0.405, wide - 0.016],
      [floor + 0.445, wide - 0.016],
      [floor + 0.45, wide + 0.012],
      [lip - 0.012, wide + 0.012],
      [lip, wide],
      [lip, wide - 0.03],
      [lip - 0.03, wide - 0.045],
      [floor + 0.03, wide - 0.045],
      [floor + 0.02, 0],
    ],
    (band) =>
      band < 4
        ? steel
        : band === 5
          ? carbon
          : band < 8
            ? enamel
            : band < 10
              ? carbon
              : band < 13
                ? amber
                : mech
  );
  s.boltRing([0, 0, floor + 0.15], UP, wide - 0.008, 24, 0.009, mech);
  // Six staves over the paint, every other one with its vent.
  for (let k = 0; k < 6; k++) {
    s.within({ turn: [k * 60 + 30, 0, 0] }, () => {
      s.box([wide - 0.002, 0, floor + 0.285], [0.034, 0.05, 0.37], steel, { bevel: 0.01 });
      s.bolts(
        [wide + 0.015, 0, floor + 0.14],
        [wide + 0.015, 0, floor + 0.43],
        FORE,
        3,
        0.011,
        mech
      );
    });
  }
  // Feet, and the three clamps that hold it in the Scout's belly.
  for (const turn of [90, 210, 330]) {
    s.within({ turn: [turn, 0, 0] }, () => {
      s.box([wide - 0.04, 0, 0.02], [0.15, 0.12, 0.1], mech, { bevel: 0.018 });
      s.box([wide - 0.02, 0, -0.035], [0.18, 0.15, 0.028], rubber, { bevel: 0.008 });
      s.box([wide + 0.03, 0, lip - 0.045], [0.06, 0.1, 0.12], amber, { bevel: 0.015 });
      s.ring([wide + 0.062, 0, lip + 0.03], PORT, 0.034, 0.01, steel);
    });
  }
  // The hose that fills it, with its gauge.
  s.pipe(
    [
      [-0.2, 0.31, 0.12],
      [-0.27, 0.36, 0.16],
      [-0.3, 0.33, 0.42],
      [-0.24, 0.27, 0.6],
      [-0.15, 0.2, 0.64],
    ],
    0.022,
    copper
  );
  // One bail over the mouth, with its grip and a work lamp.
  s.pipe(
    [
      [0, -wide - 0.02, 0.5],
      [0, -wide + 0.01, 0.74],
      [0, -0.2, 0.94],
      [0, 0, 0.99],
      [0, 0.2, 0.94],
      [0, wide - 0.01, 0.74],
      [0, wide + 0.02, 0.5],
    ],
    0.02,
    steel
  );
  s.rod([0, -0.12, 0.988], [0, 0.12, 0.988], 0.034, rubber);
  s.box([0.03, 0, 0.94], [0.04, 0.12, 0.03], lamp, { bevel: 0.008 });
  s.pair(() => {
    s.turned(
      [0, wide - 0.012, 0.51],
      PORT,
      [
        [0, 0.05],
        [0.045, 0.05],
        [0.055, 0.036],
        [0.055, 0],
      ],
      mech
    );
  });
  const lumps = Math.ceil((DRUM_LOAD.length * filled) / (POD_FILLS.length - 1));
  for (const [k, [x, y, z, r]] of DRUM_LOAD.slice(0, lumps).entries()) {
    nugget(s, [x, y, z], r, k + 1);
  }
}

/** The Hauler's ore hold: a long caged crate of three bays, `filled` of the way to heaped. */
function oreCrate(s: Solid, filled: PodFill): void {
  const [hx, hy] = [0.66, 0.39];
  // Floor pan and grating: what an empty pod shows.
  s.box([0, 0, 0.055], [hx * 2, hy * 2, 0.05], mech, { bevel: 0.014 });
  for (let k = 0; k < 15; k++) {
    s.box([-0.56 + k * 0.08, 0, 0.092], [0.018, 0.68, 0.022], steel, { bevel: 0.004 });
  }
  for (const y of [-0.22, 0, 0.22]) {
    s.box([0, y, 0.09], [1.2, 0.022, 0.03], carbon, { bevel: 0.004 });
  }
  // Skids.
  s.pair(() => {
    s.box([0, 0.26, 0.012], [1.3, 0.09, 0.05], carbon, { bevel: 0.014 });
    for (const x of [-0.5, 0, 0.5]) {
      s.box([x, 0.26, -0.022], [0.16, 0.12, 0.025], rubber, { bevel: 0.006 });
    }
  });
  // Side walls: three pressed panels a side in a steel frame, their inner faces ribbed.
  s.pair(() => {
    for (const x of [-0.42, 0, 0.42]) {
      s.box([x, hy, 0.24], [0.36, 0.035, 0.28], enamel, { bevel: 0.016 });
      s.box([x, hy + 0.02, 0.24], [0.27, 0.018, 0.19], x === 0 ? stencil : carbon, {
        bevel: 0.009,
      });
      if (x !== 0) {
        s.vent([x, hy + 0.0295, 0.24], FORE, PORT, [0.2, 0.12], 8);
      }
      s.bolts([x - 0.155, hy + 0.0175, 0.35], [x + 0.155, hy + 0.0175, 0.35], PORT, 4, 0.0085);
      s.bolts([x - 0.155, hy + 0.0175, 0.13], [x + 0.155, hy + 0.0175, 0.13], PORT, 4, 0.0085);
      s.box([x, hy - 0.022, 0.24], [0.3, 0.014, 0.2], mech, { bevel: 0.005 });
    }
    label(s, 'ORE', [0, hy + 0.0295, 0.25], AFT, PORT, 0.075, rubber);
    for (const x of [-0.21, 0.21]) {
      s.box([x, hy + 0.006, 0.24], [0.055, 0.075, 0.36], steel, { bevel: 0.013 });
      s.bolts([x, hy + 0.044, 0.12], [x, hy + 0.044, 0.36], PORT, 3, 0.011, mech);
    }
    s.box([0, hy, 0.402], [1.24, 0.06, 0.04], steel, { bevel: 0.012 });
    s.box([0, hy + 0.034, 0.402], [1.1, 0.012, 0.012], light, { bevel: 0.003 });
    s.pipe(
      [
        [-0.6, hy + 0.06, 0.07],
        [-0.2, hy + 0.07, 0.06],
        [0.2, hy + 0.07, 0.06],
        [0.6, hy + 0.06, 0.07],
      ],
      0.014,
      copper
    );
    for (const x of [-0.5, -0.1, 0.3]) {
      s.box([x, hy + 0.062, 0.065], [0.03, 0.045, 0.04], mech, { bevel: 0.006 });
    }
  });
  // End walls: a hazard-striped tailgate forward, a coupling and gauge aft.
  for (const end of [-1, 1] as const) {
    const out: Vec3 = [end, 0, 0];
    s.box([end * hx, 0, 0.24], [0.035, 0.6, 0.28], end === 1 ? bone : enamel, { bevel: 0.014 });
    s.box([end * hx, 0, 0.402], [0.06, 0.66, 0.04], steel, { bevel: 0.012 });
    s.bolts([end * (hx + 0.0175), -0.26, 0.35], [end * (hx + 0.0175), 0.26, 0.35], out, 6, 0.009);
    s.bolts([end * (hx + 0.0175), -0.26, 0.13], [end * (hx + 0.0175), 0.26, 0.13], out, 6, 0.009);
  }
  s.hazard([hx + 0.018, 0, 0.29], PORT, FORE, [0.44, 0.06], 9);
  s.box([hx + 0.03, 0, 0.19], [0.03, 0.2, 0.035], steel, { bevel: 0.008 });
  s.pipe(
    [
      [hx + 0.02, -0.12, 0.2],
      [hx + 0.075, -0.1, 0.185],
      [hx + 0.075, 0.1, 0.185],
      [hx + 0.02, 0.12, 0.2],
    ],
    0.012,
    amber
  );
  s.turned(
    [-hx - 0.017, 0.12, 0.24],
    AFT,
    [
      [0, 0.09],
      [0.02, 0.095],
      [0.04, 0.08],
      [0.055, 0.05],
      [0.09, 0.05],
      [0.095, 0.036],
      [0.04, 0.03],
    ],
    (band) => (band < 2 ? steel : band < 5 ? copper : rubber),
    { caps: [null, rubber] }
  );
  s.hatch([-hx - 0.0175, -0.13, 0.24], PORT, AFT, [0.2, 0.13], carbon);
  // Corner castings with lifting eyes.
  for (const x of [-hx, hx]) {
    for (const y of [-hy, hy]) {
      s.box([x, y, 0.23], [0.12, 0.12, 0.44], amber, { bevel: 0.022 });
      s.box([x, y, 0.23], [0.128, 0.128, 0.05], mech, { bevel: 0.01 });
      s.box([x, y, 0.455], [0.1, 0.1, 0.03], steel, { bevel: 0.01 });
      s.ring([x, y, 0.5], PORT, 0.032, 0.009, steel);
      s.bolts(
        [x + Math.sign(x) * 0.06, y, 0.12],
        [x + Math.sign(x) * 0.06, y, 0.36],
        [Math.sign(x), 0, 0],
        2,
        0.013,
        mech
      );
    }
  }
  // Roll cage over the load, with cross braces and a work lamp.
  for (const x of [-0.56, 0, 0.56]) {
    s.pipe(
      [
        [x, -hy, 0.4],
        [x, -hy + 0.02, 0.62],
        [x, -0.24, 0.76],
        [x, 0, 0.79],
        [x, 0.24, 0.76],
        [x, hy - 0.02, 0.62],
        [x, hy, 0.4],
      ],
      0.018,
      x === 0 ? steel : carbon
    );
    s.pair(() => {
      s.turned(
        [x, hy, 0.4],
        UP,
        [
          [0.01, 0.036],
          [0.04, 0.034],
          [0.05, 0.022],
        ],
        steel
      );
    });
  }
  s.rod([-0.58, 0, 0.79], [0.58, 0, 0.79], 0.017, steel);
  s.pair(() => {
    s.rod([-0.56, 0.3, 0.71], [0, 0.3, 0.71], 0.011, steel);
    s.rod([0, 0.3, 0.71], [0.56, 0.3, 0.71], 0.011, steel);
  });
  s.box([0, 0, 0.82], [0.17, 0.09, 0.045], mech, { bevel: 0.012 });
  s.box([0, 0, 0.794], [0.12, 0.05, 0.012], lamp, { bevel: 0.004 });
  // The haul.
  const lumps = Math.ceil((LOAD.length * filled) / (POD_FILLS.length - 1));
  for (const [k, [x, y, z, r]] of LOAD.slice(0, lumps).entries()) {
    nugget(s, [x, y, z], r, k + 1);
  }
}

/** Spider silk: glowing thread wound on a cradle-mounted spool, a loose end trailing off. */
function silkSpool(s: Solid): void {
  const wound: (readonly [number, number])[] = [[0, 0.2]];
  const turns = 22;
  const pitch = 0.79 / turns;
  for (let k = 0; k < turns; k++) {
    const swell = 0.31 + 0.045 * Math.sin(((k + 0.5) / turns) * Math.PI);
    wound.push(
      [k * pitch, swell],
      [(k + 0.25) * pitch, swell + 0.013],
      [(k + 0.75) * pitch, swell + 0.013]
    );
  }
  wound.push([0.79, 0.2]);
  s.turned([0, -0.395, 0.5], PORT, wound, (band) => (band % 12 === 2 ? light : bone));
  s.pair(() => {
    // Flange: a steel tyre on a spoked enamel wheel, holes cut to lighten it.
    s.turned(
      [0, 0.4, 0.5],
      PORT,
      [
        [0, 0.42],
        [0.012, 0.455],
        [0.05, 0.455],
        [0.062, 0.42],
        [0.05, 0.385],
      ],
      steel
    );
    s.turned(
      [0, 0.4, 0.5],
      PORT,
      [
        [0.0, 0.4],
        [0.035, 0.4],
        [0.04, 0.36],
        [0.04, 0.17],
      ],
      carbon
    );
    s.boltRing([0, 0.461, 0.5], PORT, 0.42, 18, 0.0105, mech);
    s.ring([0, 0.446, 0.5], PORT, 0.345, 0.012, amber);
    for (let k = 0; k < 6; k++) {
      s.within({ at: [0, 0.448, 0.5], turn: [0, k * 60, 0] }, () => {
        s.box([0, 0, 0.24], [0.07, 0.03, 0.2], enamel, { bevel: 0.011, taper: [0.72, 1] });
        s.bolts([0, 0.015, 0.3], [0, 0.015, 0.18], PORT, 2, 0.009);
      });
    }
    s.turned(
      [0, 0.43, 0.5],
      PORT,
      [
        [0, 0.15],
        [0.03, 0.15],
        [0.045, 0.12],
        [0.05, 0.085],
        [0.1, 0.08],
        [0.11, 0.055],
        [0.2, 0.05],
      ],
      (band) => (band < 2 ? steel : band < 4 ? mech : copper)
    );
    s.boltRing([0, 0.475, 0.5], PORT, 0.125, 8, 0.012);
    // Cradle: a braced trestle with a pillow block on top.
    for (const x of [-1, 1]) {
      s.within({ at: [x * 0.25, 0.6, 0.25], turn: [0, x * -27, 0] }, () => {
        s.box([0, 0, 0], [0.075, 0.05, 0.58], enamel, { bevel: 0.013 });
        s.box([0, 0.026, 0], [0.036, 0.014, 0.44], carbon, { bevel: 0.004 });
      });
      s.box([x * 0.4, 0.6, 0.0], [0.17, 0.15, 0.045], mech, { bevel: 0.012 });
      s.bolts([x * 0.45, 0.6, 0.022], [x * 0.35, 0.6, 0.022], UP, 2, 0.014);
    }
    s.box([0, 0.6, 0.18], [0.36, 0.036, 0.05], steel, { bevel: 0.01 });
    s.box([0, 0.6, 0.5], [0.2, 0.09, 0.18], mech, { bevel: 0.024 });
    s.turned(
      [0, 0.645, 0.5],
      PORT,
      [
        [0, 0.07],
        [0.015, 0.066],
        [0.02, 0.03],
      ],
      amber
    );
    s.bolts([-0.075, 0.645, 0.56], [0.075, 0.645, 0.56], PORT, 2, 0.013);
    s.bolts([-0.075, 0.645, 0.44], [0.075, 0.645, 0.44], PORT, 2, 0.013);
  });
  for (const x of [-0.36, 0.36]) {
    s.rod([x, -0.58, 0.035], [x, 0.58, 0.035], 0.024, steel);
  }
  // Drive motor and its belt housing under the drum.
  s.turned(
    [-0.18, -0.2, 0.1],
    PORT,
    [
      [0, 0.05],
      [0.02, 0.075],
      [0.3, 0.075],
      [0.32, 0.05],
    ],
    (band) => (band === 1 ? copper : mech)
  );
  s.box([0.1, 0, 0.055], [0.26, 0.3, 0.07], carbon, { bevel: 0.014 });
  s.vent([0.1, 0, 0.091], FORE, UP, [0.17, 0.2], 7);
  // Tensioner arm with the running thread.
  s.pipe(
    [
      [0.36, 0.3, 0.05],
      [0.47, 0.26, 0.3],
      [0.55, 0.14, 0.6],
    ],
    0.017,
    steel
  );
  s.box([0.36, 0.3, 0.06], [0.08, 0.08, 0.08], amber, { bevel: 0.014 });
  s.turned(
    [0.55, 0.06, 0.62],
    PORT,
    [
      [0, 0.062],
      [0.012, 0.064],
      [0.026, 0.04],
      [0.054, 0.04],
      [0.068, 0.064],
      [0.08, 0.062],
    ],
    copper
  );
  s.pipe(
    [
      [0.16, 0.08, 0.83],
      [0.38, 0.09, 0.75],
      [0.58, 0.1, 0.665],
      [0.68, 0.05, 0.4],
      [0.62, -0.1, 0.1],
      [0.76, -0.28, 0.02],
      [0.62, -0.42, 0.012],
    ],
    0.0085,
    light,
    8,
    8
  );
}

/** The Survey Probe: a long-range sensor round in its launch cradle, nose uncapped. */
function surveyProbe(s: Solid): void {
  const z = 0.46;
  // The inner body the plates stand on.
  s.turned(
    [-0.62, 0, z],
    FORE,
    [
      [0, 0.12],
      [0.04, 0.15],
      [0.3, 0.158],
      [0.98, 0.158],
      [1.02, 0.15],
    ],
    mech,
    { caps: [mech, mech] }
  );
  // Three courses of plates: drive section, electronics bay and sensor collar.
  plating(s, z, [-0.585, -0.34], [0.148, 0.158], 6, (k) => (k % 3 === 0 ? carbon : bone), {
    lift: 0.014,
    from: 30,
  });
  s.turned(
    [-0.33, 0, z],
    FORE,
    [
      [0, 0.158],
      [0.004, 0.172],
      [0.034, 0.172],
      [0.038, 0.158],
    ],
    steel
  );
  plating(s, z, [-0.28, 0.13], [0.158, 0.158], 6, (k) => (k === 2 ? bone : enamel), {
    lift: 0.017,
    from: 0,
  });
  s.turned(
    [0.142, 0, z],
    FORE,
    [
      [0, 0.158],
      [0.004, 0.18],
      [0.05, 0.18],
      [0.054, 0.158],
    ],
    amber
  );
  s.boltRing([0.196, 0, z], FORE, 0.169, 12, 0.0075, mech);
  plating(s, z, [0.215, 0.36], [0.158, 0.156], 8, (k) => (k % 2 === 0 ? bone : carbon), {
    lift: 0.013,
    from: 22.5,
  });
  // Eight lens windows let into the collar.
  for (let k = 0; k < 8; k++) {
    if (k % 2 === 1) {
      s.within({ at: [0, 0, z], turn: [0, 0, k * 45 + 45] }, () => {
        s.turned(
          [0.288, 0, 0.166],
          UP,
          [
            [0, 0.034],
            [0.012, 0.034],
            [0.016, 0.026],
            [0.008, 0.024],
          ],
          (band) => (band < 3 ? steel : lens),
          { caps: [null, lens] }
        );
      });
    }
  }
  // Sensor head: a gimballed turret behind a cage of guard hoops.
  s.turned(
    [0.36, 0, z],
    FORE,
    [
      [0, 0.17],
      [0.012, 0.176],
      [0.036, 0.172],
      [0.046, 0.14],
      [0.05, 0.11],
    ],
    steel
  );
  s.turned(
    [0.4, 0, z],
    FORE,
    [
      [0, 0.105],
      [0.03, 0.112],
      [0.075, 0.108],
      [0.12, 0.09],
      [0.15, 0.066],
      [0.158, 0.05],
    ],
    (band) => (band === 1 ? copper : carbon),
    { caps: [null, mech] }
  );
  s.turned(
    [0.545, 0, z],
    FORE,
    [
      [0, 0.052],
      [0.02, 0.056],
      [0.045, 0.056],
      [0.05, 0.047],
      [0.036, 0.043],
    ],
    (band) => (band < 3 ? steel : rubber),
    { caps: [null, lens] }
  );
  for (const [y, dz, r] of [
    [0.062, 0.03, 0.021],
    [-0.058, 0.036, 0.019],
    [0.0, -0.066, 0.022],
  ] as const) {
    s.turned(
      [0.5, y, z + dz],
      FORE,
      [
        [0, r],
        [0.035, r],
        [0.038, r * 0.8],
        [0.028, r * 0.74],
      ],
      (band) => (band < 2 ? amber : rubber),
      { caps: [null, y === 0 ? light : lens] }
    );
  }
  for (let k = 0; k < 6; k++) {
    s.within({ at: [0.375, 0, z], turn: [0, 0, 30 + k * 60] }, () => {
      s.pipe(
        [
          [0, 0, 0.162],
          [0.1, 0, 0.165],
          [0.2, 0, 0.13],
          [0.275, 0, 0.062],
        ],
        0.0078,
        steel
      );
      s.box([0.012, 0, 0.172], [0.05, 0.034, 0.022], mech, { bevel: 0.005 });
    });
  }
  s.ring([0.645, 0, z], FORE, 0.066, 0.01, steel);
  s.ring([0.56, 0, z], FORE, 0.137, 0.006, steel);
  // Folding fins: a hinged root, a framed blade with lightening slots and a lit tip.
  for (let k = 0; k < 4; k++) {
    s.within({ at: [-0.46, 0, z], turn: [0, 0, 45 + k * 90] }, () => {
      s.box([-0.01, 0, 0.18], [0.21, 0.056, 0.03], steel, { bevel: 0.008 });
      for (const x of [-0.08, 0, 0.08]) {
        s.rod([x - 0.022, 0, 0.202], [x + 0.022, 0, 0.202], 0.015, copper);
      }
      s.plate(
        [
          [0.1, 0.205],
          [-0.02, 0.4],
          [-0.19, 0.42],
          [-0.12, 0.205],
        ],
        'xz',
        -0.0095,
        0.0095,
        enamel,
        { bevel: 0.005, edge: steel }
      );
      for (const side of [-1, 1] as const) {
        s.plate(
          [
            [0.055, 0.225],
            [-0.032, 0.372],
            [-0.09, 0.378],
            [-0.05, 0.225],
          ],
          'xz',
          side * 0.0085,
          side * 0.0135,
          carbon,
          { bevel: 0.0025 }
        );
        s.bolts(
          [-0.085, side * 0.0095, 0.235],
          [-0.145, side * 0.0095, 0.395],
          [0, side, 0],
          4,
          0.0065
        );
      }
      s.rod([0.1, 0, 0.21], [-0.02, 0, 0.402], 0.0105, steel);
      s.rod([-0.03, 0, 0.408], [-0.19, 0, 0.427], 0.0115, k < 2 ? light : amber);
    });
  }
  // Drive: a heat-stained bell in a gimbal ring, with four vernier jets.
  s.ring([-0.635, 0, z], FORE, 0.118, 0.013, steel);
  const bell: readonly Vec2[] = [
    [0, 0.05],
    [0.03, 0.042],
    [0.07, 0.056],
    [0.12, 0.078],
    [0.17, 0.095],
    [0.176, 0.088],
    [0.12, 0.068],
    [0.05, 0.034],
  ];
  s.turned([-0.62, 0, z], AFT, bell, (band) => (band < 5 ? heat : HERO.bore), {
    caps: [mech, HERO.hot],
    tone: (ring) => (ring < 5 ? ring / 4.4 : (ring - 5) / 2.2),
  });
  for (let k = 0; k < 4; k++) {
    s.within({ at: [-0.6, 0, z], turn: [0, 0, k * 90] }, () => {
      s.rod([0.02, 0, 0.1], [-0.085, 0, 0.07], 0.009, copper);
      s.turned(
        [-0.02, 0, 0.128],
        AFT,
        [
          [0, 0.012],
          [0.02, 0.014],
          [0.045, 0.021],
          [0.04, 0.012],
        ],
        steel
      );
    });
  }
  // Along the back: an electronics hatch, a data conduit in clips, a whip mast.
  s.hatch([-0.06, 0, z + 0.1745], FORE, UP, [0.2, 0.085], carbon);
  s.within({ at: [0, 0, z], turn: [0, 0, 58] }, () => {
    s.pipe(
      [
        [-0.5, 0, 0.18],
        [-0.36, 0, 0.196],
        [-0.1, 0, 0.19],
        [0.12, 0, 0.196],
        [0.24, 0, 0.186],
        [0.34, 0, 0.17],
      ],
      0.0105,
      copper
    );
    for (const x of [-0.24, -0.02]) {
      s.box([x, 0, 0.187], [0.026, 0.042, 0.03], mech, { bevel: 0.005 });
    }
  });
  s.within({ at: [0, 0, z], turn: [0, 0, -58] }, () => {
    label(s, 'SP-01', [-0.06, 0, 0.1758], FORE, UP, 0.048);
    s.mark([-0.24, 0, 0.1758], [0, 1, 0], UP, [0.09, 0.016], amber);
  });
  s.vent([-0.07, -0.1755, z], FORE, STBD, [0.2, 0.06], 10);
  s.vent([-0.07, 0.1755, z], FORE, PORT, [0.2, 0.06], 10);
  s.rod([-0.3, 0.05, z + 0.16], [-0.42, 0.09, z + 0.44], 0.0048, steel);
  s.turned(
    [-0.42, 0.09, z + 0.435],
    [-0.35, 0.12, 0.9],
    [
      [0, 0.008],
      [0.012, 0.012],
      [0.026, 0.006],
    ],
    light
  );
  // Cradle: two clamp rings on splayed tube legs, tied by rails and a brace.
  for (const x of [-0.2, 0.27]) {
    s.ring([x, 0, z], FORE, 0.192, 0.0165, carbon, { depth: 0.03 });
    s.ring([x, 0, z], FORE, 0.192, 0.0185, steel, { depth: 0.012 });
    s.box([x, 0, z + 0.213], [0.07, 0.07, 0.034], amber, { bevel: 0.01 });
    s.bolts([x - 0.02, 0, z + 0.23], [x + 0.02, 0, z + 0.23], UP, 2, 0.009);
    s.pair(() => {
      s.box([x, 0.165, z - 0.115], [0.08, 0.07, 0.06], mech, { bevel: 0.012 });
      s.rod([x, 0.17, z - 0.12], [x, 0.27, 0.05], 0.019, steel);
      s.rod([x, 0.06, z - 0.19], [x, 0.245, 0.09], 0.011, steel);
      s.box([x, 0.272, 0.045], [0.12, 0.09, 0.045], mech, { bevel: 0.012 });
      s.bolts([x - 0.038, 0.272, 0.067], [x + 0.038, 0.272, 0.067], UP, 2, 0.011);
    });
    s.rod([x, -0.235, 0.11], [x, 0.235, 0.11], 0.012, steel);
  }
  s.pair(() => {
    s.box([0.035, 0.272, 0.012], [0.9, 0.055, 0.034], enamel, { bevel: 0.01 });
    s.hazard([0.42, 0.272, 0.029], FORE, UP, [0.1, 0.045], 4);
    s.hazard([-0.35, 0.272, 0.029], FORE, UP, [0.1, 0.045], 4);
    s.rod([-0.2, 0.252, 0.09], [0.27, 0.178, z - 0.13], 0.0085, steel);
  });
  // The umbilical, coiled off to starboard.
  s.box([-0.02, -0.15, z - 0.105], [0.09, 0.05, 0.05], amber, { bevel: 0.01 });
  s.pipe(
    [
      [-0.02, -0.17, z - 0.12],
      [-0.03, -0.3, z - 0.24],
      [0.0, -0.4, 0.06],
      [0.14, -0.46, 0.022],
      [0.24, -0.38, 0.022],
      [0.14, -0.33, 0.026],
      [0.06, -0.41, 0.036],
      [0.16, -0.5, 0.03],
      [0.4, -0.5, 0.018],
    ],
    0.0145,
    rubber
  );
}

/**
 * A solar wing along +y from `root`: hinged panels of blue cells in thin steel
 * frames, on a yoke, with the harness run down the back of the hinge line.
 */
function solarWing(s: Solid, root: number, panels: number, width: number, length: number): void {
  s.turned(
    [0, root - 0.07, 0],
    PORT,
    [
      [0, 0.034],
      [0.02, 0.038],
      [0.05, 0.038],
      [0.056, 0.018],
    ],
    steel
  );
  for (const side of [-1, 1]) {
    s.rod([0, root - 0.02, 0], [side * width * 0.34, root + 0.045, 0], 0.0085, steel);
  }
  for (let k = 0; k < panels; k++) {
    const y0 = root + 0.045 + k * (length + 0.026);
    const middle = y0 + length / 2;
    s.box([0, middle, 0], [width, length, 0.016], carbon, { bevel: 0.004 });
    // Frame rails.
    for (const side of [-1, 1]) {
      s.box([side * (width / 2 - 0.007), middle, 0.002], [0.014, length, 0.024], steel, {
        bevel: 0.004,
      });
      s.box([0, middle + side * (length / 2 - 0.006), 0.002], [width, 0.012, 0.022], steel, {
        bevel: 0.0035,
      });
    }
    const columns = Math.max(3, Math.round((width - 0.03) / 0.075));
    const rows = Math.max(2, Math.round((length - 0.026) / 0.055));
    const [w, h] = [(width - 0.032) / columns, (length - 0.028) / rows];
    for (let i = 0; i < columns; i++) {
      for (let j = 0; j < rows; j++) {
        const x = -width / 2 + 0.016 + (i + 0.5) * w;
        const y = y0 + 0.014 + (j + 0.5) * h;
        s.mark([x, y, 0.0074], FORE, UP, [w - 0.006, h - 0.006], cell);
      }
      // The busbar down each string.
      const x = -width / 2 + 0.016 + (i + 0.5) * w;
      s.mark([x, middle, 0.0086], PORT, UP, [length - 0.03, 0.0022], steel);
    }
    // Hinges to the next panel.
    if (k + 1 < panels) {
      for (const x of [-0.32, 0.32]) {
        s.rod(
          [x * width - 0.022, y0 + length + 0.013, 0],
          [x * width + 0.022, y0 + length + 0.013, 0],
          0.0125,
          copper
        );
      }
    }
  }
}

/** An avionics box: a finned lid, a connector plate, bolted feet. */
function avionics(s: Solid, at: Vec3, size: Vec3, material: HeroMaterial): void {
  const [x, y, z] = at;
  const [l, w, h] = size;
  s.box([x, y, z + h / 2], size, material, { bevel: 0.008 });
  const fins = Math.max(3, Math.round(l / 0.024));
  for (let k = 0; k < fins; k++) {
    const along = x - l / 2 + ((k + 0.5) / fins) * l;
    s.box([along, y + w * 0.08, z + h + 0.007], [0.007, w * 0.66, 0.016], material, {
      bevel: 0.002,
    });
  }
  s.box([x, y - w / 2 - 0.004, z + h * 0.45], [l * 0.7, 0.012, h * 0.5], steel, { bevel: 0.003 });
  s.bolts(
    [x - l * 0.22, y - w / 2 - 0.01, z + h * 0.45],
    [x + l * 0.22, y - w / 2 - 0.01, z + h * 0.45],
    STBD,
    3,
    0.008,
    copper
  );
}

/** Three reaction wheels in their drums, each leaning its own way. */
function wheels(s: Solid, at: Vec3, reach: number): void {
  for (let k = 0; k < 3; k++) {
    const angle = (k / 3) * Math.PI * 2 + 0.5;
    const out: Vec3 = [Math.cos(angle), Math.sin(angle), 0];
    const from = add(at, out, reach);
    s.turned(
      from,
      [out[0] * 0.45, out[1] * 0.45, 1],
      [
        [-0.02, 0.04],
        [0, 0.05],
        [0.028, 0.05],
        [0.036, 0.042],
        [0.036, 0.018],
        [0.048, 0.014],
      ],
      (band) => (band < 2 ? carbon : band === 2 ? steel : band === 3 ? bone : copper),
      { caps: [null, copper] }
    );
  }
}

/** A propellant bottle sunk to its waist in the blanket, held down by a strap. */
function bottle(s: Solid, at: Vec3, radius: number): void {
  s.turned(
    at,
    UP,
    [
      [-0.01, radius * 1.16],
      [0.012, radius * 1.16],
      [0.014, radius],
      [radius * 0.5, radius * 0.88],
      [radius * 0.82, radius * 0.6],
      [radius, radius * 0.24],
      [radius * 1.12, radius * 0.2],
    ],
    (band) => (band < 2 ? steel : band === 5 ? copper : bone),
    { caps: [null, copper], crease: 0.6 }
  );
  s.boltRing(add(at, UP, 0.013), UP, radius * 1.08, 8, 0.006, mech);
}

/** Two sensor heads that each swing in a yoke of their own to follow the ground. */
function gimbal(s: Solid, at: Vec3, dir: Vec3): void {
  s.turned(
    at,
    UP,
    [
      [0, 0.05],
      [0.016, 0.05],
      [0.022, 0.034],
      [0.034, 0.034],
    ],
    (band) => (band < 1 ? steel : mech)
  );
  const middle = add(at, UP, 0.082);
  for (const side of [-1, 1]) {
    s.box([at[0], at[1] + side * 0.047, at[2] + 0.06], [0.034, 0.012, 0.08], steel, {
      bevel: 0.004,
    });
  }
  const n = unit(dir);
  s.turned(
    add(middle, n, -0.042),
    n,
    [
      [0, 0.018],
      [0.012, 0.036],
      [0.034, 0.042],
      [0.058, 0.037],
      [0.066, 0.024],
      [0.086, 0.028],
      [0.08, 0.02],
    ],
    (band) => (band < 3 ? enamel : band === 3 ? copper : carbon),
    { caps: [mech, lens], crease: 0.6 }
  );
}

/** Nine cameras fanned along the track, each looking at the same ground from its own angle. */
function cameraFan(s: Solid, at: Vec3, radius: number): void {
  const spread = 62;
  const arc: Vec2[] = [];
  for (let k = 0; k <= 12; k++) {
    const angle = ((-spread - 14 + ((spread + 14) * 2 * k) / 12) * Math.PI) / 180;
    arc.push([at[0] + Math.sin(angle) * radius, at[2] + Math.cos(angle) * radius]);
  }
  s.plate(
    [...arc, [at[0] + radius * 0.5, at[2] - 0.01], [at[0] - radius * 0.5, at[2] - 0.01]],
    'xz',
    at[1] - 0.03,
    at[1] + 0.03,
    bone,
    { bevel: 0.006, edge: steel }
  );
  for (let k = 0; k < 9; k++) {
    const angle = ((-spread + (spread * 2 * k) / 8) * Math.PI) / 180;
    const out: Vec3 = [Math.sin(angle), 0, Math.cos(angle)];
    s.turned(
      add(at, out, radius - 0.012),
      out,
      [
        [0, 0.02],
        [0.034, 0.02],
        [0.04, 0.024],
        [0.052, 0.024],
        [0.048, 0.016],
      ],
      (band) => (band < 1 ? (k === 4 ? amber : carbon) : steel),
      { sides: 14, caps: [null, lens] }
    );
  }
}

/** A cross-track scanner: a mirror drum turning in a slot across a white housing. */
function scanDrum(s: Solid, at: Vec3, size: Vec3): void {
  const [x, y, z] = at;
  const [l, w, h] = size;
  s.box([x, y, z + h * 0.32], [l, w, h * 0.64], bone, { bevel: 0.014 });
  s.box([x - l * 0.34, y, z + h * 0.72], [l * 0.32, w, h * 0.4], bone, { bevel: 0.012 });
  s.box([x + l * 0.4, y, z + h * 0.7], [l * 0.2, w, h * 0.34], enamel, { bevel: 0.01 });
  const drum: Vec3 = [x + l * 0.06, y - w * 0.42, z + h * 0.7];
  s.turned(
    drum,
    PORT,
    [
      [0, h * 0.18],
      [0.01, h * 0.3],
      [w * 0.36, h * 0.3],
      [w * 0.38, h * 0.24],
      [w * 0.46, h * 0.24],
      [w * 0.48, h * 0.3],
      [w * 0.83, h * 0.3],
      [w * 0.84, h * 0.18],
    ],
    (band) => (band === 3 ? lens : band === 1 || band === 5 ? steel : copper),
    { caps: [mech, mech] }
  );
  s.vent([x + l * 0.02, y - w / 2 - 0.0005, z + h * 0.3], FORE, STBD, [l * 0.55, h * 0.3], 7);
}

/** Two boresighted telescopes strapped side by side. */
function twinBarrels(s: Solid, at: Vec3, dir: Vec3, radius: number, length: number): void {
  const n = unit(dir);
  for (const side of [-1, 1]) {
    const from: Vec3 = [at[0], at[1] + side * radius * 1.12, at[2]];
    s.turned(
      from,
      n,
      [
        [0, radius * 0.7],
        [0.012, radius * 0.92],
        [length * 0.62, radius * 0.92],
        [length * 0.64, radius * 1.08],
        [length, radius * 1.08],
        [length * 0.98, radius * 0.86],
        [length * 0.7, radius * 0.8],
      ],
      (band) => (band < 2 ? (side === 1 ? bone : enamel) : band < 4 ? steel : rubber),
      { caps: [mech, lens] }
    );
    s.ring(add(from, n, length * 0.3), n, radius * 0.95, 0.006, carbon);
  }
  s.box(add(at, n, length * 0.3), [0.05, radius * 1.3, radius * 0.9], mech, { bevel: 0.008 });
}

/** A run of harness over the blanket, tied down along the way. */
function harness(s: Solid, z: number, run: readonly Vec2[], material: HeroMaterial = copper): void {
  s.pipe(
    run.map(([x, y], k): Vec3 => [x, y, z + (k === 0 || k === run.length - 1 ? 0 : 0.011)]),
    0.0085,
    material
  );
  for (const [x, y] of run.slice(1, -1)) {
    s.box([x, y, z + 0.01], [0.026, 0.026, 0.018], bone, { bevel: 0.004 });
  }
}

/** What the long side of a bus shows between its frames. */
type Flank = 'hatch' | 'louvre' | 'ports';

/** A blanketed bus: crumpled gold foil in a steel frame, taped at its seams. */
function bus(s: Solid, size: Vec3, flank: Flank): void {
  const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
  s.box([0, 0, 0], [size[0] - 0.012, size[1] - 0.012, size[2] - 0.012], foil, { bevel: 0.03 });
  for (const y of [-hy, hy]) {
    for (const z of [-hz, hz]) {
      s.box([0, y, z], [size[0], 0.026, 0.026], bone, { bevel: 0.007 });
    }
    for (const x of [-hx, hx]) {
      s.box([x, y, 0], [0.026, 0.026, size[2]], bone, { bevel: 0.007 });
    }
  }
  for (const x of [-hx, hx]) {
    for (const z of [-hz, hz]) {
      s.box([x, 0, z], [0.026, size[1], 0.026], bone, { bevel: 0.007 });
    }
    for (const y of [-hy, hy]) {
      for (const z of [-hz, hz]) {
        s.box([x, y, z], [0.05, 0.05, 0.05], steel, { bevel: 0.01 });
      }
    }
  }
  // The blanket is cut in sheets: tape over each seam, and a tab where a buckle holds it.
  for (const share of [-0.34, 0.31]) {
    s.mark([size[0] * share, 0, hz - 0.0052], PORT, UP, [size[1] * 0.94, 0.017], bone);
    s.pair(() => {
      s.mark([size[0] * share, hy - 0.0052, 0], UP, PORT, [size[2] * 0.9, 0.017], bone);
      s.box([size[0] * share, hy - 0.004, -hz * 0.55], [0.034, 0.008, 0.024], steel, {
        bevel: 0.003,
      });
    });
  }
  s.pair(() => {
    const [w, h] = [size[0] * 0.5, size[2] * 0.5];
    if (flank === 'louvre') {
      // Thermal blinds in a white frame, half of them open.
      s.box([size[0] * 0.02, hy + 0.004, 0], [w * 1.16, 0.016, h * 1.2], bone, { bevel: 0.006 });
      s.vent([-w * 0.27, hy + 0.0125, 0], FORE, PORT, [w * 0.5, h * 0.94], 9);
      s.vent([w * 0.31, hy + 0.0125, 0], UP, PORT, [h * 0.94, w * 0.5], 6);
    } else if (flank === 'ports') {
      // A test plate: round umbilical ports, and the red-tagged covers over two of them.
      s.box([0, hy + 0.004, 0], [w * 1.1, 0.014, h * 0.8], carbon, { bevel: 0.005 });
      for (let k = 0; k < 5; k++) {
        const x = -w * 0.42 + k * w * 0.21;
        s.turned(
          [x, hy + 0.01, 0.012],
          PORT,
          [
            [0, 0.026],
            [0.01, 0.026],
            [0.016, 0.02],
            [0.008, 0.016],
          ],
          (band) => (k % 3 === 1 ? amber : band < 2 ? steel : copper),
          { sides: 16, caps: [null, k % 3 === 1 ? amber : rubber] }
        );
      }
      label(s, 'TEST', [-w * 0.3, hy + 0.0118, -h * 0.28], AFT, PORT, 0.022);
    } else {
      s.box([0, hy + 0.006, 0], [w * 1.12, 0.018, h * 1.12], carbon, { bevel: 0.006 });
      s.hatch([-w * 0.26, hy + 0.0152, 0], FORE, PORT, [w * 0.44, h * 0.68], enamel);
      s.vent([w * 0.3, hy + 0.0152, 0], FORE, PORT, [w * 0.36, h * 0.68], 6);
    }
  });
  // Attitude jets at two corners, a star tracker at a third.
  for (const [x, y] of [
    [-hx, -hy],
    [-hx, hy],
  ] as const) {
    for (const dir of [DOWN, AFT] as const) {
      s.turned(
        [x + dir[0] * 0.02, y, -hz + 0.02 + dir[2] * 0.03],
        dir,
        [
          [0, 0.011],
          [0.015, 0.012],
          [0.05, 0.027],
          [0.044, 0.018],
        ],
        copper
      );
    }
  }
  s.turned(
    [hx - 0.05, -hy + 0.06, hz + 0.02],
    [0.3, -0.35, 1],
    [
      [0, 0.032],
      [0.05, 0.032],
      [0.055, 0.045],
      [0.09, 0.05],
      [0.084, 0.036],
    ],
    (band) => (band < 2 ? steel : carbon),
    { caps: [null, lens] }
  );
}

/** A telescope barrel of plates, its sunshade open on dark optics. */
function telescope(s: Solid, x: number, radius: number, length: number, body: HeroMaterial): void {
  s.turned(
    [x, 0, 0],
    FORE,
    [
      [0, radius * 0.86],
      [0.015, radius],
      [length * 0.7, radius],
      [length * 0.71, radius * 1.1],
      [length, radius * 1.12],
      [length + 0.004, radius * 1.06],
      [length * 0.96, radius * 0.94],
      [length * 0.5, radius * 0.86],
    ],
    (band) => (band < 2 ? mech : band < 5 ? steel : rubber),
    { caps: [mech, lens] }
  );
  const shells = Math.max(6, Math.round(radius * 40));
  plating(
    s,
    0,
    [x + length * 0.06, x + length * 0.66],
    [radius, radius],
    shells,
    (k) => (k % 4 === 1 ? enamel : body),
    { lift: 0.009, bolt: 0.005 }
  );
  s.ring([x + length * 0.69, 0, 0], FORE, radius * 1.05, 0.009, amber);
  s.boltRing([x + length + 0.001, 0, 0], FORE, radius * 1.09, 16, 0.0055, mech);
}

/** A reflector on its feed legs, looking along `dir` from `at`. */
function dish(s: Solid, at: Vec3, dir: Vec3, radius: number, legs = 3): void {
  const n = unit(dir);
  const deep = radius * 0.36;
  s.turned(
    at,
    n,
    [
      [-0.03, radius * 0.16],
      [0, radius * 0.2],
      [deep * 0.24, radius * 0.55],
      [deep * 0.62, radius * 0.84],
      [deep, radius],
      [deep + 0.008, radius],
      [deep * 0.7, radius * 0.82],
      [deep * 0.32, radius * 0.53],
      [0.012, radius * 0.1],
    ],
    (band) => (band < 4 ? carbon : band === 4 ? steel : bone),
    { caps: [mech, copper] }
  );
  s.ring(add(at, n, deep + 0.004), n, radius, 0.007, steel);
  const side: Vec3 = Math.abs(n[2]) > 0.9 ? FORE : UP;
  const u = unit([
    n[1] * side[2] - n[2] * side[1],
    n[2] * side[0] - n[0] * side[2],
    n[0] * side[1] - n[1] * side[0],
  ]);
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const focus = add(at, n, radius * 0.95);
  for (let k = 0; k < legs; k++) {
    const angle = ((k + 0.25) / legs) * Math.PI * 2;
    const rim = add(
      add(add(at, n, deep * 0.62), u, Math.cos(angle) * radius * 0.82),
      v,
      Math.sin(angle) * radius * 0.82
    );
    s.rod(rim, focus, 0.0058, steel);
  }
  s.turned(
    add(focus, n, -0.03),
    n,
    [
      [0, 0.016],
      [0.012, 0.026],
      [0.04, 0.026],
      [0.05, 0.014],
    ],
    (band) => (band === 1 ? light : mech)
  );
}

/** An instrument slung under the bus: a box with a baffled aperture looking down. */
function instrument(
  s: Solid,
  at: Vec3,
  size: Vec3,
  material: HeroMaterial,
  aperture: number
): void {
  const [x, y, z] = at;
  s.box([x, y, z - size[2] / 2], size, material, { bevel: 0.014 });
  s.box([x, y, z - 0.012], [size[0] + 0.02, size[1] + 0.02, 0.022], mech, { bevel: 0.005 });
  s.vent(
    [x, y - size[1] / 2 - 0.0005, z - size[2] * 0.5],
    FORE,
    STBD,
    [size[0] * 0.6, size[2] * 0.42],
    6
  );
  s.bolts(
    [x - size[0] * 0.38, y + size[1] / 2, z - size[2] * 0.2],
    [x + size[0] * 0.38, y + size[1] / 2, z - size[2] * 0.2],
    PORT,
    3,
    0.008
  );
  s.turned(
    [x, y, z - size[2]],
    DOWN,
    [
      [0, aperture],
      [0.02, aperture * 1.05],
      [0.055, aperture * 1.18],
      [0.05, aperture],
      [0.015, aperture * 0.86],
    ],
    (band) => (band < 3 ? steel : rubber),
    { caps: [null, lens] }
  );
}

/** A radiator laid on the top deck, white side out. */
function radiator(s: Solid, at: Vec3, size: Vec2): void {
  s.box([at[0], at[1], at[2] + 0.012], [size[0], size[1], 0.026], bone, { bevel: 0.007 });
  s.vent([at[0], at[1], at[2] + 0.025], FORE, UP, [size[0] * 0.82, size[1] * 0.78], 10);
}

/** Wings hinge toward the viewer, so their cells show. */
const WING_TILT = 34;

const SATELLITES = {
  /** One long wing to port, a scanner drum and a calibration door. */
  'eo-landsat-7'(s: Solid) {
    bus(s, [0.66, 0.36, 0.36], 'hatch');
    radiator(s, [0.15, 0, 0.18], [0.24, 0.25]);
    wheels(s, [-0.19, 0.07, 0.178], 0.062);
    avionics(s, [-0.23, -0.09, 0.176], [0.11, 0.09, 0.05], carbon);
    avionics(s, [-0.07, -0.095, 0.176], [0.12, 0.075, 0.034], bone);
    harness(s, 0.176, [
      [-0.29, 0.13],
      [-0.06, 0.12],
      [-0.035, -0.02],
      [-0.16, -0.05],
    ]);
    telescope(s, 0.34, 0.135, 0.3, bone);
    // The calibration door, swung open over the aperture.
    s.within({ at: [0.63, 0, 0.17], turn: [0, -38, 0] }, () => {
      s.box([0.08, 0, 0], [0.18, 0.26, 0.018], enamel, { bevel: 0.006 });
      s.rod([0, -0.1, 0], [0, 0.1, 0], 0.012, copper);
    });
    s.box([0.06, -0.27, 0.0], [0.36, 0.17, 0.26], bone, { bevel: 0.022 });
    s.vent([0.06, -0.3555, 0.02], FORE, STBD, [0.26, 0.14], 11);
    label(s, 'L7', [0.06, -0.3555, -0.09], FORE, STBD, 0.045, carbon);
    s.within({ at: [-0.14, 0, 0], turn: [0, WING_TILT, 0] }, () =>
      solarWing(s, 0.26, 4, 0.4, 0.23)
    );
    dish(s, [-0.27, -0.05, -0.27], [-0.2, -0.4, -1], 0.12);
    s.rod([-0.24, -0.04, -0.17], [-0.265, -0.045, -0.26], 0.012, steel);
  },
  /** A tall instrument stack with one wing on a boom. */
  'eo-terra'(s: Solid) {
    bus(s, [0.92, 0.36, 0.3], 'louvre');
    // Along the top, aft to fore: two pointing telescopes, nine fanned cameras, the scanner.
    twinBarrels(s, [-0.36, -0.055, 0.148], [0.24, -0.1, 1], 0.05, 0.17);
    cameraFan(s, [-0.1, -0.07, 0.17], 0.115);
    gimbal(s, [-0.17, 0.1, 0.15], [0.3, -0.5, 1]);
    gimbal(s, [-0.02, 0.1, 0.15], [-0.35, -0.7, 0.8]);
    scanDrum(s, [0.24, -0.01, 0.148], [0.27, 0.26, 0.17]);
    harness(s, 0.15, [
      [-0.4, 0.13],
      [-0.25, 0.145],
      [0.05, 0.15],
      [0.1, 0.04],
    ]);
    instrument(s, [-0.3, 0, -0.15], [0.16, 0.24, 0.1], foil, 0.05);
    instrument(s, [0.0, 0, -0.15], [0.3, 0.3, 0.17], enamel, 0.09);
    telescope(s, 0.47, 0.1, 0.16, bone);
    s.within({ at: [0.02, 0, 0.02], turn: [0, WING_TILT, 0] }, () =>
      solarWing(s, 0.27, 5, 0.38, 0.19)
    );
    // The dish stands off the tail on its own boom, so nothing sits in front of the wing.
    s.truss([-0.45, -0.03, 0.02], [-0.7, -0.1, 0.16], 0.03, 4, 0.007, steel);
    dish(s, [-0.72, -0.105, 0.19], [-0.15, -0.75, 0.72], 0.16);
  },
  /** A big tilted microwave dish spinning over a squat bus. */
  'eo-aqua'(s: Solid) {
    bus(s, [0.66, 0.4, 0.28], 'ports');
    scanDrum(s, [-0.19, -0.09, 0.138], [0.22, 0.17, 0.13]);
    bottle(s, [-0.24, 0.11, 0.136], 0.062);
    bottle(s, [-0.09, 0.12, 0.136], 0.045);
    harness(s, 0.138, [
      [-0.28, 0.01],
      [-0.02, 0.02],
      [0.03, 0.14],
      [0.12, 0.15],
    ]);
    s.turned(
      [0.2, 0, 0.14],
      UP,
      [
        [0, 0.1],
        [0.03, 0.105],
        [0.05, 0.08],
        [0.1, 0.07],
      ],
      (band) => (band < 2 ? steel : copper)
    );
    s.truss([0.2, 0, 0.22], [0.3, 0, 0.46], 0.05, 3, 0.0095, steel);
    dish(s, [0.31, 0, 0.5], [0.86, -0.12, 0.42], 0.31, 4);
    instrument(s, [-0.1, 0, -0.14], [0.36, 0.3, 0.13], enamel, 0.075);
    instrument(s, [0.22, 0, -0.14], [0.18, 0.24, 0.1], bone, 0.05);
    s.within({ at: [-0.2, 0, 0], turn: [0, WING_TILT, 0] }, () =>
      solarWing(s, 0.28, 4, 0.36, 0.21)
    );
  },
  /** A box with one wing, a magnetometer boom and twin dishes: it never leaves its spot. */
  'eo-goes-16'(s: Solid) {
    bus(s, [0.46, 0.44, 0.52], 'louvre');
    avionics(s, [-0.12, -0.12, 0.256], [0.13, 0.11, 0.05], bone);
    wheels(s, [-0.11, 0.09, 0.258], 0.058);
    harness(s, 0.256, [
      [-0.19, -0.04],
      [-0.02, -0.03],
      [0.03, -0.17],
      [0.1, -0.18],
    ]);
    s.within({ at: [-0.02, 0, 0.05], turn: [0, WING_TILT, 0] }, () =>
      solarWing(s, 0.3, 4, 0.44, 0.22)
    );
    // The magnetometer rides a long boom, clear of the ship's own field.
    s.truss([-0.23, 0, 0.12], [-0.84, -0.12, 0.34], 0.028, 11, 0.0052, steel);
    s.turned(
      [-0.84, -0.12, 0.34],
      [-1, -0.2, 0.36],
      [
        [0, 0.026],
        [0.01, 0.032],
        [0.05, 0.032],
        [0.058, 0.018],
      ],
      (band) => (band === 1 ? enamel : steel),
      { caps: [null, light] }
    );
    for (const [y, z, r] of [
      [-0.1, 0.44, 0.17],
      [0.15, 0.4, 0.11],
    ] as const) {
      s.rod([0.1, y, 0.26], [0.16, y, z], 0.014, steel);
      dish(s, [0.17, y, z], [1, -0.12, 0.3], r);
    }
    telescope(s, 0.23, 0.115, 0.22, bone);
    instrument(s, [0.08, -0.1, -0.26], [0.2, 0.18, 0.1], enamel, 0.05);
    s.box([0.06, -0.265, -0.06], [0.28, 0.09, 0.26], bone, { bevel: 0.018 });
    s.vent([0.06, -0.3105, -0.03], FORE, STBD, [0.2, 0.13], 9);
    label(s, 'G16', [0.06, -0.3105, -0.14], FORE, STBD, 0.04, carbon);
  },
  /** The bus-sized one: a long slab antenna folded along its keel. */
  'eo-envisat'(s: Solid) {
    bus(s, [1.1, 0.32, 0.32], 'hatch');
    cameraFan(s, [-0.13, -0.05, 0.175], 0.09);
    bottle(s, [-0.1, 0.1, 0.156], 0.042);
    harness(s, 0.156, [
      [-0.27, 0.1],
      [-0.18, 0.02],
      [0.0, 0.03],
      [0.06, -0.09],
    ]);
    // The radar slab: five tiles of slotted waveguide on a truss under the keel.
    s.within({ at: [0, 0, -0.25], turn: [0, 0, 18] }, () => {
      for (let i = 0; i < 5; i++) {
        const x = -0.46 + i * 0.23;
        s.box([x, 0, 0], [0.216, 0.52, 0.036], bone, { bevel: 0.008 });
        for (let j = 0; j < 9; j++) {
          s.box([x, -0.22 + j * 0.055, -0.019], [0.18, 0.034, 0.01], copper, { bevel: 0.003 });
        }
        s.box([x, -0.262, 0], [0.18, 0.012, 0.02], enamel, { bevel: 0.004 });
      }
      s.pair(() => s.truss([-0.5, 0.15, 0.045], [0.5, 0.15, 0.045], 0.024, 12, 0.0055, steel));
    });
    s.within({ at: [-0.46, 0, 0.05], turn: [0, WING_TILT, 0] }, () =>
      solarWing(s, 0.24, 5, 0.34, 0.2)
    );
    scanDrum(s, [0.17, -0.02, 0.158], [0.21, 0.23, 0.15]);
    s.box([0.42, -0.02, 0.24], [0.18, 0.22, 0.15], enamel, { bevel: 0.02 });
    twinBarrels(s, [0.42, 0.01, 0.25], [1, 0, 0.12], 0.05, 0.2);
    dish(s, [-0.36, -0.06, 0.3], [-0.2, -0.75, 0.7], 0.13);
    s.rod([-0.36, -0.02, 0.17], [-0.36, -0.05, 0.29], 0.013, steel);
    label(s, 'ENV', [-0.46, -0.1572, -0.02], FORE, STBD, 0.036, carbon);
  },
  /** All telescope: a fat barrel with a short collar of wings. */
  'eo-worldview-3'(s: Solid) {
    telescope(s, -0.22, 0.25, 0.82, bone);
    s.turned(
      [-0.24, 0, 0],
      AFT,
      [
        [0, 0.24],
        [0.02, 0.29],
        [0.25, 0.29],
        [0.28, 0.22],
        [0.3, 0.12],
      ],
      (band) => (band === 1 ? foil : steel),
      { sides: 8, phase: 0, caps: [null, mech], crease: 0.9 }
    );
    for (let k = 0; k < 8; k++) {
      const angle = ((k + 0.5) / 8) * Math.PI * 2;
      const [y, z] = [Math.cos(angle) * 0.268, Math.sin(angle) * 0.268];
      s.box([-0.37, y, z], [0.24, 0.02, 0.02], bone, { bevel: 0.005 });
    }
    // Six blades of cells stand out round the bus.
    for (let k = 0; k < 6; k++) {
      s.within({ at: [-0.36, 0, 0], turn: [0, 0, k * 60 + 30] }, () => {
        s.rod([0, 0, 0.26], [0, 0, 0.37], 0.016, steel);
        s.box([0, 0, 0.35], [0.09, 0.05, 0.04], copper, { bevel: 0.01 });
        s.plate(
          [
            [-0.15, 0.38],
            [0.15, 0.38],
            [0.19, 0.78],
            [-0.19, 0.78],
          ],
          'xz',
          -0.009,
          0.009,
          carbon,
          { bevel: 0.004, edge: steel }
        );
        for (let i = 0; i < 5; i++) {
          for (let j = 0; j < 4; j++) {
            const share = (i + 0.5) / 5;
            const width = 0.29 + 0.075 * share;
            const x = -width / 2 + ((j + 0.5) / 4) * width;
            for (const side of [PORT, STBD] as const) {
              s.mark(
                [x, side[1] * 0.0088, 0.39 + share * 0.38],
                FORE,
                side,
                [width / 4 - 0.007, 0.068],
                cell
              );
            }
          }
        }
      });
    }
    s.hatch([0.02, 0, 0.2595], FORE, UP, [0.18, 0.09], carbon);
    dish(s, [-0.1, -0.28, -0.32], [0.15, -0.4, -1], 0.1);
    s.rod([-0.1, -0.2, -0.2], [-0.1, -0.27, -0.31], 0.012, steel);
    s.turned(
      [0.3, 0, 0.268],
      UP,
      [
        [0, 0.026],
        [0.016, 0.028],
        [0.03, 0.02],
      ],
      lamp
    );
  },
} as const satisfies Readonly<Record<string, (s: Solid) => void>>;

/** The Mineral Scan's emitter: the nose array on a bench mount, cabled to its test set. */
function mineralScan(s: Solid): void {
  // Turntable base with a graduated ring.
  s.turned(
    [0, 0, 0],
    UP,
    [
      [0, 0.4],
      [0.02, 0.43],
      [0.05, 0.43],
      [0.065, 0.4],
      [0.07, 0.34],
      [0.105, 0.33],
      [0.115, 0.3],
    ],
    (band) => (band < 2 ? mech : band < 4 ? steel : carbon),
    { caps: [null, carbon] }
  );
  s.boltRing([0, 0, 0.066], UP, 0.37, 18, 0.0125, mech);
  for (let k = 0; k < 36; k++) {
    const angle = (k / 36) * Math.PI * 2;
    const out: Vec3 = [Math.cos(angle), Math.sin(angle), 0];
    s.mark(
      [out[0] * 0.315, out[1] * 0.315, 0.1115],
      out,
      UP,
      [k % 3 === 0 ? 0.03 : 0.016, 0.005],
      stencil
    );
  }
  // The yoke: two cast arms in crew enamel, a worm drive on one side.
  s.turned(
    [0, 0, 0.11],
    UP,
    [
      [0, 0.17],
      [0.03, 0.17],
      [0.05, 0.13],
      [0.11, 0.12],
      [0.13, 0.15],
      [0.15, 0.15],
    ],
    (band) => (band < 2 ? steel : band === 3 ? copper : mech)
  );
  s.box([0, 0, 0.29], [0.18, 0.48, 0.07], enamel, { bevel: 0.022 });
  s.pair(() => {
    s.plate(
      [
        [-0.09, 0.27],
        [0.09, 0.27],
        [0.075, 0.56],
        [0.045, 0.66],
        [-0.045, 0.66],
        [-0.075, 0.56],
      ],
      'xz',
      0.2,
      0.245,
      enamel,
      { bevel: 0.011, edge: steel }
    );
    s.plate(
      [
        [-0.052, 0.32],
        [0.052, 0.32],
        [0.04, 0.52],
        [-0.04, 0.52],
      ],
      'xz',
      0.243,
      0.252,
      carbon,
      { bevel: 0.003 }
    );
    s.turned(
      [0, 0.2, 0.595],
      PORT,
      [
        [-0.04, 0.05],
        [0.044, 0.05],
        [0.05, 0.062],
        [0.07, 0.062],
        [0.078, 0.042],
      ],
      (band) => (band < 1 ? copper : steel)
    );
    s.boltRing([0, 0.271, 0.595], PORT, 0.046, 6, 0.0085, mech);
    s.bolts([-0.06, 0.245, 0.29], [0.06, 0.245, 0.29], PORT, 3, 0.012);
  });
  s.turned(
    [0.12, 0.225, 0.43],
    [0, 0, -1],
    [
      [0, 0.03],
      [0.01, 0.042],
      [0.14, 0.042],
      [0.15, 0.03],
    ],
    (band) => (band === 1 ? amber : steel)
  );
  // The array itself, its back end carried between the arms.
  s.turned(
    [-0.2, 0, 0.595],
    FORE,
    [
      [0, 0.06],
      [0.015, 0.1],
      [0.09, 0.115],
      [0.22, 0.115],
      [0.24, 0.09],
    ],
    (band) => (band === 2 ? bone : band === 1 ? carbon : steel),
    { caps: [mech, mech] }
  );
  s.vent([-0.045, 0, 0.7105], PORT, UP, [0.1, 0.1], 6);
  s.boltRing([-0.186, 0, 0.595], AFT, 0.078, 8, 0.009);
  s.within({ at: [-0.02, 0, 0.595], scale: 3.2 }, () => s.cast('scan-standard'));
  // The test set and its cable.
  s.box([-0.36, -0.3, 0.09], [0.26, 0.2, 0.18], bone, { bevel: 0.02 });
  s.box([-0.36, -0.402, 0.1], [0.2, 0.012, 0.12], carbon, { bevel: 0.004 });
  s.mark([-0.395, -0.409, 0.115], FORE, STBD, [0.1, 0.06], light);
  for (const x of [-0.31, -0.285]) {
    s.bolts([x, -0.408, 0.13], [x, -0.408, 0.09], STBD, 2, 0.009, amber);
  }
  s.pipe(
    [
      [-0.36, -0.24, 0.17],
      [-0.4, -0.12, 0.3],
      [-0.42, -0.02, 0.5],
      [-0.33, 0, 0.6],
      [-0.2, 0, 0.6],
    ],
    0.0165,
    rubber
  );
}

/** The Hauler's tools come off the hull itself (`haulerHero.ts`). */
export type ItemHeroId =
  | OrePodId
  | 'silk-spool'
  | `tool-${ScoutUtilityId}`
  | keyof typeof SATELLITES;

const podBuilders = <Kit extends ShipKitId>(kitId: Kit, build: (s: Solid, fill: PodFill) => void) =>
  Object.fromEntries(
    POD_FILLS.map((fill) => [`ore-pod-${kitId}-${fill}`, (s: Solid) => build(s, fill)])
  ) as Record<`ore-pod-${Kit}-${PodFill}`, (s: Solid) => void>;

export const ITEM_BUILDERS: Readonly<Record<ItemHeroId, (s: Solid) => void>> = {
  ...podBuilders('scout', oreDrum),
  ...podBuilders('hauler', oreCrate),
  'silk-spool': silkSpool,
  'tool-mineral_scan': mineralScan,
  'tool-survey_probe': surveyProbe,
  ...SATELLITES,
};
