/**
 * Lettering for hull numbers, part marks and the deck: squared strokes with cut
 * corners, the same hand as the HUD's Chakra Petch, laid as flat paint.
 */

import {
  add,
  cross,
  type Face,
  HERO,
  type HeroMaterial,
  type Solid,
  scaleOf,
  unit,
  type Vec2,
  type Vec3,
} from './solid';

/** Stroke centre lines on a box 3 wide and 5 tall, x right and y down. */
type Stroke = readonly Vec2[];

const RING: Stroke = [
  [0.9, 0],
  [2.1, 0],
  [3, 0.9],
  [3, 4.1],
  [2.1, 5],
  [0.9, 5],
  [0, 4.1],
  [0, 0.9],
  [0.9, 0],
];
const BOWL: Stroke = [
  [0, 0],
  [2.2, 0],
  [3, 0.8],
  [3, 2.1],
  [2.2, 2.9],
  [0, 2.9],
];
const turned = (strokes: readonly Stroke[]): Stroke[] =>
  strokes.map((stroke) => stroke.map(([x, y]) => [3 - x, 5 - y]));
const SIX: readonly Stroke[] = [
  [
    [2.8, 0],
    [0.9, 0],
    [0, 0.9],
    [0, 4.1],
    [0.9, 5],
    [2.1, 5],
    [3, 4.1],
    [3, 3.1],
    [2.2, 2.3],
    [0, 2.3],
  ],
];

const GLYPHS: Readonly<Record<string, readonly Stroke[]>> = {
  '0': [RING],
  '1': [
    [
      [0.5, 1],
      [1.6, 0],
      [1.6, 5],
    ],
    [
      [0.4, 5],
      [2.8, 5],
    ],
  ],
  '2': [
    [
      [0, 0.9],
      [0.9, 0],
      [2.1, 0],
      [3, 0.9],
      [3, 1.9],
      [0, 4.2],
      [0, 5],
      [3, 5],
    ],
  ],
  '3': [
    [
      [0, 0],
      [2.2, 0],
      [3, 0.8],
      [3, 1.8],
      [2.3, 2.5],
      [0.8, 2.5],
    ],
    [
      [2.3, 2.5],
      [3, 3.2],
      [3, 4.2],
      [2.2, 5],
      [0, 5],
    ],
  ],
  '4': [
    [
      [2.3, 5],
      [2.3, 0],
      [1.6, 0],
      [0, 3],
      [0, 3.7],
      [3.2, 3.7],
    ],
  ],
  '5': [
    [
      [3, 0],
      [0, 0],
      [0, 2.2],
      [2.1, 2.2],
      [3, 3.1],
      [3, 4.1],
      [2.1, 5],
      [0, 5],
    ],
  ],
  '6': SIX,
  '7': [
    [
      [0, 0],
      [3, 0],
      [3, 0.9],
      [1.2, 5],
    ],
  ],
  '8': [
    RING,
    [
      [0, 2.5],
      [3, 2.5],
    ],
  ],
  '9': turned(SIX),
  A: [
    [
      [0, 5],
      [0, 1.3],
      [1.1, 0],
      [1.9, 0],
      [3, 1.3],
      [3, 5],
    ],
    [
      [0, 3.2],
      [3, 3.2],
    ],
  ],
  B: [
    [
      [0, 0],
      [2.2, 0],
      [3, 0.8],
      [3, 1.8],
      [2.3, 2.5],
      [3, 3.2],
      [3, 4.2],
      [2.2, 5],
      [0, 5],
      [0, 0],
    ],
    [
      [0, 2.5],
      [2.3, 2.5],
    ],
  ],
  C: [
    [
      [3, 0.9],
      [2.1, 0],
      [0.9, 0],
      [0, 0.9],
      [0, 4.1],
      [0.9, 5],
      [2.1, 5],
      [3, 4.1],
    ],
  ],
  D: [
    [
      [0, 0],
      [1.9, 0],
      [3, 1.1],
      [3, 3.9],
      [1.9, 5],
      [0, 5],
      [0, 0],
    ],
  ],
  E: [
    [
      [3, 0],
      [0, 0],
      [0, 5],
      [3, 5],
    ],
    [
      [0, 2.5],
      [2.4, 2.5],
    ],
  ],
  F: [
    [
      [3, 0],
      [0, 0],
      [0, 5],
    ],
    [
      [0, 2.5],
      [2.4, 2.5],
    ],
  ],
  G: [
    [
      [3, 0.9],
      [2.1, 0],
      [0.9, 0],
      [0, 0.9],
      [0, 4.1],
      [0.9, 5],
      [2.1, 5],
      [3, 4.1],
      [3, 2.8],
      [1.7, 2.8],
    ],
  ],
  H: [
    [
      [0, 0],
      [0, 5],
    ],
    [
      [3, 0],
      [3, 5],
    ],
    [
      [0, 2.5],
      [3, 2.5],
    ],
  ],
  I: [
    [
      [1.5, 0],
      [1.5, 5],
    ],
  ],
  L: [
    [
      [0, 0],
      [0, 5],
      [3, 5],
    ],
  ],
  N: [
    [
      [0, 5],
      [0, 0],
      [3, 5],
      [3, 0],
    ],
  ],
  O: [RING],
  P: [
    [
      [0, 5],
      [0, 0],
    ],
    BOWL,
  ],
  R: [
    [
      [0, 5],
      [0, 0],
    ],
    BOWL,
    [
      [1.5, 2.9],
      [3, 5],
    ],
  ],
  S: [
    [
      [3, 0.9],
      [2.1, 0],
      [0.9, 0],
      [0, 0.9],
      [0, 1.7],
      [0.8, 2.5],
      [2.2, 2.5],
      [3, 3.3],
      [3, 4.1],
      [2.1, 5],
      [0.9, 5],
      [0, 4.1],
    ],
  ],
  T: [
    [
      [-0.1, 0],
      [3.1, 0],
    ],
    [
      [1.5, 0],
      [1.5, 5],
    ],
  ],
  U: [
    [
      [0, 0],
      [0, 4.1],
      [0.9, 5],
      [2.1, 5],
      [3, 4.1],
      [3, 0],
    ],
  ],
  V: [
    [
      [0, 0],
      [1.5, 5],
      [3, 0],
    ],
  ],
  Y: [
    [
      [0, 0],
      [0, 1.3],
      [1.5, 2.8],
      [3, 1.3],
      [3, 0],
    ],
    [
      [1.5, 2.8],
      [1.5, 5],
    ],
  ],
  '-': [
    [
      [0.5, 2.6],
      [2.5, 2.6],
    ],
  ],
  ' ': [],
};

