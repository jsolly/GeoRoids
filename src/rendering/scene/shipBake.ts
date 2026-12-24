/**
 * The ship in play, baked from the hangar's hero model (`hangar/hangarModel.ts`):
 * the same hull with the same modules a pilot sees on the title and in the hangar,
 * looked at from straight above and written into four small pictures. Both world
 * renderers light those pictures with `shipLight.ts`, so a better hero model is a
 * better ship in play and nobody paints the hull twice.
 *
 * A hero hull has a hundred thousand facets and detail for a screenful; in play it is
 * 75 to 110 px long. The bake keeps what reads there: a few large planes, each in one flat play
 * coat (`COATS`), crew colour over most of the top and cream only in the one block a kit is known
 * by (`CREAM_BLOCK`). A patch of another coat too small to read takes the coat round it, bolts,
 * pipes and doors sink into their plate, and what is left of them is a faint line.
 *
 * It is slow (a good part of a second), so the browser runs it in a worker
 * (`shipBake.worker.ts`). It reads no clock and draws nothing.
 *
 * Play's model space is the screen's at heading 0: x forward, y to starboard (down), z up, in
 * the hero's own units. The hero's y runs to port, so the bake turns it over once (`playPart`)
 * and lettering reads the right way round.
 */

import { type ShipLoadout, STOCK_LOADOUT } from '../../../shared/loadout';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';
import { buildHangarModel, type StagePart } from '../hangar/hangarModel';
import { HERO_FLOATS } from '../hangar/hero/heroShape';
import { HERO, type HeroMaterial } from '../hangar/hero/solid';
import type { Rgb } from './shading';

/** Side of a hull's pictures, in texels, and the model units from their centre to an edge. */
export const HULL_MAP = 512;
export const HULL_REACH = 1.28;
/** The heights the pictures' height channels span. */
export const HULL_LOW = -0.14;
export const HULL_HIGH = 0.5;

/** The crew share and the gloss a full byte of `ShipBake.finish` stands for. */
export const FINISH_RANGE = 1.25;

/** A place on the hull where fire leaves it, in model units. */
export interface HullMount {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Half its width. */
  readonly radius: number;
}

export interface ShipFit {
  readonly kitId: ShipKitId;
  readonly utility: HaulerUtilityId | null;
  readonly loadout: ShipLoadout;
}

/** The baked hull. Every picture is `HULL_MAP` square RGBA bytes, row 0 at y = -`HULL_REACH`. */
export interface ShipBake {
  /** The surface's own colour, and how much of the texel the hull covers. */
  readonly paint: Uint8Array;
  /** Share that takes the pilot's colour, gloss, metal, glass. */
  readonly finish: Uint8Array;
  /** Normal x, y (0.5 is none), height of the top and of the underside. */
  readonly relief: Uint8Array;
  /** Light from the bells and from the guns, the surface's own light, open sky. */
  readonly light: Uint8Array;
  /** Engine bells: the one on the spine first when the kit has it, then port and starboard. */
  readonly bells: readonly HullMount[];
  /** Muzzles, port then starboard. */
  readonly guns: readonly HullMount[];
  /** How far fore the hull reaches. */
  readonly nose: number;
  /**
   * Farthest planar reach at rolls spread evenly over -`HULL_ROLL` to `HULL_ROLL`: its own, or
   * its stock hull's when that is greater, so every fit of a kit is drawn at one scale.
   */
  readonly reach: Float32Array;
}

/**
 * How many times its own height a hull counts while it rolls. Seen straight down a hull hides its
 * height, and one rolled 25 degrees only narrows by a tenth on both sides alike. Counting its
 * height for a little more slides the spine and pods across the wings, so the ship plainly leans.
 */
