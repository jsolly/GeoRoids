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
import { LAUNCH_SWELL_SECONDS } from '../../audio/soundBank';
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
  /** Where the world's contour floor sits on the stage: added to world floor coordinates. */
  readonly floor: { readonly x: number; readonly y: number };
  readonly decals: readonly StageDecal[];
  /** Light behind the models (shafts and haze), drawn before them so a hull covers it. */
  readonly backdrop: readonly StageStreak[];
  /** Engine light over everything. */
  readonly streaks: readonly StageStreak[];
  /** Strength of the deep star field: it drops out as the launch leaves the hangar. */
  readonly starGain: number;
  /** 0..1 white flash over the whole frame: the launch's ignition. */
  readonly flash: number;
  /**
   * Weight of the view-facing rim on the stage's 3D silhouettes; it fades to 0 on the play
   * camera, where play's own outline rim takes over and the two lights agree exactly.
   */
  readonly fresnel: number;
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

/**
 * The rim term's silhouette weight on the stage: the mesh's own outline weight, or a face
 * turned edge-on to the camera (`facing` is the light-frame normal's z), so a hero seen from
 * the side keeps its rim light along the silhouette the camera actually sees. `STAGE_RIM_GLSL`
 * is the same expression.
 */
export function stageRimEdge(meshEdge: number, facing: number, fresnel: number): number {
  const turned = 1 - Math.max(facing, 0);
  return Math.max(meshEdge, fresnel * turned * turned);
}

export const STAGE_RIM_GLSL = `
float stageRimEdge(float meshEdge, float facing, float fresnel) {
  float turned = 1.0 - max(facing, 0.0);
  return max(meshEdge, fresnel * turned * turned);
}`;

/** The ignition flash's color: white with a breath of the engines' teal. */
export const FLASH_COLOR: Rgb = [0.94, 1, 1];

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

/**
 * The stage's set pieces (turntable, rocks, floor reach, launch ring) were placed round a
 * Hauler of hit radius 30 and grow with play's hulls by this factor.
 */
const STAGE_SCALE = hullRadiusForKit('hauler') / 30;

/**
 * The contour floor: the real belt's terrain around Town Square, in world units. The stage
 * stands on it, and the launch lands the ship on it exactly where play puts the pilot, so the
 * floor under the ship when the stage hands over is the floor play draws there.
 */
const FLOOR_RADIUS = 1700 * STAGE_SCALE;

/** The contour floor around the world origin, from the world's own heightfield and contour interval, in play's ink. */
export function stageFloorLines(): StageFloor {
  const field = createHeightfield(TERRAIN.DEFAULT_SEED, WORLD_BOUNDARY);
  const levels = extractIsoContours(field, 170, TERRAIN.CONTOUR_INTERVAL, {
    cx: 0,
    cy: 0,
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
      segments[at * 4] = segment.ax;
      segments[at * 4 + 1] = segment.ay;
      segments[at * 4 + 2] = segment.bx;
      segments[at * 4 + 3] = segment.by;
      ink.set([...style.color, style.alpha, style.halfWidth, style.glow], at * FLOOR_INK_FLOATS);
      at++;
    }
  }
  return { segments, ink };
}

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
  /** The hero's stage radius: its play hull radius times the stage scale. */
  readonly radius: number;
  /** Its hull radius in play, which the launch shrinks it back to. */
  readonly playRadius: number;
  readonly pedestal: number;
  /** Carousel angle offset: the Scout's slot is at 0, the Hauler's opposite. */
  readonly offset: number;
  /** Hull heading relative to the bearing toward the camera, so each ship shows three-quarters. */
  readonly yaw: number;
  readonly engines: readonly (readonly [number, number, number])[];
}

/**
 * Heroes stand this many times their play size, so a ship fills the shot the way the
 * references' hero models do; the Hauler still stands clearly larger, as it is in play.
 */
const HERO_SCALE = 2.3;

