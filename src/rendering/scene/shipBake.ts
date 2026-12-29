/**
 * The ship in play, baked from its own low model (`playHulls.ts`): a few large planes seen from
 * straight above and written into four small pictures, which both world renderers light with
 * `shipLight.ts`. In play a hull is 75 to 230 pixels long. What it shows is its big blocks, which way
 * they face, and the few seams, vents and pipes modelled on them. The bake adds only wear: each plate
 * darkens softly toward its edges, and the paint is rubbed where an edge stands free.
 *
 * It takes about a third of a second, so the browser runs it in a worker
 * (`shipBake.worker.ts`). It reads no clock and draws nothing.
 *
 * Model space is the screen's at heading 0: x forward, y to starboard (down), z up.
 */

import { STOCK_LOADOUT } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { type PlayPart, playParts } from './playHulls';
import type { Rgb } from './shading';
import {
  FINISH_RANGE,
  GIMBAL_MOST,
  gimbalAt,
  HULL_DEPTH,
  HULL_HIGH,
  HULL_LOOM,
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
}

/**
 * The coats a hull wears in play, by the names `scripts/models/play/` gives them. Three values and no
 * more: the bright blocks (crew, cream, white, amber, glass), bare metal, and the dark ground between.
 */
const COATS: Readonly<Record<string, Coat>> = {
  crew: { color: [0, 0, 0], crew: 1, gloss: 0.6, metal: 0 },
  cream: { color: [0.5, 0.46, 0.39], crew: 0, gloss: 0.4, metal: 0 },
  white: { color: [0.55, 0.56, 0.57], crew: 0, gloss: 0.4, metal: 0 },
  enamel: { color: [0.72, 0.73, 0.74], crew: 0, gloss: 0.4, metal: 0 },
  amber: { color: [0.7, 0.31, 0.035], crew: 0, gloss: 0.5, metal: 0 },
  dab: { color: [0.85, 0.6, 0.1], crew: 0, gloss: 0.4, metal: 0 },
  steel: { color: [0.29, 0.31, 0.36], crew: 0, gloss: 1, metal: 1 },
  copper: { color: [0.5, 0.23, 0.11], crew: 0, gloss: 1, metal: 1 },
  bell: { color: [0.27, 0.19, 0.17], crew: 0, gloss: 1, metal: 1 },
  gunmetal: { color: [0.12, 0.135, 0.17], crew: 0, gloss: 0.8, metal: 0.45 },
  slate: { color: [0.07, 0.08, 0.105], crew: 0, gloss: 0.5, metal: 0.15 },
  works: { color: [0.055, 0.065, 0.09], crew: 0, gloss: 0.4, metal: 0.15 },
  seam: { color: [0.032, 0.04, 0.056], crew: 0, gloss: 0.1, metal: 0 },
  glass: { color: [0.02, 0.05, 0.09], crew: 0, gloss: 1.2, metal: 0, glass: 1 },
};
/** Floats of a coat in `Texels.look`: colour, crew share, gloss, metal, glass. */
const LOOK = 7;

const BAKE = {
  /** How far past its solid a hull rolled right over is drawn, model units: about two texels. */
  overshoot: 0.01,
  /** Soot the bells leave on the paint round them: how much of its value it takes. */
  soot: 0.4,
  /** Reach of the open-sky test, in model units, and how much deeper than life its shade is. */
  skyReach: [0.018, 0.034, 0.062, 0.11] as const,
  skyDepth: 1.3,
  /** Nothing is thinner than this, or a sight line down through a rolled hull steps over it. */
  thick: 0.05,
  /**
   * How a plate has worn. It darkens toward its edges by up to `edge` over `edgeReach` texels, and right
   * at an edge that stands free, `lip` texels wide, the paint is rubbed: paler on paint, bright on
   * metal, cool on dark machinery. `chip` breaks that line up, `grime` clouds the whole plate a little.
   */
  edge: 0.2,
  edgeReach: 9,
  lip: 2,
  lipStep: 0.02,
  chip: 0.55,
  grime: 0.06,
  /** Reach of the bells' and the guns' light over the plating. */
  bellReach: 0.23,
  gunReach: 0.3,
} as const;

