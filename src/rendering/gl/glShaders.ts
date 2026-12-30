/**
 * WebGL2 programs for the world renderer. Lighting, mesh placement, rock construction and
 * particle motion are string-built from the TypeScript modules the Canvas 2D
 * twin calls, so both backends share one model.
 */

import { TERRAIN } from '../../../shared/terrainConfig';
import { BURST_LIGHT_GLSL } from '../scene/burstLights';
import { FIREBALL_GLSL, FIREBALL_VERTEX_GLSL } from '../scene/fireballs';
import {
  CAST_SHADOW_GLSL,
  CONTOUR_INK,
  CONTOUR_LOCK_GLSL,
  CONTOUR_LOCK_LOOK,
  CONTOUR_RAIL_GLSL,
  FAR_CALM_GLSL,
  FLOOR_LIGHT,
  FLOOR_LIGHT_GLSL,
  FLOOR_LIGHT_NEAR_GLSL,
  FLOOR_MATERIAL_GLSL,
  HAZE_GLSL,
  IDLE_LIGHT_GLSL,
  LIT_DETAIL,
  RELIEF_GLSL,
  SHEEN_CLOUDS_GLSL,
  STAR_DUST_GLSL,
} from '../scene/floorLook';
import { FLOOR_SURGE, FLOOR_SURGE_GROUND_GLSL } from '../scene/floorSurge';
import { HEADLIGHT, HEADLIGHT_GLSL, HEADLIGHT_HALF_WIDTH } from '../scene/headlights';
import { MESH_MATERIAL, WORN_FROM } from '../scene/meshGeometry';
import { PLACEMENT_GLSL } from '../scene/meshPlacement';
import {
  GATHER_MOVED_GLSL,
  LIMIT_MOVED_GLSL,
  MOVED_GROUND,
  MOVED_GROUND_GLSL,
} from '../scene/movedGround';
import {
  CINDER_GLSL,
  GLINT_WINK_GLSL,
  HULL_MASK,
  PARTICLE_KIND,
  PARTICLE_MOTION_GLSL,
  SPARK_STRETCH,
} from '../scene/particles';
import { PUFF_ACROSS, PUFF_DOWN, PUFF_FLUNG, PUFF_GLSL, PUFF_SIZE } from '../scene/puffs';
import { ROCK_HASH_GLSL } from '../scene/rockBodies';
import { ROCK_FORM_GLSL, ROCK_OUTLINE_GLSL } from '../scene/rockForms';
import { ROCK_FACE_GLSL, ROCK_PIXEL_GLSL, ROCK_PLATE_WAYS_GLSL } from '../scene/rockLight';
import { ROCK_MINERAL_GLSL, ROCK_SHADOW } from '../scene/rockMinerals';
import { RIBBON_LOOK, SURGE_EDGE } from '../scene/sceneFrame';
import {
  FACET_HASH_GLSL,
  glslFloat,
  glslVec3,
  MATERIAL_GLSL,
  SHADING,
  SHADING_GLSL,
} from '../scene/shading';
import { ATLAS_WIDTH, HEADER, POST_GLSL } from './glCommon';

/** World height at which effects and air lines draw; bodies taller than this hide them. */
export const EFFECT_HEIGHT = 12;
const DEPTH_PER_UNIT = 0.002;

const VIEW = `
uniform vec4 u_view; // center x, center y, 2 * zoom / width, -2 * zoom / height
float depthAt(float height) { return clamp(0.5 - height * ${DEPTH_PER_UNIT}, -0.99, 0.99); }
vec4 clipAt(vec2 world, float height) {
  return vec4((world - u_view.xy) * u_view.zw, depthAt(height), 1.0);
}
`;

const OFFSCREEN = 'gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return;';

/**
 * Instanced SDF capsules: contours, stars, conduits, shots and cables.
 * `u_widthScale` converts row widths to world units: 1 for world-sized lines,
 * world units per CSS pixel for the contour floor, whose ink is sized on screen.
 * Contour rows carry their level and rail in `i_tail.w` (`contourRowKey`; a hairline's level
 * is half-integer, so the lock never matches it); the lock lights the level `u_focusLine.x`,
 * only along the rail `u_focusLine.y`, by distance along it (`i_tail.z`). With `u_floorLit` on (the
 * contour pass) the floor lights lift the dim ink around every ship, rock and hearth,
 * and the relief under each fragment (`u_floor`) shades it: ink on a slope facing the
 * key light or a floor light reads brighter than ink on its far side.
 */
/** Columns a contour segment's strip is cut into, so a line bends round a swell narrower than it. */
export const CONTOUR_COLUMNS = 5;

export const LINE_VERTEX = `${HEADER}${VIEW}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_segment;
layout(location = 2) in vec4 i_style; // half width, glow, r, g
layout(location = 3) in vec4 i_tail;  // b, alpha, occlusion, contour level and rail key
uniform float u_pixel;      // world units per device pixel
uniform float u_height;     // draw height for depth testing
uniform float u_widthScale; // world units per row width unit
uniform float u_floorLit;   // 1: the contour pass
uniform vec3 u_focusLine;   // the lit contour level, its rail, the most light on it (0 = off)
uniform vec4 u_focus;       // how that light lies along the rail: see the fragment shader
uniform vec4 u_reach;
uniform vec4 u_pulse;
uniform vec4 u_ends;
out vec2 v_local;
out vec2 v_world;
flat out vec4 v_run; // where a contour's segment lies at rest: its start, and the way along it
flat out float v_length;
flat out vec4 v_style;
flat out vec4 v_tail;
flat out float v_focused;
flat out float v_rail;
flat out uint v_near; // the floor lights that reach this segment
flat out float v_level;
out float v_idle; // the slow light travelling along it
out float v_calm; // the share of its light it keeps in a crowd, far from the crew
${FAR_CALM_GLSL}
${CONTOUR_RAIL_GLSL}
${CONTOUR_LOCK_GLSL}
${FLOOR_LIGHT_NEAR_GLSL}
${MOVED_GROUND_GLSL}
${IDLE_LIGHT_GLSL}
// How much more of the ground at rest a stretch of screen holds here than it would unmoved: 1 where
// nothing pulls it together. 'n' is the way across a line, 'reach' how far to each side to look.
float groundDrawn(vec2 rest, vec2 n, float reach) {
  vec2 now = rest + movedAt(rest);
  vec2 along = vec2(n.y, -n.x) * reach;
  float parted = dot(movedAt(now + n * reach) - movedAt(now - n * reach), n) / (2.0 * reach);
  float sheared = dot(movedAt(now + along) - movedAt(now - along), n) / (2.0 * reach);
  return clamp(length(vec2(1.0 - parted, sheared)), 1.0, ${glslFloat(1 + MOVED_GROUND.limit)});
}
void main() {
  vec2 a = i_segment.xy;
  vec2 b = i_segment.zw;
  vec2 d = b - a;
  float len = length(d);
  vec2 t = len > 1e-5 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-t.y, t.x);
  float halfWidth = i_style.x * u_widthScale;
  float glow = i_style.y * u_widthScale;
  vec2 levelRail = contourRowLevelRail(i_tail.w);
  v_level = levelRail.x;
  bool onRail = abs(levelRail.x - u_focusLine.x) < 0.25 && abs(levelRail.y - u_focusLine.y) < 0.5;
  float focused = u_focusLine.z > 0.0 && onRail ? 1.0 : 0.0;
  float lockMax = 0.0;
  if (focused > 0.5) {
    // The brightest light along this segment: its quad is no wider than that glows, since the
    // quads of a hot rail overlap at every joint.
    float unused;
    for (int i = 0; i < 4; i++) {
      float at = i_tail.z + len * float(i) / 3.0;
      lockMax = max(lockMax, railLight(at, u_focus, u_reach, u_pulse, u_ends, unused));
    }
    lockMax = min(u_focusLine.z, lockMax + 0.15);
    // A rail grows from an index line's weight, so its quad must hold that.
    halfWidth = max(halfWidth, ${glslFloat(CONTOUR_INK.indexHalfWidth)} * u_widthScale);
    glow = max(glow, ${glslFloat(CONTOUR_INK.indexGlow)} * u_widthScale);
  }
  float reach = halfWidth + ${glslFloat(CONTOUR_LOCK_LOOK.widen)} * u_widthScale * lockMax
    + glow * haloGrowth(lockMax) * 2.3 + u_pixel * 1.5;
  // A contour runs on into its next segment within a few degrees, so its quad only has to fill
  // the wedge between them; any other line needs room for the whole glow past its end.
  float past = u_floorLit > 0.5 ? reach * 0.16 + u_pixel : reach;
  if (u_floorLit > 0.5 && u_moving) {
    // Ground drawn together takes more of itself to fill the same width of screen.
    reach *= groundDrawn((a + b) * 0.5, n, reach);
    past *= ${glslFloat(1 + MOVED_GROUND.limit)};
  }
  float along = mix(-past, len + past, a_corner.x);
  v_local = vec2(along, a_corner.y * reach);
  vec2 world = a + t * along + n * a_corner.y * reach;
  v_near = 0u;
  v_idle = 0.0;
  v_calm = 1.0;
  if (u_floorLit > 0.5) {
    v_idle = idleLight(world, levelRail.x);
    v_calm = focused > 0.5 ? 1.0 : farCalm(world);
    v_near = floorLightsNear((a + b) * 0.5, t, vec2(len * 0.5 + past, reach) + (u_moving ? ${glslFloat(MOVED_GROUND.most)} : 0.0), 1.0);
    // The strip covers where its ground now lies; the fragments find the line in it.
    world = carried(world);
  }
  v_world = world;
  v_run = vec4(a, t);
  v_length = len;
  v_style = vec4(i_style.xy * u_widthScale, i_style.zw);
  v_tail = i_tail;
  // A contour row keeps its distance along the rail where other lines keep their occlusion.
  v_rail = i_tail.z;
  v_focused = focused;
  gl_Position = clipAt(world, u_height);
}`;

