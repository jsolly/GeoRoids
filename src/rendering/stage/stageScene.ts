/**
 * What the title's menu stage shows on each frame, independent of how it is
 * drawn: a hangar turntable on the contour floor carrying the Scout and the
 * Hauler on lit pedestals, a few drifting mineral rocks, engine glow, and the
 * camera that drifts around them. Choosing a ship spins the turntable until
 * that ship faces the camera; launching fires its engines, flies it off its
 * pedestal and sweeps the camera up to the play camera's straight-down view.
 *
 * Both backends draw the `StageFrame` this module builds, with play's shading
 * model (`../scene/shading.ts`), its mineral rock lighting
 * (`../scene/rockLight.ts`) and its contour floor look (`../scene/floorLook.ts`).
 */

import { WORLD_BOUNDARY } from '../../../shared/boundary';
import { createHeightfield } from '../../../shared/heightfield';
import { hullRadiusForKit } from '../../../shared/shipKits';
import { TERRAIN } from '../../../shared/terrainConfig';
import type { AsteroidMaterial, ShipKitId } from '../../../shared-types';
import { extractIsoContours } from '../../physics/terrain/contours';
import {
  CONTOUR_INK,
  type ContourInkStyle,
  contourInk,
  FLOOR_LIGHT,
  FLOOR_LIGHT_ROW,
  type FloorLightSample,
  floorLightAt,
  litInk,
} from '../scene/floorLook';
import { mineralLook, rockMineralId } from '../scene/rockMinerals';
import { CREW_LOOK, glslFloat, glslVec3, hexToRgb, type Rgb } from '../scene/shading';
import { type StagePose, type StageView, stageRayPoint, stageView } from './stageCamera';
import {
  PEDESTAL_HEIGHT,
  type StageMesh,
  stageEngineMounts,
  stagePedestalMesh,
  stagePedestalRingMesh,
  stageRockMesh,
  stageShipMesh,
  stageTurntableLightsMesh,
  stageTurntableMesh,
  TURNTABLE_HEIGHT,
} from './stageGeometry';

export const STAGE_MESH_KEYS = [
  'scout',
  'hauler',
  'pedestal',
  'pedestal-ring',
  'turntable',
  'turntable-lights',
  'rock-0',
  'rock-1',
  'rock-2',
  'rock-3',
  'rock-4',
  'rock-5',
  'rock-6',
] as const;
export type StageMeshKey = (typeof STAGE_MESH_KEYS)[number];
type RockMeshKey = Extract<StageMeshKey, `rock-${number}`>;

export interface StageMeshInstance {
  readonly mesh: StageMeshKey;
  /** Column-major model matrix: rotation, uniform scale, translation. */
  readonly model: Float32Array;
  /** Column-major 3×3 rotation for normals. */
  readonly normal: Float32Array;
  readonly identity: Readonly<Rgb>;
  readonly albedo: number;
  readonly gloss: number;
  readonly glow: number;
  readonly rim: number;
  /**
   * A rock's mineral id (`rockMineralId`): its facets are lit by play's
   * `shadeRockFacet` instead of the mesh materials, and `glow` is its core light.
   */
  readonly mineral?: number;
}

/** A soft additive glow between two world points (one point for a round glow). */
export interface StageStreak {
  readonly a: readonly [number, number, number];
  readonly b: readonly [number, number, number];
  /** World radius of the glow. */
  readonly radius: number;
  readonly color: Readonly<Rgb>;
  readonly intensity: number;
}

/** Light cast flat on a horizontal surface: a disc (`ring` 0) or a ring of radius `ring`. */
export interface StageDecal {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly ring: number;
  readonly width: number;
  readonly color: Readonly<Rgb>;
  readonly intensity: number;
}

/** The turntable's measured grid, in GeoRoids teal. */
export const GRID_COLOR: Rgb = [0.55, 0.85, 0.95];

/** Shared inputs of the floor ink both backends evaluate per contour (`floorInk`). */
interface StageInk {
  readonly focusX: number;
  readonly focusY: number;
  readonly fadeRadius: number;
  /** Centre of the launch's shock ring: the pedestal the ship left. */
  readonly ringX: number;
  readonly ringY: number;
  readonly ringRadius: number;
  readonly ringWidth: number;
  readonly ringStrength: number;
  readonly alpha: number;
  /** Play's floor-light rows (`FLOOR_LIGHT_ROW` floats each): the ships light the floor around them. */
  readonly lights: Float32Array;
  readonly lightCount: number;
}

/** The turntable's measured grid, drawn on its own plane. */
export interface StageLines {
  /** x0, y0, x1, y1 per segment, in the set's own plane coordinates. */
  readonly segments: Float32Array;
  /** 1 for heavy lines, 0 otherwise. */
  readonly index: Uint8Array;
}

/** Floats per floor segment in `StageFloor.ink`: r, g, b, alpha, core half width, glow radius. */
export const FLOOR_INK_FLOATS = 6;

