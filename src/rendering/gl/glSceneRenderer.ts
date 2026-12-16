/**
 * The WebGL2 world backend. It draws one `SceneFrame` per animation frame in at
 * most 14 draw calls plus one per hero hull: contours, floor lines, three
 * shadow passes, rocks, models, air lines, exhaust ribbons, particles, then bright
 * pass, two blur passes, the hero tiles and one composite.
 *
 * Hero hulls (the crew's ships) are the objects the eye rests on, so they never
 * inherit the governed scene scale: each is drawn, multisampled, into its own
 * tile at the canvas's full backing resolution, aligned pixel for pixel with the
 * canvas, and the composite lays the tiles over the scene. In the scene pass a
 * hero leaves only its drop shadow and its emissive light, which feeds the bloom.
 * The scene target starts transparent; the composite lays the baked contour
 * floor (elevation tint, haze and star dust) under whatever the scene left uncovered, so
 * the floor costs no draw call of its own. It never reads pixels back and never
 * copies itself into another canvas.
 */

import type { ContourLevel } from '../../physics/terrain/contours';
import { GpuResources } from '../gpuResources';
import {
  CONTOUR_INK,
  type ContourInkStyle,
  contourInk,
  contourRowKey,
  FLOOR_LIGHT_ROW,
  type FloorTint,
} from '../scene/floorLook';
import { meshAtlas } from '../scene/meshes';
import { MESH_FLOATS_PER_VERTEX } from '../scene/meshGeometry';
import { PARTICLE_FLOATS } from '../scene/particles';
import { ROCK_FACETS_PER_VERTEX } from '../scene/rockGeometry';
import {
  type ContourLayer,
  HERO_SLOTS,
  LINE_GLOW_ALPHA,
  LINE_ROW,
  MESH_HERO,
  MESH_RIM,
  MESH_ROW,
  RIBBON_SEGMENT_VERTICES,
  RIBBON_VERTEX,
  ROCK_MAX_VERTICES,
  ROCK_ROW,
  type SceneFrame,
} from '../scene/sceneFrame';
import { hexToRgb, SHADING, SHADOW_DIRECTION } from '../scene/shading';
import {
  ATLAS_WIDTH,
  BLUR_FRAGMENT,
  BRIGHT_FRAGMENT,
  COMPOSITE_FRAGMENT,
  EFFECT_HEIGHT,
  FULLSCREEN_VERTEX,
  HERO_TILE,
  LINE_FRAGMENT,
  LINE_VERTEX,
  MESH_FRAGMENT,
  MESH_VERTEX,
  PARTICLE_FRAGMENT,
  PARTICLE_VERTEX,
  RIBBON_FRAGMENT,
  RIBBON_VERTEX_SHADER,
  ROCK_FRAGMENT,
  ROCK_VERTEX,
} from './glShaders';

type Segment = ContourLevel['segments'][number];

const VOID = hexToRgb('#000011');
const BLOOM_THRESHOLD = 0.92;
const BLOOM_GAIN = 0.85;
/** The hero atlas: `HERO_SLOTS` tiles in a 2 × 2 square. */
const HERO_ATLAS = HERO_TILE * 2;
const HERO_SAMPLES = 4;
/** Canvas pixels kept clear round a hero's reach, for its antialiased edge. */
const HERO_PAD = 3;
/**
 * The composite's silhouette rim on each hero hull: its strength per unit of the hull's rim
 * strength (local 2.9, teammate 1.8), and its width as a share of the hull's on-screen reach,
 * kept between a pixel and a half and seven device pixels.
 */
const HERO_RIM = { gain: 0.2, widthShare: 0.07, minWidth: 1.5, maxWidth: 7 } as const;

interface GlTargetConfig {
  /**
   * The canvas backbuffer and every full-size target, in device pixels. They
   * change only with the viewport or the device pixel ratio, never in play.
   */
  width: number;
  height: number;
  /**
   * The quality governor's render scale as a fraction of the backbuffer ratio
   * (0, 1]: the scene draws into that part of the fixed targets and the
   * composite stretches it over the canvas, so a governor step costs nothing.
   */
  sceneScale: number;
  /** MSAA samples; 0 or 1 disables it. */
  samples: number;
  /** Bloom resolution divisor: 2 (half) on desktop, 4 (quarter) on phones. */
  bloomDivisor: 2 | 4;
}

export interface GlFrameStats {
  frames: number;
  drawCalls: number;
  contourSegments: number;
  contourUploads: number;
  meshes: number;
  rocks: number;
  lines: number;
  uploadedBytes: number;
  floatTargets: boolean;
  samples: number;
  bloomDivisor: number;
  targetBytes: number;
  /** Hero hulls drawn at full resolution this frame. */
  heroTiles: number;
}

interface HeroTargets {
  samples: number;
  /** Multisampled color and depth the tiles are drawn into; null without MSAA. */
  msaaFbo: WebGLFramebuffer | null;
  /** Resolved tiles the composite reads (with its own depth when there is no MSAA). */
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  bytes: number;
}

interface Program<Name extends string = string> {
  program: WebGLProgram;
  uniforms: Record<Name, WebGLUniformLocation>;
}

interface Targets {
  width: number;
  height: number;
  samples: number;
  bloomDivisor: 2 | 4;
  scene: WebGLTexture;
  sceneFbo: WebGLFramebuffer;
  msaaFbo: WebGLFramebuffer | null;
  bloomA: WebGLTexture;
  bloomB: WebGLTexture;
  bloomAFbo: WebGLFramebuffer;
  bloomBFbo: WebGLFramebuffer;
  bloomWidth: number;
  bloomHeight: number;
  renderbuffers: WebGLRenderbuffer[];
}

