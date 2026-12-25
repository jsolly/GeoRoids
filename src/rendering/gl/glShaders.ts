/**
 * WebGL2 programs for the world renderer. Lighting, mesh placement, rock construction and
 * particle motion are string-built from the TypeScript modules the Canvas 2D
 * twin calls, so both backends share one model.
 */

import { TERRAIN } from '../../../shared/terrainConfig';
import { BURST_LIGHT_GLSL } from '../scene/burstLights';
import {
  CAST_SHADOW_GLSL,
  CONTOUR_INK,
  CONTOUR_LOCK_GLSL,
  CONTOUR_LOCK_LOOK,
  CONTOUR_RAIL_GLSL,
  FLOOR_LIGHT,
  FLOOR_LIGHT_GLSL,
  FLOOR_LIGHT_NEAR_GLSL,
  FLOOR_MATERIAL_GLSL,
  HAZE_GLSL,
  IDLE_LIGHT_GLSL,
  LIT_DETAIL,
  RELIEF_GLSL,
  STAR_DUST_GLSL,
} from '../scene/floorLook';
import {
  FLOOR_HEAVE,
  FLOOR_SURGE,
  FLOOR_SURGE_GROUND_GLSL,
  FLOOR_SURGE_INK_GLSL,
} from '../scene/floorSurge';
import { HEADLIGHT, HEADLIGHT_GLSL, HEADLIGHT_HALF_WIDTH } from '../scene/headlights';
import { MESH_MATERIAL } from '../scene/meshGeometry';
import { PLACEMENT_GLSL } from '../scene/meshPlacement';
import { DUST_LOOK, PARTICLE_KIND, PARTICLE_MOTION_GLSL } from '../scene/particles';
import { ROCK_HASH_GLSL } from '../scene/rockBodies';
import { ROCK_CRACK_GLSL } from '../scene/rockCracks';
import { ROCK_FORM_GLSL, ROCK_OUTLINE_GLSL } from '../scene/rockForms';
import { ROCK_FACE_GLSL, ROCK_PIXEL_GLSL } from '../scene/rockLight';
import { ROCK_MINERAL_GLSL, ROCK_SHADOW } from '../scene/rockMinerals';
import { RIBBON_LOOK, SURGE_EDGE } from '../scene/sceneFrame';
import {
  BEACON_GLSL,
  CARGO_GLSL,
  FACET_HASH_GLSL,
  glslFloat,
  glslVec3,
  KEY_LIGHT,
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
 * Instanced SDF capsules: contours, stars, conduits, spokes, shots and cables.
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
flat out float v_length;
flat out vec4 v_style;
flat out vec4 v_tail;
flat out float v_focused;
flat out float v_rail;
flat out uint v_near; // the floor lights that reach this segment
flat out float v_level;
out float v_idle; // the slow light travelling along it
${CONTOUR_RAIL_GLSL}
${CONTOUR_LOCK_GLSL}
${FLOOR_LIGHT_NEAR_GLSL}
${FLOOR_SURGE_INK_GLSL}
${IDLE_LIGHT_GLSL}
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
    + glow * (1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGrowth)} * lockMax) * 2.3 + u_pixel * 1.5;
  // A contour runs on into its next segment within a few degrees, so its quad only has to fill
  // the wedge between them; any other line needs room for the whole glow past its end.
  float past = u_floorLit > 0.5 ? reach * 0.16 + u_pixel : reach;
  float along = mix(-past, len + past, a_corner.x);
  v_local = vec2(along, a_corner.y * reach);
  vec2 world = a + t * along + n * a_corner.y * reach;
  v_near = 0u;
  v_idle = 0.0;
  if (u_floorLit > 0.5) {
    v_idle = idleLight(world, levelRail.x);
    v_near = floorLightsNear((a + b) * 0.5, len * 0.5 + past + reach + ${glslFloat(FLOOR_SURGE.bowMost + FLOOR_HEAVE.most)});
    // The ink bows with the ground under it, column by column along the strip.
    world += movedBy(surgeUv(a + t * clamp(along, 0.0, len)));
  }
  v_world = world;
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
flat in float v_length;
flat in vec4 v_style;
flat in vec4 v_tail;
flat in float v_focused;
flat in float v_rail;
flat in uint v_near;
flat in float v_level;
in float v_idle;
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
out vec4 outColor;
${CONTOUR_LOCK_GLSL}
${FLOOR_LIGHT_GLSL}
${RELIEF_GLSL}
${FLOOR_SURGE_INK_GLSL}
void main() {
  float dx = max(max(-v_local.x, v_local.x - v_length), 0.0);
  float d = length(vec2(dx, v_local.y));
  vec3 color = vec3(v_style.z, v_style.w, v_tail.x);
  float alpha = v_tail.y;
  float pocket = 1.0;
  vec3 swell = vec3(0.0);
  if (u_floorLit > 0.5) {
    vec3 n = vec3(0.0, 0.0, 1.0);
    if (u_floorMap.w > 0.0) {
      vec4 relief = sampleReliefFast(u_floor, v_world, u_floorMap);
      n = reliefSampleNormal(relief);
      // Crowded lines step back; a rail the lock lights starts from its whole ink.
      alpha *= mix(keptInk(v_level, ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / max(length(relief.yz), 1e-6) / u_widthScale), 1.0, v_focused);
    }
    pocket = litInkOn(v_near, v_world, n, color, alpha);
    swell = texture(u_surge, surgeUv(v_world)).rgb;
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
    float at = v_rail + clamp(v_local.x, 0.0, v_length);
    float danger;
    float lock = railLight(at, u_focus, u_reach, u_pulse, u_ends, danger);
    vec3 focusColor = mix(u_focusColor, ${glslVec3(CONTOUR_LOCK_LOOK.block.color)}, danger);
    float cssHalf = halfWidth / u_widthScale;
    float cssGlow = glowRadius / u_widthScale;
    glowGain = lockedInk(lock, focusColor, color, alpha, cssHalf, cssGlow);
    // However white its core burns, the rail's halo keeps the pilot's color.
    halo = mix(color, focusColor, min(1.0, lock));
    halfWidth = cssHalf * u_widthScale;
    glowRadius = cssGlow * u_widthScale;
    // A lit rail burns on under the hull it holds.
    pocket = mix(pocket, 1.0, ${glslFloat(CONTOUR_LOCK_LOOK.contact.lit)} * min(1.0, lock));
  }
  alpha *= pocket;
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

const MESH_VERTEX_BODY = `
uniform float u_shadow;
uniform vec2 u_shadowDir;
uniform float u_time;     // effects-clock seconds, for the beacon strobe
out vec3 v_normal;
flat out float v_glowOnly;
flat out vec3 v_strobe;
flat out float v_material;
flat out float v_jitter;
out float v_edge;
flat out vec4 v_identity; // rgb, gloss
flat out vec4 v_look;     // albedo, flash, glow, alpha
flat out float v_rim;
out vec2 v_world;
${PLACEMENT_GLSL}
${BEACON_GLSL}`;

/** Vertex-pulled static meshes: every model in one instanced draw. */
export const MESH_VERTEX = `${HEADER}${VIEW}
uniform highp sampler2D u_atlas;
layout(location = 0) in vec4 i_a; // x, y, scale, angle
layout(location = 1) in vec4 i_b; // base, count, bank, lift
layout(location = 2) in vec4 i_c; // identity rgb, gloss
layout(location = 3) in vec4 i_d; // albedo, flash, glow, alpha
layout(location = 4) in vec4 i_e; // depth bias, assembly spread, rim strength, hero
layout(location = 5) in vec4 i_f; // cargo fill, cargo lamp, muzzle light, unused
flat out vec2 v_cargo;
uniform float u_heroes; // 1: drawing only hero hulls' light; 0: everything else
${MESH_VERTEX_BODY}
vec4 atlasTexel(int texel) {
  return texelFetch(u_atlas, ivec2(texel % ${ATLAS_WIDTH}, texel / ${ATLAS_WIDTH}), 0);
}
void main() {
  int vertexId = gl_VertexID;
  if (float(vertexId) >= i_b.y || (i_e.w > 0.5) != (u_heroes > 0.5)) { ${OFFSCREEN} }
  int texel = (int(i_b.x) + vertexId) * 2;
  vec4 t0 = atlasTexel(texel);
  vec4 t1 = atlasTexel(texel + 1);
  vec3 local = t0.xyz;
  if (i_e.y > 0.0) {
    // A deploying hull: the facet starts out along its centroid direction ('centroid' is a GLSL keyword).
    int first = (int(i_b.x) + vertexId - vertexId % 3) * 2;
    vec2 middle = atlasTexel(first).xy + atlasTexel(first + 2).xy + atlasTexel(first + 4).xy;
    float reach = length(middle);
    local = assembleVertex(local, reach > 1e-4 ? middle / reach : vec2(0.0), i_e.y);
  }
  vec3 p = bankVertex(local, i_b.z, i_a.w);
  v_normal = orientNormal(t1.xyz, i_b.z, i_a.w);
  v_material = floor(t1.w + 0.001);
  v_jitter = t1.w - v_material;
  v_edge = t0.w;
  v_identity = i_c;
  v_look = i_d;
  v_cargo = i_f.xy;
  v_rim = i_e.z;
  // A hero hull is drawn whole in its own tile (heroHulls.ts); the scene keeps only its light for the bloom.
  v_glowOnly = i_e.w > 0.5 ? 1.0 : 0.0;
  v_strobe = beaconLight(u_time, local);
  vec2 world = placeVertex(i_a.xy, p.xy, i_a.z);
  float height = (i_b.w + p.z) * i_a.z + i_e.x;
  if (u_shadow > 0.5) {
    // Only bodies cast the shadow; mounted parts would darken it twice.
    if (v_material != ${MESH_MATERIAL.body}.0 && v_material != ${MESH_MATERIAL.paint}.0) { ${OFFSCREEN} }
    world += u_shadowDir * (i_b.w + t0.z) * i_a.z;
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
layout(location = 2) in vec4 i_c; // hit x, y, z (view axes), squash
layout(location = 3) in vec4 i_d; // mineral, core glow, damage, heat
layout(location = 4) in vec4 i_e; // struck x, y, z (first blow, body axes), scorch
layout(location = 5) in vec4 i_f; // turn, body to view
// A point of the rock's view to the world. Pressed flatter along the blow: only ever inward.
vec2 rockWorld(vec2 local) {
  vec2 blow = i_c.xy / max(length(i_c.xy), 1e-3);
  return i_a.xy + (local - blow * dot(local, blow) * i_c.w) * i_a.z;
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
  v_alpha = i_b.w * mix(${glslFloat(ROCK_SHADOW.small)}, 1.0, smoothstep(${glslFloat(ROCK_SHADOW.smallFrom)}, ${glslFloat(ROCK_SHADOW.smallTo)}, i_a.z));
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
flat out int v_struckRow;
out vec2 v_local;
out vec2 v_world;
${ROCK_FORM_GLSL}
void main() {
  rockTurn(i_f);
  v_a = i_a;
  v_b = i_b;
  v_c = i_c;
  v_d = i_d;
  v_e = i_e;
  v_turn = i_f;
  v_struckRow = i_b.z > 0.0 ? rockShape(int(i_b.x + 0.5), i_c.xy * 0.7).row : -1;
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
flat in int v_struckRow;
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
${ROCK_CRACK_GLSL}
${BURST_LIGHT_GLSL}
${ROCK_PIXEL_GLSL}
void main() {
  if (dot(v_local, v_local) > 1.0 + 4.0 * u_pixel / v_a.z) { discard; }
  rockTurn(v_turn);
  vec4 lit = rockPixel(int(v_b.x + 0.5), v_local, v_a.z / u_pixel, int(v_d.x + 0.5), uint(v_b.y),
                       v_d.z, clamp(v_d.w, 0.0, 1.0), v_d.y, v_b.z, v_c.xyz, v_struckRow, v_e.w,
                       v_e.xyz, v_world, v_a.z);
  float cover = lit.a;
  if (cover <= 0.0) { discard; }
  vec3 light = lit.rgb;
  // A half-covered pixel of a rim brighter than white must still read as half.
  light *= mix(1.0 / max(1.0, max(light.r, max(light.g, light.b))), 1.0, cover);
  outColor = vec4(light * cover, cover) * v_b.w;
}`;

export const MESH_FRAGMENT = `${HEADER}
in vec3 v_normal;
flat in float v_glowOnly;
flat in vec3 v_strobe;
flat in float v_material;
flat in float v_jitter;
in float v_edge;
flat in vec4 v_identity;
flat in vec4 v_look;
flat in float v_rim;
in vec2 v_world;
flat in vec2 v_cargo;
uniform float u_shadow;
out vec4 outColor;
${SHADING_GLSL}
${MATERIAL_GLSL}
${BURST_LIGHT_GLSL}
${CARGO_GLSL}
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
  if (v_material == ${MESH_MATERIAL.beacon}.0) {
    emissive *= v_strobe;
  } else if (v_material == ${MESH_MATERIAL.cargo}.0) {
    fillCargoCell(v_jitter, v_cargo.x, v_cargo.y, base, gloss, emissive);
  }
  if (v_glowOnly > 0.5) {
    outColor = vec4(emissive * v_look.w, 0.0);
    return;
  }
  vec3 color = shadeFacet(normalize(v_normal), base, gloss, v_edge, v_identity.rgb, v_rim,
                          v_look.y, emissive, 0.0);
  color += burstLight(v_world, normalize(v_normal), 0.0) * (base + 0.12);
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
layout(location = 2) in vec2 a_gas; // place along the gas, churn
out float v_across;
out float v_heat;
out vec4 v_color;
out vec2 v_gas;
void main() {
  v_gas = a_gas;
  v_across = a_point.z;
  v_heat = a_point.w;
  v_color = a_color;
  gl_Position = clipAt(a_point.xy, ${EFFECT_HEIGHT}.0);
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
  float core = exp(-across * narrow) * (1.0 - across) * v_heat;
  if (v_gas.y > 0.0) {
    vec2 p = vec2(v_gas.x, v_across * 1.4 + 31.0);
    float gas = billow(p) * 0.65 + billow(p * 2.3 + 7.0) * 0.35;
    haze *= mix(1.0, smoothstep(0.28, 0.68, gas) * ${glslFloat(RIBBON_LOOK.billowGain)}, v_gas.y);
    core *= mix(1.0, 0.45 + 1.1 * gas, v_gas.y);
  }
  vec3 hue = v_color.rgb / max(max(v_color.r, max(v_color.g, v_color.b)), 1e-3);
  vec3 hot = mix(hue, ${glslVec3(RIBBON_LOOK.core)}, smoothstep(${glslFloat(RIBBON_LOOK.whiteFrom)}, 1.0, v_heat));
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
${PARTICLE_MOTION_GLSL}
void main() {
  float age = u_time - p_b.x;
  if (age < 0.0 || age > p_b.y || p_b.y <= 0.0) { ${OFFSCREEN} }
  float progress = age / p_b.y;
  float drag = p_d.y;
  vec2 position = vec2(particleAxis(p_a.x, p_a.z, drag, age), particleAxis(p_a.y, p_a.w, drag, age));
  vec2 velocity = p_a.zw * exp(-drag * age);
  if (p_d.z != 0.0) {
    float launch = length(p_a.zw);
    vec2 normal = launch > 1e-3 ? vec2(-p_a.w, p_a.z) / launch : vec2(0.0, 1.0);
    position += normal * particleCurl(p_d.z, p_d.w, age, progress);
  }
  float size = particleSize(p_b.z, p_b.w, progress);
  vec2 axis = vec2(1.0, 0.0);
  vec2 extent = vec2(size);
  v_stretch = 1.0;
  if (p_d.x == ${PARTICLE_KIND.spark}.0) {
    float speed = length(velocity);
    axis = speed > 1e-3 ? velocity / speed : vec2(1.0, 0.0);
    extent = vec2(size + speed * 0.035, size);
    v_stretch = extent.x / extent.y;
  } else {
    float spin = p_d.w * 6.2831853 + age * (fract(p_d.w * 7.0) - 0.5) * 1.5;
    axis = vec2(cos(spin), sin(spin));
  }
  vec2 side = vec2(-axis.y, axis.x);
  v_axis = axis;
  v_uv = a_corner;
  v_color = p_c;
  v_kind = p_d;
  v_progress = progress;
  float height = p_d.x == ${PARTICLE_KIND.dust}.0 ? ${glslFloat(DUST_LOOK.height)} : ${EFFECT_HEIGHT}.0;
  gl_Position = clipAt(position + axis * a_corner.x * extent.x + side * a_corner.y * extent.y, height);
}`;

export const PARTICLE_FRAGMENT = `${HEADER}
in vec2 v_uv;
flat in vec4 v_color;
flat in vec4 v_kind;
in float v_progress;
flat in float v_stretch;
flat in vec2 v_axis;
out vec4 outColor;
float dustCell(vec2 p) {
  vec2 cell = floor(p);
  vec2 t = p - cell;
  t = t * t * (3.0 - 2.0 * t);
  vec4 h = fract(sin(vec4(0.0, 1.0, 57.0, 58.0) + cell.x + cell.y * 57.0) * 9143.17);
  return mix(mix(h.x, h.y, t.x), mix(h.z, h.w, t.x), t.y);
}
float dustBillow(vec2 p) {
  return dustCell(p) * 0.62 + dustCell(p * 2.3 + 11.0) * 0.38;
}
void main() {
  float kind = v_kind.x;
  float f = v_progress;
  float r = length(v_uv);
  vec3 c = vec3(0.0);
  float a = 0.0;
  if (kind == ${PARTICLE_KIND.spark}.0) {
    vec2 q = vec2(max(abs(v_uv.x) * v_stretch - (v_stretch - 1.0), 0.0), v_uv.y);
    float m = max(0.0, 1.0 - length(q));
    m *= m;
    c = mix(vec3(1.0, 0.93, 0.75), v_color.rgb, smoothstep(0.0, 0.45, f)) * m * (1.0 - f) * v_color.a;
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
  } else if (kind == ${PARTICLE_KIND.dust}.0) {
    vec2 key = normalize(${glslVec3(KEY_LIGHT)}.xy);
    vec2 side = vec2(-v_axis.y, v_axis.x);
    vec2 p = v_uv * 1.9 + v_kind.w * vec2(83.0, 61.0);
    float billow = dustBillow(p);
    // Thicker here than one step toward the light: this flank of the billow faces it.
    float toward = billow - dustBillow(p + 0.34 * vec2(dot(key, v_axis), dot(key, side)));
    float fray = smoothstep(${glslFloat(DUST_LOOK.frayFrom)}, 1.0, f);
    float body = 1.0 - r * r + (billow - 0.5) * 1.5 - fray * 1.35;
    a = smoothstep(0.0, 0.75, body) * v_color.a * smoothstep(0.0, 0.04, f) * (1.0 - fray * fray);
    float across = dot(v_axis * v_uv.x + side * v_uv.y, key);
    float lit = clamp(0.5 + 0.42 * across + 1.5 * toward, 0.0, 1.0);
    float glow = 1.0 - smoothstep(0.0, ${glslFloat(DUST_LOOK.coolBy)}, f);
    // It burns in the billow's own color, deepened, white-hot only where it is thickest, and
    // leaves its hollows dark: a structured fire, which goes out from the hollows inward.
    float thick = smoothstep(0.3 + 0.35 * (1.0 - glow), 0.9, billow + 0.18 * (1.0 - r));
    vec3 burning = mix(v_color.rgb * v_color.rgb, mix(vec3(1.0, 0.95, 0.88), v_color.rgb, 0.45), thick * thick * glow * glow * 0.8)
      * (${glslFloat(DUST_LOOK.glow)} * glow * thick);
    float soot = mix(1.0, ${glslFloat(DUST_LOOK.soot)}, smoothstep(0.08, ${glslFloat(DUST_LOOK.sootBy)}, f));
    c = a * (v_color.rgb * soot * mix(${glslFloat(DUST_LOOK.far)}, ${glslFloat(DUST_LOOK.key)}, lit) + burning * v_color.a);
  } else if (kind == ${PARTICLE_KIND.flash}.0) {
    float m = exp(-r * r * 3.5) * (1.0 - f) * (1.0 - f);
    c = v_color.rgb * m * v_color.a;
  } else if (kind == ${PARTICLE_KIND.ring}.0) {
    float m = smoothstep(0.12, 0.0, abs(r - 0.85)) * (1.0 - f) * (1.0 - f);
    c = v_color.rgb * m * v_color.a;
  } else {
    float m = exp(-r * r * 5.0) * (1.0 - f * f);
    c = v_color.rgb * m * v_color.a;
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
export const COMPOSITE_TILES = { across: 20, down: 12 } as const;

export const COMPOSITE_VERTEX = `${HEADER}
uniform vec4 u_world;    // view center x, y, visible world width, height
out vec2 v_uv;
out vec2 v_clouds; // the floor's haze
flat out uint v_near;
${FLOOR_LIGHT_NEAR_GLSL}
${HAZE_GLSL}
void main() {
  const vec2 tiles = vec2(${glslFloat(COMPOSITE_TILES.across)}, ${glslFloat(COMPOSITE_TILES.down)});
  vec2 tile = vec2(float(gl_InstanceID % ${COMPOSITE_TILES.across}), float(gl_InstanceID / ${COMPOSITE_TILES.across}));
  v_uv = (tile + vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1))) / tiles;
  vec2 middle = u_world.xy + ((tile + 0.5) / tiles - 0.5) * vec2(u_world.z, -u_world.w);
  v_near = floorLightsNear(middle, length(u_world.zw / tiles) * 0.5);
  v_clouds = hazeNoise(u_world.xy + (v_uv - 0.5) * vec2(u_world.z, -u_world.w));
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
uniform vec2 u_sheenDrift; // where the light over the flats has slid to, in turns of its tiles
uniform float u_hush;      // how far the ground steps back for a ridden rail (ContourFocus.hush)
uniform bool u_smooth; // the scene is multisampled, which smooths only the edges of its triangles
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
    Terrace at = Terrace(vec2(0.0), 1e6, 1e6, 0.0, u_dustScale.x);
    if (u_floorMap.w > 0.0) {
      Swell swell = swellAt(v_uv);
      vec2 ground = groundUnder(swell, world, v_uv, u_world.zw);
      vec4 relief = sampleRelief(u_floor, u_floorControls, ground, u_floorMap);
      n = swellNormal(swell, reliefSampleNormal(relief));
      floorColor = shadeRelief(relief, ground, v_clouds, u_dustScale.x, u_dustScale.y, n) * floorSheen(relief, ground, u_sheenDrift);
      float glare = max(0.0, max(floorColor.r, max(floorColor.g, floorColor.b)) - ${glslFloat(CONTOUR_LOCK_LOOK.hush.from)});
      if (u_cast.z > 0.0) {
        floorColor *= 1.0 - ${glslFloat(FLOOR_LIGHT.cast.dark)} * castShade(ground, relief.x);
      }
      floorColor /= 1.0 + glare * u_hush * ${glslFloat(CONTOUR_LOCK_LOOK.hush.press)};
      at = terraceRound(relief.x, relief.yz, u_dustScale.x);
      lit = surgeGround(swell, u_floor, u_floorMap, relief, ground, n, at, floorColor);
      unshaded = floorColor;
    }
    vec3 dust = starDust(world, u_world.xy, u_dustScale.x, u_dustScale.y);
    if (v_near != 0u) {
      // Floor lights pool their color on the relief, and bodies press it down round them.
      float shade;
      vec2 from;
      vec3 pools = groundLight(v_near, world, n, at, floorColor, shade, from);
      lit += pools * (1.0 + litGravel(world, from, u_dustScale.x) * ${glslFloat(LIT_DETAIL.gain)});
      floorColor *= 1.0 - shade;
      lit *= 1.0 - ${glslFloat(FLOOR_LIGHT.litShade)} * shade;
    }
    floorColor = groundUnderCeiling(litGround(lit, unshaded, floorColor, at)) + dust;
  }
  vec3 c = scene.rgb + floorColor * (1.0 - scene.a) + texture(u_bloom, v_uv).rgb * u_bloomGain;
  c = vec3(tonemapShoulder(c.r), tonemapShoulder(c.g), tonemapShoulder(c.b));
  c = screenFinish(c, v_uv, u_aspect);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  outColor = vec4(c, 1.0);
}`;