/** The contour floor: segments in world units round the stage, each with its level's play ink. */
export interface StageFloor {
  /** x0, y0, x1, y1 per segment. */
  readonly segments: Float32Array;
  /** Each segment's `contourInk` style, `FLOOR_INK_FLOATS` per segment; widths in CSS pixels. */
  readonly ink: Float32Array;
}

export interface StageFrame {
  readonly view: StageView;
  /** Drawn first, in order: the turntable and what lies flat on it. */
  readonly base: readonly StageMeshInstance[];
  /** Everything standing above the turntable. */
  readonly bodies: readonly StageMeshInstance[];
  readonly ink: StageInk;
  /** Turntable grid placement: rotation, centre and plane height. */
  readonly grid: {
    readonly angle: number;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    /** Grid lines are in turntable radii; this scales them to world units. */
    readonly radius: number;
    readonly alpha: number;
  };
  readonly decals: readonly StageDecal[];
  readonly streaks: readonly StageStreak[];
}

/**
 * What the stage adds to play's lit contour ink; the WebGL2 line shader is
 * string-built from these. The floor fades out away from the turntable, and
 * a launch sends a shock ring out across it.
 */
export const FLOOR_INK = {
  ringColor: hexToRgb('#CCFBF1'),
  ringGain: 1.1,
  /** Share of the ink left far from the turntable. */
  farFloor: 0.16,
  /** Widest a floor line reaches from its core, in CSS pixels (index lines are the widest). */
  reach: CONTOUR_INK.indexHalfWidth + CONTOUR_INK.indexGlow * 2.5 + 1,
} as const;

export const CHANNELS = [0, 1, 2] as const;

const lightSample: FloorLightSample = { gain: 0, tint: [0, 0, 0], ground: [0, 0, 0], shade: 0 };

/**
 * The ink of one floor contour at plane point (x, y): its level's play ink
 * (`line`) lit by the stage's floor lights with play's `litInk`, faded with
 * distance from the turntable and flashed by the launch ring. The GLSL
 * `floorInk` in `FLOOR_INK_GLSL` matches it.
 */
export function floorInk(
  ink: StageInk,
  x: number,
  y: number,
  line: Readonly<ContourInkStyle>,
  out: ContourInkStyle
): ContourInkStyle {
  floorLightAt(ink.lights, ink.lightCount, x, y, lightSample);
  litInk(line, lightSample, out);
  const fade = Math.hypot(x - ink.focusX, y - ink.focusY) / ink.fadeRadius;
  const near = FLOOR_INK.farFloor + (1 - FLOOR_INK.farFloor) * Math.exp(-fade * fade);
  const rd = (Math.hypot(x - ink.ringX, y - ink.ringY) - ink.ringRadius) / ink.ringWidth;
  const ring = Math.exp(-rd * rd) * ink.ringStrength;
  const flash = Math.min(1, ring);
  for (const c of CHANNELS) {
    out.color[c] += (FLOOR_INK.ringColor[c] - out.color[c]) * flash;
  }
  out.alpha = (out.alpha * near + ring * FLOOR_INK.ringGain) * ink.alpha;
  return out;
}

/**
 * GLSL twin of `floorInk`. Expects `FLOOR_LIGHT_GLSL` before inclusion; `u_ink[3]`
 * (vec4 x3) is packed as `packInk` lays it out and `u_lights` as `ink.lights`.
 */
export const FLOOR_INK_GLSL = `
uniform vec4 u_ink[3];
float floorInk(vec2 p, inout vec3 color, float alpha) {
  float pocket = litInk(p, color, alpha);
  alpha *= pocket;
  float fade = length(p - u_ink[0].xy) / u_ink[0].z;
  float near = ${glslFloat(FLOOR_INK.farFloor)} + ${glslFloat(1 - FLOOR_INK.farFloor)} * exp(-fade * fade);
  float rd = (length(p - u_ink[1].xy) - u_ink[1].z) / u_ink[1].w;
  float ring = exp(-rd * rd) * u_ink[2].x;
  color = mix(color, ${glslVec3(FLOOR_INK.ringColor)}, min(1.0, ring));
  return (alpha * near + ring * ${glslFloat(FLOOR_INK.ringGain)}) * u_ink[0].w;
}`;

/** `u_ink` uniform values for `FLOOR_INK_GLSL`. */
export function packInk(ink: StageInk, out: Float32Array): Float32Array {
  out.set([
    ink.focusX,
    ink.focusY,
    ink.fadeRadius,
    ink.alpha,
    ink.ringX,
    ink.ringY,
    ink.ringRadius,
    ink.ringWidth,
    ink.ringStrength,
    0,
    0,
    0,
  ]);
  return out;
}

