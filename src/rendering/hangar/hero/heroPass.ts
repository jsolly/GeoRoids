/**
 * The WebGL2 pass that draws hero models (art canon, "Menu stage in both
 * backends"), shared by the hangar and the title: the key's shadow map, a
 * depth lay so each pixel is lit once, and the models lit by the GLSL of
 * `heroLight.ts` with contact shadow from their occlusion grids.
 *
 * It works in hero space (z up, one hull radius to the unit, the deck at
 * `STAGE_FLOOR_Z`); the caller's camera carries the matrix from there to clip,
 * so the hangar's bay and the title's wider world share one shader.
 */

import { type Rgb, SHADING_GLSL } from '../../scene/shading';
import { STAGE_FLOOR_Z } from '../hangarModel';
import { caughtUp, linkProgram, made } from './glProgram';
import { CABIN_IDLE } from './heroCrew';
import {
  type DeckState,
  HERO_LIGHT,
  HERO_LIGHT_GLSL,
  type HeroLamp,
  type HeroMood,
  LAMP_OUT,
} from './heroLight';
import { type KeyView, type RasterPose, SHADOW_BIAS } from './heroRaster';
import { HERO_FLOATS, type HeroShape, PLATE_FLOATS } from './heroShape';
import { GROUND, OCCLUSION, type OcclusionGrid } from './occlusion';
import type { Vec3 } from './solid';
import { PEDESTAL } from './stageSet';

const HEADER = `#version 300 es
precision highp float;
precision highp sampler3D;
precision highp sampler2DShadow;
`;

const f = (value: number) => value.toFixed(5);

/** Shadow map side, in texels. */
const SHADOW_SIZE = 2048;
/** Where the key's shadow is read round a point, in texels: wide enough that no edge shows its steps. */
const SHADOW_TAPS = [
  [-0.6, -1.9],
  [1.4, -1.5],
  [-2.1, -0.4],
  [0.3, -0.3],
  [2.2, 0.3],
  [-1.2, 1.2],
  [0.7, 1.6],
  [-0.2, 2.4],
] as const;

const SHADOW_VERTEX = `${HEADER}
layout(location = 0) in vec3 a_position;
uniform mat4 u_model;
uniform mat4 u_key;
void main() {
  gl_Position = u_key * (u_model * vec4(a_position, 1.0));
}`;

const EMPTY_FRAGMENT = `${HEADER}
void main() {}`;

const HERO_VERTEX = `${HEADER}
invariant gl_Position;
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_info; // material and tone, distance to the nearest hard edge
layout(location = 3) in vec2 a_bake; // open sky over the point, light its own lamps spill there
layout(location = 4) in vec2 a_spot; // along and across the plate it lies on
layout(location = 5) in vec3 a_plate; // the plate's length and width, how worn it is
uniform mat4 u_viewProjection;
uniform mat4 u_model;
uniform vec2 u_shake;
uniform float u_reflect;
centroid out vec3 v_normal;
centroid out float v_tone;
centroid out float v_edge;
centroid out vec2 v_bake;
centroid out vec2 v_spot;
flat out vec3 v_plate;
centroid out vec3 v_position;
centroid out vec3 v_world;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  if (u_reflect > 0.5) {
    world.z = ${f(2 * STAGE_FLOOR_Z)} - world.z;
  }
  vec4 clip = u_viewProjection * world;
  gl_Position = clip + vec4(u_shake * clip.w, 0.0, 0.0);
  v_normal = a_normal;
  v_tone = a_info.x;
  v_edge = a_info.y;
  v_bake = a_bake;
  v_spot = a_spot;
  v_plate = a_plate;
  v_position = a_position;
  v_world = world.xyz;
}`;

