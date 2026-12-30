/**
 * WebGL2 menu stage: the title's hero ships, pads and foundry drawn by the
 * hangar's hero pass (art canon, "Menu stage in both backends") in one depth
 * buffer with the drifting rocks, over the belt's contour floor. Rocks are lit
 * by play's `ROCK_FACE_GLSL` and the floor ink by play's `FLOOR_LIGHT_GLSL`
 * under `FLOOR_INK_GLSL`, so this renderer and the Canvas 2D twin agree.
 */

import type { Coarser } from '../hangar/hero/coarser';
import { byTurns, caughtUp, linkProgram, made, programsLinked } from '../hangar/hero/glProgram';
import { HeroPass } from '../hangar/hero/heroPass';
import { CONTOUR_INK, FLOOR_LIGHT_GLSL } from '../scene/floorLook';
import { ROCK_FACE_GLSL } from '../scene/rockLight';
import { ROCK_LIGHT, ROCK_MINERAL_GLSL } from '../scene/rockMinerals';
import { glslFloat, SHADING_GLSL } from '../scene/shading';
import type { StageView } from './stageCamera';
import { FIRE_GLSL, FIRE_NOISE_SIZE, fireNoise, PLUME_BOX, type StageFire } from './stageFire';
import {
  FLOOR_INK,
  FLOOR_INK_FLOATS,
  FLOOR_INK_GLSL,
  GRID_COLOR,
  GRID_WEIGHTS,
  packInk,
  ROCK_BORDER,
  ROCK_HOLLOW,
  ROCK_ROUND,
  rockPixels,
  STAGE_RIM_GLSL,
  type StageFloor,
  type StageGrids,
  type StageLines,
} from './stageFloor';
import { FOUNDRY_HEAT } from './stageFoundry';
import { CORE_TONE, STAGE_FLOATS_PER_VERTEX, type StageMesh } from './stageGeometry';
import { type StageModels, type StageShips, setBody, shipBody, shipParts } from './stageModels';
import type { StageDecal, StageFrame, StageHero, StageRockKey, StageStreak } from './stageScene';
import { SHIMMER_GLSL, type StageShimmer } from './stageShimmer';
import { DOME, MOON, skyRays, stageSky } from './stageSky';
import { heroCamera, heroKey, heroModel, lampKey, toModel } from './stageSpace';
import { STONE_GLSL } from './stageStone';
import { CLOUD_TILE, cloudTile, type StageVeil, VEIL_GLSL } from './stageVeil';

const HEADER = `#version 300 es
precision highp float;
`;

/** Half a level of grain, or wide soft light would step across an eight bit canvas. */
const GRAIN = `
float grain() {
  return (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
}`;

const ROCK_VERTEX = `${HEADER}
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec4 a_info; // facet tone, way to the border, its burn, its hairline
layout(location = 3) in float a_reach;
uniform mat4 u_viewProjection;
uniform mat4 u_model;
uniform mat3 u_rotation;
uniform mat3 u_lightFrame;
uniform mat3 u_viewFrame;
flat out vec3 v_normal;
flat out vec3 v_body; // the same normal in the rock's own axes
flat out vec3 v_facing; // the same normal seen from the camera
flat out vec2 v_seam;
flat out float v_tone;
out vec2 v_border; // way to the border, reach from the rock's middle
out vec3 v_point;
void main() {
  gl_Position = u_viewProjection * (u_model * vec4(a_position, 1.0));
  v_normal = normalize(u_lightFrame * (u_rotation * a_normal));
  v_body = a_normal;
  v_facing = normalize(u_viewFrame * (u_rotation * a_normal));
  v_seam = a_info.zw;
  v_tone = a_info.x;
  v_border = vec2(a_info.y, a_reach);
  v_point = a_position;
}`;

/**
 * Stage rocks: play's facet light over the mineral's own broken surface (`STONE_GLSL`), rounded off
 * toward the rock's own outline, and play's seams burning along the borders, on solids that tumble in
 * depth.
 */
const ROCK_FRAGMENT = `${HEADER}
${SHADING_GLSL}
${ROCK_MINERAL_GLSL}
${ROCK_FACE_GLSL}
${STAGE_RIM_GLSL}
${STONE_GLSL}
uniform vec3 u_look; // core glow, mineral id, radius in device pixels
uniform float u_light;
uniform mat3 u_rotation;
uniform mat3 u_lightFrame;
flat in vec3 v_normal;
flat in vec3 v_body;
flat in vec3 v_facing;
flat in vec2 v_seam;
flat in float v_tone;
in vec2 v_border;
in vec3 v_point;
out vec4 outColor;
void main() {
  int m = int(u_look.y + 0.5);
  float px = v_border.x * u_look.z;
  mat3 lie = u_lightFrame * u_rotation;
  vec3 lit = stoneLight(v_point, v_body, lie, v_normal, normalize(lie * v_point), ${glslFloat(ROCK_ROUND)}, v_tone,
    stageRimEdge(v_facing.z), u_look.x, u_look.z, v_tone == ${glslFloat(CORE_TONE)}, m);
  // Hollows near the middle of the lump sit in its own shade.
  lit *= mix(${glslFloat(ROCK_HOLLOW)}, 1.0, smoothstep(0.55, 0.95, v_border.y));
  // A thin catch of light where two cut faces meet, and the seams that burn there.
  lit *= 1.0 + ${glslFloat(ROCK_BORDER)} * ROCK_BEVEL[m] * (1.0 - smoothstep(0.4, 1.5, px));
  float width = max(ROCK_VEIN_WIDTH[m] * u_look.z, 1.0);
  float core = 1.0 - smoothstep(width * 0.5 - 0.5, width * 0.5 + 0.7, px);
  float bloom = exp(-px / (width * ${glslFloat(ROCK_LIGHT.veinGlow * 0.5)})) * 0.4;
  lit += ROCK_VEIN_COLOR[m] * (v_seam.x * (1.25 * core + bloom) + v_seam.y * core * 0.6);
  lit *= u_light;
  outColor = vec4(tonemapShoulder(lit.r), tonemapShoulder(lit.g), tonemapShoulder(lit.b), 1.0);
}`;

