/**
 * Painted surface detail for the hero hulls: plating, panel lines, rivets,
 * stencils and soot, laid over the models of `shipModels.ts` straight down, in
 * the same outline units. The WebGL2 hero pass (`heroHulls.ts`) samples it per
 * pixel, so markings stay crisp where geometry that thin would shimmer.
 *
 * Channels: red is tone (128 leaves the paint alone), green white livery and stencils and
 * blue the pilot's callsign enamel; amber where green and blue lie together.
 * Everything is a fixed drawing plus hashed grain, so a hull always looks the
 * same. The kit's own plating carries its marks whatever is fitted; the wings or
 * sponsons and the drive bring theirs, and soot gathers wherever the fitted
 * bells and guns are. The Canvas 2D twin draws the models without it.
 */

import type { ShipModuleId } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import type { MeshEntry, ShipFit } from './meshes';
import type { Point2 } from './meshGeometry';
import { shipBells, shipGun } from './shipMounts';

/** Half the side of the square a model's maps cover, in model units: its reach plus a margin. */
export const SHIP_DETAIL_REACH = 1.05;

type Lamp = readonly [x: number, y: number, reach: number];
export interface ShipLamps {
  /** Engine bells and guns: place and the reach of their light on the hull, in model units. */
  readonly bells: readonly Lamp[];
  readonly guns: readonly Lamp[];
}

/** A closed plate and its tone, a line, or a rectangle; `y` parts are mirrored across the hull. */
type Line = readonly [x0: number, y0: number, x1: number, y1: number];
type Rect = readonly [x0: number, y0: number, x1: number, y1: number];

interface Marks {
  /** Plates a shade lighter or darker than their neighbours. */
  readonly plates?: readonly (readonly [...Rect, tone: number])[];
  readonly lines?: readonly Line[];
  /** Dark slots: vents and louvres. */
  readonly slots?: readonly Rect[];
  /** Rows of rivets, at a fixed pitch. */
  readonly rivets?: readonly Line[];
  /** Racing livery: broad white blocks, big enough to read at flight zoom; hull numbers cut through them. */
  readonly livery?: readonly (readonly Point2[])[];
  /** White stencil bars, callsign bars and hazard-striped bars. */
  readonly stencils?: readonly Rect[];
  readonly enamel?: readonly Rect[];
  readonly hazard?: readonly Rect[];
  /** Hull numbers: where the first bar starts and its height; read as tiny block type. */
  readonly numbers?: readonly (readonly [x: number, y: number, height: number])[];
  /** Soot: centre, radius and depth. */
  readonly soot?: readonly (readonly [x: number, y: number, radius: number, depth: number])[];
}

type DetailPlan = Required<Marks>;

