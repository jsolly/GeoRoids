/**
 * The ship in play, baked from the hangar's hero model (`hangar/hangarModel.ts`):
 * the same hull with the same modules a pilot sees on the title and in the hangar,
 * looked at from straight above and written into four small pictures. Both world
 * renderers light those pictures with `shipLight.ts`, so a better hero model is a
 * better ship in play and nobody paints the hull twice.
 *
 * A hero hull has a hundred thousand facets and detail for a screenful; in play it is
 * 75 to 110 px long. The bake keeps what reads there: each surface kind takes one flat
 * play finish, marks thinner than a pixel give way to the plate round them, joints sink to
 * near black, and every pod and wing is rounded as one lit volume.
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
import { facetHash, type Rgb } from './shading';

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

interface PlayFinish {
  readonly color: Readonly<Rgb>;
  /** Share of the pilot's colour in it. */
  readonly crew: number;
  readonly gloss: number;
  readonly metal: number;
  readonly glass?: number;
  /** Light of its own. */
  readonly glow?: number;
}

const DARK: PlayFinish = { color: [0.16, 0.178, 0.22], crew: 0, gloss: 0.6, metal: 0.2 };
const SLATE: PlayFinish = { color: [0.24, 0.265, 0.32], crew: 0, gloss: 0.7, metal: 0.1 };
const STEEL: PlayFinish = { color: [0.5, 0.52, 0.56], crew: 0, gloss: 1, metal: 1 };
/** The second paint, with a breath of the pilot's colour so a whole hull reads as theirs. */
const CREAM: PlayFinish = { color: [0.6, 0.555, 0.45], crew: 0.22, gloss: 0.4, metal: 0 };
const CREW: PlayFinish = { color: [0, 0, 0], crew: 1, gloss: 0.6, metal: 0 };
const AMBER: PlayFinish = { color: [0.9, 0.46, 0.06], crew: 0, gloss: 0.6, metal: 0 };
const COPPER: PlayFinish = { color: [0.56, 0.27, 0.13], crew: 0, gloss: 1, metal: 1 };

/** How each surface kind of the hero model is finished in play: four strong values and two accents. */
const PLAY_FINISH: Readonly<Record<HeroMaterial, PlayFinish>> = {
  [HERO.paint]: CREW,
  [HERO.enamel]: CREW,
  [HERO.ceramic]: CREAM,
  [HERO.bone]: CREAM,
  [HERO.stencil]: CREAM,
  [HERO.steel]: STEEL,
  [HERO.heat]: { color: [0.3, 0.27, 0.3], crew: 0, gloss: 1, metal: 1 },
  [HERO.mech]: DARK,
  [HERO.slate]: SLATE,
  [HERO.carbon]: SLATE,
  [HERO.rubber]: { color: [0.03, 0.033, 0.042], crew: 0, gloss: 0.2, metal: 0 },
  [HERO.floor]: DARK,
  [HERO.deck]: SLATE,
  [HERO.bore]: { color: [0.1, 0.07, 0.06], crew: 0, gloss: 0.3, metal: 0 },
  [HERO.glass]: { color: [0.02, 0.05, 0.09], crew: 0, gloss: 1.2, metal: 0, glass: 1 },
  [HERO.lens]: { color: [0.05, 0.05, 0.12], crew: 0, gloss: 1.2, metal: 0, glass: 1 },
  [HERO.cell]: { color: [0.04, 0.07, 0.2], crew: 0, gloss: 1, metal: 0 },
  [HERO.copper]: COPPER,
  [HERO.foil]: { color: [0.8, 0.52, 0.2], crew: 0, gloss: 1, metal: 1 },
  [HERO.gold]: { color: [0.8, 0.52, 0.2], crew: 0, gloss: 1, metal: 1 },
  [HERO.amber]: AMBER,
  [HERO.light]: { color: [0, 0, 0], crew: 1, gloss: 0, metal: 0, glow: 1 },
  [HERO.lamp]: { color: [1, 0.68, 0.3], crew: 0, gloss: 0, metal: 0, glow: 1 },
  [HERO.hot]: { color: [1, 0.6, 0.26], crew: 0, gloss: 0, metal: 0, glow: 1 },
};
const KINDS = Object.keys(PLAY_FINISH).length;