function heroSlot(kit: ShipKitId, offset: number, yaw: number, pedestal: number): ShipSlot {
  const playRadius = hullRadiusForKit(kit);
  const radius = playRadius * HERO_SCALE;
  return {
    kit,
    radius,
    playRadius,
    pedestal: radius * pedestal,
    offset,
    yaw,
    engines: stageEngineMounts(kit),
  };
}

const SLOTS: Record<ShipKitId, ShipSlot> = {
  scout: heroSlot('scout', 0, 0.85, 1.3),
  hauler: heroSlot('hauler', Math.PI, -0.7, 1.12),
};

const CAROUSEL_RADIUS = (SLOTS.scout.pedestal + SLOTS.hauler.pedestal) * 0.62;
const TURNTABLE_RADIUS = CAROUSEL_RADIUS + Math.max(SLOTS.scout.pedestal, SLOTS.hauler.pedestal);
const TURNTABLE_TOP = TURNTABLE_RADIUS * TURNTABLE_HEIGHT;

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
    sy: 0.1,
    depth: 3.2,
    size: 14,
    spin: 0.21,
    axis: [0.3, 0.8, 0.5],
  },
  {
    mesh: 'rock-1',
    seed: 0xddba11,
    material: 'metal',
    sx: 0.78,
    sy: 0.06,
    depth: 4.4,
    size: 24,
    spin: -0.13,
    axis: [0.9, 0.2, 0.4],
  },
  {
    mesh: 'rock-2',
    seed: 0x7f00d,
    material: 'crystal',
    sx: 0.99,
    sy: 0.3,
    depth: 2.6,
    size: 15,
    spin: 0.12,
    axis: [0.2, 0.5, 0.9],
  },
  {
    mesh: 'rock-3',
    seed: 0xbe11a,
    material: 'rubble',
    sx: 0.97,
    sy: 0.78,
    depth: 1.5,
    size: 9,
    spin: -0.24,
    axis: [0.7, 0.7, 0.1],
  },
  {
    mesh: 'rock-4',
    seed: 0x2c0de,
    material: 'metal',
    sx: 0.16,
    sy: 0.12,
    depth: 3.8,
    size: 20,
    spin: 0.09,
    axis: [0.5, 0.1, 0.8],
  },
  {
    mesh: 'rock-5',
    seed: 0x2c0de,
    material: 'ice',
    sx: 0.9,
    sy: 1.06,
    depth: 0.85,
    size: 12,
    spin: 0.15,
    axis: [0.1, 0.9, 0.3],
  },
];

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

const LOOKS = {
  pedestal: { identity: hexToRgb('#8494AE'), albedo: 0.7, gloss: 0.9 },
  turntable: { identity: hexToRgb('#2B3954'), albedo: 0.85, gloss: 0.7 },
  gold: hexToRgb('#FCD34D'),
  engine: hexToRgb('#99F6E4'),
  flameCore: hexToRgb('#F0FDFA'),
  ignition: hexToRgb('#E0F2FE'),
  shaft: hexToRgb('#A5F3FC'),
  haze: hexToRgb('#1D4ED8'),
  violet: hexToRgb('#7C3AED'),
  star: hexToRgb('#C7D2FE'),
  floorPool: hexToRgb('#1E3A5F'),
} as const;

/** Camera framing; angles in radians. */
const CAMERA = {
  azimuth: -0.32,
  elevation: 0.4,
  /** 34° vertical field of view: inside the canon's 30° to 45° stage range. */
  fov: 0.6,
  /** The turntable swings the chosen ship this far toward the camera. */
  swing: 1.05,
  driftAzimuth: 0.11,
  driftElevation: 0.04,
  driftDolly: 0.03,
} as const;

/**
 * The launch, in seconds from Enter Universe. The engines spool and the hull lifts off its
 * pad; at `hit` the engines ignite with a white flash, on the very instant the launch sound's
 * impact and the score's downbeat land (`LAUNCH_SWELL_SECONDS`); then the camera follows the
 * ship down onto the contour floor and eases into the play camera, arriving at `LAUNCH_DONE`.
 */
