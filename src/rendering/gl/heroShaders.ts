/**
 * WebGL2 programs for the hero hulls (`heroHulls.ts`). Three small programs bake
 * a model's surface maps once, seen straight down like play; the hull program
 * lights the model with them; the shadow and quad programs lay it into the world.
 *
 * The light rig, materials and placement are the shared model's (`shading.ts`,
 * `meshPlacement.ts`). What a hero adds is surface: occlusion in its gaps, worn
 * edges, grooves and markings, the shade one part casts on another, and the
 * light its own engines and guns throw on its plating.
 */

import { BURST_LIGHT_GLSL } from '../scene/burstLights';
import { MESH_MATERIAL } from '../scene/meshGeometry';
import { PLACEMENT_GLSL } from '../scene/meshPlacement';
import {
  BEACON_GLSL,
  CARGO_GLSL,
  ENAMEL_GLSL,
  ENGINE_IDLE_GLOW,
  glslFloat,
  glslVec3,
  MATERIAL_GLSL,
  RIM_DIRECTION,
  SHADING_GLSL,
} from '../scene/shading';
import { SHIP_DETAIL_REACH } from '../scene/shipDetail';
import {
  BLOW_GLSL,
  CABIN,
  CREW_PAINT_GLSL,
  FILL_LIGHT,
  GLEAM_GLSL,
  HEAT_STAIN_GLSL,
  HULL_PART_GLSL,
  KICKER_LIGHT,
  PAINT_GLSL,
  PILOT_MARK_GLSL,
  SCORCH_DEPTH,
  SCORCH_GLSL,
  SHIP_LIGHT,
  VIVID_GLSL,
} from '../scene/shipLight';
import { ATLAS_WIDTH, HEADER, POST_GLSL } from './glCommon';

/** Side of a model's baked surface maps, in texels. */
export const HERO_MAP = 512;
/** Model height the height map's full range covers. */
const HEIGHT_RANGE = 0.5;
/** Samples along each of the outline's two rims. */
const RIM_TAPS = 5;
/** Most light sources (bells, or guns) one model's maps are baked for. */
export const HERO_LAMPS = 3;

const ATLAS_GLSL = `
uniform highp sampler2D u_atlas;
vec4 atlasTexel(int texel) {
  return texelFetch(u_atlas, ivec2(texel % ${ATLAS_WIDTH}, texel / ${ATLAS_WIDTH}), 0);
}`;

const MAP_GLSL = `
const float HEIGHT_RANGE = ${glslFloat(HEIGHT_RANGE)};
vec2 mapUv(vec2 model) { return model * ${glslFloat(0.5 / SHIP_DETAIL_REACH)} + 0.5; }
`;

/** Bake 1: the model from above, as height and facing. */
export const HERO_RELIEF_VERTEX = `${HEADER}${ATLAS_GLSL}${MAP_GLSL}
uniform int u_base;
out float v_height;
out vec3 v_normal;
void main() {
  int texel = (u_base + gl_VertexID) * 2;
  vec4 t0 = atlasTexel(texel);
  v_height = t0.z;
  v_normal = atlasTexel(texel + 1).xyz;
  gl_Position = vec4(mapUv(t0.xy) * 2.0 - 1.0, 0.5 - t0.z, 1.0);
}`;

export const HERO_RELIEF_FRAGMENT = `${HEADER}${MAP_GLSL}
in float v_height;
in vec3 v_normal;
out vec4 outColor;
void main() {
  vec3 n = normalize(v_normal);
  outColor = vec4(clamp(v_height / HEIGHT_RANGE, 0.0, 1.0), n.xy * 0.5 + 0.5, 1.0);
}`;