export const LINE_FRAGMENT = `${HEADER}
in vec2 v_local;
in vec2 v_world;
flat in vec4 v_run;
flat in float v_length;
flat in vec4 v_style;
flat in vec4 v_tail;
flat in float v_focused;
flat in float v_rail;
flat in uint v_near;
flat in float v_level;
in float v_idle;
in float v_calm;
uniform float u_pixel;
uniform float u_widthScale;
uniform float u_glowAlpha;
uniform vec4 u_focus;      // along, loop, way, strength
uniform vec4 u_reach;      // ahead, behind, how far it is dark from the ship, light kept there
uniform vec4 u_pulse;      // engage pulse reach, strength; the ride's comets: how far run, strength
uniform vec3 u_focusColor;
uniform vec4 u_ends;       // how far ahead a rock stands (0: clear), an open rail's length, light at the hull, the pulse's share back
uniform float u_floorLit;  // 1: contour ink, lit by the floor lights
uniform float u_hush;      // how far the other lines step back for a ridden rail (ContourFocus.hush)
uniform sampler2D u_floor;
uniform vec4 u_floorMap;   // relief origin x, y, samples per world unit, 1 / samples per side (0: none)
uniform vec4 u_view;       // center x, center y, 2 * zoom / width, -2 * zoom / height
uniform highp sampler2D u_surge; // the floor's surge: light in rgb
out vec4 outColor;
${CONTOUR_LOCK_GLSL}
${FLOOR_LIGHT_GLSL}
${RELIEF_GLSL}
${MOVED_GROUND_GLSL}
void main() {
  vec2 local = v_local;
  vec2 ground = v_world;
  float drawn = 1.0;
  if (u_floorLit > 0.5 && u_moving) {
    // The line lies where the ground now under this pixel lay on it at rest: the ground is shaded
    // from the same point, so its ledge is there too. The distance to it is then taken back to the screen.
    ground = v_world - movedAt(v_world);
    vec2 from = ground - v_run.xy;
    local = vec2(dot(from, v_run.zw), dot(from, vec2(-v_run.w, v_run.z)));
    drawn = clamp(length(vec2(dFdx(local.y), dFdy(local.y))) / u_pixel, ${glslFloat(1 - MOVED_GROUND.limit)}, ${glslFloat(1 + MOVED_GROUND.limit)});
  }
  float dx = max(max(-local.x, local.x - v_length), 0.0);
  float d = length(vec2(dx, local.y)) / drawn;
  vec3 color = vec3(v_style.z, v_style.w, v_tail.x);
  float alpha = v_tail.y;
  float pocket = 1.0;
  vec3 swell = vec3(0.0);
  if (u_floorLit > 0.5) {
    vec3 n = vec3(0.0, 0.0, 1.0);
    if (u_floorMap.w > 0.0) {
      vec4 relief = sampleReliefFast(u_floor, ground, u_floorMap);
      n = reliefSampleNormal(relief);
      // Crowded lines step back; a rail the lock lights starts from its whole ink.
      alpha *= mix(keptInk(v_level, ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / max(length(relief.yz), 1e-6) / u_widthScale), 1.0, v_focused);
      if (alpha <= 0.0) { outColor = vec4(0.0); return; }
    }
    pocket = litInkOn(v_near, v_world, n, color, alpha);
    swell = texture(u_surge, viewUv(v_world)).rgb;
  }
  if (v_idle > 0.01) {
    alpha = min(1.0, alpha * (1.0 + ${glslFloat(CONTOUR_INK.idle.gain)} * v_idle));
  }
  float halfWidth = v_style.x + ${glslFloat(CONTOUR_INK.idle.widen)} * v_idle * u_widthScale;
  float glowRadius = max(v_style.y, 1e-4);
  float swollen = max(swell.r, max(swell.g, swell.b));
  if (swollen > 1e-3) {
    // A swell of the floor lights every line it passes under in its own color.
    float lit = min(1.0, swollen);
    // Lights of several colors at once keep the strongest one's hue instead of paling to white.
    color = mix(color, pow(swell / swollen, vec3(${glslFloat(FLOOR_SURGE.inkPurity)})), lit * ${glslFloat(FLOOR_SURGE.inkTint)});
    alpha = min(1.0, alpha * (1.0 + ${glslFloat(FLOOR_SURGE.inkGain)} * swollen));
    halfWidth += ${glslFloat(FLOOR_SURGE.inkWiden)} * lit * u_widthScale;
  }
  alpha *= 1.0 - ${glslFloat(CONTOUR_LOCK_LOOK.hush.ink)} * u_hush * u_floorLit * (1.0 - v_focused);
  float glowGain = 1.0;
  vec3 halo = color;
  if (v_focused > 0.5) {
    // The lock look is sized in CSS pixels, like the contour ink it lights.
    float at = v_rail + clamp(local.x, 0.0, v_length);
    float danger;
    float lock = railLight(at, u_focus, u_reach, u_pulse, u_ends, danger);
    vec3 focusColor = mix(u_focusColor, ${glslVec3(CONTOUR_LOCK_LOOK.block.color)}, danger);
    float cssHalf = halfWidth / u_widthScale;
    float cssGlow = glowRadius / u_widthScale;
    glowGain = lockedInk(lock, focusColor, danger, color, alpha, cssHalf, cssGlow);
    // However white its core burns, the rail's halo keeps the pilot's color.
    halo = mix(color, focusColor, max(danger, min(1.0, lock)));
    halfWidth = cssHalf * u_widthScale;
    glowRadius = cssGlow * u_widthScale;
    // A lit rail burns on under the hull it holds.
    pocket = mix(pocket, 1.0, ${glslFloat(CONTOUR_LOCK_LOOK.contact.lit)} * min(1.0, lock));
  }
  alpha *= pocket * v_calm;
  float drawnHalf = max(halfWidth, u_pixel * 0.5);
  float core = 1.0 - smoothstep(drawnHalf - u_pixel * 0.5, drawnHalf + u_pixel * 0.5, d);
  // Sub-pixel cores keep their brightness as coverage rather than vanishing.
  core *= min(1.0, halfWidth / (u_pixel * 0.5));
  float glow = exp(-(d * d) / (glowRadius * glowRadius)) * (v_style.y > 0.0 ? u_glowAlpha * glowGain : 0.0);
  outColor = vec4((color * core + halo * glow) * alpha, u_floorLit > 0.5 ? 0.0 : min(1.0, core * alpha) * v_tail.z);
}`;

