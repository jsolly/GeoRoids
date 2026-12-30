/**
 * The puffs a broken or struck rock leaves: soft balls of dust or fire, each a heap of round
 * billows under the key light. `puffTile` holds a few of them, built once: which way each point
 * of the heap faces (red, green, around mid grey), how thick it is there (blue) and how far it
 * stands out of the clefts between its billows (alpha). `PUFF_GLSL` and `puffAt` are twins: they
 * light such a point, burn it down from white through the rock's color to dark smoke, clefts
 * last, and eat it away from its thin edge inward, so the last of it is a wisp.
 */

import { glslFloat, glslVec3, KEY_LIGHT, type Rgb } from './shading';

/** Texels a side of one puff, and how many there are across and down the tile. */
export const PUFF_SIZE = 128;
export const PUFF_ACROSS = 4;
export const PUFF_DOWN = 2;
const PUFFS = PUFF_ACROSS * PUFF_DOWN;

/** How a puff burns, takes the light and goes; shares of its life. */
const PUFF_LOOK = {
  /** When a burning puff has gone out, and how hot it starts. */
  outBy: 0.7,
  heat: 2.2,
  /** How much of that heat its thin rim starts with: it goes to soot from there inward. */
  rim: 0.3,
  /** How hot its billows' crowns are and how much hotter the clefts between: they crust over with fire behind. */
  crown: 0.26,
  deep: 1.9,
  /** Brightness of its flame and of its white heart. */
  flame: 1.35,
  white: 2.4,
  /** How far its embers keep the fire's own color, which else falls to a deep red. */
  ember: 0.6,
  /** How much later the weak channels of its color whiten: heat runs through yellow, not pink. */
  whitens: 2.2,
  /** Light on its key side and on its far one. */
  key: 1.3,
  far: 0.1,
  /** Dust is thinner than smoke: light comes through to its far side. */
  dustFar: 0.4,
  /** Share of its brightness old dust keeps. */
  soot: 0.75,
  /**
   * How bright the smoke a fire leaves is, and how much of the fire's own color is in it: warm fire
   * leaves soot, the cold light of ice and crystal a mist of their own color.
   */
  ash: 0.5,
  ashTint: 0.28,
  mist: 0.72,
  /** How far its billows tear its edge as it goes, and how solid old smoke is, and old mist. */
  torn: 0.6,
  thin: 0.74,
  thinMist: 0.5,
  /** When its edge starts to go, and how soft the edge is before and after. */
  eatenFrom: 0.34,
  crisp: 0.72,
  wispy: 0.95,
  /** Light of the burst on the flank turned back to it, and by when in its life that has died. */
  glow: 1.1,
  glowBy: 0.8,
  /** How dark the clefts between its billows are. */
  cleft: 0.3,
} as const;

/** A puff thrown faster than `from` (world units per second) is stretched along its way, fully `full` above that. */
export const PUFF_FLUNG = { from: 40, full: 260, longer: 0.3, thinner: 0.12 } as const;

/**
 * The sizes of billow a puff is heaped from: how many cells of them cross it, and how far they
 * bulge. Each sits on the one before, so a billow is itself a heap of smaller ones.
 */
const BILLOWS = [
  { cells: 2.2, bulge: 0.46 },
  { cells: 4.7, bulge: 0.27 },
  { cells: 10, bulge: 0.085 },
  { cells: 21, bulge: 0.02 },
] as const;
/** How far the billows are drawn out of round, and how ragged they make the outline. */
const BILLOW_BEND = 0.07;
const BILLOW_RAGGED = 1.7;
/** How steeply the heap's height leans its surface. */
const BILLOW_SLOPE = 0.4;
/** A point counts as in a cleft or out of it by the heap this far round it, in shares of the puff. */
const CLEFT_WIDE = 0.068;

let built: Uint8Array | null = null;

/** The tile's RGBA8 texels, built on first use. */
export function puffTile(): Uint8Array {
  Array.from(puffTileSteps());
  return built as Uint8Array;
}