export function stageMeshes(): Record<StageMeshKey, StageMesh> {
  return {
    scout: stageShipMesh('scout'),
    hauler: stageShipMesh('hauler'),
    pedestal: stagePedestalMesh(),
    'pedestal-ring': stagePedestalRingMesh(),
    turntable: stageTurntableMesh(),
    'turntable-lights': stageTurntableLightsMesh(),
    ...rockMeshes(),
  };
}

/** Each drifting rock's mesh, raised in its own mineral's relief. */
function rockMeshes(): Record<RockMeshKey, StageMesh> {
  return Object.fromEntries(
    ROCKS.map((rock) => [rock.mesh, stageRockMesh(rock.seed, rockMineralId(rock.material))])
  ) as Record<RockMeshKey, StageMesh>;
}

/**
 * The stage stands in play's world units, so both ships sit on the contour
 * floor at the size they fly. Its set pieces (turntable, rocks, floor reach,
 * launch ring) were placed round a Hauler of hit radius 30 and
 * grow with play's hulls by this factor.
 */
const STAGE_SCALE = hullRadiusForKit('hauler') / 30;

/** World point of the contour floor the stage stands on: a stretch of the real belt's terrain. */
const FLOOR_ORIGIN = { x: 2400, y: 1000 } as const;
const FLOOR_RADIUS = 1500 * STAGE_SCALE;

/** The contour floor around the stage, from the world's own heightfield and contour interval, in play's ink. */
export function stageFloorLines(): StageFloor {
  const field = createHeightfield(TERRAIN.DEFAULT_SEED, WORLD_BOUNDARY);
  const levels = extractIsoContours(field, 170, TERRAIN.CONTOUR_INTERVAL, {
    cx: FLOOR_ORIGIN.x,
    cy: FLOOR_ORIGIN.y,
    radius: FLOOR_RADIUS,
  });
  let total = 0;
  for (const level of levels) {
    total += level.segments.length;
  }
  const segments = new Float32Array(total * 4);
  const ink = new Float32Array(total * FLOOR_INK_FLOATS);
  const style: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
  let at = 0;
  for (const level of levels) {
    contourInk(level.index, style);
    for (const segment of level.segments) {
      segments[at * 4] = segment.ax - FLOOR_ORIGIN.x;
      segments[at * 4 + 1] = segment.ay - FLOOR_ORIGIN.y;
      segments[at * 4 + 2] = segment.bx - FLOOR_ORIGIN.x;
      segments[at * 4 + 3] = segment.by - FLOOR_ORIGIN.y;
      ink.set([...style.color, style.alpha, style.halfWidth, style.glow], at * FLOOR_INK_FLOATS);
      at++;
    }
  }
  return { segments, ink };
}

const TURNTABLE_RADIUS = 100 * STAGE_SCALE;
const CAROUSEL_RADIUS = 50 * STAGE_SCALE;
const TURNTABLE_TOP = TURNTABLE_RADIUS * TURNTABLE_HEIGHT;

/**
 * The turntable's measured grid, in turntable radii: range rings with tick
 * marks every 10°, heavier every 30°, and the fore axis through both pedestals.
 */
export function stageGridLines(): StageLines {
  const segments: number[] = [];
  const index: number[] = [];
  const circle = (radius: number, steps: number, heavy: boolean) => {
    for (let i = 0; i < steps; i++) {
      const a0 = (i / steps) * Math.PI * 2;
      const a1 = ((i + 1) / steps) * Math.PI * 2;
      segments.push(
        Math.cos(a0) * radius,
        Math.sin(a0) * radius,
        Math.cos(a1) * radius,
        Math.sin(a1) * radius
      );
      index.push(heavy ? 1 : 0);
    }
  };
  circle(0.86, 96, true);
  circle(0.62, 72, false);
  circle(0.36, 48, false);
  for (let degree = 0; degree < 360; degree += 10) {
    const a = (degree / 180) * Math.PI;
    const heavy = degree % 30 === 0;
    const inner = heavy ? 0.8 : 0.83;
    segments.push(Math.cos(a) * inner, Math.sin(a) * inner, Math.cos(a) * 0.86, Math.sin(a) * 0.86);
    index.push(heavy ? 1 : 0);
  }
  // Fore axis through both pedestals, broken where they stand.
  for (const [from, to] of [
    [-0.86, -0.82],
    [-0.38, 0.38],
    [0.82, 0.86],
  ] as const) {
    segments.push(from, 0, to, 0);
    index.push(1);
  }
  segments.push(0, -0.86, 0, -0.3, 0, 0.3, 0, 0.86);
  index.push(0, 0);
  return { segments: Float32Array.from(segments), index: Uint8Array.from(index) };
}

interface ShipSlot {
  readonly kit: ShipKitId;
  readonly radius: number;
  readonly pedestal: number;
  /** Carousel angle offset: the Scout's slot is at 0, the Hauler's opposite. */
  readonly offset: number;
  /** Hull heading relative to the bearing toward the camera, so each ship shows three-quarters. */
  readonly yaw: number;
  readonly engines: readonly (readonly [number, number, number])[];
}

