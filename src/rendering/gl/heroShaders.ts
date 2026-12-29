/**
 * WebGL2 programs for the crew's hulls (`heroHulls.ts`). Every one of them draws a flat square
 * over the hull and reads the hull's baked pictures in it; the light on them is `shipLight.ts`.
 */

import { BURST_LIGHT_GLSL } from '../scene/burstLights';
import { HULL_SLOTS } from '../scene/sceneFrame';
import { glslFloat, glslVec3, SHADING_GLSL } from '../scene/shading';
import { HULL_LIGHT_GLSL, SHIP_LIGHT } from '../scene/shipLight';
import { HULL_REACH } from '../scene/shipPictures';
import { SHIP_POOL, SHIP_POOL_GLSL } from '../scene/shipPool';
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

/** Height the canopy is taken to sit at, in model units: it only has to keep its glow under it. */
const CANOPY_HEIGHT = 0.28;

/** The canopy's light, added to the scene for the bloom to spread. */
export const HULL_GLOW_FRAGMENT = `${HEADER}
in vec2 v_hull;
uniform sampler2D u_paint;
uniform sampler2D u_finish;
uniform float u_glow;
uniform vec2 u_roll; // cos, sin counted for the hull's depth
out vec4 outColor;
void main() {
  vec2 p = vec2(v_hull.x, (v_hull.y + u_roll.y * ${glslFloat(CANOPY_HEIGHT)}) / u_roll.x);
  vec2 uv = p * ${glslFloat(0.5 / HULL_REACH)} + 0.5;
  vec4 paint = textureLod(u_paint, uv, 2.0);
  outColor = vec4(${glslVec3(SHIP_LIGHT.cabin)} * paint.a * textureLod(u_finish, uv, 2.0).a * u_glow, 0.0);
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

/** The shade round every ship and its fire on the ground (`shipPool.ts`): one square a hull, each drawn where its own shade is the deepest. */
export const SHIP_POOL_VERTEX = `${HEADER}
uniform vec4 u_view;
uniform vec4 u_pools[${HULL_SLOTS}]; // world x, y, hull radius, strength
out vec2 v_world;
flat out int v_pool;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  vec4 pool = u_pools[gl_InstanceID];
  v_world = pool.xy + corner * pool.z * ${glslFloat(SHIP_POOL.reach)};
  v_pool = gl_InstanceID;
  gl_Position = vec4((v_world - u_view.xy) * u_view.zw, 0.0, 1.0);
}`;

export const SHIP_POOL_FRAGMENT = `${HEADER}
in vec2 v_world;
flat in int v_pool;
uniform vec4 u_pools[${HULL_SLOTS}];
uniform vec3 u_burns[${HULL_SLOTS}]; // cos, sin of the heading, how hard its engines burn
uniform vec3 u_fires[${HULL_SLOTS}]; // the colour of their light
uniform int u_poolCount;
out vec4 outColor;
${SHIP_POOL_GLSL}
float depthOf(vec4 pool) { return poolDepth(distance(v_world, pool.xy), pool.z, pool.w); }
void main() {
  float own = depthOf(u_pools[v_pool]);
  float fire = 0.0;
  vec3 light = vec3(0.0);
  for (int i = 0; i < ${HULL_SLOTS}; i++) {
    if (i >= u_poolCount) { break; }
    float other = i == v_pool ? 0.0 : depthOf(u_pools[i]);
    if (other > own || (other == own && i < v_pool)) { discard; }
    float burning = poolFire(v_world - u_pools[i].xy, u_pools[i].z, u_burns[i]);
    fire += burning;
    light += burning * u_fires[i];
  }
  float shade = shadeUnderFire(own, fire);
  outColor = vec4(light * FIRE_LIGHT + shade * SHADE_SKY, shade);
}`;

/** Strength of the glow along the outline of a hull that lies over another. */
const CROSSING_GLOW = 0.5;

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

export const HULL_QUAD_FRAGMENT = `${HEADER}
in vec2 v_uv;
in vec2 v_screen;
uniform float u_span;
uniform float u_dim;  // how much of its light it has lost under another
uniform vec4 u_rim; // over another hull: a glow along its outline in its pilot's colour, and its reach in canvas pixels
uniform sampler2D u_hull;
uniform sampler2D u_bloom;
uniform float u_bloomGain;
uniform float u_aspect;
out vec4 outColor;
${POST_GLSL}
vec4 tile(vec2 uv) { return texture(u_hull, clamp(uv, vec2(0.0), vec2(u_span))); }
void main() {
  // A tent over the texels under this canvas pixel, reaching a little into its neighbours: a hull
  // turned to any heading keeps a clean edge.
  vec2 dx = dFdx(v_uv);
  vec2 dy = dFdy(v_uv);
  vec4 h = vec4(0.0);
  for (int i = 0; i < 9; i++) {
    vec2 o = vec2(float(i % 3), float(i / 3)) - 1.0;
    h += tile(v_uv + (dx * o.x + dy * o.y) * 0.4) * (2.0 - abs(o.x)) * (2.0 - abs(o.y)) / 16.0;
  }
  vec3 c = h.rgb;
  float near = 0.0;
  if (u_rim.w > 0.0) {
    // How much of the hull lies round here, nearer places counting for more: smooth across its edge.
    float weighed = 0.0;
    for (int i = 0; i < 24; i++) {
      float turn = float(i) * 2.3999632;
      float far = sqrt((float(i) + 0.5) / 24.0);
      float weight = 1.25 - far;
      near += tile(v_uv + (dx * cos(turn) + dy * sin(turn)) * far * u_rim.w).a * weight;
      weighed += weight;
    }
    near /= weighed;
    c += u_rim.rgb * h.a * smoothstep(0.95, 0.45, near) * ${glslFloat(CROSSING_GLOW)};
  }
  if (max(h.a, near) <= 0.0) { discard; }
  // Glare over the hull brightens it mostly in its own hue: a furnace's amber turns no teal lime.
  vec3 glare = texture(u_bloom, v_screen).rgb;
  float strongest = max(glare.r, max(glare.g, glare.b));
  c += mix(glare, strongest * h.rgb / max(max(h.r, max(h.g, h.b)), 0.02), 0.7) * u_bloomGain * 0.35 * h.a;
  c = screenFinish(c * (1.0 - u_dim), v_screen, u_aspect, 1.0);
  // Past the edge the same glow falls off over whatever lies below.
  float halo = smoothstep(0.0, 0.6, near) * (1.0 - h.a) * ${glslFloat(CROSSING_GLOW)};
  outColor = vec4(c + u_rim.rgb * halo * 0.6, max(h.a, halo * 0.6));
}`;