/** Marks on the plating every fit of a kit shares. */
const HULL_MARKS: Readonly<Record<ShipKitId, Marks>> = {
  scout: {
    plates: [
      // Barrel sections of the capsule.
      [-0.42, 0, -0.2, 0.2, 138],
      [-0.2, 0, 0.08, 0.2, 118],
      [0.12, 0.06, 0.4, 0.2, 140],
      [0.4, 0, 0.64, 0.16, 116],
    ],
    lines: [
      [-0.42, -0.2, -0.42, 0.2],
      [-0.2, -0.2, -0.2, 0.2],
      [0.4, -0.17, 0.4, 0.17],
      [0.5, -0.15, 0.5, 0.15],
      [0.12, 0.115, 0.6, 0.075],
      [-0.6, 0.14, 0.08, 0.145],
    ],
    slots: [
      [-0.56, 0.05, -0.54, 0.11],
      [-0.53, 0.05, -0.51, 0.11],
      [-0.12, 0.17, 0.02, 0.185],
      [-0.12, 0.2, 0.02, 0.215],
      [-0.12, 0.23, 0.02, 0.245],
    ],
    rivets: [[-0.4, 0.17, 0.06, 0.18]],
    livery: [
      // A stripe down each side of the spine, and a band behind the nose.
      [
        [-0.4, 0.135],
        [0.36, 0.125],
        [0.4, 0.2],
        [-0.4, 0.2],
      ],
      [
        [0.56, -0.18],
        [0.63, -0.18],
        [0.63, 0.18],
        [0.56, 0.18],
      ],
    ],
    stencils: [[0.68, -0.02, 0.8, 0.02]],
  },
  hauler: {
    plates: [
      [-0.38, 0.5, -0.02, 0.9, 114],
      [0.06, 0.5, 0.32, 0.9, 138],
      [0.32, 0.5, 0.6, 0.9, 122],
      [-0.75, 0.28, -0.4, 0.36, 114],
      [-0.4, 0.28, -0.1, 0.36, 142],
      [-0.12, 0.08, 0.02, 0.24, 140],
    ],
    lines: [
      [0.06, 0.46, 0.06, 0.92],
      [0.34, 0.46, 0.34, 0.92],
      [0.6, 0.46, 0.6, 0.92],
      [-0.4, 0.55, 0.7, 0.55],
      [-0.4, 0.845, 0.68, 0.845],
      [-0.4, 0.28, -0.4, 0.36],
      [-0.7, 0.32, -0.16, 0.32],
      [-0.17, -0.26, -0.17, 0.26],
    ],
    slots: [
      [0.43, 0.6, 0.45, 0.7],
      [0.465, 0.6, 0.485, 0.7],
      [0.5, 0.6, 0.52, 0.7],
      [-0.73, 0.05, -0.7, 0.13],
      [-0.73, 0.17, -0.7, 0.25],
    ],
    rivets: [
      [0.1, 0.87, 0.58, 0.87],
      [0.1, 0.52, 0.58, 0.52],
      [-0.36, 0.87, 0, 0.87],
      [-0.66, 0.34, -0.2, 0.34],
    ],
    livery: [
      // The number block round each tower, and a band across the winch deck.
      [
        [0.1, 0.44],
        [0.36, 0.44],
        [0.3, 0.94],
        [0.04, 0.94],
      ],
      [
        [-0.75, 0.29],
        [-0.12, 0.29],
        [-0.12, 0.33],
        [-0.75, 0.33],
      ],
    ],
    stencils: [[-0.115, -0.03, -0.105, 0.03]],
    enamel: [
      [-0.045, 0.2, -0.015, 0.27],
      [-0.75, -0.36, -0.7, 0.36],
    ],
    hazard: [[0.62, 0.5, 0.67, 0.86]],
    numbers: [[0.1, 0.69, 0.13]],
    soot: [[-0.78, 0, 0.2, 0.25]],
  },
};

