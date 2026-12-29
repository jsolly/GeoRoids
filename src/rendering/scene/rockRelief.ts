/**
 * The broken skin of stone and metal: relief carved offline (`scripts/effects/rock_relief.py`) and laid
 * flat on every face of a rock, in body axes, so it rolls with it. Gold is beaten, dented and torn into
 * plates; rubble is split into ledges and flakes. One repeating tile each holds the slope of the skin
 * across and along the face, how deep a point lies below what is round it, and the tone of the flake it
 * is on. Detail comes at three sizes, so a rock has something to show from 60 pixels across to 400.
 * The WebGL2 rock shader tilts every pixel by it (`rockSkin`); the Canvas 2D twin lays the light and
 * dark of its ledges over each facet (`skinShades`). Until the picture lands, rocks show plain faces.
 */

import { type Picture, unpackPicture } from './pictures';
import layout from './relief/relief.json' with { type: 'json' };
import { ROCK_MINERAL } from './rockMinerals';
import { glslFloat, type Rgb } from './shading';

const { size: SIZE, steep: STEEP } = layout;
/** The tiles in the order the picture holds them. */
const TILES = [ROCK_MINERAL.metal, ROCK_MINERAL.rubble] as const;
export const RELIEF = { size: SIZE, layers: TILES.length, levels: Math.log2(SIZE) + 1 } as const;
/** A skin with nothing carved in it: one texel a tile. */
export const FLAT_RELIEF = new Uint8Array(TILES.flatMap(() => [128, 128, 128, 128]));

export const RELIEF_PICTURE: Picture = {
  name: 'The relief of rocks',
  // A URL, not an import: the Wiki's media generator loads this module in Node, which cannot import a picture.
  url: new URL('./relief/relief.webp', import.meta.url),
  width: SIZE * 2 * TILES.length,
  height: SIZE * 2,
};

/** The four grey planes of every tile, packed as the channels of one texture layer each. */
export async function unpackRelief(file: Blob): Promise<Uint8Array> {
  const picture = await unpackPicture(RELIEF_PICTURE, file);
  const { width, height } = RELIEF_PICTURE;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('No 2D canvas to unpack the relief of rocks on');
  }
  context.drawImage(picture, 0, 0);
  picture.close();
  const grey = context.getImageData(0, 0, width, height).data;
  const texels = new Uint8Array(SIZE * SIZE * 4 * TILES.length);
  let at = 0;
  for (let tile = 0; tile < TILES.length; tile++) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        for (let plane = 0; plane < 4; plane++) {
          const px = (tile * 2 + (plane & 1)) * SIZE + x;
          const py = (plane >> 1) * SIZE + y;
          texels[at++] = grey[(py * width + px) * 4] as number;
        }
      }
    }
  }
  return texels;
}

/** Radii one tile covers: a bigger rock is broken into more pieces, not bigger ones. */
const SPAN = { at: 1.7, base: 0.62, per: 75, least: 0.72, most: 1.9 } as const;

/** Whether a mineral has a carved skin: every one that is not clear. */
export function hasSkin(mineral: number): boolean {
  return mineral !== ROCK_MINERAL.ice && mineral !== ROCK_MINERAL.crystal;
}

/** The tile a mineral with a skin wears: gold's own, and stone for every other. */
export function skinTile(mineral: number): 0 | 1 {
  return mineral === ROCK_MINERAL.metal ? 0 : 1;
}

/** Radii one tile covers on a rock `size` world units in radius. */
export function skinSpan(size: number): number {
  return SPAN.at / Math.min(SPAN.most, Math.max(SPAN.least, SPAN.base + size / SPAN.per));
}

/**
 * How the Canvas 2D twin shows the skin: its cuts dark and its proud edges in the light of the mineral,
 * halved over and over for rocks that are smaller on the screen. One set per tile, or none yet.
 */
export type SkinShades = readonly HTMLCanvasElement[];
const SHADES = { cut: 1.5, proud: 1.7, tone: 0.55, sizes: 4 } as const;

export function skinShades(
  texels: Uint8Array,
  light: (tile: number) => Readonly<Rgb>
): SkinShades[] {
  return TILES.map((_, tile) => {
    const shown = light(tile).map((c) => Math.round(Math.min(1, c) * 255));
    const base = surface(SIZE);
    const image = base.context.createImageData(SIZE, SIZE);
    for (let i = 0; i < SIZE * SIZE; i++) {
      const at = (tile * SIZE * SIZE + i) * 4;
      const slope = (texels[at] as number) + (texels[at + 1] as number) - 256;
      const deep = ((texels[at + 2] as number) - 128) / 128;
      const tone = ((texels[at + 3] as number) - 128) / 255;
      // Its slopes lean a little toward the light, so a ledge has a bright side and a dark one.
      const value =
        tone * SHADES.tone - slope / 420 - deep * (deep > 0 ? SHADES.cut : SHADES.proud);
      for (const c of [0, 1, 2] as const) {
        image.data[i * 4 + c] = value > 0 ? (shown[c] as number) : 0;
      }
      image.data[i * 4 + 3] = Math.min(0.85, Math.abs(value)) * 255;
    }
    base.context.putImageData(image, 0, 0);
    const shades = [base.canvas];
    for (let k = 1; k < SHADES.sizes; k++) {
      const half = surface(SIZE >> k);
      half.context.drawImage(shades[k - 1] as HTMLCanvasElement, 0, 0, SIZE >> k, SIZE >> k);
      shades.push(half.canvas);
    }
    return shades;
  });
}

function surface(size: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('No 2D canvas to paint the skin of rocks on');
  }
  return { canvas, context };
}

export const ROCK_SKIN_GLSL = `
uniform highp sampler2DArray u_relief;
struct RockSkin {
  vec2 slope; // up, across the face and along it
  float deep; // under 0 on a proud edge, over 0 in a cut
  float tone; // 0..1, of the flake it is on
};
float rockSkinSpan(float size) {
  return ${glslFloat(SPAN.at)} / clamp(${glslFloat(SPAN.base)} + size / ${glslFloat(SPAN.per)}, ${glslFloat(SPAN.least)}, ${glslFloat(SPAN.most)});
}
// The skin at \`q\` radii across a face that shows \`facing\` of itself to the eye.
RockSkin rockSkin(int m, vec2 q, float span, float sizePx, float facing) {
  float lod = log2(${glslFloat(SIZE)} / (span * sizePx * pow(max(facing, 0.06), 0.8)));
  vec4 texel = textureLod(u_relief, vec3(q / span, m == ${ROCK_MINERAL.metal} ? 0.0 : 1.0), max(lod, 0.0));
  vec2 coded = clamp(texel.xy * 2.0 - 1.0, -0.985, 0.985);
  return RockSkin(0.5 * log((1.0 + coded) / (1.0 - coded)) * ${glslFloat(STEEP)}, texel.z * 2.0 - 1.0, texel.w);
}`;