/** Bake 2: open sky (occlusion), edge wear, height and coverage. */
export const HERO_SURFACE_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec2 v_uv;
uniform sampler2D u_relief;
out vec4 outColor;
void main() {
  vec4 here = texture(u_relief, v_uv);
  float h = here.r * HEIGHT_RANGE;
  float open = 0.0;
  float around = 0.0;
  const float toModel = ${glslFloat(2 * SHIP_DETAIL_REACH)};
  for (int i = 0; i < 12; i++) {
    float a = (float(i) + 0.5) * ${glslFloat(Math.PI / 6)};
    vec2 dir = vec2(cos(a), sin(a));
    float horizon = 0.0;
    float r = 0.012;
    for (int k = 0; k < 6; k++) {
      vec4 there = texture(u_relief, v_uv + dir * r / toModel);
      horizon = max(horizon, (there.r * HEIGHT_RANGE * there.a - h - 0.004) / r);
      r *= 1.75;
    }
    open += 1.0 - horizon / sqrt(1.0 + horizon * horizon);
    vec4 near = texture(u_relief, v_uv + dir * 0.011 / toModel);
    around += clamp(h - near.r * HEIGHT_RANGE * near.a, -0.02, 0.02);
  }
  outColor = vec4(open / 12.0, clamp(0.5 + around / 12.0 * 28.0, 0.0, 1.0), here.r, here.a);
}`;

/** Bake 3: groove slopes from the markings, and how each bell and gun lights each texel. */
export const HERO_LAMP_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec2 v_uv;
uniform sampler2D u_relief;
uniform sampler2D u_detail;
uniform vec3 u_bells[${HERO_LAMPS}]; // model x, y, reach (0: unused)
uniform vec3 u_guns[${HERO_LAMPS}];
out vec4 outColor;
float lamp(vec3 light, vec2 p, vec3 n) {
  if (light.z <= 0.0) { return 0.0; }
  vec2 to = light.xy - p;
  float d = length(to);
  float facing = 0.35 + 0.65 * max(dot(n, normalize(vec3(to / max(d, 1e-4), 0.45))), 0.0);
  return facing * exp(-d * d / (light.z * light.z));
}
void main() {
  const float texel = ${glslFloat(1 / HERO_MAP)};
  vec4 relief = texture(u_relief, v_uv);
  vec3 n = vec3(relief.gb * 2.0 - 1.0, 0.0);
  n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
  vec2 groove = vec2(
    texture(u_detail, v_uv - vec2(texel, 0.0)).r - texture(u_detail, v_uv + vec2(texel, 0.0)).r,
    texture(u_detail, v_uv - vec2(0.0, texel)).r - texture(u_detail, v_uv + vec2(0.0, texel)).r);
  vec2 p = (v_uv - 0.5) * ${glslFloat(2 * SHIP_DETAIL_REACH)};
  float bells = 0.0;
  float guns = 0.0;
  for (int i = 0; i < ${HERO_LAMPS}; i++) {
    bells += lamp(u_bells[i], p, n);
    guns += lamp(u_guns[i], p, n);
  }
  outColor = vec4(groove * 0.5 + 0.5, min(bells, 1.0), min(guns, 1.0));
}`;

/**
 * The hull itself, drawn multisampled into its tile. All lighting happens in the
 * model's own axes: the lights are turned into them once per hull.
 */