/** Marks a fitted hull frame or drive brings with its own plating. */
const MODULE_MARKS: Readonly<Record<ShipKitId, Partial<Record<ShipModuleId, Marks>>>> = {
  scout: {
    'frame-standard': {
      plates: [
        [-0.42, 0.26, -0.24, 0.48, 142],
        [-0.12, 0.26, 0.1, 0.4, 114],
        [-0.56, 0.4, -0.42, 0.5, 112],
      ],
      lines: [
        // A spar, two ribs, an access hatch and the flap hinge.
        [0.06, 0.24, -0.27, 0.6],
        [-0.52, 0.27, -0.56, 0.66],
        [-0.24, 0.26, -0.24, 0.56],
        [-0.42, 0.48, -0.42, 0.64],
        [-0.1, 0.27, -0.1, 0.34],
      ],
      rivets: [
        [0.02, 0.27, -0.24, 0.56],
        [-0.55, 0.3, -0.59, 0.64],
      ],
      // A swept panel across each wing, square to the airflow at both edges.
      livery: [
        [
          [-0.6, 0.5],
          [-0.14, 0.5],
          [-0.27, 0.62],
          [-0.6, 0.62],
        ],
      ],
      hazard: [[-0.62, 0.635, -0.575, 0.69]],
      numbers: [[-0.5, 0.56, 0.07]],
    },
    'frame-bastion': {
      plates: [
        [0.05, 0.22, 0.18, 0.5, 116],
        [-0.6, 0.5, -0.53, 0.7, 114],
      ],
      lines: [
        [-0.55, 0.515, 0.22, 0.515],
        [0.26, 0.22, 0.22, 0.52],
        [-0.2, 0.702, -0.2, 0.77],
      ],
      rivets: [
        [-0.54, 0.7, 0.14, 0.7],
        [0.25, 0.25, 0.2, 0.66],
      ],
      hazard: [[0.19, 0.29, 0.245, 0.51]],
      numbers: [[-0.225, 0.6, 0.075]],
    },
    'frame-gossamer': {
      lines: [
        [-0.22, 0.27, -0.5, 0.27],
        [-0.34, 0.52, -0.52, 0.52],
        [-0.42, 0.26, -0.5, 0.5],
      ],
      rivets: [[-0.32, 0.52, -0.52, 0.74]],
      stencils: [[-0.5, 0.6, -0.47, 0.66]],
    },
    'engine-standard': {
      plates: [
        [-0.6, 0.3, -0.45, 0.46, 116],
        [-0.28, 0.3, -0.14, 0.46, 140],
      ],
      lines: [
        [-0.5, 0.28, -0.5, 0.48],
        [-0.2, 0.28, -0.2, 0.48],
        [-0.7, 0.38, -0.12, 0.38],
      ],
      slots: [
        [-0.66, 0.335, -0.6, 0.35],
        [-0.66, 0.41, -0.6, 0.425],
      ],
      rivets: [
        [-0.48, 0.31, -0.22, 0.31],
        [-0.48, 0.45, -0.22, 0.45],
      ],
      livery: [
        [
          [-0.22, 0.25],
          [-0.13, 0.25],
          [-0.13, 0.52],
          [-0.22, 0.52],
        ],
      ],
    },
    'engine-torch': {
      plates: [[-0.31, 0.23, -0.25, 0.5, 118]],
      lines: [
        [-0.62, 0.23, -0.62, 0.5],
        [-0.31, 0.23, -0.31, 0.5],
        [-0.31, 0.365, -0.08, 0.365],
      ],
      slots: [
        [-0.68, 0.3, -0.64, 0.33],
        [-0.68, 0.4, -0.64, 0.43],
      ],
      hazard: [[-0.13, 0.24, -0.095, 0.49]],
    },
    'engine-vane': {
      lines: [
        [-0.56, 0.3, -0.56, 0.46],
        [-0.68, 0.38, -0.24, 0.38],
      ],
      enamel: [[-0.3, 0.29, -0.27, 0.47]],
    },
  },
  hauler: {
    'frame-standard': {
      plates: [[-0.55, 0.88, -0.38, 1.12, 138]],
      lines: [[-0.38, 0.88, -0.38, 1.12]],
      slots: [[-0.5, 0.92, -0.32, 0.93]],
      rivets: [[-0.52, 1.07, -0.24, 1.07]],
      stencils: [[-0.44, 0.97, -0.34, 1.01]],
      hazard: [[-0.6, 0.9, -0.555, 1.08]],
    },
    'frame-bastion': {
      plates: [
        [-0.54, 0.9, -0.4, 1.08, 116],
        [0.18, 0.9, 0.3, 1.08, 138],
      ],
      lines: [
        [-0.4, 0.9, -0.4, 1.08],
        [0.3, 0.9, 0.3, 1.08],
      ],
      rivets: [
        [-0.55, 1.095, 0.44, 1.095],
        [-0.55, 0.885, 0.44, 0.885],
      ],
      stencils: [[-0.35, 0.97, -0.29, 1.01]],
      hazard: [[-0.075, 0.905, -0.015, 1.075]],
    },
    'engine-standard': {
      plates: [[-0.68, 0.7, -0.6, 0.98, 116]],
      lines: [[-0.72, 0.83, -0.4, 0.83]],
      slots: [
        [-0.65, 0.76, -0.61, 0.79],
        [-0.65, 0.87, -0.61, 0.9],
      ],
    },
    'engine-torch': {
      lines: [
        [-0.65, 0.62, -0.65, 0.95],
        [-0.72, 0.785, -0.3, 0.785],
      ],
      slots: [
        [-0.71, 0.7, -0.67, 0.73],
        [-0.71, 0.84, -0.67, 0.87],
      ],
      hazard: [[-0.345, 0.62, -0.305, 0.95]],
    },
    'engine-vane': {
      lines: [[-0.7, 0.83, -0.4, 0.83]],
      enamel: [[-0.47, 0.74, -0.44, 0.92]],
    },
  },
};

/** Where a kit's fire marks and lights its plating, around the fitted bells and guns. */
const FIRE = {
  scout: {
    /** Reach of each bell's light, spine first, and its soot: how far ahead, how wide, how deep. */
    bells: [0.46, 0.38, 0.38],
    bellSoot: { ahead: 0.08, radius: [0.26, 0.2], depth: 0.5 },
    /** The muzzle flash's light sits ahead of the barrel and a little inboard. */
    gun: { ahead: 0.09, inboard: 0.005, reach: 0.26 },
    gunSoot: { ahead: -0.03, radius: 0.07 },
  },
  hauler: {
    bells: [0.52, 0.52],
    bellSoot: { ahead: 0.12, radius: [0.3], depth: 0.55 },
    gun: { ahead: 0.1, inboard: 0.055, reach: 0.34 },
    gunSoot: { ahead: 0, radius: 0.09 },
  },
} as const;

