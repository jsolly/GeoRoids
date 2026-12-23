/**
 * WebGL2 hangar stage (art canon, "Menu stage in both backends"): the hero
 * model with a perspective matrix and a depth buffer, on its turntable in the
 * hangar bay. Every surface is lit by the GLSL of `hero/heroLight.ts`, so this
 * renderer and `CanvasHangarRenderer` agree on color. A frame casts the key's
 * shadow map, lays the bay (drawn once and kept while the camera is still),
 * then the turntable, the model mirrored in its deck, the model, and the
 * stage's additive light: engine throats, seam tethers, seat flashes, sparks
 * and the bay's lamps.
 */

import { SHADING_GLSL } from '../scene/shading';
import type { HangarLook } from './hangarFloor';
import { STAGE_FLOOR_Z, type StagePart } from './hangarModel';
import { type HangarFrame, type StageGlow, stillShade } from './hangarStage';
import { HERO_LIGHT, HERO_LIGHT_GLSL } from './hero/heroLight';
import { SHADOW_BIAS } from './hero/heroRaster';
import { OCCLUSION, type OcclusionGrid, occlusionGrid } from './hero/occlusion';
import { HERO_FLOATS } from './hero/solid';
import { PEDESTAL, type Turntable } from './hero/stageSet';

const HEADER = `#version 300 es
precision highp float;
precision highp sampler3D;
precision highp sampler2DShadow;
`;

const f = (value: number) => value.toFixed(5);

/** Shadow map side, in texels. */
const SHADOW_SIZE = 1024;
/** Samples per pixel of the kept bay image. */
const BAY_SAMPLES = 4;

const SHADOW_VERTEX = `${HEADER}
layout(location = 0) in vec3 a_position;
uniform mat4 u_model;
uniform mat4 u_key;
void main() {
  gl_Position = u_key * (u_model * vec4(a_position, 1.0));
}`;

/** Lays down the nearest depth, so the hero shader lights each pixel once. */
const DEPTH_FRAGMENT = `${HEADER}
void main() {}`;

const SHADOW_FRAGMENT = `${HEADER}
void main() {}`;

const HERO_VERTEX = `${HEADER}
invariant gl_Position;
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_info; // material and tone, distance to the nearest hard edge
uniform mat4 u_viewProjection;
uniform mat4 u_model;
uniform vec2 u_shake;
uniform float u_reflect;
flat out vec3 v_normal;
flat out float v_tone;
out float v_edge;
out vec3 v_position;
out vec3 v_world;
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
uniform mat3 u_turn;
uniform mat3 u_normalToShade;
uniform vec3 u_eye;
uniform vec3 u_identity;
uniform vec3 u_seam;
uniform vec3 u_deck;
uniform float u_perPixel;
uniform float u_glow;
uniform float u_out;
uniform float u_highlight;
uniform float u_flash;
uniform float u_reflect;
uniform float u_fog;
flat in vec3 v_normal;
flat in float v_tone;
in float v_edge;
in vec3 v_position;
in vec3 v_world;
out vec4 outColor;
float openness(sampler3D grid, vec4 place, vec3 p, vec3 n) {
  vec3 size = vec3(textureSize(grid, 0));
  vec3 at = (p - place.xyz) / place.w + 0.5;
  float near = texture(grid, (at + n * ${f(OCCLUSION.nearCells)}) / size).r * ${f(OCCLUSION.nearGain)};
  float far = texture(grid, (at + n * ${f(OCCLUSION.farCells)}) / size).g * ${f(0.5 * OCCLUSION.farGain)};
  return max(${f(OCCLUSION.floor)}, 1.0 - near - far);
}
float keyLight(vec3 p, vec3 n) {
  vec4 at = u_key * (u_model * vec4(p + n * ${f(SHADOW_BIAS)}, 1.0));
  vec3 uvz = at.xyz * 0.5 + 0.5;
  if (any(lessThan(uvz.xy, vec2(0.0))) || any(greaterThan(uvz.xy, vec2(1.0)))) {
    return 1.0;
  }
  const float t = ${f(0.8 / SHADOW_SIZE)};
  return 0.25 * (texture(u_shadow, uvz + vec3(-t, -t * 0.4, 0.0)) + texture(u_shadow, uvz + vec3(t * 0.4, -t, 0.0))
    + texture(u_shadow, uvz + vec3(t, t * 0.4, 0.0)) + texture(u_shadow, uvz + vec3(-t * 0.4, t, 0.0)));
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
    mirrored = 0.3 * exp(-depth * 3.4);
  }
  vec3 world = v_world;
  if (u_reflect > 0.5) {
    world.z = ${f(2 * STAGE_FLOOR_Z)} - world.z;
  }
  vec3 view = normalize((u_reflect > 0.5 ? vec3(u_eye.xy, ${f(2 * STAGE_FLOOR_Z)} - u_eye.z) : u_eye) - world);
  vec3 n = v_normal;
  if (dot(u_turn * n, view) < 0.0) {
    n = -n;
  }
  int material = int(v_tone + 0.001);
  float open = 1.0;
  if (u_aloneGrid.w > 0.0) {
    float seated = u_wholeGrid.w > 0.0 ? 1.0 - clamp(u_out, 0.0, 1.0) : 0.0;
    open = 0.0;
    if (seated > 0.0) {
      open += seated * openness(u_whole, u_wholeGrid, v_position, n);
    }
    if (seated < 1.0) {
      open += (1.0 - seated) * openness(u_alone, u_aloneGrid, v_position, n);
    }
  }
  float flash = 0.0;
  if (u_flash > 0.0) {
    float d = length(v_position - u_seam) / ${f(HERO_LIGHT.flashReach)};
    flash = u_flash * exp(-d * d);
  }
  vec3 lit = shadeHero(material, v_tone - float(material), v_edge, v_position, n,
      u_normalToShade * n, u_turn * n, view, u_perPixel / gl_FragCoord.w,
      u_fog > 0.5 ? 1.0 : keyLight(v_position, n), open, u_identity,
      u_glow * (1.0 + 0.4 * u_highlight), u_highlight, flash, u_deck);
  vec3 color = vec3(tonemapShoulder(lit.r), tonemapShoulder(lit.g), tonemapShoulder(lit.b));
  if (u_fog > 0.5) {
    color = bayFog(color, length(v_world.xy));
  }
  outColor = u_reflect > 0.5 ? vec4(color * mirrored, mirrored) : vec4(color, 1.0);
}`;

