/**
 * The fireballs broken metal and rubble go up in: two blasts simulated offline and filmed from
 * straight above (`scripts/effects/fireballs.py`), played back as one body of fire. The film holds
 * no color, only how open to the light, how hot and how deep the smoke is, and how much more light
 * reaches it from the right than the left and from below than above, so a blast can be turned or
 * mirrored and still be lit from the top left. `FIREBALL_GLSL` and `paintFireball` are twins: they
 * color such a point from white through yellow and orange to grey-brown smoke, and eat old smoke
 * from its thin edges inward.
 *
 * Every frame is filmed at its own reach, so a growing blast fills it and neighboring frames blend.
 */

import layout from './fireballs/fireballs.json' with { type: 'json' };
import type { Picture } from './pictures';
import { glslFloat, glslVec2, glslVec3, KEY_LIGHT, type Rgb } from './shading';

const { frames: FRAMES, size: SIZE, across: ACROSS, pace: PACE, reach: REACH } = layout;
const BLASTS = REACH.length;
/** Rows of whole frames each of the two whole planes takes, and texels from one blast to the next. */
const DOWN = Math.ceil(FRAMES / ACROSS);
const BLOCK = DOWN * SIZE * 2 + (Math.ceil((FRAMES * 3) / (ACROSS * 2)) * SIZE) / 2;
export const FIREBALL_FILM: Picture = {
  name: 'The film of fireballs',
  // A URL, not an import: the Wiki's media generator loads this module in Node, which cannot import a picture.
  url: new URL('./fireballs/fireballs.webp', import.meta.url),
  width: ACROSS * SIZE,
  height: BLOCK * BLASTS,
};

const LOOK = {
  /** The light of each step of heat. Red is only the thin band where fire meets smoke. */
  fire: [
    [0, [0, 0, 0]],
    [0.14, [0.3, 0.04, 0.008]],
    [0.28, [1.05, 0.21, 0.02]],
    [0.48, [1.6, 0.45, 0.05]],
    [0.7, [2.1, 1.15, 0.25]],
    [1, [2.8, 2.5, 1.9]],
  ],
  /**
   * It is one soft bright flame until `youth` of its life, hotter by `fed`; by `smothered` smoke has closed
   * over it from outside in, a front `front` radii deep.
   */
  youth: [0.2, 0.4],
  fed: 0.08,
  smothered: [0.24, 0.86],
  front: 0.75,
  /** The heat that hides the smoke, young and old: between them smoke glows with the fire under it. */
  burns: [0.06, 0.4],
  oldBurns: [0.26, 0.85],
  under: [1.5, 0.42, 0.06],
  /** How far heat is spread, in shares of the film's width, young and old: no cell of it is sharper than the smoke. */
  soft: [0.008, 0.05],
  /** How bright a flame in the dark and one in the light is. */
  flame: [0.5, 1.2],
  /** The green of a rock's own fire that leaves `fire` as it is. */
  green: 0.32,
  /** Smoke on its dark side and its lit one, and how fast it goes from one to the other. */
  smoke: [
    [0.03, 0.02, 0.024],
    [0.6, 0.49, 0.45],
  ],
  shading: 1.25,
  /** How hard the light slants across the billows. */
  slant: 0.9,
  /** How much depth of fire and smoke is solid: a thin edge of either is soft, never a cut outline. */
  solid: 0.7,
  /** When it starts to go, how deep into it that eats, and how ragged its billows make the edge. */
  goesFrom: 0.16,
  eats: 0.9,
  torn: 1.1,
} as const;

/** Which blast a particle's `seed` plays, which way it is turned (radians) and whether it is mirrored. */
function fireballCast(seed: number): { blast: number; turn: number; mirrored: boolean } {
  return {
    blast: Math.floor(((seed * 13) % 1) * BLASTS),
    turn: seed * Math.PI * 2,
    mirrored: (seed * 29) % 1 > 0.5,
  };
}

/** Frame a blast shows `f` of the way through its life; the share of the next one is its fraction. */
function fireballFrame(f: number): number {
  return Math.min(FRAMES - 1.001, Math.max(0, FRAMES * f ** PACE - 0.5));
}

function reachAt(blast: number, frame: number): number {
  const reach = REACH[blast] as readonly number[];
  const at = Math.floor(frame);
  const from = reach[at] as number;
  return from + ((reach[at + 1] as number) - from) * (frame - at);
}