/** Screen-space quads around projected segment ends; shared by lines and glows. */
const SEGMENT_QUAD = `
uniform mat4 u_viewProjection;
uniform vec2 u_viewport; // CSS pixels
bool segmentQuad(vec3 a, vec3 b, float reach, vec2 corner, out vec2 local, out float len, out float t) {
  vec4 ca = u_viewProjection * vec4(a, 1.0);
  vec4 cb = u_viewProjection * vec4(b, 1.0);
  if (ca.w <= 1.0 || cb.w <= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return false;
  }
  vec2 half_ = u_viewport * 0.5;
  vec2 sa = ca.xy / ca.w * half_;
  vec2 sb = cb.xy / cb.w * half_;
  vec2 d = sb - sa;
  len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  float along = mix(-reach, len + reach, corner.x);
  vec2 s = sa + dir * along + normal * corner.y * reach;
  t = len > 1e-4 ? clamp(along / len, 0.0, 1.0) : 0.0;
  vec4 c = mix(ca, cb, t);
  local = vec2(along, corner.y * reach);
  gl_Position = vec4(s / half_ * c.w, c.z, c.w);
  return true;
}`;

/** Pixel distance from a quad fragment to its segment's core. */
const SEGMENT_DISTANCE = `
float segmentDistance(vec2 local, float len) {
  float dx = max(max(-local.x, local.x - len), 0.0);
  return length(vec2(dx, local.y));
}`;

/**
 * Floor ink is lit at a segment's ends: its lines are cut far finer than any light on the floor,
 * and their quads lie over each other many deep toward the horizon.
 */
const LINE_VERTEX = `${HEADER}
${SEGMENT_QUAD}
${FLOOR_LIGHT_GLSL}
${FLOOR_INK_GLSL}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_segment;
layout(location = 2) in float i_index;      // grid: line weight (GRID_WEIGHTS)
layout(location = 3) in vec4 i_ink;        // floor: contour ink rgb, alpha
layout(location = 4) in vec2 i_inkWidth;   // floor: core half width, glow radius (CSS px)
uniform vec4 u_plane; // cos, sin, scale, height
uniform vec2 u_offset;
uniform float u_grid;      // 0 floor contours, 1 grid lines
out vec2 v_local;
flat out float v_length;
flat out float v_index;
out vec4 v_ink;
flat out vec2 v_inkWidth;
void main() {
  mat2 turn = mat2(u_plane.x, u_plane.y, -u_plane.y, u_plane.x);
  vec2 a = u_offset + turn * (i_segment.xy * u_plane.z);
  vec2 b = u_offset + turn * (i_segment.zw * u_plane.z);
  float len;
  float t;
  vec2 mid = (a + b) * 0.5;
  float depth = u_viewProjection[0].w * mid.x + u_viewProjection[1].w * mid.y + u_viewProjection[3].w;
  float close = min(1.0, ${glslFloat(FLOOR_INK.full)} / max(1.0, depth));
  vec2 width = vec2(max(${glslFloat(FLOOR_INK.finest)}, i_inkWidth.x * close), i_inkWidth.y * close);
  // No farther out than its own light shows.
  float reach = u_grid > 0.5 ? 2.0 : width.x + 1.0 + width.y * ${glslFloat(FLOOR_INK.glowReach)};
  if (segmentQuad(vec3(a, u_plane.w), vec3(b, u_plane.w), reach, a_corner, v_local, len, t)) {
    v_length = len;
    v_index = i_index;
    v_ink = i_ink;
    v_inkWidth = width;
    if (u_grid < 0.5 && all(lessThan(abs(gl_Position.xy), vec2(1.5 * gl_Position.w)))) {
      v_ink.a = floorInk(mix(a, b, t), v_ink.rgb, i_ink.a) * min(1.0, i_inkWidth.x * close / width.x);
    }
  }
}`;

const gridTable = (values: readonly number[]) =>
  `float[${values.length}](${values.map(glslFloat).join(', ')})`;

const LINE_FRAGMENT = `${HEADER}
const float gridAlpha[${GRID_WEIGHTS.length}] = ${gridTable(GRID_WEIGHTS.map((weight) => weight.alpha))};
const float gridHalfWidth[${GRID_WEIGHTS.length}] = ${gridTable(GRID_WEIGHTS.map((weight) => weight.halfWidth))};
${SEGMENT_DISTANCE}
in vec2 v_local;
flat in float v_length;
flat in float v_index;
in vec4 v_ink;
flat in vec2 v_inkWidth;
uniform float u_grid;      // 0 floor contours, 1 grid lines
uniform vec4 u_gridColor;  // rgb, alpha
out vec4 outColor;
void main() {
  float d = segmentDistance(v_local, v_length);
  vec3 color;
  float alpha;
  float halfWidth;
  float glowRadius = 1.0;
  float glowAlpha = 0.0;
  if (u_grid > 0.5) {
    color = u_gridColor.rgb;
    int weight = int(v_index + 0.5);
    alpha = u_gridColor.a * gridAlpha[weight];
    halfWidth = gridHalfWidth[weight];
  } else {
    color = v_ink.rgb;
    alpha = v_ink.a;
    halfWidth = v_inkWidth.x;
    if (v_inkWidth.y > 0.0) {
      glowRadius = v_inkWidth.y;
      glowAlpha = ${glslFloat(CONTOUR_INK.glowAlpha)};
    }
  }
  float core = 1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, d);
  float glow = exp(-(d * d) / (glowRadius * glowRadius)) * glowAlpha;
  float light = clamp((core + glow) * alpha, 0.0, 1.0);
  outColor = vec4(color * light, light);
}`;

const GLOW_VERTEX = `${HEADER}
${SEGMENT_QUAD}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_a; // x, y, z, world radius
layout(location = 2) in vec4 i_b; // x, y, z, intensity
layout(location = 3) in vec4 i_color; // rgb, how much of what is behind it hides
uniform float u_focal;
out vec2 v_local;
flat out float v_length;
flat out float v_radius;
flat out vec4 v_color;
void main() {
  vec4 ca = u_viewProjection * vec4(i_a.xyz, 1.0);
  vec4 cb = u_viewProjection * vec4(i_b.xyz, 1.0);
  float radius = i_a.w * u_focal / max(1.0, (ca.w + cb.w) * 0.5);
  float len;
  float t;
  if (segmentQuad(i_a.xyz, i_b.xyz, max(radius, 0.75) * 2.0, a_corner, v_local, len, t)) {
    v_length = len;
    // Never thinner than a pixel can carry, or a fast spark breaks into dots: it dims instead.
    v_radius = max(radius, 0.75);
    v_color = vec4(i_color.rgb * i_b.w * sqrt(radius / v_radius), i_color.a);
  }
}`;