const BAY_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner; // 0..1
uniform vec2 u_shake;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_corner.x, a_corner.y * 0.5 + 0.5);
  gl_Position = vec4(v_uv * 2.0 - 1.0 + u_shake, 0.0, 1.0);
}`;

const BAY_FRAGMENT = `${HEADER}
uniform sampler2D u_bay;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = vec4(texture(u_bay, v_uv).rgb, 1.0);
}`;

const GLOW_VERTEX = `${HEADER}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_a; // x, y, z, world radius
layout(location = 2) in vec4 i_b; // x, y, z, intensity
layout(location = 3) in vec3 i_color;
uniform mat4 u_viewProjection;
uniform vec2 u_viewport;
uniform vec2 u_shake;
uniform float u_focal;
out vec2 v_local;
flat out float v_length;
flat out float v_radius;
flat out vec3 v_color;
void main() {
  vec4 ca = u_viewProjection * vec4(i_a.xyz, 1.0);
  vec4 cb = u_viewProjection * vec4(i_b.xyz, 1.0);
  if (ca.w <= 0.05 || cb.w <= 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 half_ = u_viewport * 0.5;
  vec2 sa = ca.xy / ca.w * half_;
  vec2 sb = cb.xy / cb.w * half_;
  float radius = max(1.0, i_a.w * u_focal / ((ca.w + cb.w) * 0.5));
  vec2 d = sb - sa;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  float reach = radius * 1.7;
  float along = mix(-reach, len + reach, a_corner.x);
  vec2 s = sa + dir * along + normal * a_corner.y * reach;
  v_local = vec2(along, a_corner.y * reach);
  v_length = len;
  v_radius = radius;
  v_color = i_color * i_b.w;
  // Depth-tested a little in front of its source, so hardware in front of a light hides it.
  vec4 lifted = mix(ca, cb, a_corner.x);
  gl_Position = vec4(s / half_ + u_shake, lifted.z / lifted.w - 0.0006, 1.0);
}`;

const GLOW_FRAGMENT = `${HEADER}
in vec2 v_local;
flat in float v_length;
flat in float v_radius;
flat in vec3 v_color;
out vec4 outColor;
void main() {
  float dx = max(max(-v_local.x, v_local.x - v_length), 0.0);
  float q = length(vec2(dx, v_local.y)) / max(v_radius, 1e-3);
  outColor = vec4(v_color * max(0.0, exp(-2.2 * q * q) - 0.0018), 0.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Hangar stage could not create a shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader) ?? 'no log';
    gl.deleteShader(shader);
    throw new Error(`Hangar stage shader failed to compile: ${log}`);
  }
  return shader;
}

