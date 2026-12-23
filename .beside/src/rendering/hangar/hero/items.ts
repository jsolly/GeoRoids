/**
 * The inventory's hero models: the hold's ore pod and silk spool, the six
 * observation satellites, and the tools a pilot switches between. Each is
 * built round the origin at about unit size, +z up, by the same modeller and
 * in the same materials as the ships.
 */

import type { ScoutUtilityId } from '../../../../shared-types';
import { scanner } from './modules';
import { HERO, type HeroMaterial, pick, type Solid, type Vec3 } from './solid';

const { paint, ceramic, steel, mech, glass, light, rubber, copper, amber, slate, lamp, foil } =
  HERO;
const FORE: Vec3 = [1, 0, 0];
const PORT: Vec3 = [0, 1, 0];
const UP: Vec3 = [0, 0, 1];

/** A lump of ore: a dark faceted stone with lit mineral faces. */
function nugget(s: Solid, at: Vec3, size: number, seed: number): void {
  const rings: Vec3[][] = [];
  for (const [r, z] of [
    [0.35, -0.8],
    [0.85, -0.3],
    [0.9, 0.3],
    [0.4, 0.85],
  ] as const) {
    rings.push(
      Array.from({ length: 6 }, (_, k): Vec3 => {
        const angle = ((k + z * 0.4) / 6) * Math.PI * 2 + seed;
        const jitter = 0.72 + 0.5 * pick(seed * 97, k * 7 + Math.round(z * 10) + 20);
        return [
          at[0] + Math.cos(angle) * r * size * jitter,
          at[1] + Math.sin(angle) * r * size * jitter,
          at[2] + z * size * (0.85 + 0.3 * pick(seed * 31, k)),
        ];
      })
    );
  }
  s.skin(rings, (band, side) => {
    const roll = pick(seed * 13, band * 6 + side);
    return roll > 0.84 ? light : roll > 0.62 ? foil : roll > 0.3 ? slate : mech;
  });
}

/** The ore hold: a caged canister, lid ajar, heaped with mined rock. */
function orePod(s: Solid): void {
  // Tub and its corner castings.
  s.box([0, 0, 0.17], [1.36, 0.8, 0.3], paint, { bevel: 0.05 });
  s.box([0, 0, 0.32], [1.2, 0.64, 0.03], mech, { bevel: 0.008 });
  for (const x of [-0.45, 0, 0.45]) {
    s.box([x, 0, 0.18], [0.06, 0.86, 0.36], steel, { bevel: 0.014 });
  }
  for (const x of [-0.64, 0.64]) {
    for (const y of [-0.37, 0.37]) {
      s.box([x, y, 0.22], [0.13, 0.13, 0.46], amber, { bevel: 0.025 });
      s.bolts([x, y, 0.45], [x, y, 0.45], UP, 1, 0.026, mech);
      s.box([x, y, 0.0], [0.15, 0.15, 0.05], mech, { bevel: 0.01 });
    }
  }
  s.pair(() => {
    s.box([0, 0.385, 0.42], [1.2, 0.04, 0.06], steel, { bevel: 0.01 });
    for (const x of [-0.225, 0.225]) {
      s.vent([x, 0.4005, 0.17], FORE, PORT, [0.28, 0.14], 9);
    }
    s.box([0, 0.415, 0.33], [1.1, 0.014, 0.02], light, { bevel: 0.004 });
    s.pipe(
      [
        [-0.6, 0.45, 0.06],
        [-0.2, 0.46, 0.05],
        [0.2, 0.46, 0.05],
        [0.6, 0.45, 0.06],
      ],
      0.018,
      copper
    );
  });
  s.hazard([0.682, 0, 0.2], PORT, FORE, [0.5, 0.09], 8);
  s.hatch([-0.682, 0, 0.2], PORT, [-1, 0, 0], [0.36, 0.18], ceramic);
  // The haul, heaped above the rim.
  let seed = 1;
  for (const [x, y, z, r] of [
    [-0.42, -0.12, 0.42, 0.17],
    [-0.38, 0.17, 0.4, 0.14],
    [-0.12, 0.05, 0.47, 0.19],
    [-0.08, -0.22, 0.4, 0.13],
    [0.16, -0.12, 0.44, 0.17],
    [0.14, 0.19, 0.42, 0.15],
    [0.4, 0.06, 0.43, 0.18],
    [0.42, -0.2, 0.39, 0.12],
    [0.02, 0.0, 0.6, 0.12],
    [-0.26, 0.02, 0.58, 0.1],
    [0.28, 0.0, 0.57, 0.11],
  ] as const) {
    nugget(s, [x, y, z], r, seed++);
  }
  // Roll cage over the load.
  for (const x of [-0.6, 0, 0.6]) {
    s.pipe(
      [
        [x, -0.4, 0.42],
        [x, -0.36, 0.7],
        [x, 0, 0.8],
        [x, 0.36, 0.7],
        [x, 0.4, 0.42],
      ],
      0.02,
      steel,
      8
    );
  }
  s.rod([-0.62, 0, 0.8], [0.62, 0, 0.8], 0.02, steel);
  s.box([0, 0, 0.83], [0.2, 0.08, 0.05], amber, { bevel: 0.012 });
}

