/**
 * The title's landing pads up close: steel plates bolted down edge to edge, some rolled with a tread,
 * scuffed by skids and burnt where engines light. `DECK_GLSL` is the twin of `deckPlate`.
 */

import { glslFloat as g } from '../../scene/shading';
import { hash3, smooth, valueNoise } from './heroNoise';

/** All lengths are model units. */
const PLATES = {
  /** Grid cells to a plate's side. */
  cells: 2,
  seam: 0.007,
  bolt: { inset: 0.034, radius: 0.0105 },
  /** The tread's studs: how far apart, half their length and width, and the way they catch the light. */
  tread: { gap: 0.052, long: 0.0165, wide: 0.0055, lean: [0.0045, 0.0032] },
  /** Share of the plates that carry it. */
  treaded: 0.46,
  /** The burn lies under the bells of a ship standing on the pad. */
  burn: { at: -0.62, reach: 0.5 },
} as const;

/** What a point of the deck is: how bright its steel, how polished, and how burnt. */
export interface DeckPlate {
  readonly tone: number;
  readonly polish: number;
  readonly burnt: number;
}

/** 1 on a stud of the tread, which lie crosswise by turns. */
function stud(x: number, y: number, pixel: number): number {
  const { gap, long, wide } = PLATES.tread;
  const [i, j] = [Math.floor(x / gap), Math.floor(y / gap)];
  const [u, v] = [x - (i + 0.5) * gap, y - (j + 0.5) * gap];
  const turned = (i + j) & 1 ? 1 : -1;
  const along = (u + turned * v) * Math.SQRT1_2;
  const across = (v - turned * u) * Math.SQRT1_2;
  const off = Math.hypot(Math.max(0, Math.abs(along) - long), across);
  return 1 - smooth(wide - pixel * 0.7, wide + pixel * 0.7, off);
}

export function deckPlate(x: number, y: number, spacing: number, pixel: number): DeckPlate {
  const step = spacing * PLATES.cells;
  const [i, j] = [Math.floor(x / step), Math.floor(y / step)];
  const plate = hash3(i, j, 7);
  const inX = (0.5 - Math.abs(x / step - i - 0.5)) * step;
  const inY = (0.5 - Math.abs(y / step - j - 0.5)) * step;
  const edge = Math.min(inX, inY);
  const near = 1 - smooth(0.0035, 0.009, pixel);
  let tone = 0.86 + 0.28 * plate + 0.22 * (valueNoise(x * 3.1, y * 3.1, 5) - 0.5);
  let polish = 0.6 * (valueNoise(x * 4.3 + 7, y * 4.3, 13) - 0.5);
  const rolled = hash3(i, j, 19) < PLATES.treaded ? smooth(0.045, 0.06, edge) * near : 0;
  if (rolled > 0) {
    const [lx, ly] = PLATES.tread.lean;
    const top = stud(x, y, pixel);
    tone *= 1 + rolled * (0.3 * top + 0.75 * (top - stud(x + lx, y + ly, pixel)) - 0.08);
    polish += rolled * 0.5 * top;
  }
  // Skids drag long arcs over the plates, and feet wear their middles bright.
  const round = Math.hypot(x + 0.4, y - 0.7) * 6.5 + valueNoise(x * 1.7, y * 1.7, 23) * 2.4;
  const arc = 1 - smooth(0.012, 0.03 + pixel * 6, Math.abs(round - Math.floor(round) - 0.5));
  const dragged = arc * smooth(0.52, 0.72, valueNoise(x * 2.3, y * 2.3 + 9, Math.floor(round)));
  const worn = smooth(
    0.58,
    0.86,
    valueNoise(x * 7 + 31, y * 7, 3) * 0.7 + 0.3 * valueNoise(x * 41, y * 41, 8)
  );
  tone *= 1 + 0.55 * dragged * near + 0.4 * worn;
  polish += 0.5 * worn + 0.35 * dragged * near;
  const { inset, radius } = PLATES.bolt;
  const off = Math.hypot(inX - inset, inY - inset);
  const sunk = 1 - smooth(radius * 1.35, radius * 1.35 + pixel, off);
  const head = 1 - smooth(radius - pixel, radius, off);
  tone *= 1 - near * (0.7 * sunk - 1.15 * head);
  // A seam thinner than a pixel dims it by its share.
  const groove = PLATES.seam / (PLATES.seam + pixel);
  tone *= 1 - 0.85 * groove * (1 - smooth(PLATES.seam * 0.5, PLATES.seam + pixel, edge));
  const { at, reach } = PLATES.burn;
  const burnt =
    smooth(0.25, 0.75, valueNoise(x * 6 + 3, y * 6, 11)) *
    Math.exp(-((x - at) ** 2 + y * y) / reach ** 2);
  return { tone, polish, burnt };
}

