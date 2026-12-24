/**
 * The wordmark's letters, cut like the game's minerals: each outline gets a
 * chamfer whose facets are lit from the upper left, as the title's stage is,
 * with the furnace's orange catching the edges turned away from that light.
 * The outlines are those of Chakra Petch Bold (`public/fonts/chakra-petch-OFL.txt`),
 * all straight lines, in thousandths of the type size with y up.
 */

type Point = readonly [number, number];
type Contour = readonly Point[];

const O_RIM: Contour = [
  [50, 104],
  [50, 394],
  [153, 498],
  [439, 498],
  [542, 394],
  [542, 104],
  [439, 0],
  [153, 0],
];

interface Glyph {
  readonly advance: number;
  readonly contours: readonly Contour[];
}

const GLYPHS = {
  G: {
    advance: 676,
    contours: [
      [
        [55, 115],
        [55, 585],
        [170, 700],
        [518, 700],
        [631, 587],
        [631, 480],
        [495, 480],
        [495, 537],
        [448, 584],
        [242, 584],
        [191, 533],
        [191, 167],
        [242, 116],
        [450, 116],
        [499, 165],
        [499, 274],
        [349, 274],
        [349, 390],
        [631, 390],
        [631, 115],
        [516, 0],
        [170, 0],
      ],
    ],
  },
  e: {
    advance: 583,
    contours: [
      [
        [50, 102],
        [50, 394],
        [153, 498],
        [434, 498],
        [538, 394],
        [538, 205],
        [182, 205],
        [182, 141],
        [214, 108],
        [377, 108],
        [407, 139],
        [407, 165],
        [537, 165],
        [537, 100],
        [438, 0],
        [151, 0],
      ],
      [
        [406, 297],
        [406, 355],
        [372, 390],
        [216, 390],
        [182, 355],
        [182, 297],
      ],
    ],
  },
  o: {
    advance: 592,
    contours: [
      O_RIM,
      [
        [375, 110],
        [410, 145],
        [410, 353],
        [375, 388],
        [217, 388],
        [182, 353],
        [182, 145],
        [217, 110],
      ],
    ],
  },
  R: {
    advance: 675,
    contours: [
      [
        [615, 232],
        [615, 0],
        [479, 0],
        [479, 201],
        [419, 268],
        [201, 268],
        [201, 0],
        [65, 0],
        [65, 700],
        [504, 700],
        [611, 592],
        [611, 380],
        [543, 311],
      ],
      [
        [201, 380],
        [442, 380],
        [477, 415],
        [477, 551],
        [442, 586],
        [201, 586],
      ],
    ],
  },
  i: {
    advance: 272,
    contours: [
      [
        [55, 602],
        [55, 666],
        [101, 712],
        [171, 712],
        [217, 666],
        [217, 602],
        [171, 556],
        [101, 556],
      ],
      [
        [70, 498],
        [202, 498],
        [202, 0],
        [70, 0],
      ],
    ],
  },
  d: {
    advance: 602,
    contours: [
      [
        [50, 104],
        [50, 394],
        [153, 498],
        [351, 498],
        [410, 447],
        [410, 714],
        [542, 714],
        [542, 0],
        [418, 0],
        [418, 77],
        [341, 0],
        [153, 0],
      ],
      [
        [329, 112],
        [410, 195],
        [410, 325],
        [342, 386],
        [220, 386],
        [182, 347],
        [182, 151],
        [220, 112],
      ],
    ],
  },
  s: {
    advance: 536,
    contours: [
      [
        [35, 98],
        [35, 159],
        [165, 159],
        [165, 131],
        [187, 108],
        [349, 108],
        [371, 131],
        [371, 174],
        [348, 198],
        [133, 198],
        [39, 293],
        [39, 402],
        [134, 498],
        [394, 498],
        [491, 400],
        [491, 339],
        [361, 339],
        [361, 367],
        [339, 390],
        [191, 390],
        [169, 367],
        [169, 328],
        [192, 304],
        [407, 304],
        [501, 209],
        [501, 96],
        [406, 0],
        [132, 0],
      ],
    ],
  },
} satisfies Record<string, Glyph>;

const WORD = ['G', 'e', 'o', 'R', 'o', 'i', 'd', 's'] as const;
/** Drawing units per type unit, the baseline, and the chamfer's width in type units. */
const SCALE = 0.1;
const BASELINE = 78;
const CHAMFER = 21;

type Color = readonly [number, number, number];
const SHADE: Color = [92, 40, 10];
const METAL: Color = [232, 150, 38];
const LIGHT: Color = [255, 250, 226];
const FURNACE: Color = [255, 106, 26];

interface Facet {
  readonly d: string;
  readonly fill: string;
}

interface CutWord {
  readonly width: number;
  /** The whole letters, for the extrusion behind them. */
  readonly outline: string;
  /** The flat faces inside the chamfers. */
  readonly face: string;
  readonly facets: readonly Facet[];
  /** Middle of each "o", in drawing units: what shines in the first and what burns in the second. */
  readonly eyes: readonly { readonly x: number; readonly y: number }[];
}

function mix(a: Color, b: Color, t: number): Color {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** The unit normal pointing into the letter from the edge a to b. */
function inward(a: Point, b: Point): Point {
  const [x, y] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(x, y);
  return [y / length, -x / length];
}

function inset(contour: Contour, by: number): Contour {
  return contour.map((at, i) => {
    const before = contour[(i + contour.length - 1) % contour.length] as Point;
    const after = contour[(i + 1) % contour.length] as Point;
    const [n, m] = [inward(before, at), inward(at, after)];
    const reach = by / (1 + n[0] * m[0] + n[1] * m[1]);
    return [at[0] + (n[0] + m[0]) * reach, at[1] + (n[1] + m[1]) * reach];
  });
}

/** A chamfer facet's color, by the way it faces: the key light, the shade, or the furnace. */
function lit([x, y]: Point): string {
  const key = Math.max(0, -x * 0.5 + y * 0.86);
  const furnace = Math.max(0, x * 0.75 - y * 0.62);
  const color = mix(
    mix(mix(SHADE, METAL, 0.35), LIGHT, key ** 0.8),
    FURNACE,
    furnace ** 1.4 * 0.85
  );
  return `rgb(${color.map(Math.round).join(' ')})`;
}

function cut(): CutWord {
  let pen = 0;
  const outline: string[] = [];
  const face: string[] = [];
  const facets: Facet[] = [];
  const eyes: { x: number; y: number }[] = [];
  for (const letter of WORD) {
    const left = pen;
    const path = (points: Contour) =>
      `M${points
        .map(([x, y]) => `${((left + x) * SCALE).toFixed(2)} ${(BASELINE - y * SCALE).toFixed(2)}`)
        .join('L')}Z`;
    const { advance, contours } = GLYPHS[letter];
    for (const contour of contours as readonly Contour[]) {
      const inner = inset(contour, CHAMFER);
      outline.push(path(contour));
      face.push(path(inner));
      contour.forEach((a, i) => {
        const next = (i + 1) % contour.length;
        const b = contour[next] as Point;
        const [x, y] = inward(a, b);
        facets.push({
          d: path([a, b, inner[next] as Point, inner[i] as Point]),
          fill: lit([-x, -y]),
        });
      });
    }
    if (letter === 'o') {
      eyes.push({ x: (left + 296) * SCALE, y: BASELINE - 24.9 });
    }
    pen += advance;
  }
  return {
    width: pen * SCALE,
    outline: outline.join(''),
    face: face.join(''),
    facets,
    eyes,
  };
}

export const cutWord: CutWord = cut();