export const HERO_VERTEX = `${HEADER}${ATLAS_GLSL}
layout(location = 0) in vec4 i_a; // x, y, scale, angle
layout(location = 1) in vec4 i_b; // base, count, bank, lift
layout(location = 2) in vec4 i_c; // identity rgb, gloss
layout(location = 3) in vec4 i_d; // albedo, flash, glow, alpha
layout(location = 4) in vec4 i_e; // depth bias, assembly spread, rim strength, hero
layout(location = 5) in vec4 i_f; // cargo fill, cargo lamp, muzzle light, lost health
layout(location = 6) in vec4 i_g; // wing marking, bearing of the last blow, 0, engine level
uniform vec4 u_view; // center x, center y, clip units per world unit x, y
uniform float u_time;
out vec3 v_local;
out vec3 v_normal;
out vec2 v_world;
out vec3 v_worldNormal;
flat out float v_material;
flat out float v_jitter;
flat out vec3 v_strobe;
flat out vec4 v_identity;
flat out vec4 v_look;
flat out vec4 v_cargo;
flat out vec4 v_pilot;
flat out vec3 v_key;
flat out vec3 v_kicker;
flat out vec3 v_fill;
flat out vec2 v_struck;
out vec2 v_out;
flat out vec3 v_eye;
flat out float v_rim;
flat out float v_roll;
${PLACEMENT_GLSL}
${BEACON_GLSL}
${SHADING_GLSL}
/** Undo the hull's turn and bank: a world direction in model axes. */
vec3 toModel(vec3 d, float bank, float angle) {
  float ca = cos(angle), sa = sin(angle), cb = cos(bank), sb = sin(bank);
  vec3 t = vec3(ca * d.x + sa * d.y, -sa * d.x + ca * d.y, d.z);
  return vec3(t.x, cb * t.y + sb * t.z, -sb * t.y + cb * t.z);
}
void main() {
  int texel = (int(i_b.x) + gl_VertexID) * 2;
  vec4 t0 = atlasTexel(texel);
  vec4 t1 = atlasTexel(texel + 1);
  vec3 local = t0.xyz;
  v_local = local;
  if (i_e.y > 0.0) {
    // A deploying hull: the facet starts out along its centroid direction.
    int first = (int(i_b.x) + gl_VertexID - gl_VertexID % 3) * 2;
    vec2 middle = atlasTexel(first).xy + atlasTexel(first + 2).xy + atlasTexel(first + 4).xy;
    float reach = length(middle);
    local = assembleVertex(local, reach > 1e-4 ? middle / reach : vec2(0.0), i_e.y);
  }
  vec3 p = bankVertex(local, i_b.z, i_a.w);
  v_normal = t1.xyz;
  v_material = floor(t1.w + 0.001);
  v_jitter = t1.w - v_material;
  v_strobe = beaconLight(u_time, v_local);
  v_identity = i_c;
  v_look = i_d;
  v_cargo = i_f;
  v_pilot = i_g;
  v_rim = i_e.z;
  // The lights turn further than the hull, so a roll sweeps them across its plating.
  float litBank = i_b.z * ${glslFloat(SHIP_LIGHT.rollTurn)};
  v_key = toModel(KEY_LIGHT, litBank, i_a.w);
  v_kicker = toModel(${glslVec3(KICKER_LIGHT)}, litBank, i_a.w);
  v_fill = toModel(${glslVec3(FILL_LIGHT)}, litBank, i_a.w);
  v_struck = vec2(cos(i_g.y), sin(i_g.y));
  v_out = p.xy;
  v_roll = sin(i_b.z) * ${glslFloat(SHIP_LIGHT.rollLift)};
  v_eye = toModel(vec3(0.0, 0.0, 1.0), i_b.z, i_a.w);
  vec2 world = placeVertex(i_a.xy, p.xy, i_a.z);
  v_world = world;
  v_worldNormal = orientNormal(t1.xyz, i_b.z, i_a.w);
  gl_Position = vec4((world - u_view.xy) * u_view.zw, 0.3 - p.z * 0.5, 1.0);
}`;