interface Program<Name extends string> {
  readonly program: WebGLProgram;
  readonly at: Readonly<Record<Name, WebGLUniformLocation | null>>;
}

function link<Name extends string>(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
  names: readonly Name[]
): Program<Name> {
  const program = gl.createProgram();
  if (!program) {
    throw new Error('Hangar stage could not create a program');
  }
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`Hangar stage program failed to link: ${gl.getProgramInfoLog(program) ?? ''}`);
  }
  const at = {} as Record<Name, WebGLUniformLocation | null>;
  for (const name of names) {
    at[name] = gl.getUniformLocation(program, name);
  }
  return { program, at };
}

/** A created GL object, or a loud failure. */
function made<T>(value: T | null): T {
  if (value === null) {
    throw new Error('Hangar stage could not allocate a GL object');
  }
  return value;
}

interface Mesh {
  readonly vao: WebGLVertexArrayObject;
  readonly buffer: WebGLBuffer;
  readonly count: number;
}

interface GridTexture {
  readonly texture: WebGLTexture;
  readonly place: readonly [number, number, number, number];
}

interface BayImage {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;
  readonly samples: WebGLFramebuffer;
  readonly color: WebGLRenderbuffer;
  readonly depth: WebGLRenderbuffer;
  readonly width: number;
  readonly height: number;
  /** The camera it was drawn for. */
  camera: string;
}

/** What stands round the model: the turntable for its grid, and the bay behind. */
export interface StageSet extends Turntable {
  readonly bay: Float32Array;
}

const GLOW_FLOATS = 11;
const MAX_GLOWS = 256;
const NO_GRID = [0, 0, 0, 0] as const;
const IDENTITY_MATRIX = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);