/** Builds the tile half a puff at a time, for a page that has to answer meanwhile. */
export function* puffTileSteps(): Generator<void, void> {
  if (built) {
    return;
  }
  const width = PUFF_SIZE * PUFF_ACROSS;
  const tile = new Uint8Array(width * PUFF_SIZE * PUFF_DOWN * 4);
  for (let puff = 0; puff < PUFFS; puff++) {
    const left = (puff % PUFF_ACROSS) * PUFF_SIZE;
    const top = Math.floor(puff / PUFF_ACROSS) * PUFF_SIZE;
    const high = heap(puff);
    const wide = blurred(high, Math.round(PUFF_SIZE * CLEFT_WIDE));
    yield;
    for (let y = 0; y < PUFF_SIZE; y++) {
      for (let x = 0; x < PUFF_SIZE; x++) {
        const at = (dx: number, dy: number) =>
          high[
            Math.min(PUFF_SIZE - 1, Math.max(0, y + dy)) * PUFF_SIZE +
              Math.min(PUFF_SIZE - 1, Math.max(0, x + dx))
          ] as number;
        const nx = ((at(-1, 0) - at(1, 0)) * PUFF_SIZE * BILLOW_SLOPE) / 4;
        const ny = ((at(0, -1) - at(0, 1)) * PUFF_SIZE * BILLOW_SLOPE) / 4;
        const steep = Math.hypot(nx, ny, 1);
        const here = at(0, 0);
        const stands = 0.5 + (here - (wide[y * PUFF_SIZE + x] as number)) * 3.2;
        const o = ((top + y) * width + left + x) * 4;
        tile[o] = 127.5 + (127.5 * nx) / steep;
        tile[o + 1] = 127.5 + (127.5 * ny) / steep;
        tile[o + 2] = 255 * Math.min(1, Math.max(0, here));
        tile[o + 3] = 255 * Math.min(1, Math.max(0, stands));
      }
    }
    yield;
  }
  built = tile;
}

/** One puff's height, 0 at its edge to about 1: a ball that bulges into billows, and they into smaller ones. */
function heap(puff: number): Float32Array {
  const high = new Float32Array(PUFF_SIZE * PUFF_SIZE);
  for (let y = 0; y < PUFF_SIZE; y++) {
    for (let x = 0; x < PUFF_SIZE; x++) {
      const px = ((x + 0.5) / PUFF_SIZE) * 2 - 1;
      const py = ((y + 0.5) / PUFF_SIZE) * 2 - 1;
      const inside = 1 - px * px - py * py;
      if (inside <= 0) {
        continue;
      }
      let billow = 0;
      for (const [i, { cells, bulge }] of BILLOWS.entries()) {
        const bend = BILLOW_BEND * (i === 0 ? 1.6 : 1);
        const u =
          px +
          bend * (Math.sin(py * 4.3 + puff * 2.1 + i) + 0.5 * Math.sin(py * 11 + px * 4 + puff));
        const v =
          py +
          bend *
            (Math.sin(px * 5.1 + puff * 3.7 + i * 2) +
              0.5 * Math.sin(px * 9.5 - py * 5 + puff * 2));
        billow += bulge * roundCells((u * cells) / 2, (v * cells) / 2, puff * 31 + i * 7);
      }
      const body = inside * 1.3 + (billow - 0.72) * BILLOW_RAGGED;
      if (body > 0) {
        high[y * PUFF_SIZE + x] = Math.min(1, inside * 1.6) ** 0.5 * body * 0.72;
      }
    }
  }
  return blurred(blurred(high, 1), 1);
}

/** Round domes packed side by side, about 1 at the crown of each and 0 in the clefts between. */
function roundCells(u: number, v: number, seed: number): number {
  const i = Math.floor(u);
  const j = Math.floor(v);
  let nearest = 2;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      let h =
        (Math.imul(i + dx + 64, 374761393) + Math.imul(j + dy + 64, 668265263) + seed * 97) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      h ^= h >>> 16;
      const x = i + dx + (h & 1023) / 1023 - u;
      const y = j + dy + ((h >>> 10) & 1023) / 1023 - v;
      nearest = Math.min(nearest, x * x + y * y);
    }
  }
  return Math.max(0, 1 - nearest);
}

/** A box blur `reach` texels either way, along both axes. */
function blurred(from: Float32Array, reach: number): Float32Array {
  let source = from;
  for (const step of [1, PUFF_SIZE]) {
    const out = new Float32Array(from.length);
    const across = step === 1 ? PUFF_SIZE : 1;
    for (let line = 0; line < PUFF_SIZE; line++) {
      const start = line * across;
      let sum = 0;
      for (let k = -reach; k < PUFF_SIZE + reach; k++) {
        const enters = k + reach;
        const leaves = k - reach - 1;
        sum += enters < PUFF_SIZE && enters >= 0 ? (source[start + enters * step] as number) : 0;
        sum -= leaves >= 0 && leaves < PUFF_SIZE ? (source[start + leaves * step] as number) : 0;
        if (k >= 0 && k < PUFF_SIZE) {
          out[start + k * step] = sum / (2 * reach + 1);
        }
      }
    }
    source = out;
  }
  return source;
}

