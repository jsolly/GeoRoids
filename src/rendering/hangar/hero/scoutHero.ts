/**
 * The Scout as a hero model: the delta play flies (`hullOutlines.ts`), built up
 * from a dark chassis carrying separate armour shells, with a framed cockpit,
 * landing gear and the open sockets each module seats in. The hull mount's
 * three wings live here because their planform is the Scout's own.
 */

import type { ShipModuleId } from '../../../../shared/loadout';
import { HERO, type HeroMaterial, type Solid, section, type Vec2, type Vec3 } from './solid';
import { stencilText } from './stencil';

/** Where each module meets the chassis. */
export const SCOUT_MOUNT = {
  mainEngine: [-0.665, 0, 0.09] as Vec3,
  nacelle: [-0.36, 0.36, 0.115] as Vec3,
  wing: [-0.24, 0.205, 0.045] as Vec3,
  laser: [0.07, 0.19, 0.165] as Vec3,
  scanner: [0.66, 0, 0.055] as Vec3,
} as const;

const { paint, ceramic, steel, mech, glass, light, rubber, copper, amber, slate, lamp, carbon } =
  HERO;

/** The fuselage's half width and crown height at `x`, nose to tail. */
const FUSELAGE: readonly (readonly [x: number, half: number, top: number])[] = [
  [-0.66, 0.132, 0.196],
  [-0.46, 0.166, 0.236],
  [-0.12, 0.176, 0.248],
  [0.12, 0.162, 0.236],
  [0.34, 0.132, 0.186],
  [0.54, 0.094, 0.136],
  [0.68, 0.062, 0.1],
];

function hullAt(x: number): { half: number; top: number } {
  for (let i = 0; i + 1 < FUSELAGE.length; i++) {
    const a = FUSELAGE[i] as readonly [number, number, number];
    const b = FUSELAGE[i + 1] as readonly [number, number, number];
    if (x <= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return { half: a[1] + (b[1] - a[1]) * t, top: a[2] + (b[2] - a[2]) * t };
    }
  }
  return { half: 0.06, top: 0.1 };
}

/** One armour shell over the chassis from `x0` to `x1`; neighbours leave a gap between them. */
function shell(
  s: Solid,
  x0: number,
  x1: number,
  material: HeroMaterial,
  crownBand: HeroMaterial
): void {
  const steps = Math.max(1, Math.round((x1 - x0) / 0.12));
  const rings: Vec3[][] = [];
  const push = (x: number, shrink: number) => {
    const { half, top } = hullAt(x);
    rings.push(
      section(x, half - shrink, 0.05 + shrink * 0.4, top - shrink, {
        crown: 0.42,
        keel: 0.94,
        waist: 0.3,
        ridge: 0.03,
      })
    );
  };
  push(x0, 0.012);
  for (let i = 0; i <= steps; i++) {
    push(x0 + 0.008 + ((x1 - x0 - 0.016) * i) / steps, 0);
  }
  push(x1, 0.012);
  // Around the ring: keel, flank, shoulder and the two crown planes.
  s.skin(
    rings,
    (_, side) => (side === 3 || side === 4 ? crownBand : side === 8 ? mech : material),
    {
      caps: [mech, mech],
      round: 0.2,
    }
  );
}

/** A point on the shoulder plane of the port shells, `up` it from the waist (0) to the crown (1), and the way it faces. */
function shoulderAt(x: number, up: number): { at: Vec3; out: Vec3 } {
  const { half, top } = hullAt(x);
  const h = top - 0.05;
  const [y0, z0] = [half, 0.05 + h * 0.594];
  const [y1, z1] = [half * 0.42, top];
  return { at: [x, y0 + (y1 - y0) * up, z0 + (z1 - z0) * up], out: [0, z1 - z0, y0 - y1] };
}

