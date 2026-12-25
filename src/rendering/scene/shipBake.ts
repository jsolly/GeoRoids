/**
 * The ship in play, baked from the hangar's hero model (`hangar/hangarModel.ts`):
 * the same hull with the same modules a pilot sees on the title and in the hangar,
 * looked at from straight above and written into four small pictures. Both world
 * renderers light those pictures with `shipLight.ts`, so a better hero model is a
 * better ship in play and nobody paints the hull twice.
 *
 * A hero hull has a hundred thousand facets and detail for a screenful; in play it is 75 to
 * 160 px long. The bake keeps the model's own surface, coats (`COATS`) and slopes, averaged over
 * each texel so that its outline and lines stay smooth at any size, and then draws its build
 * bolder: a seam long enough to read is widened to a drawn pixel, and every plate the seams and
 * steps leave gets a bevel round its edge and a paint value of its own (`plated`). Bolts, handles
 * and lettering stay as fine as they are, and fade by themselves where a pixel covers them.
 *
 * It is slow (a second or so), so the browser runs it in a worker
 * (`shipBake.worker.ts`). It reads no clock and draws nothing.
 *
 * Play's model space is the screen's at heading 0: x forward, y to starboard (down), z up, in
 * the hero's own units. The hero's y runs to port, so the bake turns it over once (`playPart`)
 * and lettering reads the right way round.
 */

import { STOCK_LOADOUT } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { buildHangarModel, type StagePart } from '../hangar/hangarModel';
import { HERO_FLOATS } from '../hangar/hero/heroShape';
import { HERO, type HeroMaterial } from '../hangar/hero/solid';
import type { Rgb } from './shading';
import {
  FINISH_RANGE,
  HAULER_DECK,
  HULL_DEPTH,
  HULL_HIGH,
  HULL_LOW,
  HULL_MAP,
  HULL_REACH,
  HULL_ROLL,
  type HullMount,
  type ShipBake,
  type ShipFit,
} from './shipPictures';

const HULL_ROLLS = 33;

/** Samples along a texel's side. */
const SAMPLES = 2;
const GRID = HULL_MAP * SAMPLES;
/** Texels per model unit. */
const TEXELS = HULL_MAP / (2 * HULL_REACH);

interface Coat {
  readonly color: Readonly<Rgb>;
  /** Share of the pilot's colour in it. */
  readonly crew: number;
  readonly gloss: number;
  readonly metal: number;
  readonly glass?: number;
  /** Light of its own. */
  readonly glow?: number;
}

/** The coats a hull wears in play. */
const COATS = {
  crew: { color: [0, 0, 0], crew: 1, gloss: 0.6, metal: 0 },
  cream: { color: [0.6, 0.57, 0.5], crew: 0, gloss: 0.4, metal: 0 },
  white: { color: [0.95, 0.96, 0.97], crew: 0, gloss: 0.4, metal: 0 },
  steel: { color: [0.42, 0.45, 0.52], crew: 0, gloss: 1, metal: 1 },
  gunmetal: { color: [0.17, 0.19, 0.24], crew: 0, gloss: 0.8, metal: 0.45 },
  slate: { color: [0.085, 0.1, 0.14], crew: 0, gloss: 0.5, metal: 0.15 },
  black: { color: [0.022, 0.026, 0.036], crew: 0, gloss: 0.3, metal: 0 },
  amber: { color: [0.92, 0.45, 0.05], crew: 0, gloss: 0.5, metal: 0 },
  copper: { color: [0.6, 0.29, 0.14], crew: 0, gloss: 1, metal: 1 },
  bell: { color: [0.36, 0.26, 0.24], crew: 0, gloss: 1, metal: 1 },
  bore: { color: [0.08, 0.055, 0.05], crew: 0, gloss: 0.3, metal: 0 },
  glass: { color: [0.02, 0.05, 0.09], crew: 0, gloss: 1.2, metal: 0, glass: 1 },
  light: { color: [0, 0, 0], crew: 1, gloss: 0, metal: 0, glow: 1 },
  lamp: { color: [1, 0.68, 0.3], crew: 0, gloss: 0, metal: 0, glow: 1 },
} as const satisfies Readonly<Record<string, Coat>>;
type CoatName = keyof typeof COATS;
const COAT_NAMES = Object.keys(COATS) as CoatName[];