export const HULL_DEPTH = 1.1;
/** The deepest roll `ShipBake.reach` covers: 25 degrees, the art canon's limit for a hull. */
export const HULL_ROLL = (25 * Math.PI) / 180;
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
  crew: { color: [0, 0, 0], crew: 1, gloss: 0.8, metal: 0 },
  cream: { color: [0.72, 0.7, 0.62], crew: 0.12, gloss: 0.5, metal: 0 },
  steel: { color: [0.33, 0.35, 0.4], crew: 0, gloss: 1, metal: 1 },
  slate: { color: [0.085, 0.095, 0.125], crew: 0.03, gloss: 0.45, metal: 0 },
  black: { color: [0.03, 0.034, 0.045], crew: 0, gloss: 0.3, metal: 0 },
  amber: { color: [0.95, 0.5, 0.07], crew: 0, gloss: 0.5, metal: 0 },
  copper: { color: [0.5, 0.25, 0.13], crew: 0, gloss: 1, metal: 1 },
  bore: { color: [0.1, 0.07, 0.06], crew: 0, gloss: 0.3, metal: 0 },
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
  [HERO.stencil]: 'cream',
  [HERO.steel]: 'steel',
  [HERO.heat]: 'copper',
  [HERO.mech]: 'slate',
  [HERO.slate]: 'slate',
  [HERO.carbon]: 'slate',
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
};

/** The Hauler's cargo lids: one plane in the pilot's colour, until a load's crates cover it. */
export const HAULER_DECK = { x0: -0.571, x1: -0.269, half: 0.219 } as const;

/**
 * Where a kit keeps its pale second colour, from `x` forward and `y` out from the spine: the
 * Scout's outer wings, the Hauler's two noses. Anywhere else what the hero has pale is crew paint
 * in play, where a pale patch in the middle of a plane would only break the ship up.
 */
const CREAM_BLOCK: Readonly<Record<ShipKitId, { readonly x: number; readonly y: number }>> = {
  scout: { x: -1, y: 0.4 },
  hauler: { x: 0.4, y: 0.4 },
};

const BAKE = {
  /** A gap in the outline narrower than twice this many texels is closed. */
  gap: 5,
  /** A part of the outline thinner than twice this is dropped. */
  spur: 3,
  /** A texel takes the coat most of the texels within this many of it have. */
  vote: 5,
  /**
   * A patch of one coat smaller than the last of these many texels takes the coat round it. The
   * smallest go first, so a door is gone before the plate it is let into is measured.
   */
  patch: [40, 160, 640] as const,
  /** Bolts, pipes and grooves narrower than twice this many texels sink into the plate they are on. */
  calm: 6,
  /** How dark the line is that a groove leaves, and how much a proud fitting lifts its plate. */
  groove: 0.3,
  proud: 0.12,
  /** The height, model units, at which a groove or a fitting leaves its whole mark. */
  markDepth: 0.012,
  /** How far each part is rounded as one volume: the reach of the blur, and how hard it turns. */
  form: 0.06,
  formTurn: 0.55,
  /** How much of the plates' own slope shows, and the steepest a face is taken to stand. */
  facet: 0.8,
  steepest: 1.6,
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
  const top = new Float32Array(GRID * GRID).fill(-Infinity);
  const low = new Float32Array(GRID * GRID).fill(Infinity);
  const kind = new Uint8Array(GRID * GRID).fill(NONE);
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
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const wa = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area;
          const wb = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
          const wc = 1 - wa - wb;
          if (wa < 0 || wb < 0 || wc < 0) {
            continue;
          }
          const o = y * GRID + x;
          const z = wa * at(a + 2) + wb * at(b + 2) + wc * at(c + 2);
          low[o] = Math.min(low[o] as number, z);
          if (z > (top[o] as number)) {
            top[o] = z;
            kind[o] = Math.floor(at(a + 6) + 0.001);
          }
        }
      }
    }
  }
  const block = CREAM_BLOCK[kitId];
  const coat = kind.map((own, o) => {
    if (own === NONE) {
      return NONE;
    }
    const name = PLAY_COAT[own as HeroMaterial];
    const x = ((o % GRID) + 0.5) / scale - HULL_REACH;
    const y = Math.abs((Math.floor(o / GRID) + 0.5) / scale - HULL_REACH);
    const plain = name === 'cream' && !(x > block.x && y > block.y);
    const { x0, x1, half } = HAULER_DECK;
    const lid = kitId === 'hauler' && x > x0 && x < x1 && y < half;
    return COAT_NAMES.indexOf(plain || lid ? 'crew' : name);
  });
  return { top, low, coat };
}

/** The surfaces per texel: coverage, and the means of what its covered samples hold. */
interface Texels {
  readonly cover: Float32Array;
  readonly top: Float32Array;
  readonly low: Float32Array;
  readonly coat: Uint8Array;
}