export class GlHangarRenderer {
  private readonly hero;
  private readonly depth;
  private readonly shadow;
  private readonly bay;
  private readonly glow;
  private readonly glowVao: WebGLVertexArrayObject;
  private readonly glowBuffer: WebGLBuffer;
  private readonly glowData = new Float32Array(MAX_GLOWS * GLOW_FLOATS);
  private readonly cornerBuffer: WebGLBuffer;
  private readonly cornerVao: WebGLVertexArrayObject;
  private readonly shadowMap: WebGLTexture;
  private readonly shadowTarget: WebGLFramebuffer;
  private readonly blankGrid: GridTexture;
  private readonly meshes = new Map<Float32Array, Mesh>();
  private readonly grids = new Map<OcclusionGrid, GridTexture>();
  private bayImage: BayImage | null = null;
  private set: StageSet | null = null;
  private pedestalGrid: OcclusionGrid | null = null;
  private whole: OcclusionGrid | null = null;
  private parts: readonly StagePart[] = [];
  private readonly turnModel = new Float32Array(16);
  private readonly turn = new Float32Array(9);
  private readonly keyMatrix = new Float32Array(16);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private look: HangarLook
  ) {
    this.hero = link(gl, HERO_VERTEX, HERO_FRAGMENT, [
      'u_viewProjection',
      'u_model',
      'u_shake',
      'u_reflect',
      'u_shadow',
      'u_whole',
      'u_alone',
      'u_wholeGrid',
      'u_aloneGrid',
      'u_key',
      'u_turn',
      'u_normalToShade',
      'u_eye',
      'u_identity',
      'u_seam',
      'u_deck',
      'u_perPixel',
      'u_glow',
      'u_out',
      'u_highlight',
      'u_flash',
      'u_fog',
    ]);
    this.depth = link(gl, HERO_VERTEX, DEPTH_FRAGMENT, [
      'u_viewProjection',
      'u_model',
      'u_shake',
      'u_reflect',
    ]);
    this.shadow = link(gl, SHADOW_VERTEX, SHADOW_FRAGMENT, ['u_model', 'u_key']);
    this.bay = link(gl, BAY_VERTEX, BAY_FRAGMENT, ['u_bay', 'u_shake']);
    this.glow = link(gl, GLOW_VERTEX, GLOW_FRAGMENT, [
      'u_viewProjection',
      'u_viewport',
      'u_shake',
      'u_focal',
    ]);
    this.cornerBuffer = made(gl.createBuffer());
    this.glowBuffer = made(gl.createBuffer());
    this.cornerVao = made(gl.createVertexArray());
    this.glowVao = made(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.of(0, -1, 1, -1, 0, 1, 1, 1), gl.STATIC_DRAW);
    for (const vao of [this.cornerVao, this.glowVao]) {
      gl.bindVertexArray(vao);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.glowData.byteLength, gl.DYNAMIC_DRAW);
    for (const [location, size, offset] of [
      [1, 4, 0],
      [2, 4, 4],
      [3, 3, 8],
    ] as const) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, GLOW_FLOATS * 4, offset * 4);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);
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

  setLook(look: HangarLook): void {
    this.look = look;
  }

  /** Mount the turntable and bay. */
  setStage(set: StageSet): void {
    if (this.set?.pedestal !== set.pedestal) {
      this.pedestalGrid = occlusionGrid([set.pedestal]);
    }
    this.set = set;
    this.release();
  }

  /** Show these parts; `whole` is their contact shadow with everything seated. */
  setParts(parts: readonly StagePart[], whole: OcclusionGrid): void {
    this.parts = parts;
    this.whole = whole;
    this.release();
  }

  private mesh(vertices: Float32Array): Mesh {
    const known = this.meshes.get(vertices);
    if (known) {
      return known;
    }
    const gl = this.gl;
    const vao = made(gl.createVertexArray());
    const buffer = made(gl.createBuffer());
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    for (const [location, size, offset] of [
      [0, 3, 0],
      [1, 3, 3],
      [2, 2, 6],
    ] as const) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, HERO_FLOATS * 4, offset * 4);
    }
    const mesh = { vao, buffer, count: vertices.length / HERO_FLOATS };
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

  /** Free the meshes and grids nothing on the stage uses any more. */
  private release(): void {
    const gl = this.gl;
    const vertices = new Set<Float32Array>(this.parts.map((part) => part.vertices));
    const grids = new Set<OcclusionGrid | null>(this.parts.map((part) => part.alone));
    grids.add(this.whole);
    grids.add(this.pedestalGrid);
    if (this.set) {
      vertices.add(this.set.pedestal);
      vertices.add(this.set.names);
      vertices.add(this.set.bay);
    }
    for (const [key, mesh] of this.meshes) {
      if (!vertices.has(key)) {
        gl.deleteVertexArray(mesh.vao);
        gl.deleteBuffer(mesh.buffer);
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

  draw(frame: HangarFrame, dpr: number, spacing: number): void {
    const gl = this.gl;
    const { view } = frame;
    const width = Math.max(1, Math.round(view.width * dpr));
    const height = Math.max(1, Math.round(view.height * dpr));
    if (gl.canvas.width !== width || gl.canvas.height !== height) {
      gl.canvas.width = width;
      gl.canvas.height = height;
    }
    const [cy, sy] = [Math.cos(view.yaw), Math.sin(view.yaw)];
    this.turnModel.set([cy, sy, 0, 0, -sy, cy, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    this.turn.set([cy, sy, 0, -sy, cy, 0, 0, 0, 1]);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    this.castShadow(frame);
    const perPixel = 1 / (view.focalPx * dpr);
    if (this.set) {
      this.keepBay(frame, width, height, perPixel);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const shake = [(view.shakeX / view.width) * 2, (-view.shakeY / view.height) * 2] as const;
    if (this.set && this.bayImage) {
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.bay.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.bayImage.texture);
      gl.uniform1i(this.bay.at.u_bay, 0);
      gl.uniform2f(this.bay.at.u_shake, ...shake);
      gl.bindVertexArray(this.cornerVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.DEPTH_TEST);
      this.startHero(frame, perPixel, shake, spacing);
      gl.uniformMatrix4fv(this.hero.at.u_model, false, this.turnModel);
      this.bindGrids(null, this.grid(this.pedestalGrid));
      this.drawMesh(this.set.pedestal);
      if (frame.named) {
        this.drawMesh(this.set.names);
      }
      // The model mirrored in the deck, clipped to it.
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(this.hero.at.u_reflect, 1);
      this.drawParts(frame);
      gl.uniform1f(this.hero.at.u_reflect, 0);
      gl.disable(gl.BLEND);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    this.layDepth(frame, shake);
    this.startHero(frame, perPixel, shake, spacing);
    this.drawParts(frame);
    this.drawGlows(frame, shake);
    gl.bindVertexArray(null);
  }

  /** The key light's depth over every part. */
  private castShadow(frame: HangarFrame): void {
    const gl = this.gl;
    const { toward, right, up, centre, reach } = frame.key;
    const row = (axis: readonly [number, number, number], scale: number) =>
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
    for (const [index, part] of this.parts.entries()) {
      const pose = frame.poses[index];
      if (pose) {
        gl.uniformMatrix4fv(this.shadow.at.u_model, false, pose.model);
        this.drawMesh(part.vertices);
      }
    }
  }

  private layDepth(frame: HangarFrame, shake: readonly [number, number]): void {
    const gl = this.gl;
    const at = this.depth.at;
    gl.colorMask(false, false, false, false);
    gl.useProgram(this.depth.program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, frame.view.viewProjection);
    gl.uniform2f(at.u_shake, ...shake);
    gl.uniform1f(at.u_reflect, 0);
    for (const [index, part] of this.parts.entries()) {
      const pose = frame.poses[index];
      if (pose) {
        gl.uniformMatrix4fv(at.u_model, false, pose.model);
        this.drawMesh(part.vertices);
      }
    }
    gl.colorMask(true, true, true, true);
  }

  private startHero(
    frame: HangarFrame,
    perPixel: number,
    shake: readonly [number, number],
    spacing: number
  ): void {
    const gl = this.gl;
    const { view, ring } = frame;
    const at = this.hero.at;
    gl.useProgram(this.hero.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowMap);
    gl.uniform1i(at.u_shadow, 0);
    gl.uniform1i(at.u_whole, 1);
    gl.uniform1i(at.u_alone, 2);
    gl.uniformMatrix4fv(at.u_viewProjection, false, view.viewProjection);
    gl.uniformMatrix4fv(at.u_key, false, this.keyMatrix);
    gl.uniformMatrix3fv(at.u_turn, false, this.turn);
    gl.uniformMatrix3fv(at.u_normalToShade, false, view.normalToShade);
    gl.uniform2f(at.u_shake, ...shake);
    gl.uniform3f(at.u_eye, ...view.eye);
    gl.uniform3f(at.u_identity, ...this.look.identity);
    gl.uniform3f(at.u_deck, spacing, ring.radius, ring.strength);
    gl.uniform1f(at.u_perPixel, perPixel);
    gl.uniform1f(at.u_glow, frame.heat);
    gl.uniform1f(at.u_reflect, 0);
    gl.uniform1f(at.u_fog, 0);
    gl.uniform1f(at.u_out, 0);
    gl.uniform1f(at.u_highlight, 0);
    gl.uniform1f(at.u_flash, 0);
  }

  private bindGrids(whole: GridTexture | null, alone: GridTexture | null): void {
    const gl = this.gl;
    const at = this.hero.at;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, (whole ?? this.blankGrid).texture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, (alone ?? this.blankGrid).texture);
    gl.uniform4f(at.u_wholeGrid, ...(whole?.place ?? NO_GRID));
    gl.uniform4f(at.u_aloneGrid, ...(alone?.place ?? NO_GRID));
  }

  private drawMesh(vertices: Float32Array): void {
    const mesh = this.mesh(vertices);
    this.gl.bindVertexArray(mesh.vao);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, mesh.count);
  }

  private drawParts(frame: HangarFrame): void {
    const gl = this.gl;
    const at = this.hero.at;
    const whole = this.grid(this.whole);
    for (const [index, part] of this.parts.entries()) {
      const pose = frame.poses[index];
      if (!pose) {
        continue;
      }
      this.bindGrids(whole, this.grid(part.alone));
      gl.uniformMatrix4fv(at.u_model, false, pose.model);
      gl.uniform3f(at.u_seam, ...part.seam);
      gl.uniform1f(at.u_out, pose.out);
      gl.uniform1f(at.u_highlight, pose.highlight);
      gl.uniform1f(at.u_flash, pose.flash);
      this.drawMesh(part.vertices);
    }
  }

  /** Redraw the bay only when the camera or the canvas has changed. */
  private keepBay(frame: HangarFrame, width: number, height: number, perPixel: number): void {
    const gl = this.gl;
    const set = this.set as StageSet;
    if (this.bayImage && (this.bayImage.width !== width || this.bayImage.height !== height)) {
      this.dropBay();
    }
    this.bayImage ??= this.makeBay(width, height);
    const camera = Array.from(frame.view.viewProjection, (value) => value.toFixed(3)).join();
    if (this.bayImage.camera === camera) {
      return;
    }
    this.bayImage.camera = camera;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bayImage.samples);
    gl.viewport(0, 0, width, height);
    gl.clearColor(...HERO_LIGHT.fogColor, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.startHero(frame, perPixel, [0, 0], 1);
    gl.uniform1f(this.hero.at.u_fog, 1);
    gl.uniformMatrix4fv(this.hero.at.u_model, false, IDENTITY_MATRIX);
    // The bay stands still while the model turns, so its normals take the camera's axes alone.
    gl.uniformMatrix3fv(this.hero.at.u_turn, false, Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1));
    gl.uniformMatrix3fv(this.hero.at.u_normalToShade, false, stillShade(frame.view));
    this.bindGrids(null, null);
    this.drawMesh(set.bay);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.bayImage.samples);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.bayImage.framebuffer);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  private makeBay(width: number, height: number): BayImage {
    const gl = this.gl;
    const texture = made(gl.createTexture());
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const framebuffer = made(gl.createFramebuffer());
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const samples = made(gl.createFramebuffer());
    const color = made(gl.createRenderbuffer());
    const depth = made(gl.createRenderbuffer());
    gl.bindFramebuffer(gl.FRAMEBUFFER, samples);
    for (const [buffer, format, slot] of [
      [color, gl.RGBA8, gl.COLOR_ATTACHMENT0],
      [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
    ] as const) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, BAY_SAMPLES, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
    }
    return { texture, framebuffer, samples, color, depth, width, height, camera: '' };
  }

  private dropBay(): void {
    const gl = this.gl;
    const image = this.bayImage;
    if (image) {
      gl.deleteTexture(image.texture);
      gl.deleteFramebuffer(image.framebuffer);
      gl.deleteFramebuffer(image.samples);
      gl.deleteRenderbuffer(image.color);
      gl.deleteRenderbuffer(image.depth);
      this.bayImage = null;
    }
  }

  private drawGlows(frame: HangarFrame, shake: readonly [number, number]): void {
    const gl = this.gl;
    const count = Math.min(MAX_GLOWS, frame.glowCount);
    if (count === 0) {
      return;
    }
    for (let i = 0; i < count; i++) {
      packGlow(this.glowData, i, frame.glows[i] as StageGlow);
    }
    const at = this.glow.at;
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.glow.program);
    gl.uniformMatrix4fv(at.u_viewProjection, false, frame.view.viewProjection);
    gl.uniform2f(at.u_viewport, frame.view.width, frame.view.height);
    gl.uniform2f(at.u_shake, ...shake);
    gl.uniform1f(at.u_focal, frame.view.focalPx);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.glowData, 0, count * GLOW_FLOATS);
    gl.bindVertexArray(this.glowVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  dispose(): void {
    const gl = this.gl;
    this.parts = [];
    this.set = null;
    this.whole = null;
    this.pedestalGrid = null;
    this.release();
    this.dropBay();
    gl.deleteTexture(this.blankGrid.texture);
    gl.deleteTexture(this.shadowMap);
    gl.deleteFramebuffer(this.shadowTarget);
    gl.deleteVertexArray(this.cornerVao);
    gl.deleteVertexArray(this.glowVao);
    gl.deleteBuffer(this.cornerBuffer);
    gl.deleteBuffer(this.glowBuffer);
    for (const program of [this.hero, this.depth, this.shadow, this.bay, this.glow]) {
      gl.deleteProgram(program.program);
    }
  }
}

function packGlow(target: Float32Array, index: number, glow: StageGlow): void {
  target.set(glow.a, index * GLOW_FLOATS);
  target[index * GLOW_FLOATS + 3] = glow.radius;
  target.set(glow.b, index * GLOW_FLOATS + 4);
  target[index * GLOW_FLOATS + 7] = glow.intensity;
  target.set(glow.color, index * GLOW_FLOATS + 8);
}