/** The coat each surface kind of the hero model wears in play. */
const PLAY_COAT: Readonly<Record<HeroMaterial, CoatName>> = {
  [HERO.paint]: 'crew',
  [HERO.enamel]: 'crew',
  [HERO.ceramic]: 'cream',
  [HERO.bone]: 'cream',
  [HERO.stencil]: 'white',
  [HERO.steel]: 'steel',
  [HERO.heat]: 'bell',
  [HERO.mech]: 'gunmetal',
  [HERO.slate]: 'slate',
  [HERO.carbon]: 'black',
  [HERO.rubber]: 'black',
  [HERO.floor]: 'slate',
  [HERO.deck]: 'slate',
  [HERO.bore]: 'bore',
  [HERO.glass]: 'glass',
  [HERO.lens]: 'glass',
  [HERO.cell]: 'glass',
  [HERO.copper]: 'copper',
  [HERO.foil]: 'amber',
  [HERO.gold]: 'amber',
  [HERO.amber]: 'amber',
  [HERO.light]: 'light',
  [HERO.lamp]: 'lamp',
  [HERO.hot]: 'lamp',
  [HERO.cloth]: 'slate',
  [HERO.visor]: 'glass',
  [HERO.screen]: 'light',
};

/**
 * Where a kit keeps its pale second colour, from `x` forward and `y` out from the spine: the
 * Scout's outer wings, the Hauler's two noses. Anywhere else what the hero has pale is crew paint
 * in play, where a pale patch in the middle of a plane would only break the ship up.
 */
const CREAM_BLOCK: Readonly<Record<ShipKitId, { readonly x: number; readonly y: number }>> = {
  scout: { x: -1, y: 0.4 },
  hauler: { x: 0.4, y: 0.4 },
};

/**
 * White bands painted round the hull, over crew paint alone: `x` from and to, out to `y` from the
 * spine. One a ship, broad enough to read as a stripe at any size.
 */
const BAND: Readonly<
  Record<
    ShipKitId,
    { readonly x: readonly [number, number]; readonly y: readonly [number, number] }
  >
> = {
  scout: { x: [-0.44, -0.36], y: [0, 0.3] },
  hauler: { x: [-0.062, -0.006], y: [0.2, 0.7] },
};

/**
 * The Scout's cooling slots beside its spine, painted shut: four black dashes break its one broad
 * plate into stripes at play's size.
 */
const VENTS = { x: [-0.33, 0.1], y: [0.09, 0.27] } as const;

const BAKE = {
  /** How far past its solid a hull rolled right over is drawn, model units: about two texels. */
  overshoot: 0.01,
  /** Grooves, pipes and bolts narrower than twice this many texels sink out of the height a rolled hull is read from. */
  calm: 6,
  /** The least depth, model units, at which a groove counts as a seam. */
  groove: 0.004,
  /** A dark line narrower than twice this many texels is a seam. */
  line: 3,
  /** A seam of at least this many texels is widened by one each way, and drawn at this value. */
  seamTexels: 70,
  seam: 0.16,
  /** A step in height between two texels, model units, that parts one plate from the next. */
  step: 0.012,
  /** The least plate worth a bevel and a value of its own, in texels. */
  plateTexels: 260,
  /** A bevel's width, as a share of its plate's half width, and at least and at most in texels. */
  bevelShare: 0.36,
  bevelLeast: 2.5,
  bevelMost: 8,
  /** How far a bevel leans out, and how much its worn edge pales the paint. */
  bevelTurn: 0.85,
  bevelWear: 0.16,
  /** The paint values the plates take in turn, the largest first. */
  values: [1, 0.8, 0.9, 0.7] as const,
  /** Soot the bells leave on the paint round them: how much of its value it takes. */
  soot: 0.6,
  /** Reach of the open-sky test, in model units, and how much deeper than life its shade is. */
  skyReach: [0.018, 0.034, 0.062, 0.11] as const,
  skyDepth: 1.3,
  /** Nothing is thinner than this, or a sight line down through a rolled hull steps over it. */
  thick: 0.05,
  /** Reach of the bells' and the guns' light over the plating. */
  bellReach: 0.23,
  gunReach: 0.22,
} as const;

/** What the raster keeps at every sample: the highest face, and the lowest point under it. */
interface Surface {
  readonly top: Float32Array;
  readonly low: Float32Array;
  /** Which way the highest face stands, x and y. */
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  /** The open sky the hero model has baked there. */
  readonly sky: Float32Array;
  /** The coat, as its place in `COAT_NAMES`. */
  readonly coat: Uint8Array;
}
const NONE = 255;

/** One seated part of the hull in play's axes. */
interface PlayPart {
  readonly slot: StagePart['slot'];
  readonly vertices: Float32Array;
  readonly index: Uint32Array;
}

function broadened(y: number, kitId: ShipKitId): number {
  const breadth = BREADTH[kitId];
  const out = Math.abs(y);
  if (!breadth || out >= breadth.end) {
    return y;
  }
  const { by, body, end } = breadth;
  const edge = body * by;
  const wide = out < body ? out * by : edge + ((out - body) * (end - edge)) / (end - body);
  return Math.sign(y) * wide;
}

/**
 * How much broader than the hangar's a kit's body is in play, out to `body` from the spine, and
 * where its flanks meet the model again. Straight down, at 80 pixels, the Scout's slim fuselage
 * would read as a line between two wings; the wings, their engines and the span stay as they are.
 */
