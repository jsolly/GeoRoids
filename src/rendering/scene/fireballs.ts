/**
 * The fireballs broken metal and rubble go up in: two blasts simulated offline and filmed from
 * straight above (`scripts/effects/fireballs.py`), played back as one body of fire. The film holds
 * no color, only how open to the light, how hot and how deep the smoke is, and how much more light
 * reaches it from the right than the left and from below than above, so a blast can be turned or
 * mirrored and still be lit from the top left. `FIREBALL_GLSL` and `paintFireball` are twins: they
 * color such a point from white through the rock's fire to soot, and eat old smoke from its thin
 * edges inward.
 *
 * Every frame is filmed at its own reach, so a growing blast fills it and neighboring frames blend.
 */

import layout from './fireballs/fireballs.json' with { type: 'json' };
import { glslFloat, glslVec2, KEY_LIGHT, type Rgb } from './shading';

const { frames: FRAMES, size: SIZE, across: ACROSS, pace: PACE, reach: REACH } = layout;
const BLASTS = REACH.length;
/** Rows of whole frames each of the two whole planes takes, and texels from one blast to the next. */
const DOWN = Math.ceil(FRAMES / ACROSS);
const BLOCK = DOWN * SIZE * 2 + (Math.ceil((FRAMES * 3) / (ACROSS * 2)) * SIZE) / 2;
export const FIREBALL_SHEET = { width: ACROSS * SIZE, height: BLOCK * BLASTS } as const;