/** Headlight beams (`headlights.ts`): one quad of floor per beam, added under every body. */
export const HEADLIGHT_VERTEX = `${HEADER}${VIEW}
layout(location = 0) in vec4 i_a; // x, y, axis x, y
layout(location = 1) in vec4 i_b; // light, first wreck along and across, second along
layout(location = 2) in vec4 i_c; // second across, third along and across, unused
flat out vec4 v_b;
flat out vec4 v_c;
out vec2 v_local;
void main() {
  v_b = i_b;
  v_c = i_c;
  v_local = vec2(float(gl_VertexID & 1) * ${glslFloat(HEADLIGHT.range)},
                 float((gl_VertexID & 2) - 1) * ${glslFloat(HEADLIGHT_HALF_WIDTH)});
  vec2 across = vec2(-i_a.w, i_a.z);
  gl_Position = clipAt(i_a.xy + i_a.zw * v_local.x + across * v_local.y, 0.0);
}`;

export const HEADLIGHT_FRAGMENT = `${HEADER}
flat in vec4 v_b;
flat in vec4 v_c;
in vec2 v_local;
out vec4 outColor;
${HEADLIGHT_GLSL}
void main() {
  outColor = headlight(v_local, v_b.x, v_b.yz, vec2(v_b.w, v_c.x), v_c.yz);
}`;

/**
 * The wear of a settlement's plate and stone, pixel by pixel: rubbed and stained patches, finer
 * scuffs on them and pits in its stone, sized in world units and fixed to the model.
 */
const WORN_GLSL = `
float wornHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float wornNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 t = p - cell;
  t = t * t * (3.0 - 2.0 * t);
  return mix(mix(wornHash(cell), wornHash(cell + vec2(1.0, 0.0)), t.x),
             mix(wornHash(cell + vec2(0.0, 1.0)), wornHash(cell + 1.0), t.x), t.y);
}
void wear(float material, float jitter, vec2 at, inout vec3 base, inout float gloss) {
  bool settled = material > ${glslFloat(WORN_FROM - 0.5)} || abs(material - ${glslFloat(MESH_MATERIAL.slate)}) < 0.5;
  if (!settled) { return; }
  at += floor(jitter * 64.0) * 7.3; // no two plates are worn alike
  float patches = wornNoise(at * 0.09) * 0.6 + wornNoise(at * 0.27 + 19.0) * 0.4;
  float scuffs = wornNoise(at * vec2(0.5, 1.1) + 47.0);
  if (abs(material - ${glslFloat(MESH_MATERIAL.stone)}) < 0.5) {
    float pits = smoothstep(0.7, 0.86, wornNoise(at * 0.8 + 5.0));
    base *= mix(0.78, 1.2, patches) * mix(0.9, 1.1, scuffs) * (1.0 - 0.3 * pits);
    return;
  }
  base *= mix(0.72, 1.2, patches) * mix(0.9, 1.12, scuffs);
  gloss *= mix(0.5, 1.4, patches);
}`;

/** Vertex-pulled static meshes, drawn in runs of about the same length. */
export const MESH_VERTEX = `${HEADER}${VIEW}
uniform highp sampler2D u_atlas;
layout(location = 0) in vec4 i_a; // x, y, scale, angle
layout(location = 1) in vec4 i_b; // base, count, lift, draw height
layout(location = 2) in vec4 i_c; // identity rgb, gloss
layout(location = 3) in vec4 i_d; // albedo, flash, glow, alpha
uniform float u_shadow;
uniform vec2 u_shadowDir;
out vec3 v_normal;
flat out float v_material;
flat out float v_jitter;
out float v_edge;
flat out vec4 v_identity; // rgb, gloss
flat out vec4 v_look;     // albedo, flash, glow, alpha
out vec2 v_world;
out vec2 v_model; // where it is on the model, in world units
${PLACEMENT_GLSL}
vec4 atlasTexel(int texel) {
  return texelFetch(u_atlas, ivec2(texel % ${ATLAS_WIDTH}, texel / ${ATLAS_WIDTH}), 0);
}
void main() {
  if (float(gl_VertexID) >= i_b.y) { ${OFFSCREEN} }
  int texel = (int(i_b.x) + gl_VertexID) * 2;
  vec4 t0 = atlasTexel(texel);
  vec4 t1 = atlasTexel(texel + 1);
  v_normal = turnVertex(t1.xyz, i_a.w);
  v_material = floor(t1.w + 0.001);
  v_jitter = t1.w - v_material;
  v_edge = t0.w;
  v_identity = i_c;
  v_look = i_d;
  v_model = t0.xy * i_a.z;
  vec2 world = placeVertex(i_a.xy, turnVertex(t0.xyz, i_a.w).xy, i_a.z);
  float height = (i_b.z + t0.z) * i_a.z + i_b.w;
  if (u_shadow > 0.5) {
    // Only bodies cast the shadow; mounted parts would darken it twice.
    if (v_material != ${MESH_MATERIAL.body}.0) { ${OFFSCREEN} }
    world += u_shadowDir * (i_b.z + t0.z) * i_a.z;
    height = 0.0;
  }
  v_world = world;
  gl_Position = clipAt(world, height);
}`;

/**
 * Rocks: one square per rock, on which the fragment stage finds the height
 * field its planes cut (`ROCK_FORM_GLSL`) and lights every pixel of it
 * (`rockPixel`), so the outline, the face edges and the seams along them are
 * smooth at every size. The shadow pass draws the same outline once, cast away
 * from the key and feathered, over the soft contact shadow round the foot.
 */
const ROCK_ROW = `layout(location = 0) in vec4 i_a; // x, y, size, lift
layout(location = 1) in vec4 i_b; // form row, seed, flash, alpha
layout(location = 2) in vec4 i_c; // hit x, y, z (view axes), unused
layout(location = 3) in vec4 i_d; // mineral, core glow, damage, heat (under zero: dim litter)
layout(location = 4) in vec4 i_e; // struck x, y, z (first blow, body axes), scorch
layout(location = 5) in vec4 i_f; // turn, body to view
// A point of the rock's view to the world.
vec2 rockWorld(vec2 local) {
  return i_a.xy + local * i_a.z;
}
vec2 rockCorner() {
  return vec2(gl_VertexID == 1 || gl_VertexID == 2 || gl_VertexID == 4 ? 1.0 : -1.0,
              gl_VertexID == 2 || gl_VertexID == 4 || gl_VertexID == 5 ? 1.0 : -1.0);
}`;

