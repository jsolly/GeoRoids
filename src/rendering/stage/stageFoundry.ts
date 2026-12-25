/**
 * The title's landmark: a furnace on the horizon behind the pads, the place every towed rock ends
 * up. It is the armoured forge of the play floor stood up in depth: a ring wall of bolted plates
 * with blocks along its crown, a ring of intake lights inside it, the fire in the middle, and
 * conduits under clamped armour that carry its heat away. Stacks and a loading gantry stand behind,
 * all built with the hero modeller so it takes light the way the ships do.
 *
 * Hero space: the viewer stands toward -y, and the floor is at `floor`.
 */

import type { HeroShape } from '../hangar/hero/heroShape';
import { HERO, Solid, type Vec3 } from '../hangar/hero/solid';
import type { Rgb } from '../scene/shading';

const UP: Vec3 = [0, 0, 1];
const { steel, mech, copper, amber, slate, light, lamp, rubber } = HERO;

/** Where the fire burns over the floor, and how wide: the scene lights it there. */
export const FOUNDRY_MELT = { height: 0.5, radius: 0.74 } as const;

/** What its seams and conduits glow with: heat, deep enough that the light on them never bleaches it. */
export const FOUNDRY_HEAT: Readonly<Rgb> = [0.86, 0.24, 0.035];

/** The plates the ring wall is built of, and how wide a gap shows the fire between two. */
const WALL = { plates: 12, foot: 1.72, head: 1.42, inner: 1.02, high: 0.78, gap: 5 } as const;

/** The tone of glowing metal: a deep, even red with no white core to it, as a lamp has. */
const EMBERED = 0.22;

/** A block between two angles, in degrees, whose section is `corners`: radius and height. */
function wedge(
  s: Solid,
  from: number,
  to: number,
  corners: readonly (readonly [number, number])[],
  material: (typeof HERO)[keyof typeof HERO]
): void {
  const steps = 3;
  s.skin(
    Array.from({ length: steps + 1 }, (_, k) => {
      const turn = ((from + ((to - from) * k) / steps) * Math.PI) / 180;
      return corners.map(([r, z]): Vec3 => [Math.cos(turn) * r, Math.sin(turn) * r, z]);
    }),
    material,
    { caps: [material, material], ...(material === light ? { tone: () => EMBERED } : {}) }
  );
}

/** A block of glowing metal. */
function seam(s: Solid, [x, y, z]: Vec3, [dx, dy, dz]: Vec3): void {
  const ring = (h: number): Vec3[] => [
    [x - dx / 2, y - dy / 2, h],
    [x + dx / 2, y - dy / 2, h],
    [x + dx / 2, y + dy / 2, h],
    [x - dx / 2, y + dy / 2, h],
  ];
  s.skin([ring(z - dz / 2), ring(z + dz / 2)], light, {
    caps: [light, light],
    tone: () => EMBERED,
  });
}

function ringWall(s: Solid, z: number): void {
  const { plates, foot, head, inner, high, gap } = WALL;
  s.turned(
    [0, 0, z],
    UP,
    [
      [0, foot + 0.34],
      [0.07, foot + 0.34],
      [0.12, foot + 0.2],
      [0.12, foot],
    ],
    (band) => (band === 1 ? amber : mech),
    { sides: 48 }
  );
  // The core the plates are hung on, red hot where they part.
  for (let k = 0; k < plates; k++) {
    wedge(
      s,
      (k * 360) / plates,
      ((k + 1) * 360) / plates,
      [
        [inner, z + 0.1],
        [foot - 0.12, z + 0.1],
        [head - 0.1, z + high - 0.06],
        [inner, z + high - 0.06],
      ],
      light
    );
  }
  const step = 360 / plates;
  for (let k = 0; k < plates; k++) {
    const [a, b] = [k * step + gap / 2, (k + 1) * step - gap / 2];
    const at = (share: number) => foot + (head - foot) * share;
    const [low, mid, top] = [0.12, 0.5, high];
    const lean = (h: number) => at((h - low) / (top - low));
    // A lower course, an upper one set back from it, and a cap that overhangs both.
    wedge(
      s,
      a,
      b,
      [
        [lean(low) - 0.1, z + low],
        [lean(low), z + low],
        [lean(mid), z + mid],
        [lean(mid) - 0.1, z + mid],
      ],
      mech
    );
    wedge(
      s,
      a + 2,
      b - 2,
      [
        [lean(0.2), z + 0.2],
        [lean(0.2) + 0.05, z + 0.22],
        [lean(0.42) + 0.05, z + 0.4],
        [lean(0.42), z + 0.42],
      ],
      slate
    );
    wedge(
      s,
      a,
      b,
      [
        [inner, z + mid + 0.03],
        [lean(mid) - 0.04, z + mid + 0.03],
        [lean(top) - 0.04, z + top],
        [inner, z + top],
      ],
      slate
    );
    wedge(
      s,
      a - 1,
      b + 1,
      [
        [inner - 0.03, z + top],
        [lean(top) + 0.05, z + top],
        [lean(top) + 0.02, z + top + 0.07],
        [inner - 0.01, z + top + 0.07],
      ],
      steel
    );
    // A block on the crown over every plate, with a lamp in its face.
    const middle = (a + b) / 2;
    s.within({ turn: [middle, 0, 0] }, () => {
      const r = (inner + lean(top)) / 2 + 0.03;
      s.box([r, 0, z + top + 0.2], [0.34, 0.44, 0.26], mech, { bevel: 0.05, taper: [0.8, 0.82] });
      s.box([r, 0, z + top + 0.34], [0.2, 0.28, 0.05], steel, { bevel: 0.015 });
      s.box([r + 0.165, 0, z + top + 0.19], [0.03, 0.2, 0.05], lamp, { bevel: 0.008 });
      for (const side of [-1, 1]) {
        s.box([foot + 0.02, side * 0.3, z + 0.3], [0.09, 0.07, 0.4], steel, {
          bevel: 0.02,
          shift: [-0.09, 0],
        });
      }
      s.box([foot - 0.02, 0, z + 0.31], [0.06, 0.26, 0.1], rubber, { bevel: 0.012 });
      seam(s, [foot + 0.005, 0, z + 0.31], [0.05, 0.2, 0.035]);
      // The intake's lights, round the inside of the lip.
      seam(s, [inner - 0.045, 0, z + top + 0.03], [0.05, 0.3, 0.045]);
    });
  }
  s.turned(
    [0, 0, z + 0.2],
    UP,
    [
      [0, inner - 0.1],
      [0.02, 0.1],
    ],
    light,
    { sides: 40, caps: [null, light] }
  );
}

