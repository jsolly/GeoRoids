/**
 * One part of a hero model as play sees it: from straight above, on the texels of a hull's pictures
 * (`shipPictures.ts`). The paint plan, the planes and the light in its bays are the hero's own. What
 * goes is detail smaller than a hull in play can show, which would only sparkle there.
 */

import { HERO_FLOATS, type HeroShape } from '../../../src/rendering/hangar/hero/heroShape';
import { HERO } from '../../../src/rendering/hangar/hero/solid';
import { COAT_NAMES, type CoatName } from '../../../src/rendering/scene/playCoats';
import {
  HULL_HIGH,
  HULL_LOW,
  HULL_MAP,
  HULL_REACH,
} from '../../../src/rendering/scene/shipPictures';

/** Samples along a texel's side. */
const STEPS = 4;
/** Texels per model unit. */
const TEXELS = HULL_MAP / (2 * HULL_REACH);

const DETAIL = {
  /** A coat holds a texel by a vote of those round it, this far out (texels): a patch narrower than that loses its own. */
  vote: 1.5,
  /** What the lost patches leave behind: this share of the shade they gave the paint, softened over `soft` texels. */
  trace: 0.75,
  soft: 0.6,
  traceMost: [0.55, 1.35],
  /** The hero's facets, evened over this many texels. */
  facets: 0.9,
  /** Edges of raised plates, rounded over so many texels to catch the light at play's size, and how steeply. */
  edge: 2.6,
  edgeLean: 0.5,
  /** The dark of an open bay, over the hero's own baked sky. */
  bay: 1.1,
  bayLeast: 0.4,
  /** Grime in a foot and a rubbed crest, by how far (model units) the ground lies under or over what is round it. */
  foot: 0.26,
  crest: 0.55,
  relief: 0.012,
  /** A canopy is one clean dome over its whole pane: how broad, in texels, and how steep. */
  dome: 7,
  domeLean: 16,
} as const;

/** The levels everything is told apart in: as few as show no steps, for the size of the file. */
export const LEVELS = { lean: 96, tone: 48, height: 80, cover: STEPS * STEPS } as const;

/** Rows of `columns` texels from (`column`, `row`). */
export interface PartPicture {
  readonly column: number;
  readonly row: number;
  readonly columns: number;
  readonly rows: number;
  /** In the order `playHulls.ts` lists them in `PLANES`. */
  readonly planes: readonly Uint8Array[];
}

const COAT_OF: Readonly<Record<number, CoatName>> = {
  [HERO.paint]: 'crew',
  [HERO.enamel]: 'crew',
  [HERO.light]: 'crew',
  [HERO.ceramic]: 'cream',
  [HERO.bone]: 'cream',
  [HERO.stencil]: 'white',
  [HERO.steel]: 'steel',
  [HERO.mech]: 'works',
  [HERO.rubber]: 'works',
  [HERO.bore]: 'works',
  [HERO.hot]: 'works',
  [HERO.carbon]: 'slate',
  [HERO.slate]: 'slate',
  [HERO.glass]: 'glass',
  [HERO.lens]: 'glass',
  [HERO.cell]: 'cell',
  [HERO.copper]: 'copper',
  [HERO.amber]: 'amber',
  [HERO.lamp]: 'amber',
  [HERO.foil]: 'gold',
  [HERO.gold]: 'gold',
  [HERO.heat]: 'copper',
};

/** How bright a coat is to the eye, near enough, for the trace a lost patch leaves. */
const VALUE: Readonly<Record<CoatName, number>> = {
  crew: 0.5,
  cream: 0.6,
  white: 0.65,
  steel: 0.4,
  works: 0.12,
  slate: 0.16,
  glass: 0.16,
  cell: 0.15,
  copper: 0.4,
  lip: 0.4,
  amber: 0.5,
  gold: 0.5,
};

/** `field` under a nearly round blur, `radius` samples each way in each of three passes. */
function blurred(field: Float32Array, columns: number, spread: number): Float32Array {
  const radius = Math.max(1, Math.round(spread));
  const rows = field.length / columns;
  const share = 1 / (2 * radius + 1);
  let from = field;
  for (let pass = 0; pass < 6; pass++) {
    const to = new Float32Array(from.length);
    const [step, line, count, lines] =
      pass % 2 === 0 ? [1, columns, columns, rows] : [columns, 1, rows, columns];
    for (let row = 0; row < lines; row++) {
      const start = row * line;
      let sum = 0;
      for (let i = -radius; i <= radius; i++) {
        sum += from[start + Math.min(count - 1, Math.max(0, i)) * step] as number;
      }
      for (let i = 0; i < count; i++) {
        to[start + i * step] = sum * share;
        sum +=
          (from[start + Math.min(count - 1, i + radius + 1) * step] as number) -
          (from[start + Math.max(0, i - radius) * step] as number);
      }
    }
    from = to;
  }
  return from;
}

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));