/** Paint shop marks on the shells: what a ground crew reads, down to the smallest line. */
function decals(s: Solid): void {
  const line = (text: string, x: number, up: number, height: number, material?: HeroMaterial) => {
    const { at, out } = shoulderAt(x, up);
    stencilText(s, text, at, [-1, 0, 0], out, height, material);
  };
  line('GR-07', -0.262, 0.5, 0.036);
  line('SURVEY CORPS', -0.014, 0.24, 0.0085);
  line('RESCUE', 0.075, 0.9, 0.0085, amber);
  line('PULL TO OPEN', -0.3, 0.9, 0.0062);
  line('LIFT HERE', -0.43, 0.14, 0.0075, amber);
  // Warning wedges along the gun line, and a crew stripe over the shoulder.
  for (const x of [-0.236, -0.225, -0.214]) {
    const { at, out } = shoulderAt(x, 0.52);
    s.mark(at, [0, out[2], -out[1]], out, [0.05, 0.0052], HERO.stencil);
  }
}

function cockpit(s: Solid): void {
  const canopy = (x: number, half: number, z0: number, z1: number): Vec3[] => {
    const ring: Vec3[] = [];
    for (let k = 0; k <= 8; k++) {
      const angle = Math.PI * (k / 8);
      ring.push([x, -Math.cos(angle) * half, z0 + Math.sin(angle) * (z1 - z0)]);
    }
    return ring;
  };
  const line: readonly (readonly [number, number, number, number])[] = [
    [0.09, 0.07, 0.216, 0.255],
    [0.16, 0.092, 0.2, 0.292],
    [0.26, 0.094, 0.178, 0.285],
    [0.38, 0.08, 0.152, 0.236],
    [0.49, 0.056, 0.13, 0.176],
    [0.54, 0.03, 0.122, 0.142],
  ];
  // The coaming the glass sits in.
  s.skin(
    line.map(([x, half, z0]) =>
      section(x, half + 0.018, z0 - 0.02, z0 + 0.012, { crown: 0.9, keel: 1 })
    ),
    carbon
  );
  s.skin(
    line.map(([x, half, z0, z1]) => canopy(x, half, z0, z1)),
    glass
  );
  // Hoops and the spine frame, standing just proud of the glass.
  for (const [x, half, z0, z1] of [line[1], line[2], line[3], line[4]] as readonly (readonly [
    number,
    number,
    number,
    number,
  ])[]) {
    s.skin(
      [
        canopy(x - 0.007, half + 0.002, z0 - 0.004, z1 + 0.002),
        canopy(x - 0.005, half + 0.007, z0 - 0.004, z1 + 0.007),
        canopy(x + 0.005, half + 0.007, z0 - 0.004, z1 + 0.007),
        canopy(x + 0.007, half + 0.002, z0 - 0.004, z1 + 0.002),
      ],
      steel
    );
  }
  s.pipe(
    line.map(([x, , , z1]) => [x, 0, z1 + 0.003] as Vec3),
    0.006,
    steel
  );
  for (const y of [-1, 1]) {
    s.pipe(
      line
        .slice(0, 5)
        .map(([x, half, z0, z1]) => [x, y * half * 0.72, z0 + (z1 - z0) * 0.7] as Vec3),
      0.004,
      steel
    );
  }
  // The instrument glow at the front of the tub.
  s.box([0.545, 0, 0.13], [0.05, 0.05, 0.016], light, { bevel: 0.004 });
}

function intake(s: Solid): void {
  // A flank scoop: outer cowl, a dark throat and its splitter blades.
  s.within({ at: [-0.08, 0.183, 0.142], turn: [-4, 0, 0] }, () => {
    s.box([0, 0.012, 0], [0.24, 0.07, 0.088], ceramic, { bevel: 0.016, taper: [0.9, 0.66] });
    s.box([0.124, 0.012, -0.002], [0.016, 0.066, 0.082], steel, { bevel: 0.006, taper: [1, 0.72] });
    s.box([0.13, 0.012, -0.003], [0.01, 0.05, 0.064], rubber, { bevel: 0.003, taper: [1, 0.72] });
    for (const z of [-0.02, 0, 0.018]) {
      s.box([0.133, 0.012, z], [0.012, 0.05, 0.004], steel, { bevel: 0.001 });
    }
    s.hazard([0.055, 0.044, 0.008], [1, 0, 0], [0, 1, 0.16], [0.08, 0.018], 5);
    s.vent([-0.06, 0.045, 0.004], [1, 0, 0], [0, 1, 0.16], [0.08, 0.038], 6);
  });
}