/** Both ships stand at their play size: the Hauler reads clearly larger without dwarfing the Scout. */
const SLOTS: Record<ShipKitId, ShipSlot> = {
  scout: {
    kit: 'scout',
    radius: hullRadiusForKit('scout'),
    pedestal: hullRadiusForKit('scout') * 1.3,
    offset: 0,
    yaw: 0.85,
    engines: stageEngineMounts('scout'),
  },
  hauler: {
    kit: 'hauler',
    radius: hullRadiusForKit('hauler'),
    pedestal: hullRadiusForKit('hauler') * 1.12,
    offset: Math.PI,
    yaw: -0.7,
    engines: stageEngineMounts('hauler'),
  },
};

interface Rock {
  readonly mesh: RockMeshKey;
  /** Outline seed; the mesh rises from it in the mineral's own relief. */
  readonly seed: number;
  readonly material: AsteroidMaterial;
  /** Where the rock sits in the resting shot, as a share of the stage viewport from its top-left. */
  readonly sx: number;
  readonly sy: number;
  /** View depth in resting camera distances. */
  readonly depth: number;
  readonly size: number;
  readonly spin: number;
  readonly axis: readonly [number, number, number];
}

/** Drifting rocks framed around the turntable: behind it, beside it and one close past the lens. */
const ROCKS: readonly Rock[] = [
  {
    mesh: 'rock-0',
    seed: 0x51a7e,
    material: 'ice',
    sx: 0.47,
    sy: 0.12,
    depth: 3.2,
    size: 9,
    spin: 0.21,
    axis: [0.3, 0.8, 0.5],
  },
  {
    mesh: 'rock-1',
    seed: 0x0ddba11,
    material: 'metal',
    sx: 0.74,
    sy: 0.05,
    depth: 4.4,
    size: 16,
    spin: -0.13,
    axis: [0.9, 0.2, 0.4],
  },
  {
    mesh: 'rock-2',
    seed: 0x7f00d,
    material: 'crystal',
    sx: 0.98,
    sy: 0.3,
    depth: 2.6,
    size: 10,
    spin: 0.12,
    axis: [0.2, 0.5, 0.9],
  },
  {
    mesh: 'rock-3',
    seed: 0xbe11a,
    material: 'rubble',
    sx: 0.96,
    sy: 0.72,
    depth: 1.6,
    size: 6,
    spin: -0.24,
    axis: [0.7, 0.7, 0.1],
  },
  {
    mesh: 'rock-4',
    seed: 0x2c0de,
    material: 'metal',
    sx: 0.2,
    sy: 0.16,
    depth: 3.8,
    size: 14,
    spin: 0.09,
    axis: [0.5, 0.1, 0.8],
  },
  {
    mesh: 'rock-5',
    seed: 0x2c0de,
    material: 'ice',
    sx: 0.86,
    sy: 1.04,
    depth: 0.9,
    size: 9,
    spin: 0.15,
    axis: [0.1, 0.9, 0.3],
  },
  {
    mesh: 'rock-6',
    seed: 0x51a7e,
    material: 'rubble',
    sx: 0.3,
    sy: 0.86,
    depth: 1.5,
    size: 8,
    spin: -0.1,
    axis: [0.4, 0.6, 0.6],
  },
];

const LOOKS = {
  pedestal: { identity: hexToRgb('#7C8BA3'), albedo: 0.62, gloss: 0.75 },
  turntable: { identity: hexToRgb('#3A4A63'), albedo: 0.92, gloss: 0.55 },
  gold: hexToRgb('#FCD34D'),
  engine: hexToRgb('#99F6E4'),
  flameCore: hexToRgb('#F0FDFA'),
  star: hexToRgb('#C7D2FE'),
  floorPool: hexToRgb('#1E3A5F'),
} as const;

/** Camera framing; angles in radians. */
const CAMERA = {
  azimuth: -0.32,
  elevation: 0.47,
  fov: 0.52,
  /** The turntable swings the chosen ship this far toward the camera. */
  swing: 0.4,
  driftAzimuth: 0.09,
  driftElevation: 0.035,
  driftDolly: 0.025,
} as const;