/**
 * The shadows rocks throw on the floor. A program of its own: a software
 * renderer runs every branch of a shader, and this quad is the larger one.
 */
export const ROCK_SHADOW_VERTEX = `${HEADER}${VIEW}
${ROCK_ROW}
uniform vec2 u_shadowDir;
flat out int v_form;
flat out vec4 v_turn;
flat out float v_alpha;
flat out vec2 v_cast; // offset of the cast shadow, in radii
out vec2 v_local;
void main() {
  v_form = int(i_b.x + 0.5);
  v_turn = i_f;
  v_alpha = i_b.w * mix(${glslFloat(ROCK_SHADOW.small)}, 1.0, smoothstep(${glslFloat(ROCK_SHADOW.smallFrom)}, ${glslFloat(ROCK_SHADOW.smallTo)}, i_a.z))
    * step(0.0, i_d.w); // litter casts none
  v_cast = u_shadowDir * (i_a.w + ${glslFloat(ROCK_SHADOW.reach)});
  // As long as the two discs the shadow fills, one near the foot and one cast, and no wider.
  float far = length(v_cast);
  vec2 along = far > 1e-4 ? v_cast / far : vec2(1.0, 0.0);
  float back = 0.3 * far - ${glslFloat(ROCK_SHADOW.spread)};
  float front = max(0.3 * far + ${glslFloat(ROCK_SHADOW.spread)}, far + ${glslFloat(1 + ROCK_SHADOW.soft)});
  vec2 corner = rockCorner();
  v_local = along * mix(back, front, corner.x * 0.5 + 0.5)
          + vec2(-along.y, along.x) * corner.y * ${glslFloat(Math.max(ROCK_SHADOW.spread, 1 + ROCK_SHADOW.soft))};
  gl_Position = clipAt(rockWorld(v_local), 0.0);
}`;

export const ROCK_SHADOW_FRAGMENT = `${HEADER}
uniform highp sampler2D u_forms;
flat in int v_form;
flat in vec4 v_turn;
flat in float v_alpha;
flat in vec2 v_cast;
in vec2 v_local;
out vec4 outColor;
${ROCK_FORM_GLSL}
${ROCK_OUTLINE_GLSL}
void main() {
  rockTurn(v_turn);
  float contact = ${glslFloat(ROCK_SHADOW.contact)} * (1.0 - smoothstep(${glslFloat(ROCK_SHADOW.core * ROCK_SHADOW.spread)}, ${glslFloat(ROCK_SHADOW.spread)}, length(v_local - v_cast * 0.3)));
  // Only the ring its outline falls in needs the outline: inside it is dark, outside clear, and
  // under the rock itself nothing shows.
  vec2 at = v_local - v_cast;
  float from = length(at);
  float dark = from > ${glslFloat(1 + ROCK_SHADOW.soft)} ? 0.0 : 1.0;
  bool hidden = v_alpha >= 1.0 && rockDepth(v_form, v_local) > 0.0;
  float depth = dark > 0.0 && !hidden ? rockDepth(v_form, at) : 1.0;
  if (depth < ${glslFloat(-ROCK_SHADOW.soft)}) {
    dark = 0.0;
  } else if (depth < ${glslFloat(ROCK_SHADOW.soft)}) {
    dark = smoothstep(${glslFloat(-ROCK_SHADOW.soft)}, ${glslFloat(ROCK_SHADOW.soft)}, rockOutline(v_form, at, ${glslFloat(ROCK_SHADOW.soft)}));
  }
  dark *= ${SHADING.shadowAlpha.toFixed(3)};
  outColor = vec4(0.0, 0.0, 0.0, (1.0 - (1.0 - contact) * (1.0 - dark)) * v_alpha);
}`;

export const ROCK_VERTEX = `${HEADER}${VIEW}
uniform highp sampler2D u_forms;
${ROCK_ROW}
uniform float u_pixel;
flat out vec4 v_a;
flat out vec4 v_b;
flat out vec4 v_c;
flat out vec4 v_d;
flat out vec4 v_e;
flat out vec4 v_turn;
out vec2 v_local;
out vec2 v_world;
${ROCK_FORM_GLSL}
${FACET_HASH_GLSL}
${ROCK_HASH_GLSL}
${ROCK_PLATE_WAYS_GLSL}
void main() {
  rockTurn(i_f);
  rockPlateWays(uint(i_b.y));
  v_a = i_a;
  v_b = i_b;
  v_c = i_c;
  v_d = i_d;
  v_e = i_e;
  v_turn = i_f;
  v_local = rockCorner() * (1.0 + u_pixel / max(i_a.z, 1e-3));
  v_world = rockWorld(v_local);
  gl_Position = clipAt(v_world, (i_a.w + 0.3) * i_a.z);
}`;

export const ROCK_FRAGMENT = `${HEADER}
uniform highp sampler2D u_forms;
flat in vec4 v_a;
flat in vec4 v_b;
flat in vec4 v_c;
flat in vec4 v_d;
flat in vec4 v_e;
flat in vec4 v_turn;
in vec2 v_local;
in vec2 v_world;
uniform float u_pixel; // world units per device pixel
out vec4 outColor;
${FACET_HASH_GLSL}
${SHADING_GLSL}
${ROCK_HASH_GLSL}
${ROCK_MINERAL_GLSL}
${ROCK_FORM_GLSL}
${ROCK_FACE_GLSL}
${BURST_LIGHT_GLSL}
${ROCK_PIXEL_GLSL}
void main() {
  if (dot(v_local, v_local) > 1.0 + 4.0 * u_pixel / v_a.z) { discard; }
  rockTurn(v_turn);
  vec4 lit = rockPixel(int(v_b.x + 0.5), v_local, v_a.z / u_pixel, int(v_d.x + 0.5), uint(v_b.y),
                       v_d.z, clamp(v_d.w, 0.0, 1.0), v_d.y, v_b.z, v_c.xyz, v_e.w,
                       v_e.xyz, v_world, v_a.z);
  float cover = lit.a;
  if (cover <= 0.0) { discard; }
  // Heat under zero is litter gone cold: it only dims.
  vec3 light = lit.rgb * (1.0 + min(v_d.w, 0.0));
  // A half-covered pixel of a rim brighter than white must still read as half.
  light *= mix(1.0 / max(1.0, max(light.r, max(light.g, light.b))), 1.0, cover);
  outColor = vec4(light * cover, cover) * v_b.w;
}`;

export const MESH_FRAGMENT = `${HEADER}
in vec3 v_normal;
flat in float v_material;
flat in float v_jitter;
in float v_edge;
flat in vec4 v_identity;
flat in vec4 v_look;
in vec2 v_world;
in vec2 v_model;
uniform float u_shadow;
out vec4 outColor;
${SHADING_GLSL}
${MATERIAL_GLSL}
${WORN_GLSL}
${BURST_LIGHT_GLSL}
void main() {
  if (u_shadow > 0.5) {
    float soft = 1.0 - v_edge * v_edge;
    outColor = vec4(0.0, 0.0, 0.0, ${SHADING.shadowAlpha.toFixed(3)} * soft * v_look.w);
    return;
  }
  vec3 base;
  float gloss;
  vec3 emissive;
  resolveSurface(v_material, v_jitter, v_identity.rgb, v_look.x, v_identity.a, v_look.z,
                 base, gloss, emissive);
  wear(v_material, v_jitter, v_model, base, gloss);
  vec3 color = shadeFacet(normalize(v_normal), base, gloss, v_edge, v_look.y, emissive);
  color += shellRim(v_material, normalize(v_normal), v_identity.rgb);
  color += burstLight(v_world, normalize(v_normal), 0.0) * (base + burstShine(v_material));
  // The outline fades out over its last pixel: phones draw without multisampling.
  float pixel = fwidth(v_edge);
  float cover = v_look.w * (pixel > 1e-4 ? min(1.0, (1.0 - v_edge) / pixel) : 1.0);
  outColor = vec4(color * cover, cover);
}`;