/** One landing leg: a drag brace, an oleo and a pad on the deck at `floor`. */
export function landingLeg(s: Solid, root: Vec3, foot: Vec2, floor: number, scale = 1): void {
  const pad: Vec3 = [foot[0], foot[1], floor + 0.012 * scale];
  const knee: Vec3 = [
    root[0] + (foot[0] - root[0]) * 0.5,
    root[1] + (foot[1] - root[1]) * 0.5,
    root[2] + (pad[2] - root[2]) * 0.5,
  ];
  s.box(root, [0.06 * scale, 0.05 * scale, 0.04 * scale], mech);
  s.rod(root, knee, 0.015 * scale, mech);
  s.rod(knee, pad, 0.009 * scale, steel);
  s.ring(
    knee,
    [pad[0] - knee[0], pad[1] - knee[1], pad[2] - knee[2]],
    0.014 * scale,
    0.004 * scale,
    amber
  );
  s.rod(
    [root[0] + 0.07 * scale, root[1], root[2]],
    [knee[0], knee[1], knee[2] - 0.02 * scale],
    0.006 * scale,
    steel
  );
  s.turned(
    [foot[0], foot[1], floor + 0.001],
    [0, 0, 1],
    [
      [0, 0.036 * scale],
      [0.007 * scale, 0.04 * scale],
      [0.013 * scale, 0.032 * scale],
      [0.024 * scale, 0.014 * scale],
    ],
    mech
  );
}