/** Launch timing in seconds from Enter Universe. */
export const LAUNCH = {
  ignite: 0.22,
  liftEnd: 0.5,
  goAt: 0.3,
  sweepStart: 0.12,
  sweepEnd: 1.2,
  /** The launch has fully played out here; the stage then holds the overhead view. */
  done: 1.25,
} as const;
const SPIN_SECONDS = 0.72;
/** Bearing from the stage toward the resting camera. */
const TOWARD_CAMERA = Math.atan2(Math.cos(CAMERA.azimuth), Math.sin(CAMERA.azimuth));
/** Carousel angle that puts the Scout on the camera's left and the Hauler on its right, matching the menu. */
const SIDE_BY_SIDE = Math.atan2(Math.sin(CAMERA.azimuth), -Math.cos(CAMERA.azimuth));
/** Which way the carousel turns to bring the Scout toward the camera. */
const SWING_SIGN =
  Math.cos(SIDE_BY_SIDE + CAMERA.swing - TOWARD_CAMERA) > Math.cos(SIDE_BY_SIDE - TOWARD_CAMERA)
    ? 1
    : -1;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smooth(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Column-major 3×3 for Rz(heading) · Rx(roll) · Ry(pitch). */
function shipRotation(heading: number, roll: number, pitch: number): Float32Array {
  const ch = Math.cos(heading);
  const sh = Math.sin(heading);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // Ry(p) columns, then Rx(r), then Rz(h).
  const m = new Float32Array(9);
  const columns = [
    [cp, 0, sp],
    [0, 1, 0],
    [-sp, 0, cp],
  ];
  for (let c = 0; c < 3; c++) {
    const v = columns[c] as number[];
    const x = v[0] as number;
    const y = cr * (v[1] as number) - sr * (v[2] as number);
    const z = sr * (v[1] as number) + cr * (v[2] as number);
    m[c * 3] = ch * x - sh * y;
    m[c * 3 + 1] = sh * x + ch * y;
    m[c * 3 + 2] = z;
  }
  return m;
}

/** Column-major 3×3 rotation of `angle` about a unit axis. */
function axisRotation(axis: readonly [number, number, number], angle: number): Float32Array {
  const length = Math.hypot(axis[0], axis[1], axis[2]);
  const x = axis[0] / length;
  const y = axis[1] / length;
  const z = axis[2] / length;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return Float32Array.of(
    t * x * x + c,
    t * x * y + s * z,
    t * x * z - s * y,
    t * x * y - s * z,
    t * y * y + c,
    t * y * z + s * x,
    t * x * z + s * y,
    t * y * z - s * x,
    t * z * z + c
  );
}

function modelMatrix(
  rotation: Float32Array,
  scale: number,
  x: number,
  y: number,
  z: number
): Float32Array {
  const m = new Float32Array(16);
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) {
      m[c * 4 + r] = (rotation[c * 3 + r] as number) * scale;
    }
  }
  m[12] = x;
  m[13] = y;
  m[14] = z;
  m[15] = 1;
  return m;
}

function transform(
  rotation: Float32Array,
  scale: number,
  at: readonly [number, number, number],
  p: readonly [number, number, number]
): [number, number, number] {
  return [
    at[0] +
      ((rotation[0] as number) * p[0] +
        (rotation[3] as number) * p[1] +
        (rotation[6] as number) * p[2]) *
        scale,
    at[1] +
      ((rotation[1] as number) * p[0] +
        (rotation[4] as number) * p[1] +
        (rotation[7] as number) * p[2]) *
        scale,
    at[2] +
      ((rotation[2] as number) * p[0] +
        (rotation[5] as number) * p[1] +
        (rotation[8] as number) * p[2]) *
        scale,
  ];
}

interface StageViewport {
  readonly width: number;
  readonly height: number;
  /** Phone portrait: the stage fills the upper part of the screen above the menu. */
  readonly compact: boolean;
}

/** Camera distance that frames both pedestals across the stage's share of the viewport. */
function shotDistance(viewport: StageViewport): number {
  const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
  const span = 2 * CAROUSEL_RADIUS + SLOTS.scout.pedestal + SLOTS.hauler.pedestal;
  const want = viewport.compact
    ? Math.min(viewport.width * 0.86, viewport.height * 0.5)
    : Math.min(viewport.width * 0.6, viewport.height * 1.05);
  return (span * focalPx) / want;
}

/** The resting shot, without drift: the rocks are framed in it, so they hold still while the camera moves. */
function restPose(viewport: StageViewport, focus: readonly [number, number, number]): StagePose {
  return {
    targetX: focus[0],
    targetY: focus[1],
    targetZ: 0,
    azimuth: CAMERA.azimuth,
    elevation: CAMERA.elevation,
    distance: shotDistance(viewport),
    fov: CAMERA.fov,
    anchorX: viewport.compact ? 0.5 : 0.63,
    anchorY: viewport.compact ? 0.26 : 0.62,
  };
}

/** The title's menu stage: selection, launch and the camera, advanced by the caller's clock. */
export class TitleStageScene {
  private selected: ShipKitId;
  /** Carousel angle animation, in radians and seconds. */
  private spinFrom: number;
  private spinTo: number;
  private spinAt = -Infinity;
  private launchAt: number | null = null;
  private motion: boolean;
  private lit: Record<ShipKitId, number>;
  private lastTime: number | null = null;
  /** Floor-light rows the frame's ink carries; rebuilt every frame. */
  private readonly lights = new Float32Array(FLOOR_LIGHT.capacity * FLOOR_LIGHT_ROW);