function fitOf(entry: MeshEntry): ShipFit {
  if (!entry.ship) {
    throw new Error(`${entry.id} is not a crew hull`);
  }
  return entry.ship;
}

/** The marks of a ship as it is fitted. */
function planOf({ kitId, loadout }: ShipFit): DetailPlan {
  const modules = MODULE_MARKS[kitId];
  const sources = [HULL_MARKS[kitId], modules[loadout.hull], modules[loadout.engine]];
  const all = <K extends keyof Marks>(key: K): DetailPlan[K][number][] =>
    sources.flatMap((marks) => [...((marks?.[key] ?? []) as DetailPlan[K][number][])]);
  const { bellSoot, gunSoot } = FIRE[kitId];
  const bells = shipBells(kitId, loadout).filter((bell) => bell.p >= 0);
  const gun = shipGun(kitId, loadout);
  return {
    plates: all('plates'),
    lines: all('lines'),
    slots: all('slots'),
    rivets: all('rivets'),
    livery: all('livery'),
    stencils: all('stencils'),
    enamel: all('enamel'),
    hazard: all('hazard'),
    numbers: all('numbers'),
    soot: [
      ...all('soot'),
      ...bells.map(
        ({ f, p }, i) => [f + bellSoot.ahead, p, bellSoot.radius[i] ?? 0.2, bellSoot.depth] as const
      ),
      [gun.f + gunSoot.ahead, gun.p, gunSoot.radius, 0.5],
    ],
  };
}

/** Where a hull's bells and guns throw light on it, in its normalized model units. */
export function shipLamps(entry: MeshEntry): ShipLamps {
  const { kitId, loadout } = fitOf(entry);
  const fire = FIRE[kitId];
  const unit = entry.sourceScale;
  const lamp = (x: number, y: number, radius: number): Lamp => [x * unit, y * unit, radius * unit];
  const { f, p } = shipGun(kitId, loadout);
  const { ahead, inboard, reach } = fire.gun;
  return {
    bells: shipBells(kitId, loadout).map((bell, i) =>
      lamp(bell.f, bell.p, fire.bells[i] ?? fire.bells[0])
    ),
    guns: [1, -1].map((side) => lamp(f + ahead, (p - inboard) * side, reach)),
  };
}

type Layer = CanvasRenderingContext2D;

/** Paint one grey layer in outline units and return its pixels. */
function layer(size: number, unit: number, ground: number, paint: (c: Layer) => void): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  if (!c) {
    throw new Error('Ship markings need a 2D canvas');
  }
  c.fillStyle = grey(ground);
  c.fillRect(0, 0, size, size);
  const scale = (size * unit) / (2 * SHIP_DETAIL_REACH);
  c.setTransform(scale, 0, 0, scale, size / 2, size / 2);
  paint(c);
  return c.getImageData(0, 0, size, size);
}

function grey(tone: number, alpha = 1): string {
  return `rgba(${tone},${tone},${tone},${alpha})`;
}

/** Run a drawing on both sides of the hull's long axis. */
function bothSides(c: Layer, paint: () => void): void {
  paint();
  c.save();
  c.scale(1, -1);
  paint();
  c.restore();
}

function box(c: Layer, [x0, y0, x1, y1]: Rect): void {
  c.fillRect(x0, y0, x1 - x0, y1 - y0);
}

function stroke(c: Layer, [x0, y0, x1, y1]: Line, width: number, style: string, shift = 0): void {
  c.strokeStyle = style;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(x0 + shift, y0 + shift);
  c.lineTo(x1 + shift, y1 + shift);
  c.stroke();
}

