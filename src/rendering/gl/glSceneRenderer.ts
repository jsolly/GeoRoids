/**
 * The WebGL2 world backend. It draws one `SceneFrame` per animation frame in at
 * most 17 draw calls plus four per hero hull: the floor's surge and heave
 * fields, the two passes that make them the ground's one motion, contours, floor lines, two
 * shadow passes, rocks, models, air lines, exhaust ribbons, particles, then bright
 * pass, two blur passes and one composite; each hero adds its shadow, its light
 * for the bloom, its tile and the quad that lays the tile over the finished world.
 *
 * Hero hulls (the crew's ships) are the objects the eye rests on, so they never
 * inherit the governed scene scale: `HeroHulls` lights each one's baked pictures,
 * supersampled, in a tile of its own. In the scene pass a hero leaves only its
 * soft floor shadow and its lamps' light.
 * The scene target starts transparent; the composite lays the baked contour
 * floor (elevation tint, haze and star dust) under whatever the scene left uncovered, so
 * the floor costs no draw call of its own. It never reads pixels back and never
 * copies itself into another canvas.
 */

import { GpuResources } from '../gpuResources';
import { FIREBALL_FILM } from '../scene/fireballs';
import { floorGrainTile, GRAIN_SIZE } from '../scene/floorGrain';
import { FLOOR_HEAVE } from '../scene/floorHeave';
import {
  CONTOUR_INK,
  CONTOUR_LOCK_LOOK,
  type ContourInkStyle,
  contourInk,
  contourRowKey,
  FLOOR_LIGHT_ROW,
  type FloorRelief,
  packFloorControls,
} from '../scene/floorLook';
import { FLOOR_SURGE } from '../scene/floorSurge';
import { HEADLIGHT, HEADLIGHT_ROW } from '../scene/headlights';
import { meshAtlas } from '../scene/meshes';
import { MESH_FLOATS_PER_VERTEX } from '../scene/meshGeometry';
import { MOVED_GROUND } from '../scene/movedGround';
import { PARTICLE_FLOATS } from '../scene/particles';
import { PUFF_ACROSS, PUFF_DOWN, PUFF_SIZE, puffTile } from '../scene/puffs';
import { ROCK_FORM_TEXELS } from '../scene/rockCells';
import { rockForms } from '../scene/rockForms';
import { FLAT_RELIEF, RELIEF } from '../scene/rockRelief';
import {
  type ContourLayer,
  LINE_GLOW_ALPHA,
  LINE_ROW,
  MESH_ROW,
  RIBBON_SEGMENT_VERTICES,
  RIBBON_VERTEX,
  ROCK_ROW,
  type SceneFrame,
  type SceneView,
  SURGE_ROW,
} from '../scene/sceneFrame';
import { hexToRgb, SHADOW_DIRECTION } from '../scene/shading';
import { ATLAS_WIDTH, setBurstLights } from './glCommon';
import {
  BLUR_FRAGMENT,
  BRIGHT_FRAGMENT,
  COMPOSITE_FRAGMENT,
  COMPOSITE_TILES,
  COMPOSITE_VERTEX,
  CONTOUR_COLUMNS,
  EFFECT_HEIGHT,
  FULLSCREEN_VERTEX,
  GATHER_MOVED_FRAGMENT,
  HEADLIGHT_FRAGMENT,
  HEADLIGHT_VERTEX,
  LIMIT_MOVED_FRAGMENT,
  LINE_FRAGMENT,
  LINE_VERTEX,
  MESH_FRAGMENT,
  MESH_VERTEX,
  PARTICLE_FRAGMENT,
  PARTICLE_VERTEX,
  RIBBON_FRAGMENT,
  RIBBON_VERTEX_SHADER,
  ROCK_FRAGMENT,
  ROCK_SHADOW_FRAGMENT,
  ROCK_SHADOW_VERTEX,
  ROCK_VERTEX,
  SURGE_FRAGMENT,
  SURGE_VERTEX,
} from './glShaders';
import { HeroHulls } from './heroHulls';

const VOID = hexToRgb('#000011');
/** Mip levels of the grain tile, down to one texel. */
const GRAIN_LEVELS = Math.log2(GRAIN_SIZE) + 1;
/** And of the puff tile, down to where one puff would run into the next. */
const PUFF_LEVELS = 5;
const BLOOM_THRESHOLD = 0.92;
const BLOOM_GAIN = 0.85;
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

/**
 * Neighbouring meshes share an instanced draw, which covers the longest of them, while none is more
 * than this many times as long as another: a run of pipe never pays for a whole deck.
 */
const MESH_RUN_SPREAD = 4;

/** The strip one contour segment draws: `CONTOUR_COLUMNS` pairs of (share along it, side). */
function contourStrip(): Float32Array {
  const corners = new Float32Array(CONTOUR_COLUMNS * 4);
  for (let i = 0; i < CONTOUR_COLUMNS; i++) {
    corners.set([i / (CONTOUR_COLUMNS - 1), 1, i / (CONTOUR_COLUMNS - 1), -1], i * 4);
  }
  return corners;
}

interface Program<Name extends string = string> {
  program: WebGLProgram;
  uniforms: Record<Name, WebGLUniformLocation>;
}