/** `shapes` (one part, or both sides of a pair) seen from above. */
export function partPicture(shapes: readonly HeroShape[]): PartPicture {
  const place = (value: number) => (value + HULL_REACH) * TEXELS;
  const corners = shapes.flatMap(({ vertices }) =>
    Array.from({ length: vertices.length / HERO_FLOATS }, (_, i) => [
      place(vertices[i * HERO_FLOATS] as number),
      place(-(vertices[i * HERO_FLOATS + 1] as number)),
    ])
  ) as [number, number][];
  const margin = 4;
  const ends = (axis: 0 | 1) => {
    const [low, high] = corners.reduce(
      ([least, most], at) => [Math.min(least, at[axis]), Math.max(most, at[axis])],
      [HULL_MAP, 0]
    );
    return [Math.floor(low as number) - margin, Math.ceil(high as number) + margin] as const;
  };
  const [column, right] = ends(0);
  let [row, bottom] = ends(1);
  // Even about the spine, so a part that is the same on both sides folds on it exactly.
  const half = Math.max(HULL_MAP / 2 - row, bottom - HULL_MAP / 2);
  [row, bottom] = [HULL_MAP / 2 - half, HULL_MAP / 2 + half];
  const [columns, rows] = [right - column, bottom - row];
  const [wide, tall] = [columns * STEPS, rows * STEPS];
  const size = wide * tall;
  const field = () => new Float32Array(size);
  const top = field().fill(-Infinity);
  const low = field().fill(Infinity);
  const [nx, ny, open] = [field(), field(), field()];
  const coat = new Int8Array(size).fill(-1);
  for (const { vertices, index } of shapes) {
    const [px, py] = [
      (o: number) => (place(vertices[o] as number) - column) * STEPS - 0.5,
      (o: number) => (place(-(vertices[o + 1] as number)) - row) * STEPS - 0.5,
    ];
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (index[i + k] as number) * HERO_FLOATS) as [
        number,
        number,
        number,
      ];
      const [ax, ay, bx, by, cx, cy] = [px(a), py(a), px(b), py(b), px(c), py(c)];
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-9) {
        continue;
      }
      const material = Math.floor((vertices[a + 6] as number) + 0.001);
      const tone = (vertices[a + 6] as number) - material;
      const name = material === HERO.heat && tone > 0.72 ? 'lip' : COAT_OF[material];
      if (!name) {
        throw new Error(`Play has no coat for the hero's material ${material}`);
      }
      const worn = COAT_NAMES.indexOf(name);
      for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy))); y <= Math.max(ay, by, cy); y++) {
        for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= Math.max(ax, bx, cx); x++) {
          const wa = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area;
          const wb = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
          const wc = 1 - wa - wb;
          if (wa < 0 || wb < 0 || wc < 0) {
            continue;
          }
          const mix = (k: number) =>
            wa * (vertices[a + k] as number) +
            wb * (vertices[b + k] as number) +
            wc * (vertices[c + k] as number);
          const o = y * wide + x;
          const z = mix(2);
          low[o] = Math.min(low[o] as number, z);
          if (z > (top[o] as number)) {
            const long = Math.hypot(mix(3), mix(4), mix(5)) || 1;
            top[o] = z;
            coat[o] = worn;
            nx[o] = mix(3) / long;
            ny[o] = -mix(4) / long;
            open[o] = clamp(mix(8));
          }
        }
      }
    }
  }

  /** The covered mean of a fine field in every texel, 0 where nothing is. */
  const texels = columns * rows;
  const texelOf = (o: number) =>
    Math.floor(Math.floor(o / wide) / STEPS) * columns + Math.floor((o % wide) / STEPS);
  const gathered = (value: (o: number) => number): Float32Array => {
    const sum = new Float32Array(texels);
    for (let o = 0; o < size; o++) {
      if ((coat[o] as number) >= 0) {
        const at = texelOf(o);
        sum[at] = (sum[at] as number) + value(o);
      }
    }
    return sum;
  };
  const cover = gathered(() => 1);
  const mean = (sum: Float32Array, spread = 0): Float32Array => {
    if (spread === 0) {
      return sum.map((value, o) => ((cover[o] as number) > 0 ? value / (cover[o] as number) : 0));
    }
    const [total, share] = [blurred(sum, columns, spread), blurred(cover, columns, spread)];
    return total.map((value, o) => ((cover[o] as number) > 0 ? value / (share[o] as number) : 0));
  };

  // The coat most of what lies round a texel wears.
  const votes = COAT_NAMES.map((_, name) =>
    blurred(
      gathered((o) => (coat[o] === name ? 1 : 0)),
      columns,
      DETAIL.vote
    )
  );
  const chosen = new Uint8Array(texels);
  for (let o = 0; o < texels; o++) {
    for (let name = 1; name < votes.length; name++) {
      if ((votes[name]?.[o] as number) > (votes[chosen[o] as number]?.[o] as number)) {
        chosen[o] = name;
      }
    }
  }
  const shadeOf = (name: number) => VALUE[COAT_NAMES[name] as CoatName];
  const seen = mean(
    gathered((o) => shadeOf(coat[o] as number)),
    DETAIL.soft
  );
  const sky = mean(gathered((o) => (open[o] as number) ** DETAIL.bay));
  // What stands proud of the ground round it, and by how much.
  const height = mean(gathered((o) => top[o] as number));
  const under = mean(gathered((o) => low[o] as number));
  const floored = height.map((z, o) => ((cover[o] as number) > 0 ? z : HULL_LOW));
  const wideGround = blurred(floored, columns, DETAIL.edge);
  const nearShare = blurred(
    cover.map((share) => Math.min(1, share)),
    columns,
    1
  );
  const nearGround = blurred(
    height.map((z, o) => ((cover[o] as number) > 0 ? z : 0)),
    columns,
    1
  );
  const leanX = mean(
    gathered((o) => nx[o] as number),
    DETAIL.facets
  );
  const leanY = mean(
    gathered((o) => ny[o] as number),
    DETAIL.facets
  );
  const pane = blurred(
    Float32Array.from(chosen, (name, o) =>
      (cover[o] as number) > 0 && COAT_NAMES[name] === 'glass' ? 1 : 0
    ),
    columns,
    DETAIL.dome
  );
  const tone = new Float32Array(texels);
  for (let o = 0; o < texels; o++) {
    if ((cover[o] as number) <= 0) {
      continue;
    }
    const over = (floored[o] as number) - (wideGround[o] as number);
    const rise = clamp(over / 0.02);
    const [slopeX, slopeY] = [1, columns].map(
      (step) => ((wideGround[o + step] ?? 0) - (wideGround[o - step] ?? 0)) * (TEXELS / 2)
    ) as [number, number];
    const steep = Math.hypot(slopeX, slopeY) + 1e-6;
    const bend = (Math.tanh(steep * 0.8) / steep) * rise * DETAIL.edgeLean;
    leanX[o] = (leanX[o] as number) - slopeX * bend;
    leanY[o] = (leanY[o] as number) - slopeY * bend;
    const glazed = COAT_NAMES[chosen[o] as number] === 'glass';
    if (glazed) {
      [leanX[o], leanY[o]] = [1, columns].map(
        (step) => (((pane[o - step] ?? 0) - (pane[o + step] ?? 0)) / 2) * DETAIL.domeLean
      ) as [number, number];
    }
    const long = Math.max(1, Math.hypot(leanX[o] as number, leanY[o] as number) / 0.94);
    leanX[o] = (leanX[o] as number) / long;
    leanY[o] = (leanY[o] as number) / long;
    const local =
      ((height[o] as number) - (nearGround[o] as number) / Math.max(1e-3, nearShare[o] as number)) /
      DETAIL.relief;
    const own = shadeOf(chosen[o] as number);
    const [least, most] = DETAIL.traceMost;
    const trace = clamp(1 + DETAIL.trace * ((seen[o] as number) / own - 1), least, most);
    const bay = DETAIL.bayLeast + (1 - DETAIL.bayLeast) * (sky[o] as number);
    tone[o] =
      trace * bay * (1 - DETAIL.foot * clamp(-local)) +
      DETAIL.crest * clamp(local - 0.12) * (glazed ? 0 : 1);
  }
  const level = (plane: Float32Array, levels: number, from: number, to: number) =>
    Uint8Array.from(plane, (value, o) =>
      (cover[o] as number) > 0 ? Math.round(clamp((value - from) / (to - from)) * levels) : 0
    );
  return {
    column,
    row,
    columns,
    rows,
    planes: [
      level(cover, LEVELS.cover, 0, LEVELS.cover),
      chosen.map((name, o) => ((cover[o] as number) > 0 ? name : 0)),
      level(height, LEVELS.height, HULL_LOW, HULL_HIGH),
      level(under, LEVELS.height / 4, HULL_LOW, HULL_HIGH),
      level(leanX, LEVELS.lean, -1, 1),
      level(leanY, LEVELS.lean, -1, 1),
      level(tone, LEVELS.tone, 0, 2),
    ],
  };
}