const LUMA: Readonly<Rgb> = [0.3, 0.55, 0.15];

export const PUFF_GLSL = `
/**
 * Premultiplied light of a point of a puff facing \`n\`, \`high\` thick, \`open\` clear of the clefts; \`burn\` 1
 * if it is fire, \`away\` the way it flew out of the burst.
 */
vec4 puffAt(vec2 n, float high, float open, float f, float burn, vec3 hue, vec2 away) {
  float gone = smoothstep(${glslFloat(PUFF_LOOK.eatenFrom)}, 1.0, f);
  float body = high * 1.1 + (open - 0.5) * min(1.0, high * 5.0) * ${glslFloat(PUFF_LOOK.torn)};
  float edge = gone * 1.02;
  float cold = smoothstep(0.0, 0.3, hue.b - hue.r);
  float cover = smoothstep(edge, edge + mix(${glslFloat(PUFF_LOOK.crisp)}, ${glslFloat(PUFF_LOOK.wispy)}, gone), body)
    * (1.0 - gone * gone * gone) * mix(1.0, mix(${glslFloat(PUFF_LOOK.thin)}, ${glslFloat(PUFF_LOOK.thinMist)}, cold), smoothstep(0.1, 0.6, f));
  vec3 up = vec3(n, sqrt(max(0.0, 1.0 - dot(n, n))));
  float lit = clamp(dot(up, ${glslVec3(KEY_LIGHT)}) * 0.9 + 0.12 + 0.2 * dot(away, ${glslVec3(KEY_LIGHT)}.xy), 0.0, 1.0) * mix(1.0, open, ${glslFloat(PUFF_LOOK.cleft)});
  float left = max(0.0, 1.0 - f / ${glslFloat(PUFF_LOOK.outBy)});
  // Its thick heart and its clefts stay hot longest, and the flank turned back to the heart of the burst.
  float hot = burn * ${glslFloat(PUFF_LOOK.heat)} * left * left * (${glslFloat(PUFF_LOOK.crown)} + ${glslFloat(PUFF_LOOK.deep)} * (1.0 - open) * (1.0 - open) - 0.4 * dot(n, away)) * mix(${glslFloat(PUFF_LOOK.rim)}, 1.15, smoothstep(0.1, 0.85, high));
  float grey = dot(hue, ${glslVec3(LUMA)});
  float soot = mix(1.0, ${glslFloat(PUFF_LOOK.soot)}, smoothstep(0.0, 0.6, f));
  vec3 smoke = mix(hue * soot, mix(vec3(grey), hue, mix(${glslFloat(PUFF_LOOK.ashTint)}, 1.0, cold)) * mix(${glslFloat(PUFF_LOOK.ash)}, ${glslFloat(PUFF_LOOK.mist)}, cold) + 0.03, burn) * mix(mix(${glslFloat(PUFF_LOOK.dustFar)}, ${glslFloat(PUFF_LOOK.far)}, burn), ${glslFloat(PUFF_LOOK.key)}, lit);
  // The burst lights the side of the smoke turned back to it, deeper red as it dies.
  float glows = max(0.0, 1.0 - f / ${glslFloat(PUFF_LOOK.glowBy)});
  smoke += burn * ${glslFloat(PUFF_LOOK.glow)} * glows * glows * hue * mix(hue, vec3(1.0), 0.25) * clamp(0.18 - dot(n, away), 0.0, 1.0);
  vec3 fire = mix(mix(hue * hue, hue, ${glslFloat(PUFF_LOOK.ember)}) * 0.85, hue * ${glslFloat(PUFF_LOOK.flame)}, smoothstep(0.25, 0.8, hot));
  float white = smoothstep(0.7, 1.6, hot);
  fire = mix(fire, mix(hue, vec3(1.0, 0.95, 0.84), 0.75) * ${glslFloat(PUFF_LOOK.white)}, pow(vec3(white), 1.0 + max(vec3(0.0), 1.0 - hue) * ${glslFloat(PUFF_LOOK.whitens)}));
  // The hotter it is, the less it needs the key: a white heart lights itself.
  return vec4(mix(smoke, fire * mix(0.4 + 0.9 * lit, 1.0, white), smoothstep(0.1, 0.45, hot)), 1.0) * cover;
}`;