export class GlSceneRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly owner: GpuResources;
  private readonly floatTargets: boolean;
  private readonly maxSamples: number;
  private readonly line: Program<
    | 'u_view'
    | 'u_pixel'
    | 'u_height'
    | 'u_widthScale'
    | 'u_glowAlpha'
    | 'u_focus'
    | 'u_pulse'
    | 'u_focusColor'
    | 'u_focusRail'
    | 'u_floorLit'
    | 'u_lights'
    | 'u_lightCount'
  >;
  private readonly mesh: Program<
    'u_view' | 'u_atlas' | 'u_shadow' | 'u_shadowDir' | 'u_heroPass' | 'u_time'
  >;
  private readonly rock: Program<'u_view' | 'u_shadow' | 'u_shadowDir' | 'u_pixel'>;
  private readonly particle: Program<'u_view' | 'u_time'>;
  private readonly ribbon: Program<'u_view'>;
  private readonly bright: Program<'u_source' | 'u_texel' | 'u_threshold' | 'u_sceneRect'>;
  private readonly blur: Program<'u_source' | 'u_direction'>;
  private readonly composite: Program<
    | 'u_scene'
    | 'u_bloom'
    | 'u_floor'
    | 'u_bloomGain'
    | 'u_aspect'
    | 'u_damage'
    | 'u_sceneRect'
    | 'u_world'
    | 'u_floorMap'
    | 'u_void'
    | 'u_dustScale'
    | 'u_lights'
    | 'u_lightCount'
    | 'u_hero'
    | 'u_heroTiles'
    | 'u_heroRim'
    | 'u_heroCount'
  >;
  private readonly atlas: WebGLTexture;
  private readonly hero: HeroTargets;
  private readonly heroArray: WebGLVertexArrayObject;
  /** Per hero this frame: canvas pixel x, y of the tile's corner, atlas x, y. */
  private readonly heroTiles = new Float32Array(HERO_SLOTS * 4);
  /** Per hero this frame: its silhouette rim color times strength, and the rim's width in device pixels. */
  private readonly heroRims = new Float32Array(HERO_SLOTS * 4);
  /** Per hero this frame: its tile's view (center x, y, clip per world unit x, y). */
  private readonly heroViews = new Float32Array(HERO_SLOTS * 4);
  /** Mesh row of each tiled hero. */
  private readonly heroRows = new Int32Array(HERO_SLOTS);
  private heroCount = 0;
  private readonly contourArray: WebGLVertexArrayObject;
  private readonly contourBuffer: WebGLBuffer;
  private contourCapacity = 0;
  private contourScratch = new Float32Array(0);
  private contourCount = 0;
  private readonly contourSources: (readonly Segment[])[] = [];
  private readonly ink: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
  private floorTexture: WebGLTexture | null = null;
  private floorDim = 0;
  private floorSource: FloorTint | null = null;
  private readonly floorArray: WebGLVertexArrayObject;
  private readonly airArray: WebGLVertexArrayObject;
  private readonly lineBuffer: WebGLBuffer;
  private readonly floorCapacity: number;
  private readonly meshArray: WebGLVertexArrayObject;
  private readonly meshBuffer: WebGLBuffer;
  private readonly rockArray: WebGLVertexArrayObject;
  private readonly rockBuffer: WebGLBuffer;
  private readonly ribbonArray: WebGLVertexArrayObject;
  private readonly ribbonBuffer: WebGLBuffer;
  private readonly particleArray: WebGLVertexArrayObject;
  private readonly particleBuffer: WebGLBuffer;
  private readonly particleCapacity: number;
  private readonly emptyArray: WebGLVertexArrayObject;
  private readonly maxMeshVertices: number;
  private targets: Targets | null = null;
  private sceneScale = 1;
  private readonly dirty = { from: 0, to: 0 };
  private readonly frameStats: GlFrameStats;

  /** Throws when WebGL2 or a required program is unavailable; the caller falls back to the 2D twin. */
  static create(canvas: HTMLCanvasElement, capacity: SceneFrame['capacity']): GlSceneRenderer {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL2 is unavailable');
    }
    const owner = new GpuResources(gl);
    try {
      return new GlSceneRenderer(gl, owner, capacity);
    } catch (error) {
      owner.destroy();
      throw error;
    }
  }

  private constructor(
    gl: WebGL2RenderingContext,
    owner: GpuResources,
    capacity: SceneFrame['capacity']
  ) {
    this.gl = gl;
    this.owner = owner;
    this.floatTargets = gl.getExtension('EXT_color_buffer_float') !== null;
    this.maxSamples = gl.getParameter(gl.MAX_SAMPLES) as number;
    this.line = this.link(LINE_VERTEX, LINE_FRAGMENT, [
      'u_view',
      'u_pixel',
      'u_height',
      'u_widthScale',
      'u_glowAlpha',
      'u_focus',
      'u_pulse',
      'u_focusColor',
      'u_focusRail',
      'u_floorLit',
      'u_lights',
      'u_lightCount',
    ]);
    this.mesh = this.link(MESH_VERTEX, MESH_FRAGMENT, [
      'u_view',
      'u_atlas',
      'u_shadow',
      'u_shadowDir',
      'u_heroPass',
      'u_time',
    ]);
    this.rock = this.link(ROCK_VERTEX, ROCK_FRAGMENT, [
      'u_view',
      'u_shadow',
      'u_shadowDir',
      'u_pixel',
    ]);
    this.particle = this.link(PARTICLE_VERTEX, PARTICLE_FRAGMENT, ['u_view', 'u_time']);
    this.ribbon = this.link(RIBBON_VERTEX_SHADER, RIBBON_FRAGMENT, ['u_view']);
    this.bright = this.link(FULLSCREEN_VERTEX, BRIGHT_FRAGMENT, [
      'u_source',
      'u_texel',
      'u_threshold',
      'u_sceneRect',
    ]);
    this.blur = this.link(FULLSCREEN_VERTEX, BLUR_FRAGMENT, ['u_source', 'u_direction']);
    this.composite = this.link(FULLSCREEN_VERTEX, COMPOSITE_FRAGMENT, [
      'u_scene',
      'u_bloom',
      'u_floor',
      'u_bloomGain',
      'u_aspect',
      'u_damage',
      'u_sceneRect',
      'u_world',
      'u_floorMap',
      'u_void',
      'u_dustScale',
      'u_lights',
      'u_lightCount',
      'u_hero',
      'u_heroTiles',
      'u_heroRim',
      'u_heroCount',
    ]);

    const atlasData = meshAtlas();
    this.maxMeshVertices = atlasData.maxCount;
    const texels = atlasData.vertices.length / 4;
    const rows = Math.ceil(texels / ATLAS_WIDTH);
    const padded = new Float32Array(ATLAS_WIDTH * rows * 4);
    padded.set(atlasData.vertices);
    if (MESH_FLOATS_PER_VERTEX !== 8) {
      throw new Error('The atlas packs two RGBA texels per vertex');
    }
    this.atlas = owner.texture(ATLAS_WIDTH, rows, gl.RGBA32F);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ATLAS_WIDTH, rows, gl.RGBA, gl.FLOAT, padded);
    this.nearest();

    const corners = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const quad = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    this.contourBuffer = owner.buffer();
    this.contourArray = this.lineArray(corners, this.contourBuffer, 0);

    this.floorCapacity = capacity.floorLines;
    this.lineBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      (capacity.floorLines + capacity.lines) * LINE_ROW * 4,
      gl.DYNAMIC_DRAW
    );
    this.floorArray = this.lineArray(corners, this.lineBuffer, 0);
    this.airArray = this.lineArray(corners, this.lineBuffer, capacity.floorLines * LINE_ROW * 4);

    this.meshBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, capacity.meshes * MESH_ROW * 4, gl.DYNAMIC_DRAW);
    this.meshArray = this.instanceArray(this.meshBuffer, MESH_ROW, MESH_ROW / 4, 0, null);
    // The hero pass points this array's attributes at one row per draw.
    this.heroArray = this.instanceArray(this.meshBuffer, MESH_ROW, MESH_ROW / 4, 0, null);
    this.hero = this.createHeroTargets();

    this.rockBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rockBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, capacity.rocks * ROCK_ROW * 4, gl.DYNAMIC_DRAW);
    this.rockArray = this.instanceArray(this.rockBuffer, ROCK_ROW, ROCK_ROW / 4, 0, null);

    this.ribbonBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      capacity.ribbonSegments * RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX * 4,
      gl.DYNAMIC_DRAW
    );
    this.ribbonArray = owner.vertexArray();
    gl.bindVertexArray(this.ribbonArray);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, RIBBON_VERTEX * 4, i * 16);
    }
    gl.bindVertexArray(null);

    this.particleCapacity = capacity.particles;
    this.particleBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, capacity.particles * PARTICLE_FLOATS * 4, gl.DYNAMIC_DRAW);
    this.particleArray = this.instanceArray(this.particleBuffer, PARTICLE_FLOATS, 4, 1, quad);

    this.emptyArray = owner.vertexArray();
    gl.bindVertexArray(null);
    this.frameStats = {
      frames: 0,
      drawCalls: 0,
      contourSegments: 0,
      contourUploads: 0,
      meshes: 0,
      rocks: 0,
      lines: 0,
      uploadedBytes: 0,
      floatTargets: this.floatTargets,
      samples: 0,
      bloomDivisor: 2,
      targetBytes: 0,
      heroTiles: 0,
    };
  }

  /**
   * The hero atlas is allocated once: its size depends on neither the viewport
   * nor the governed scale, because a tile only ever holds one hull.
   */
  private createHeroTargets(): HeroTargets {
    const gl = this.gl;
    const format = this.floatTargets ? gl.RGBA16F : gl.RGBA8;
    const texelBytes = this.floatTargets ? 8 : 4;
    const samples = Math.min(HERO_SAMPLES, this.maxSamples);
    const texture = this.owner.texture(HERO_ATLAS, HERO_ATLAS, format);
    this.nearest();
    const fbo = this.owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const area = HERO_ATLAS * HERO_ATLAS;
    let msaaFbo: WebGLFramebuffer | null = null;
    if (samples >= 2) {
      msaaFbo = this.owner.framebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
      const color = this.owner.renderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, color);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, HERO_ATLAS, HERO_ATLAS);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    }
    const depth = this.owner.renderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    if (samples >= 2) {
      gl.renderbufferStorageMultisample(
        gl.RENDERBUFFER,
        samples,
        gl.DEPTH_COMPONENT24,
        HERO_ATLAS,
        HERO_ATLAS
      );
    } else {
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, HERO_ATLAS, HERO_ATLAS);
    }
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('The hero tile target is incomplete');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const multi = Math.max(1, samples);
    return {
      samples: samples >= 2 ? samples : 0,
      msaaFbo,
      texture,
      fbo,
      bytes: area * texelBytes + area * (samples >= 2 ? texelBytes + 4 : 4) * multi,
    };
  }

  isContextLost(): boolean {
    return this.gl.isContextLost();
  }

  stats(): Readonly<GlFrameStats> {
    return this.frameStats;
  }

  /**
   * Size the canvas and allocate the scene and bloom targets for a backing size.
   * A changed `sceneScale` alone allocates nothing.
   */
  configure(config: GlTargetConfig): void {
    if (!(config.sceneScale > 0 && config.sceneScale <= 1)) {
      throw new Error(`Scene scale ${config.sceneScale} is outside (0, 1]`);
    }
    this.sceneScale = config.sceneScale;
    const samples = config.samples >= 2 ? Math.min(config.samples, this.maxSamples) : 0;
    const current = this.targets;
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    if (canvas.width !== config.width || canvas.height !== config.height) {
      canvas.width = config.width;
      canvas.height = config.height;
    }
    if (
      current &&
      current.width === config.width &&
      current.height === config.height &&
      current.samples === samples &&
      current.bloomDivisor === config.bloomDivisor
    ) {
      return;
    }
    if (current) {
      this.owner.releaseTargets(
        [current.scene, current.bloomA, current.bloomB],
        [
          current.sceneFbo,
          current.bloomAFbo,
          current.bloomBFbo,
          ...(current.msaaFbo ? [current.msaaFbo] : []),
        ],
        current.renderbuffers
      );
      this.targets = null;
    }
    const format = this.floatTargets ? gl.RGBA16F : gl.RGBA8;
    const texelBytes = this.floatTargets ? 8 : 4;
    const renderbuffers: WebGLRenderbuffer[] = [];
    const scene = this.owner.texture(config.width, config.height, format);
    this.linear();
    const sceneFbo = this.owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene, 0);
    let msaaFbo: WebGLFramebuffer | null = null;
    if (samples >= 2) {
      msaaFbo = this.owner.framebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
      const color = this.owner.renderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, color);
      gl.renderbufferStorageMultisample(
        gl.RENDERBUFFER,
        samples,
        format,
        config.width,
        config.height
      );
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
      const depth = this.owner.renderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorageMultisample(
        gl.RENDERBUFFER,
        samples,
        gl.DEPTH_COMPONENT24,
        config.width,
        config.height
      );
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      renderbuffers.push(color, depth);
    } else {
      const depth = this.owner.renderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, config.width, config.height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      renderbuffers.push(depth);
    }
    const bloomWidth = Math.max(1, Math.floor(config.width / config.bloomDivisor));
    const bloomHeight = Math.max(1, Math.floor(config.height / config.bloomDivisor));
    const bloomA = this.owner.texture(bloomWidth, bloomHeight, format);
    this.linear();
    const bloomB = this.owner.texture(bloomWidth, bloomHeight, format);
    this.linear();
    const bloomAFbo = this.owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomAFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomA, 0);
    const bloomBFbo = this.owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomBFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomB, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const colorBytes = config.width * config.height * texelBytes;
    const bytes =
      colorBytes * (samples >= 2 ? 1 + samples : 1) +
      config.width * config.height * 4 * Math.max(1, samples) +
      bloomWidth * bloomHeight * texelBytes * 2;
    this.targets = {
      width: config.width,
      height: config.height,
      samples,
      bloomDivisor: config.bloomDivisor,
      scene,
      sceneFbo,
      msaaFbo,
      bloomA,
      bloomB,
      bloomAFbo,
      bloomBFbo,
      bloomWidth,
      bloomHeight,
      renderbuffers,
    };
    this.frameStats.samples = samples;
    this.frameStats.bloomDivisor = config.bloomDivisor;
    this.frameStats.targetBytes = bytes + this.hero.bytes;
  }

  /** Draw one frame. `pixelRatio` is scene-target pixels per CSS pixel at the governed scale. */
  render(frame: SceneFrame, pixelRatio: number): void {
    const targets = this.targets;
    if (!targets) {
      throw new Error('GL targets must be configured before the first frame');
    }
    const gl = this.gl;
    const stats = this.frameStats;
    stats.frames += 1;
    stats.drawCalls = 0;
    stats.uploadedBytes = 0;
    stats.meshes = frame.meshCount;
    stats.rocks = frame.rockCount;
    stats.lines = frame.floorLineCount + frame.lineCount;
    this.syncContours(frame.contours);
    this.syncFloor(frame.floor);
    this.assignHeroTiles(frame, targets);
    this.upload(frame);

    const view = frame.view;
    const viewX = (2 * view.zoom) / view.width;
    const viewY = (-2 * view.zoom) / view.height;
    const pixel = 1 / (view.zoom * pixelRatio);
    // The governed part of the fixed scene target.
    const sceneWidth = Math.max(1, Math.round(targets.width * this.sceneScale));
    const sceneHeight = Math.max(1, Math.round(targets.height * this.sceneScale));

    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.msaaFbo ?? targets.sceneFbo);
    gl.viewport(0, 0, sceneWidth, sceneHeight);
    // Transparent: the composite lays the floor under whatever the scene left uncovered.
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // Floor: contours, then stars, conduits, spokes and the boundary.
    gl.useProgram(this.line.program);
    const lu = this.line.uniforms;
    gl.uniform4f(lu.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
    gl.uniform1f(lu.u_pixel as WebGLUniformLocation, pixel);
    gl.uniform1f(lu.u_height as WebGLUniformLocation, 0);
    const focus = frame.contourFocus;
    gl.uniform4f(lu.u_focus as WebGLUniformLocation, focus.x, focus.y, focus.strength, focus.level);
    gl.uniform1f(lu.u_focusRail as WebGLUniformLocation, focus.rail);
    gl.uniform2f(lu.u_pulse as WebGLUniformLocation, focus.pulseRadius, focus.pulseStrength);
    gl.uniform3f(
      lu.u_focusColor as WebGLUniformLocation,
      focus.color[0],
      focus.color[1],
      focus.color[2]
    );
    // Contour ink is sized in CSS pixels so the floor stays crisp at every zoom.
    gl.uniform1f(lu.u_widthScale as WebGLUniformLocation, 1 / view.zoom);
    gl.uniform1f(lu.u_glowAlpha as WebGLUniformLocation, CONTOUR_INK.glowAlpha);
    gl.uniform1f(lu.u_floorLit as WebGLUniformLocation, 1);
    this.setLights(
      lu.u_lights as WebGLUniformLocation,
      lu.u_lightCount as WebGLUniformLocation,
      frame
    );
    if (this.contourCount > 0) {
      // MAX, not additive: neighbouring capsules overlap at every joint, and summing
      // their glow would bead each line with bright dots. Contours draw first, so
      // nothing beneath them is lost.
      gl.blendEquation(gl.MAX);
      gl.bindVertexArray(this.contourArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.contourCount);
      gl.blendEquation(gl.FUNC_ADD);
      stats.drawCalls += 1;
    }
    gl.uniform4f(lu.u_focus as WebGLUniformLocation, 0, 0, 0, 0);
    gl.uniform2f(lu.u_pulse as WebGLUniformLocation, 0, 0);
    gl.uniform1f(lu.u_floorLit as WebGLUniformLocation, 0);
    gl.uniform1f(lu.u_widthScale as WebGLUniformLocation, 1);
    gl.uniform1f(lu.u_glowAlpha as WebGLUniformLocation, LINE_GLOW_ALPHA);
    if (frame.floorLineCount > 0) {
      gl.bindVertexArray(this.floorArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, frame.floorLineCount);
      stats.drawCalls += 1;
    }

    // Drop shadows, then lit bodies with depth so banked hulls and stacked parts sort.
    const shadowX = SHADOW_DIRECTION[0];
    const shadowY = SHADOW_DIRECTION[1];
    gl.useProgram(this.rock.program);
    const ru = this.rock.uniforms;
    gl.uniform4f(ru.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
    gl.uniform2f(ru.u_shadowDir as WebGLUniformLocation, shadowX, shadowY);
    gl.uniform1f(ru.u_pixel as WebGLUniformLocation, pixel);
    gl.useProgram(this.mesh.program);
    const mu = this.mesh.uniforms;
    gl.uniform4f(mu.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
    gl.uniform2f(mu.u_shadowDir as WebGLUniformLocation, shadowX, shadowY);
    gl.uniform1f(mu.u_heroPass as WebGLUniformLocation, 0);
    gl.uniform1f(mu.u_time as WebGLUniformLocation, frame.time);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.uniform1i(mu.u_atlas as WebGLUniformLocation, 0);
    const rockVertices = ROCK_MAX_VERTICES * ROCK_FACETS_PER_VERTEX * 3;
    if (frame.rockCount > 0) {
      gl.useProgram(this.rock.program);
      gl.bindVertexArray(this.rockArray);
      // The soft contact shadow round each foot, then the cast shadow.
      gl.uniform1f(ru.u_shadow as WebGLUniformLocation, 2);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, rockVertices, frame.rockCount);
      gl.uniform1f(ru.u_shadow as WebGLUniformLocation, 1);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, rockVertices, frame.rockCount);
      stats.drawCalls += 2;
    }
    if (frame.meshCount > 0) {
      gl.useProgram(this.mesh.program);
      gl.uniform1f(mu.u_shadow as WebGLUniformLocation, 1);
      gl.bindVertexArray(this.meshArray);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, this.maxMeshVertices, frame.meshCount);
      stats.drawCalls += 1;
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    if (frame.rockCount > 0) {
      gl.useProgram(this.rock.program);
      gl.uniform1f(ru.u_shadow as WebGLUniformLocation, 0);
      gl.bindVertexArray(this.rockArray);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, rockVertices, frame.rockCount);
      stats.drawCalls += 1;
    }
    if (frame.meshCount > 0) {
      gl.useProgram(this.mesh.program);
      gl.uniform1f(mu.u_shadow as WebGLUniformLocation, 0);
      gl.bindVertexArray(this.meshArray);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, this.maxMeshVertices, frame.meshCount);
      stats.drawCalls += 1;
    }

    // Air: shots and cables, then particles, at effect height so the local ship stays on top.
    gl.depthMask(false);
    if (frame.lineCount > 0) {
      gl.useProgram(this.line.program);
      gl.uniform1f(lu.u_height as WebGLUniformLocation, EFFECT_HEIGHT);
      gl.bindVertexArray(this.airArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, frame.lineCount);
      stats.drawCalls += 1;
    }
    if (frame.ribbonSegmentCount > 0) {
      gl.useProgram(this.ribbon.program);
      const ribbonUniforms = this.ribbon.uniforms;
      gl.uniform4f(
        ribbonUniforms.u_view as WebGLUniformLocation,
        view.centerX,
        view.centerY,
        viewX,
        viewY
      );
      gl.bindVertexArray(this.ribbonArray);
      gl.drawArrays(gl.TRIANGLES, 0, frame.ribbonSegmentCount * RIBBON_SEGMENT_VERTICES);
      stats.drawCalls += 1;
    }
    if (frame.particles.spawned > 0) {
      gl.useProgram(this.particle.program);
      const pu = this.particle.uniforms;
      gl.uniform4f(pu.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
      gl.uniform1f(pu.u_time as WebGLUniformLocation, frame.time);
      gl.bindVertexArray(this.particleArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.particleCapacity);
      stats.drawCalls += 1;
    }
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    if (targets.msaaFbo) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets.msaaFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.sceneFbo);
      gl.blitFramebuffer(
        0,
        0,
        sceneWidth,
        sceneHeight,
        0,
        0,
        sceneWidth,
        sceneHeight,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST
      );
    }

    // Post: bright pass, one separable blur, one composite.
    gl.bindVertexArray(this.emptyArray);
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(this.bright.program);
    const bu = this.bright.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomAFbo);
    gl.viewport(0, 0, targets.bloomWidth, targets.bloomHeight);
    gl.bindTexture(gl.TEXTURE_2D, targets.scene);
    gl.uniform1i(bu.u_source as WebGLUniformLocation, 0);
    gl.uniform2f(bu.u_texel as WebGLUniformLocation, 1 / targets.width, 1 / targets.height);
    gl.uniform1f(bu.u_threshold as WebGLUniformLocation, BLOOM_THRESHOLD);
    const rectX = sceneWidth / targets.width;
    const rectY = sceneHeight / targets.height;
    const clampX = (sceneWidth - 0.5) / targets.width;
    const clampY = (sceneHeight - 0.5) / targets.height;
    gl.uniform4f(bu.u_sceneRect as WebGLUniformLocation, rectX, rectY, clampX, clampY);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(this.blur.program);
    const blu = this.blur.uniforms;
    gl.uniform1i(blu.u_source as WebGLUniformLocation, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomBFbo);
    gl.bindTexture(gl.TEXTURE_2D, targets.bloomA);
    gl.uniform2f(blu.u_direction as WebGLUniformLocation, 1 / targets.bloomWidth, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomAFbo);
    gl.bindTexture(gl.TEXTURE_2D, targets.bloomB);
    gl.uniform2f(blu.u_direction as WebGLUniformLocation, 0, 1 / targets.bloomHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    stats.drawCalls += 3;

    this.drawHeroTiles(frame);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, targets.width, targets.height);
    gl.useProgram(this.composite.program);
    const cu = this.composite.uniforms;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, targets.scene);
    gl.uniform1i(cu.u_scene as WebGLUniformLocation, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, targets.bloomA);
    gl.uniform1i(cu.u_bloom as WebGLUniformLocation, 1);
    gl.uniform1f(cu.u_bloomGain as WebGLUniformLocation, BLOOM_GAIN);
    gl.uniform1f(cu.u_aspect as WebGLUniformLocation, view.width / view.height);
    gl.uniform1f(cu.u_damage as WebGLUniformLocation, frame.damagePulse);
    gl.uniform4f(cu.u_sceneRect as WebGLUniformLocation, rectX, rectY, clampX, clampY);
    gl.uniform4f(
      cu.u_world as WebGLUniformLocation,
      view.centerX,
      view.centerY,
      view.width / view.zoom,
      view.height / view.zoom
    );
    gl.uniform3f(cu.u_void as WebGLUniformLocation, VOID[0], VOID[1], VOID[2]);
    // The composite runs at the full canvas size, not the governed scene size.
    gl.uniform2f(
      cu.u_dustScale as WebGLUniformLocation,
      view.width / (view.zoom * targets.width),
      1 / view.zoom
    );
    const floor = this.floorSource;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, floor ? this.floorTexture : null);
    gl.uniform1i(cu.u_floor as WebGLUniformLocation, 2);
    if (floor) {
      gl.uniform4f(
        cu.u_floorMap as WebGLUniformLocation,
        floor.originX,
        floor.originY,
        1 / floor.cell,
        1 / floor.dim
      );
    } else {
      gl.uniform4f(cu.u_floorMap as WebGLUniformLocation, 0, 0, 0, 0);
    }
    this.setLights(
      cu.u_lights as WebGLUniformLocation,
      cu.u_lightCount as WebGLUniformLocation,
      frame
    );
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.hero.texture);
    gl.uniform1i(cu.u_hero as WebGLUniformLocation, 3);
    gl.uniform1i(cu.u_heroCount as WebGLUniformLocation, this.heroCount);
    gl.uniform4fv(cu.u_heroTiles as WebGLUniformLocation, this.heroTiles);
    gl.uniform4fv(cu.u_heroRim as WebGLUniformLocation, this.heroRims);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    stats.drawCalls += 1;
    gl.bindVertexArray(null);
  }

  /**
   * Give each hero hull a tile centred on it, its corner on a whole canvas pixel
   * so the tile maps 1:1 onto the canvas. A hull too large for a tile (a far
   * zoom-in) or wholly off screen stays an ordinary scene mesh: its row's hero
   * flag is cleared before upload, so the scene pass draws it in full.
   */
  private assignHeroTiles(frame: SceneFrame, targets: Targets): void {
    const view = frame.view;
    const kx = (view.zoom * targets.width) / view.width;
    const ky = (view.zoom * targets.height) / view.height;
    const rows = frame.meshes;
    let count = 0;
    for (let h = 0; h < frame.heroCount; h++) {
      const row = frame.heroRows[h] as number;
      const o = row * MESH_ROW;
      const x = rows[o] as number;
      const y = rows[o + 1] as number;
      const half = (frame.heroReach[h] as number) * Math.max(kx, ky) + HERO_PAD;
      // Canvas pixels, y up like the framebuffer.
      const px = targets.width / 2 + (x - view.centerX) * kx;
      const py = targets.height / 2 - (y - view.centerY) * ky;
      const fits = 2 * half + 2 <= HERO_TILE;
      const visible =
        px + half >= 0 &&
        px - half <= targets.width &&
        py + half >= 0 &&
        py - half <= targets.height;
      if (!fits || !visible) {
        rows[o + MESH_HERO] = 0;
        continue;
      }
      const cornerX = Math.floor(px - HERO_TILE / 2);
      const cornerY = Math.floor(py - HERO_TILE / 2);
      const t = count * 4;
      this.heroTiles[t] = cornerX;
      this.heroTiles[t + 1] = cornerY;
      this.heroTiles[t + 2] = (count % 2) * HERO_TILE;
      this.heroTiles[t + 3] = Math.floor(count / 2) * HERO_TILE;
      // The world point at the tile's centre, and clip units per world unit across one tile.
      this.heroViews[t] = view.centerX + (cornerX + HERO_TILE / 2 - targets.width / 2) / kx;
      this.heroViews[t + 1] = view.centerY + (targets.height / 2 - cornerY - HERO_TILE / 2) / ky;
      this.heroViews[t + 2] = (2 * kx) / HERO_TILE;
      this.heroViews[t + 3] = (-2 * ky) / HERO_TILE;
      // The silhouette rim: the crew color toward white, as strong as the hull's facet rim,
      // a fixed share of the hull's on-screen reach wide.
      const strength = (rows[o + MESH_RIM] as number) * HERO_RIM.gain;
      for (let c = 0; c < 3; c++) {
        const identity = rows[o + 8 + c] as number;
        this.heroRims[t + c] = (identity + (1 - identity) * SHADING.rimWhiteMix) * strength;
      }
      this.heroRims[t + 3] = Math.min(
        HERO_RIM.maxWidth,
        Math.max(HERO_RIM.minWidth, (half - HERO_PAD) * HERO_RIM.widthShare)
      );
      this.heroRows[count] = row;
      count += 1;
    }
    this.heroCount = count;
    this.frameStats.heroTiles = count;
  }

  /** Draw each hero hull, multisampled, into its tile, then resolve the atlas for the composite. */
  private drawHeroTiles(frame: SceneFrame): void {
    if (this.heroCount === 0) {
      return;
    }
    const gl = this.gl;
    const hero = this.hero;
    gl.bindFramebuffer(gl.FRAMEBUFFER, hero.msaaFbo ?? hero.fbo);
    gl.enable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.useProgram(this.mesh.program);
    const mu = this.mesh.uniforms;
    gl.uniform1f(mu.u_shadow as WebGLUniformLocation, 0);
    gl.uniform1f(mu.u_heroPass as WebGLUniformLocation, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.bindVertexArray(this.heroArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
    for (let i = 0; i < this.heroCount; i++) {
      const t = i * 4;
      const atlasX = this.heroTiles[t + 2] as number;
      const atlasY = this.heroTiles[t + 3] as number;
      gl.viewport(atlasX, atlasY, HERO_TILE, HERO_TILE);
      gl.scissor(atlasX, atlasY, HERO_TILE, HERO_TILE);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(
        mu.u_view as WebGLUniformLocation,
        this.heroViews[t] as number,
        this.heroViews[t + 1] as number,
        this.heroViews[t + 2] as number,
        this.heroViews[t + 3] as number
      );
      const row = this.heroRows[i] as number;
      for (let a = 0; a < MESH_ROW / 4; a++) {
        gl.vertexAttribPointer(a, 4, gl.FLOAT, false, MESH_ROW * 4, (row * MESH_ROW + a * 4) * 4);
      }
      const vertices = frame.meshes[row * MESH_ROW + 5] as number;
      gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, 1);
      this.frameStats.drawCalls += 1;
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    if (hero.msaaFbo) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, hero.msaaFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, hero.fbo);
      gl.blitFramebuffer(
        0,
        0,
        HERO_ATLAS,
        HERO_ATLAS,
        0,
        0,
        HERO_ATLAS,
        HERO_ATLAS,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST
      );
    }
  }

  /** Upload this frame's floor lights to the bound program. */
  private setLights(
    lights: WebGLUniformLocation,
    count: WebGLUniformLocation,
    frame: SceneFrame
  ): void {
    const gl = this.gl;
    gl.uniform1i(count, frame.floorLightCount);
    if (frame.floorLightCount > 0) {
      gl.uniform4fv(lights, frame.floorLights, 0, frame.floorLightCount * FLOOR_LIGHT_ROW);
    }
  }

  destroy(): void {
    this.owner.destroy();
    this.targets = null;
  }

  private upload(frame: SceneFrame): void {
    const gl = this.gl;
    const stats = this.frameStats;
    if (frame.meshCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.meshes, 0, frame.meshCount * MESH_ROW);
      stats.uploadedBytes += frame.meshCount * MESH_ROW * 4;
    }
    if (frame.rockCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.rockBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.rocks, 0, frame.rockCount * ROCK_ROW);
      stats.uploadedBytes += frame.rockCount * ROCK_ROW * 4;
    }
    if (frame.floorLineCount > 0 || frame.lineCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
      if (frame.floorLineCount > 0) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.floorLines, 0, frame.floorLineCount * LINE_ROW);
      }
      if (frame.lineCount > 0) {
        gl.bufferSubData(
          gl.ARRAY_BUFFER,
          this.floorCapacity * LINE_ROW * 4,
          frame.lines,
          0,
          frame.lineCount * LINE_ROW
        );
      }
      stats.uploadedBytes += (frame.floorLineCount + frame.lineCount) * LINE_ROW * 4;
    }
    if (frame.ribbonSegmentCount > 0) {
      const floats = frame.ribbonSegmentCount * RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.ribbons, 0, floats);
      stats.uploadedBytes += floats * 4;
    }
    const dirty = frame.particles.takeDirty(this.dirty);
    if (dirty.to > dirty.from) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        dirty.from * PARTICLE_FLOATS * 4,
        frame.particles.data,
        dirty.from * PARTICLE_FLOATS,
        (dirty.to - dirty.from) * PARTICLE_FLOATS
      );
      stats.uploadedBytes += (dirty.to - dirty.from) * PARTICLE_FLOATS * 4;
    }
  }

  /** Re-upload contour instances only when the visible candidate set changes. */
  private syncContours(layers: readonly ContourLayer[]): void {
    let changed = layers.length !== this.contourSources.length;
    if (!changed) {
      for (let i = 0; i < layers.length; i++) {
        if (layers[i]?.segments !== this.contourSources[i]) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) {
      return;
    }
    let total = 0;
    for (const layer of layers) {
      total += layer.segments.length;
    }
    if (this.contourScratch.length < total * LINE_ROW) {
      this.contourScratch = new Float32Array(Math.ceil(total * 1.5) * LINE_ROW);
    }
    const data = this.contourScratch;
    const ink = this.ink;
    let o = 0;
    this.contourSources.length = 0;
    for (const layer of layers) {
      this.contourSources.push(layer.segments);
      contourInk(layer.index, ink);
      for (const segment of layer.segments) {
        data[o] = segment.ax;
        data[o + 1] = segment.ay;
        data[o + 2] = segment.bx;
        data[o + 3] = segment.by;
        data[o + 4] = ink.halfWidth;
        data[o + 5] = ink.glow;
        data[o + 6] = ink.color[0];
        data[o + 7] = ink.color[1];
        data[o + 8] = ink.color[2];
        data[o + 9] = ink.alpha;
        data[o + 10] = 0;
        data[o + 11] = contourRowKey(layer.index, segment.rail);
        o += LINE_ROW;
      }
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.contourBuffer);
    if (total > this.contourCapacity) {
      this.contourCapacity = Math.ceil(total * 1.5);
      gl.bufferData(gl.ARRAY_BUFFER, this.contourCapacity * LINE_ROW * 4, gl.DYNAMIC_DRAW);
    }
    if (total > 0) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, total * LINE_ROW);
    }
    this.contourCount = total;
    this.frameStats.contourSegments = total;
    this.frameStats.contourUploads += 1;
    this.frameStats.uploadedBytes += total * LINE_ROW * 4;
  }

  /** Upload a patch's baked floor when the visible patch changes; nothing per frame otherwise. */
  private syncFloor(floor: FloorTint | null): void {
    if (floor === this.floorSource) {
      return;
    }
    this.floorSource = floor;
    if (!floor) {
      return;
    }
    const gl = this.gl;
    if (this.floorTexture && this.floorDim !== floor.dim) {
      this.owner.releaseTargets([this.floorTexture], [], []);
      this.floorTexture = null;
    }
    if (!this.floorTexture) {
      this.floorTexture = this.owner.texture(floor.dim, floor.dim, gl.RGBA8);
      this.floorDim = floor.dim;
      this.linear();
    }
    gl.bindTexture(gl.TEXTURE_2D, this.floorTexture);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      floor.dim,
      floor.dim,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      floor.colors
    );
    this.frameStats.uploadedBytes += floor.colors.byteLength;
  }

  private link<Name extends string>(
    vertex: string,
    fragment: string,
    names: readonly Name[]
  ): Program<Name> {
    const program = this.owner.program(vertex, fragment);
    const uniforms = {} as Record<Name, WebGLUniformLocation>;
    for (const name of names) {
      uniforms[name] = this.owner.uniform(program, name);
    }
    return { program, uniforms };
  }

  private lineArray(
    corners: WebGLBuffer,
    rows: WebGLBuffer,
    byteOffset: number
  ): WebGLVertexArrayObject {
    const gl = this.gl;
    const array = this.owner.vertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, rows);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, LINE_ROW * 4, byteOffset + i * 16);
      gl.vertexAttribDivisor(i + 1, 1);
    }
    gl.bindVertexArray(null);
    return array;
  }

  private instanceArray(
    rows: WebGLBuffer,
    floats: number,
    attributes: number,
    firstLocation: number,
    corners: WebGLBuffer | null
  ): WebGLVertexArrayObject {
    const gl = this.gl;
    const array = this.owner.vertexArray();
    gl.bindVertexArray(array);
    if (corners) {
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, rows);
    for (let i = 0; i < attributes; i++) {
      const location = firstLocation + i;
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 4, gl.FLOAT, false, floats * 4, i * 16);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);
    return array;
  }

  private nearest(): void {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private linear(): void {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
}