function paintTone(c: Layer, plan: DetailPlan): void {
  bothSides(c, () => {
    for (const [x0, y0, x1, y1, tone] of plan.plates) {
      c.fillStyle = grey(tone);
      box(c, [x0, y0, x1, y1]);
    }
    for (const [x, y, radius, depth] of plan.soot) {
      const smudge = c.createRadialGradient(x, y, radius * 0.15, x, y, radius);
      smudge.addColorStop(0, grey(24, depth));
      smudge.addColorStop(1, grey(24, 0));
      c.fillStyle = smudge;
      c.beginPath();
      c.arc(x, y, radius, 0, Math.PI * 2);
      c.fill();
    }
    for (const line of plan.lines) {
      // A lit lower lip under a dark groove reads as a cut in the plate.
      stroke(c, line, 0.008, grey(190, 0.7), 0.008);
      stroke(c, line, 0.011, grey(34, 0.95));
    }
    for (const [x0, y0, x1, y1] of plan.rivets) {
      const count = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 0.055));
      for (let i = 0; i <= count; i++) {
        const x = x0 + ((x1 - x0) * i) / count;
        const y = y0 + ((y1 - y0) * i) / count;
        c.fillStyle = grey(60);
        c.beginPath();
        c.arc(x + 0.003, y + 0.003, 0.008, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = grey(196);
        c.beginPath();
        c.arc(x, y, 0.005, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.fillStyle = grey(16);
    for (const slot of plan.slots) {
      box(c, slot);
    }
  });
}

/** Three hull numbers as block bars: legible as type at hangar size, as a stencil in play. */
const DIGIT_BARS: readonly (readonly Rect[])[] = [
  [
    [0, 0, 0.55, 0.18],
    [0.37, 0.18, 0.55, 1],
  ],
  [
    [0, 0, 0.18, 1],
    [0.37, 0, 0.55, 1],
    [0, 0, 0.55, 0.18],
    [0, 0.82, 0.55, 1],
  ],
  [
    [0, 0, 0.55, 0.18],
    [0, 0.41, 0.55, 0.59],
    [0, 0.82, 0.55, 1],
    [0.37, 0, 0.55, 1],
  ],
];

function paintWhite(c: Layer, plan: DetailPlan): void {
  c.fillStyle = grey(255);
  bothSides(c, () => {
    for (const block of plan.livery) {
      c.beginPath();
      for (const [x, y] of block) {
        c.lineTo(x, y);
      }
      c.closePath();
      c.fill();
    }
    for (const bar of [...plan.stencils, ...plan.hazard]) {
      box(c, bar);
    }
  });
  // Type is not mirrored: both sides read the same way. Over livery it is cut out of the white.
  c.globalCompositeOperation = 'difference';
  for (const [x, y, height] of plan.numbers) {
    for (const side of [y, -y]) {
      DIGIT_BARS.forEach((bars, digit) => {
        for (const [x0, y0, x1, y1] of bars) {
          c.fillRect(
            x + digit * height * 0.75 + x0 * height,
            side - height / 2 + y0 * height,
            (x1 - x0) * height,
            (y1 - y0) * height
          );
        }
      });
    }
  }
  c.globalCompositeOperation = 'source-over';
  bothSides(c, () => paintHazardGaps(c, plan));
}

/** Slanted black gaps across every hazard bar, clipped to it. */
function paintHazardGaps(c: Layer, plan: DetailPlan): void {
  for (const bar of plan.hazard) {
    const [x0, y0, x1, y1] = bar;
    c.save();
    c.beginPath();
    c.rect(x0, y0, x1 - x0, y1 - y0);
    c.clip();
    for (let y = y0 - 0.06; y < y1 + 0.06; y += 0.06) {
      stroke(c, [x0 - 0.01, y, x1 + 0.01, y + 0.05], 0.026, grey(0));
    }
    c.restore();
  }
}

/** Smooth hashed grain in 0..1: weathering that is the same on every hull and machine. */
function grain(x: number, y: number): number {
  const at = (column: number, row: number) => {
    let h = Math.imul(column, 374761393) + Math.imul(row, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
  const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
  return top + (bottom - top) * fy;
}

/** A hull's painted maps, `size` texels square: RGBA rows from -y to +y. */
export function paintShipDetail(entry: MeshEntry, size: number): ImageData {
  const plan = planOf(fitOf(entry));
  const unit = entry.sourceScale;
  const tone = layer(size, unit, 128, (c) => paintTone(c, plan));
  const white = layer(size, unit, 0, (c) => paintWhite(c, plan)).data;
  const enamel = layer(size, unit, 0, (c) => {
    c.fillStyle = grey(255);
    bothSides(c, () => {
      for (const bar of [...plan.enamel, ...plan.hazard]) {
        box(c, bar);
      }
      paintHazardGaps(c, plan);
    });
  }).data;
  const out = tone.data;
  for (let i = 0; i < out.length; i += 4) {
    const texel = i / 4;
    const x = texel % size;
    const y = Math.floor(texel / size);
    // Streaks run along the hull, with a finer mottle over them.
    const wear = grain(x / 34, y / 5) * 0.6 + grain(x / 7 + 90, y / 7) * 0.4;
    out[i] = (out[i] as number) * (0.88 + 0.24 * wear);
    // Markings chip where the grain runs thin.
    const chip = wear < 0.24 ? 0.35 : 1;
    out[i + 1] = (white[i] as number) * chip;
    out[i + 2] = (enamel[i] as number) * chip;
  }
  return tone;
}