export function scoutCore(s: Solid): void {
  // The chassis everything bolts to, and the keel tray under it.
  s.skin(
    [
      section(-0.665, 0.112, -0.03, 0.15, { crown: 0.8, keel: 0.8 }),
      section(-0.3, 0.13, -0.045, 0.17, { crown: 0.8, keel: 0.8 }),
      section(0.2, 0.12, -0.04, 0.15, { crown: 0.8, keel: 0.8 }),
      section(0.56, 0.07, -0.01, 0.1, { crown: 0.8, keel: 0.8 }),
      section(0.67, 0.05, 0.01, 0.09, { crown: 0.8, keel: 0.8 }),
    ],
    mech
  );
  s.skin(
    [
      section(-0.6, 0.08, -0.075, 0.0, { crown: 1, keel: 0.7 }),
      section(-0.5, 0.118, -0.095, 0.012, { crown: 1, keel: 0.7 }),
      section(0.18, 0.112, -0.09, 0.012, { crown: 1, keel: 0.7 }),
      section(0.5, 0.062, -0.045, 0.02, { crown: 1, keel: 0.7 }),
      section(0.62, 0.03, -0.012, 0.03, { crown: 1, keel: 0.7 }),
    ],
    carbon,
    { round: 0.2 }
  );
  // Armour shells with a dark gap at every break.
  shell(s, -0.655, -0.505, slate, slate);
  shell(s, -0.49, -0.2, paint, paint);
  shell(s, -0.186, 0.085, paint, ceramic);
  shell(s, 0.1, 0.36, paint, slate);
  shell(s, 0.374, 0.655, paint, ceramic);
  cockpit(s);
  s.pair(() => {
    // The mechanical trench along the flank, between the shells and the keel.
    s.greeble([-0.36, 0.13, 0.024], [1, 0, 0], [0, 1, 0], [0.4, 0.034], 13, 21, 0.03);
    s.greeble([0.16, 0.122, 0.024], [1, 0, 0], [0, 1, 0.1], [0.3, 0.03], 10, 34, 0.026);
    s.pipe(
      [
        [-0.6, 0.138, 0.034],
        [-0.42, 0.166, 0.028],
        [-0.12, 0.17, 0.034],
        [0.12, 0.158, 0.026],
        [0.36, 0.122, 0.036],
        [0.56, 0.08, 0.044],
      ],
      0.0085,
      copper
    );
    s.pipe(
      [
        [-0.52, 0.14, 0.008],
        [-0.2, 0.16, 0.004],
        [0.2, 0.146, 0.006],
        [0.46, 0.096, 0.02],
      ],
      0.006,
      rubber
    );
    for (const x of [-0.46, -0.3, -0.14, 0.02, 0.18, 0.34]) {
      s.box([x, 0.158 - Math.max(0, x) * 0.12, 0.026], [0.014, 0.03, 0.036], steel, {
        bevel: 0.003,
      });
    }
    // Ceramic chine strake along the shells' lower lip.
    s.skin(
      [
        section(-0.47, 0.012, 0.052, 0.076, { y: 0.166 }),
        section(-0.1, 0.018, 0.05, 0.08, { y: 0.178 }),
        section(0.3, 0.014, 0.05, 0.074, { y: 0.14 }),
        section(0.6, 0.006, 0.05, 0.064, { y: 0.082 }),
      ],
      ceramic
    );
    intake(s);
    // Running light along the shoulder, and the nose lamps.
    s.pipe(
      [
        [-0.47, 0.118, 0.214],
        [-0.34, 0.124, 0.224],
        [-0.21, 0.126, 0.226],
      ],
      0.0052,
      light
    );
    s.box([0.6, 0.074, 0.076], [0.05, 0.018, 0.02], mech, { bevel: 0.004 });
    s.turned(
      [0.622, 0.076, 0.076],
      [1, 0.1, 0],
      [
        [0, 0.009],
        [0.008, 0.009],
      ],
      lamp
    );
    // Wing root: a bolted shoe, spar stubs and the dark sockets around them.
    s.box([-0.24, 0.178, 0.045], [0.4, 0.05, 0.06], mech, { bevel: 0.01 });
    for (const x of [-0.38, -0.24, -0.1]) {
      s.turned(
        [x, 0.2, 0.045],
        [0, 1, 0],
        [
          [0, 0.028],
          [0.012, 0.028],
          [0.012, 0.018],
          [0.002, 0.018],
        ],
        (band) => (band < 2 ? steel : rubber),
        { caps: [steel, rubber] }
      );
    }
    s.bolts([-0.42, 0.203, 0.064], [-0.06, 0.203, 0.064], [0, 1, 0], 9, 0.006);
    s.bolts([-0.42, 0.203, 0.026], [-0.06, 0.203, 0.026], [0, 1, 0], 9, 0.006);
    // Nacelle pylon: a lattice arm out of the shoulder.
    s.truss([-0.36, 0.15, 0.125], [-0.36, 0.265, 0.128], 0.03, 2, 0.0075, steel);
    s.box([-0.36, 0.272, 0.128], [0.13, 0.014, 0.076], mech, { bevel: 0.005 });
    s.bolts([-0.41, 0.28, 0.152], [-0.31, 0.28, 0.152], [0, 1, 0], 4, 0.006);
    s.bolts([-0.41, 0.28, 0.104], [-0.31, 0.28, 0.104], [0, 1, 0], 4, 0.006);
    // Gun cradle on the shoulder, ahead of the intake.
    s.box([0.13, 0.156, 0.166], [0.12, 0.03, 0.05], mech, { bevel: 0.008 });
    s.bolts([0.085, 0.172, 0.18], [0.175, 0.17, 0.18], [0, 1, 0], 3, 0.006);
    // Shell furniture.
    s.hatch([-0.345, 0.082, 0.2355], [1, 0, 0], [0, 0.17, 1], [0.12, 0.05], ceramic);
    s.vent([-0.58, 0.075, 0.2135], [1, 0, 0], [-0.17, 0.17, 1], [0.09, 0.055], 6);
    decals(s);
  });
  // Dorsal spine: a raised conduit with louvres, a sensor dome and the whip antenna.
  s.skin(
    [
      section(-0.63, 0.026, 0.19, 0.228, { crown: 0.7, keel: 1 }),
      section(-0.44, 0.034, 0.22, 0.268, { crown: 0.7, keel: 1 }),
      section(-0.2, 0.034, 0.235, 0.276, { crown: 0.7, keel: 1 }),
      section(-0.03, 0.022, 0.235, 0.262, { crown: 0.7, keel: 1 }),
    ],
    slate
  );
  s.vent([-0.4, 0, 0.27], [1, 0, 0], [-0.03, 0, 1], [0.13, 0.036], 8);
  s.mark([-0.22, 0, 0.2775], [1, 0, 0], [0, 0, 1], [0.1, 0.012], light);
  s.turned(
    [-0.11, 0, 0.262],
    [0, 0, 1],
    [
      [0, 0.026],
      [0.012, 0.026],
      [0.024, 0.02],
      [0.032, 0.008],
    ],
    steel
  );
  s.rod([-0.53, 0.0, 0.24], [-0.6, 0, 0.375], 0.0042, steel);
  s.turned(
    [-0.6, 0, 0.37],
    [-0.45, 0, 1],
    [
      [0, 0.007],
      [0.012, 0.007],
    ],
    lamp,
    { sides: 6 }
  );
  s.turned(
    [-0.53, 0, 0.23],
    [0, 0, 1],
    [
      [0, 0.016],
      [0.018, 0.013],
    ],
    mech
  );
  s.mark([0.6, 0, 0.1165], [0, 1, 0], [0.25, 0, 1], [0.07, 0.024], amber);
  // Engine bulkhead: thrust ring, bolt circle and the four umbilical ports.
  s.turned(
    [-0.655, 0, 0.09],
    [-1, 0, 0],
    [
      [0, 0.118],
      [0.012, 0.118],
      [0.018, 0.11],
      [0.018, 0.078],
      [0.002, 0.07],
    ],
    (band) => (band < 3 ? steel : rubber),
    { caps: [mech, rubber], squash: 0.86 }
  );
  s.boltRing([-0.672, 0, 0.09], [-1, 0, 0], 0.093, 12, 0.007, mech);
  for (const [y, z] of [
    [0.075, 0.15],
    [-0.075, 0.15],
    [0.08, 0.03],
    [-0.08, 0.03],
  ] as const) {
    s.turned(
      [-0.66, y, z],
      [-1, 0, 0],
      [
        [0, 0.013],
        [0.02, 0.011],
      ],
      copper
    );
  }
  // Scanner socket at the end of the nose.
  s.turned(
    [0.655, 0, 0.052],
    [1, 0, 0],
    [
      [0, 0.052],
      [0.01, 0.052],
      [0.014, 0.046],
      [0.014, 0.03],
      [0.002, 0.026],
    ],
    (band) => (band < 3 ? steel : rubber),
    { caps: [mech, rubber], squash: 0.84 }
  );
}