function gather({ top, low, coat }: Surface): Texels {
  const size = HULL_MAP * HULL_MAP;
  const out: Texels = {
    cover: new Float32Array(size),
    top: new Float32Array(size),
    low: new Float32Array(size),
    coat: new Uint8Array(size).fill(NONE),
  };
  const votes = new Uint8Array(COAT_NAMES.length);
  for (let y = 0; y < HULL_MAP; y++) {
    for (let x = 0; x < HULL_MAP; x++) {
      const o = y * HULL_MAP + x;
      let covered = 0;
      let [z, under] = [0, 0];
      votes.fill(0);
      let leader = NONE;
      for (let j = 0; j < SAMPLES; j++) {
        for (let i = 0; i < SAMPLES; i++) {
          const s = (y * SAMPLES + j) * GRID + x * SAMPLES + i;
          const own = coat[s] as number;
          if (own === NONE) {
            continue;
          }
          covered += 1;
          z += top[s] as number;
          under += low[s] as number;
          votes[own] = (votes[own] as number) + 1;
          if (leader === NONE || (votes[own] as number) > (votes[leader] as number)) {
            leader = own;
          }
        }
      }
      if (covered > 0) {
        out.cover[o] = covered / (SAMPLES * SAMPLES);
        out.top[o] = z / covered;
        out.low[o] = under / covered;
        out.coat[o] = leader;
      }
    }
  }
  return out;
}

/** `known` without the pieces that lost what held them to the hull: it keeps the largest alone. */
function withoutScraps(known: Uint8Array): Uint8Array {
  const piece = new Uint8Array(known.length);
  const sizes = [0];
  for (let start = 0; start < known.length; start++) {
    if (known[start] === 0 || piece[start] !== 0) {
      continue;
    }
    const mark = sizes.length;
    const found = [start];
    piece[start] = mark;
    for (const o of found) {
      for (const near of [o - 1, o + 1, o - HULL_MAP, o + HULL_MAP]) {
        if (known[near] === 1 && piece[near] === 0) {
          piece[near] = mark;
          found.push(near);
        }
      }
    }
    sizes.push(found.length);
  }
  const largest = sizes.indexOf(Math.max(...sizes));
  return piece.map((mark) => (mark === largest ? 1 : 0));
}

/**
 * Clean the outline, in place: close the gaps too narrow to read, such as the slots of a truss,
 * and drop the spurs too thin to, such as an aerial or a row of rivets along an edge. The hull
 * never ends farther out for it.
 */
function trimmed({ cover, top, low, coat }: Texels): void {
  const round = [-1, 1, -HULL_MAP, HULL_MAP];
  const from = Int32Array.from(cover, (share, o) => (share > 0 ? o : -1));
  let known = Uint8Array.from(cover, (share) => (share > 0 ? 1 : 0));
  // Every texel beside one that is `value` takes that value, and on the way out its surface.
  const spread = (value: 0 | 1) => {
    const before = known;
    const next = Uint8Array.from(before);
    for (let o = HULL_MAP; o < next.length - HULL_MAP; o++) {
      const near = next[o] === value ? undefined : round.find((by) => before[o + by] === value);
      if (near !== undefined) {
        next[o] = value;
        if (value === 1) {
          from[o] = from[o + near] as number;
        }
      }
    }
    known = next;
  };
  for (let pass = 0; pass < BAKE.gap; pass++) {
    spread(1);
  }
  for (let pass = 0; pass < BAKE.gap + BAKE.spur; pass++) {
    spread(0);
  }
  const kept = Int32Array.from(from);
  for (let pass = 0; pass < BAKE.spur; pass++) {
    spread(1);
  }
  from.set(kept);
  const hull = withoutScraps(known);
  for (let o = HULL_MAP; o < hull.length - HULL_MAP; o++) {
    if (hull[o] === 0) {
      cover[o] = 0;
      coat[o] = NONE;
    } else if (round.every((by) => hull[o + by] === 1)) {
      const source = from[o] as number;
      cover[o] = 1;
      top[o] = top[source] as number;
      low[o] = low[source] as number;
      coat[o] = coat[source] as number;
    }
  }
}