const HERO_FRAGMENT = `${HEADER}
${SHADING_GLSL}
${HERO_LIGHT_GLSL}
uniform sampler2DShadow u_shadow;
uniform sampler3D u_whole;
uniform sampler3D u_alone;
uniform vec4 u_wholeGrid; // origin, cell; a zero cell means there is none
uniform vec4 u_aloneGrid;
uniform mat4 u_key;
uniform mat4 u_model;
uniform mat3 u_toShade; // hero space to shading axes
uniform vec3 u_eye;
uniform vec3 u_identity;
uniform vec3 u_seam;
uniform vec4 u_deck;
uniform vec4 u_mood; // key, fill, rim, mirrored surroundings
uniform vec4 u_under; // rgb, warm lamps
uniform vec4 u_warm; // unit direction to the warm light, how hard it catches edges
uniform vec3 u_keyColor;
uniform vec3 u_rimFrom; // unit direction to the rim light
uniform vec4 u_lampAt; // hero space, reach
uniform vec3 u_lampColor;
uniform float u_contact;
uniform float u_lampShadow; // 1 when the shadow map was cast from the lamp, not the key
uniform vec4 u_haze; // rgb, share
uniform vec4 u_groundGrid; // what stands on this deck: its grid, in u_whole
uniform mat4 u_ground; // hero space to that model's own
uniform float u_alpha;
uniform float u_perPixel;
uniform float u_glow;
uniform float u_out;
uniform float u_highlight;
uniform float u_flash;
uniform float u_reflect;
uniform vec2 u_mirror; // how much of a mirrored model shows in the deck, and how fast it fades below it
uniform float u_fog;
uniform float u_shadowed;
uniform float u_clear; // 1 for a pane drawn over what is behind it
centroid in vec3 v_normal;
centroid in float v_tone;
centroid in float v_edge;
centroid in vec2 v_bake;
centroid in vec2 v_spot;
flat in vec3 v_plate;
centroid in vec3 v_position;
centroid in vec3 v_world;
out vec4 outColor;
float openness(sampler3D grid, vec4 place, vec3 p, vec3 n) {
  vec3 size = vec3(textureSize(grid, 0));
  vec3 at = (p - place.xyz) / place.w + 0.5;
  float near = texture(grid, (at + n * ${f(OCCLUSION.nearCells)}) / size).r * ${f(OCCLUSION.nearGain)};
  float far = texture(grid, (at + n * ${f(OCCLUSION.farCells)}) / size).g * ${f(0.5 * OCCLUSION.farGain)};
  return max(${f(OCCLUSION.floor)}, 1.0 - near - far);
}
float ground(vec3 world) {
  vec3 size = vec3(textureSize(u_whole, 0));
  vec3 at = ((u_ground * vec4(world, 1.0)).xyz - u_groundGrid.xyz) / u_groundGrid.w + 0.5;
  vec3 up = normalize(u_ground[2].xyz) / u_groundGrid.w;
  float filled = 0.0;
${GROUND.map(([height, weight]) => `  filled += texture(u_whole, (at + up * ${f(height)}) / size).g * ${f(0.5 * weight)};`).join('\n')}
  return max(${f(OCCLUSION.floor)}, 1.0 - filled);
}
float keyLight(vec3 p, vec3 n) {
  vec4 at = u_key * (u_model * vec4(p + n * ${f(SHADOW_BIAS)}, 1.0));
  vec3 uvz = at.xyz * 0.5 + 0.5;
  if (any(lessThan(uvz.xy, vec2(0.0))) || any(greaterThan(uvz.xy, vec2(1.0)))) {
    return 1.0;
  }
  float lit = 0.0;
${SHADOW_TAPS.map(([x, y]) => `  lit += texture(u_shadow, uvz + vec3(${f(x / SHADOW_SIZE)}, ${f(y / SHADOW_SIZE)}, 0.0));`).join('\n')}
  return lit / ${f(SHADOW_TAPS.length)};
}
vec3 unitOr0(vec3 v) {
  float long_ = length(v);
  return long_ > 0.0 ? v / long_ : vec3(0.0);
}
void main() {
  // A mirrored model shows only through the deck: where the sight line meets its plane.
  float mirrored = 0.0;
  if (u_reflect > 0.5) {
    float depth = ${f(STAGE_FLOOR_Z)} - v_world.z;
    float t = (u_eye.z - ${f(STAGE_FLOOR_Z)}) / (u_eye.z - v_world.z);
    vec2 through = u_eye.xy + (v_world.xy - u_eye.xy) * t;
    if (depth < 0.0 || length(through) > ${f(PEDESTAL.radius)}) {
      discard;
    }
    mirrored = u_mirror.x * exp(-depth * u_mirror.y);
  }
  vec3 world = v_world;
  if (u_reflect > 0.5) {
    world.z = ${f(2 * STAGE_FLOOR_Z)} - world.z;
  }
  vec3 view = normalize((u_reflect > 0.5 ? vec3(u_eye.xy, ${f(2 * STAGE_FLOOR_Z)} - u_eye.z) : u_eye) - world);
  // Models are only ever turned, moved and scaled evenly.
  mat3 turn = mat3(u_model) / length(u_model[0].xyz);
  // The way in from the facet's hard edge: how the distance to it grows across the picture.
  vec3 px = dFdx(v_position);
  vec3 py = dFdy(v_position);
  vec3 face = cross(px, py);
  vec3 inward = (cross(py, face) * dFdx(v_edge) + cross(face, px) * dFdy(v_edge)) / max(1e-20, dot(face, face));
  float grows = length(inward);
  inward = grows > 0.1 ? inward / grows : vec3(0.0);
  // The ways along and across the plate, found alike.
  vec3 runAlong = vec3(0.0);
  vec3 runAcross = vec3(0.0);
  if (v_plate.x > 0.0) {
    runAlong = unitOr0(cross(py, face) * dFdx(v_spot.x) + cross(face, px) * dFdy(v_spot.x));
    runAcross = unitOr0(cross(py, face) * dFdx(v_spot.y) + cross(face, px) * dFdy(v_spot.y));
  }
  vec3 n = normalize(v_normal);
  vec3 nx = dFdx(n);
  vec3 ny = dFdy(n);
  float curve = min(1.5, 0.7 * sqrt(dot(nx, nx) + dot(ny, ny)));
  vec3 turned = turn * n;
  turned *= gl_FrontFacing == (u_reflect < 0.5) ? 1.0 : -1.0;
  // A rounded face still shows its own light where its shared normal leans past the horizon.
  turned = normalize(turned - view * min(0.0, dot(turned, view)));
  n = transpose(turn) * turned;
  int material = int(v_tone + 0.001);
  float open = 1.0;
  if (u_aloneGrid.w > 0.0 || u_wholeGrid.w > 0.0) {
    float seated = u_wholeGrid.w > 0.0 ? 1.0 - clamp(u_out, 0.0, 1.0) : 0.0;
    open = 0.0;
    if (seated > 0.0) {
      open += seated * openness(u_whole, u_wholeGrid, v_position, n);
    }
    if (seated < 1.0) {
      open += (1.0 - seated) * (u_aloneGrid.w > 0.0 ? openness(u_alone, u_aloneGrid, v_position, n) : 1.0);
    }
  }
  if (u_groundGrid.w > 0.0 && turned.z > 0.5) {
    open *= ground(v_world);
  }
  float flash = 0.0;
  if (u_flash > 0.0) {
    float d = length(v_position - u_seam) / ${f(HERO_LIGHT.flashReach)};
    flash = u_flash * exp(-d * d);
  }
  float shaded = u_shadowed > 0.5 ? keyLight(v_position, n) : 1.0;
  vec3 lit = shadeHero(material, v_tone - float(material), v_edge, v_position, n,
      inward, turn, u_toShade, world, normalize(transpose(mat3(u_model)) * view), view, u_perPixel / gl_FragCoord.w, curve,
      mix(shaded, 1.0, u_lampShadow), open, u_identity,
      u_glow * (1.0 + 0.4 * min(u_highlight, 1.0)), u_highlight, flash, u_deck, u_mood, u_under, u_warm, u_keyColor, u_rimFrom, u_contact,
      u_lampAt, vec4(u_lampColor, mix(1.0, shaded, u_lampShadow)), v_bake, v_spot, v_plate, runAlong, runAcross);
  vec3 color = vec3(tonemapShoulder(lit.r), tonemapShoulder(lit.g), tonemapShoulder(lit.b));
  if (u_fog > 0.5) {
    color = bayFog(color, v_world.xy);
  }
  vec3 lit_ = color;
  color = mix(color, u_haze.rgb, u_haze.a);
  float alpha = u_alpha * (u_reflect > 0.5 ? mirrored : 1.0);
  if (u_clear > 0.5) {
    // What the pane mirrors lies over the view through it.
    float cover = glassCover(v_position, n, transpose(turn) * view);
    outColor = vec4(mix(lit_, u_haze.rgb * cover, u_haze.a) * alpha, cover * alpha);
    return;
  }
  outColor = vec4(color * alpha, alpha);
}`;