/**
 * Additive light ribbons (engine exhaust): plain triangles the scene builder
 * lays along a path, at effect height. Light falls off across the width, with a
 * core where the ribbon is still hot: the ribbon's own hue at full strength, white only at
 * its hottest. A churning ribbon breaks into billows that ride along with its gas.
 */
export const RIBBON_VERTEX_SHADER = `${HEADER}${VIEW}
layout(location = 0) in vec4 a_point; // x, y, across, heat
layout(location = 1) in vec4 a_color;
layout(location = 2) in vec3 a_gas; // place along the gas, churn, 1 where it lies on the ground
out float v_across;
out float v_heat;
out vec4 v_color;
out vec2 v_gas;
${MOVED_GROUND_GLSL}
void main() {
  v_gas = a_gas.xy;
  v_across = a_point.z;
  v_heat = a_point.w;
  v_color = a_color;
  gl_Position = clipAt(a_gas.z > 0.5 ? carried(a_point.xy) : a_point.xy, ${EFFECT_HEIGHT}.0);
}`;

export const RIBBON_FRAGMENT = `${HEADER}
in float v_across;
in float v_heat;
in vec4 v_color;
in vec2 v_gas;
out vec4 outColor;
float lattice(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float billow(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lattice(i), lattice(i + vec2(1.0, 0.0)), f.x),
             mix(lattice(i + vec2(0.0, 1.0)), lattice(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float across = v_across * v_across;
  // Both fall to nothing at the ribbon's edge, so its triangles never show an outline.
  float haze = exp(-across * ${glslFloat(RIBBON_LOOK.hazeFalloff)}) * (1.0 - across);
  float narrow = mix(${glslFloat(RIBBON_LOOK.coreFalloff)}, ${glslFloat(RIBBON_LOOK.hotFalloff)}, clamp(v_heat, 0.0, 1.0));
  // A hot jet has a body with an edge to it, not a blur: the core is solid out to that edge, which
  // draws in as the heat falls, so the standing shocks in it are diamonds and never round puffs.
  float body = 1.0 - smoothstep(${glslFloat(RIBBON_LOOK.bodyFrom)}, ${glslFloat(RIBBON_LOOK.bodyTo)}, across / max(v_heat * v_heat, 0.02));
  float core = mix(exp(-across * narrow) * (1.0 - across), body, clamp(v_heat * 1.4, 0.0, 1.0)) * v_heat;
  haze *= 1.0 - ${glslFloat(RIBBON_LOOK.hotHazeLost)} * clamp(v_heat, 0.0, 1.0);
  if (v_gas.y > 0.0) {
    // Torn along the stream, not across it: long curls, and finer threads folded into them.
    float fold = billow(vec2(v_gas.x * 1.3, v_across * 2.2 + 31.0)) - 0.5;
    float gas = billow(vec2(v_gas.x * 0.8 + fold, (v_across + fold * 0.9) * 3.4 + 17.0)) * 0.62
              + billow(vec2(v_gas.x * 2.4 - fold, (v_across + fold * 0.5) * 8.0 + 5.0)) * 0.38;
    haze *= mix(1.0, mix(${glslFloat(RIBBON_LOOK.billowFloor)}, ${glslFloat(RIBBON_LOOK.billowGain)}, smoothstep(0.32, 0.62, gas)), v_gas.y);
    // The edge frays: thin gas falls away from the rim inward.
    haze *= mix(1.0, smoothstep(0.0, 0.3, gas * 1.5 - across), v_gas.y);
    core *= mix(1.0, 0.45 + 1.1 * gas, v_gas.y);
  }
  vec3 hue = v_color.rgb / max(max(v_color.r, max(v_color.g, v_color.b)), 1e-3);
  vec3 hot = mix(hue, ${glslVec3(RIBBON_LOOK.core)}, smoothstep(${glslFloat(RIBBON_LOOK.whiteFrom)}, 1.0, v_heat * (1.0 - 3.0 * across)));
  vec3 c = (v_color.rgb * haze * ${glslFloat(RIBBON_LOOK.hazeGain)} + hot * core * ${glslFloat(RIBBON_LOOK.coreGain)}) * v_color.a;
  outColor = vec4(c, 0.0);
}`;

/**
 * The floor's surge field: one soft ridge per instance, added up into a target
 * `FLOOR_SURGE.divisor` times smaller than the canvas. Light in rgb, height in alpha.
 */
export const SURGE_VERTEX = `${HEADER}
uniform vec4 u_view; // centre x, y, 2 * zoom / width, -2 * zoom / height
layout(location = 0) in vec4 i_run; // start x, y, end x, y
layout(location = 1) in vec4 i_light; // r, g, b, radius
layout(location = 2) in vec4 i_ends; // height at start and end, light at start and end
out vec2 v_at; // radii along the ridge from its start, and off it
flat out float v_length;
flat out vec3 v_light;
flat out vec4 v_ends;
void main() {
  float radius = i_light.w;
  vec2 run = i_run.zw - i_run.xy;
  float len = length(run);
  vec2 along = len > 1e-3 ? run / len : vec2(1.0, 0.0);
  v_length = len / radius;
  v_at = mix(vec2(-${glslFloat(SURGE_EDGE)}), vec2(v_length + ${glslFloat(SURGE_EDGE)}, ${glslFloat(SURGE_EDGE)}), vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)));
  v_light = i_light.rgb;
  v_ends = vec4(i_ends.xy / ${glslFloat(FLOOR_SURGE.heightUnit)}, i_ends.zw);
  vec2 world = i_run.xy + (along * v_at.x + vec2(-along.y, along.x) * v_at.y) * radius;
  gl_Position = vec4((world - u_view.xy) * u_view.zw, 0.0, 1.0);
}`;

export const SURGE_FRAGMENT = `${HEADER}
in vec2 v_at;
flat in float v_length;
flat in vec3 v_light;
flat in vec4 v_ends;
out vec4 outColor;
float erfOf(float x) {
  float a = abs(x);
  float p = 1.0 + a * (0.278393 + a * (0.230389 + a * (0.000972 + a * 0.078108)));
  p *= p;
  return sign(x) * (1.0 - 1.0 / (p * p));
}
void main() {
  // The ridge is a line of gaussian domes laid without a gap: what they add up to here, and the
  // share of that which comes from its far end. Pieces that meet add up to one ridge with no seam.
  float past = v_at.x - v_length;
  float domes = 0.5 * (erfOf(v_at.x) - erfOf(past));
  float ending = (v_at.x * domes + (exp(-v_at.x * v_at.x) - exp(-past * past)) * 0.2820948) / v_length;
  vec2 swell = v_ends.xz * (domes - ending) + v_ends.yw * ending;
  // Across it, a gaussian that reaches exactly zero at the quad's edge.
  float across = max(0.0, (exp(-v_at.y * v_at.y) - 0.0079) / 0.9921);
  outColor = vec4(v_light * swell.y, swell.x) * across;
}`;