/** Spider silk: glowing thread wound on a cradle-mounted spool, a loose end trailing off. */
function silkSpool(s: Solid): void {
  const wound: (readonly [number, number])[] = [[0, 0.2]];
  for (let k = 0; k < 14; k++) {
    const x = 0.02 + k * 0.054;
    const swell = 0.3 + 0.05 * Math.sin((k / 13) * Math.PI);
    wound.push([x, swell], [x + 0.027, swell + 0.022]);
  }
  wound.push([0.79, 0.2]);
  s.turned([0, -0.395, 0.5], PORT, wound, (band) => (band % 4 === 1 ? light : ceramic), {
    sides: 26,
  });
  s.pair(() => {
    s.turned(
      [0, 0.4, 0.5],
      PORT,
      [
        [0, 0.44],
        [0.03, 0.46],
        [0.06, 0.46],
        [0.08, 0.42],
      ],
      steel,
      { sides: 28 }
    );
    s.ring([0, 0.485, 0.5], PORT, 0.36, 0.02, amber, { segments: 26 });
    for (let k = 0; k < 6; k++) {
      s.within({ at: [0, 0.48, 0.5], turn: [0, k * 60, 0] }, () => {
        s.box([0, 0, 0.21], [0.08, 0.03, 0.24], paint, { bevel: 0.01 });
      });
    }
    s.turned(
      [0, 0.47, 0.5],
      PORT,
      [
        [0, 0.1],
        [0.05, 0.1],
        [0.08, 0.07],
        [0.14, 0.06],
      ],
      mech,
      { sides: 16 }
    );
    // Cradle.
    s.plate(
      [
        [-0.42, 0.0],
        [-0.1, 0.52],
        [0.1, 0.52],
        [0.42, 0.0],
      ],
      'xz',
      0.56,
      0.62,
      slate,
      { bevel: 0.016, edge: steel }
    );
    s.bolts([0, 0.62, 0.48], [0, 0.62, 0.48], PORT, 1, 0.045);
    s.vent([0, 0.6205, 0.18], FORE, PORT, [0.32, 0.14], 9);
    s.box([0, 0.59, 0.0], [0.96, 0.14, 0.05], mech, { bevel: 0.014 });
  });
  for (const x of [-0.34, 0.34]) {
    s.rod([x, -0.58, 0.04], [x, 0.58, 0.04], 0.028, steel);
  }
  // Tensioner arm with the running thread.
  s.rod([0.4, 0.3, 0.04], [0.56, 0.1, 0.62], 0.02, steel);
  s.turned(
    [0.56, 0.06, 0.62],
    PORT,
    [
      [0, 0.06],
      [0.02, 0.04],
      [0.06, 0.04],
      [0.08, 0.06],
    ],
    copper,
    { sides: 14 }
  );
  s.pipe(
    [
      [0.2, 0.08, 0.76],
      [0.4, 0.09, 0.7],
      [0.58, 0.1, 0.665],
      [0.7, 0.05, 0.4],
      [0.62, -0.1, 0.12],
      [0.75, -0.3, 0.05],
    ],
    0.009,
    light,
    6,
    8
  );
}