const BREADTH: Partial<Record<ShipKitId, { by: number; body: number; end: number }>> = {
  scout: { by: 1.34, body: 0.19, end: 0.44 },
};

function playPart({ slot, vertices, index }: StagePart, kitId: ShipKitId): PlayPart {
  const turned = Float32Array.from(vertices);
  for (let i = 0; i < turned.length; i += HERO_FLOATS) {
    turned[i + 1] = -broadened(turned[i + 1] as number, kitId);
    turned[i + 4] = -(turned[i + 4] as number);
  }
  return { slot, vertices: turned, index };
}

function raster(parts: readonly PlayPart[], kitId: ShipKitId): Surface {
  const size = GRID * GRID;
  const top = new Float32Array(size).fill(-Infinity);
  const low = new Float32Array(size).fill(Infinity);
  const [nx, ny, sky] = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  const kind = new Uint8Array(size).fill(NONE);
  const scale = TEXELS * SAMPLES;
  const middle = GRID / 2;
  for (const { vertices: v, index } of parts) {
    const at = (i: number) => v[i] as number;
    for (let i = 0; i < index.length; i += 3) {
      const a = (index[i] as number) * HERO_FLOATS;
      const b = (index[i + 1] as number) * HERO_FLOATS;
      const c = (index[i + 2] as number) * HERO_FLOATS;
      const ax = at(a) * scale + middle - 0.5;
      const ay = at(a + 1) * scale + middle - 0.5;
      const bx = at(b) * scale + middle - 0.5;
      const by = at(b + 1) * scale + middle - 0.5;
      const cx = at(c) * scale + middle - 0.5;
      const cy = at(c + 1) * scale + middle - 0.5;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-9) {
        continue;
      }
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)));
      const x1 = Math.min(GRID - 1, Math.floor(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy)));
      const y1 = Math.min(GRID - 1, Math.floor(Math.max(ay, by, cy)));
      const [za, zb, zc] = [at(a + 2), at(b + 2), at(c + 2)];
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const wa = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area;
          const wb = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
          const wc = 1 - wa - wb;
          if (wa < 0 || wb < 0 || wc < 0) {
            continue;
          }
          const o = y * GRID + x;
          const z = wa * za + wb * zb + wc * zc;
          low[o] = Math.min(low[o] as number, z);
          if (z > (top[o] as number)) {
            const mix = (k: number) => wa * at(a + k) + wb * at(b + k) + wc * at(c + k);
            top[o] = z;
            // A face seen from behind stands the other way.
            const facing = mix(5) < 0 ? -1 : 1;
            nx[o] = mix(3) * facing;
            ny[o] = mix(4) * facing;
            // Past 1 is a part made in code, which has no sky baked (`UNBAKED`).
            sky[o] = Math.min(1, mix(8));
            kind[o] = Math.floor(at(a + 6) + 0.001);
          }
        }
      }
    }
  }
  const [block, band] = [CREAM_BLOCK[kitId], BAND[kitId]];
  const { x0, x1, half } = HAULER_DECK;
  const coat = new Uint8Array(size).fill(NONE);
  const [crew, white] = [COAT_NAMES.indexOf('crew'), COAT_NAMES.indexOf('white')];
  for (let o = 0; o < size; o++) {
    const own = kind[o] as number;
    if (own === NONE) {
      continue;
    }
    const name = PLAY_COAT[own as HeroMaterial];
    const x = ((o % GRID) + 0.5) / scale - HULL_REACH;
    const y = Math.abs((Math.floor(o / GRID) + 0.5) / scale - HULL_REACH);
    const plain = name === 'cream' && !(x > block.x && y > block.y);
    const lid = kitId === 'hauler' && name === 'slate' && x > x0 && x < x1 && y < half;
    const shut =
      kitId === 'scout' &&
      (name === 'black' || name === 'slate' || name === 'gunmetal') &&
      x > VENTS.x[0] &&
      x < VENTS.x[1] &&
      y > VENTS.y[0] &&
      y < VENTS.y[1];
    const worn = plain || lid || shut ? crew : COAT_NAMES.indexOf(name);
    const banded =
      worn === crew && x > band.x[0] && x < band.x[1] && y > band.y[0] && y < band.y[1];
    coat[o] = banded ? white : worn;
  }
  return { top, low, nx, ny, sky, coat };
}

/** The surface per texel: coverage, and the means of what its covered samples hold. */
interface Texels {
  readonly cover: Float32Array;
  readonly top: Float32Array;
  readonly low: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly sky: Float32Array;
  /** The coat most of its samples have. */
  readonly coat: Uint8Array;
  /** Its colour, crew share, gloss, metal, glass and glow: `LOOK` floats, blended over its samples. */
  readonly look: Float32Array;
}
const LOOK = 8;
const COAT_LOOKS: readonly number[] = COAT_NAMES.flatMap((name) => {
  const { color, crew, gloss, metal, glass = 0, glow = 0 }: Coat = COATS[name];
  return [...color, crew, gloss, metal, glass, glow];
});