  constructor(kit: ShipKitId, motion: boolean) {
    this.selected = kit;
    this.motion = motion;
    this.spinTo = this.carouselAngleFor(kit);
    this.spinFrom = this.spinTo;
    this.lit = { scout: kit === 'scout' ? 1 : 0, hauler: kit === 'hauler' ? 1 : 0 };
  }

  /** Carousel angle that puts `kit`'s slot at the front. */
  private carouselAngleFor(kit: ShipKitId): number {
    return SIDE_BY_SIDE + (kit === 'scout' ? 1 : -1) * SWING_SIGN * CAMERA.swing;
  }

  setMotion(allowed: boolean): void {
    this.motion = allowed;
  }

  /** Swing `kit` toward the camera. */
  select(kit: ShipKitId, seconds: number): void {
    if (kit === this.selected) {
      return;
    }
    const current = this.carouselAngle(seconds);
    this.selected = kit;
    this.spinFrom = current;
    this.spinTo = this.carouselAngleFor(kit);
    this.spinAt = this.motion ? seconds : -Infinity;
  }

  /** Put `kit` at the front at once, as on a fresh title screen. */
  place(kit: ShipKitId): void {
    this.selected = kit;
    this.spinTo = this.carouselAngleFor(kit);
    this.spinFrom = this.spinTo;
    this.spinAt = Number.NEGATIVE_INFINITY;
    this.lit = { scout: kit === 'scout' ? 1 : 0, hauler: kit === 'hauler' ? 1 : 0 };
  }

  launch(seconds: number): void {
    this.launchAt ??= seconds;
  }

  /** A failed join puts the ship back on its pedestal. */
  resetLaunch(): void {
    this.launchAt = null;
  }

  /** Seconds since launch, or null before it. */
  launchElapsed(seconds: number): number | null {
    return this.launchAt === null ? null : Math.max(0, seconds - this.launchAt);
  }

  private carouselAngle(seconds: number): number {
    const t = (seconds - this.spinAt) / SPIN_SECONDS;
    return lerp(this.spinFrom, this.spinTo, easeInOutCubic(t));
  }