/** Whether a coat keeps its place however small its patch is: lamps and glass do. */
function keepsPlace(coat: number): boolean {
  const { glow, glass } = COATS[COAT_NAMES[coat] as CoatName] as Coat;
  return glow !== undefined || glass !== undefined;
}

/** Each texel's coat by the vote of its neighbourhood, so the edges between coats run smooth. */
function voted(coat: Uint8Array): Uint8Array {
  const out = Uint8Array.from(coat);
  const votes = new Uint16Array(COAT_NAMES.length);
  const reach = BAKE.vote;
  for (let y = reach; y < HULL_MAP - reach; y++) {
    for (let x = reach; x < HULL_MAP - reach; x++) {
      const o = y * HULL_MAP + x;
      const own = coat[o] as number;
      if (own === NONE || keepsPlace(own)) {
        continue;
      }
      votes.fill(0);
      let leader = own;
      for (let j = -reach; j <= reach; j++) {
        for (let i = -reach; i <= reach; i++) {
          const other = coat[o + j * HULL_MAP + i] as number;
          if (other !== NONE && i * i + j * j <= reach * reach + 1) {
            votes[other] = (votes[other] as number) + 1;
            if ((votes[other] as number) > (votes[leader] as number)) {
              leader = other;
            }
          }
        }
      }
      out[o] = leader;
    }
  }
  return out;
}

/** Repaint every patch under `least` texels in the coat that surrounds most of it, in place. */
function patched(coat: Uint8Array, least: number): void {
  const seen = new Uint8Array(coat.length);
  const patch: number[] = [];
  const votes = new Uint32Array(COAT_NAMES.length);
  for (let start = 0; start < coat.length; start++) {
    const own = coat[start] as number;
    if (own === NONE || seen[start] === 1) {
      continue;
    }
    patch.length = 0;
    patch.push(start);
    seen[start] = 1;
    votes.fill(0);
    // The patch grows while it is walked, until its whole edge has been met.
    for (const o of patch) {
      for (const near of [o - 1, o + 1, o - HULL_MAP, o + HULL_MAP]) {
        const other = coat[near] ?? NONE;
        if (other === own && seen[near] === 0) {
          seen[near] = 1;
          patch.push(near);
        } else if (other !== own && other !== NONE) {
          votes[other] = (votes[other] as number) + 1;
        }
      }
    }
    const round = votes.indexOf(Math.max(...votes));
    if (patch.length < least && !keepsPlace(own) && (votes[round] as number) > 0) {
      for (const o of patch) {
        coat[o] = round;
      }
    }
  }
}

/** The highest (`way` 1) or lowest (-1) covered height within `reach` texels each way. */
function extreme(height: Float32Array, cover: Float32Array, reach: number, way: 1 | -1) {
  let from = height;
  for (const [step, line] of [
    [1, HULL_MAP],
    [HULL_MAP, 1],
  ] as const) {
    const to = Float32Array.from(from);
    for (let row = 0; row < HULL_MAP; row++) {
      for (let i = reach; i < HULL_MAP - reach; i++) {
        const o = row * line + i * step;
        if ((cover[o] as number) <= 0) {
          continue;
        }
        let most = -Infinity;
        for (let k = -reach; k <= reach; k++) {
          const near = o + k * step;
          if ((cover[near] as number) > 0) {
            most = Math.max(most, (from[near] as number) * way);
          }
        }
        to[o] = most * way;
      }
    }
    from = to;
  }
  return from;
}