export const HERO_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec3 v_local;
in vec3 v_normal;
in vec2 v_world;
in vec3 v_worldNormal;
flat in float v_material;
flat in float v_jitter;
flat in vec3 v_strobe;
flat in vec4 v_identity;
flat in vec4 v_look;
flat in vec4 v_cargo;
flat in vec4 v_pilot;
flat in vec3 v_key;
flat in vec3 v_kicker;
flat in vec3 v_fill;
flat in vec2 v_struck; // unit world direction from the hull's centre to the last blow
in vec2 v_out;         // place on the banked hull, world axes, model units
flat in vec3 v_eye;
flat in float v_rim;
flat in float v_roll;
uniform sampler2D u_surface; // open sky, edge wear, height, coverage
uniform sampler2D u_lamps;   // groove slope x, y, bell light, gun light
uniform sampler2D u_detail;  // tone, pale marking, callsign marking, grain
uniform vec4 u_markBox;      // where the pilot's marking goes on each side, model x0, y0, x1, y1
uniform vec3 u_cabin;        // the seat under the glass: model x, |y| and its lamp's reach
uniform float u_fine;        // 0..1: how much of the fine marking this hull is drawn large enough to show
out vec4 outColor;
${SHADING_GLSL}
${MATERIAL_GLSL}
${ENAMEL_GLSL}
${HULL_PART_GLSL}
${CREW_PAINT_GLSL}
${GLEAM_GLSL}
${HEAT_STAIN_GLSL}
${PILOT_MARK_GLSL}
${CARGO_GLSL}
${PAINT_GLSL}
${VIVID_GLSL}
${SCORCH_GLSL}
${BURST_LIGHT_GLSL}
${BLOW_GLSL}
/** The shade other parts cast here: walk the height map toward the key light. */
float keyShadow(vec3 p) {
  float shade = 0.0;
  float step = 0.016;
  float t = 0.016;
  for (int i = 0; i < 13; i++) {
    vec3 q = p + v_key * t;
    vec4 s = textureLod(u_surface, mapUv(q.xy), 2.0);
    shade = max(shade, smoothstep(0.004, 0.03 + t * 0.2, s.b * HEIGHT_RANGE * s.a - q.z));
    t += step;
    step *= 1.13;
  }
  return 1.0 - shade;
}
/** The hull's broad form here: the slope of its blurred height, so a pod reads as one lit volume. */
vec2 formSlope(vec2 p) {
  const float reach = 0.055;
  vec4 a = textureLod(u_surface, mapUv(p - vec2(reach, 0.0)), 4.0);
  vec4 b = textureLod(u_surface, mapUv(p + vec2(reach, 0.0)), 4.0);
  vec4 c = textureLod(u_surface, mapUv(p - vec2(0.0, reach)), 4.0);
  vec4 d = textureLod(u_surface, mapUv(p + vec2(0.0, reach)), 4.0);
  return vec2(a.b * a.a - b.b * b.a, c.b * c.a - d.b * d.a) * HEIGHT_RANGE / (2.0 * reach);
}
/** What a polished surface mirrors: a dark floor, a cool horizon band and a bright key quarter. */
vec3 surroundings(vec3 r) {
  float up = dot(r, v_eye);
  float key = max(dot(r, v_key), 0.0);
  vec3 c = mix(vec3(0.02, 0.035, 0.07), vec3(0.15, 0.2, 0.3), smoothstep(-0.5, 0.5, up));
  c += vec3(0.42, 0.5, 0.62) * smoothstep(0.35, 0.8, key);
  return c + vec3(1.0, 0.95, 0.86) * pow(key, 10.0) * 1.1;
}
void main() {
  vec2 uv = mapUv(v_local.xy);
  vec4 surface = texture(u_surface, uv);
  vec4 lamps = texture(u_lamps, uv);
  // A hull drawn small shows its big colour blocks and lets the fine print go, before it can shimmer.
  vec4 detail = texture(u_detail, uv, (1.0 - u_fine) * 1.6);
  float fine = 0.4 + 0.6 * u_fine;
  vec3 base;
  float gloss;
  vec3 emissive;
  float m = v_material;
  resolveSurface(m, v_jitter, v_identity.rgb, v_look.x, v_identity.a, v_look.z, base, gloss, emissive);
  hullPart(m, v_jitter, v_identity.rgb, base, gloss);
  bool lamp = m == ${MESH_MATERIAL.emissive}.0 || m == ${MESH_MATERIAL.trim}.0 || m == ${MESH_MATERIAL.beacon}.0;
  if (m == ${MESH_MATERIAL.beacon}.0) {
    emissive *= v_strobe;
  } else if (m == ${MESH_MATERIAL.cargo}.0) {
    fillCargoCell(v_jitter, v_cargo.x, v_cargo.y, base, gloss, emissive);
  }
  float metal = m == ${MESH_MATERIAL.metal}.0 ? 1.0 : 0.0;
  float glass = m == ${MESH_MATERIAL.glass}.0 ? 1.0 : 0.0;
  float ceiling = isCrewPaint(m) ? ${glslFloat(SHIP_LIGHT.paintCeiling)} : ${glslFloat(SHIP_LIGHT.bareCeiling)};
  if (!lamp && glass < 0.5) {
    base = vividPaint(base);
    // Markings: enamel in the callsign color, pale livery and the pilot's own wing marking, amber
    // where enamel and livery both lie.
    base = mix(base, crewEnamel(v_identity.rgb), detail.b);
    vec2 span = (vec2(v_local.x, abs(v_local.y)) - u_markBox.xy) / (u_markBox.zw - u_markBox.xy);
    float pale = max(detail.g, isCrewPaint(m) ? pilotMark(span, v_pilot.x) : 0.0);
    pale *= mix(${glslFloat(SHIP_LIGHT.livery)}, 0.75, detail.b);
    base = mix(base, mix(mix(${glslVec3(SHIP_LIGHT.liveryPaint)}, v_identity.rgb, ${glslFloat(SHIP_LIGHT.liveryCrew)}), vec3(0.95, 0.6, 0.12), detail.b), pale);
    ceiling = mix(ceiling, ${glslFloat(SHIP_LIGHT.bareCeiling)}, pale);
    base *= 1.0 + (detail.r * 2.0 - 1.0) * ${glslFloat(SHIP_LIGHT.panel)} * fine;
    base *= 1.0 - 0.26 * clamp(1.0 - surface.g * 2.0, 0.0, 1.0);
  }
  base = m == ${MESH_MATERIAL.metal}.0 ? heatStain(base, lamps.b) : base;
  // Paint and ceramic chip to bare steel along worn edges, where the grain runs thin, and scorch by the bells.
  float bare = 0.0;
  if (metal < 0.5 && glass < 0.5 && !lamp) {
    bare = ${glslFloat(SHIP_LIGHT.wear)} * smoothstep(0.3, 0.75, surface.g * 2.0 - 1.0 + (detail.a - 0.5) * 1.5);
    base = mix(base, heatStain(vec3(0.44, 0.46, 0.5), lamps.b), bare);
    base *= 1.0 - 0.42 * smoothstep(0.5, 0.95, lamps.b);
  }
  // Lost hull is burnt into the plating, with the last of the heat round the edge of each burn.
  float burn = lamp ? 0.0 : hullScorch(v_local.xy, v_cargo.w);
  base *= 1.0 - ${glslFloat(SCORCH_DEPTH)} * burn;
  gloss *= 1.0 - burn;
  emissive += vec3(1.0, 0.36, 0.08) * burn * (1.0 - burn) * 2.2 * v_cargo.w;
  float open = surface.r;
  vec3 n = normalize(v_normal);
  n = normalize(n + vec3((lamps.rg * 2.0 - 1.0) * 1.6 * fine * ${glslFloat(SHIP_LIGHT.panel)} * (1.0 - glass) + formSlope(v_local.xy) * ${glslFloat(SHIP_LIGHT.form)}
    + v_local.xy * vec2(${SHIP_LIGHT.dome.map(glslFloat).join(', ')}), 0.0));
  float shadow = keyShadow(v_local);
  float lambert = max(dot(n, v_key), 0.0) * shadow;
  float facing = clamp(dot(n, v_eye), 0.0, 1.0);
  vec3 h = normalize(v_key + v_eye);
  float exposure = clamp(1.0 + v_roll * v_local.y, ${glslFloat(SHIP_LIGHT.rollFloor)}, ${glslFloat(SHIP_LIGHT.rollCeiling)});
  vec3 ambient = mix(${glslVec3(SHIP_LIGHT.ambientLow)}, ${glslVec3(SHIP_LIGHT.ambientHigh)}, facing) * open * open;
  vec3 light = (ambient + ${glslVec3(SHIP_LIGHT.key)} * ${glslFloat(SHIP_LIGHT.keyGain)} * pow(lambert, ${glslFloat(SHIP_LIGHT.keyPower)})) * exposure;
  light += ${glslVec3(SHIP_LIGHT.key)} * ${glslFloat(SHIP_LIGHT.rollSheen)} * clamp(exposure - 1.0, 0.0, 1.0) * facing * open;
  // The warm kicker rakes the flanks the key cannot reach; flat decks never take it.
  float kick = max(dot(n, v_kicker), 0.0);
  light += ${glslVec3(SHIP_LIGHT.kicker)} * ${glslFloat(SHIP_LIGHT.kickerGain)} * kick * kick * kick * (1.0 - lambert) * open;
  vec3 color = paintShoulder(base * light * (1.0 - 0.45 * metal), ceiling);
  // The fill reaches where the key cannot, in cool light tinted by the pilot's colour.
  float fill = ${glslFloat(SHIP_LIGHT.fillGain)} * mix(${glslFloat(SHIP_LIGHT.fillWrap)}, 1.0, max(dot(n, v_fill), 0.0)) * (0.4 + 0.6 * exposure) * (0.3 + 0.7 * open);
  color += (base + ${glslFloat(SHIP_LIGHT.fillBase)}) * mix(${glslVec3(SHIP_LIGHT.fill)}, v_identity.rgb, ${glslFloat(SHIP_LIGHT.fillCrew)}) * fill;
  // Each material's own highlight slides over the plating as the ship turns and banks.
  color += hullGleam(n, h, normalize(v_fill + v_eye), m, bare, base, mix(0.5, detail.a, fine), shadow) * exposure * (1.0 - glass) * (1.0 - burn);
  vec3 mirror = surroundings(reflect(-v_eye, n)) * open * mix(0.2, 1.0, smoothstep(0.0, 0.5, lambert)) * exposure;
  float fresnel = pow(1.0 - facing, 4.0);
  color += mirror * mix(vec3(0.05 + 0.3 * fresnel) * gloss, base * 0.7, metal);
  // Canopy: near-black glass that glows where the key light passes through it to the far side,
  // under a crisp-edged patch of mirrored sky and one hot glint in it. The patch covers the side
  // toward the key, so it slides across the glass as the hull turns and banks.
  if (glass > 0.5) {
    float key = dot(reflect(-v_eye, n), v_key);
    float through = smoothstep(0.75, -0.25, dot(n, v_key));
    float sky = smoothstep(0.2, 0.26, key) * (0.3 + 0.9 * smoothstep(0.2, 0.95, key));
    float glint = smoothstep(0.9, 0.95, key);
    // The cockpit is lit: a warm lamp over each seat, and the pilot's helmet in it.
    vec2 seat = (vec2(v_local.x, abs(v_local.y)) - u_cabin.xy) / u_cabin.z;
    float lampLight = exp(-dot(seat, seat) * 1.6) * clamp(v_look.z / ${glslFloat(ENGINE_IDLE_GLOW)}, 0.0, 1.0);
    float r = length(seat) / ${glslFloat(CABIN.helmetSize)};
    float edge = max(fwidth(r), 0.08);
    float helmet = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, r);
    float visor = helmet * smoothstep(0.2, 0.55, seat.x / ${glslFloat(CABIN.helmetSize)});
    vec3 inside = ${glslVec3(CABIN.lamp)} * mix(1.0, 0.25, smoothstep(1.0, 1.7, r) * (1.0 - smoothstep(1.7, 2.4, r)));
    inside = mix(inside, ${glslVec3(CABIN.helmet)} * (1.15 - 0.5 * r * r), helmet);
    inside = mix(inside, v_identity.rgb * 0.5, visor);
    color = mix(${glslVec3(SHIP_LIGHT.glass)}, v_identity.rgb * v_identity.rgb, 0.3) * (0.16 + 0.34 * through)
      + inside * lampLight * ${glslFloat(CABIN.gain)} * (1.0 - 0.6 * sky)
      + mirror * (0.14 + 0.7 * fresnel)
      + (vec3(0.42, 0.62, 0.8) * sky + vec3(1.0, 0.97, 0.92) * 1.6 * glint) * (0.4 + 0.6 * shadow) * 0.85 + emissive * 0.4;
  } else {
    color += emissive;
  }
  // The hull's own fire: hot spill round the bells that dies with the throttle, and the guns' flash.
  float bells = pow(lamps.b, 1.4) * v_pilot.w;
  // An idling engine lights its plating in the pilot's colour; a hot bell, in its own.
  float bellHeat = max(0.0, (v_look.z - ${glslFloat(ENGINE_IDLE_GLOW)}) / ${glslFloat(1 - ENGINE_IDLE_GLOW)});
  vec3 flame = mix(v_identity.rgb, ${glslVec3(SHIP_LIGHT.bellHot)}, clamp(lamps.b * 1.3, 0.0, 1.0) * bellHeat);
  // Firelight is strong enough to show its own colour on any paint: teal glows amber, not green.
  vec3 warmed = mix(base, vec3(dot(base, vec3(0.3, 0.5, 0.2))), 0.75);
  color += flame * bells * (${glslFloat(SHIP_LIGHT.bellWash)} + ${glslFloat(SHIP_LIGHT.bellGain)} * warmed) * (0.3 + 0.7 * open);
  color += ${glslVec3(SHIP_LIGHT.muzzle)} * lamps.a * v_cargo.z * (${glslFloat(SHIP_LIGHT.muzzleWash)} + ${glslFloat(SHIP_LIGHT.muzzleGain)} * base);
  // The world's fires, a furnace or a rock bursting, light the plating turned toward them.
  color += burstLight(v_world, normalize(v_worldNormal), 0.0) * (base * ${glslFloat(SHIP_LIGHT.burstBase)} + ${glslFloat(SHIP_LIGHT.burstWash)});
  // A thin crew-colored rim on faces that turn away from the eye.
  color += v_identity.rgb * fresnel * 0.12 * v_rim * open;
  // A blow flares the struck side alone, so the hull keeps its shading and its pilot's colour.
  float blow = v_look.y * v_look.y;
  if (blow > 0.0) {
    float side = blowShare(v_out, v_struck, normalize(v_worldNormal).xy);
    vec2 at = v_out - v_struck * 0.8;
    color += blow * (${glslVec3(SHIP_LIGHT.blow)} * side * (${glslFloat(SHIP_LIGHT.blowWash)} + ${glslFloat(SHIP_LIGHT.blowGain)} * base)
      + ${glslVec3(SHIP_LIGHT.blowSpot)} * ${glslFloat(SHIP_LIGHT.blowSpotGain)} * exp(-dot(at, at) * 9.0));
  }
  // Tone-mapped before the samples resolve, so bright edges blend instead of stepping.
  color = vec3(tonemapShoulder(color.r), tonemapShoulder(color.g), tonemapShoulder(color.b));
  outColor = vec4(color * v_look.w, v_look.w);
}`;

/**
 * The hull's shadow on the floor: its own silhouette, read from a coarse level
 * of its coverage map so the edge is soft, rolled and turned with the hull and
 * set down away from the key; plus a tight contact shade straight below.
 */
export const HERO_SHADOW_VERTEX = `${HEADER}
uniform vec4 u_view;
uniform vec4 u_place; // x, y, scale, angle
uniform vec4 u_cast;  // offset x, y, bank, 0
out vec2 v_model;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  v_model = corner * 1.7;
  vec2 turned = vec2(cos(u_place.w) * v_model.x - sin(u_place.w) * v_model.y,
                     sin(u_place.w) * v_model.x + cos(u_place.w) * v_model.y);
  gl_Position = vec4((u_place.xy + turned * u_place.z - u_view.xy) * u_view.zw, 0.5, 1.0);
}`;

export const HERO_SHADOW_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec2 v_model;
uniform sampler2D u_surface;
uniform vec4 u_place;
uniform vec4 u_cast;
uniform float u_alpha;
out vec4 outColor;
float cover(vec2 model, float level) {
  return textureLod(u_surface, mapUv(model), level).a;
}
void main() {
  float ca = cos(u_place.w), sa = sin(u_place.w);
  vec2 away = vec2(ca * u_cast.x + sa * u_cast.y, -sa * u_cast.x + ca * u_cast.y);
  float squash = 1.0 / max(cos(u_cast.z), 0.5);
  vec2 dropped = v_model - away;
  dropped.y *= squash;
  float drop = 0.0;
  float contact = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i < 2 ? -1.0 : 1.0, (i & 1) == 0 ? -1.0 : 1.0);
    drop += cover(dropped + o * 0.035, 4.6);
    contact += cover(v_model * vec2(1.0, squash) + o * 0.03, 4.0);
  }
  float shade = max(drop * 0.25 * 0.62, contact * 0.25 * 0.8);
  outColor = vec4(0.0, 0.0, 0.0, shade * u_alpha);
}`;