interface Mesh {
  readonly vao: WebGLVertexArrayObject;
  readonly buffers: readonly [WebGLBuffer, WebGLBuffer];
  readonly count: number;
}

interface GridTexture {
  readonly texture: WebGLTexture;
  readonly place: readonly [number, number, number, number];
}

const NO_GRID = [0, 0, 0, 0] as const;
/** How much `sendAhead` sends at once. */
const SEND_BYTES = 4_000_000;

/** One piece of a hero body; `alone` is a set piece's own contact shadow, or null without one. */
export interface HeroPart extends HeroShape {
  readonly seam: Vec3;
  readonly alone: OcclusionGrid | null;
  /** A pane: it casts no shadow, and is drawn last, over what is seen through it. */
  readonly clear?: boolean;
  /** A part of the crew or its tub: model space taken into the pilot's seat, unless its pose has it elsewhere. */
  readonly seat?: Float32Array | null;
}

/** Pieces placed for one frame. */
export interface HeroBody {
  readonly parts: readonly HeroPart[];
  readonly poses: readonly RasterPose[];
  /** Contact shadow with every part seated, or null when they are not one model. */
  readonly whole: OcclusionGrid | null;
}

export interface HeroCamera {
  /** Hero space to clip, column-major. */
  readonly viewProjection: Float32Array;
  /** Hero space to shading axes (x right, y down, z toward the viewer), column-major. */
  readonly toShade: Float32Array;
  /** The eye in hero space. */
  readonly eye: Vec3;
  /** Hero units one canvas pixel spans at one unit of clip depth. */
  readonly perPixel: number;
  /** Screen shake in clip units. */
  readonly shake: readonly [number, number];
}

