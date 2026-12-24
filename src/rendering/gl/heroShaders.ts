/**
 * WebGL2 programs for the crew's hulls (`heroHulls.ts`). Every one of them draws a flat square
 * over the hull and reads the hull's baked pictures in it; the light on them is `shipLight.ts`.
 */

import { BURST_LIGHT_GLSL } from '../scene/burstLights';
import { glslFloat, glslVec3, KEY_LIGHT, SHADING_GLSL } from '../scene/shading';
import { HULL_REACH } from '../scene/shipBake';
import { HULL_LIGHT_GLSL, SHIP_LIGHT } from '../scene/shipLight';
import { HEADER, POST_GLSL } from './glCommon';

/** A deploying hull is cut into this many pieces a side; a whole one is a single piece. */
export const HULL_PIECES = 11;

/** The square over a hull, or its flying pieces, in the hull's own turned axes. */
export const HULL_VERTEX = `${HEADER}
uniform vec4 u_view;   // centre x, y, clip units per world unit x, y
uniform vec4 u_stand;  // world x, y, scale, angle
uniform vec2 u_pieces; // pieces a side, how far out they are in model units
out vec2 v_hull;
void main() {
  int side = int(u_pieces.x);
  int piece = gl_VertexID / 6;
  int k = gl_VertexID % 6;
  vec2 at = vec2(float(piece % side), float(piece / side));
  vec2 corner = vec2(k == 1 || k == 2 || k == 4 ? 1.0 : 0.0, k == 2 || k == 4 || k == 5 ? 1.0 : 0.0);
  v_hull = ((at + corner) / u_pieces.x * 2.0 - 1.0) * ${glslFloat(HULL_REACH)};
  vec2 middle = (at + 0.5) / u_pieces.x * 2.0 - 1.0;
  float far = length(middle);
  vec2 p = v_hull + (far > 1e-3 ? middle / far : vec2(0.0)) * u_pieces.y;
  vec2 turned = vec2(cos(u_stand.w) * p.x - sin(u_stand.w) * p.y, sin(u_stand.w) * p.x + cos(u_stand.w) * p.y);
  gl_Position = vec4((u_stand.xy + turned * u_stand.z - u_view.xy) * u_view.zw, 0.0, 1.0);
}`;

/** The lit hull, tone-mapped, for its own tile. */
export const HULL_FRAGMENT = `${HEADER}
in vec2 v_hull;
out vec4 outColor;
${SHADING_GLSL}
${BURST_LIGHT_GLSL}
${HULL_LIGHT_GLSL}
void main() {
  vec4 lit = hullLight(v_hull);
  // Tone-mapped before it is filtered, so bright edges blend instead of stepping.
  outColor = vec4(vec3(tonemapShoulder(lit.r), tonemapShoulder(lit.g), tonemapShoulder(lit.b)) * lit.a, lit.a);
}`;

/** Height the hull's lamps are taken to sit at, in model units: it only has to keep their glow under them. */
const LAMP_HEIGHT = 0.07;

/** The hull's own lamps, added to the scene for the bloom to spread. */
export const HULL_GLOW_FRAGMENT = `${HEADER}
in vec2 v_hull;
uniform sampler2D u_paint;
uniform sampler2D u_light;
uniform float u_glow;
uniform vec2 u_roll; // cos, sin counted for the hull's depth
out vec4 outColor;
void main() {
  vec2 p = vec2(v_hull.x, (v_hull.y + u_roll.y * ${glslFloat(LAMP_HEIGHT)}) / u_roll.x);
  vec2 uv = p * ${glslFloat(0.5 / HULL_REACH)} + 0.5;
  vec4 paint = textureLod(u_paint, uv, 2.0);
  outColor = vec4(paint.rgb * paint.a * textureLod(u_light, uv, 2.0).b * u_glow, 0.0);
}`;

/**
 * The hull's shadow on the floor: its own silhouette, read from a coarse level of its
 * coverage so the edge is soft, rolled and turned with the hull and set down away from the
 * key; plus a tight contact shade straight below.
 */