function gather(surface: Surface): Texels {
  const size = HULL_MAP * HULL_MAP;
  const field = () => new Float32Array(size);
  const out: Texels = {
    cover: field(),
    top: field(),
    low: field(),
    nx: field(),
    ny: field(),
    sky: field(),
    coat: new Uint8Array(size).fill(NONE),
    look: new Float32Array(size * LOOK),
  };
  const votes = new Uint8Array(COAT_NAMES.length);
  const fields = ['top', 'low', 'nx', 'ny', 'sky'] as const;
  for (let o = 0; o < size; o++) {
    const [x, y] = [o % HULL_MAP, Math.floor(o / HULL_MAP)];
    let covered = 0;
    votes.fill(0);
    let leader = NONE;
    for (let k = 0; k < SAMPLES * SAMPLES; k++) {
      const s = (y * SAMPLES + Math.floor(k / SAMPLES)) * GRID + x * SAMPLES + (k % SAMPLES);
      const own = surface.coat[s] as number;
      if (own === NONE) {
        continue;
      }
      covered += 1;
      for (const name of fields) {
        out[name][o] = (out[name][o] as number) + (surface[name][s] as number);
      }
      for (let c = 0; c < LOOK; c++) {
        out.look[o * LOOK + c] =
          (out.look[o * LOOK + c] as number) + (COAT_LOOKS[own * LOOK + c] as number);
      }
      votes[own] = (votes[own] as number) + 1;
      if (leader === NONE || (votes[own] as number) > (votes[leader] as number)) {
        leader = own;
      }
    }
    if (covered === 0) {
      continue;
    }
    out.cover[o] = covered / (SAMPLES * SAMPLES);
    out.coat[o] = leader;
    for (const name of fields) {
      out[name][o] = (out[name][o] as number) / covered;
    }
    for (let c = 0; c < LOOK; c++) {
      out.look[o * LOOK + c] = (out.look[o * LOOK + c] as number) / covered;
    }
  }
  return out;
}

const ROUND = [-1, 1, -HULL_MAP, HULL_MAP] as const;
const AROUND = [...ROUND, -HULL_MAP - 1, -HULL_MAP + 1, HULL_MAP - 1, HULL_MAP + 1] as const;

/** `mask` with every texel beside one that is `value` taking that value, `times` over. */
function spread(mask: Uint8Array, value: 0 | 1, times: number): Uint8Array {
  let to = mask;
  for (let pass = 0; pass < times; pass++) {
    const from = to;
    to = Uint8Array.from(from);
    // Every other pass takes in the corners, so what grows stays round.
    const near = pass % 2 === 0 ? ROUND : AROUND;
    for (let o = HULL_MAP + 1; o < to.length - HULL_MAP - 1; o++) {
      if (from[o] === value) {
        continue;
      }
      for (const by of near) {
        if (from[o + by] === value) {
          to[o] = value;
          break;
        }
      }
    }
  }
  return to;
}

/** Every connected piece of the texels `joins` lets run together, as lists of texels. */
function pieces(
  has: (o: number) => boolean,
  joins: (a: number, b: number) => boolean = () => true
): number[][] {
  const seen = new Uint8Array(HULL_MAP * HULL_MAP);
  const found: number[][] = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] === 1 || !has(start)) {
      continue;
    }
    // The piece grows while it is walked, until its whole edge has been met.
    const piece = [start];
    seen[start] = 1;
    for (const o of piece) {
      for (const by of ROUND) {
        const near = o + by;
        if (seen[near] === 0 && has(near) && joins(o, near)) {
          seen[near] = 1;
          piece.push(near);
        }
      }
    }
    found.push(piece);
  }
  return found;
}

/** What the plates of a hull add to its surface. */
interface Plates {
  /** 1 on a seam. */
  readonly seam: Uint8Array;
  /** 0..1 how far onto a plate's bevel, and which way that leans. */
  readonly bevel: Float32Array;
  readonly leanX: Float32Array;
  readonly leanY: Float32Array;
  /** Each plate's share of its paint's value. */
  readonly value: Float32Array;
}

/**
 * The hull as built plates, bold enough for play. Seams are its long grooves and dark lines, a
 * drawn pixel wide at least; the plates are what they, its steps and its changes of coat leave.
 */