const BAKE = {
  /**
   * A texel takes the surface most of the texels within this many of it have, so pipes, bolts and
   * stencils thinner than a pixel in play give way to the plate they lie on.
   */
  quiet: 8,
  /** Painted plates: length and width in model units, and how far their tones step apart. */
  plate: [0.21, 0.105] as const,
  plateStep: 0.2,
  /** One plate in this many was replaced and never matched; what is left of its colour. */
  patched: 0.1,
  /** How far each part is rounded as one volume: the reach of the blur, and how hard it turns. */
  form: 0.045,
  formTurn: 0.75,
  /** How much of the model's own facet slopes shows. */
  facet: 0.8,
  /** Reach of the open-sky test, in model units, and how much deeper than life its shade is. */
  skyReach: [0.018, 0.034, 0.062, 0.11] as const,
  skyDepth: 1.15,
  /** Bright worn edge along the crown of a step this high. */
  wear: 0.014,
  wearGain: 0.2,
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
  readonly normal: Float32Array;
  readonly kind: Uint8Array;
}
const NONE = 255;

/** One seated part of the hull in play's axes. */
interface PlayPart {
  readonly slot: StagePart['slot'];
  readonly vertices: Float32Array;
  readonly index: Uint32Array;
}

function playPart({ slot, vertices, index }: StagePart): PlayPart {
  const turned = Float32Array.from(vertices);
  for (let i = 0; i < turned.length; i += HERO_FLOATS) {
    turned[i + 1] = -(turned[i + 1] as number);
    turned[i + 4] = -(turned[i + 4] as number);
  }
  return { slot, vertices: turned, index };
}

function raster(parts: readonly PlayPart[]): Surface {
  const top = new Float32Array(GRID * GRID).fill(-Infinity);
  const low = new Float32Array(GRID * GRID).fill(Infinity);
  const normal = new Float32Array(GRID * GRID * 2);
  const kind = new Uint8Array(GRID * GRID).fill(NONE);
  const scale = TEXELS * SAMPLES;
  const middle = GRID / 2;
  for (const { vertices: v, index } of parts) {
    const at = (i: number) => v[i] as number;
    for (let corner = 0; corner < index.length; corner += 3) {
      const a = (index[corner] as number) * HERO_FLOATS;
      const b = (index[corner + 1] as number) * HERO_FLOATS;
      const c = (index[corner + 2] as number) * HERO_FLOATS;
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
          if (z <= (top[o] as number)) {
            continue;
          }
          top[o] = z;
          kind[o] = Math.floor(at(a + 6) + 0.001);
          const nx = wa * at(a + 3) + wb * at(b + 3) + wc * at(c + 3);
          const ny = wa * at(a + 4) + wb * at(b + 4) + wc * at(c + 4);
          const nz = wa * at(a + 5) + wb * at(b + 5) + wc * at(c + 5);
          // Winding does not tell a face's side: the top one is seen from above.
          const length = (nz < 0 ? -1 : 1) * (Math.hypot(nx, ny, nz) || 1);
          normal[o * 2] = nx / length;
          normal[o * 2 + 1] = ny / length;
        }
      }
    }
  }
  return { top, low, normal, kind };
}

/** The surfaces per texel: coverage, and the means of what its covered samples hold. */
interface Texels {
  readonly cover: Float32Array;
  readonly top: Float32Array;
  readonly low: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly kind: Uint8Array;
}