/** The Scout's three legs, down on the deck at `floor`. */
export function scoutGear(s: Solid, floor: number): void {
  landingLeg(s, [0.42, 0, -0.045], [0.46, 0], floor, 0.9);
  s.pair(() => landingLeg(s, [-0.34, 0.1, -0.07], [-0.38, 0.2], floor));
}

/** Guide rods a module slides out on: hidden in its socket until the refit opens. */
function guideRods(
  s: Solid,
  at: readonly Vec3[],
  axis: Vec3,
  length: number,
  radius: number
): void {
  for (const point of at) {
    const inner: Vec3 = [
      point[0] - axis[0] * length,
      point[1] - axis[1] * length,
      point[2] - axis[2] * length,
    ];
    s.rod(inner, point, radius, steel);
    s.ring(inner, axis, radius * 1.25, radius * 0.4, copper);
  }
}

/** The port wing with `id` fitted. */
export function scoutWing(s: Solid, id: ShipModuleId): void {
  const roots = [-0.38, -0.24, -0.1].map((x): Vec3 => [x, 0.215, 0.045]);
  guideRods(s, roots, [0, 1, 0], 0.09, 0.0125);
  if (id === 'frame-gossamer') {
    gossamerWing(s);
  } else if (id === 'frame-bastion') {
    bastionWing(s);
  } else {
    surveyWing(s);
  }
}