function plated({ cover, top, nx, ny, coat }: Texels, calm: Float32Array): Plates {
  const size = cover.length;
  // How far the surface climbs from one texel to the next by the way it stands there: a step is
  // what is left over, so a rounded flank is no staircase.
  const climb = (a: number, b: number) => {
    const by = b - a;
    const lean = Math.abs(by) === 1 ? nx : ny;
    const [x, y] = [
      ((nx[a] as number) + (nx[b] as number)) / 2,
      ((ny[a] as number) + (ny[b] as number)) / 2,
    ];
    const up = Math.sqrt(Math.max(0.04, 1 - x * x - y * y));
    return (-Math.sign(by) * (((lean[a] as number) + (lean[b] as number)) / 2)) / up / TEXELS;
  };
  const isDark = (o: number) =>
    coat[o] === COAT_NAMES.indexOf('slate') || coat[o] === COAT_NAMES.indexOf('black');
  const dark = Uint8Array.from({ length: size }, (_, o) =>
    isDark(o) || (calm[o] as number) - (top[o] as number) > BAKE.groove ? 1 : 0
  );
  const broad = spread(spread(dark, 0, BAKE.line), 1, BAKE.line + 1);
  const lines = new Uint8Array(size);
  for (const line of pieces((o) => dark[o] === 1 && broad[o] === 0 && (cover[o] as number) > 0.5)) {
    if (line.length >= BAKE.seamTexels) {
      for (const o of line) {
        lines[o] = 1;
      }
    }
  }
  const seam = spread(lines, 1, 1).map((on, o) => (on === 1 && cover[o] === 1 ? 1 : 0));
  const plates = pieces(
    (o) => (cover[o] as number) > 0.5 && seam[o] === 0,
    (a, b) =>
      coat[a] === coat[b] &&
      Math.abs((top[b] as number) - (top[a] as number) - climb(a, b)) < BAKE.step
  ).filter((plate) => plate.length >= BAKE.plateTexels);
  const value = new Float32Array(size).fill(1);
  const bevel = new Float32Array(size);
  const inward = new Float32Array(size);
  const plateOf = new Int32Array(size).fill(-1);
  plates.forEach((plate, i) => {
    for (const o of plate) {
      plateOf[o] = i;
    }
  });
  // Texels to the plate's edge, by the usual two sweeps over the picture.
  const sweep = (o: number, near: readonly (readonly [by: number, far: number])[]) => {
    const own = plateOf[o] as number;
    if (own < 0) {
      return;
    }
    let least = inward[o] as number;
    for (const [by, far] of near) {
      least = Math.min(least, (plateOf[o + by] === own ? (inward[o + by] as number) : 0) + far);
    }
    inward[o] = least;
  };
  const corner = Math.SQRT2;
  const before = [
    [-1, 1],
    [-HULL_MAP, 1],
    [-HULL_MAP - 1, corner],
    [-HULL_MAP + 1, corner],
  ] as const;
  const after = before.map(([by, far]) => [-by, far] as const);
  inward.fill(HULL_MAP);
  for (let o = HULL_MAP + 1; o < size - HULL_MAP - 1; o++) {
    sweep(o, before);
  }
  for (let o = size - HULL_MAP - 2; o > HULL_MAP; o--) {
    sweep(o, after);
  }
  for (let o = 0; o < size; o++) {
    inward[o] = plateOf[o] === -1 ? 0 : (inward[o] as number);
  }
  const depth = blurred(inward, 1);
  const [leanX, leanY] = [new Float32Array(size), new Float32Array(size)];
  // A plate and its mirror image across the spine take one value.
  const twins = new Map<string, number[]>();
  plates.forEach((plate, i) => {
    let [x, y, half] = [0, 0, 0];
    for (const o of plate) {
      x += o % HULL_MAP;
      y += Math.floor(o / HULL_MAP);
      half = Math.max(half, inward[o] as number);
    }
    const place = [x / plate.length, Math.abs(y / plate.length - HULL_MAP / 2)];
    const key = place.map((far) => Math.round(far / 12)).join();
    twins.set(key, [...(twins.get(key) ?? []), i]);
    const width = Math.min(BAKE.bevelMost, Math.max(BAKE.bevelLeast, half * BAKE.bevelShare));
    for (const o of plate) {
      const on = Math.min(1, Math.max(0, 1 - ((inward[o] as number) - 0.5) / width));
      if (on > 0) {
        const gx = (depth[o - 1] as number) - (depth[o + 1] as number);
        const gy = (depth[o - HULL_MAP] as number) - (depth[o + HULL_MAP] as number);
        const long = Math.hypot(gx, gy) || 1;
        bevel[o] = on;
        leanX[o] = gx / long;
        leanY[o] = gy / long;
      }
    }
  });
  const sizeOf = (group: readonly number[]) =>
    group.reduce((sum, i) => sum + (plates[i] as number[]).length, 0);
  [...twins.values()]
    .sort((a, b) => sizeOf(b) - sizeOf(a))
    .forEach((group, rank) => {
      for (const o of group.flatMap((i) => plates[i] as number[])) {
        value[o] = BAKE.values[rank % BAKE.values.length] as number;
      }
    });
  return { seam, bevel, leanX, leanY, value };
}