/** Lay the finished tiles over the composited world, supersampled down, the local hull last. */
export const HERO_QUAD_VERTEX = `${HEADER}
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

export const HERO_QUAD_FRAGMENT = `${HEADER}
in vec2 v_uv;
in vec2 v_screen;
uniform float u_span;
uniform vec4 u_rim; // rim color, rim width in tile uv
uniform float u_kicker; // strength of the warm rim on the far side
uniform sampler2D u_hero;
uniform sampler2D u_bloom;
uniform float u_bloomGain;
uniform float u_aspect;
out vec4 outColor;
${POST_GLSL}
vec4 tile(vec2 uv) { return texture(u_hero, clamp(uv, vec2(0.0), vec2(u_span))); }
void main() {
  // Four bilinear taps average the texels under this canvas pixel.
  vec2 dx = dFdx(v_uv) * 0.25;
  vec2 dy = dFdy(v_uv) * 0.25;
  vec4 h = (tile(v_uv + dx + dy) + tile(v_uv + dx - dy) + tile(v_uv - dx + dy) + tile(v_uv - dx - dy)) * 0.25;
  if (h.a <= 0.0) { discard; }
  // Two rims that glow inward from the outline: crew-colored where the key strikes, warm on the
  // far side. Each is a ramp over several taps, so the line has a soft inner edge at any size.
  vec2 toward = vec2(${glslFloat(-RIM_DIRECTION[0])}, ${glslFloat(RIM_DIRECTION[1])}) * u_rim.w;
  float open = 0.0;
  float far = 0.0;
  for (int i = 1; i <= ${RIM_TAPS}; i++) {
    float reach = float(i) * ${glslFloat(1 / RIM_TAPS)};
    open += 1.0 - tile(v_uv + toward * reach).a;
    far += 1.0 - tile(v_uv - toward * reach * 0.6).a;
  }
  open *= ${glslFloat(1 / RIM_TAPS)};
  // The warm glint lives where the outline is furthest from the key and dies out along the flanks.
  vec2 out2 = (v_uv / u_span - 0.5) * 2.0;
  far *= ${glslFloat(1 / RIM_TAPS)} * smoothstep(0.1, 0.75, dot(out2, -normalize(toward)));
  vec3 c = h.rgb + (u_rim.rgb * open + ${glslVec3(SHIP_LIGHT.kicker)} * u_kicker * far) * h.a;
  c += texture(u_bloom, v_screen).rgb * u_bloomGain * 0.35 * h.a;
  c = screenFinish(c, v_screen, u_aspect);
  outColor = vec4(c, h.a);
}`;