  frame(seconds: number, viewport: StageViewport): StageFrame {
    const dt = this.lastTime === null ? 0 : Math.min(0.1, Math.max(0, seconds - this.lastTime));
    this.lastTime = seconds;
    const motion = this.motion;
    const drift = motion ? seconds : 0;
    for (const kit of ['scout', 'hauler'] as const) {
      const goal = kit === this.selected ? 1 : 0;
      this.lit[kit] = motion
        ? this.lit[kit] + (goal - this.lit[kit]) * (1 - Math.exp(-dt * 7))
        : goal;
    }
    const launch = this.launchElapsed(seconds);
    const flight = launch !== null && motion ? launch : null;

    const carousel = this.carouselAngle(seconds);
    const base: StageMeshInstance[] = [];
    const bodies: StageMeshInstance[] = [];
    const streaks: StageStreak[] = [];
    const decals: StageDecal[] = [];

    const ignite = launch === null ? 0 : motion ? smooth(launch / LAUNCH.ignite) : 1;
    base.push({
      mesh: 'turntable',
      model: modelMatrix(shipRotation(carousel, 0, 0), TURNTABLE_RADIUS, 0, 0, 0),
      normal: shipRotation(carousel, 0, 0),
      identity: LOOKS.turntable.identity,
      albedo: LOOKS.turntable.albedo,
      gloss: LOOKS.turntable.gloss,
      glow: 0,
      rim: 0.8,
    });
    base.push({
      mesh: 'turntable-lights',
      model: modelMatrix(shipRotation(carousel, 0, 0), TURNTABLE_RADIUS, 0, 0, 0),
      normal: shipRotation(carousel, 0, 0),
      identity: LOOKS.gold,
      albedo: 0,
      gloss: 0,
      glow: 0.5 + 0.12 * Math.sin(drift * 2.1) + ignite * 0.8,
      rim: 0,
    });

    let focus: [number, number, number] = [0, 0, 0];
    let launchFrom: [number, number, number] = [0, 0, 0];
    let lightCount = 0;
    let shipAt: [number, number, number] = [0, 0, 0];
    for (const slot of [SLOTS.scout, SLOTS.hauler]) {
      const angle = carousel + slot.offset;
      const px = Math.cos(angle) * CAROUSEL_RADIUS;
      const py = Math.sin(angle) * CAROUSEL_RADIUS;
      const top = TURNTABLE_TOP + slot.pedestal * PEDESTAL_HEIGHT;
      const isSelected = slot.kit === this.selected;
      const lit = this.lit[slot.kit];
      const pedestalRotation = shipRotation(angle, 0, 0);
      bodies.push({
        mesh: 'pedestal',
        model: modelMatrix(pedestalRotation, slot.pedestal, px, py, TURNTABLE_TOP),
        normal: pedestalRotation,
        identity: LOOKS.pedestal.identity,
        albedo: LOOKS.pedestal.albedo,
        gloss: LOOKS.pedestal.gloss,
        glow: 0,
        rim: 0.9,
      });
      const ringGlow = 0.3 + 1.9 * lit + (isSelected ? ignite * 1.4 : 0);
      bodies.push({
        mesh: 'pedestal-ring',
        model: modelMatrix(
          shipRotation(angle - drift * 0.35, 0, 0),
          slot.pedestal,
          px,
          py,
          TURNTABLE_TOP
        ),
        normal: pedestalRotation,
        identity: CREW_LOOK.local.identity,
        albedo: 0,
        gloss: 0,
        glow: ringGlow,
        rim: 0,
      });
      decals.push({
        x: px,
        y: py,
        z: TURNTABLE_TOP + 0.3,
        ring: 0,
        width: slot.pedestal * (1.4 + 0.8 * lit),
        color: CREW_LOOK.local.identity,
        intensity: 0.05 + 0.34 * lit + (isSelected ? ignite * 0.35 : 0),
      });

      // The hull faces three-quarters toward the camera and sways a little.
      const phase = slot.kit === 'scout' ? 0 : 1.7;
      // The hull turns with the turntable from its three-quarter pose.
      const turned = TOWARD_CAMERA + slot.yaw + carousel - SIDE_BY_SIDE;
      let heading = turned + (motion ? 0.06 * Math.sin(drift * 0.9 + phase) : 0);
      let roll = motion ? 0.045 * Math.sin(drift * 1.23 + phase) : 0;
      let pitch = 0;
      let z =
        top +
        slot.radius * 0.5 +
        (motion ? slot.radius * 0.07 * Math.sin(drift * 1.85 + phase) : 0);
      let x = px;
      let y = py;
      let glow = 0.45 + 0.55 * lit;
      let flame = slot.radius * (0.25 + 0.25 * lit);
      if (isSelected && flight !== null) {
        heading = turned;
        glow = lerp(glow, 2.6, smooth(flight / LAUNCH.ignite));
        z += -slot.radius * 0.08 * Math.sin(Math.PI * clamp01(flight / LAUNCH.ignite));
        const lift = smooth((flight - 0.12) / (LAUNCH.liftEnd - 0.12));
        z += slot.radius * 0.9 * lift;
        pitch = 0.1 * lift;
        roll *= 1 - lift;
        const go = Math.max(0, flight - LAUNCH.goAt);
        const travel = slot.radius * 70 * go * go;
        x += Math.cos(heading) * travel;
        y += Math.sin(heading) * travel;
        z += travel * 0.12;
        flame = slot.radius * (0.5 + 6 * smooth((flight - 0.18) / 0.45));
      } else if (isSelected && launch !== null) {
        glow = 2.2;
      }
      // The chosen ship lights the floor round it the way a local ship does in play, and
      // keeps lighting it as it flies off; the other ship's light fades with it. The pool
      // reaches past the turntable it stands on as far as a ship's reaches in play.
      const light = FLOOR_LIGHT.localShip;
      if (lit > 0.01) {
        this.lights.set(
          [
            x,
            y,
            TURNTABLE_RADIUS + light.reach,
            light.intensity * lit,
            ...CREW_LOOK.local.identity,
            0,
          ],
          lightCount * FLOOR_LIGHT_ROW
        );
        lightCount += 1;
      }
      const rotation = shipRotation(heading, roll, pitch);
      bodies.push({
        mesh: slot.kit,
        model: modelMatrix(rotation, slot.radius, x, y, z),
        normal: rotation,
        identity: CREW_LOOK.local.identity,
        albedo: CREW_LOOK.local.albedo,
        gloss: CREW_LOOK.local.gloss,
        glow,
        rim: 1 + 0.4 * lit,
      });
      if (isSelected) {
        focus = [px * 0.2, py * 0.2, TURNTABLE_TOP + 12 * STAGE_SCALE];
        launchFrom = [px, py, top];
        shipAt = [x, y, z];
      }
      const back = transform(rotation, slot.radius, [x, y, z], [-1, 0, 0]);
      const forward: [number, number, number] = [
        (x - back[0]) / slot.radius,
        (y - back[1]) / slot.radius,
        (z - back[2]) / slot.radius,
      ];
      for (const mount of slot.engines) {
        const nozzle = transform(
          rotation,
          slot.radius,
          [x, y, z],
          [mount[0] - 0.04, mount[1], mount[2]]
        );
        const tail: [number, number, number] = [
          nozzle[0] - forward[0] * flame,
          nozzle[1] - forward[1] * flame,
          nozzle[2] - forward[2] * flame,
        ];
        streaks.push({
          a: nozzle,
          b: nozzle,
          radius: slot.radius * 0.34,
          color: LOOKS.engine,
          intensity: 0.28 * glow,
        });
        streaks.push({
          a: nozzle,
          b: tail,
          radius: slot.radius * 0.1,
          color: LOOKS.engine,
          intensity: 0.5 * glow,
        });
        streaks.push({
          a: nozzle,
          b: [
            nozzle[0] - forward[0] * flame * 0.45,
            nozzle[1] - forward[1] * flame * 0.45,
            nozzle[2] - forward[2] * flame * 0.45,
          ],
          radius: slot.radius * 0.045,
          color: LOOKS.flameCore,
          intensity: 0.85 * glow,
        });
      }
    }

    const rest = restPose(viewport, focus);
    for (const [i, rock] of ROCKS.entries()) {
      const rotation = axisRotation(rock.axis, drift * rock.spin + i);
      const sway = motion ? Math.sin(drift * 0.11 + i * 1.7) * 0.012 : 0;
      const sy = viewport.compact ? rock.sy * 0.62 : rock.sy;
      const at = stageRayPoint(
        rest,
        viewport.width,
        viewport.height,
        rock.sx + sway,
        sy,
        rock.depth * rest.distance
      );
      const size = rock.size * STAGE_SCALE;
      const bob = motion ? Math.sin(drift * 0.4 + i * 2.3) * size * 0.25 : 0;
      const look = mineralLook(rock.material);
      bodies.push({
        mesh: rock.mesh,
        model: modelMatrix(rotation, size, at[0], at[1], at[2] + bob),
        normal: rotation,
        identity: look.identity,
        albedo: look.albedo,
        gloss: look.gloss,
        // The mineral's steady core light: ice and crystal shine from inside.
        glow: look.core,
        rim: 1,
        mineral: rockMineralId(rock.material),
      });
    }

    decals.push({
      x: 0,
      y: 0,
      z: 0.4,
      ring: 0,
      width: TURNTABLE_RADIUS * 1.1,
      color: LOOKS.floorPool,
      intensity: 0.5,
    });

    // Camera.
    const distance = rest.distance;
    let pose: StagePose = {
      ...rest,
      targetZ: focus[2],
      azimuth: rest.azimuth + CAMERA.driftAzimuth * Math.sin((drift * Math.PI * 2) / 24),
      elevation: rest.elevation + CAMERA.driftElevation * Math.sin((drift * Math.PI * 2) / 19),
      distance: distance * (1 + CAMERA.driftDolly * Math.sin((drift * Math.PI * 2) / 13)),
    };
    const { anchorX, anchorY } = rest;
    let ring = { radius: 0, strength: 0 };
    if (flight !== null) {
      const sweep = easeInOutCubic(
        (flight - LAUNCH.sweepStart) / (LAUNCH.sweepEnd - LAUNCH.sweepStart)
      );
      const follow = 0.35 * sweep;
      pose = {
        targetX: lerp(focus[0], shipAt[0], follow),
        targetY: lerp(focus[1], shipAt[1], follow),
        targetZ: lerp(focus[2], 0, sweep),
        azimuth: lerp(pose.azimuth, CAMERA.azimuth, sweep),
        elevation: lerp(pose.elevation, Math.PI / 2, sweep),
        distance:
          lerp(pose.distance, pose.distance * 3.2, sweep) *
          (1 + 0.04 * Math.max(0, flight - LAUNCH.done)),
        fov: CAMERA.fov,
        anchorX: lerp(anchorX, 0.5, sweep),
        anchorY: lerp(anchorY, 0.5, sweep),
      };
      const since = flight - LAUNCH.ignite;
      if (since > 0) {
        ring = { radius: since * 820 * STAGE_SCALE, strength: 1.3 * Math.exp(-since * 1.4) };
      }
    }
    const view = stageView(pose, viewport.width, viewport.height);

    return {
      view,
      base,
      bodies,
      ink: {
        focusX: focus[0],
        focusY: focus[1],
        fadeRadius: 900 * STAGE_SCALE,
        ringX: launchFrom[0],
        ringY: launchFrom[1],
        ringRadius: ring.radius,
        ringWidth: 60 * STAGE_SCALE,
        ringStrength: ring.strength,
        alpha: 1,
        lights: this.lights,
        lightCount,
      },
      grid: {
        angle: carousel,
        x: 0,
        y: 0,
        z: TURNTABLE_TOP + 0.25,
        radius: TURNTABLE_RADIUS,
        alpha: 0.55 + 0.3 * ignite,
      },
      decals,
      streaks,
    };
  }
}

/** Faint stars far beneath the floor plane; they slide against the contours as the camera drifts. */
export function stageStars(): StageStreak[] {
  let state = 0x5eed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const stars: StageStreak[] = [];
  for (let i = 0; i < 260; i++) {
    const angle = next() * Math.PI * 2;
    const radius = Math.sqrt(next()) * 5200;
    const p: [number, number, number] = [
      Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      -1400 - next() * 900,
    ];
    stars.push({
      a: p,
      b: p,
      radius: 5 + next() * 9,
      color: LOOKS.star,
      intensity: 0.25 + next() * 0.55,
    });
  }
  return stars;
}