function wingShoe(s: Solid): void {
  s.box([-0.24, 0.222, 0.045], [0.38, 0.028, 0.066], steel, { bevel: 0.008 });
  s.bolts([-0.4, 0.23, 0.079], [-0.08, 0.23, 0.079], [0, 0, 1], 8, 0.006, mech);
}

/** A two-tone delta: skin panels over a spar, a hinged flap, a lit leading edge and a tip pod. */
function surveyWing(s: Solid): void {
  wingShoe(s);
  s.plate(
    [
      [0.03, 0.225],
      [-0.33, 0.7],
      [-0.47, 0.7],
      [-0.4, 0.225],
    ],
    'xy',
    0.022,
    0.062,
    slate,
    { bevel: 0.01 }
  );
  // Leading edge: steel lip with the running light under it.
  s.rod([0.045, 0.225, 0.042], [-0.325, 0.71, 0.042], 0.014, steel);
  s.rod([0.058, 0.232, 0.042], [-0.318, 0.722, 0.042], 0.0062, light);
  // Skin panels, each a separate plate.
  s.plate(
    [
      [-0.0, 0.245],
      [-0.145, 0.435],
      [-0.215, 0.435],
      [-0.17, 0.245],
    ],
    'xy',
    0.06,
    0.078,
    paint,
    { bevel: 0.005 }
  );
  s.plate(
    [
      [-0.158, 0.45],
      [-0.335, 0.685],
      [-0.38, 0.685],
      [-0.225, 0.45],
    ],
    'xy',
    0.06,
    0.076,
    ceramic,
    { bevel: 0.005 }
  );
  s.plate(
    [
      [-0.185, 0.245],
      [-0.23, 0.435],
      [-0.385, 0.435],
      [-0.38, 0.245],
    ],
    'xy',
    0.06,
    0.074,
    ceramic,
    { bevel: 0.005 }
  );
  s.plate(
    [
      [-0.24, 0.45],
      [-0.395, 0.685],
      [-0.455, 0.685],
      [-0.4, 0.45],
    ],
    'xy',
    0.06,
    0.074,
    paint,
    { bevel: 0.005 }
  );
  // The flap, on its own hinge line.
  s.rod([-0.412, 0.24, 0.045], [-0.482, 0.68, 0.045], 0.011, mech);
  s.plate(
    [
      [-0.43, 0.25],
      [-0.492, 0.655],
      [-0.6, 0.655],
      [-0.55, 0.25],
    ],
    'xy',
    0.03,
    0.056,
    paint,
    { bevel: 0.008 }
  );
  s.mark([-0.55, 0.45, 0.0565], [-0.13, 1, 0], [0, 0, 1], [0.34, 0.016], amber);
  for (const y of [0.31, 0.45, 0.59]) {
    s.box([-0.418 - (y - 0.24) * 0.16, y, 0.06], [0.07, 0.016, 0.022], steel, { bevel: 0.004 });
  }
  s.vent([-0.29, 0.335, 0.075], [0, 1, 0], [0, 0, 1], [0.1, 0.05], 7);
  s.hatch([-0.325, 0.565, 0.0755], [0.6, -0.8, 0], [0, 0, 1], [0.075, 0.04], slate);
  stencilText(s, '07', [-0.055, 0.318, 0.0785], [-0.61, 0.79, 0], [0, 0, 1], 0.055);
  s.bolts([-0.03, 0.26, 0.078], [-0.14, 0.41, 0.078], [0, 0, 1], 6, 0.0042);
  s.bolts([-0.19, 0.47, 0.076], [-0.32, 0.67, 0.076], [0, 0, 1], 6, 0.0042);
  // Underside ribs and actuator fairings.
  for (const y of [0.3, 0.42, 0.54, 0.64]) {
    s.box([-0.28 - (y - 0.3) * 0.36, y, 0.014], [0.3 - (y - 0.3) * 0.36, 0.012, 0.02], mech, {
      bevel: 0.003,
    });
  }
  tipPod(s, ceramic);
  // Swept winglet.
  s.plate(
    [
      [-0.4, 0.07],
      [-0.62, 0.235],
      [-0.68, 0.235],
      [-0.62, 0.07],
    ],
    'xz',
    0.706,
    0.724,
    paint,
    { bevel: 0.005 }
  );
  s.rod([-0.398, 0.715, 0.075], [-0.618, 0.715, 0.236], 0.006, steel);
  s.mark([-0.6, 0.7242, 0.19], [1, 0, 0.0], [0, 1, 0], [0.07, 0.016], amber);
}