/** A conduit away from the wall, `turn` degrees round it: a hot main under clamped armour. */
function conduit(s: Solid, z: number, turn: number, long: number): void {
  s.within({ turn: [turn, 0, 0] }, () => {
    const from = WALL.foot + 0.1;
    s.box([from + long / 2, 0, z + 0.05], [long, 0.52, 0.1], mech, { bevel: 0.03 });
    seam(s, [from + long / 2, 0, z + 0.16], [long, 0.12, 0.05]);
    const bays = Math.round(long / 0.62);
    for (let k = 0; k <= bays; k++) {
      const x = from + (long * k) / bays;
      s.box([x, 0, z + 0.17], [0.16, 0.56, 0.3], k === bays ? slate : mech, { bevel: 0.04 });
      s.box([x, 0, z + 0.33], [0.1, 0.3, 0.04], steel, { bevel: 0.012 });
      if (k < bays) {
        for (const side of [-1, 1]) {
          s.box(
            [x + long / bays / 2, side * 0.17, z + 0.17],
            [(long / bays) * 0.72, 0.15, 0.16],
            slate,
            { bevel: 0.035 }
          );
        }
      }
    }
    // The head it ends in.
    s.box([from + long + 0.24, 0, z + 0.26], [0.5, 0.8, 0.5], slate, {
      bevel: 0.08,
      taper: [0.8, 0.8],
    });
    s.box([from + long + 0.24, 0, z + 0.54], [0.3, 0.42, 0.08], steel, { bevel: 0.02 });
    seam(s, [from + long + 0.49, 0, z + 0.27], [0.04, 0.34, 0.07]);
  });
}

function stack(s: Solid, at: Vec3, height: number, radius: number): void {
  s.turned(
    at,
    UP,
    [
      [0, radius * 1.5],
      [0.16, radius * 1.5],
      [0.24, radius],
      [height * 0.6, radius * 0.86],
      [height * 0.62, radius * 0.98],
      [height * 0.66, radius * 0.98],
      [height * 0.68, radius * 0.84],
      [height - 0.1, radius * 0.78],
      [height - 0.06, radius * 0.96],
      [height, radius * 0.96],
    ],
    (band) => (band < 2 ? mech : band === 4 || band === 8 ? amber : slate),
    { sides: 18, caps: [null, mech] }
  );
  for (const share of [0.3, 0.64, 0.95]) {
    s.within({ at: [at[0], at[1], at[2] + height * share] }, () => {
      s.box([0, -radius * 1.0, 0], [0.09, 0.03, 0.05], lamp, { bevel: 0.008 });
    });
  }
}

function yard(s: Solid, z: number): void {
  stack(s, [-1.5, 1.9, z], 3, 0.28);
  stack(s, [-0.86, 2.1, z], 2.3, 0.2);
  stack(s, [1.7, 1.9, z], 2.6, 0.23);
  // The loading gantry: two trussed legs and a boom out over the melt.
  s.truss([2.5, 0.5, z], [2.5, 0.5, z + 2.1], 0.16, 9, 0.026, steel);
  s.truss([3.3, 0.9, z], [2.62, 0.6, z + 2.05], 0.12, 9, 0.022, steel);
  s.truss([2.9, 0.62, z + 2.12], [0.62, 0.1, z + 2.34], 0.14, 10, 0.022, amber);
  s.box([2.5, 0.42, z + 1.86], [0.4, 0.4, 0.34], slate, { bevel: 0.04 });
  s.box([2.5, 0.21, z + 1.9], [0.3, 0.02, 0.12], lamp, { bevel: 0.01 });
  conduit(s, z, 184, 2.1);
  conduit(s, z, -4, 1.6);
  conduit(s, z, -118, 1.1);
  conduit(s, z, -58, 1.1);
  for (const [from, to] of [
    [
      [-1.5, 1.9],
      [-1.0, 1.0],
    ],
    [
      [1.7, 1.9],
      [1.05, 0.95],
    ],
  ] as const) {
    s.pipe(
      [
        [from[0], from[1], z + 1.1],
        [from[0] * 0.95, from[1] * 0.85, z + 1.25],
        [to[0], to[1], z + 1.05],
        [to[0], to[1], z + 0.7],
      ],
      0.09,
      copper,
      12
    );
  }
}

/** The foundry, standing on a floor at `floor`. */
export function stageFoundry(floor: number): HeroShape {
  const s = new Solid(47);
  ringWall(s, floor);
  yard(s, floor);
  return s.finish();
}