const [LX, LY] = PLATES.tread.lean;
/** GLSL twin; needs `HERO_NOISE_GLSL` before it. Gives tone, polish and burn. */
export const DECK_GLSL = `
float stud(vec2 p, float pixel) {
  vec2 cell = floor(p / ${g(PLATES.tread.gap)});
  vec2 o = p - (cell + 0.5) * ${g(PLATES.tread.gap)};
  float turned = ((int(cell.x) + int(cell.y)) & 1) == 1 ? 1.0 : -1.0;
  float along = (o.x + turned * o.y) * 0.70710678;
  float across = (o.y - turned * o.x) * 0.70710678;
  float off = length(vec2(max(0.0, abs(along) - ${g(PLATES.tread.long)}), across));
  return 1.0 - smoothstep(${g(PLATES.tread.wide)} - pixel * 0.7, ${g(PLATES.tread.wide)} + pixel * 0.7, off);
}
vec3 deckPlate(vec2 p, float spacing, float pixel) {
  float step_ = spacing * ${g(PLATES.cells)};
  ivec2 cell = ivec2(floor(p / step_));
  vec2 in_ = (0.5 - abs(fract(p / step_) - 0.5)) * step_;
  float edge = min(in_.x, in_.y);
  float near = 1.0 - smoothstep(0.0035, 0.009, pixel);
  float tone = 0.86 + 0.28 * hash3(ivec3(cell, 7)) + 0.22 * (valueNoise(vec3(p * 3.1, 5.0)) - 0.5);
  float polish = 0.6 * (valueNoise(vec3(p.x * 4.3 + 7.0, p.y * 4.3, 13.0)) - 0.5);
  float rolled = hash3(ivec3(cell, 19)) < ${g(PLATES.treaded)} ? smoothstep(0.045, 0.06, edge) * near : 0.0;
  if (rolled > 0.0) {
    float top = stud(p, pixel);
    tone *= 1.0 + rolled * (0.3 * top + 0.75 * (top - stud(p + vec2(${g(LX)}, ${g(LY)}), pixel)) - 0.08);
    polish += rolled * 0.5 * top;
  }
  float round_ = length(p + vec2(0.4, -0.7)) * 6.5 + valueNoise(vec3(p * 1.7, 23.0)) * 2.4;
  float arc = 1.0 - smoothstep(0.012, 0.03 + pixel * 6.0, abs(fract(round_) - 0.5));
  float dragged = arc * smoothstep(0.52, 0.72, valueNoise(vec3(p.x * 2.3, p.y * 2.3 + 9.0, floor(round_))));
  float worn = smoothstep(0.58, 0.86, valueNoise(vec3(p.x * 7.0 + 31.0, p.y * 7.0, 3.0)) * 0.7 + 0.3 * valueNoise(vec3(p * 41.0, 8.0)));
  tone *= 1.0 + 0.55 * dragged * near + 0.4 * worn;
  polish += 0.5 * worn + 0.35 * dragged * near;
  float off = length(in_ - ${g(PLATES.bolt.inset)});
  float sunk = 1.0 - smoothstep(${g(PLATES.bolt.radius * 1.35)}, ${g(PLATES.bolt.radius * 1.35)} + pixel, off);
  float head = 1.0 - smoothstep(${g(PLATES.bolt.radius)} - pixel, ${g(PLATES.bolt.radius)}, off);
  tone *= 1.0 - near * (0.7 * sunk - 1.15 * head);
  tone *= 1.0 - 0.85 * ${g(PLATES.seam)} / (${g(PLATES.seam)} + pixel)
    * (1.0 - smoothstep(${g(PLATES.seam * 0.5)}, ${g(PLATES.seam)} + pixel, edge));
  vec2 from = p - vec2(${g(PLATES.burn.at)}, 0.0);
  float burnt = smoothstep(0.25, 0.75, valueNoise(vec3(p.x * 6.0 + 3.0, p.y * 6.0, 11.0)))
    * exp(-dot(from, from) / ${g(PLATES.burn.reach ** 2)});
  return vec3(tone, polish, burnt);
}
`;