/** A model standing over a deck: its grid, and hero space taken into the model's own (column-major). */
export interface StandingModel {
  readonly grid: OcclusionGrid;
  readonly toModel: Float32Array;
}

/** How a body is lit and shown this frame. */
/** How much of a model a polished deck shows, and how fast that fades with the depth below it. */
interface DeckMirror {
  readonly share: number;
  readonly fade: number;
}

export interface HeroShow {
  readonly identity: Readonly<Rgb>;
  /** Engine throat heat, 1 at idle. */
  readonly glow: number;
  readonly mood: HeroMood;
  readonly deck: DeckState;
  /** A small light standing by the body this frame. */
  readonly lamp?: HeroLamp;
  /** 0..1 coverage. */
  readonly alpha: number;
  /** What stands on this body: it lays its contact shadow on every face turned up to it. */
  readonly standing?: StandingModel;
  /** Whose shadow `castShadow` last drew: the key's unless the lamp outshines it. */
  readonly shadow?: 'key' | 'lamp';
  /** Lit as if nothing stood in the key's way: bodies too far off to show a shadow. */
  readonly unshadowed?: boolean;
  /** The set round a turntable: no cast shadow, fading into the dark. */
  readonly fog?: boolean;
  /** Draw it mirrored in the deck, this clear. */
  readonly mirror?: DeckMirror;
}