/** The highest (`way` 1) or lowest (-1) height within `reach` texels each way, of texels `counts` holds. */
function extreme(height: Float32Array, reach: number, way: 1 | -1, counts?: Float32Array) {
  let from = height;
  for (const [step, line] of [
    [1, HULL_MAP],
    [HULL_MAP, 1],
  ] as const) {
    const to = Float32Array.from(from);
    for (let row = 0; row < HULL_MAP; row++) {
      for (let i = reach; i < HULL_MAP - reach; i++) {
        const o = row * line + i * step;
        if (counts && (counts[o] as number) <= 0) {
          continue;
        }
        let most = -Infinity;
        for (let near = o - reach * step; near <= o + reach * step; near += step) {
          const there = (from[near] as number) * way;
          if (there > most && (!counts || (counts[near] as number) > 0)) {
            most = there;
          }
        }
        to[o] = most * way;
      }
    }
    from = to;
  }
  return from;
}

/**
 * The hull with its grooves filled and its small fittings sunk: the large planes alone. The empty
 * sky round it is no groove, and a part as thin as a boom or a claw stays whole.
 */
function calmed(height: Float32Array, cover: Float32Array): Float32Array {
  const { calm } = BAKE;
  const filled = extreme(extreme(height, calm, 1), calm, -1).map((z, o) =>
    (cover[o] as number) > 0 ? z : HULL_LOW
  );
  // Near the outline a thin upright, such as a winglet, is the hull's edge once it rolls: it
  // stays, thick enough for the steps of the shadow march to meet it.
  const outer = spread(
    Uint8Array.from(cover, (share) => (share > 0 ? 1 : 0)),
    0,
    2 * calm
  );
  const upright = extreme(height, 2, 1);
  return extreme(extreme(filled, calm, -1, cover), calm, 1, cover).map((z, o) =>
    (cover[o] as number) > 0 && outer[o] === 0 ? Math.max(z, upright[o] as number) : z
  );
}

/** `values` averaged over a square of `radius` texels each way, three times over: nearly a round blur. */
function blurred(values: Float32Array, radius: number): Float32Array {
  let from: Float32Array = values;
  const share = 1 / (2 * radius + 1);
  for (let pass = 0; pass < 6; pass++) {
    const to = new Float32Array(from.length);
    const [step, line] = pass % 2 === 0 ? [1, HULL_MAP] : [HULL_MAP, 1];
    for (let row = 0; row < HULL_MAP; row++) {
      const start = row * line;
      let sum = 0;
      for (let i = 0; i < radius; i++) {
        sum += from[start + i * step] as number;
      }
      for (let i = 0; i < HULL_MAP; i++) {
        sum += i + radius < HULL_MAP ? (from[start + (i + radius) * step] as number) : 0;
        to[start + i * step] = sum * share;
        sum -= i >= radius ? (from[start + (i - radius) * step] as number) : 0;
      }
    }
    from = to;
  }
  return from;
}

/**
 * Heights as a rolled hull is read from them: evened over a few texels of the hull alone, and
 * carried as far out past it. Left as they are, they jump from texel to texel along a round flank,
 * and the outline of a hull in a bank is cut into steps.
 */
function evened(height: Float32Array, cover: Float32Array): Float32Array {
  const share = blurred(cover, 1);
  return blurred(
    height.map((z, o) => (z - HULL_LOW) * (cover[o] as number)),
    1
  ).map((sum, o) => HULL_LOW + ((share[o] as number) > 1e-3 ? sum / (share[o] as number) : 0));
}

/** The ways a texel looks out for the sky: each look by its reach, and its step in texels. */
const SKY_LOOKS = Array.from({ length: 12 }, (_, i) => {
  const angle = ((i + 0.5) * Math.PI) / 6;
  return BAKE.skyReach.map((reach) => ({
    reach,
    by:
      Math.round(Math.sin(angle) * reach * TEXELS) * HULL_MAP +
      Math.round(Math.cos(angle) * reach * TEXELS),
  }));
});

/** 0..1: how much sky each texel sees past everything that stands higher round it. */
function openSky(height: Float32Array, o: number): number {
  const here = height[o] as number;
  let open = 0;
  for (const looks of SKY_LOOKS) {
    let horizon = 0;
    for (const { by, reach } of looks) {
      const there = height[o + by] ?? HULL_LOW;
      horizon = Math.max(horizon, (there - here - 0.004) / reach);
    }
    open += 1 - horizon / Math.hypot(1, horizon);
  }
  return (open / SKY_LOOKS.length) ** BAKE.skyDepth;
}

