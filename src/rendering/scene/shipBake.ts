/**
 * The ship in play, put together from the parts it is fitted with (`playHulls.ts`) and written into
 * four small pictures, which both world renderers light with `shipLight.ts`.
 *
 * It takes about a quarter of a second, so the browser runs it in a worker
 * (`shipBake.worker.ts`). It reads no clock and draws nothing.
 *
 * Model space is the screen's at heading 0: x forward, y to starboard (down), z up.
 */

import { STOCK_LOADOUT } from '../../../shared/loadout';
import { COATS, type Coat } from './playCoats';
import { type PlayPart, playParts } from './playHulls';
import {
  FINISH_RANGE,
  HULL_HIGH,
  HULL_LOW,
  HULL_MAP,
  HULL_REACH,
  HULL_ROLLS,
  type HullMount,
  type ShipBake,
  type ShipFit,
} from './shipPictures';

/** Texels per model unit. */
const TEXELS = HULL_MAP / (2 * HULL_REACH);

/** Floats of a coat in `Texels.look`: colour, crew share, gloss, metal, glass. */
const LOOK = 7;

const BAKE = {
  /** Soot the bells leave on the paint round them: how much of its value it takes. */
  soot: 0.3,
  /** Reach of the open-sky test, in model units, and how much deeper than life its shade is. */
  skyReach: [0.018, 0.034, 0.062, 0.11] as const,
  skyDepth: 2.6,
  /** Nothing is thinner than this, or a sight line down through a rolled hull steps over it. */
  thick: 0.05,
  /** Reach of the bells' and the guns' light over the plating. */
  bellReach: 0.23,
  gunReach: 0.3,
} as const;

/** What a coat rubbed right through gains: value on paint and metal, bare primer on paint, cool steel on machinery. */
const WORN = { lift: 0.6, pale: 0.3, cool: [0.1, 0.13, 0.18] } as const;

const LOOKS = new Map(
  Object.entries<Coat>(COATS).map(([name, { color, crew, gloss, metal, glass = 0 }]) => [
    name,
    [...color, crew, gloss, metal, glass],
  ])
);

/** The fitted hull per texel: what its highest part there has. */
interface Texels {
  readonly cover: Float32Array;
  readonly top: Float32Array;
  readonly low: Float32Array;
  readonly leanX: Float32Array;
  readonly leanY: Float32Array;
  readonly tone: Float32Array;
  /** `LOOK` floats a texel. */
  readonly look: Float32Array;
  /** Which of the hull's parts it belongs to (`hullParts`). */
  readonly part: Uint8Array;
}

/** Lay the parts over one another, the highest on top. */
function gather(parts: readonly PlayPart[]): Texels {
  const size = HULL_MAP * HULL_MAP;
  const field = () => new Float32Array(size);
  const texels = {
    cover: field(),
    top: field().fill(-Infinity),
    low: field().fill(Infinity),
    leanX: field(),
    leanY: field(),
    tone: field(),
    look: new Float32Array(size * LOOK),
    part: new Uint8Array(size),
  };
  for (const [place, part] of parts.entries()) {
    const looks = part.coats.map((name) => LOOKS.get(name));
    for (let at = 0; at < part.cover.length; at++) {
      const cover = part.cover[at] as number;
      if (cover <= 0) {
        continue;
      }
      const o =
        (part.row + Math.floor(at / part.columns)) * HULL_MAP + part.column + (at % part.columns);
      texels.cover[o] = Math.min(1, (texels.cover[o] as number) + cover);
      texels.low[o] = Math.min(texels.low[o] as number, part.low[at] as number);
      if ((part.top[at] as number) <= (texels.top[o] as number)) {
        continue;
      }
      for (const name of ['top', 'leanX', 'leanY', 'tone'] as const) {
        texels[name][o] = part[name][at] as number;
      }
      texels.part[o] = place;
      texels.look.set(looks[part.coat[at] as number] as readonly number[], o * LOOK);
    }
  }
  return texels;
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
  const texels = gather(parts);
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
      const value = crew * 0.5 + 0.5 * (look[own] as number) + 0.5 * (look[own + 1] as number);
      const painted = Math.min(1, value * 2.5) * (1 - metal);
      const worked = texels.tone[o] as number;
      const rubbed = Math.max(0, worked - 1);
      const soot = 1 - BAKE.soot * fire * (1 - metal);
      const tone = soot * Math.min(1, worked) * (1 + WORN.lift * rubbed * Math.max(painted, metal));
      for (let c = 0; c < 3; c++) {
        const bare =
          (WORN.pale * painted + (WORN.cool[c] as number) * (1 - painted) * (1 - metal)) * rubbed;
        paint[at + c] = byte((look[own + c] as number) * tone + bare * soot);
      }
      paint[at + 3] = byte(cover[o] as number);
      finish[at] = byte((crew * tone) / FINISH_RANGE);
      finish[at + 1] = byte((look[own + 4] as number) / FINISH_RANGE);
      finish[at + 2] = byte(metal);
      finish[at + 3] = byte(glass);
      relief[at] = byte((texels.leanX[o] as number) * 0.5 + 0.5);
      relief[at + 1] = byte((texels.leanY[o] as number) * 0.5 + 0.5);
      light[at] = byte(fire);
      light[at + 1] = byte(lampAt(guns, BAKE.gunReach, x, y));
      light[at + 2] = texels.part[o] as number;
      light[at + 3] = byte(openSky(height, o));
    }
  }
  bleed([paint, finish, relief, light], cover);
  // A refit is drawn at its stock hull's scale, or smaller where it reaches out farther.
  const fitted = [...parts, ...playParts({ ...fit, loadout: STOCK_LOADOUT })];
  return {
    paint,
    finish,
    relief,
    light,
    bells,
    guns,
    nose: Math.max(...parts.map(({ nose }) => nose)),
    reach: Float32Array.from({ length: HULL_ROLLS }, (_, step) =>
      Math.max(...fitted.map(({ reach }) => reach[step] as number))
    ),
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