const GLOW_FRAGMENT = `${HEADER}
in vec2 v_local;
flat in float v_length;
flat in float v_radius;
flat in vec4 v_color;
out vec4 outColor;
${SEGMENT_DISTANCE}
${GRAIN}
void main() {
  float q = segmentDistance(v_local, v_length) / max(v_radius, 1e-3);
  // A lens disc is flat, a little brighter at its soft edge; every other glow falls off softly.
  float falloff = v_color.a < 0.0 ? (1.0 - smoothstep(0.78, 1.0, q)) * (0.7 + 0.3 * smoothstep(0.4, 0.85, q)) : exp(-2.2 * q * q);
  outColor = vec4(v_color.rgb, max(v_color.a, 0.0)) * falloff + vec4(vec3(grain() * smoothstep(0.0, 0.02, falloff)), 0.0);
}`;

const FIRE_VERTEX = `${HEADER}
${SEGMENT_QUAD}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_a; // the bell or the puff's middle, world radius
layout(location = 2) in vec4 i_b; // the plume's tip or where a puff's light is, how raw it burns
layout(location = 3) in vec4 i_look; // heat, seed, seconds, ground height
layout(location = 4) in vec4 i_lit; // light on the smoke, how much it hides; -1 for a plume
uniform float u_focal;
uniform float u_climb; // world height a unit up the screen climbs
out vec2 v_local;
flat out float v_length;
flat out float v_radius;
flat out vec4 v_look;
flat out vec4 v_lit;
flat out vec2 v_rise;
flat out vec2 v_toward;
/** A plume in true perspective, so one that blows at the lens widens toward it: \`v_local\` in bell radii. */
void jet() {
  vec4 ca = u_viewProjection * vec4(i_a.xyz, 1.0);
  vec4 cb = u_viewProjection * vec4(i_b.xyz, 1.0);
  if (ca.w <= 1.0 || cb.w <= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 half_ = u_viewport * 0.5;
  vec2 d = (cb.xy / cb.w - ca.xy / ca.w) * half_;
  float px = length(d);
  vec2 dir = px > 1e-4 ? d / px : vec2(1.0, 0.0);
  float along = distance(i_a.xyz, i_b.xyz) / i_a.w;
  float x = mix(${glslFloat(-PLUME_BOX.before)}, along, a_corner.x);
  float y = a_corner.y * ${glslFloat(PLUME_BOX.across)};
  vec4 c = mix(ca, cb, x / along);
  c.xy += vec2(-dir.y, dir.x) * y * i_a.w * u_focal / half_;
  gl_Position = c;
  v_local = vec2(x, y);
  v_length = along;
  v_radius = 1.0;
}
void main() {
  v_look = vec4(i_look.xyz, i_b.w);
  v_lit = i_lit;
  if (i_lit.a < 0.0) {
    jet();
    return;
  }
  vec4 middle = u_viewProjection * vec4(i_a.xyz, 1.0);
  float t;
  v_radius = i_a.w * u_focal / max(1.0, middle.w);
  v_rise = vec2((i_a.z - i_look.w) / i_a.w, u_climb);
  vec4 light = u_viewProjection * vec4(i_b.xyz, 1.0);
  vec2 way = (light.xy / max(1.0, light.w) - middle.xy / max(1.0, middle.w)) * u_viewport;
  v_toward = way / max(length(way), i_a.w * u_focal / max(1.0, middle.w));
  segmentQuad(i_a.xyz, i_a.xyz, v_radius * 1.55, a_corner, v_local, v_length, t);
}`;

const FIRE_FRAGMENT = `${HEADER}
in vec2 v_local;
flat in float v_length;
flat in float v_radius;
flat in vec4 v_look;
flat in vec4 v_lit;
flat in vec2 v_rise;
flat in vec2 v_toward;
out vec4 outColor;
${FIRE_GLSL}
${GRAIN}
void main() {
  outColor = v_lit.a < 0.0 ? plume(v_local, v_length, v_radius, v_look)
    : puff(v_local, v_radius, v_look, v_lit, v_toward, v_rise);
  outColor.rgb += grain() * smoothstep(0.0, 0.02, outColor.r + outColor.g);
}`;