/** The hull with its grooves filled and its small fittings sunk: the large planes alone. */
function calmed(height: Float32Array, cover: Float32Array): Float32Array {
  const { calm } = BAKE;
  const filled = extreme(extreme(height, cover, calm, 1), cover, calm, -1);
  return extreme(extreme(filled, cover, calm, -1), cover, calm, 1);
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

/** 0..1: how much sky each texel sees past everything that stands higher round it. */
function openSky(height: Float32Array, o: number): number {
  const here = height[o] as number;
  let open = 0;
  for (let i = 0; i < 12; i++) {
    const angle = ((i + 0.5) * Math.PI) / 6;
    let horizon = 0;
    for (const reach of BAKE.skyReach) {
      const x = Math.round(Math.cos(angle) * reach * TEXELS);
      const y = Math.round(Math.sin(angle) * reach * TEXELS);
      const there = height[o + y * HULL_MAP + x] ?? HULL_LOW;
      horizon = Math.max(horizon, (there - here - 0.004) / reach);
    }
    open += 1 - horizon / Math.hypot(1, horizon);
  }
  return (open / 12) ** BAKE.skyDepth;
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

/** The hull's farthest planar reach at each of `HULL_ROLLS` rolls. */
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
    return Math.sqrt(most);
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
    .parts.filter((part) => part.slot !== 'gear')
    .map((part) => playPart(part, kitId));
}

/** Bake one fitted hull. */
export function bakeShip({ kitId, utility, loadout }: ShipFit): ShipBake {
  const parts = playParts({ kitId, utility, loadout });
  const texels = gather(raster(parts, kitId));
  trimmed(texels);
  const { cover } = texels;
  const coats = voted(texels.coat);
  for (const least of BAKE.patch) {
    patched(coats, least);
  }
  const { bells, guns } = mounts(parts);
  const size = HULL_MAP * HULL_MAP;
  const height = Float32Array.from({ length: size }, (_, o) =>
    (cover[o] as number) > 0 ? (texels.top[o] as number) : HULL_LOW
  );
  const calm = calmed(height, cover);
  const plane = blurred(calm, 1);
  const form = blurred(calm, Math.round(BAKE.form * TEXELS * 0.5));
  const paint = new Uint8Array(size * 4);
  const finish = new Uint8Array(size * 4);
  const relief = new Uint8Array(size * 4);
  const light = new Uint8Array(size * 4);
  for (let row = 1; row < HULL_MAP - 1; row++) {
    for (let column = 1; column < HULL_MAP - 1; column++) {
      const o = row * HULL_MAP + column;
      if ((cover[o] as number) <= 0) {
        continue;
      }
      const x = (column + 0.5) / TEXELS - HULL_REACH;
      const y = (row + 0.5) / TEXELS - HULL_REACH;
      const coat: Coat = COATS[COAT_NAMES[coats[o] as number] as CoatName];
      const glow = coat.glow ?? 0;
      // What the calm plane swallowed: grooves leave a faint dark line, proud fittings a faint light one.
      const mark = ((height[o] as number) - (calm[o] as number)) / BAKE.markDepth;
      const tone =
        glow > 0 ? 1 : 1 + (mark < 0 ? BAKE.groove : BAKE.proud) * Math.min(1, Math.max(-1, mark));
      const at = o * 4;
      for (const c of [0, 1, 2] as const) {
        paint[at + c] = byte(coat.color[c] * tone);
      }
      paint[at + 3] = byte(cover[o] as number);
      finish[at] = byte((coat.crew * tone) / FINISH_RANGE);
      finish[at + 1] = byte(coat.gloss / FINISH_RANGE);
      finish[at + 2] = byte(coat.metal);
      finish[at + 3] = byte(coat.glass ?? 0);
      const slope = (step: number) => {
        const of = (from: Float32Array) =>
          (((from[o - step] as number) - (from[o + step] as number)) * TEXELS) / 2;
        const own = Math.min(BAKE.steepest, Math.max(-BAKE.steepest, of(plane)));
        return own * BAKE.facet + of(form) * BAKE.formTurn;
      };
      const [sx, sy] = [slope(1), slope(HULL_MAP)];
      const long = Math.hypot(sx, sy, 1);
      relief[at] = byte((sx / long) * 0.5 + 0.5);
      relief[at + 1] = byte((sy / long) * 0.5 + 0.5);
      relief[at + 2] = byte(levelOf(calm[o] as number));
      relief[at + 3] = byte(levelOf(footOf(texels, o)));
      light[at] = byte(lampAt(bells, BAKE.bellReach, x, y));
      light[at + 1] = byte(lampAt(guns, BAKE.gunReach, x, y));
      light[at + 2] = byte(glow);
      light[at + 3] = byte(openSky(calm, o));
    }
  }
  bleed([paint, finish, relief, light], texels.cover);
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
            // Coverage and the top's height stay as they are: there the hull ends.
            if (picture === relief ? c !== 2 : picture !== paint || c < 3) {
              picture[o * 4 + c] = picture[from * 4 + c] as number;
            }
          }
        }
      }
    }
    known = next;
  }
}