/** Where the end of a part is, fore (1) or aft (-1), with its middle and half width there. */
function endOf({ vertices: v }: PlayPart, way: 1 | -1): HullMount {
  let end = -Infinity;
  for (let i = 0; i < v.length; i += HERO_FLOATS) {
    end = Math.max(end, (v[i] as number) * way);
  }
  const from = [Infinity, Infinity];
  const to = [-Infinity, -Infinity];
  for (let i = 0; i < v.length; i += HERO_FLOATS) {
    if ((v[i] as number) * way > end - 0.02) {
      for (const k of [0, 1] as const) {
        from[k] = Math.min(from[k] as number, v[i + 1 + k] as number);
        to[k] = Math.max(to[k] as number, v[i + 1 + k] as number);
      }
    }
  }
  const [y0, z0, y1, z1] = [...from, ...to] as [number, number, number, number];
  return { x: end * way, y: (y0 + y1) / 2, z: (z0 + z1) / 2, radius: (y1 - y0) / 2 };
}

/** Bells and muzzles, found on the fitted modules themselves: fire always leaves the drawn hardware. */
function mounts(parts: readonly PlayPart[]): { bells: HullMount[]; guns: HullMount[] } {
  const ends = (slot: PlayPart['slot'], way: 1 | -1) =>
    parts
      .filter((part) => part.slot === slot)
      .map((part) => endOf(part, way))
      .sort((a, b) => (Math.abs(a.y) < 0.01 ? -1 : Math.abs(b.y) < 0.01 ? 1 : a.y - b.y));
  return { bells: ends('engine', -1), guns: ends('laser', 1) };
}

/**
 * The hull's farthest planar reach at each of `HULL_ROLLS` rolls. A rolled hull's edge is found by
 * eye along the sight line (`shipLight.ts`), which overshoots the solid by up to `BAKE.overshoot`.
 */
function reaches(parts: readonly PlayPart[]): Float32Array {
  const points: number[] = [];
  let level = 0;
  for (const { vertices: v } of parts) {
    for (let i = 0; i < v.length; i += HERO_FLOATS) {
      level = Math.max(level, Math.hypot(v[i] as number, v[i + 1] as number));
    }
  }
  // A roll moves a point across the hull by its height at most: only the outermost can lead.
  const margin = 2 * HULL_DEPTH * HULL_HIGH * Math.sin(HULL_ROLL);
  for (const { vertices: v } of parts) {
    for (let i = 0; i < v.length; i += HERO_FLOATS) {
      if (Math.hypot(v[i] as number, v[i + 1] as number) > level - margin) {
        points.push(v[i] as number, v[i + 1] as number, v[i + 2] as number);
      }
    }
  }
  return Float32Array.from({ length: HULL_ROLLS }, (_, step) => {
    const roll = ((step / (HULL_ROLLS - 1)) * 2 - 1) * HULL_ROLL;
    const [cos, sin] = [Math.cos(roll), Math.sin(roll) * HULL_DEPTH];
    let most = 0;
    for (let i = 0; i < points.length; i += 3) {
      const y = (points[i + 1] as number) * cos - (points[i + 2] as number) * sin;
      most = Math.max(most, (points[i] as number) ** 2 + y * y);
    }
    return Math.sqrt(most) + (BAKE.overshoot * Math.abs(roll)) / HULL_ROLL;
  });
}

/** Where the hull ends under a texel: no higher than the parts beside it, so no part hangs loose. */
function footOf({ low, top, cover }: Texels, o: number): number {
  let foot = Math.min(low[o] as number, (top[o] as number) - BAKE.thick);
  for (const row of [-HULL_MAP, 0, HULL_MAP]) {
    for (const beside of [o + row - 1, o + row, o + row + 1]) {
      foot = (cover[beside] as number) > 0 ? Math.min(foot, top[beside] as number) : foot;
    }
  }
  return foot;
}

const byte = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);
const levelOf = (z: number) => (z - HULL_LOW) / (HULL_HIGH - HULL_LOW);

function lampAt(lamps: readonly HullMount[], reach: number, x: number, y: number): number {
  let lit = 0;
  for (const lamp of lamps) {
    lit += Math.exp(-((lamp.x - x) ** 2 + (lamp.y - y) ** 2) / (reach * reach));
  }
  return Math.min(1, lit);
}

/** The hull as it flies: the landing gear is folded away, a ship in play never stands. */
function playParts({ kitId, utility, loadout }: ShipFit): PlayPart[] {
  return buildHangarModel(kitId, loadout, utility)
    .parts.filter((part) => part.slot !== 'gear' && part.slot !== 'crew')
    .map((part) => playPart(part, kitId));
}