/** The Survey Probe: a finned capsule on its launch cradle, sensor nose uncapped. */
function surveyProbe(s: Solid): void {
  const z = 0.42;
  s.turned(
    [-0.55, 0, z],
    FORE,
    [
      [0, 0.1],
      [0.05, 0.16],
      [0.3, 0.17],
      [0.31, 0.155],
      [0.33, 0.155],
      [0.34, 0.175],
      [0.78, 0.175],
      [0.79, 0.16],
      [0.81, 0.16],
      [0.82, 0.175],
      [0.96, 0.16],
    ],
    (band) =>
      band < 3 ? ceramic : band < 5 ? mech : band === 5 ? paint : band < 8 ? steel : amber,
    { sides: 20 }
  );
  // Glass band and the sensor turret behind it.
  s.turned(
    [0.41, 0, z],
    FORE,
    [
      [0, 0.15],
      [0.1, 0.15],
      [0.2, 0.11],
      [0.26, 0.05],
    ],
    glass,
    { sides: 18 }
  );
  for (const angle of [0, 60, 120, 180, 240, 300]) {
    s.within({ at: [0.41, 0, z], turn: [0, 0, angle] }, () => {
      s.pipe(
        [
          [0, 0, 0.153],
          [0.1, 0, 0.153],
          [0.2, 0, 0.113],
          [0.265, 0, 0.05],
        ],
        0.009,
        steel,
        6,
        3
      );
    });
  }
  s.turned(
    [0.66, 0, z],
    FORE,
    [
      [0, 0.055],
      [0.03, 0.055],
      [0.05, 0.03],
    ],
    light,
    { sides: 12 }
  );
  for (let k = 0; k < 4; k++) {
    s.within({ at: [-0.42, 0, z], turn: [0, 0, 45 + k * 90] }, () => {
      s.plate(
        [
          [0.14, 0.15],
          [-0.06, 0.4],
          [-0.22, 0.4],
          [-0.12, 0.15],
        ],
        'xz',
        -0.012,
        0.012,
        paint,
        { bevel: 0.005, edge: steel }
      );
      s.rod([-0.06, 0, 0.405], [-0.22, 0, 0.405], 0.016, light, 6);
      s.box([0, 0, 0.17], [0.24, 0.05, 0.03], steel, { bevel: 0.008 });
    });
  }
  s.hatch([0.02, 0, z + 0.174], FORE, UP, [0.2, 0.1], slate);
  s.vent([-0.1, -0.174, z], FORE, [0, -1, 0], [0.16, 0.08], 7);
  s.turned(
    [-0.55, 0, z],
    [-1, 0, 0],
    [
      [0, 0.06],
      [0.03, 0.05],
      [0.12, 0.1],
      [0.125, 0.09],
      [0.04, 0.035],
    ],
    copper,
    { sides: 16, caps: [mech, HERO.hot] }
  );
  // Cradle.
  for (const x of [-0.12, 0.3]) {
    s.plate(
      [
        [-0.26, 0],
        [-0.2, 0.34],
        [-0.13, 0.3],
        [0, 0.24],
        [0.13, 0.3],
        [0.2, 0.34],
        [0.26, 0],
      ],
      'yz',
      x - 0.025,
      x + 0.025,
      mech,
      { bevel: 0.006, edge: steel }
    );
  }
  s.pair(() => s.box([0.09, 0.24, 0.02], [0.8, 0.06, 0.04], steel, { bevel: 0.01 }));
}

/** A solar wing along +y from `root`: hinged panels of dark cells in a steel frame. */
function solarWing(
  s: Solid,
  root: number,
  panels: number,
  width: number,
  length: number,
  material: HeroMaterial = slate
): void {
  s.rod([0, root - 0.06, 0], [0, root + 0.02, 0], 0.016, steel);
  for (let k = 0; k < panels; k++) {
    const y0 = root + 0.02 + k * (length + 0.02);
    s.plate(
      [
        [-width / 2, y0],
        [width / 2, y0],
        [width / 2, y0 + length],
        [-width / 2, y0 + length],
      ],
      'xy',
      -0.008,
      0.008,
      steel,
      { bevel: 0.003 }
    );
    const cells = 4;
    const rows = 3;
    for (let i = 0; i < cells; i++) {
      for (let j = 0; j < rows; j++) {
        const x = -width / 2 + ((i + 0.5) / cells) * width;
        const y = y0 + ((j + 0.5) / rows) * length;
        s.box([x, y, 0.008], [(width / cells) * 0.9, (length / rows) * 0.9, 0.006], material, {
          bevel: 0.002,
        });
      }
    }
    s.box([0, y0 + length + 0.01, 0], [width * 0.5, 0.02, 0.026], mech, { bevel: 0.004 });
  }
}