const DECAL_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner;
uniform mat4 u_viewProjection;
uniform vec4 u_decal; // x, y, z, reach
out vec2 v_offset;
void main() {
  v_offset = (a_corner * 2.0 - 1.0) * u_decal.w;
  gl_Position = u_viewProjection * vec4(u_decal.xy + v_offset, u_decal.z, 1.0);
}`;

const DECAL_FRAGMENT = `${HEADER}
in vec2 v_offset;
uniform vec2 u_shape; // ring radius, width
uniform vec4 u_color; // rgb, intensity
out vec4 outColor;
${GRAIN}
void main() {
  float q = (length(v_offset) - u_shape.x) / u_shape.y;
  float falloff = exp(-2.0 * q * q);
  outColor = vec4(u_color.rgb * u_color.a * falloff + grain() * smoothstep(0.0, 0.02, falloff), 0.0);
}`;

const SKY_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner;
uniform vec4 u_box; // CSS pixels: left, top, width, height
uniform vec2 u_viewport;
out vec2 v_pixel;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_corner.x, a_corner.y * 0.5 + 0.5);
  v_pixel = u_box.xy + v_uv * u_box.zw;
  vec2 clip = v_pixel / u_viewport * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

const DOME_FRAGMENT = `${HEADER}
uniform sampler2D u_picture;
uniform mat3 u_rays; // a pixel's sight line: origin, across, down
uniform float u_light;
in vec2 v_pixel;
out vec4 outColor;
${GRAIN}
void main() {
  vec3 ray = normalize(u_rays * vec3(1.0, v_pixel));
  vec2 at = vec2(atan(ray.y, ray.x) / 6.28318530718, acos(clamp(ray.z, -1.0, 1.0)) / 3.14159265359);
  vec3 color = textureLod(u_picture, at, 0.0).rgb * ${glslFloat(DOME.gain)} * u_light;
  outColor = vec4(color + grain(), 1.0);
}`;

const MOON_FRAGMENT = `${HEADER}
uniform sampler2D u_picture;
uniform float u_light;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec4 color = texture(u_picture, v_uv);
  outColor = vec4(color.rgb * color.a * u_light, color.a);
}`;

const VEIL_FRAGMENT = `${HEADER}
${VEIL_GLSL}
in vec2 v_pixel;
uniform vec2 u_viewport;
uniform float u_lens; // 1 for what goes by over the ship, 0 for the banks under it
out vec4 outColor;
void main() {
  vec2 at = (v_pixel - u_viewport * 0.5) / max(u_viewport.x, u_viewport.y);
  outColor = u_lens > 0.5 ? lensAt(at) : veilAt(at);
}`;

const SHIMMER_FRAGMENT = `${HEADER}
${SHIMMER_GLSL}
uniform sampler2D u_picture; // the box as it is drawn so far, bottom row first
uniform vec4 u_box;
uniform vec2 u_look; // strength, seconds
in vec2 v_uv;
out vec4 outColor;
void main() {
  float slide = shimmerAt(v_uv, u_look.y) * u_look.x * u_box.w / u_box.z;
  outColor = texture(u_picture, vec2(v_uv.x + slide, 1.0 - v_uv.y));
}`;

interface MeshBuffers {
  readonly vao: WebGLVertexArrayObject;
  readonly buffer: WebGLBuffer;
  readonly count: number;
}

interface LineBuffers {
  readonly vao: WebGLVertexArrayObject;
  readonly buffers: readonly WebGLBuffer[];
  readonly count: number;
}

const QUAD = Float32Array.of(0, -1, 1, -1, 0, 1, 1, 1);
const GLOW_FLOATS = 12;
const MAX_GLOWS = 768;
const FIRE_FLOATS = 16;
const MAX_FIRES = 128;
/** One fire and one cloud to build their pipelines with, wherever they are (`warmLaunch`). */
const WARM_FIRE: StageFire = {
  kind: 'plume',
  a: [0, 0, 0],
  b: [0, 0, 1],
  radius: 1,
  heat: 1,
  seed: 0,
  time: 0,
  raw: 1,
};
/**
 * The same lens, but what it draws tests as `wakeAhead` nearer: the light in a bell is flat, and a
 * lens that looks into the bell would see its walls cut that light off along a line.
 */
function broughtForward(lens: Float32Array, { wake, wakeAhead }: StageFrame): Float32Array {
  const m = (k: number) => lens[k] as number;
  const [x, y, z] = wake[0]?.a ?? [0, 0, 0];
  const depth = m(3) * x + m(7) * y + m(11) * z + m(15);
  // Depth on screen is `far + near / depth` for any perspective.
  const far = (m(2) * m(3) + m(6) * m(7) + m(10) * m(11)) / (m(3) ** 2 + m(7) ** 2 + m(11) ** 2);
  const out = Float32Array.from(lens);
  out[14] = m(14) + ((m(14) - far * m(15)) * wakeAhead) / Math.max(wakeAhead, depth);
  return out;
}

const WARM_SHIMMER: StageShimmer = { x: 0, y: 0, width: 1, height: 1, strength: 0, time: 0 };
const WARM_VEIL: StageVeil = {
  closed: 1,
  parted: 0,
  along: [0, 1],
  ship: [0, 0, 0.1],
  eye: [0, 0, 1],
  rays: [
    [0, 0, -1],
    [1, 0, 0],
    [0, 1, 0],
  ],
  fire: [0, 0],
  lens: { strength: 1, heading: [1, 0], over: [0, 0], flown: 0, smear: [0, 0, 0, 0], size: 0.1 },
};
/** The pads are polished by years of boots: the ship stands on its own image, clear at its feet. */
const PAD_MIRROR = { share: 0.62, fade: 1.9 } as const;
/** The key light's shadow box round a hull, in hull radii. */
const SHADOW_REACH = 1.3;

/**
 * Every program the stage draws with, handed to the browser to build beside the page. They need
 * nothing of what they draw, so `titleStage.ts` asks for them while a worker still makes that.
 */
export function stagePrograms(gl: WebGL2RenderingContext) {
  return {
    pass: new HeroPass(gl),
    rock: linkProgram(gl, ROCK_VERTEX, ROCK_FRAGMENT, [
      'u_viewProjection',
      'u_model',
      'u_rotation',
      'u_lightFrame',
      'u_viewFrame',
      'u_look',
      'u_light',
    ]),
    line: linkProgram(gl, LINE_VERTEX, LINE_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_plane',
      'u_offset',
      'u_ink',
      'u_lights',
      'u_lightCount',
      'u_grid',
      'u_gridColor',
    ]),
    glow: linkProgram(gl, GLOW_VERTEX, GLOW_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_focal',
    ]),
    fire: linkProgram(gl, FIRE_VERTEX, FIRE_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_focal',
      'u_climb',
      'u_noise',
    ]),
    decal: linkProgram(gl, DECAL_VERTEX, DECAL_FRAGMENT, [
      'u_viewProjection',
      'u_decal',
      'u_shape',
      'u_color',
    ]),
    dome: linkProgram(gl, SKY_VERTEX, DOME_FRAGMENT, [
      'u_box',
      'u_viewport',
      'u_picture',
      'u_rays',
      'u_light',
    ]),
    moon: linkProgram(gl, SKY_VERTEX, MOON_FRAGMENT, [
      'u_box',
      'u_viewport',
      'u_picture',
      'u_light',
    ]),
    veil: linkProgram(gl, SKY_VERTEX, VEIL_FRAGMENT, [
      'u_box',
      'u_viewport',
      'u_veil',
      'u_lens',
      'u_wind',
      'u_over',
      'u_smear',
      'u_rock',
      'u_along',
      'u_ship',
      'u_eye',
      'u_rays',
      'u_fire',
      'u_cloud',
    ]),
    shimmer: linkProgram(gl, SKY_VERTEX, SHIMMER_FRAGMENT, [
      'u_box',
      'u_viewport',
      'u_picture',
      'u_look',
    ]),
  };
}

type StagePrograms = ReturnType<typeof stagePrograms>;

export function releasePrograms(gl: WebGL2RenderingContext, { pass, ...own }: StagePrograms): void {
  pass.dispose();
  for (const { program } of Object.values(own)) {
    gl.deleteProgram(program);
  }
}

/** What draws WebGL2 with the processor, by the name it gives itself. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/iu;

function drawsInSoftware(gl: WebGL2RenderingContext): boolean {
  const named = gl.getExtension('WEBGL_debug_renderer_info');
  return SOFTWARE.test(String(gl.getParameter(named?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)));
}

export class GlStageRenderer {
  readonly corner = 'bottom left';
  readonly launchScale = 1;
  /** Drawn by the processor, where one picture can take seconds. */
  readonly still: boolean;
  private readonly pass: HeroPass;
  private readonly rock: StagePrograms['rock'];
  private readonly line: StagePrograms['line'];
  private readonly glow: StagePrograms['glow'];
  private readonly fire: StagePrograms['fire'];
  private readonly decal: StagePrograms['decal'];
  private readonly dome: StagePrograms['dome'];
  private readonly moon: StagePrograms['moon'];
  private readonly veil: StagePrograms['veil'];
  private readonly shimmer: StagePrograms['shimmer'];
  private readonly domeMap: WebGLTexture;
  private readonly moonMap: WebGLTexture;
  private readonly noiseMap: WebGLTexture;
  private readonly cloudMap: WebGLTexture;
  /** The part of the picture the hot air bends, and its size in pixels. */
  private readonly airMap: WebGLTexture;
  private airSize: readonly [number, number] = [1, 1];
  private readonly rocks: ReadonlyMap<StageRockKey, MeshBuffers>;
  private readonly floor: LineBuffers;
  private readonly grids: ReadonlyMap<keyof StageGrids, LineBuffers>;
  private readonly quad: WebGLBuffer;
  private readonly glowVao: WebGLVertexArrayObject;
  private readonly glowBuffer: WebGLBuffer;
  private readonly glowData = new Float32Array(MAX_GLOWS * GLOW_FLOATS);
  private readonly fireVao: WebGLVertexArrayObject;
  private readonly fireBuffer: WebGLBuffer;
  private readonly fireData = new Float32Array(MAX_FIRES * FIRE_FLOATS);
  private readonly decalVao: WebGLVertexArrayObject;
  private readonly inkData = new Float32Array(12);
  private warm = false;
  private readonly starData: Float32Array;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private models: StageModels,
    floor: StageFloor,
    grids: StageGrids,
    stars: readonly StageStreak[],
    private readonly programs: StagePrograms = stagePrograms(gl)
  ) {
    this.still = drawsInSoftware(gl);
    this.pass = programs.pass;
    this.rock = programs.rock;
    this.line = programs.line;
    this.glow = programs.glow;
    this.fire = programs.fire;
    this.decal = programs.decal;
    this.dome = programs.dome;
    this.moon = programs.moon;
    this.veil = programs.veil;
    this.shimmer = programs.shimmer;
    const sky = stageSky();
    this.domeMap = this.picture(DOME.width, DOME.height, gl.RGB8, gl.RGB, sky.dome, gl.REPEAT);
    this.moonMap = this.picture(
      MOON.size,
      MOON.size,
      gl.RGBA8,
      gl.RGBA,
      new Uint8Array(sky.moon.buffer),
      gl.CLAMP_TO_EDGE
    );
    this.noiseMap = this.picture(
      FIRE_NOISE_SIZE,
      FIRE_NOISE_SIZE,
      gl.RG8,
      gl.RG,
      fireNoise(),
      gl.REPEAT,
      gl.REPEAT
    );
    this.cloudMap = this.picture(
      CLOUD_TILE,
      CLOUD_TILE,
      gl.RG8,
      gl.RG,
      cloudTile(),
      gl.REPEAT,
      gl.REPEAT
    );
    this.airMap = this.picture(1, 1, gl.RGBA8, gl.RGBA, new Uint8Array(4), gl.CLAMP_TO_EDGE);
    this.quad = this.buffer(QUAD);
    this.rocks = new Map(
      (Object.entries(models.rocks) as [StageRockKey, StageMesh][]).map(([key, mesh]) => [
        key,
        this.uploadMesh(mesh),
      ])
    );
    this.floor = this.uploadFloor(floor);
    this.grids = new Map(
      (['deck', 'scout', 'hauler'] as const).map((key) => [key, this.uploadLines(grids[key])])
    );

    this.glowBuffer = this.buffer(this.glowData, gl.DYNAMIC_DRAW);
    this.glowVao = this.instances(this.glowBuffer, GLOW_FLOATS / 4);
    this.fireBuffer = this.buffer(this.fireData, gl.DYNAMIC_DRAW);
    this.fireVao = this.instances(this.fireBuffer, FIRE_FLOATS / 4);
    this.decalVao = this.vertexArray();
    this.bindQuad(0);
    gl.bindVertexArray(null);

    this.starData = new Float32Array(stars.length * GLOW_FLOATS);
    for (const [index, star] of stars.entries()) {
      this.packGlow(this.starData, index, star);
    }
  }

  /**
   * Gives way a frame at a time until `draw` can paint without holding the page. The browser builds
   * the programs beside the page, but every question about one waits in the graphics card's queue,
   * behind other tabs too: they are asked once they are done.
   */
  *ready(): Generator<false, void> {
    const { gl } = this;
    while (!programsLinked(gl)) {
      yield false;
    }
    yield* caughtUp(gl);
    const { pass, ...own } = this.programs;
    yield* byTurns([...Object.values(own), ...pass.programs()], ({ program }) =>
      gl.useProgram(program)
    );
    const { ships, pads, foundry } = this.models;
    yield* this.pass.sendAhead([
      ...[ships.scout, ships.hauler].flatMap((ship) =>
        (['near', 'far'] as const).map((from) => ({
          parts: shipParts(ship, from),
          whole: ship.whole,
        }))
      ),
      { parts: [pads.scout, pads.hauler, foundry], whole: null },
    ]);
    yield* caughtUp(gl);
  }

  private buffer(data: Float32Array, usage: number = this.gl.STATIC_DRAW): WebGLBuffer {
    const gl = this.gl;
    const buffer = made(gl.createBuffer());
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return buffer;
  }

  private picture(
    width: number,
    height: number,
    store: number,
    format: number,
    data: Uint8Array,
    around: number,
    down: number = this.gl.CLAMP_TO_EDGE
  ): WebGLTexture {
    const gl = this.gl;
    const texture = made(gl.createTexture());
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, store, width, height, 0, format, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, around);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, down);
    return texture;
  }

  private vertexArray(): WebGLVertexArrayObject {
    const vao = made(this.gl.createVertexArray());
    this.gl.bindVertexArray(vao);
    return vao;
  }

  /** Quads drawn once per row of `rows` vec4s in `buffer`, at locations 1 on. */
  private instances(buffer: WebGLBuffer, rows: number): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = this.vertexArray();
    this.bindQuad(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (let row = 0; row < rows; row++) {
      gl.enableVertexAttribArray(row + 1);
      gl.vertexAttribPointer(row + 1, 4, gl.FLOAT, false, rows * 16, row * 16);
      gl.vertexAttribDivisor(row + 1, 1);
    }
    return vao;
  }

  private bindQuad(location: number): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
  }

  /** Swap both hulls for newly fitted ones. */
  setShips(ships: StageShips): void {
    this.models = { ...this.models, ships };
    const { pads, foundry } = this.models;
    this.pass.keepOnly(
      [
        ...[ships.scout, ships.hauler].flatMap((ship) => [
          ...shipParts(ship, 'near'),
          ...shipParts(ship, 'far'),
        ]),
        pads.scout,
        pads.hauler,
        foundry,
      ],
      [ships.scout.whole, ships.hauler.whole]
    );
  }

  private uploadMesh(mesh: StageMesh): MeshBuffers {
    const gl = this.gl;
    const vao = this.vertexArray();
    const buffer = this.buffer(mesh.vertices);
    const stride = STAGE_FLOATS_PER_VERTEX * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 40);
    gl.bindVertexArray(null);
    return { vao, buffer, count: mesh.count };
  }

  private uploadLines(lines: StageLines): LineBuffers {
    const gl = this.gl;
    const vao = this.vertexArray();
    this.bindQuad(0);
    const segments = this.buffer(lines.segments);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    const index = this.buffer(Float32Array.from(lines.index));
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    return { vao, buffers: [segments, index], count: lines.index.length };
  }

  private uploadFloor(floor: StageFloor): LineBuffers {
    const gl = this.gl;
    const vao = this.vertexArray();
    this.bindQuad(0);
    const segments = this.buffer(floor.segments);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    const ink = this.buffer(floor.ink);
    const stride = FLOOR_INK_FLOATS * 4;
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(4, 1);
    gl.bindVertexArray(null);
    return { vao, buffers: [segments, ink], count: floor.segments.length / 4 };
  }

  private packGlow(target: Float32Array, index: number, glow: StageStreak): void {
    const o = index * GLOW_FLOATS;
    target[o] = glow.a[0];
    target[o + 1] = glow.a[1];
    target[o + 2] = glow.a[2];
    target[o + 3] = glow.radius;
    target[o + 4] = glow.b[0];
    target[o + 5] = glow.b[1];
    target[o + 6] = glow.b[2];
    target[o + 7] = glow.intensity;
    target[o + 8] = glow.color[0];
    target[o + 9] = glow.color[1];
    target[o + 10] = glow.color[2];
    target[o + 11] = glow.disc === true ? -1 : (glow.cover ?? 0);
  }

  draw(frame: StageFrame, dpr: number): void {
    const gl = this.gl;
    const { view } = frame;
    const width = Math.round(view.width * dpr);
    const height = Math.round(view.height * dpr);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    const chosen = frame.heroes.find((hero) => hero.leads);
    if (chosen) {
      const { toShade } = heroCamera(view, frame.light, chosen.place, dpr);
      const light =
        chosen.shadow === 'lamp'
          ? lampKey(chosen.lamp.at, chosen.centre, SHADOW_REACH)
          : heroKey(toShade, chosen.centre, SHADOW_REACH);
      this.pass.castShadow(light, this.ship(chosen, 'far'));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    if (!this.warm) {
      this.warm = true;
      this.warmLaunch(frame);
    }
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const { veil } = frame;
    if (!frame.crossed) {
      this.drawStage(frame, dpr, chosen);
    }
    if (veil) {
      this.drawVeil(view, veil, false);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (chosen?.shown && (veil || frame.crossed)) {
      // The pilot's ship flies in front of the cloud, and of the play behind it.
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.drawBed(frame);
      this.drawShip(frame, chosen, dpr);
    } else if (chosen?.shown === false) {
      this.drawBed(frame);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    const { viewProjection } = view;
    const lens = frame.wakeAhead > 0 ? broughtForward(viewProjection, frame) : viewProjection;
    this.drawFires(frame, frame.wakeFires, lens);
    this.drawGlowList(frame, frame.wake, lens);
    if (veil) {
      this.drawVeil(view, veil, true);
    }
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  /**
   * The launch's fire and cloud are not on the menu, and a driver builds a program's pipeline at its
   * first draw: draw one pixel of each under the first picture, not in the middle of the ignition.
   */
  private warmLaunch(frame: StageFrame): void {
    const gl = this.gl;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    this.drawVeil(frame.view, WARM_VEIL, false);
    this.drawFires(frame, [WARM_FIRE]);
    this.drawShimmer(frame.view, WARM_SHIMMER, 1);
    gl.disable(gl.SCISSOR_TEST);
  }

  /** What the landing throws out from under the ship. */
  private drawBed(frame: StageFrame): void {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    this.drawFires(frame, frame.bedFires);
    this.drawGlowList(frame, frame.bed);
    gl.enable(gl.DEPTH_TEST);
  }

  /** Everything but the chosen ship's own light; the ship too, unless the veil comes between. */
  private drawStage(frame: StageFrame, dpr: number, chosen: StageHero | undefined): void {
    const gl = this.gl;
    const { view } = frame;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawSky(frame);
    this.drawGlows(frame, this.starData, this.starData.length / GLOW_FLOATS);
    this.drawGlowList(frame, frame.backdrop);
    gl.enable(gl.DEPTH_TEST);
    if (chosen) {
      this.drawPad(frame, chosen, dpr, true);
    }
    for (const hero of frame.heroes) {
      if (!hero.leads) {
        this.drawPad(frame, hero, dpr, false);
      }
    }
    this.drawFoundry(frame, dpr);
    this.drawRocks(frame, dpr);
    for (const hero of frame.heroes) {
      if (hero.shown && !(hero.leads && frame.veil)) {
        this.drawShip(frame, hero, dpr);
      }
    }
    // Lines, floor light and glows test against the models but leave depth alone.
    gl.depthMask(false);
    this.drawLines(frame);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.decal.program);
    gl.uniformMatrix4fv(this.decal.at.u_viewProjection, false, view.viewProjection);
    gl.bindVertexArray(this.decalVao);
    for (const item of frame.decals) {
      this.drawDecal(item);
    }
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawFires(frame, frame.fires);
    this.drawGlowList(frame, frame.streaks);
    if (frame.shimmer) {
      this.drawShimmer(view, frame.shimmer, dpr);
    }
    gl.depthMask(true);
  }

  /** Hot air over what is drawn so far. */
  private drawShimmer({ width, height }: StageView, air: StageShimmer, dpr: number): void {
    const gl = this.gl;
    const { program, at } = this.shimmer;
    const [wide, high] = [Math.round(air.width * dpr), Math.round(air.height * dpr)];
    const [left, low] = [Math.round(air.x * dpr), Math.round((height - air.y - air.height) * dpr)];
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.airMap);
    if (this.airSize[0] === wide && this.airSize[1] === high) {
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, left, low, wide, high);
    } else {
      gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, left, low, wide, high, 0);
      this.airSize = [wide, high];
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(program);
    gl.uniform2f(at.u_viewport, width, height);
    gl.uniform4f(at.u_box, left / dpr, height - (low + high) / dpr, wide / dpr, high / dpr);
    gl.uniform1i(at.u_picture, 0);
    gl.uniform2f(at.u_look, air.strength, air.time);
    gl.bindVertexArray(this.decalVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
  }

  private drawShip(frame: StageFrame, hero: StageHero, dpr: number): void {
    const camera = heroCamera(frame.view, frame.light, hero.place, dpr);
    const body = this.ship(hero, hero.leads ? 'near' : 'far');
    this.pass.layDepth(camera, body);
    this.pass.draw(camera, { ...hero, alpha: hero.opacity, unshadowed: !hero.leads }, body);
  }

  /** The nebula over the whole shot, and the moon in it. */
  private drawSky({ view, moon, ambient }: StageFrame): void {
    const gl = this.gl;
    gl.bindVertexArray(this.decalVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.domeMap);
    gl.useProgram(this.dome.program);
    gl.uniform1i(this.dome.at.u_picture, 0);
    gl.uniform1f(this.dome.at.u_light, ambient);
    gl.uniform2f(this.dome.at.u_viewport, view.width, view.height);
    gl.uniform4f(this.dome.at.u_box, 0, 0, view.width, view.height);
    gl.uniformMatrix3fv(this.dome.at.u_rays, false, Float32Array.from(skyRays(view).flat()));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (moon) {
      const half = moon.radius / MOON.disc;
      gl.bindTexture(gl.TEXTURE_2D, this.moonMap);
      gl.useProgram(this.moon.program);
      gl.uniform1i(this.moon.at.u_picture, 0);
      gl.uniform1f(this.moon.at.u_light, ambient);
      gl.uniform2f(this.moon.at.u_viewport, view.width, view.height);
      gl.uniform4f(this.moon.at.u_box, moon.x - half, moon.y - half, half * 2, half * 2);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  /** The cloud between the stage and play, over whichever is behind it; or, `near`, what goes by the lens. */
  private drawVeil({ width, height }: StageView, veil: StageVeil, near: boolean): void {
    const gl = this.gl;
    const { program, at } = this.veil;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    gl.uniform2f(at.u_viewport, width, height);
    gl.uniform4f(at.u_box, 0, 0, width, height);
    gl.uniform2f(at.u_veil, veil.closed, veil.parted);
    gl.uniform2f(at.u_along, ...veil.along);
    gl.uniform3f(at.u_ship, ...veil.ship);
    gl.uniform3f(at.u_eye, ...veil.eye);
    gl.uniformMatrix3fv(at.u_rays, false, Float32Array.from(veil.rays.flat()));
    gl.uniform2f(at.u_fire, ...veil.fire);
    gl.uniform1f(at.u_lens, near ? 1 : 0);
    const { heading, flown, strength, over, smear, size } = veil.lens;
    gl.uniform4f(at.u_wind, ...heading, flown, strength);
    gl.uniform2f(at.u_over, ...over);
    gl.uniform4f(at.u_smear, ...smear);
    gl.uniform1f(at.u_rock, size);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.cloudMap);
    gl.uniform1i(at.u_cloud, 0);
    gl.bindVertexArray(this.decalVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.DEPTH_TEST);
  }

  private ship(hero: StageHero, from: Coarser) {
    return shipBody(this.models.ships[hero.kit], hero.ship, hero, from);
  }

  /** A pad, and under the chosen ship its mirror image in the polished deck. */
  private drawPad(frame: StageFrame, hero: StageHero, dpr: number, mirrored: boolean): void {
    const gl = this.gl;
    const camera = heroCamera(frame.view, frame.light, hero.place, dpr);
    const pad = setBody(this.models.pads[hero.kit], hero.pad);
    const { whole } = this.models.ships[hero.kit];
    const show = {
      ...hero,
      mood: hero.padMood,
      alpha: 1,
      unshadowed: !hero.leads,
      standing: { grid: whole, toModel: toModel(hero.ship) },
    };
    if (hero.shown && !(hero.leads && frame.veil)) {
      // The deck under the ship is never seen: lay the ship's depth first, and light only the rest.
      this.pass.layDepth(camera, this.ship(hero, hero.leads ? 'near' : 'far'));
    }
    this.pass.layDepth(camera, pad);
    this.pass.draw(camera, show, pad);
    if (mirrored) {
      // The image lies below the deck: it needs a depth of its own, then the pad's comes back.
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const image = this.ship(hero, 'far');
      this.pass.layDepth(camera, image, true);
      this.pass.draw(camera, { ...hero, alpha: 1, mirror: PAD_MIRROR }, image);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.pass.layDepth(camera, pad);
    }
  }

  private drawFoundry(frame: StageFrame, dpr: number): void {
    const { place, mood, glow } = frame.foundry;
    const model = heroModel(place, {
      x: place.x,
      y: place.y,
      z: 0.3 * place.scale,
      // Fore along the hero space's own x.
      heading: -place.azimuth,
      roll: 0,
      pitch: 0,
      scale: place.scale,
    });
    const camera = heroCamera(frame.view, frame.light, place, dpr);
    const body = setBody(this.models.foundry, model);
    this.pass.layDepth(camera, body);
    this.pass.draw(
      camera,
      {
        identity: FOUNDRY_HEAT,
        glow,
        mood,
        deck: { spacing: 1, ringRadius: 0, ringStrength: 0 },
        alpha: 1,
        unshadowed: true,
      },
      body
    );
  }

  private drawRocks(frame: StageFrame, dpr: number): void {
    if (frame.rocks.length === 0) {
      return;
    }
    const gl = this.gl;
    const { program, at } = this.rock;
    gl.useProgram(program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, frame.view.viewProjection);
    gl.uniformMatrix3fv(at.u_lightFrame, false, frame.light);
    gl.uniformMatrix3fv(at.u_viewFrame, false, frame.view.lightFrame);
    for (const rock of frame.rocks) {
      const mesh = this.rocks.get(rock.mesh);
      if (mesh) {
        gl.uniformMatrix4fv(at.u_model, false, rock.model);
        gl.uniformMatrix3fv(at.u_rotation, false, rock.normal);
        gl.uniform3f(at.u_look, rock.glow, rock.mineral, rockPixels(frame.view, rock) * dpr);
        gl.uniform1f(at.u_light, frame.ambient * rock.light);
        gl.bindVertexArray(mesh.vao);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
      }
    }
  }

  private drawLines(frame: StageFrame): void {
    const gl = this.gl;
    const { view, ink } = frame;
    const { program, at } = this.line;
    gl.useProgram(program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, view.viewProjection);
    gl.uniform2f(at.u_viewport, view.width, view.height);
    gl.uniform4fv(at.u_ink, packInk(ink, this.inkData));
    gl.uniform4fv(at.u_lights, ink.lights);
    gl.uniform1i(at.u_lightCount, ink.lightCount);
    gl.uniform1f(at.u_grid, 0);
    gl.uniform4f(at.u_plane, 1, 0, 1, 0);
    gl.uniform2f(at.u_offset, frame.floor.x, frame.floor.y);
    gl.bindVertexArray(this.floor.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.floor.count);
    gl.uniform1f(at.u_grid, 1);
    for (const grid of frame.grids) {
      const lines = this.grids.get(grid.lines);
      if (lines && grid.alpha > 0.01) {
        gl.uniform4f(at.u_gridColor, ...GRID_COLOR, grid.alpha);
        gl.uniform4f(at.u_plane, Math.cos(grid.angle), Math.sin(grid.angle), grid.radius, grid.z);
        gl.uniform2f(at.u_offset, grid.x, grid.y);
        gl.bindVertexArray(lines.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lines.count);
      }
    }
  }

  private drawDecal(item: StageDecal): void {
    const gl = this.gl;
    const { at } = this.decal;
    gl.uniform4f(at.u_decal, item.x, item.y, item.z, item.ring + item.width * 1.8);
    gl.uniform2f(at.u_shape, item.ring, item.width);
    gl.uniform4f(at.u_color, ...item.color, item.intensity);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private drawFires(
    frame: StageFrame,
    fires: readonly StageFire[],
    lens: Float32Array = frame.view.viewProjection
  ): void {
    if (fires.length === 0) {
      return;
    }
    if (fires.length > MAX_FIRES) {
      throw new Error(`The stage burns at most ${MAX_FIRES} fires at once, not ${fires.length}`);
    }
    for (const [i, fire] of fires.entries()) {
      const o = i * FIRE_FLOATS;
      const puff = fire.kind === 'puff';
      this.fireData.set([...fire.a, fire.radius, ...(puff ? fire.from : fire.b)], o);
      this.fireData[o + 7] = puff ? 0 : fire.raw;
      this.fireData.set(
        [puff ? 0 : fire.heat, fire.seed, fire.time, puff ? fire.ground : 0],
        o + 8
      );
      this.fireData.set(puff ? [...fire.lit, fire.cover] : [0, 0, 0, -1], o + 12);
    }
    const gl = this.gl;
    const { view } = frame;
    const { program, at } = this.fire;
    gl.useProgram(program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, lens);
    gl.uniform2f(at.u_viewport, view.width, view.height);
    gl.uniform1f(at.u_focal, view.focalPx);
    // The light frame's screen down, read for its height.
    gl.uniform1f(at.u_climb, -(view.lightFrame[7] as number));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.noiseMap);
    gl.uniform1i(at.u_noise, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fireBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.fireData, 0, fires.length * FIRE_FLOATS);
    gl.bindVertexArray(this.fireVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, fires.length);
  }

  private drawGlowList(
    frame: StageFrame,
    glows: readonly StageStreak[],
    lens?: Float32Array
  ): void {
    if (glows.length > MAX_GLOWS) {
      throw new Error(`The stage draws at most ${MAX_GLOWS} glows at once, not ${glows.length}`);
    }
    for (const [i, glow] of glows.entries()) {
      this.packGlow(this.glowData, i, glow);
    }
    this.drawGlows(frame, this.glowData, glows.length, lens);
  }

  private drawGlows(
    frame: StageFrame,
    data: Float32Array,
    count: number,
    lens: Float32Array = frame.view.viewProjection
  ): void {
    if (count === 0) {
      return;
    }
    const gl = this.gl;
    const { program, at } = this.glow;
    gl.useProgram(program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, lens);
    gl.uniform2f(at.u_viewport, frame.view.width, frame.view.height);
    gl.uniform1f(at.u_focal, frame.view.focalPx);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * GLOW_FLOATS);
    gl.bindVertexArray(this.glowVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  dispose(): void {
    const gl = this.gl;
    releasePrograms(gl, this.programs);
    for (const mesh of this.rocks.values()) {
      gl.deleteBuffer(mesh.buffer);
      gl.deleteVertexArray(mesh.vao);
    }
    for (const lines of [this.floor, ...this.grids.values()]) {
      for (const buffer of lines.buffers) {
        gl.deleteBuffer(buffer);
      }
      gl.deleteVertexArray(lines.vao);
    }
    gl.deleteTexture(this.domeMap);
    gl.deleteTexture(this.moonMap);
    gl.deleteTexture(this.noiseMap);
    gl.deleteTexture(this.cloudMap);
    gl.deleteBuffer(this.quad);
    gl.deleteBuffer(this.glowBuffer);
    gl.deleteBuffer(this.fireBuffer);
    gl.deleteVertexArray(this.glowVao);
    gl.deleteVertexArray(this.fireVao);
    gl.deleteVertexArray(this.decalVao);
  }
}