function tipPod(s: Solid, material: HeroMaterial): void {
  s.turned(
    [-0.68, 0.715, 0.045],
    [1, 0, 0],
    [
      [0, 0.02],
      [0.02, 0.03],
      [0.1, 0.034],
      [0.105, 0.029],
      [0.12, 0.029],
      [0.125, 0.036],
      [0.27, 0.036],
      [0.275, 0.03],
      [0.29, 0.03],
      [0.295, 0.034],
      [0.36, 0.022],
      [0.39, 0.01],
    ],
    (band) =>
      band === 2 || band === 3 || band === 7 || band === 8 ? steel : band > 9 ? light : material,
    { caps: [mech, light] }
  );
}

/** Stacked slabs on a thick box, with a ram bar along the front and a skirt at the tip. */
function bastionWing(s: Solid): void {
  wingShoe(s);
  s.plate(
    [
      [0.02, 0.225],
      [-0.3, 0.66],
      [-0.6, 0.66],
      [-0.56, 0.225],
    ],
    'xy',
    -0.012,
    0.075,
    mech,
    { bevel: 0.014 }
  );
  // The ram bar on its stand-offs.
  s.rod([0.075, 0.225, 0.034], [-0.275, 0.695, 0.034], 0.03, steel);
  for (const t of [0.12, 0.4, 0.68, 0.92]) {
    const x = 0.075 - 0.35 * t;
    const y = 0.225 + 0.47 * t;
    s.ring([x, y, 0.034], [-0.35, 0.47, 0], 0.031, 0.006, amber);
  }
  const slabs: readonly (readonly [readonly Vec2[], HeroMaterial, number])[] = [
    [
      [
        [-0.02, 0.24],
        [-0.135, 0.395],
        [-0.29, 0.395],
        [-0.265, 0.24],
      ],
      ceramic,
      0.135,
    ],
    [
      [
        [-0.15, 0.41],
        [-0.255, 0.55],
        [-0.4, 0.55],
        [-0.32, 0.41],
      ],
      paint,
      0.126,
    ],
    [
      [
        [-0.268, 0.565],
        [-0.325, 0.645],
        [-0.47, 0.645],
        [-0.42, 0.565],
      ],
      ceramic,
      0.118,
    ],
    [
      [
        [-0.285, 0.24],
        [-0.31, 0.395],
        [-0.42, 0.395],
        [-0.42, 0.24],
      ],
      paint,
      0.122,
    ],
    [
      [
        [-0.335, 0.41],
        [-0.415, 0.55],
        [-0.54, 0.55],
        [-0.5, 0.41],
      ],
      ceramic,
      0.114,
    ],
    [
      [
        [-0.44, 0.24],
        [-0.44, 0.395],
        [-0.555, 0.395],
        [-0.545, 0.24],
      ],
      slate,
      0.112,
    ],
  ];
  for (const [outline, material, top] of slabs) {
    s.plate(outline, 'xy', 0.07, top, material, { bevel: 0.014 });
    for (const [x, y] of outline) {
      const cx = outline.reduce((sum, p) => sum + p[0], 0) / 4;
      const cy = outline.reduce((sum, p) => sum + p[1], 0) / 4;
      const at: Vec3 = [x + (cx - x) * 0.3, y + (cy - y) * 0.3, top];
      s.bolts(at, at, [0, 0, 1], 1, 0.0095, mech);
    }
  }
  s.hazard([-0.5, 0.318, 0.1125], [0, 1, 0], [0, 0, 1], [0.13, 0.05], 5);
  stencilText(s, '07', [-0.1, 0.27, 0.1355], [-0.3, 0.95, 0], [0, 0, 1], 0.07, rubber);
  // The skirt: a slab on edge, standing over the tip.
  s.plate(
    [
      [-0.27, 0.0],
      [-0.33, 0.15],
      [-0.6, 0.17],
      [-0.66, 0.0],
      [-0.6, -0.06],
      [-0.34, -0.06],
    ],
    'xz',
    0.685,
    0.735,
    ceramic,
    {
      bevel: 0.014,
      edge: steel,
    }
  );
  s.plate(
    [
      [-0.36, 0.02],
      [-0.385, 0.115],
      [-0.55, 0.13],
      [-0.59, 0.02],
    ],
    'xz',
    0.735,
    0.748,
    paint,
    { bevel: 0.005 }
  );
  s.bolts([-0.34, 0.735, 0.07], [-0.34, 0.735, -0.02], [0, 1, 0], 3, 0.008, mech);
  s.bolts([-0.62, 0.735, 0.05], [-0.62, 0.735, -0.02], [0, 1, 0], 3, 0.008, mech);
  s.mark([-0.47, 0.7485, 0.045], [1, 0, 0], [0, 1, 0], [0.16, 0.014], light);
}