const key = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
/** The way to the key light along the plane. */
const KEY_WAY = [KEY_LIGHT[0] / key, KEY_LIGHT[1] / key] as const;

export const FIREBALL_VERTEX_GLSL = `
const float FIREBALL_REACH[${FRAMES * BLASTS}] = float[](${REACH.flat().map(glslFloat).join(', ')});
/** The blast a seed plays, its turn, its mirroring (1 or -1). */
vec3 fireballCast(float seed) {
  return vec3(floor(fract(seed * 13.0) * ${glslFloat(BLASTS)}), seed * 6.2831853, fract(seed * 29.0) > 0.5 ? -1.0 : 1.0);
}
/** The first of the two frames that show at \`f\`, the share of the second, and how far each reaches. */
vec4 fireballFrame(float blast, float f) {
  float at = clamp(${glslFloat(FRAMES)} * pow(f, ${glslFloat(PACE)}) - 0.5, 0.0, ${glslFloat(FRAMES - 1.001)});
  int row = int(blast) * ${FRAMES} + int(at);
  return vec4(floor(at), fract(at), FIREBALL_REACH[row], FIREBALL_REACH[row + 1]);
}`;

export const FIREBALL_GLSL = `
uniform sampler2D u_fireballs;
/** How far its heat is spread \`f\` of the way through its life. */
float fireballSoft(float f) {
  return mix(${glslFloat(LOOK.soft[0])}, ${glslFloat(LOOK.soft[1])}, smoothstep(${glslFloat(LOOK.youth[0])}, ${glslFloat(LOOK.youth[1])}, f));
}
/** Light, heat (spread \`soft\` wide), depth of smoke and slant (right, below) of one filmed frame at \`p\`, -1 to 1 across it. */
void fireballTexel(float blast, float frame, vec2 p, float soft, out vec3 body, out vec2 slant) {
  const vec2 sheet = vec2(${glslFloat(FIREBALL_FILM.width)}, ${glslFloat(FIREBALL_FILM.height)});
  const float size = ${glslFloat(SIZE)};
  vec2 inside = clamp(p * 0.5 + 0.5, 1.0 / size, 1.0 - 1.0 / size);
  vec2 at = inside * size + vec2(mod(frame, ${glslFloat(ACROSS)}), floor(frame / ${glslFloat(ACROSS)})) * size;
  at.y += blast * ${glslFloat(BLOCK)};
  body.x = texture(u_fireballs, at / sheet).r;
  body.y = 0.0;
  for (int i = 0; i < 5; i++) {
    vec2 aside = i == 0 ? vec2(0.0) : vec2(i < 3 ? 1.0 : -1.0, i == 1 || i == 3 ? 1.0 : -1.0) * soft;
    vec2 near = clamp(inside + aside, 1.0 / size, 1.0 - 1.0 / size) - inside;
    body.y += texture(u_fireballs, (at + near * size + vec2(0.0, ${glslFloat(DOWN * SIZE)})) / sheet).r * 0.2;
  }
  vec3 small;
  for (int i = 0; i < 3; i++) {
    float cell = frame * 3.0 + float(i);
    vec2 half_ = inside * size * 0.5 + vec2(mod(cell, ${glslFloat(ACROSS * 2)}), floor(cell / ${glslFloat(ACROSS * 2)})) * size * 0.5;
    half_.y += blast * ${glslFloat(BLOCK)} + ${glslFloat(DOWN * SIZE * 2)};
    small[i] = texture(u_fireballs, half_ / sheet).r;
  }
  body.z = small.x;
  slant = small.yz * 2.0 - 1.0;
}
/** Premultiplied light of a point \`r\` radii out, lit \`open\`, \`heat\` hot, \`depth\` deep; \`slant\` turned into the world. */
vec4 fireballAt(vec3 body, vec2 slant, float r, float f, vec3 hue) {
  float old = smoothstep(${glslFloat(LOOK.youth[0])}, ${glslFloat(LOOK.youth[1])}, f);
  float edge = (1.0 + ${glslFloat(LOOK.front)}) * (1.0 - smoothstep(${glslFloat(LOOK.smothered[0])}, ${glslFloat(LOOK.smothered[1])}, f));
  body.y = min(1.0, body.y + ${glslFloat(LOOK.fed)} * (1.0 - old) * smoothstep(0.1, 0.4, body.y)) * (1.0 - smoothstep(edge - ${glslFloat(LOOK.front)}, edge, r));
  float lit = clamp(body.x * (1.0 + ${glslFloat(LOOK.slant)} * dot(slant, ${glslVec2(KEY_WAY)})), 0.0, 1.0);
  float gone = smoothstep(${glslFloat(LOOK.goesFrom)}, 1.0, f);
  float left = body.z - gone * (${glslFloat(LOOK.eats)} + ${glslFloat(LOOK.torn)} * (0.5 - body.x));
  float cover = smoothstep(0.0, ${glslFloat(LOOK.solid)} + 0.5 * gone, left);
  vec3 flame = ${glslVec3(LOOK.fire[0][1])};
  ${LOOK.fire
    .slice(1)
    .map(([to, light], i) => {
      const from = LOOK.fire[i]?.[0] ?? 0;
      return `flame = mix(flame, ${glslVec3(light)}, clamp((body.y - ${glslFloat(from)}) / ${glslFloat(to - from)}, 0.0, 1.0));`;
    })
    .join('\n  ')}
  flame.g *= mix(sqrt(hue.g / ${glslFloat(LOOK.green)}), 1.0, body.y);
  vec3 smoke = mix(${glslVec3(LOOK.smoke[0])}, ${glslVec3(LOOK.smoke[1])}, pow(lit, ${glslFloat(LOOK.shading)}));
  smoke += ${glslVec3(LOOK.under)} * body.y * old * (0.35 + 0.65 * lit);
  float burns = smoothstep(mix(${glslFloat(LOOK.burns[0])}, ${glslFloat(LOOK.oldBurns[0])}, old), mix(${glslFloat(LOOK.burns[1])}, ${glslFloat(LOOK.oldBurns[1])}, old), body.y);
  return vec4(mix(smoke, flame * mix(${glslFloat(LOOK.flame[0])}, ${glslFloat(LOOK.flame[1])}, lit), burns) * cover, cover);
}`;