/** Particles: closed-form motion from their spawn rows. */
export const PARTICLE_VERTEX = `${HEADER}${VIEW}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 p_a; // x0, y0, vx, vy
layout(location = 2) in vec4 p_b; // t0, life, size0, size1
layout(location = 3) in vec4 p_c; // rgba
layout(location = 4) in vec4 p_d; // kind, drag, curl, seed
uniform float u_time;
out vec2 v_uv;
flat out vec4 v_color;
flat out vec4 v_kind;
out float v_progress;
flat out float v_stretch;
flat out vec2 v_axis;
out vec2 v_puff; // where on the tile of puffs
flat out vec2 v_away; // the way it was thrown
flat out vec4 v_film; // a fireball's frame, the share of the next, and how much of each its quad spans
out vec3 v_hull; // the way here from the pilot's own hull, in its radii, and whether this keeps off it
flat out vec2 v_cast; // which blast it plays, and its mirroring
uniform vec3 u_hull; // the pilot's own hull: its middle and radius
uniform bool u_low; // the puffs, which lie under every body, or all the rest
${PARTICLE_MOTION_GLSL}
${CINDER_GLSL}
${FIREBALL_VERTEX_GLSL}
void main() {
  float age = u_time - p_b.x;
  bool low = p_d.x == ${PARTICLE_KIND.dust}.0 || p_d.x == ${PARTICLE_KIND.blaze}.0 || p_d.x == ${PARTICLE_KIND.fireball}.0;
  if (age < 0.0 || age > p_b.y || p_b.y <= 0.0 || low != u_low) { ${OFFSCREEN} }
  float progress = age / p_b.y;
  float drag = p_d.y;
  vec2 position = vec2(particleAxis(p_a.x, p_a.z, drag, age), particleAxis(p_a.y, p_a.w, drag, age));
  vec2 velocity = p_a.zw * exp(-drag * age);
  if (p_d.z != 0.0) {
    float launch = length(p_a.zw);
    vec2 normal = launch > 1e-3 ? vec2(-p_a.w, p_a.z) / launch : vec2(0.0, 1.0);
    position += normal * particleCurl(p_d.z, p_d.w, age, progress);
    velocity += normal * particleSwing(p_d.z, p_d.w, age, p_b.y);
  }
  float streak = ${glslFloat(SPARK_STRETCH)};
  if (p_d.x == ${PARTICLE_KIND.cinder}.0) {
    float swerve = cinderSwerve(p_d.w, progress);
    vec2 flown = position - p_a.xy;
    position = p_a.xy + cos(swerve) * flown + sin(swerve) * vec2(-flown.y, flown.x);
    velocity = cos(2.0 * swerve) * velocity + sin(2.0 * swerve) * vec2(-velocity.y, velocity.x);
    streak *= cinderStreak(p_d.w);
  }
  float size = particleSize(p_b.z, p_b.w, progress);
  vec2 axis = vec2(1.0, 0.0);
  vec2 extent = vec2(size);
  v_stretch = 1.0;
  v_film = vec4(0.0);
  v_cast = vec2(0.0);
  if (p_d.x == ${PARTICLE_KIND.fireball}.0) {
    vec3 role = fireballCast(p_d.w);
    vec4 film = fireballFrame(role.x, progress);
    float reach = mix(film.z, film.w, film.y);
    axis = vec2(cos(role.y), sin(role.y));
    extent = vec2(size * reach);
    v_film = vec4(film.xy, reach / film.zw);
    v_cast = role.xz;
  } else if (p_d.x == ${PARTICLE_KIND.spark}.0 || p_d.x == ${PARTICLE_KIND.cinder}.0) {
    float speed = length(velocity);
    axis = speed > 1e-3 ? velocity / speed : vec2(1.0, 0.0);
    extent = vec2(size + speed * streak, size);
    v_stretch = extent.x / extent.y;
  } else {
    float spin = p_d.w * 6.2831853 + age * (fract(p_d.w * 7.0) - 0.5) * 1.5;
    axis = vec2(cos(spin), sin(spin));
    if (low && length(p_a.zw) > ${glslFloat(PUFF_FLUNG.from)}) {
      // A puff flung out of a burst is drawn out along its way while it flies, and rounds as it stops.
      axis = normalize(p_a.zw);
      float flung = clamp((length(velocity) - ${glslFloat(PUFF_FLUNG.from)}) / ${glslFloat(PUFF_FLUNG.full)}, 0.0, 1.0);
      extent = size * vec2(1.0 + ${glslFloat(PUFF_FLUNG.longer)} * flung, 1.0 - ${glslFloat(PUFF_FLUNG.thinner)} * flung);
    }
  }
  vec2 side = vec2(-axis.y, axis.x);
  v_axis = axis;
  v_uv = a_corner;
  v_color = p_c;
  v_kind = p_d;
  v_progress = progress;
  float thrown = length(p_a.zw);
  v_away = thrown > 1e-3 ? p_a.zw / thrown : vec2(0.0);
  float puff = floor(fract(p_d.w * 13.0) * ${PUFF_ACROSS * PUFF_DOWN}.0);
  v_puff = (vec2(mod(puff, ${PUFF_ACROSS}.0), floor(puff / ${PUFF_ACROSS}.0)) + a_corner * ${(0.5 - 1 / PUFF_SIZE).toFixed(5)} + 0.5) / vec2(${PUFF_ACROSS}.0, ${PUFF_DOWN}.0);
  vec2 place = position + axis * a_corner.x * extent.x + side * a_corner.y * extent.y;
  bool washes = (p_d.x == ${PARTICLE_KIND.flash}.0 || p_d.x == ${PARTICLE_KIND.ring}.0) && u_hull.z > 0.0 && size > u_hull.z * ${glslFloat(HULL_MASK.wide)};
  v_hull = washes ? vec3((place - u_hull.xy) / u_hull.z, 1.0) : vec3(0.0);
  gl_Position = clipAt(place, ${EFFECT_HEIGHT}.0);
}`;