function gather({ top, low, normal, kind }: Surface): Texels {
  const size = HULL_MAP * HULL_MAP;
  const out: Texels = {
    cover: new Float32Array(size),
    top: new Float32Array(size),
    low: new Float32Array(size),
    nx: new Float32Array(size),
    ny: new Float32Array(size),
    kind: new Uint8Array(size).fill(NONE),
  };
  const votes = new Uint8Array(KINDS);
  for (let y = 0; y < HULL_MAP; y++) {
    for (let x = 0; x < HULL_MAP; x++) {
      const o = y * HULL_MAP + x;
      let covered = 0;
      let [z, under, nx, ny] = [0, 0, 0, 0];
      votes.fill(0);
      let leader = NONE;
      for (let j = 0; j < SAMPLES; j++) {
        for (let i = 0; i < SAMPLES; i++) {
          const s = (y * SAMPLES + j) * GRID + x * SAMPLES + i;
          const own = kind[s] as number;
          if (own === NONE) {
            continue;
          }
          covered += 1;
          z += top[s] as number;
          under += low[s] as number;
          nx += normal[s * 2] as number;
          ny += normal[s * 2 + 1] as number;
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
        out.nx[o] = nx / covered;
        out.ny[o] = ny / covered;
        out.kind[o] = leader;
      }
    }
  }
  return out;
}

/** Each texel's surface kind by the vote of its neighbourhood, lamps apart: they stay where they are. */
function quieted({ kind }: Texels): Uint8Array {
  const out = Uint8Array.from(kind);
  const votes = new Uint16Array(KINDS);
  const reach = BAKE.quiet;
  for (let y = reach; y < HULL_MAP - reach; y++) {
    for (let x = reach; x < HULL_MAP - reach; x++) {
      const o = y * HULL_MAP + x;
      const own = kind[o] as number;
      if (own === NONE || (PLAY_FINISH[own as HeroMaterial].glow ?? 0) > 0) {
        continue;
      }
      votes.fill(0);
      let leader = own;
      for (let j = -reach; j <= reach; j++) {
        for (let i = -reach; i <= reach; i++) {
          const other = kind[o + j * HULL_MAP + i] as number;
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

/** The painted plate a model point lies on: its tone, 0..1, and whether it was ever matched. */
function plateAt(x: number, y: number): { tone: number; patched: boolean } {
  const [long, wide] = BAKE.plate;
  const row = Math.floor(Math.abs(y) / wide + 0.5);
  const column = Math.floor(x / long + facetHash(row, 7) / 4294967296);
  const roll = (salt: number) => facetHash(row * 31 + salt, column) / 4294967296;
  return { tone: roll(11), patched: roll(29) < BAKE.patched };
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
    .map(playPart);
}

/** Bake one fitted hull. */
export function bakeShip({ kitId, utility, loadout }: ShipFit): ShipBake {
  const parts = playParts({ kitId, utility, loadout });
  const texels = gather(raster(parts));
  const kinds = quieted(texels);
  const { bells, guns } = mounts(parts);
  const size = HULL_MAP * HULL_MAP;
  const height = Float32Array.from({ length: size }, (_, o) =>
    (texels.cover[o] as number) > 0 ? (texels.top[o] as number) : HULL_LOW
  );
  const form = blurred(height, Math.round(BAKE.form * TEXELS * 0.5));
  const paint = new Uint8Array(size * 4);
  const finish = new Uint8Array(size * 4);
  const relief = new Uint8Array(size * 4);
  const light = new Uint8Array(size * 4);
  for (let row = 1; row < HULL_MAP - 1; row++) {
    for (let column = 1; column < HULL_MAP - 1; column++) {
      const o = row * HULL_MAP + column;
      const cover = texels.cover[o] as number;
      if (cover <= 0) {
        continue;
      }
      const x = (column + 0.5) / TEXELS - HULL_REACH;
      const y = (row + 0.5) / TEXELS - HULL_REACH;
      const look = PLAY_FINISH[kinds[o] as HeroMaterial];
      const glow = look.glow ?? 0;
      const top = height[o] as number;
      const open = openSky(height, o);
      let tone = 1;
      let crew = look.crew;
      const own: Rgb = [...look.color];
      if (look === CREW || look === CREAM) {
        const plate = plateAt(x, y);
        tone = 1 + (plate.tone - 0.5) * 2 * BAKE.plateStep;
        if (look === CREW && plate.patched) {
          crew = 0.45;
          own[0] = 0.16;
          own[1] = 0.18;
          own[2] = 0.2;
        }
      }
      // Paint rubs through to pale steel along the crowns of steps.
      const crown = Math.min(1, Math.max(0, (top - (form[o] as number)) / BAKE.wear - 1));
      const wear = glow > 0 || look.glass ? 0 : crown * BAKE.wearGain;
      const at = o * 4;
      for (const c of [0, 1, 2] as const) {
        paint[at + c] = byte(own[c] * tone * (1 - wear) + 0.62 * wear);
      }
      paint[at + 3] = byte(cover);
      finish[at] = byte((crew * tone * (1 - wear)) / FINISH_RANGE);
      finish[at + 1] = byte(look.gloss / FINISH_RANGE);
      finish[at + 2] = byte(look.metal);
      finish[at + 3] = byte(look.glass ?? 0);
      const slope = (step: number) =>
        (((form[o - step] as number) - (form[o + step] as number)) * TEXELS) / 2;
      relief[at] = byte(
        ((texels.nx[o] as number) * BAKE.facet + slope(1) * BAKE.formTurn) * 0.5 + 0.5
      );
      relief[at + 1] = byte(
        ((texels.ny[o] as number) * BAKE.facet + slope(HULL_MAP) * BAKE.formTurn) * 0.5 + 0.5
      );
      relief[at + 2] = byte(levelOf(top));
      relief[at + 3] = byte(levelOf(footOf(texels, o)));
      light[at] = byte(lampAt(bells, BAKE.bellReach, x, y));
      light[at + 1] = byte(lampAt(guns, BAKE.gunReach, x, y));
      light[at + 2] = byte(glow);
      light[at + 3] = byte(open);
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