/** A cube of blanketed bus with frames, radiators and corner struts. */
function bus(s: Solid, size: Vec3, blanket: HeroMaterial): void {
  s.box([0, 0, 0], size, blanket, { bevel: 0.02 });
  const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
  for (const y of [-hy, hy]) {
    for (const z of [-hz, hz]) {
      s.rod([-hx, y, z], [hx, y, z], 0.016, steel, 6);
    }
    for (const x of [-hx, hx]) {
      s.rod([x, y, -hz], [x, y, hz], 0.016, steel, 6);
    }
  }
  s.vent([0, 0, hz + 0.001], FORE, UP, [size[0] * 0.5, size[1] * 0.6], 8, ceramic);
}

function telescope(s: Solid, x: number, radius: number, length: number, body: HeroMaterial): void {
  s.turned(
    [x, 0, 0],
    FORE,
    [
      [0, radius * 0.8],
      [0.02, radius],
      [length * 0.72, radius],
      [length * 0.74, radius * 1.1],
      [length, radius * 1.1],
      [length, radius * 0.92],
      [length * 0.6, radius * 0.86],
    ],
    (band) => (band < 3 ? body : band < 5 ? steel : rubber),
    { sides: 20, caps: [mech, glass] }
  );
  s.ring([x + length * 0.3, 0, 0], FORE, radius * 1.01, 0.01, amber, { segments: 20 });
}