function ramp(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** `puffAt` in TypeScript, for a puff that flew no way at all: writes the light, not premultiplied, and returns the cover. */
function puffAt(
  nx: number,
  ny: number,
  high: number,
  open: number,
  f: number,
  burn: number,
  hue: Readonly<Rgb>,
  out: Rgb
): number {
  const L = PUFF_LOOK;
  const gone = ramp(L.eatenFrom, 1, f);
  const edge = gone * 1.02;
  const soft = L.crisp + (L.wispy - L.crisp) * gone;
  const body = high * 1.1 + (open - 0.5) * Math.min(1, high * 5) * L.torn;
  const cold = ramp(0, 0.3, hue[2] - hue[0]);
  const thin = L.thin + (L.thinMist - L.thin) * cold;
  const cover =
    ramp(edge, edge + soft, body) * (1 - gone ** 3) * (1 + (thin - 1) * ramp(0.1, 0.6, f));
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  const toward = nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1] + nz * KEY_LIGHT[2];
  const lit = Math.min(1, Math.max(0, toward * 0.9 + 0.12)) * (1 + (open - 1) * L.cleft);
  const left = Math.max(0, 1 - f / L.outBy);
  const hot =
    burn *
    L.heat *
    left *
    left *
    (L.crown + L.deep * (1 - open) ** 2) *
    (L.rim + (1.15 - L.rim) * ramp(0.1, 0.85, high));
  const grey = hue[0] * LUMA[0] + hue[1] * LUMA[1] + hue[2] * LUMA[2];
  const soot = 1 + (L.soot - 1) * ramp(0, 0.6, f);
  const ashTint = L.ashTint + (1 - L.ashTint) * cold;
  const ashLight = L.ash + (L.mist - L.ash) * cold;
  const far = burn ? L.far : L.dustFar;
  const flaming = ramp(0.25, 0.8, hot);
  const white = ramp(0.7, 1.6, hot);
  const burning = ramp(0.1, 0.45, hot);
  // It flew no way, so all of it takes the burst's light alike.
  const glows = burn * L.glow * Math.max(0, 1 - f / L.glowBy) ** 2 * 0.18;
  for (const c of [0, 1, 2] as const) {
    const ash = (grey + (hue[c] - grey) * ashTint) * ashLight + 0.03;
    const smoke =
      (hue[c] * soot * (1 - burn) + ash * burn) * (far + (L.key - far) * lit) +
      glows * hue[c] * (hue[c] * 0.75 + 0.25);
    const deep = hue[c] * (hue[c] + (1 - hue[c]) * L.ember) * 0.85;
    const flame = deep + (hue[c] * L.flame - deep) * flaming;
    const heart = (hue[c] * 0.25 + (c === 0 ? 1 : c === 1 ? 0.95 : 0.84) * 0.75) * L.white;
    const whitened = white ** (1 + Math.max(0, 1 - hue[c]) * L.whitens);
    const shade = 0.4 + 0.9 * lit;
    const fire = (flame + (heart - flame) * whitened) * (shade + (1 - shade) * white);
    out[c] = smoke + (fire - smoke) * burning;
  }
  return cover;
}

/** Texels a side of a painted puff, and the steps of its life it is painted at. */
export const PUFF_PICTURE = 64;
export const PUFF_STAGES = 12;

/** Paints one puff of the tile at stage `stage` of its life into RGBA8 `pixels`, `PUFF_PICTURE` a side. */
export function paintPuffPicture(
  pixels: Uint8ClampedArray,
  puff: number,
  stage: number,
  burn: 0 | 1,
  hue: Readonly<Rgb>
): void {
  const from = puffTile();
  const width = PUFF_SIZE * PUFF_ACROSS;
  const step = PUFF_SIZE / PUFF_PICTURE;
  const left = (puff % PUFF_ACROSS) * PUFF_SIZE;
  const top = Math.floor(puff / PUFF_ACROSS) * PUFF_SIZE;
  const light: Rgb = [0, 0, 0];
  for (let y = 0; y < PUFF_PICTURE; y++) {
    for (let x = 0; x < PUFF_PICTURE; x++) {
      const o =
        ((top + Math.floor((y + 0.5) * step)) * width + left + Math.floor((x + 0.5) * step)) * 4;
      const at = (channel: number) => (from[o + channel] as number) / 255;
      const f = (stage + 0.5) / PUFF_STAGES;
      const cover = puffAt(at(0) * 2 - 1, at(1) * 2 - 1, at(2), at(3), f, burn, hue, light);
      const k = (y * PUFF_PICTURE + x) * 4;
      pixels[k] = light[0] * 255;
      pixels[k + 1] = light[1] * 255;
      pixels[k + 2] = light[2] * 255;
      pixels[k + 3] = cover * 255;
    }
  }
}