/** Stroke weight and the pitch from one letter to the next, in the box's units. */
const WEIGHT = 0.86;
const PITCH = 4.85;
const BOX = 5 + WEIGHT;
/** Paint stands this far off its surface, clear of the plate beneath. */
const LIFT = 0.0016;

/** How long `text` runs at `height`. */
export function stencilLength(text: string, height: number): number {
  return ((text.length * PITCH - (PITCH - 3 - WEIGHT)) * height) / BOX;
}

/** Both edges of a stroke at each of its points, mitred at the bends and squared at the ends. */
function strokeEdges(stroke: Stroke): [Vec2, Vec2][] {
  const closed = stroke.length > 2 && Math.hypot(...difference(stroke[0], stroke.at(-1))) < 1e-6;
  const last = stroke.length - 1;
  return stroke.map((point, index): [Vec2, Vec2] => {
    const before = index > 0 ? stroke[index - 1] : closed ? stroke[last - 1] : undefined;
    const after = index < last ? stroke[index + 1] : closed ? stroke[1] : undefined;
    const into = before ? direction(before, point) : direction(point, after);
    const out = after ? direction(point, after) : into;
    const sum: Vec2 = [into[0] + out[0], into[1] + out[1]];
    const length = Math.hypot(sum[0], sum[1]);
    // Half the weight across the stroke, stretched at a bend so both runs keep their width.
    const reach = Math.min(WEIGHT, WEIGHT / length);
    const across: Vec2 = [(-sum[1] / length) * reach, (sum[0] / length) * reach];
    return [
      [point[0] + across[0], point[1] + across[1]],
      [point[0] - across[0], point[1] - across[1]],
    ];
  });
}

function difference(a: Vec2 = [0, 0], b: Vec2 = [0, 0]): Vec2 {
  return [b[0] - a[0], b[1] - a[1]];
}

function direction(a: Vec2 | undefined, b: Vec2 | undefined): Vec2 {
  const [x, y] = difference(a, b);
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}

/**
 * Stencil `text` on a surface facing `normal`, from its top corner `start`,
 * reading along `along`, `height` tall. In a mirrored frame the line runs back
 * from its far end, so both sides of a hull read correctly.
 */
export function stencilText(
  s: Solid,
  text: string,
  start: Vec3,
  along: Vec3,
  normal: Vec3,
  height: number,
  material: HeroMaterial = HERO.stencil
): void {
  const cell = height / BOX;
  const u = unit(along);
  const n = unit(normal);
  const down = unit(cross(u, n));
  const from = add(s.mirrored ? add(start, u, stencilLength(text, height)) : start, n, LIFT);
  const run = s.mirrored ? scaleOf(u, -1) : u;
  for (const [index, letter] of [...text].entries()) {
    const strokes = GLYPHS[letter];
    if (!strokes) {
      throw new Error(`No stencil for "${letter}"`);
    }
    for (const stroke of strokes) {
      const points = strokeEdges(stroke)
        .flat()
        .map(([x, y]) =>
          add(
            add(from, run, (index * PITCH + x + WEIGHT / 2) * cell),
            down,
            (y + WEIGHT / 2) * cell
          )
        );
      const faces: Face[] = [];
      for (let k = 0; k + 3 < points.length; k += 2) {
        faces.push({ at: [k, k + 2, k + 3, k + 1], material });
      }
      s.mesh(points, faces);
    }
  }
}