/** What a rubbed edge gains: value on paint and metal, bare primer on paint, cool steel on machinery. */
const WORN = { lift: 0.22, pale: 0.09, cool: [0.13, 0.17, 0.24] } as const;

/** What the raster keeps at every sample: the highest face, and the lowest point under it. */
interface Surface {
  readonly top: Float32Array;
  readonly low: Float32Array;
  /** Which way the highest face stands, x and y. */
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  /** Its coat's floats, as where they start in `COAT_LOOKS`; `NONE` off the hull. */
  readonly coat: Int16Array;
}
const NONE = -1;
const COAT_NAMES = Object.keys(COATS);
const COAT_LOOKS: readonly number[] = Object.values(COATS).flatMap(
  ({ color, crew, gloss, metal, glass = 0 }) => [...color, crew, gloss, metal, glass]
);

function lookOf(name: string): number {
  const at = COAT_NAMES.indexOf(name);
  if (at < 0) {
    throw new Error(`No hull wears a coat of ${name}`);
  }
  return at * LOOK;
}

function raster(parts: readonly PlayPart[]): Surface {
  const size = GRID * GRID;
  const top = new Float32Array(size).fill(-Infinity);
  const low = new Float32Array(size).fill(Infinity);
  const [nx, ny] = [new Float32Array(size), new Float32Array(size)];
  const coat = new Int16Array(size).fill(NONE);
  const scale = TEXELS * SAMPLES;
  const onGrid = (place: number) => place * scale + GRID / 2 - 0.5;
  for (const { places, normals, index, coat: worn, coats } of parts) {
    const looks = coats.map(lookOf);
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [index[i], index[i + 1], index[i + 2]].map((k) => (k as number) * 3) as [
        number,
        number,
        number,
      ];
      const [ax, ay, za] = [
        onGrid(places[a] as number),
        onGrid(places[a + 1] as number),
        places[a + 2] as number,
      ];
      const [bx, by, zb] = [
        onGrid(places[b] as number),
        onGrid(places[b + 1] as number),
        places[b + 2] as number,
      ];
      const [cx, cy, zc] = [
        onGrid(places[c] as number),
        onGrid(places[c + 1] as number),
        places[c + 2] as number,
      ];
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-9) {
        continue;
      }
      const look = looks[worn[a / 3] as number] as number;
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy)));
      const y1 = Math.min(GRID - 1, Math.floor(Math.max(ay, by, cy)));
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)));
      const x1 = Math.min(GRID - 1, Math.floor(Math.max(ax, bx, cx)));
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
            top[o] = z;
            nx[o] =
              wa * (normals[a] as number) +
              wb * (normals[b] as number) +
              wc * (normals[c] as number);
            ny[o] =
              wa * (normals[a + 1] as number) +
              wb * (normals[b + 1] as number) +
              wc * (normals[c + 1] as number);
            coat[o] = look;
          }
        }
      }
    }
  }
  return { top, low, nx, ny, coat };
}

/** The surface per texel: coverage, and the means of what its covered samples hold. */
interface Texels {
  readonly cover: Float32Array;
  readonly top: Float32Array;
  readonly low: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  /** `LOOK` floats a texel. */
  readonly look: Float32Array;
}