const SATELLITES = {
  /** One long wing to port, a scanner drum and a calibration door. */
  'eo-landsat-7'(s: Solid) {
    bus(s, [0.62, 0.36, 0.36], foil);
    telescope(s, 0.31, 0.13, 0.22, ceramic);
    s.box([0.1, -0.26, 0.02], [0.34, 0.16, 0.24], paint, { bevel: 0.02 });
    s.vent([0.1, -0.341, 0.02], FORE, [0, -1, 0], [0.24, 0.14], 8);
    s.within({ at: [-0.16, 0, 0], turn: [0, 16, 0] }, () => solarWing(s, 0.24, 3, 0.42, 0.24));
    s.turned(
      [-0.31, 0, 0],
      [-1, 0, 0],
      [
        [0, 0.1],
        [0.05, 0.1],
        [0.07, 0.07],
      ],
      steel,
      { sides: 16 }
    );
    s.rod([-0.2, 0, -0.18], [-0.26, 0, -0.42], 0.012, steel);
    s.turned(
      [-0.26, 0, -0.4],
      [0, 0, -1],
      [
        [0, 0.02],
        [0.03, 0.08],
        [0.045, 0.1],
      ],
      ceramic,
      { sides: 16 }
    );
  },
  /** A tall instrument stack with one wing on a boom. */
  'eo-terra'(s: Solid) {
    bus(s, [0.8, 0.34, 0.3], ceramic);
    for (const [x, h, m] of [
      [-0.24, 0.16, foil],
      [0.0, 0.22, paint],
      [0.26, 0.13, foil],
    ] as const) {
      s.box([x, 0, -0.15 - h / 2], [0.2, 0.28, h], m, { bevel: 0.02 });
      s.turned(
        [x, 0, -0.15 - h],
        [0, 0, -1],
        [
          [0, 0.07],
          [0.04, 0.07],
          [0.05, 0.05],
        ],
        glass,
        { sides: 14 }
      );
    }
    s.within({ at: [-0.3, 0, 0.04], turn: [0, -14, 0] }, () => solarWing(s, 0.3, 4, 0.36, 0.19));
    s.rod([0.36, 0, 0.12], [0.62, 0, 0.3], 0.012, steel);
    s.turned(
      [0.62, 0, 0.3],
      [0.8, 0, 0.6],
      [
        [0, 0.02],
        [0.02, 0.07],
        [0.04, 0.1],
      ],
      ceramic,
      { sides: 16 }
    );
  },
  /** A big tilted microwave dish spinning over a squat bus. */
  'eo-aqua'(s: Solid) {
    bus(s, [0.6, 0.38, 0.28], foil);
    s.truss([0.24, 0, 0.14], [0.36, 0, 0.42], 0.05, 3, 0.01, steel);
    s.within({ at: [0.36, 0, 0.44], turn: [0, -38, 0] }, () => {
      s.turned(
        [0, 0, 0],
        FORE,
        [
          [0, 0.04],
          [0.02, 0.14],
          [0.06, 0.23],
          [0.1, 0.29],
          [0.108, 0.29],
          [0.07, 0.22],
          [0.03, 0.13],
          [0.012, 0.01],
        ],
        (band) => (band < 3 ? steel : ceramic),
        { sides: 24, caps: [mech, light] }
      );
      for (let k = 0; k < 3; k++) {
        const angle = (k / 3) * Math.PI * 2;
        s.rod([0.06, Math.cos(angle) * 0.2, Math.sin(angle) * 0.2], [0.26, 0, 0], 0.007, steel, 5);
      }
      s.turned(
        [0.23, 0, 0],
        FORE,
        [
          [0, 0.03],
          [0.05, 0.035],
          [0.06, 0.02],
        ],
        light,
        { sides: 10 }
      );
    });
    s.box([-0.06, 0, -0.21], [0.36, 0.3, 0.14], paint, { bevel: 0.02 });
    s.within({ at: [-0.18, 0, 0], turn: [0, 12, 0] }, () => solarWing(s, 0.25, 3, 0.34, 0.2));
  },
  /** A box with one wing, a magnetometer boom and twin dishes: it never leaves its spot. */
  'eo-goes-16'(s: Solid) {
    bus(s, [0.44, 0.44, 0.5], foil);
    s.within({ at: [0, 0, 0.05], turn: [0, 10, 0] }, () => solarWing(s, 0.3, 4, 0.44, 0.2));
    s.truss([-0.22, 0, 0.1], [-0.86, 0, 0.26], 0.03, 9, 0.006, steel);
    s.turned(
      [-0.86, 0, 0.26],
      [-1, 0, 0.2],
      [
        [0, 0.03],
        [0.05, 0.03],
      ],
      light,
      { sides: 8 }
    );
    for (const [y, z, r] of [
      [-0.12, 0.34, 0.15],
      [0.14, 0.32, 0.1],
    ] as const) {
      s.rod([0.16, y, 0.2], [0.24, y, z], 0.012, steel);
      s.turned(
        [0.24, y, z],
        [1, 0, 0.25],
        [
          [0, 0.02],
          [0.03, r * 0.7],
          [0.07, r],
          [0.076, r],
          [0.04, r * 0.66],
          [0.012, 0.006],
        ],
        (band) => (band < 3 ? steel : ceramic),
        { sides: 18, caps: [mech, light] }
      );
    }
    telescope(s, 0.22, 0.09, 0.18, paint);
    s.box([0.1, -0.26, -0.08], [0.24, 0.1, 0.24], paint, { bevel: 0.016 });
  },
  /** The bus-sized one: a long slab antenna folded along its keel. */
  'eo-envisat'(s: Solid) {
    bus(s, [1.05, 0.3, 0.32], foil);
    for (const x of [-0.42, -0.14, 0.14, 0.42]) {
      s.box([x, 0, -0.24], [0.26, 0.5, 0.045], ceramic, { bevel: 0.01 });
      for (let j = 0; j < 4; j++) {
        s.box([x, -0.18 + j * 0.12, -0.266], [0.2, 0.08, 0.012], copper, { bevel: 0.003 });
      }
    }
    s.pair(() => s.truss([-0.4, 0.14, -0.14], [0.4, 0.2, -0.22], 0.02, 8, 0.006, steel));
    s.within({ at: [-0.48, 0, 0.06], turn: [0, -8, 0] }, () => solarWing(s, 0.22, 4, 0.3, 0.2));
    for (const [x, m] of [
      [0.36, paint],
      [0.08, slate],
    ] as const) {
      s.box([x, 0, 0.23], [0.2, 0.22, 0.14], m, { bevel: 0.02 });
      s.turned(
        [x + 0.1, 0, 0.23],
        FORE,
        [
          [0, 0.05],
          [0.04, 0.05],
        ],
        glass,
        { sides: 14 }
      );
    }
  },
  /** All telescope: a fat barrel with a short collar of wings. */
  'eo-worldview-3'(s: Solid) {
    telescope(s, -0.25, 0.24, 0.8, ceramic);
    s.turned(
      [-0.25, 0, 0],
      [-1, 0, 0],
      [
        [0, 0.2],
        [0.02, 0.28],
        [0.24, 0.28],
        [0.27, 0.22],
      ],
      foil,
      { sides: 8, phase: 0 }
    );
    for (let k = 0; k < 5; k++) {
      s.within({ at: [-0.38, 0, 0], turn: [0, 0, k * 72 + 36] }, () => {
        s.rod([0, 0, 0.26], [0, 0, 0.36], 0.014, steel);
        s.plate(
          [
            [-0.14, 0.36],
            [0.14, 0.36],
            [0.17, 0.72],
            [-0.17, 0.72],
          ],
          'xz',
          -0.009,
          0.009,
          slate,
          { bevel: 0.004, edge: steel }
        );
        for (const z of [0.42, 0.54, 0.66]) {
          s.mark([0, 0.0095, z], FORE, PORT, [0.24, 0.008], steel);
          s.mark([0, -0.0095, z], FORE, [0, -1, 0], [0.24, 0.008], steel);
        }
      });
    }
    s.hatch([0.05, 0, 0.2405], FORE, UP, [0.2, 0.1], paint);
    s.rod([-0.3, -0.2, -0.2], [-0.24, -0.3, -0.42], 0.012, steel);
    s.turned(
      [-0.24, -0.3, -0.42],
      [0.2, -0.3, -1],
      [
        [0, 0.02],
        [0.02, 0.07],
        [0.035, 0.09],
      ],
      ceramic,
      { sides: 14 }
    );
    s.turned(
      [0.3, 0, 0.27],
      UP,
      [
        [0, 0.03],
        [0.03, 0.03],
      ],
      lamp,
      { sides: 8 }
    );
  },
} as const satisfies Readonly<Record<string, (s: Solid) => void>>;