const LOOK = {
  /** Heat in a full texel, how much brighter the first instant burns and how fast that goes. */
  heat: 13,
  flash: 3.2,
  flashFor: 0.045,
  /** Strength of the flame, how much of the rock's own fire color each step of heat keeps, and its brightest. */
  flame: 1.5,
  tint: 2.1,
  brightest: 2.6,
  /** Soot: how bright it is, how much of the fire's color is in it, and its far side against its key side. */
  soot: 0.42,
  sootTint: 0.2,
  far: 0.07,
  key: 1.5,
  /** How hard the light slants across the billows, and how dark their clefts are. */
  slant: 0.95,
  cleft: 1.5,
  /** Smoke gathers in those clefts and dims the fire in them by this much, over this stretch of its life. */
  veil: 0.8,
  veiled: [0.03, 0.22],
  /** Fire inside lights the smoke over it. */
  inner: 0.5,
  /** How much depth of smoke is solid, and how solid old smoke stays. */
  solid: 0.24,
  thin: 0.8,
  /** When it starts to go, how deep into it that eats, and how ragged its billows make the edge. */
  goesFrom: 0.55,
  eats: 0.86,
  torn: 0.5,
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
/** Light, heat, depth of smoke and slant (right, below) of one filmed frame at \`p\`, -1 to 1 across it. */
void fireballTexel(float blast, float frame, vec2 p, out vec3 body, out vec2 slant) {
  const vec2 sheet = vec2(${glslFloat(FIREBALL_SHEET.width)}, ${glslFloat(FIREBALL_SHEET.height)});
  const float size = ${glslFloat(SIZE)};
  vec2 inside = clamp(p * 0.5 + 0.5, 1.0 / size, 1.0 - 1.0 / size);
  vec2 at = inside * size + vec2(mod(frame, ${glslFloat(ACROSS)}), floor(frame / ${glslFloat(ACROSS)})) * size;
  at.y += blast * ${glslFloat(BLOCK)};
  body.x = texture(u_fireballs, at / sheet).r;
  body.y = texture(u_fireballs, (at + vec2(0.0, ${glslFloat(DOWN * SIZE)})) / sheet).r;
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
/** Premultiplied light of a point lit \`open\`, \`heat\` hot, \`depth\` deep; \`slant\` turned into the world. */
vec4 fireballAt(vec3 body, vec2 slant, float f, vec3 hue) {
  float hot = body.y * body.y * ${glslFloat(LOOK.heat)} * (1.0 + ${glslFloat(LOOK.flash)} * exp(-f / ${glslFloat(LOOK.flashFor)}));
  float lit = clamp((pow(body.x, ${glslFloat(LOOK.cleft)}) + ${glslFloat(LOOK.slant)} * dot(slant, ${glslVec2(KEY_WAY)})), 0.0, 1.0);
  hot *= 1.0 - ${glslFloat(LOOK.veil)} * smoothstep(${glslFloat(LOOK.veiled[0])}, ${glslFloat(LOOK.veiled[1])}, f) * (1.0 - smoothstep(0.1, 0.7, lit));
  float gone = smoothstep(${glslFloat(LOOK.goesFrom)}, 1.0, f);
  float left = body.z - gone * (${glslFloat(LOOK.eats)} + ${glslFloat(LOOK.torn)} * (0.5 - body.x));
  float cover = smoothstep(0.0, ${glslFloat(LOOK.solid)} + 0.5 * gone, left) * mix(1.0, ${glslFloat(LOOK.thin)}, smoothstep(0.2, 0.7, f));
  vec3 flame = min(${glslFloat(LOOK.flame)} * pow(hue, vec3(0.42)) * pow(vec3(max(hot, 1e-4)), 1.0 + (1.0 - hue) * ${glslFloat(LOOK.tint)}), vec3(${glslFloat(LOOK.brightest)}));
  float grey = dot(hue, vec3(0.3, 0.55, 0.15));
  vec3 soot = (mix(vec3(grey), hue, ${glslFloat(LOOK.sootTint)}) + vec3(0.1, 0.1, 0.12)) * ${glslFloat(LOOK.soot)} * mix(${glslFloat(LOOK.far)}, ${glslFloat(LOOK.key)}, lit);
  soot += hue * hue * ${glslFloat(LOOK.inner)} * smoothstep(0.02, 0.5, hot) * (0.5 + 0.5 * lit);
  float burns = clamp(hot * 1.6, 0.0, 1.0);
  return vec4(mix(soot, flame * mix(0.55 + 0.6 * lit, 1.0, clamp(hot - 0.6, 0.0, 1.0)), burns) * cover, cover);
}`;

function ramp(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** `fireballAt` in TypeScript: writes the light, not premultiplied, and returns the cover. */
function fireballAt(
  open: number,
  heat: number,
  depth: number,
  slant: number,
  f: number,
  hue: Readonly<Rgb>,
  out: Rgb
): number {
  const lit = Math.min(1, Math.max(0, open ** LOOK.cleft + LOOK.slant * slant));
  const veil = LOOK.veil * ramp(LOOK.veiled[0], LOOK.veiled[1], f) * (1 - ramp(0.1, 0.7, lit));
  const hot =
    heat * heat * LOOK.heat * (1 + LOOK.flash * Math.exp(-f / LOOK.flashFor)) * (1 - veil);
  const gone = ramp(LOOK.goesFrom, 1, f);
  const left = depth - gone * (LOOK.eats + LOOK.torn * (0.5 - open));
  const cover = ramp(0, LOOK.solid + 0.5 * gone, left) * (1 + (LOOK.thin - 1) * ramp(0.2, 0.7, f));
  const grey = hue[0] * 0.3 + hue[1] * 0.55 + hue[2] * 0.15;
  const burns = Math.min(1, hot * 1.6);
  const white = Math.min(1, Math.max(0, hot - 0.6));
  const shade = 0.55 + 0.6 * lit;
  for (const c of [0, 1, 2] as const) {
    const flame = Math.min(
      LOOK.brightest,
      LOOK.flame * hue[c] ** 0.42 * Math.max(hot, 1e-4) ** (1 + (1 - hue[c]) * LOOK.tint)
    );
    const ash = grey + (hue[c] - grey) * LOOK.sootTint + (c === 2 ? 0.12 : 0.1);
    const soot =
      ash * LOOK.soot * (LOOK.far + (LOOK.key - LOOK.far) * lit) +
      hue[c] ** 2 * LOOK.inner * ramp(0.02, 0.5, hot) * (0.5 + 0.5 * lit);
    out[c] = soot + (flame * (shade + (1 - shade) * white) - soot) * burns;
  }
  return cover;
}

/** Texels a side of a painted frame, and how many ways a blast is turned for the 2D twin. */
export const FIREBALL_PICTURE = 112;
const TURNS = 12;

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
 * `film` is the sheet (`fireballFilm.ts`).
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
  // The key light as the film sees it, before the turn and the mirror.
  const kx = (KEY_WAY[0] * Math.cos(turn) + KEY_WAY[1] * Math.sin(turn)) * (mirrored ? -1 : 1);
  const ky = KEY_WAY[1] * Math.cos(turn) - KEY_WAY[0] * Math.sin(turn);
  const light: Rgb = [0, 0, 0];
  for (let i = 0; i < side * side * 4; i += 4) {
    const [open, heat, depth, right, below] = planes.map((data) => (data[i] as number) / 255) as [
      number,
      number,
      number,
      number,
      number,
    ];
    const slant = (right * 2 - 1) * kx + (below * 2 - 1) * ky;
    const column = (i / 4) % side;
    const to = mirrored ? i + (side - 1 - 2 * column) * 4 : i;
    pixels[to + 3] = 255 * fireballAt(open, heat, depth, slant, f, hue, light);
    pixels[to] = light[0] * 255;
    pixels[to + 1] = light[1] * 255;
    pixels[to + 2] = light[2] * 255;
  }
}