export class HeroPass {
  private readonly hero;
  private readonly depth;
  private readonly shadow;
  private readonly shadowMap: WebGLTexture;
  private readonly shadowTarget: WebGLFramebuffer;
  private readonly blankGrid: GridTexture;
  private readonly meshes = new Map<Float32Array, Mesh>();
  private readonly grids = new Map<OcclusionGrid, GridTexture>();
  private readonly keyMatrix = new Float32Array(16);

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.hero = linkProgram(gl, HERO_VERTEX, HERO_FRAGMENT, [
      'u_viewProjection',
      'u_model',
      'u_shake',
      'u_reflect',
      'u_mirror',
      'u_cabin',
      'u_burning',
      'u_seat',
      'u_still',
      'u_seated',
      'u_clear',
      'u_shadow',
      'u_whole',
      'u_alone',
      'u_wholeGrid',
      'u_aloneGrid',
      'u_key',
      'u_toShade',
      'u_eye',
      'u_identity',
      'u_seam',
      'u_deck',
      'u_mood',
      'u_under',
      'u_warm',
      'u_keyColor',
      'u_rimFrom',
      'u_contact',
      'u_lampAt',
      'u_lampColor',
      'u_lampShadow',
      'u_haze',
      'u_groundGrid',
      'u_ground',
      'u_alpha',
      'u_perPixel',
      'u_glow',
      'u_out',
      'u_highlight',
      'u_flash',
      'u_fog',
      'u_shadowed',
    ]);
    this.depth = linkProgram(gl, HERO_VERTEX, EMPTY_FRAGMENT, [
      'u_viewProjection',
      'u_model',
      'u_shake',
      'u_reflect',
    ]);
    this.shadow = linkProgram(gl, SHADOW_VERTEX, EMPTY_FRAGMENT, ['u_model', 'u_key']);
    this.shadowMap = made(gl.createTexture());
    gl.bindTexture(gl.TEXTURE_2D, this.shadowMap);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
      [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
    ] as const) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    this.shadowTarget = made(gl.createFramebuffer());
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowMap, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.blankGrid = this.uploadGrid({
      origin: [0, 0, 0],
      cell: 1,
      size: [1, 1, 1],
      data: new Uint8Array(2),
    });
  }

  private mesh({ vertices, index }: HeroShape): Mesh {
    const known = this.meshes.get(vertices);
    if (known) {
      return known;
    }
    const gl = this.gl;
    const vao = made(gl.createVertexArray());
    const buffers = [made(gl.createBuffer()), made(gl.createBuffer())] as const;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0]);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[1]);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    for (const [location, size, offset] of [
      [0, 3, 0],
      [1, 3, 3],
      [2, 2, 6],
      [3, 2, 8],
      [4, 2, PLATE_FLOATS],
      [5, 3, PLATE_FLOATS + 2],
    ] as const) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, HERO_FLOATS * 4, offset * 4);
    }
    const mesh = { vao, buffers, count: index.length };
    this.meshes.set(vertices, mesh);
    return mesh;
  }

  private uploadGrid(grid: OcclusionGrid): GridTexture {
    const gl = this.gl;
    const texture = made(gl.createTexture());
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG8, ...grid.size, 0, gl.RG, gl.UNSIGNED_BYTE, grid.data);
    for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
      gl.texParameteri(gl.TEXTURE_3D, name, gl.LINEAR);
    }
    for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
      gl.texParameteri(gl.TEXTURE_3D, name, gl.CLAMP_TO_EDGE);
    }
    return { texture, place: [...grid.origin, grid.cell] };
  }

  private grid(grid: OcclusionGrid | null): GridTexture | null {
    if (!grid) {
      return null;
    }
    let known = this.grids.get(grid);
    if (!known) {
      known = this.uploadGrid(grid);
      this.grids.set(grid, known);
    }
    return known;
  }

  /** Whether the mesh of `part` is on the GPU. */
  holds({ vertices }: HeroPart): boolean {
    return this.meshes.has(vertices);
  }

  /** Free every mesh and grid but these parts' and `wholes`. */
  keepOnly(parts: readonly HeroPart[], wholes: readonly (OcclusionGrid | null)[]): void {
    const gl = this.gl;
    const vertices = new Set<Float32Array>(parts.map((part) => part.vertices));
    const grids = new Set<OcclusionGrid | null>([...parts.map((part) => part.alone), ...wholes]);
    for (const [key, mesh] of this.meshes) {
      if (!vertices.has(key)) {
        gl.deleteVertexArray(mesh.vao);
        for (const buffer of mesh.buffers) {
          gl.deleteBuffer(buffer);
        }
        this.meshes.delete(key);
      }
    }
    for (const [key, grid] of this.grids) {
      if (!grids.has(key)) {
        gl.deleteTexture(grid.texture);
        this.grids.delete(key);
      }
    }
  }

  /**
   * Sends `bodies` to the graphics card a few megabytes at a time, giving way each time until it has
   * taken them: handed more than it can hold, it keeps the page waiting.
   */
  *sendAhead(bodies: readonly Pick<HeroBody, 'parts' | 'whole'>[]): Generator<false, void> {
    let sent = 0;
    for (const { parts, whole } of bodies) {
      this.grid(whole);
      for (const part of parts) {
        if (!this.meshes.has(part.vertices)) {
          this.mesh(part);
          this.grid(part.alone);
          sent += part.vertices.byteLength + part.index.byteLength;
          if (sent > SEND_BYTES) {
            sent = 0;
            yield* caughtUp(this.gl);
          }
        }
      }
    }
  }

  private drawMesh(shape: HeroShape): void {
    const mesh = this.mesh(shape);
    this.gl.bindVertexArray(mesh.vao);
    this.gl.drawElements(this.gl.TRIANGLES, mesh.count, this.gl.UNSIGNED_INT, 0);
  }

  /** The depth of `body` seen from the light in `key`. Leaves the shadow map's framebuffer and viewport bound. */
  castShadow(key: KeyView, body: HeroBody): void {
    const gl = this.gl;
    const { toward, right, up, centre, reach } = key;
    const row = (axis: Vec3, scale: number) =>
      [
        axis[0] * scale,
        axis[1] * scale,
        axis[2] * scale,
        -(axis[0] * centre[0] + axis[1] * centre[1] + axis[2] * centre[2]) * scale,
      ] as const;
    const rows = [row(right, 1 / reach), row(up, 1 / reach), row(toward, -1 / reach)] as const;
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 3; r++) {
        this.keyMatrix[c * 4 + r] = (rows[r as 0] as readonly number[])[c] as number;
      }
      this.keyMatrix[c * 4 + 3] = c === 3 ? 1 : 0;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowTarget);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.shadow.program);
    gl.uniformMatrix4fv(this.shadow.at.u_key, false, this.keyMatrix);
    for (const [index, part] of body.parts.entries()) {
      const pose = body.poses[index];
      if (pose && !part.clear) {
        gl.uniformMatrix4fv(this.shadow.at.u_model, false, pose.model);
        this.drawMesh(part);
      }
    }
  }

  /** Lay the nearest depth of `body`, or of its image in the deck, so `draw` lights each pixel once. */
  layDepth(camera: HeroCamera, body: HeroBody, mirror = false): void {
    const gl = this.gl;
    const at = this.depth.at;
    gl.colorMask(false, false, false, false);
    gl.useProgram(this.depth.program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, camera.viewProjection);
    gl.uniform2f(at.u_shake, ...camera.shake);
    gl.uniform1f(at.u_reflect, mirror ? 1 : 0);
    for (const [index, part] of body.parts.entries()) {
      const pose = body.poses[index];
      if (pose && !part.clear) {
        gl.uniformMatrix4fv(at.u_model, false, pose.model);
        this.drawFronts(part, mirror);
      }
    }
    gl.colorMask(true, true, true, true);
  }

  /**
   * Draw a shape without the backs of its closed parts. They never show, but one ties for depth
   * with its neighbour along an outline and would catch the light behind the ship there: a string
   * of bright dots. A mirrored model turns the other way about.
   */
  private drawFronts(shape: HeroShape, mirror: boolean): void {
    const gl = this.gl;
    const { vao, count } = this.mesh(shape);
    const closed = Math.min(count, shape.closedFrom ?? count);
    gl.bindVertexArray(vao);
    if (closed > 0) {
      gl.drawElements(gl.TRIANGLES, closed, gl.UNSIGNED_INT, 0);
    }
    if (closed < count) {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(mirror ? gl.FRONT : gl.BACK);
      gl.drawElements(gl.TRIANGLES, count - closed, gl.UNSIGNED_INT, closed * 4);
      gl.disable(gl.CULL_FACE);
    }
  }

  /**
   * Light `body`, shadowed by whatever `castShadow` last drew: its panes last, each over what is
   * behind it. A body with a pane leaves blending on.
   */
  draw(camera: HeroCamera, show: HeroShow, body: HeroBody): void {
    const gl = this.gl;
    const at = this.hero.at;
    const { mood, deck } = show;
    gl.useProgram(this.hero.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowMap);
    gl.uniform1i(at.u_shadow, 0);
    gl.uniform1i(at.u_whole, 1);
    gl.uniform1i(at.u_alone, 2);
    gl.uniformMatrix4fv(at.u_viewProjection, false, camera.viewProjection);
    gl.uniformMatrix4fv(at.u_key, false, this.keyMatrix);
    gl.uniformMatrix3fv(at.u_toShade, false, camera.toShade);
    gl.uniform2f(at.u_shake, ...camera.shake);
    gl.uniform3f(at.u_eye, ...camera.eye);
    gl.uniform1f(at.u_perPixel, camera.perPixel);
    gl.uniform3f(at.u_identity, ...show.identity);
    gl.uniform4f(at.u_deck, deck.spacing, deck.ringRadius, deck.ringStrength, deck.wear ?? 0);
    const cabin = mood.cabin ?? CABIN_IDLE;
    gl.uniform3f(at.u_cabin, cabin.level, cabin.seconds, cabin.slide);
    gl.uniform1f(at.u_burning, mood.burning ?? 0);
    gl.uniform4f(at.u_mood, mood.key, mood.fill, mood.rim, mood.mirror);
    gl.uniform4f(at.u_under, ...mood.under, mood.warm);
    gl.uniform4f(at.u_warm, ...mood.warmFrom, mood.warmRim);
    gl.uniform3f(at.u_keyColor, ...mood.keyColor);
    gl.uniform3f(at.u_rimFrom, ...mood.rimFrom);
    gl.uniform1f(at.u_contact, mood.contact);
    const lamp = show.lamp ?? LAMP_OUT;
    gl.uniform4f(at.u_lampAt, ...lamp.at, lamp.reach);
    gl.uniform3f(at.u_lampColor, ...lamp.color);
    gl.uniform1f(at.u_lampShadow, show.shadow === 'lamp' ? 1 : 0);
    gl.uniform4f(at.u_haze, ...mood.haze, mood.hazeShare);
    gl.uniform1f(at.u_alpha, show.alpha);
    gl.uniform1f(at.u_glow, show.glow);
    gl.uniform1f(at.u_reflect, show.mirror ? 1 : 0);
    gl.uniform2f(at.u_mirror, show.mirror?.share ?? 0, show.mirror?.fade ?? 0);
    gl.uniform1f(at.u_fog, show.fog === true ? 1 : 0);
    gl.uniform1f(at.u_shadowed, show.fog === true || show.unshadowed === true ? 0 : 1);
    const { standing } = show;
    if (standing && body.whole) {
      throw new Error('A body with its own grid cannot also carry a standing model');
    }
    const whole = this.grid(body.whole);
    const above = this.grid(standing?.grid ?? null);
    gl.uniform4f(at.u_groundGrid, ...(above?.place ?? NO_GRID));
    if (standing) {
      gl.uniformMatrix4fv(at.u_ground, false, standing.toModel);
    }
    const place = (part: HeroPart, pose: RasterPose) => {
      this.bindGrids(whole, this.grid(part.alone), above);
      gl.uniformMatrix4fv(at.u_model, false, pose.model);
      gl.uniform3f(at.u_seam, ...part.seam);
      gl.uniform1f(at.u_out, pose.out);
      gl.uniform1f(at.u_highlight, pose.highlight);
      gl.uniform1f(at.u_flash, pose.flash);
      const seat = pose.seat ?? part.seat;
      gl.uniform1f(at.u_seated, seat ? 1 : 0);
      if (seat && part.seat) {
        gl.uniformMatrix4fv(at.u_seat, false, seat);
        gl.uniformMatrix4fv(at.u_still, false, part.seat);
      }
      this.drawFronts(part, show.mirror !== undefined);
    };
    const panes: [HeroPart, RasterPose][] = [];
    gl.uniform1f(at.u_clear, 0);
    for (const [index, part] of body.parts.entries()) {
      const pose = body.poses[index];
      if (pose && part.clear) {
        panes.push([part, pose]);
      } else if (pose) {
        place(part, pose);
      }
    }
    if (panes.length > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.uniform1f(at.u_clear, 1);
      for (const [part, pose] of panes) {
        place(part, pose);
      }
      gl.depthMask(true);
    }
  }

  private bindGrids(
    whole: GridTexture | null,
    alone: GridTexture | null,
    above: GridTexture | null
  ): void {
    const gl = this.gl;
    const at = this.hero.at;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, (whole ?? above ?? this.blankGrid).texture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, (alone ?? this.blankGrid).texture);
    gl.uniform4f(at.u_wholeGrid, ...(whole?.place ?? NO_GRID));
    gl.uniform4f(at.u_aloneGrid, ...(alone?.place ?? NO_GRID));
  }

  programs() {
    return [this.hero, this.depth, this.shadow];
  }

  dispose(): void {
    const gl = this.gl;
    this.keepOnly([], []);
    gl.deleteTexture(this.blankGrid.texture);
    gl.deleteTexture(this.shadowMap);
    gl.deleteFramebuffer(this.shadowTarget);
    for (const program of this.programs()) {
      gl.deleteProgram(program.program);
    }
  }
}