const LAUNCH = {
  liftStart: 0.1,
  liftEnd: 0.82,
  hit: LAUNCH_SWELL_SECONDS,
  /** Seconds from the ignition to the play camera. */
  dive: 1.8,
  /** The flash builds over this long before the hit and decays with this time constant after. */
  flashRise: 0.06,
  flashDecay: 0.2,
} as const;
export const LAUNCH_DONE = LAUNCH.hit + LAUNCH.dive;
/** How far the ship flies from its pad to where play puts it, in world units. */
const DIVE_OUT = 760 * STAGE_SCALE;
const DIVE_TURN = 520 * STAGE_SCALE;

const SPIN_SECONDS = 0.8;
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

function easeOut(t: number, power: number): number {
  return 1 - (1 - clamp01(t)) ** power;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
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

/** A box on the viewport in CSS pixels. */
export interface StageBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface StageViewport {
  readonly width: number;
  readonly height: number;
  /** Phone portrait: the stage fills the upper part of the screen above the menu. */
  readonly compact: boolean;
  /** The window the menu leaves for the hero shot: the chosen ship is framed in it. */
  readonly hero: StageBox;
}

/**
 * Where play will show the pilot, which the launch lands on: the spawn point and heading,
 * the play camera's scale (CSS pixels per world unit) and where the ship sits on screen.
 */
export interface StageArrival {
  readonly x: number;
  readonly y: number;
  /** World heading of the hull's nose (the play ship's angle, negated: y runs south). */
  readonly heading: number;
  readonly scale: number;
  readonly anchorX: number;
  readonly anchorY: number;
}

/** Until the server places the pilot: Town Square, nose north, play's own scale. */
const DEFAULT_ARRIVAL: StageArrival = {
  x: 0,
  y: 0,
  heading: -Math.PI / 2,
  scale: 1,
  anchorX: 0.5,
  anchorY: 0.5,
};

/** Hero framing: the chosen ship fills this share of the shot, beside the menu or above it. */
function heroPose(
  viewport: StageViewport,
  focus: readonly [number, number, number],
  radius: number
): StagePose {
  const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
  const { hero } = viewport;
  const want = viewport.compact
    ? Math.min(hero.width * 0.66, hero.height * 0.8)
    : Math.min(hero.width * 0.86, hero.height * 0.68);
  return {
    targetX: focus[0],
    targetY: focus[1],
    targetZ: focus[2],
    azimuth: CAMERA.azimuth,
    elevation: CAMERA.elevation,
    distance: (2.2 * radius * focalPx) / Math.max(1, want),
    fov: CAMERA.fov,
    anchorX: (hero.x + hero.width / 2) / viewport.width,
    anchorY: (hero.y + hero.height * (viewport.compact ? 0.5 : 0.48)) / viewport.height,
  };
}

/** The ship's flight from its pad to the arrival, fixed at the ignition. */
interface DivePath {
  readonly from: readonly [number, number, number];
  readonly control: readonly [number, number];
  readonly to: readonly [number, number];
  /** Added to world floor coordinates to place them on the stage. */
  readonly floorX: number;
  readonly floorY: number;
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
  private arrival: StageArrival = DEFAULT_ARRIVAL;
  /** The arrival heading the ship turns toward, eased so a late spawn never snaps it. */
  private arrivalHeading = DEFAULT_ARRIVAL.heading;
  private path: DivePath | null = null;
  private lastHeading: number | null = null;
  private bank = 0;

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
    if (this.launchAt === null) {
      this.launchAt = seconds;
      // The carousel settles where it is heading, so the launch starts from a still pad.
      this.spinFrom = this.spinTo;
      this.spinAt = Number.NEGATIVE_INFINITY;
    }
  }

  /** Where play puts the pilot; the launch lands there. */
  arrive(arrival: StageArrival): void {
    this.arrival = arrival;
  }

  /** A failed join puts the ship back on its pedestal. */
  resetLaunch(): void {
    this.launchAt = null;
    this.path = null;
    this.arrival = DEFAULT_ARRIVAL;
    this.arrivalHeading = DEFAULT_ARRIVAL.heading;
    this.lastHeading = null;
    this.bank = 0;
  }

  /** Seconds since launch, or null before it. */
  launchElapsed(seconds: number): number | null {
    return this.launchAt === null ? null : Math.max(0, seconds - this.launchAt);
  }

  private carouselAngle(seconds: number): number {
    const t = (seconds - this.spinAt) / SPIN_SECONDS;
    return lerp(this.spinFrom, this.spinTo, easeInOutCubic(t));
  }

  /** The chosen hull on its pad: lifted, swaying and spooling as `flight` (seconds) runs to the hit. */
  private padPose(
    slot: ShipSlot,
    carousel: number,
    drift: number,
    flight: number | null
  ): { x: number; y: number; z: number; heading: number; roll: number; pitch: number } {
    const angle = carousel + slot.offset;
    const x = Math.cos(angle) * CAROUSEL_RADIUS;
    const y = Math.sin(angle) * CAROUSEL_RADIUS;
    const top = TURNTABLE_TOP + slot.pedestal * PEDESTAL_HEIGHT;
    const phase = slot.kit === 'scout' ? 0 : 1.7;
    // The hull turns with the turntable from its three-quarter pose.
    const turned = TOWARD_CAMERA + slot.yaw + carousel - SIDE_BY_SIDE;
    const sway = this.motion ? 1 : 0;
    let heading = turned + sway * 0.06 * Math.sin(drift * 0.9 + phase);
    let roll = sway * 0.045 * Math.sin(drift * 1.23 + phase);
    let pitch = 0;
    let z = top + slot.radius * 0.42 + sway * slot.radius * 0.06 * Math.sin(drift * 1.85 + phase);
    if (flight !== null) {
      const lift = smooth((flight - LAUNCH.liftStart) / (LAUNCH.liftEnd - LAUNCH.liftStart));
      const spool = clamp01(flight / LAUNCH.hit);
      // A dip as the engines take the weight, then the lift; the nose lowers to fly.
      z += slot.radius * (-0.06 * Math.sin(Math.PI * clamp01(flight / 0.3)) + 0.75 * lift);
      heading = lerp(heading, turned, lift);
      roll = lerp(roll, 0, lift) + 0.025 * spool * spool * Math.sin(flight * 47);
      pitch = -0.08 * lift + 0.012 * spool * Math.sin(flight * 39);
    }
    return { x, y, z, heading, roll, pitch };
  }

  frame(seconds: number, viewport: StageViewport): StageFrame {
    const dt = this.lastTime === null ? 0 : Math.min(0.1, Math.max(0, seconds - this.lastTime));
    this.lastTime = seconds;
    const motion = this.motion;
    const launch = this.launchElapsed(seconds);
    const flight = launch !== null && motion ? launch : null;
    // The drift stops where the launch began, so the launch starts from the shot the player saw.
    const drift = motion ? (this.launchAt ?? seconds) : 0;
    for (const kit of ['scout', 'hauler'] as const) {
      const goal = kit === this.selected ? 1 : 0;
      this.lit[kit] = motion
        ? this.lit[kit] + (goal - this.lit[kit]) * (1 - Math.exp(-dt * 7))
        : goal;
    }
    this.arrivalHeading = lerpAngle(
      this.arrivalHeading,
      this.arrival.heading,
      1 - Math.exp(-dt * 6)
    );

    const carousel = this.carouselAngle(seconds);
    const base: StageMeshInstance[] = [];
    const bodies: StageMeshInstance[] = [];
    const streaks: StageStreak[] = [];
    const backdrop: StageStreak[] = [];
    const decals: StageDecal[] = [];

    const spool = flight === null ? (launch === null ? 0 : 1) : clamp01(flight / LAUNCH.hit);
    const since = flight === null ? -1 : flight - LAUNCH.hit;
    const dive = since < 0 ? 0 : clamp01(since / LAUNCH.dive);
    const diveEase = easeInOutCubic(dive);
    // Past the hit the hangar is left behind; rocks and stars drop out under the flash.
    const inHangar = since < 0;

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
      glow: 0.55 + 0.12 * Math.sin(drift * 2.1) + spool * 1.1,
      rim: 0,
    });

    let focus: [number, number, number] = [0, 0, 0];
    let lightCount = 0;
    let shipAt: [number, number, number] = [0, 0, 0];
    let pad: [number, number] = [0, 0];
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
        rim: 1,
      });
      const charge = isSelected ? spool * spool : 0;
      bodies.push({
        mesh: 'pedestal-ring',
        model: modelMatrix(
          shipRotation(angle - drift * 0.35 - charge * 9, 0, 0),
          slot.pedestal,
          px,
          py,
          TURNTABLE_TOP
        ),
        normal: pedestalRotation,
        identity: CREW_LOOK.local.identity,
        albedo: 0,
        gloss: 0,
        glow: 0.3 + 1.9 * lit + charge * 2.4,
        rim: 0,
      });
      decals.push({
        x: px,
        y: py,
        z: TURNTABLE_TOP + 0.3,
        ring: 0,
        width: slot.pedestal * (1.4 + 0.8 * lit + charge),
        color: CREW_LOOK.local.identity,
        intensity: 0.06 + 0.36 * lit + charge * 0.6,
      });
      // A light shaft from the hangar roof onto each pad; the chosen one burns brighter.
      backdrop.push({
        a: [px, py, top + slot.radius * 9],
        b: [px, py, top + slot.radius * 0.2],
        radius: slot.pedestal * 0.62,
        color: LOOKS.shaft,
        intensity: (0.035 + 0.07 * lit) * (1 - dive),
      });

      const onPad = this.padPose(slot, carousel, drift, isSelected ? flight : null);
      let { x, y, z, heading, roll, pitch } = onPad;
      let radius = slot.radius;
      let glow = 0.5 + 0.5 * lit;
      let flame = slot.radius * (0.3 + 0.3 * lit);
      if (isSelected) {
        pad = [px, py];
        focus = [px, py, top + slot.radius * 0.35];
      }
      if (isSelected && flight !== null) {
        glow = lerp(glow, 2.1, spool) + 0.25 * spool * Math.sin(flight * 61);
        flame = slot.radius * (0.4 + 1.4 * spool * spool);
        if (since >= 0) {
          const path = this.divePath(slot, carousel, drift);
          const s = easeOut(dive, 2.4);
          const u = 1 - s;
          const tx =
            2 * u * (path.control[0] - path.from[0]) + 2 * s * (path.to[0] - path.control[0]);
          const ty =
            2 * u * (path.control[1] - path.from[1]) + 2 * s * (path.to[1] - path.control[1]);
          x = u * u * path.from[0] + 2 * u * s * path.control[0] + s * s * path.to[0];
          y = u * u * path.from[1] + 2 * u * s * path.control[1] + s * s * path.to[1];
          z = path.from[2] * (1 - easeOut(dive, 1.6));
          const pathHeading = Math.atan2(ty, tx);
          // The nose follows the path, then settles on the heading play gives the pilot.
          heading = lerpAngle(pathHeading, this.arrivalHeading, smooth((dive - 0.55) / 0.45));
          if (this.lastHeading !== null && dt > 0) {
            const turnRate = wrapAngle(heading - this.lastHeading) / dt;
            this.bank +=
              (Math.max(-0.7, Math.min(0.7, turnRate * 0.35)) - this.bank) *
              (1 - Math.exp(-dt * 8));
          }
          this.lastHeading = heading;
          roll = this.bank * (1 - smooth((dive - 0.7) / 0.3));
          pitch = -0.08 * (1 - dive);
          radius = lerp(slot.radius, slot.playRadius, diveEase);
          const burn = Math.exp(-since / 0.45);
          glow = lerp(1.1, 2.4 + 2.2 * burn, 1 - diveEase);
          flame = radius * lerp(0.9, 2.2 + 7 * burn, 1 - diveEase);
        }
      } else if (isSelected && launch !== null) {
        glow = 2;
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
            TURNTABLE_RADIUS * (1 - diveEase) + light.reach,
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
        model: modelMatrix(rotation, radius, x, y, z),
        normal: rotation,
        identity: CREW_LOOK.local.identity,
        albedo: CREW_LOOK.local.albedo,
        gloss: CREW_LOOK.local.gloss,
        glow,
        rim: 1.1 + 0.5 * lit,
      });
      if (isSelected) {
        shipAt = [x, y, z];
      }
      pushEngines(streaks, slot, rotation, radius, [x, y, z], glow, flame);
      if (isSelected && since >= 0) {
        // Ignition: a burst of light at the nozzles that outshines the hull for a moment.
        const burst = Math.exp(-since / 0.3);
        streaks.push({
          a: [x, y, z],
          b: [x, y, z],
          radius: radius * (3 + 5 * (1 - burst)),
          color: LOOKS.ignition,
          intensity: 0.9 * burst,
        });
      } else if (isSelected && flight !== null) {
        streaks.push({
          a: [x, y, z - radius * 0.2],
          b: [x, y, z - radius * 0.2],
          radius: radius * (1.2 + 1.6 * spool),
          color: LOOKS.engine,
          intensity: 0.35 * spool * spool,
        });
      }
    }

    // A cool haze behind the turntable and a violet bloom off to one side: depth, not a painting.
    const rest = heroPose(
      viewport,
      focus,
      lerp(SLOTS.hauler.radius, SLOTS.scout.radius, this.lit.scout)
    );
    if (inHangar) {
      const behind = stageRayPoint(
        rest,
        viewport.width,
        viewport.height,
        rest.anchorX,
        rest.anchorY - 0.12,
        rest.distance * 2.4
      );
      backdrop.push({
        a: behind,
        b: behind,
        radius: rest.distance * 0.75,
        color: LOOKS.haze,
        intensity: 0.13,
      });
      const side = stageRayPoint(
        rest,
        viewport.width,
        viewport.height,
        viewport.compact ? 0.92 : 0.98,
        viewport.compact ? 0.08 : 0.12,
        rest.distance * 3
      );
      backdrop.push({
        a: side,
        b: side,
        radius: rest.distance * 0.55,
        color: LOOKS.violet,
        intensity: 0.1,
      });
      for (const [i, item] of ROCKS.entries()) {
        const rotation = axisRotation(item.axis, drift * item.spin + i);
        const sway = motion ? Math.sin(drift * 0.11 + i * 1.7) * 0.012 : 0;
        const sy = viewport.compact ? item.sy * 0.55 : item.sy;
        const at = stageRayPoint(
          rest,
          viewport.width,
          viewport.height,
          item.sx + sway,
          sy,
          item.depth * rest.distance
        );
        const size = item.size * STAGE_SCALE;
        const bob = motion ? Math.sin(drift * 0.4 + i * 2.3) * size * 0.25 : 0;
        const look = mineralLook(item.material);
        bodies.push({
          mesh: item.mesh,
          model: modelMatrix(rotation, size, at[0], at[1], at[2] + bob),
          normal: rotation,
          identity: look.identity,
          albedo: look.albedo,
          gloss: look.gloss,
          // The mineral's steady core light: ice and crystal shine from inside.
          glow: look.core,
          rim: 1,
          mineral: rockMineralId(item.material),
        });
      }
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

    const pose = this.cameraPose(viewport, rest, focus, shipAt, flight, since, dive);
    const view = stageView(pose, viewport.width, viewport.height);
    const path = this.path;
    const floorX = path?.floorX ?? 0;
    const floorY = path?.floorY ?? 0;
    const ring =
      since > 0
        ? { radius: since * 900 * STAGE_SCALE, strength: 1.4 * Math.exp(-since * 1.6) }
        : { radius: 0, strength: 0 };
    const flash =
      flight === null
        ? 0
        : since < 0
          ? clamp01(1 + since / LAUNCH.flashRise) ** 2
          : Math.exp(-since / LAUNCH.flashDecay);

    return {
      view,
      base,
      bodies,
      ink: {
        focusX: lerp(focus[0], shipAt[0], diveEase),
        focusY: lerp(focus[1], shipAt[1], diveEase),
        fadeRadius: lerp(1000, 2400, diveEase) * STAGE_SCALE,
        ringX: pad[0],
        ringY: pad[1],
        ringRadius: ring.radius,
        ringWidth: 70 * STAGE_SCALE,
        ringStrength: ring.strength,
        alpha: 1,
        lights: this.lights,
        lightCount,
      },
      floor: { x: floorX, y: floorY },
      grid: {
        angle: carousel,
        x: 0,
        y: 0,
        z: TURNTABLE_TOP + 0.25,
        radius: TURNTABLE_RADIUS,
        alpha: (0.5 + 0.35 * spool) * (1 - diveEase),
      },
      decals,
      streaks,
      backdrop,
      starGain: inHangar ? 1 : 0,
      flash: flash * 0.95,
      fresnel: 1 - diveEase,
    };
  }

  /**
   * The flight from the pad to the arrival, fixed once at the ignition: out along the nose,
   * then round onto the heading play gives the pilot. The floor is placed so the path ends
   * over the spawn point, so the contours under the ship are the ones play draws there.
   */
  private divePath(slot: ShipSlot, carousel: number, drift: number): DivePath {
    if (this.path) {
      return this.path;
    }
    const pose = this.padPose(slot, carousel, drift, LAUNCH.hit);
    const out = [Math.cos(pose.heading), Math.sin(pose.heading)] as const;
    const control = [pose.x + out[0] * DIVE_OUT, pose.y + out[1] * DIVE_OUT] as const;
    const heading = this.arrival.heading;
    const to = [
      control[0] + Math.cos(heading) * DIVE_TURN,
      control[1] + Math.sin(heading) * DIVE_TURN,
    ] as const;
    this.path = {
      from: [pose.x, pose.y, pose.z],
      control,
      to,
      floorX: to[0] - this.arrival.x,
      floorY: to[1] - this.arrival.y,
    };
    return this.path;
  }

  /** The drifting hero shot, the push-in while the engines spool, and the dive onto the play camera. */
  private cameraPose(
    viewport: StageViewport,
    rest: StagePose,
    focus: readonly [number, number, number],
    shipAt: readonly [number, number, number],
    flight: number | null,
    since: number,
    dive: number
  ): StagePose {
    const drift = this.motion ? (this.launchAt ?? this.lastTime ?? 0) : 0;
    const drifting: StagePose = {
      ...rest,
      targetZ: focus[2],
      azimuth: rest.azimuth + CAMERA.driftAzimuth * Math.sin((drift * Math.PI * 2) / 24),
      elevation: rest.elevation + CAMERA.driftElevation * Math.sin((drift * Math.PI * 2) / 19),
      distance: rest.distance * (1 + CAMERA.driftDolly * Math.sin((drift * Math.PI * 2) / 13)),
    };
    if (flight === null) {
      return drifting;
    }
    const pushAt = (t: number): StagePose => {
      const push = easeInOutCubic(t / LAUNCH.hit);
      return {
        ...drifting,
        targetZ: lerp(drifting.targetZ, focus[2] + SLOTS[this.selected].radius * 0.5, push),
        elevation: lerp(drifting.elevation, drifting.elevation - 0.08, push),
        distance: drifting.distance * lerp(1, 0.78, push),
        azimuth: drifting.azimuth + 0.12 * push,
      };
    };
    const radius = SLOTS[this.selected].radius;
    if (since < 0) {
      const pose = pushAt(flight);
      // The pad shakes harder as the engines spool.
      const shake = radius * 0.025 * clamp01(flight / LAUNCH.hit) ** 2;
      return {
        ...pose,
        targetX: pose.targetX + shake * Math.sin(flight * 53),
        targetY: pose.targetY + shake * Math.sin(flight * 41 + 1),
        targetZ: pose.targetZ + shake * Math.sin(flight * 37 + 2),
      };
    }
    const start = pushAt(LAUNCH.hit);
    const e = easeInOutCubic(dive);
    const follow = smooth(dive / 0.3);
    const arrival = this.arrival;
    const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
    const playDistance = focalPx / Math.max(0.05, arrival.scale);
    const kick = radius * 0.05 * Math.exp(-since / 0.25);
    return {
      targetX: lerp(start.targetX, shipAt[0], follow) + kick * Math.sin(since * 67),
      targetY: lerp(start.targetY, shipAt[1], follow) + kick * Math.sin(since * 59 + 1),
      targetZ: lerp(start.targetZ, shipAt[2], follow),
      azimuth: lerpAngle(start.azimuth, 0, e),
      elevation: lerp(start.elevation, Math.PI / 2, e),
      distance: Math.exp(lerp(Math.log(start.distance), Math.log(playDistance), e)),
      fov: CAMERA.fov,
      anchorX: lerp(start.anchorX, arrival.anchorX, e),
      anchorY: lerp(start.anchorY, arrival.anchorY, e),
    };
  }
}