export const HULL_SHADOW_VERTEX = `${HEADER}
uniform vec4 u_view;
uniform vec4 u_stand;
out vec2 v_hull;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  v_hull = corner * 1.7;
  vec2 turned = vec2(cos(u_stand.w) * v_hull.x - sin(u_stand.w) * v_hull.y,
                     sin(u_stand.w) * v_hull.x + cos(u_stand.w) * v_hull.y);
  gl_Position = vec4((u_stand.xy + turned * u_stand.z - u_view.xy) * u_view.zw, 0.0, 1.0);
}`;

export const HULL_SHADOW_FRAGMENT = `${HEADER}
in vec2 v_hull;
uniform sampler2D u_paint;
uniform vec4 u_cast; // offset x, y in the hull's turned axes, how far the roll narrows it, alpha
out vec4 outColor;
float cover(vec2 p, float level) {
  return textureLod(u_paint, p * ${glslFloat(0.5 / HULL_REACH)} + 0.5, level).a;
}
void main() {
  vec2 dropped = (v_hull - u_cast.xy) * vec2(1.0, u_cast.z);
  vec2 below = v_hull * vec2(1.0, u_cast.z);
  float drop = 0.0;
  float contact = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i < 2 ? -1.0 : 1.0, (i & 1) == 0 ? -1.0 : 1.0);
    drop += cover(dropped + o * 0.035, 4.6);
    contact += cover(below + o * 0.03, 4.0);
  }
  outColor = vec4(0.0, 0.0, 0.0, max(drop * 0.155, contact * 0.2) * u_cast.w);
}`;

/** Lay the finished tiles over the composited world, supersampled down, the local hull last. */
export const HULL_QUAD_VERTEX = `${HEADER}
uniform vec4 u_rect;  // clip x, y of the lower-left corner, clip width, height
uniform float u_span; // the share of the tile this hull was lit into
out vec2 v_uv;
out vec2 v_screen;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  v_uv = corner * u_span;
  vec2 clip = u_rect.xy + corner * u_rect.zw;
  v_screen = clip * 0.5 + 0.5;
  gl_Position = vec4(clip, 0.0, 1.0);
}`;

const KEY_PLANAR = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);

export const HULL_QUAD_FRAGMENT = `${HEADER}
in vec2 v_uv;
in vec2 v_screen;
uniform float u_span;
uniform vec2 u_rim; // width in tile uv, strength
uniform float u_alpha;
uniform sampler2D u_hull;
uniform sampler2D u_bloom;
uniform float u_bloomGain;
uniform float u_aspect;
out vec4 outColor;
${POST_GLSL}
vec4 tile(vec2 uv) { return texture(u_hull, clamp(uv, vec2(0.0), vec2(u_span))); }
void main() {
  // Four bilinear taps average the texels under this canvas pixel.
  vec2 dx = dFdx(v_uv) * 0.25;
  vec2 dy = dFdy(v_uv) * 0.25;
  vec4 h = (tile(v_uv + dx + dy) + tile(v_uv + dx - dy) + tile(v_uv - dx + dy) + tile(v_uv - dx - dy)) * 0.25;
  if (h.a <= 0.0) { discard; }
  // The one rim: cold light along the outline that faces away from the key.
  const vec2 away = vec2(${glslFloat(-KEY_LIGHT[0] / KEY_PLANAR)}, ${glslFloat(KEY_LIGHT[1] / KEY_PLANAR)});
  float open = (1.0 - tile(v_uv + away * u_rim.x).a + 1.0 - tile(v_uv + away * u_rim.x * 0.5).a) * 0.5;
  vec3 c = h.rgb + ${glslVec3(SHIP_LIGHT.rim)} * u_rim.y * open * h.a;
  c += texture(u_bloom, v_screen).rgb * u_bloomGain * 0.35 * h.a;
  c = screenFinish(c, v_screen, u_aspect);
  outColor = vec4(c, h.a) * u_alpha;
}`;