/** Bake one fitted hull. */
export function bakeShip({ kitId, utility, loadout }: ShipFit): ShipBake {
  const parts = playParts({ kitId, utility, loadout });
  const texels = gather(raster(parts, kitId));
  const { cover, look } = texels;
  const { bells, guns } = mounts(parts);
  const size = HULL_MAP * HULL_MAP;
  const height = Float32Array.from({ length: size }, (_, o) =>
    (cover[o] as number) > 0 ? (texels.top[o] as number) : HULL_LOW
  );
  const calm = calmed(height, cover);
  const plates = plated(texels, calm);
  const paint = new Uint8Array(size * 4);
  const finish = new Uint8Array(size * 4);
  const relief = new Uint8Array(size * 4);
  const light = new Uint8Array(size * 4);
  const crest = evened(calm, cover);
  const foot = evened(
    height.map((z, o) => ((cover[o] as number) > 0 ? footOf(texels, o) : z)),
    cover
  );
  for (let row = 1; row < HULL_MAP - 1; row++) {
    for (let column = 1; column < HULL_MAP - 1; column++) {
      const o = row * HULL_MAP + column;
      relief[o * 4 + 2] = byte(levelOf(crest[o] as number));
      relief[o * 4 + 3] = byte(levelOf(foot[o] as number));
      if ((cover[o] as number) <= 0) {
        continue;
      }
      const x = (column + 0.5) / TEXELS - HULL_REACH;
      const y = (row + 0.5) / TEXELS - HULL_REACH;
      const own = o * LOOK;
      const crew = look[own + 3] as number;
      const gloss = look[own + 4] as number;
      const metal = look[own + 5] as number;
      const glass = look[own + 6] as number;
      const glow = look[own + 7] as number;
      const bevel = (plates.bevel[o] as number) * (1 - glass);
      const worn = bevel * BAKE.bevelWear * (1 - metal);
      const fire = lampAt(bells, BAKE.bellReach, x, y);
      const tone =
        glow > 0
          ? 1
          : (plates.value[o] as number) *
            (plates.seam[o] === 1 ? BAKE.seam : 1) *
            (1 - BAKE.soot * fire * (1 - metal));
      const at = o * 4;
      for (let c = 0; c < 3; c++) {
        paint[at + c] = byte((look[own + c] as number) * tone + worn);
      }
      paint[at + 3] = byte(cover[o] as number);
      finish[at] = byte((crew * tone) / FINISH_RANGE);
      finish[at + 1] = byte(gloss / FINISH_RANGE);
      finish[at + 2] = byte(metal);
      finish[at + 3] = byte(glass);
      const lean = bevel * BAKE.bevelTurn;
      const nx = (texels.nx[o] as number) + (plates.leanX[o] as number) * lean;
      const ny = (texels.ny[o] as number) + (plates.leanY[o] as number) * lean;
      const long = Math.max(1, Math.hypot(nx, ny) / 0.96);
      relief[at] = byte((nx / long) * 0.5 + 0.5);
      relief[at + 1] = byte((ny / long) * 0.5 + 0.5);
      light[at] = byte(fire);
      light[at + 1] = byte(lampAt(guns, BAKE.gunReach, x, y));
      light[at + 2] = byte(glow);
      light[at + 3] = byte(openSky(calm, o) * (0.35 + 0.65 * (texels.sky[o] as number)));
    }
  }
  bleed([paint, finish, relief, light], cover);
  const own = reaches(parts);
  const stock = reaches(playParts({ kitId, utility, loadout: STOCK_LOADOUT }));
  return {
    paint,
    finish,
    relief,
    light,
    bells,
    guns,
    nose: Math.max(...parts.map((part) => endOf(part, 1).x)),
    reach: own.map((value, i) => Math.max(value, stock[i] as number)),
  };
}

/**
 * Carry the surface a few texels out past the outline, coverage apart, so a filtered read at the
 * edge blends the hull with itself and never with the black outside it.
 */
function bleed(pictures: readonly Uint8Array[], cover: Float32Array): void {
  const [paint, , relief] = pictures as [Uint8Array, Uint8Array, Uint8Array];
  let known = Uint8Array.from(cover, (share) => (share > 0 ? 1 : 0));
  for (let pass = 0; pass < 8; pass++) {
    const next = Uint8Array.from(known);
    for (let y = 1; y < HULL_MAP - 1; y++) {
      for (let x = 1; x < HULL_MAP - 1; x++) {
        const o = y * HULL_MAP + x;
        if (known[o] === 1) {
          continue;
        }
        let from = -1;
        for (const near of [o - 1, o + 1, o - HULL_MAP, o + HULL_MAP]) {
          from = known[near] === 1 ? near : from;
        }
        if (from < 0) {
          continue;
        }
        next[o] = 1;
        for (const picture of pictures) {
          for (let c = 0; c < 4; c++) {
            // Coverage stays as it is: there the hull ends. `evened` has carried the heights out.
            if (picture === relief ? c < 2 : picture !== paint || c < 3) {
              picture[o * 4 + c] = picture[from * 4 + c] as number;
            }
          }
        }
      }
    }
    known = next;
  }
}