/** The Mineral Scan's emitter: the nose array on a test pedestal, its sweep fan lit. */
function mineralScan(s: Solid): void {
  s.turned(
    [0, 0, 0],
    UP,
    [
      [0, 0.42],
      [0.03, 0.46],
      [0.08, 0.46],
      [0.11, 0.4],
      [0.2, 0.17],
      [0.42, 0.13],
      [0.46, 0.17],
      [0.5, 0.17],
    ],
    (band) => (band < 3 ? mech : band === 3 ? steel : paint),
    { sides: 24 }
  );
  s.boltRing([0, 0, 0.08], UP, 0.425, 14, 0.018);
  s.hazard([0.0, -0.435, 0.0865], FORE, UP, [0.3, 0.04], 7);
  s.pipe(
    [
      [0.0, 0.12, 0.44],
      [0.05, 0.24, 0.3],
      [0.02, 0.36, 0.14],
    ],
    0.022,
    rubber,
    8
  );
  s.within({ at: [-0.14, 0, 0.6], scale: 3.1 }, () => scanner(s, 'scan-standard'));
  s.box([-0.14, 0, 0.56], [0.2, 0.2, 0.16], slate, { bevel: 0.03 });
}

/** The Hauler's tools come off the hull itself (`haulerHero.ts`). */
export type ItemHeroId =
  | 'ore-pod'
  | 'silk-spool'
  | `tool-${ScoutUtilityId}`
  | keyof typeof SATELLITES;

export const ITEM_BUILDERS: Readonly<Record<ItemHeroId, (s: Solid) => void>> = {
  'ore-pod': orePod,
  'silk-spool': silkSpool,
  'tool-mineral_scan': mineralScan,
  'tool-survey_probe': surveyProbe,
  ...SATELLITES,
};