function ramp(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** `fireballAt` in TypeScript: writes the light, not premultiplied, and returns the cover. */
function fireballAt(
  open: number,
  spread: number,
  depth: number,
  slant: number,
  r: number,
  f: number,
  hue: Readonly<Rgb>,
  out: Rgb
): number {
  const old = ramp(LOOK.youth[0], LOOK.youth[1], f);
  const edge = (1 + LOOK.front) * (1 - ramp(LOOK.smothered[0], LOOK.smothered[1], f));
  const heat =
    Math.min(1, spread + LOOK.fed * (1 - old) * ramp(0.1, 0.4, spread)) *
    (1 - ramp(edge - LOOK.front, edge, r));
  const lit = Math.min(1, Math.max(0, open * (1 + LOOK.slant * slant)));
  const gone = ramp(LOOK.goesFrom, 1, f);
  const left = depth - gone * (LOOK.eats + LOOK.torn * (0.5 - open));
  const cover = ramp(0, LOOK.solid + 0.5 * gone, left);
  const burns = ramp(
    LOOK.burns[0] + (LOOK.oldBurns[0] - LOOK.burns[0]) * old,
    LOOK.burns[1] + (LOOK.oldBurns[1] - LOOK.burns[1]) * old,
    heat
  );
  const under = heat * old * (0.35 + 0.65 * lit);
  const bright = LOOK.flame[0] + (LOOK.flame[1] - LOOK.flame[0]) * lit;
  const shade = lit ** LOOK.shading;
  const green = Math.sqrt(hue[1] / LOOK.green);
  for (const c of [0, 1, 2] as const) {
    let flame: number = LOOK.fire[0][1][c];
    let from: number = LOOK.fire[0][0];
    for (const [to, light] of LOOK.fire) {
      if (to > from) {
        flame += (light[c] - flame) * Math.min(1, Math.max(0, (heat - from) / (to - from)));
      }
      from = to;
    }
    if (c === 1) {
      flame *= green + (1 - green) * heat;
    }
    const smoke =
      LOOK.smoke[0][c] + (LOOK.smoke[1][c] - LOOK.smoke[0][c]) * shade + LOOK.under[c] * under;
    out[c] = smoke + (flame * bright - smoke) * burns;
  }
  return cover;
}

/** Texels a side of a painted frame, and how many ways a blast is turned for the 2D twin. */
export const FIREBALL_PICTURE = 112;
const TURNS = 12;
const CORNERS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/** What the 2D twin paints of a blast now: which picture, how far it reaches, and how it lies. */
interface FireballPose {
  key: string;
  blast: number;
  frame: number;
  f: number;
  turn: number;
  mirrored: boolean;
  reach: number;
}

export function fireballPose(seed: number, f: number): FireballPose {
  const { blast, turn, mirrored } = fireballCast(seed);
  const frame = Math.round(fireballFrame(f));
  const step = Math.round((turn / (Math.PI * 2)) * TURNS) % TURNS;
  return {
    key: `${blast} ${frame} ${step} ${mirrored}`,
    blast,
    frame,
    f,
    turn: (step / TURNS) * Math.PI * 2,
    mirrored,
    reach: reachAt(blast, Math.min(frame, FRAMES - 1.001)),
  };
}

/**
 * Paints the frame `pose` names into RGBA8 `pixels`, `FIREBALL_PICTURE` a side, mirrored but not turned: the
 * light falls where it will once the picture is turned. `scratch` must be able to hold a frame,
 * `film` is the sheet (`FIREBALL_FILM`).
 */
export function paintFireball(
  film: CanvasImageSource,
  pixels: Uint8ClampedArray,
  scratch: CanvasRenderingContext2D,
  { blast, frame, f, turn, mirrored }: FireballPose,
  hue: Readonly<Rgb>
): void {
  const side = FIREBALL_PICTURE;
  const plane = (left: number, top: number, size: number) => {
    scratch.globalCompositeOperation = 'copy';
    scratch.drawImage(film, left, top + blast * BLOCK, size, size, 0, 0, side, side);
    return scratch.getImageData(0, 0, side, side).data;
  };
  const x = (frame % ACROSS) * SIZE;
  const y = Math.floor(frame / ACROSS) * SIZE;
  const small = (part: number) => {
    const cell = frame * 3 + part;
    const column = cell % (ACROSS * 2);
    const row = Math.floor(cell / (ACROSS * 2));
    return plane((column * SIZE) / 2, DOWN * SIZE * 2 + (row * SIZE) / 2, SIZE / 2);
  };
  const planes = [plane(x, y, SIZE), plane(x, y + DOWN * SIZE, SIZE), small(0), small(1), small(2)];
  const hot = planes[1] as Uint8ClampedArray;
  const soft = LOOK.soft[0] + (LOOK.soft[1] - LOOK.soft[0]) * ramp(LOOK.youth[0], LOOK.youth[1], f);
  const step = Math.round(soft * side);
  // The key light as the film sees it, before the turn and the mirror.
  const kx = (KEY_WAY[0] * Math.cos(turn) + KEY_WAY[1] * Math.sin(turn)) * (mirrored ? -1 : 1);
  const ky = KEY_WAY[1] * Math.cos(turn) - KEY_WAY[0] * Math.sin(turn);
  const light: Rgb = [0, 0, 0];
  for (let i = 0; i < side * side * 4; i += 4) {
    const [open, , depth, right, below] = planes.map((data) => (data[i] as number) / 255) as [
      number,
      number,
      number,
      number,
      number,
    ];
    const slant = (right * 2 - 1) * kx + (below * 2 - 1) * ky;
    const column = (i / 4) % side;
    const row = Math.floor(i / 4 / side);
    let heat = hot[i] as number;
    for (const [dx, dy] of CORNERS) {
      const px = Math.min(side - 1, Math.max(0, column + dx * step));
      const py = Math.min(side - 1, Math.max(0, row + dy * step));
      heat += hot[(py * side + px) * 4] as number;
    }
    heat /= 255 * (1 + CORNERS.length);
    const r = Math.hypot(column / side - 0.5, row / side - 0.5) * 2;
    const to = mirrored ? i + (side - 1 - 2 * column) * 4 : i;
    pixels[to + 3] = 255 * fireballAt(open, heat, depth, slant, r, f, hue, light);
    pixels[to] = light[0] * 255;
    pixels[to + 1] = light[1] * 255;
    pixels[to + 2] = light[2] * 255;
  }
}