/**
 * A ship card's portrait: `kit` alone in three-quarter view under the stage's own lights,
 * its engines lit, on a clear ground, so the card shows the same lit hull as the hero shot.
 */
export function stagePortraitFrame(kit: ShipKitId, width: number, height: number): StageFrame {
  const slot = SLOTS[kit];
  const rotation = shipRotation(TOWARD_CAMERA + slot.yaw, 0.06, -0.04);
  const radius = slot.radius;
  const focalPx = height / 2 / Math.tan(CAMERA.fov / 2);
  const want = Math.min(width * 0.94, height * 1.3);
  const pose: StagePose = {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    azimuth: CAMERA.azimuth,
    elevation: 0.52,
    distance: (2.2 * radius * focalPx) / want,
    fov: CAMERA.fov,
    anchorX: 0.5,
    anchorY: 0.5,
  };
  const streaks: StageStreak[] = [];
  pushEngines(streaks, slot, rotation, radius, [0, 0, 0], 1.4, radius * 0.75);
  return {
    view: stageView(pose, width, height),
    base: [],
    bodies: [
      {
        mesh: kit,
        model: modelMatrix(rotation, radius, 0, 0, 0),
        normal: rotation,
        identity: CREW_LOOK.local.identity,
        albedo: CREW_LOOK.local.albedo,
        gloss: CREW_LOOK.local.gloss,
        glow: 1,
        rim: 1.6,
      },
    ],
    ink: {
      focusX: 0,
      focusY: 0,
      fadeRadius: 1,
      ringX: 0,
      ringY: 0,
      ringRadius: 0,
      ringWidth: 1,
      ringStrength: 0,
      alpha: 0,
      lights: new Float32Array(FLOOR_LIGHT_ROW),
      lightCount: 0,
    },
    floor: { x: 0, y: 0 },
    grid: { angle: 0, x: 0, y: 0, z: 0, radius: 1, alpha: 0 },
    decals: [],
    backdrop: [],
    streaks,
    starGain: 0,
    flash: 0,
    fresnel: 1,
  };
}

/** Nozzle glows and flames of one hull. */
function pushEngines(
  streaks: StageStreak[],
  slot: ShipSlot,
  rotation: Float32Array,
  radius: number,
  at: readonly [number, number, number],
  glow: number,
  flame: number
): void {
  const back = transform(rotation, radius, at, [-1, 0, 0]);
  const forward: [number, number, number] = [
    (at[0] - back[0]) / radius,
    (at[1] - back[1]) / radius,
    (at[2] - back[2]) / radius,
  ];
  for (const mount of slot.engines) {
    const nozzle = transform(rotation, radius, at, [mount[0] - 0.04, mount[1], mount[2]]);
    const tail: [number, number, number] = [
      nozzle[0] - forward[0] * flame,
      nozzle[1] - forward[1] * flame,
      nozzle[2] - forward[2] * flame,
    ];
    streaks.push({
      a: nozzle,
      b: nozzle,
      radius: radius * 0.36,
      color: LOOKS.engine,
      intensity: 0.3 * glow,
    });
    streaks.push({
      a: nozzle,
      b: tail,
      radius: radius * 0.1,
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
      radius: radius * 0.045,
      color: LOOKS.flameCore,
      intensity: 0.85 * glow,
    });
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