/** An open lattice: spars and ribs with gold film stretched between them. */
function gossamerWing(s: Solid): void {
  wingShoe(s);
  const lead = (t: number): Vec3 => [0.03 - 0.39 * t, 0.23 + 0.47 * t, 0.045];
  const mid = (t: number): Vec3 => [-0.24 - 0.21 * t, 0.23 + 0.47 * t, 0.05];
  const tail = (t: number): Vec3 => [-0.42 - 0.17 * t, 0.23 + 0.47 * t, 0.045];
  s.truss(lead(0), lead(1), 0.016, 9, 0.0052, steel);
  s.rod(tail(0), tail(1), 0.008, ceramic);
  s.rod(mid(0), mid(1), 0.0095, ceramic);
  s.rod([0.052, 0.236, 0.047], [-0.342, 0.71, 0.047], 0.0055, light);
  const stations = [0.06, 0.3, 0.54, 0.78, 1];
  for (const [index, t] of stations.entries()) {
    s.rod(lead(t), tail(t), 0.0065, index % 2 === 0 ? steel : ceramic);
    s.ring(mid(t), [0, 1, 0], 0.011, 0.004, amber);
    const next = stations[index + 1];
    if (next !== undefined) {
      const film = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, material: HeroMaterial) => {
        const cx = (a[0] + b[0] + c[0] + d[0]) / 4;
        const cy = (a[1] + b[1] + c[1] + d[1]) / 4;
        s.plate(
          [a, b, c, d].map((p) => [cx + (p[0] - cx) * 0.88, cy + (p[1] - cy) * 0.86] as const),
          'xy',
          0.043,
          0.049,
          material,
          { bevel: 0.0015 }
        );
      };
      film(lead(t), lead(next), mid(next), mid(t), index % 2 === 0 ? HERO.foil : paint);
      film(mid(t), mid(next), tail(next), tail(t), index % 2 === 0 ? paint : HERO.foil);
      s.rod(mid(t), lead(next), 0.0032, steel);
      s.rod(mid(next), tail(t), 0.0032, steel);
    }
  }
  // A tall whisker fin and a needle tip.
  s.rod([-0.36, 0.71, 0.045], [-0.66, 0.725, 0.33], 0.0062, steel);
  s.rod([-0.58, 0.71, 0.045], [-0.66, 0.725, 0.33], 0.005, steel);
  s.plate(
    [
      [-0.42, 0.075],
      [-0.628, 0.272],
      [-0.652, 0.272],
      [-0.575, 0.075],
    ],
    'xz',
    0.712,
    0.717,
    paint,
    { bevel: 0.0015 }
  );
  s.turned(
    [-0.66, 0.714, 0.045],
    [1, 0, 0],
    [
      [0, 0.008],
      [0.05, 0.014],
      [0.25, 0.014],
      [0.36, 0.004],
    ],
    ceramic,
    {
      caps: [light, light],
    }
  );
}