function gather(surface: Surface): Texels {
  const size = HULL_MAP * HULL_MAP;
  const field = () => new Float32Array(size);
  const cover = field();
  const means = { top: field(), low: field(), nx: field(), ny: field() };
  const look = new Float32Array(size * LOOK);
  const fields = ['top', 'low', 'nx', 'ny'] as const;
  const share = 1 / (SAMPLES * SAMPLES);
  for (let s = 0; s < surface.coat.length; s++) {
    const worn = surface.coat[s] as number;
    if (worn === NONE) {
      continue;
    }
    const o = Math.floor(s / GRID / SAMPLES) * HULL_MAP + Math.floor((s % GRID) / SAMPLES);
    cover[o] = (cover[o] as number) + share;
    for (const name of fields) {
      means[name][o] = (means[name][o] as number) + (surface[name][s] as number) * share;
    }
    for (let c = 0; c < LOOK; c++) {
      look[o * LOOK + c] =
        (look[o * LOOK + c] as number) + (COAT_LOOKS[worn + c] as number) * share;
    }
  }
  for (let o = 0; o < size; o++) {
    const covered = cover[o] as number;
    if (covered > 0) {
      for (const name of fields) {
        means[name][o] = (means[name][o] as number) / covered;
      }
      for (let c = 0; c < LOOK; c++) {
        look[o * LOOK + c] = (look[o * LOOK + c] as number) / covered;
      }
    }
  }
  return { cover, ...means, look };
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

/**
 * The hull's farthest planar reach at each of `HULL_ROLLS` rolls. A rolled hull's edge is found by
 * eye along the sight line (`shipLight.ts`), which overshoots the solid by up to `BAKE.overshoot`.
 * Each nozzle counts where it swings farthest out, so no turn carries one past the hit circle.
 */
function reaches(kitId: ShipKitId, parts: readonly PlayPart[]): Float32Array {
  return Float32Array.from({ length: HULL_ROLLS }, (_, step) => {
    const roll = ((step / (HULL_ROLLS - 1)) * 2 - 1) * HULL_ROLL;
    const [cos, sin] = [Math.cos(roll), Math.sin(roll) * HULL_DEPTH];
    let most = 0;
    for (const { places } of parts) {
      for (let i = 0; i < places.length; i += 3) {
        const flat = places[i + 1] as number;
        const swung = gimbalAt(kitId, Math.sign(flat) * GIMBAL_MOST, places[i] as number, flat);
        const y = (flat + swung) * cos - (places[i + 2] as number) * sin;
        const near = 1 + HULL_LOOM * Math.sin(roll) * y;
        most = Math.max(most, ((places[i] as number) ** 2 + y * y) * near * near);
      }
    }
    return Math.sqrt(most) + (BAKE.overshoot * Math.abs(roll)) / HULL_ROLL;
  });
}

/** Smooth noise over the picture, 0 to 1, `cell` texels to a wave: the same on every bake. */
function clouds(column: number, row: number, cell: number): number {
  const [x, y] = [column / cell, row / cell];
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const at = (a: number, b: number) => {
    let h = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(cell, 974634541);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [u, v] = [ease(x - i), ease(y - j)];
  const top = at(i, j) + (at(i + 1, j) - at(i, j)) * u;
  const low = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
  return top + (low - top) * v;
}

/** Where a plate ends: 1 at every texel beside one that stands higher or lower, or faces another way. */
function breaks({ nx, ny }: Texels, height: Float32Array): Float32Array {
  return height.map((z, o) => {
    for (const by of [1, HULL_MAP]) {
      const other = height[o + by] ?? HULL_LOW;
      const turned =
        Math.abs((nx[o] as number) - (nx[o + by] ?? 0)) +
        Math.abs((ny[o] as number) - (ny[o + by] ?? 0));
      if (Math.abs(z - other) > BAKE.lipStep || turned > 0.25) {
        return 1;
      }
    }
    return 0;
  });
}

/** 0..1: how much of an edge standing free over lower ground a texel is, worn in patches. */
function lipAt(height: Float32Array, o: number, column: number, row: number): number {
  let free = 0;
  for (const by of [1, -1, HULL_MAP, -HULL_MAP]) {
    for (let far = 1; far <= BAKE.lip; far++) {
      const drop = (height[o] as number) - (height[o + by * far] ?? HULL_LOW);
      if (drop > BAKE.lipStep) {
        free = Math.max(free, 1 - (far - 1) / BAKE.lip);
      }
    }
  }
  return free * (1 - BAKE.chip * clouds(column, row, 7));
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

/** Bake one fitted hull. */
export function bakeShip(fit: ShipFit): ShipBake {
  const parts = playParts(fit);
  const texels = gather(raster(parts));
  const { cover, look } = texels;
  const bells = parts.flatMap((part) => part.bells);
  const guns = parts.flatMap((part) => part.guns);
  const size = HULL_MAP * HULL_MAP;
  const height = texels.top.map((z, o) => ((cover[o] as number) > 0 ? z : HULL_LOW));
  const paint = new Uint8Array(size * 4);
  const finish = new Uint8Array(size * 4);
  const relief = new Uint8Array(size * 4);
  const light = new Uint8Array(size * 4);
  const crest = evened(height, cover);
  const foot = evened(
    height.map((z, o) => ((cover[o] as number) > 0 ? footOf(texels, o) : z)),
    cover
  );
  const ends = blurred(breaks(texels, height), Math.round(BAKE.edgeReach / 3));
  for (let row = 1; row < HULL_MAP - 1; row++) {
    for (let column = 1; column < HULL_MAP - 1; column++) {
      const o = row * HULL_MAP + column;
      const at = o * 4;
      relief[at + 2] = byte(levelOf(crest[o] as number));
      relief[at + 3] = byte(levelOf(foot[o] as number));
      if ((cover[o] as number) <= 0) {
        continue;
      }
      const x = (column + 0.5) / TEXELS - HULL_REACH;
      const y = (row + 0.5) / TEXELS - HULL_REACH;
      const own = o * LOOK;
      const metal = look[own + 5] as number;
      const fire = lampAt(bells, BAKE.bellReach, x, y);
      const glass = look[own + 6] as number;
      const crew = look[own + 3] as number;
      const lip = lipAt(height, o, column, row) * (1 - glass);
      const value = crew * 0.5 + 0.5 * (look[own] as number) + 0.5 * (look[own + 1] as number);
      const painted = Math.min(1, value * 2.5) * (1 - metal);
      const worn =
        1 -
        BAKE.edge * Math.min(1, (ends[o] as number) * 3.2) +
        BAKE.grime * (2 * clouds(column, row, 26) - 1);
      const soot = 1 - BAKE.soot * fire * (1 - metal);
      const tone =
        soot * (glass > 0.5 ? 1 : worn) * (1 + WORN.lift * lip * Math.max(painted, metal));
      for (let c = 0; c < 3; c++) {
        const bare =
          (WORN.pale * painted + (WORN.cool[c] as number) * (1 - painted) * (1 - metal)) * lip;
        paint[at + c] = byte((look[own + c] as number) * tone + bare * soot);
      }
      paint[at + 3] = byte(cover[o] as number);
      finish[at] = byte((crew * tone) / FINISH_RANGE);
      finish[at + 1] = byte((look[own + 4] as number) / FINISH_RANGE);
      finish[at + 2] = byte(metal);
      finish[at + 3] = byte(glass);
      relief[at] = byte((texels.nx[o] as number) * 0.5 + 0.5);
      relief[at + 1] = byte((texels.ny[o] as number) * 0.5 + 0.5);
      light[at] = byte(fire);
      light[at + 1] = byte(lampAt(guns, BAKE.gunReach, x, y));
      light[at + 3] = byte(openSky(height, o));
    }
  }
  bleed([paint, finish, relief, light], cover);
  const stock = reaches(fit.kitId, playParts({ ...fit, loadout: STOCK_LOADOUT }));
  return {
    paint,
    finish,
    relief,
    light,
    bells,
    guns,
    nose: Math.max(
      ...parts.map(({ places }) =>
        places.reduce((far, x, i) => (i % 3 === 0 ? Math.max(far, x) : far), 0)
      )
    ),
    reach: reaches(fit.kitId, parts).map((value, i) => Math.max(value, stock[i] as number)),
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