interface MovedTarget {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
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
  /** The floor's surge field, `FLOOR_SURGE.divisor` times smaller than the canvas. */
  surge: WebGLTexture;
  surgeFbo: WebGLFramebuffer;
  surgeWidth: number;
  surgeHeight: number;
  /** The floor's heave field, `FLOOR_HEAVE.divisor` times smaller; null where no target holds a push. */
  heave: WebGLTexture | null;
  heaveFbo: WebGLFramebuffer | null;
  heaveWidth: number;
  heaveHeight: number;
  /** How far the ground has come, `MOVED_GROUND.divisor` times smaller: as gathered, then held in bounds. */
  moved: {
    gathered: MovedTarget;
    held: MovedTarget;
    width: number;
    height: number;
  } | null;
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
    | 'u_focusLine'
    | 'u_idleRun'
    | 'u_focus'
    | 'u_hush'
    | 'u_reach'
    | 'u_pulse'
    | 'u_focusColor'
    | 'u_ends'
    | 'u_floorLit'
    | 'u_floor'
    | 'u_floorMap'
    | 'u_lights'
    | 'u_lightCount'
    | 'u_surge'
    | 'u_moved'
    | 'u_moving'
    | 'u_ships'
    | 'u_crowd'
  >;
  private readonly surge: Program<'u_view'>;
  private readonly gatherMoved: Program<
    'u_surge' | 'u_heave' | 'u_heaving' | 'u_floor' | 'u_floorMap' | 'u_world'
  >;
  private readonly limitMoved: Program<'u_gathered' | 'u_world'>;
  private readonly headlight: Program<'u_view'>;
  private readonly mesh: Program<
    'u_view' | 'u_atlas' | 'u_shadow' | 'u_shadowDir' | 'u_bursts' | 'u_burstCount'
  >;
  private readonly rock: Program<
    'u_view' | 'u_forms' | 'u_relief' | 'u_pixel' | 'u_bursts' | 'u_burstCount'
  >;
  private readonly rockShadow: Program<'u_view' | 'u_forms' | 'u_shadowDir'>;
  private readonly particle: Program<
    'u_view' | 'u_time' | 'u_low' | 'u_hull' | 'u_puffs' | 'u_fireballs'
  >;
  private readonly ribbon: Program<'u_view' | 'u_moved' | 'u_moving'>;
  private readonly bright: Program<'u_source' | 'u_texel' | 'u_threshold' | 'u_sceneRect'>;
  private readonly blur: Program<'u_source' | 'u_direction'>;
  private readonly composite: Program<
    | 'u_scene'
    | 'u_bloom'
    | 'u_floor'
    | 'u_grain'
    | 'u_bloomGain'
    | 'u_aspect'
    | 'u_sceneRect'
    | 'u_world'
    | 'u_floorControls'
    | 'u_floorMap'
    | 'u_void'
    | 'u_dustScale'
    | 'u_smooth'
    | 'u_sheenDrift'
    | 'u_cast'
    | 'u_hush'
    | 'u_lights'
    | 'u_lightCount'
    | 'u_surge'
    | 'u_moved'
    | 'u_moving'
  >;
  private readonly atlas: WebGLTexture;
  private readonly grain: WebGLTexture;
  private readonly puffs: WebGLTexture;
  /** The film of the fireballs: empty, so none shows, until it has been fetched. */
  private readonly fireballs: WebGLTexture;
  /** The skin of stone and metal: flat until it has been fetched. */
  private relief: WebGLTexture;
  private readonly heroes: HeroHulls;
  private readonly contourArray: WebGLVertexArrayObject;
  private readonly contourBuffer: WebGLBuffer;
  private contourCapacity = 0;
  private contourScratch = new Float32Array(0);
  private contourCount = 0;
  private readonly contourSources: ContourLayer['segments'][] = [];
  private readonly ink: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
  /** The relief twice: half floats to filter, and the heights as full floats to fetch. */
  private floorTexture: WebGLTexture | null = null;
  private floorControls: WebGLTexture | null = null;
  private floorDim = 0;
  private floorSource: FloorRelief | null = null;
  private readonly floorArray: WebGLVertexArrayObject;
  private readonly airArray: WebGLVertexArrayObject;
  private readonly lineBuffer: WebGLBuffer;
  private readonly floorCapacity: number;
  private readonly meshArray: WebGLVertexArrayObject;
  private readonly meshBuffer: WebGLBuffer;
  private readonly rockArray: WebGLVertexArrayObject;
  private readonly rockBuffer: WebGLBuffer;
  /** One row of planes per cut rock form (`rockForms`), and the version last uploaded. */
  private readonly formTexture: WebGLTexture;
  private formVersion = 0;
  private readonly ribbonArray: WebGLVertexArrayObject;
  private readonly ribbonBuffer: WebGLBuffer;
  private readonly surgeArray: WebGLVertexArrayObject;
  private readonly surgeBuffer: WebGLBuffer;
  private readonly heaveArray: WebGLVertexArrayObject;
  private readonly heaveBuffer: WebGLBuffer;
  private readonly headlightArray: WebGLVertexArrayObject;
  private readonly headlightBuffer: WebGLBuffer;
  private readonly particleArray: WebGLVertexArrayObject;
  private readonly particleBuffer: WebGLBuffer;
  private readonly particleCapacity: number;
  private readonly emptyArray: WebGLVertexArrayObject;
  private targets: Targets | null = null;
  private sceneScale = 1;
  private targetBytes = 0;
  /** Set while `warm` draws: every draw call runs, with one empty instance at least. */
  private warming = false;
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
      'u_focusLine',
      'u_idleRun',
      'u_focus',
      'u_hush',
      'u_reach',
      'u_pulse',
      'u_focusColor',
      'u_ends',
      'u_floorLit',
      'u_floor',
      'u_floorMap',
      'u_lights',
      'u_lightCount',
      'u_surge',
      'u_moved',
      'u_moving',
      'u_ships',
      'u_crowd',
    ]);
    this.surge = this.link(SURGE_VERTEX, SURGE_FRAGMENT, ['u_view']);
    this.gatherMoved = this.link(FULLSCREEN_VERTEX, GATHER_MOVED_FRAGMENT, [
      'u_surge',
      'u_heave',
      'u_heaving',
      'u_floor',
      'u_floorMap',
      'u_world',
    ]);
    this.limitMoved = this.link(FULLSCREEN_VERTEX, LIMIT_MOVED_FRAGMENT, ['u_gathered', 'u_world']);
    this.headlight = this.link(HEADLIGHT_VERTEX, HEADLIGHT_FRAGMENT, ['u_view']);
    this.mesh = this.link(MESH_VERTEX, MESH_FRAGMENT, [
      'u_view',
      'u_atlas',
      'u_shadow',
      'u_shadowDir',
      'u_bursts',
      'u_burstCount',
    ]);
    this.rock = this.link(ROCK_VERTEX, ROCK_FRAGMENT, [
      'u_view',
      'u_forms',
      'u_relief',
      'u_pixel',
      'u_bursts',
      'u_burstCount',
    ]);
    this.rockShadow = this.link(ROCK_SHADOW_VERTEX, ROCK_SHADOW_FRAGMENT, [
      'u_view',
      'u_forms',
      'u_shadowDir',
    ]);
    this.particle = this.link(PARTICLE_VERTEX, PARTICLE_FRAGMENT, [
      'u_view',
      'u_time',
      'u_low',
      'u_hull',
      'u_puffs',
      'u_fireballs',
    ]);
    this.ribbon = this.link(RIBBON_VERTEX_SHADER, RIBBON_FRAGMENT, [
      'u_view',
      'u_moved',
      'u_moving',
    ]);
    this.bright = this.link(FULLSCREEN_VERTEX, BRIGHT_FRAGMENT, [
      'u_source',
      'u_texel',
      'u_threshold',
      'u_sceneRect',
    ]);
    this.blur = this.link(FULLSCREEN_VERTEX, BLUR_FRAGMENT, ['u_source', 'u_direction']);
    this.composite = this.link(COMPOSITE_VERTEX, COMPOSITE_FRAGMENT, [
      'u_scene',
      'u_bloom',
      'u_floor',
      'u_grain',
      'u_bloomGain',
      'u_aspect',
      'u_sceneRect',
      'u_world',
      'u_floorControls',
      'u_floorMap',
      'u_void',
      'u_dustScale',
      'u_smooth',
      'u_sheenDrift',
      'u_cast',
      'u_hush',
      'u_lights',
      'u_lightCount',
      'u_surge',
      'u_moved',
      'u_moving',
    ]);

    const atlasData = meshAtlas();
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

    this.grain = owner.texture(GRAIN_SIZE, GRAIN_SIZE, gl.RGBA8, GRAIN_LEVELS);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      GRAIN_SIZE,
      GRAIN_SIZE,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      floorGrainTile()
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

    const puffsWidth = PUFF_SIZE * PUFF_ACROSS;
    const puffsHeight = PUFF_SIZE * PUFF_DOWN;
    this.puffs = owner.texture(puffsWidth, puffsHeight, gl.RGBA8, PUFF_LEVELS);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      puffsWidth,
      puffsHeight,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      puffTile()
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.fireballs = owner.texture(FIREBALL_FILM.width, FIREBALL_FILM.height, gl.R8);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.relief = this.reliefTexture(FLAT_RELIEF, 1, 1);

    const corners = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const quad = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    this.contourBuffer = owner.buffer();
    const strip = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, strip);
    gl.bufferData(gl.ARRAY_BUFFER, contourStrip(), gl.STATIC_DRAW);
    this.contourArray = this.lineArray(strip, this.contourBuffer, 0);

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
    this.heroes = new HeroHulls(gl, owner);

    this.rockBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rockBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, capacity.rocks * ROCK_ROW * 4, gl.DYNAMIC_DRAW);
    this.rockArray = this.instanceArray(this.rockBuffer, ROCK_ROW, ROCK_ROW / 4, 0, null);
    this.formTexture = owner.texture(ROCK_FORM_TEXELS, rockForms.slots, gl.RGBA32F);
    this.nearest();

    this.ribbonBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      capacity.ribbonSegments * RIBBON_SEGMENT_VERTICES * RIBBON_VERTEX * 4,
      gl.DYNAMIC_DRAW
    );
    this.ribbonArray = owner.vertexArray();
    gl.bindVertexArray(this.ribbonArray);
    for (const [i, size] of [4, 4, 3].entries()) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, RIBBON_VERTEX * 4, i * 16);
    }
    gl.bindVertexArray(null);

    this.surgeBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.surgeBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, capacity.surges * SURGE_ROW * 4, gl.DYNAMIC_DRAW);
    this.surgeArray = this.instanceArray(this.surgeBuffer, SURGE_ROW, SURGE_ROW / 4, 0, null);
    this.heaveBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.heaveBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, capacity.heaves * SURGE_ROW * 4, gl.DYNAMIC_DRAW);
    this.heaveArray = this.instanceArray(this.heaveBuffer, SURGE_ROW, SURGE_ROW / 4, 0, null);

    this.headlightBuffer = owner.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.headlightBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, HEADLIGHT.capacity * HEADLIGHT_ROW * 4, gl.DYNAMIC_DRAW);
    this.headlightArray = this.instanceArray(
      this.headlightBuffer,
      HEADLIGHT_ROW,
      HEADLIGHT_ROW / 4,
      0,
      null
    );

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

  /** Put the fireballs' film on the graphics card; until then their blasts show no fire. */
  takeFireballs(film: ImageBitmap): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.fireballs);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      FIREBALL_FILM.width,
      FIREBALL_FILM.height,
      gl.RED,
      gl.UNSIGNED_BYTE,
      film
    );
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Put the carved skin of rocks on the graphics card. */
  takeRelief(texels: Uint8Array): void {
    this.owner.releaseTargets([this.relief], [], []);
    this.relief = this.reliefTexture(texels, RELIEF.size, RELIEF.levels);
  }

  private reliefTexture(texels: Uint8Array, size: number, levels: number): WebGLTexture {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE7);
    const texture = this.owner.textureArray(size, RELIEF.layers, gl.RGBA8, levels);
    const target = gl.TEXTURE_2D_ARRAY;
    const kind = gl.UNSIGNED_BYTE;
    gl.texSubImage3D(target, 0, 0, 0, 0, size, size, RELIEF.layers, gl.RGBA, kind, texels);
    gl.generateMipmap(target);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.activeTexture(gl.TEXTURE0);
    return texture;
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
        [
          current.scene,
          current.bloomA,
          current.bloomB,
          current.surge,
          ...(current.heave ? [current.heave] : []),
          ...(current.moved ? [current.moved.gathered.texture, current.moved.held.texture] : []),
        ],
        [
          current.sceneFbo,
          current.bloomAFbo,
          current.bloomBFbo,
          current.surgeFbo,
          ...(current.heaveFbo ? [current.heaveFbo] : []),
          ...(current.moved ? [current.moved.gathered.fbo, current.moved.held.fbo] : []),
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
    const surgeWidth = Math.max(1, Math.ceil(config.width / FLOOR_SURGE.divisor));
    const surgeHeight = Math.max(1, Math.ceil(config.height / FLOOR_SURGE.divisor));
    const surge = this.owner.texture(surgeWidth, surgeHeight, format);
    this.linear();
    const surgeFbo = this.owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, surgeFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, surge, 0);
    const heaveWidth = Math.max(1, Math.ceil(config.width / FLOOR_HEAVE.divisor));
    const heaveHeight = Math.max(1, Math.ceil(config.height / FLOOR_HEAVE.divisor));
    let heave: WebGLTexture | null = null;
    let heaveFbo: WebGLFramebuffer | null = null;
    let moved: Targets['moved'] = null;
    // A push has a sign, which an eight-bit target cannot hold: there the ground lies still.
    if (this.floatTargets) {
      heave = this.owner.texture(heaveWidth, heaveHeight, format);
      this.linear();
      heaveFbo = this.owner.framebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, heaveFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, heave, 0);
      const width = Math.max(1, Math.ceil(config.width / MOVED_GROUND.divisor));
      const height = Math.max(1, Math.ceil(config.height / MOVED_GROUND.divisor));
      moved = {
        gathered: this.movedTarget(width, height),
        held: this.movedTarget(width, height),
        width,
        height,
      };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const colorBytes = config.width * config.height * texelBytes;
    const bytes =
      colorBytes * (samples >= 2 ? 1 + samples : 1) +
      config.width * config.height * 4 * Math.max(1, samples) +
      (bloomWidth * bloomHeight * 2 +
        surgeWidth * surgeHeight +
        (heave ? heaveWidth * heaveHeight : 0) +
        (moved ? moved.width * moved.height : 0)) *
        texelBytes;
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
      surge,
      surgeFbo,
      surgeWidth,
      surgeHeight,
      heave,
      heaveFbo,
      heaveWidth,
      heaveHeight,
      moved,
      renderbuffers,
    };
    this.frameStats.samples = samples;
    this.frameStats.bloomDivisor = config.bloomDivisor;
    this.targetBytes = bytes;
  }

  private movedTarget(width: number, height: number): MovedTarget {
    const gl = this.gl;
    const texture = this.owner.texture(width, height, gl.RG16F);
    this.linear();
    const fbo = this.owner.framebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, fbo };
  }

  /**
   * Draw `frame` with every draw call issued at least once (an empty instance where the
   * frame has none), so the driver builds every program and pipeline now, behind the
   * title, instead of stalling the first busy frame of play mid-launch.
   */
  warm(frame: SceneFrame, pixelRatio: number): void {
    this.warming = true;
    try {
      this.render(frame, pixelRatio);
      // Nothing shows this canvas behind the title, so nothing else sends its commands on: left in
      // the queue, all of this work would reach the GPU as the launch first shows play.
      this.gl.flush();
    } finally {
      this.warming = false;
    }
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
    this.syncForms();
    this.heroes.prepare(frame, targets);
    stats.heroTiles = this.heroes.drawn();
    stats.targetBytes = this.targetBytes + this.heroes.bytes();
    this.upload(frame);
    const least = this.warming ? 1 : 0;
    const floorLineCount = Math.max(least, frame.floorLineCount);
    const headlightCount = Math.max(least, frame.headlightCount);
    const rockCount = Math.max(least, frame.rockCount);
    const meshCount = Math.max(least, frame.meshCount);
    const lineCount = Math.max(least, frame.lineCount);
    const ribbonSegmentCount = Math.max(least, frame.ribbonSegmentCount);
    const particles = Math.max(least, frame.particles.spawned);

    const view = frame.view;
    const viewX = (2 * view.zoom) / view.width;
    const viewY = (-2 * view.zoom) / view.height;
    const pixel = 1 / (view.zoom * pixelRatio);
    // The governed part of the fixed scene target.
    const sceneWidth = Math.max(1, Math.round(targets.width * this.sceneScale));
    const sceneHeight = Math.max(1, Math.round(targets.height * this.sceneScale));

    this.gatherSurge(frame, targets, viewX, viewY);
    this.gatherHeave(frame, targets, viewX, viewY);
    this.moveGround(frame, targets);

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

    // Floor: contours, then stars, conduits and the boundary.
    gl.useProgram(this.line.program);
    const lu = this.line.uniforms;
    gl.uniform4f(lu.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
    gl.uniform1f(lu.u_pixel as WebGLUniformLocation, pixel);
    gl.uniform1f(lu.u_height as WebGLUniformLocation, 0);
    const focus = frame.contourFocus;
    const lockLight =
      focus.strength > 0 || focus.pulseStrength > 0
        ? focus.strength * (1 + CONTOUR_LOCK_LOOK.leadGain) +
          focus.contact +
          focus.pulseStrength +
          focus.flowStrength
        : 0;
    gl.uniform3f(lu.u_focusLine as WebGLUniformLocation, focus.level, focus.rail, lockLight);
    gl.uniform4f(
      lu.u_focus as WebGLUniformLocation,
      focus.along,
      focus.loop,
      focus.way,
      focus.strength
    );
    gl.uniform1f(lu.u_hush as WebGLUniformLocation, focus.hush);
    gl.uniform1f(lu.u_idleRun as WebGLUniformLocation, frame.idleRun);
    gl.uniform4f(
      lu.u_reach as WebGLUniformLocation,
      focus.ahead,
      focus.behind,
      focus.dark,
      focus.darkShare
    );
    gl.uniform4f(
      lu.u_pulse as WebGLUniformLocation,
      focus.pulseReach,
      focus.pulseStrength,
      focus.flowAt,
      focus.flowStrength
    );
    gl.uniform3f(
      lu.u_focusColor as WebGLUniformLocation,
      focus.color[0],
      focus.color[1],
      focus.color[2]
    );
    gl.uniform4f(
      lu.u_ends as WebGLUniformLocation,
      focus.blocked,
      focus.length,
      focus.contact,
      focus.pulseBack
    );
    // Contour ink is sized in CSS pixels so the floor stays crisp at every zoom.
    gl.uniform1f(lu.u_widthScale as WebGLUniformLocation, 1 / view.zoom);
    gl.uniform1f(lu.u_glowAlpha as WebGLUniformLocation, CONTOUR_INK.glowAlpha);
    gl.uniform1f(lu.u_floorLit as WebGLUniformLocation, 1);
    this.bindFloor(lu.u_floor as WebGLUniformLocation, lu.u_floorMap as WebGLUniformLocation);
    this.setLights(
      lu.u_lights as WebGLUniformLocation,
      lu.u_lightCount as WebGLUniformLocation,
      frame
    );
    this.bindSurge(targets, lu.u_surge as WebGLUniformLocation);
    this.bindMoved(
      frame,
      targets,
      lu.u_moved as WebGLUniformLocation,
      lu.u_moving as WebGLUniformLocation
    );
    gl.uniform2fv(lu.u_ships as WebGLUniformLocation, frame.calm.ships);
    const { crowd, count, zoom } = frame.calm;
    gl.uniform3f(lu.u_crowd as WebGLUniformLocation, crowd, count, zoom);
    if (this.contourCount > 0) {
      // MAX, not additive: neighbouring capsules overlap at every joint, and summing
      // their glow would bead each line with bright dots. Contours draw first, so
      // nothing beneath them is lost.
      gl.blendEquation(gl.MAX);
      gl.bindVertexArray(this.contourArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, CONTOUR_COLUMNS * 2, this.contourCount);
      gl.blendEquation(gl.FUNC_ADD);
      stats.drawCalls += 1;
    }
    if (headlightCount > 0) {
      gl.useProgram(this.headlight.program);
      const hu = this.headlight.uniforms;
      gl.uniform4f(hu.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
      gl.bindVertexArray(this.headlightArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, headlightCount);
      stats.drawCalls += 1;
      gl.useProgram(this.line.program);
    }
    gl.uniform3f(lu.u_focusLine as WebGLUniformLocation, 0, 0, 0);
    gl.uniform1f(lu.u_floorLit as WebGLUniformLocation, 0);
    gl.uniform1f(lu.u_widthScale as WebGLUniformLocation, 1);
    gl.uniform1f(lu.u_glowAlpha as WebGLUniformLocation, LINE_GLOW_ALPHA);
    if (floorLineCount > 0) {
      gl.bindVertexArray(this.floorArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, floorLineCount);
      stats.drawCalls += 1;
    }

    stats.drawCalls += this.heroes.drawPools(frame, viewX, viewY);

    // Drop shadows, then lit bodies with depth so banked hulls and stacked parts sort.
    const shadowX = SHADOW_DIRECTION[0];
    const shadowY = SHADOW_DIRECTION[1];
    gl.useProgram(this.mesh.program);
    const mu = this.mesh.uniforms;
    gl.uniform4f(mu.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
    gl.uniform2f(mu.u_shadowDir as WebGLUniformLocation, shadowX, shadowY);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.uniform1i(mu.u_atlas as WebGLUniformLocation, 0);
    setBurstLights(
      gl,
      mu.u_bursts as WebGLUniformLocation,
      mu.u_burstCount as WebGLUniformLocation,
      frame
    );
    if (rockCount > 0) {
      gl.useProgram(this.rockShadow.program);
      const su = this.rockShadow.uniforms;
      gl.uniform4f(su.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
      gl.uniform2f(su.u_shadowDir as WebGLUniformLocation, shadowX, shadowY);
      this.bindForms(su.u_forms as WebGLUniformLocation);
      gl.bindVertexArray(this.rockArray);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, rockCount);
      stats.drawCalls += 1;
    }
    if (meshCount > 0) {
      gl.useProgram(this.mesh.program);
      gl.uniform1f(mu.u_shadow as WebGLUniformLocation, 1);
      stats.drawCalls += this.drawMeshes(frame, least);
    }
    stats.drawCalls += this.heroes.drawShadows(frame, viewX, viewY);

    // Puffs of dust and fire lie on the floor: every body goes over them whole, so
    // no soft edge of a chunk shows the dark floor against a bright cloud.
    if (particles > 0) {
      this.drawParticles(frame, viewX, viewY, true);
      stats.drawCalls += 1;
    }

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    if (rockCount > 0) {
      gl.useProgram(this.rock.program);
      const ru = this.rock.uniforms;
      gl.uniform4f(ru.u_view as WebGLUniformLocation, view.centerX, view.centerY, viewX, viewY);
      gl.uniform1f(ru.u_pixel as WebGLUniformLocation, pixel);
      this.bindForms(ru.u_forms as WebGLUniformLocation);
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.relief);
      gl.uniform1i(ru.u_relief as WebGLUniformLocation, 7);
      gl.activeTexture(gl.TEXTURE0);
      setBurstLights(
        gl,
        ru.u_bursts as WebGLUniformLocation,
        ru.u_burstCount as WebGLUniformLocation,
        frame
      );
      gl.bindVertexArray(this.rockArray);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, rockCount);
      stats.drawCalls += 1;
    }
    if (meshCount > 0) {
      gl.useProgram(this.mesh.program);
      gl.uniform1f(mu.u_shadow as WebGLUniformLocation, 0);
      stats.drawCalls += this.drawMeshes(frame, least);
    }

    // Air: shots and cables, then particles, at effect height so the local ship stays on top.
    gl.depthMask(false);
    stats.drawCalls += this.heroes.drawGlow(frame, viewX, viewY);
    if (lineCount > 0) {
      gl.useProgram(this.line.program);
      gl.uniform1f(lu.u_height as WebGLUniformLocation, EFFECT_HEIGHT);
      gl.bindVertexArray(this.airArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lineCount);
      stats.drawCalls += 1;
    }
    if (ribbonSegmentCount > 0) {
      gl.useProgram(this.ribbon.program);
      const ribbonUniforms = this.ribbon.uniforms;
      gl.uniform4f(
        ribbonUniforms.u_view as WebGLUniformLocation,
        view.centerX,
        view.centerY,
        viewX,
        viewY
      );
      this.bindMoved(
        frame,
        targets,
        ribbonUniforms.u_moved as WebGLUniformLocation,
        ribbonUniforms.u_moving as WebGLUniformLocation
      );
      gl.bindVertexArray(this.ribbonArray);
      gl.drawArrays(gl.TRIANGLES, 0, ribbonSegmentCount * RIBBON_SEGMENT_VERTICES);
      stats.drawCalls += 1;
    }
    if (particles > 0) {
      this.drawParticles(frame, viewX, viewY, false);
      stats.drawCalls += 1;
    }
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    // Nothing reads the depth again, nor the samples once resolved: a tile-based GPU then need
    // not write them out to memory.
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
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
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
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

    stats.drawCalls += this.heroes.drawTiles(frame);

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
    gl.uniform1f(cu.u_hush as WebGLUniformLocation, frame.contourFocus.hush);
    const { cast } = frame;
    gl.uniform4f(cu.u_cast as WebGLUniformLocation, cast.x, cast.y, cast.radius, cast.ground);
    // It smooths what multisampling cannot, and a machine that cannot keep up sheds the two together.
    const smooth = targets.samples >= 2 && this.sceneScale >= 1;
    gl.uniform1i(cu.u_smooth as WebGLUniformLocation, smooth ? 1 : 0);
    gl.uniform2f(cu.u_sheenDrift as WebGLUniformLocation, frame.sheenDrift[0], frame.sheenDrift[1]);
    this.bindFloor(cu.u_floor as WebGLUniformLocation, cu.u_floorMap as WebGLUniformLocation);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.floorSource ? this.floorControls : null);
    gl.uniform1i(cu.u_floorControls as WebGLUniformLocation, 4);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.grain);
    gl.uniform1i(cu.u_grain as WebGLUniformLocation, 3);
    this.bindSurge(targets, cu.u_surge as WebGLUniformLocation);
    this.bindMoved(
      frame,
      targets,
      cu.u_moved as WebGLUniformLocation,
      cu.u_moving as WebGLUniformLocation
    );
    this.setLights(
      cu.u_lights as WebGLUniformLocation,
      cu.u_lightCount as WebGLUniformLocation,
      frame
    );
    const tiles = COMPOSITE_TILES.across * COMPOSITE_TILES.down;
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, tiles);
    stats.drawCalls += 1;
    stats.drawCalls += this.heroes.drawQuads(frame, viewX, viewY, targets.bloomA, BLOOM_GAIN);
    gl.bindVertexArray(null);
  }

  /**
   * Gather the frame's swells into the surge field. An empty field is cleared, not skipped, so
   * the last swell never stays on the floor.
   */
  private gatherSurge(frame: SceneFrame, targets: Targets, viewX: number, viewY: number): void {
    const gl = this.gl;
    const count = Math.max(this.warming ? 1 : 0, frame.surgeCount);
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.surgeFbo);
    gl.viewport(0, 0, targets.surgeWidth, targets.surgeHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (count > 0) {
      this.addSwells(frame.view, this.surgeArray, count, viewX, viewY);
    }
  }

  /** Gather the frame's pushes into the heave field; a frame with none leaves it be and unread. */
  private gatherHeave(frame: SceneFrame, targets: Targets, viewX: number, viewY: number): void {
    const gl = this.gl;
    const count = Math.max(this.warming ? 1 : 0, frame.heaveCount);
    if (count === 0 || !targets.heaveFbo) {
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.heaveFbo);
    gl.viewport(0, 0, targets.heaveWidth, targets.heaveHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.addSwells(frame.view, this.heaveArray, count, viewX, viewY);
  }

  /** Add `count` rows of `rows` up into the bound field. */
  private addSwells(
    view: Readonly<SceneView>,
    rows: WebGLVertexArrayObject,
    count: number,
    viewX: number,
    viewY: number
  ): void {
    const gl = this.gl;
    gl.useProgram(this.surge.program);
    gl.uniform4f(
      this.surge.uniforms.u_view as WebGLUniformLocation,
      view.centerX,
      view.centerY,
      viewX,
      viewY
    );
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(rows);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    this.frameStats.drawCalls += 1;
  }

  /** Whether anything moves the ground this frame. */
  private groundMoves(frame: SceneFrame, targets: Targets): boolean {
    return targets.moved !== null && (this.warming || frame.surgeCount + frame.heaveCount > 0);
  }

  /** Turn the frame's swells and pushes into the one field of how far the ground has come. */
  private moveGround(frame: SceneFrame, targets: Targets): void {
    const { moved } = targets;
    if (!(moved && this.groundMoves(frame, targets))) {
      return;
    }
    const gl = this.gl;
    const { view } = frame;
    const across = view.width / view.zoom;
    const down = view.height / view.zoom;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, moved.width, moved.height);
    gl.bindVertexArray(this.emptyArray);

    gl.bindFramebuffer(gl.FRAMEBUFFER, moved.gathered.fbo);
    gl.useProgram(this.gatherMoved.program);
    const gu = this.gatherMoved.uniforms;
    this.bindFloor(gu.u_floor as WebGLUniformLocation, gu.u_floorMap as WebGLUniformLocation);
    this.bindSurge(targets, gu.u_surge as WebGLUniformLocation);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, targets.heave);
    gl.uniform1i(gu.u_heave as WebGLUniformLocation, 6);
    gl.uniform1i(gu.u_heaving as WebGLUniformLocation, frame.heaveCount > 0 ? 1 : 0);
    gl.uniform4f(gu.u_world as WebGLUniformLocation, view.centerX, view.centerY, across, down);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, moved.held.fbo);
    gl.useProgram(this.limitMoved.program);
    const mu = this.limitMoved.uniforms;
    gl.bindTexture(gl.TEXTURE_2D, moved.gathered.texture);
    gl.uniform1i(mu.u_gathered as WebGLUniformLocation, 6);
    gl.uniform4f(mu.u_world as WebGLUniformLocation, view.centerX, view.centerY, across, down);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    this.frameStats.drawCalls += 2;
  }

  /** Bind the surge field to texture unit 5 for the bound program. */
  private bindSurge(targets: Targets, sampler: WebGLUniformLocation): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, targets.surge);
    gl.uniform1i(sampler, 5);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Bind how far the ground has come to texture unit 6 for the bound program, or mark it at rest. */
  private bindMoved(
    frame: SceneFrame,
    targets: Targets,
    sampler: WebGLUniformLocation,
    moving: WebGLUniformLocation
  ): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, targets.moved?.held.texture ?? null);
    gl.uniform1i(sampler, 6);
    gl.uniform1i(moving, this.groundMoves(frame, targets) ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Bind the current relief to texture unit 2 for the bound program, or mark it absent. */
  private bindFloor(sampler: WebGLUniformLocation, map: WebGLUniformLocation): void {
    const gl = this.gl;
    const floor = this.floorSource;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, floor ? this.floorTexture : null);
    gl.uniform1i(sampler, 2);
    if (floor) {
      gl.uniform4f(map, floor.originX, floor.originY, 1 / floor.cell, 1 / floor.dim);
    } else {
      gl.uniform4f(map, 0, 0, 0, 0);
    }
    gl.activeTexture(gl.TEXTURE0);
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

  /** Every live particle that lies low, or every other one. */
  private drawParticles(frame: SceneFrame, viewX: number, viewY: number, low: boolean): void {
    const gl = this.gl;
    const { centerX, centerY } = frame.view;
    gl.useProgram(this.particle.program);
    const pu = this.particle.uniforms;
    gl.uniform4f(pu.u_view as WebGLUniformLocation, centerX, centerY, viewX, viewY);
    gl.uniform1f(pu.u_time as WebGLUniformLocation, frame.time);
    gl.uniform1i(pu.u_low as WebGLUniformLocation, low ? 1 : 0);
    const { x, y, radius } = frame.ownHull;
    gl.uniform3f(pu.u_hull as WebGLUniformLocation, x, y, radius);
    // Unit 1, as `bindForms` does: the mesh passes on either side keep the atlas on unit 0.
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.puffs);
    gl.uniform1i(pu.u_puffs as WebGLUniformLocation, 1);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.fireballs);
    gl.uniform1i(pu.u_fireballs as WebGLUniformLocation, 6);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.particleArray);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.particleCapacity);
  }

  /** Put the cut rock forms on unit 1, which the hero hulls' shadows also use, for the bound program. */
  private bindForms(sampler: WebGLUniformLocation): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.formTexture);
    gl.uniform1i(sampler, 1);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Upload the rock forms cut since the last frame, one texture row each. */
  private syncForms(): void {
    if (this.formVersion === rockForms.version) {
      return;
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.formTexture);
    for (let slot = 0; slot < rockForms.slots; slot++) {
      if (rockForms.changedSince(slot, this.formVersion)) {
        const row = rockForms.row(slot);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, slot, row.length / 4, 1, gl.RGBA, gl.FLOAT, row);
        this.frameStats.uploadedBytes += row.byteLength;
      }
    }
    this.formVersion = rockForms.version;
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
    if (frame.surgeCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.surgeBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.surges, 0, frame.surgeCount * SURGE_ROW);
      stats.uploadedBytes += frame.surgeCount * SURGE_ROW * 4;
    }
    if (frame.heaveCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.heaveBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.heaves, 0, frame.heaveCount * SURGE_ROW);
      stats.uploadedBytes += frame.heaveCount * SURGE_ROW * 4;
    }
    if (frame.headlightCount > 0) {
      const floats = frame.headlightCount * HEADLIGHT_ROW;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.headlightBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.headlights, 0, floats);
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
        data[o + 10] = segment.along;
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

  /** Upload a patch's baked relief when the visible patch changes; nothing per frame otherwise. */
  private syncFloor(floor: FloorRelief | null): void {
    if (floor === this.floorSource) {
      return;
    }
    this.floorSource = floor;
    if (!floor) {
      return;
    }
    const gl = this.gl;
    if (this.floorTexture && this.floorControls && this.floorDim !== floor.dim) {
      this.owner.releaseTargets([this.floorTexture, this.floorControls], [], []);
      this.floorTexture = null;
      this.floorControls = null;
    }
    if (!this.floorTexture || !this.floorControls) {
      // Half floats filter linearly in WebGL2 without an extension.
      this.floorTexture = this.owner.texture(floor.dim, floor.dim, gl.RGBA16F);
      this.linear();
      this.floorControls = this.owner.texture(floor.dim, floor.dim, gl.RGBA32F);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.floorDim = floor.dim;
    }
    for (const [texture, texels] of [
      [this.floorTexture, floor.samples],
      [this.floorControls, packFloorControls(floor)],
    ] as const) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, floor.dim, floor.dim, gl.RGBA, gl.FLOAT, texels);
    }
    this.frameStats.uploadedBytes += floor.samples.byteLength * 2;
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

  /** Draw every mesh of the frame, none in fewer than `least` triangles; returns the draw calls. */
  private drawMeshes(frame: SceneFrame, least: number): number {
    const gl = this.gl;
    const { meshes } = frame;
    const meshCount = Math.max(least, frame.meshCount);
    gl.bindVertexArray(this.meshArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
    let calls = 0;
    for (let from = 0; from < meshCount; calls++) {
      let shortest = meshes[from * MESH_ROW + 5] as number;
      let longest = shortest;
      let to = from + 1;
      for (; to < meshCount; to++) {
        const next = meshes[to * MESH_ROW + 5] as number;
        if (Math.max(longest, next) > MESH_RUN_SPREAD * Math.min(shortest, next)) {
          break;
        }
        shortest = Math.min(shortest, next);
        longest = Math.max(longest, next);
      }
      for (let slot = 0; slot < MESH_ROW / 4; slot++) {
        const at = (from * MESH_ROW + slot * 4) * 4;
        gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, MESH_ROW * 4, at);
      }
      gl.drawArraysInstanced(gl.TRIANGLES, 0, Math.max(least * 3, longest), to - from);
      from = to;
    }
    return calls;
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