export const PARTICLE_FRAGMENT = `${HEADER}
in vec2 v_uv;
flat in vec4 v_color;
flat in vec4 v_kind;
in float v_progress;
flat in float v_stretch;
flat in vec2 v_axis;
in vec2 v_puff;
flat in vec2 v_away;
flat in vec4 v_film;
flat in vec2 v_cast;
in vec3 v_hull;
uniform sampler2D u_puffs;
out vec4 outColor;
${PUFF_GLSL}
${FIREBALL_GLSL}
${GLINT_WINK_GLSL}
void main() {
  float kind = v_kind.x;
  float f = v_progress;
  float r = length(v_uv);
  vec3 c = vec3(0.0);
  float a = 0.0;
  if (kind == ${PARTICLE_KIND.spark}.0) {
    // A round head at the front, where t is 0; behind it the tail narrows and cools to the spark's colour.
    float t = clamp((1.0 - v_uv.x) * 0.5 - 0.5 / v_stretch, 0.0, 1.0);
    float ahead = max((v_uv.x - 1.0) * v_stretch + 1.0, 0.0);
    float wide = max(1.0 - t, 0.05);
    float m = max(0.0, 1.0 - length(vec2(ahead, v_uv.y / wide)));
    m *= m * (1.0 - t) * (1.0 - t) * 1.7;
    c = mix(vec3(1.0, 0.93, 0.8), v_color.rgb, clamp(t * 2.5 + smoothstep(0.0, 0.5, f), 0.0, 1.0)) * m * (1.0 - f) * v_color.a;
  } else if (kind == ${PARTICLE_KIND.cinder}.0) {
    // Sharp at its head and thinning out behind, white before it cools to its color.
    vec2 q = vec2(max(abs(v_uv.x) * v_stretch - (v_stretch - 1.0), 0.0), v_uv.y);
    float m = max(0.0, 1.0 - length(q));
    float tail = mix(0.12, 1.0, smoothstep(-1.0, 0.9, v_uv.x));
    c = mix(v_color.rgb, vec3(1.5, 1.42, 1.25), exp(-4.5 * f)) * m * m * tail * (1.0 - f * f) * v_color.a;
  } else if (kind == ${PARTICLE_KIND.fire}.0) {
    float m = smoothstep(1.0, 0.0, r);
    m *= m * (0.8 + 0.2 * sin(v_uv.x * 7.0 + v_kind.w * 40.0) * sin(v_uv.y * 6.0 + v_kind.w * 23.0));
    vec3 hot = mix(vec3(1.0, 0.88, 0.6) * 2.4, v_color.rgb * 1.7, smoothstep(0.0, 0.3, f));
    hot = mix(hot, vec3(0.3, 0.06, 0.02), smoothstep(0.45, 1.0, f));
    c = hot * m * (1.0 - f * f) * v_color.a;
  } else if (kind == ${PARTICLE_KIND.smoke}.0) {
    float noise = 0.72 + 0.28 * sin(v_uv.x * 4.7 + v_kind.w * 20.0) * sin(v_uv.y * 4.1 + v_kind.w * 13.0);
    float m = smoothstep(1.0, 0.15, r) * noise;
    a = m * v_color.a * (1.0 - f) * smoothstep(0.0, 0.12, f);
    c = v_color.rgb * a;
  } else if (kind == ${PARTICLE_KIND.dust}.0 || kind == ${PARTICLE_KIND.blaze}.0) {
    vec4 heap = texture(u_puffs, v_puff);
    vec2 side = vec2(-v_axis.y, v_axis.x);
    vec2 n = heap.rg * 2.0 - 1.0;
    n = v_axis * n.x + side * n.y;
    vec4 light = puffAt(n, heap.b, heap.a, f, kind == ${PARTICLE_KIND.blaze}.0 ? 1.0 : 0.0, v_color.rgb, v_away) * v_color.a;
    c = light.rgb;
    a = light.a;
  } else if (kind == ${PARTICLE_KIND.fireball}.0) {
    vec2 at = v_uv * vec2(v_cast.y, 1.0);
    vec3 body;
    vec3 next;
    vec2 slant;
    vec2 slantNext;
    float soft = fireballSoft(f);
    fireballTexel(v_cast.x, v_film.x, at * v_film.z, soft, body, slant);
    fireballTexel(v_cast.x, v_film.x + 1.0, at * v_film.w, soft, next, slantNext);
    slant = mix(slant, slantNext, v_film.y) * vec2(v_cast.y, 1.0);
    slant = v_axis * slant.x + vec2(-v_axis.y, v_axis.x) * slant.y;
    vec4 light = fireballAt(mix(body, next, v_film.y), slant, length(at * v_film.z), f, v_color.rgb) * v_color.a;
    c = light.rgb;
    a = light.a;
  } else if (kind == ${PARTICLE_KIND.flash}.0) {
    float m = exp(-r * r * 3.5) * (1.0 - f) * (1.0 - f);
    c = v_color.rgb * m * v_color.a;
  } else if (kind == ${PARTICLE_KIND.ring}.0) {
    float m = smoothstep(0.12, 0.0, abs(r - 0.85)) * (1.0 - f) * (1.0 - f);
    c = v_color.rgb * m * v_color.a;
  } else if (kind == ${PARTICLE_KIND.glint}.0) {
    vec2 q = abs(v_uv);
    float star = max(0.0, 1.0 - r) * (0.05 / (0.05 + q.x * q.y * 14.0)) + exp(-r * r * 40.0);
    c = mix(v_color.rgb, vec3(1.0), 0.5) * star * glintWink(v_kind.w, f) * (1.0 - f * f) * 1.8 * v_color.a;
  } else {
    float m = exp(-r * r * 5.0) * (1.0 - f * f);
    c = v_color.rgb * m * v_color.a;
  }
  if (v_hull.z > 0.5) {
    c *= mix(${glslFloat(HULL_MASK.dim)}, 1.0, smoothstep(${glslFloat(HULL_MASK.from)}, ${glslFloat(HULL_MASK.to)}, length(v_hull.xy)));
  }
  outColor = vec4(c, a);
}`;

export const FULLSCREEN_VERTEX = `${HEADER}
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** How far the ground under each point of the view has come (`movedGround.ts`): gathered, then held in bounds. */
export const GATHER_MOVED_FRAGMENT = `${HEADER}
in vec2 v_uv;
out vec4 outColor;
${RELIEF_GLSL}
${GATHER_MOVED_GLSL}
void main() { outColor = vec4(gatherMoved(v_uv), 0.0, 0.0); }`;

export const LIMIT_MOVED_FRAGMENT = `${HEADER}
in vec2 v_uv;
out vec4 outColor;
${LIMIT_MOVED_GLSL}
void main() { outColor = vec4(limitMoved(v_uv), 0.0, 0.0); }`;

/**
 * The quality governor renders the scene into the lower-left part of a target
 * allocated once at the backbuffer's ratio, so a render-scale step never
 * reallocates a GPU target. Post passes read that part only, clamped half a
 * texel inside it so linear filtering never reaches stale pixels beyond it.
 */
const SCENE_RECT_GLSL = `vec2 sceneUv(vec2 uv) {
  return min(uv, u_sceneRect.zw);
}`;

/** Bright pass: keeps emissive and specular peaks only, above the contour ink. */
export const BRIGHT_FRAGMENT = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_source;
uniform vec2 u_texel;
uniform float u_threshold;
uniform vec4 u_sceneRect; // governed sub-rectangle of the scene target: uv scale, uv clamp
out vec4 outColor;
${SCENE_RECT_GLSL}
void main() {
  vec2 uv = v_uv * u_sceneRect.xy;
  vec3 s = (texture(u_source, sceneUv(uv + u_texel * vec2(-1.0, -1.0))).rgb
          + texture(u_source, sceneUv(uv + u_texel * vec2(1.0, -1.0))).rgb
          + texture(u_source, sceneUv(uv + u_texel * vec2(-1.0, 1.0))).rgb
          + texture(u_source, sceneUv(uv + u_texel * vec2(1.0, 1.0))).rgb) * 0.25;
  float l = max(s.r, max(s.g, s.b));
  float knee = clamp(l - u_threshold + 0.25, 0.0, 0.5);
  knee = knee * knee * 2.0;
  float weight = max(knee, l - u_threshold) / max(l, 1e-4);
  outColor = vec4(s * weight, 1.0);
}`;

export const BLUR_FRAGMENT = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_source;
uniform vec2 u_direction;
out vec4 outColor;
void main() {
  vec3 c = texture(u_source, v_uv).rgb * 0.2270270;
  c += (texture(u_source, v_uv + u_direction * 1.3846154).rgb
      + texture(u_source, v_uv - u_direction * 1.3846154).rgb) * 0.3162162;
  c += (texture(u_source, v_uv + u_direction * 3.2307692).rgb
      + texture(u_source, v_uv - u_direction * 3.2307692).rgb) * 0.0702703;
  outColor = vec4(c, 1.0);
}`;

/** The composite covers the screen in this many tiles, each lit only by the floor lights that reach it. */
export const COMPOSITE_TILES = { across: 24, down: 24 } as const;
/** Past this share of its reach a floor light adds less to the ground than a screen can show. */
const GROUND_LIGHT_SEEN = 0.92;

export const COMPOSITE_VERTEX = `${HEADER}
uniform vec4 u_world;    // view center x, y, visible world width, height
out vec2 v_uv;
uniform vec2 u_sheenDrift; // where the light over the flats has slid to, in turns of its tiles
out vec2 v_clouds; // the floor's haze
out float v_sheen; // and the light sliding over its flats
flat out uint v_near;
${FLOOR_LIGHT_NEAR_GLSL}
${HAZE_GLSL}
${SHEEN_CLOUDS_GLSL}
void main() {
  const vec2 tiles = vec2(${glslFloat(COMPOSITE_TILES.across)}, ${glslFloat(COMPOSITE_TILES.down)});
  vec2 tile = vec2(float(gl_InstanceID % ${COMPOSITE_TILES.across}), float(gl_InstanceID / ${COMPOSITE_TILES.across}));
  v_uv = (tile + vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1))) / tiles;
  vec2 middle = u_world.xy + ((tile + 0.5) / tiles - 0.5) * vec2(u_world.z, -u_world.w);
  v_near = floorLightsNear(middle, vec2(1.0, 0.0), u_world.zw / tiles * 0.5, ${glslFloat(GROUND_LIGHT_SEEN)});
  vec2 world = u_world.xy + (v_uv - 0.5) * vec2(u_world.z, -u_world.w);
  v_clouds = hazeNoise(world);
  v_sheen = sheenClouds(world, u_sheenDrift);
  gl_Position = vec4(v_uv * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * One composite: the contour floor (the relief shaded per pixel, deep star dust,
 * floor-light pools raking across the relief and contact shadows) under the scene,
 * bloom, tonemap shoulder, vignette, dither. The scene target starts
 * transparent and every pass blends premultiplied, so its alpha is how much of the
 * floor is covered.
 */
export const COMPOSITE_FRAGMENT = `${HEADER}
in vec2 v_uv;
in vec2 v_clouds;
in float v_sheen;
flat in uint v_near;
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform sampler2D u_floor;
uniform float u_bloomGain;
uniform float u_aspect;
uniform vec4 u_sceneRect;
uniform vec4 u_world;    // view center x, y, visible world width, height
uniform sampler2D u_floorControls;
uniform vec4 u_floorMap; // relief origin x, y, samples per world unit, 1 / samples per side (0: no floor)
uniform vec3 u_void;
uniform vec2 u_dustScale; // world units per device pixel, world units per CSS pixel
uniform float u_hush;      // how far the ground steps back for a ridden rail (ContourFocus.hush)
uniform bool u_smooth; // the scene is multisampled, which smooths only the edges of its triangles
uniform highp sampler2D u_moved; // how far the ground here has come (movedGround.ts)
uniform bool u_moving;
out vec4 outColor;
${SHADING_GLSL}
${SCENE_RECT_GLSL}
${RELIEF_GLSL}
${FLOOR_MATERIAL_GLSL}
${STAR_DUST_GLSL}
${FLOOR_LIGHT_GLSL}
${FLOOR_SURGE_GROUND_GLSL}
${CAST_SHADOW_GLSL}
${POST_GLSL}
float seenLight(vec4 c) {
  float light = dot(c.rgb, vec3(0.3, 0.55, 0.15));
  return light / (1.0 + light);
}
// Facets and cracks a shader draws inside a body step from pixel to pixel: where the light round
// this one parts sharply, take it from both ways along the edge instead.
vec4 smoothed(vec2 uv, vec4 middle) {
  vec2 texel = 1.0 / vec2(textureSize(u_scene, 0));
  float a = seenLight(texture(u_scene, uv + texel * vec2(-0.5, -0.5)));
  float b = seenLight(texture(u_scene, uv + texel * vec2(0.5, -0.5)));
  float c = seenLight(texture(u_scene, uv + texel * vec2(-0.5, 0.5)));
  float d = seenLight(texture(u_scene, uv + texel * vec2(0.5, 0.5)));
  float own = seenLight(middle);
  float most = max(own, max(max(a, b), max(c, d)));
  float parted = most - min(own, min(min(a, b), min(c, d)));
  if (parted < max(0.03, 0.12 * most)) { return middle; }
  vec2 way = vec2(c + d - a - b, a + c - b - d);
  float least = max(min(abs(way.x), abs(way.y)) + (a + b + c + d) * 0.03, 0.004);
  way = clamp(way / least, -4.0, 4.0) * texel;
  return (texture(u_scene, uv + way * 0.1667) + texture(u_scene, uv - way * 0.1667)) * 0.3
    + (texture(u_scene, uv + way * 0.5) + texture(u_scene, uv - way * 0.5)) * 0.2;
}
// Too little light to show the stones and layers that only light brings out.
bool faint(vec3 light) { return max(light.r, max(light.g, light.b)) <= 0.004; }
void main() {
  vec2 seen = sceneUv(v_uv * u_sceneRect.xy);
  vec4 scene = texture(u_scene, seen);
  if (u_smooth && scene.a > 0.999) { scene = smoothed(seen, scene); }
  vec2 world = u_world.xy + (v_uv - 0.5) * vec2(u_world.z, -u_world.w);
  vec3 floorColor = u_void;
  vec3 n = vec3(0.0, 0.0, 1.0);
  if (scene.a < 0.999) {
    vec3 lit = vec3(0.0);
    vec3 unshaded = floorColor;
    vec2 ground = world;
    vec4 relief = vec4(0.0);
    Terrace at = Terrace(vec2(0.0), 1e6, 1e6, 0.0, u_dustScale.x);
    if (u_floorMap.w > 0.0) {
      Swell swell = swellAt(v_uv);
      ground = u_moving ? world - textureLod(u_moved, v_uv, 0.0).rg : world;
      relief = sampleRelief(u_floor, u_floorControls, ground, u_floorMap);
      n = swellNormal(swell, reliefSampleNormal(relief));
      floorColor = shadeRelief(relief, ground, v_clouds, u_dustScale.x, u_dustScale.y, n) * floorSheen(relief, v_sheen);
      float glare = max(0.0, max(floorColor.r, max(floorColor.g, floorColor.b)) - ${glslFloat(CONTOUR_LOCK_LOOK.hush.from)});
      if (u_cast.z > 0.0) {
        floorColor *= 1.0 - ${glslFloat(FLOOR_LIGHT.cast.dark)} * castShade(ground, relief.x);
      }
      floorColor /= 1.0 + glare * u_hush * ${glslFloat(CONTOUR_LOCK_LOOK.hush.press)};
      at = terraceRound(relief.x, relief.yz, u_dustScale.x);
      lit = surgeGround(swell, u_floor, u_floorMap, relief, ground, n, at, floorColor);
      if (!faint(lit)) {
        lit *= 1.0 + litGravel(ground, swell.low, u_dustScale.x) * ${glslFloat(LIT_DETAIL.gain)};
      }
      unshaded = floorColor;
    }
    vec3 dust = starDust(world, u_world.xy, u_dustScale.x, u_dustScale.y);
    if (v_near != 0u) {
      // Floor lights pool their color on the relief, and bodies press it down round them.
      float shade;
      vec2 from;
      vec3 pools = groundLight(v_near, world, n, at, floorColor, shade, from);
      if (!faint(pools)) {
        pools *= 1.0 + litGravel(world, from, u_dustScale.x) * ${glslFloat(LIT_DETAIL.gain)};
      }
      lit += pools;
      floorColor *= 1.0 - shade;
      lit *= 1.0 - ${glslFloat(FLOOR_LIGHT.litShade)} * shade;
    }
    if (u_floorMap.w > 0.0 && !faint(lit)) {
      lit *= 1.0 + litStrata(relief, ground, u_dustScale.x);
    }
    floorColor = groundUnderCeiling(litGround(lit, unshaded, floorColor, at)) + dust;
  }
  vec3 c = scene.rgb + floorColor * (1.0 - scene.a) + texture(u_bloom, v_uv).rgb * u_bloomGain;
  c = vec3(tonemapShoulder(c.r), tonemapShoulder(c.g), tonemapShoulder(c.b));
  c = screenFinish(c, v_uv, u_aspect, scene.a);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  outColor = vec4(c, 1.0);
}`;
