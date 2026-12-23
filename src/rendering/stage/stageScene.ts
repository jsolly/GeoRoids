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
import type { ShipLoadout } from '../../../shared/loadout';
import { hullRadiusForKit } from '../../../shared/shipKits';
import { TERRAIN } from '../../../shared/terrainConfig';
import type { AsteroidMaterial, ShipKitId } from '../../../shared-types';
import { LAUNCH_SWELL_SECONDS, SCORE_BAR_SECONDS } from '../../audio/soundBank';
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
import {
  type Projected,
  projectPoint,
  type StagePose,
  type StageView,
  stageRayPoint,
  stageView,
} from './stageCamera';
import {
  PEDESTAL_DECK,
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
  /** Coverage, 0..1 (1 when absent): the hangar thins out as the launch reveals the world. */
  readonly alpha?: number;
}

/** The ships, as against the pads and rocks they stand among. */
export function isHull(body: StageMeshInstance): boolean {
  return body.mesh === 'scout' || body.mesh === 'hauler';
}

/** A hull seen in the polished deck under it, drawn after the pads and before the hulls. */
export interface StageReflection {
  /** The hull turned upside down through the deck plane; `alpha` is the deck's polish. */
  readonly body: StageMeshInstance;
  /** The deck it shows in: x, y, height and radius. */
  readonly deck: readonly [number, number, number, number];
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
  /**
   * A contact shadow: the decal darkens what lies under it by `intensity` instead of lighting
   * it, and lands on the pads after them, under the ships.
   */
  readonly shadow?: boolean;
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
  /** 0 for fine lines, 1 for heavy ones, 2 for the ship's axis callouts. */
  readonly index: Uint8Array;
}

/** Strength and half width (CSS pixels) of each grid line weight. */
export const GRID_WEIGHTS = [
  { alpha: 0.4, halfWidth: 0.4 },
  { alpha: 0.75, halfWidth: 0.55 },
  { alpha: 1, halfWidth: 0.8 },
] as const;

/** The stage's line sets: the deck's rings and ticks, and each ship's axis callouts. */
export type StageGrids = Readonly<Record<'deck' | ShipKitId, StageLines>>;

/** One line set laid on its plane: turned by `angle`, centred, and scaled by `radius`. */
interface StageGridPlacement {
  readonly lines: keyof StageGrids;
  readonly angle: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly alpha: number;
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
  readonly reflections: readonly StageReflection[];
  readonly ink: StageInk;
  readonly grids: readonly StageGridPlacement[];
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
  /**
   * 0..1 how much of the stage's own world (backdrop, stars, floor, hangar) still covers the
   * screen. The launch's dive lowers it to 0 as the camera reaches the play view, so play's
   * live world, drawn under the stage on the same camera (`landing`), shows through.
   */
  readonly veil: number;
  /** Where play's world must sit under the dive; null before the dive starts. */
  readonly landing: StageLanding | null;
}

/**
 * Play's camera under the launch's dive: the pilot's spawn point lands on screen at (`x`, `y`)
 * in CSS pixels, `scale` CSS pixels per world unit, so play's floor, rocks and crew line up
 * with the stage's own floor and the dive's ship. It converges on play's own camera as the
 * ship lands.
 */
export interface StageLanding {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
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
function stageDeckLines(): StageLines {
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

/** Stroke letters for the axis callouts, on a 2 by 4 cell: x0, y0, x1, y1 per stroke, y up. */
const LETTERS: Readonly<Record<string, readonly number[]>> = {
  E: [0, 0, 0, 4, 0, 4, 2, 4, 0, 2, 1.6, 2, 0, 0, 2, 0],
  F: [0, 0, 0, 4, 0, 4, 2, 4, 0, 2, 1.6, 2],
  O: [0, 0, 0, 4, 0, 4, 2, 4, 2, 4, 2, 0, 2, 0, 0, 0],
  P: [0, 0, 0, 4, 0, 4, 2, 4, 2, 4, 2, 2, 2, 2, 0, 2],
  R: [0, 0, 0, 4, 0, 4, 2, 4, 2, 4, 2, 2, 2, 2, 0, 2, 0.8, 2, 2, 0],
  T: [0, 4, 2, 4, 1, 4, 1, 0],
};

/**
 * A ship's fore and port axes on the deck, in pad radii, the nose along +x and port along -y:
 * a measured line out from the pad ending in an arrow flag with its name. `foreOutward` is
 * whether FORE reads from the camera running away from the pad (the nose points right on
 * screen) or back toward it.
 */
function stageAxisLines(foreOutward: boolean): StageLines {
  const segments: number[] = [];
  // `along` runs out from the pad and `across` to its left, seen from above.
  const callout = (
    name: string,
    to: (along: number, across: number) => readonly [number, number],
    outward: boolean
  ) => {
    const line = (a0: number, c0: number, a1: number, c1: number) => {
      segments.push(...to(a0, c0), ...to(a1, c1));
    };
    const start = 1.1;
    const flag = 1.22;
    const letter = 0.027;
    const length = name.length * letter * 3 + 0.05;
    line(start, 0, flag, 0);
    for (let tick = 0; tick < 3; tick++) {
      const at = start + 0.03 + tick * 0.05;
      line(at, -0.022, at, 0.022);
    }
    // The flag: a plate pointing outward.
    const half = letter * 3;
    line(flag, -half, flag, half);
    line(flag, half, flag + length, half);
    line(flag + length, half, flag + length + half, 0);
    line(flag + length + half, 0, flag + length, -half);
    line(flag + length, -half, flag, -half);
    for (const [i, char] of [...name].entries()) {
      const strokes = LETTERS[char];
      if (!strokes) {
        throw new Error(`No stage stroke letter for ${char}`);
      }
      const cell = i * 3 * letter + 0.035;
      const x = (value: number) =>
        outward ? flag + cell + value * letter : flag + length - cell - value * letter;
      const y = (value: number) => (outward ? 1 : -1) * (value - 2) * letter;
      for (let k = 0; k < strokes.length; k += 4) {
        line(
          x(strokes[k] as number),
          y(strokes[k + 1] as number),
          x(strokes[k + 2] as number),
          y(strokes[k + 3] as number)
        );
      }
    }
  };
  // Left of the nose is -y (y runs south under a camera looking down).
  callout('FORE', (along, across) => [along, -across], foreOutward);
  callout('PORT', (along, across) => [-across, -along], true);
  return {
    segments: Float32Array.from(segments),
    index: new Uint8Array(segments.length / 4).fill(2),
  };
}

export function stageGrids(): StageGrids {
  return { deck: stageDeckLines(), scout: stageAxisLines(true), hauler: stageAxisLines(false) };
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
  };
}

type EngineMounts = ReturnType<typeof stageEngineMounts>;

function engineMounts(loadout: ShipLoadout): Record<ShipKitId, EngineMounts> {
  return {
    scout: stageEngineMounts('scout', loadout),
    hauler: stageEngineMounts('hauler', loadout),
  };
}

/** How strongly the pads' polished decks mirror the hull above them. */
const DECK_POLISH = 0.42;

/** Each hull's own phase for its idle sway and engine flicker, so the two never move as one. */
function phaseOf(slot: ShipSlot): 0 | 1.7 {
  return slot.kit === 'scout' ? 0 : 1.7;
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

/** A seeded random stream for the stage's scatter (motes, far stars): the same every visit. */
function scatter(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface NebulaBank {
  readonly sx: number;
  readonly sy: number;
  readonly depth: number;
  readonly size: number;
  readonly color: Readonly<Rgb>;
  readonly intensity: number;
}

/** Soft nebula banks behind the hangar, in GeoRoids' teal, deep blue and crystal violet. */
const NEBULA: readonly NebulaBank[] = [
  {
    sx: 0.62,
    sy: 0.18,
    depth: 7,
    size: 1.9,
    color: hexToRgb('#0E7490'),
    intensity: 0.07,
  },
  {
    sx: 0.88,
    sy: 0.08,
    depth: 8,
    size: 1.6,
    color: hexToRgb('#6D28D9'),
    intensity: 0.065,
  },
  {
    sx: 0.4,
    sy: 0.02,
    depth: 8,
    size: 1.5,
    color: hexToRgb('#1D4ED8'),
    intensity: 0.06,
  },
  {
    sx: 0.74,
    sy: 0.32,
    depth: 6,
    size: 1.1,
    color: hexToRgb('#14B8A6'),
    intensity: 0.045,
  },
  {
    sx: 1.02,
    sy: 0.46,
    depth: 7,
    size: 1.3,
    color: hexToRgb('#7C3AED'),
    intensity: 0.05,
  },
];

interface FarStar {
  readonly sx: number;
  readonly sy: number;
  readonly depth: number;
  readonly size: number;
  readonly intensity: number;
  readonly rate: number;
  readonly phase: number;
}

/** Far stars above the hangar's horizon, in two depths so they part as the camera drifts. */
const FAR_STARS: readonly FarStar[] = (() => {
  const next = scatter(0x57a125);
  return Array.from({ length: 90 }, (_, i) => ({
    sx: next() * 1.1 - 0.05,
    sy: next() * 0.62 - 0.08,
    depth: i % 3 === 0 ? 5 : 9,
    size: 0.0016 + next() * 0.0022,
    intensity: 0.25 + next() * 0.6,
    rate: 0.6 + next() * 2.2,
    phase: next() * Math.PI * 2,
  }));
})();

/** Light shafts slanting down through the hangar behind the turntable. */
const SHAFTS = [
  { sx: 0.52, lean: 0.08, depth: 2.6, width: 0.1, intensity: 0.032 },
  { sx: 0.7, lean: 0.1, depth: 3.2, width: 0.14, intensity: 0.028 },
  { sx: 0.86, lean: 0.06, depth: 2.9, width: 0.08, intensity: 0.024 },
] as const;

interface Mote {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly speed: number;
  readonly size: number;
  readonly phase: number;
  readonly gold: boolean;
}

/** Dust over the turntable, in turntable radii, rising slowly through the pad lights. */
const MOTES: readonly Mote[] = (() => {
  const next = scatter(0xd057);
  return Array.from({ length: 34 }, () => {
    const angle = next() * Math.PI * 2;
    const reach = Math.sqrt(next()) * 1.15;
    return {
      x: Math.cos(angle) * reach,
      y: Math.sin(angle) * reach,
      z: next(),
      speed: 0.025 + next() * 0.05,
      size: 0.8 + next() * 1.4,
      phase: next() * Math.PI * 2,
      gold: next() < 0.3,
    };
  });
})();

interface Rush {
  /** Where along the flight path it hangs, and how far off to the side (world units). */
  readonly along: number;
  readonly side: number;
  readonly z: number;
  readonly length: number;
  readonly intensity: number;
  readonly gold: boolean;
}

/** Dust hanging along the launch's path, drawn out into speed lines as the ship tears past. */
const RUSH: readonly Rush[] = (() => {
  const next = scatter(0xd1e5);
  return Array.from({ length: 130 }, (_, i) => ({
    along: 0.04 + next() * 0.96,
    // Thickest close to the ship, thinning out to the edge of the shot.
    side: (i % 2 === 0 ? 1 : -1) * (36 + next() ** 2 * 640) * STAGE_SCALE,
    z: (10 + next() * 200) * STAGE_SCALE,
    length: (70 + next() * 190) * STAGE_SCALE,
    intensity: 0.3 + next() * 0.5,
    gold: next() < 0.22,
  }));
})();

/** Mineral light pooled on the floor under the launch's path, as the belt's rocks light play's. */
const POOLS = [
  { along: 0.22, side: -300, width: 330, color: '#22D3EE', intensity: 0.2 },
  { along: 0.36, side: 330, width: 380, color: '#A855F7', intensity: 0.24 },
  { along: 0.5, side: -380, width: 340, color: '#FBBF24', intensity: 0.15 },
  { along: 0.66, side: 260, width: 360, color: '#22D3EE', intensity: 0.18 },
  { along: 0.84, side: -260, width: 380, color: '#A855F7', intensity: 0.2 },
].map((pool) => ({ ...pool, color: hexToRgb(pool.color) }));

/**
 * The stage's models. `plated` cuts the hulls and pads into machined plates: WebGL2 and the ship
 * cards' portraits draw them, while the live Canvas 2D stage, which shades, sorts and fills every
 * facet on the main thread each frame, takes the same forms uncut.
 */
export function stageMeshes(
  plated: boolean,
  loadout: ShipLoadout
): Record<StageMeshKey, StageMesh> {
  return {
    ...stageShips(plated, loadout),
    pedestal: stagePedestalMesh(plated),
    'pedestal-ring': stagePedestalRingMesh(),
    turntable: stageTurntableMesh(),
    'turntable-lights': stageTurntableLightsMesh(),
    ...rockMeshes(),
  };
}

/** Both hulls with `loadout` mounted. */
export function stageShips(plated: boolean, loadout: ShipLoadout): Record<ShipKitId, StageMesh> {
  return {
    scout: stageShipMesh('scout', loadout, plated),
    hauler: stageShipMesh('hauler', loadout, plated),
  };
}

/** Each drifting rock's mesh, raised in its own mineral's relief. */
function rockMeshes(): Record<RockMeshKey, StageMesh> {
  return Object.fromEntries(
    ROCKS.map((rock) => [rock.mesh, stageRockMesh(rock.seed, rockMineralId(rock.material))])
  ) as Record<RockMeshKey, StageMesh>;
}

const LOOKS = {
  pedestal: { identity: hexToRgb('#5B6B88'), albedo: 0.7, gloss: 0.9 },
  turntable: { identity: hexToRgb('#1D2942'), albedo: 0.8, gloss: 0.3 },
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
  swing: 1.45,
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
  /**
   * Seconds from the ignition to the play camera: one bar of the score (`SCORE_BAR_SECONDS`),
   * which starts on the ignition, so the ship lands and the HUD arrives on the next downbeat.
   */
  dive: SCORE_BAR_SECONDS,
  /**
   * The flash builds over this long before the hit and decays with this time constant after:
   * a white punch of well under 150 ms, never a held white-out.
   */
  flashRise: 0.035,
  flashDecay: 0.04,
  flashPeak: 0.42,
  /** Share of the dive the ship takes to reach full speed: the camera keeps it in frame. */
  gather: 0.2,
  /** Share of the dive by which the camera has climbed over the ship and turned north-up. */
  rise: 0.7,
} as const;
export const LAUNCH_DONE = LAUNCH.hit + LAUNCH.dive;
/**
 * The world reveal, as shares of the dive: from `from` the stage's own world thins out and
 * play's live world (on the same camera) shows through, complete at `to`, well before the
 * ship lands. The camera is already high over the ship by `from`, so the two floors agree.
 */
const REVEAL = { from: 0.22, to: 0.6 } as const;
/** Launch seconds after which play must be painting under the stage. */
export const REVEAL_AT = LAUNCH.hit + LAUNCH.dive * REVEAL.from;
/** How far the ship flies from its pad to where play puts it, in world units. */
const DIVE_OUT = 760 * STAGE_SCALE;
const DIVE_TURN = 520 * STAGE_SCALE;

const SPIN_SECONDS = 0.8;
/** Bearing from the stage toward the resting camera. */
const TOWARD_CAMERA = Math.atan2(Math.cos(CAMERA.azimuth), Math.sin(CAMERA.azimuth));
/** Carousel angle that puts the Scout on the camera's left and the Hauler on its right, matching the menu. */
const SIDE_BY_SIDE = Math.atan2(Math.sin(CAMERA.azimuth), -Math.cos(CAMERA.azimuth));
/** A hull's heading as the turntable carries it round from its three-quarter pose. */
function hullTurn(slot: ShipSlot, carousel: number): number {
  return TOWARD_CAMERA + slot.yaw + carousel - SIDE_BY_SIDE;
}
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

/** `model` turned upside down through the horizontal plane at `height`. */
function mirrorModel(model: Float32Array, height: number): Float32Array {
  const m = Float32Array.from(model);
  for (const column of [2, 6, 10]) {
    m[column] = -(m[column] as number);
  }
  m[14] = 2 * height - (m[14] as number);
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

/**
 * Hero framing: the chosen ship fills this share of the shot, beside the menu or above it.
 * `scout` is how far the choice is the Scout (1) rather than the Hauler (0).
 */
function heroPose(
  viewport: StageViewport,
  focus: readonly [number, number, number],
  scout: number
): StagePose {
  const radius = lerp(SLOTS.hauler.radius, SLOTS.scout.radius, scout);
  const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
  const { hero } = viewport;
  const want = viewport.compact
    ? // The tall Hauler behind the Scout needs the head room the Hauler itself can fill.
      Math.min(hero.width * 0.72, hero.height * lerp(0.86, 0.63, scout))
    : Math.min(hero.width * 0.86, hero.height * 0.78);
  return {
    targetX: focus[0],
    targetY: focus[1],
    targetZ: focus[2],
    azimuth: CAMERA.azimuth,
    elevation: CAMERA.elevation,
    distance: (2.2 * radius * focalPx) / Math.max(1, want),
    fov: CAMERA.fov,
    // Desktop sets the hero a little left of and below the window's middle, leaving the
    // other ship room behind it on the right; a phone sets it low, so the ship behind clears
    // the tagline.
    anchorX: (hero.x + hero.width * (viewport.compact ? 0.5 : 0.45)) / viewport.width,
    anchorY: (hero.y + hero.height * (viewport.compact ? 0.66 : 0.56)) / viewport.height,
  };
}

/** Share of the flight path flown at `dive`: the burn gathers, then throws the ship out. */
function flown(dive: number): number {
  return easeOut(dive, 2.4) * smooth(dive / LAUNCH.gather);
}

/** The point at share `s` of the flight path, and its (unnormalized) direction there. */
function pathAt(path: DivePath, s: number): { x: number; y: number; tx: number; ty: number } {
  const u = 1 - s;
  const { from, control, to } = path;
  return {
    x: u * u * from[0] + 2 * u * s * control[0] + s * s * to[0],
    y: u * u * from[1] + 2 * u * s * control[1] + s * s * to[1],
    tx: 2 * u * (control[0] - from[0]) + 2 * s * (to[0] - control[0]),
    ty: 2 * u * (control[1] - from[1]) + 2 * s * (to[1] - control[1]),
  };
}

/** The ship's flight from its pad to the arrival, fixed at the ignition. */
interface DivePath {
  readonly from: readonly [number, number, number];
  readonly control: readonly [number, number];
  readonly to: readonly [number, number];
}

/** The title's menu stage: selection, launch and the camera, advanced by the caller's clock. */
export class TitleStageScene {
  private selected: ShipKitId;
  /** Carousel angle animation, in radians and seconds. */
  private spinFrom: number;
  private spinTo: number;
  private spinAt = -Infinity;
  private launchAt: number | null = null;
  /** The drift's clock at the launch: the shot the player saw stays put while the launch flies. */
  private launchDrift: number | null = null;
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
  private readonly projected: Projected = { x: 0, y: 0, depth: 0 };
  /** Each hull's engine mounts, where its drive puts them. */
  private engines: Record<ShipKitId, EngineMounts>;

  constructor(kit: ShipKitId, loadout: ShipLoadout, motion: boolean) {
    this.engines = engineMounts(loadout);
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

  /** The pilot refitted: the flames leave the new drive's bells. */
  refit(loadout: ShipLoadout): void {
    this.engines = engineMounts(loadout);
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

  /**
   * Seconds since the newly chosen hull swung to the front, or null: its engines flare, its
   * pad rings out, and it bobs and settles there.
   */
  private sinceArrived(seconds: number): number | null {
    if (!Number.isFinite(this.spinAt) || !this.motion) {
      return null;
    }
    const since = seconds - this.spinAt - SPIN_SECONDS * 0.6;
    return since >= 0 && since < 3 ? since : null;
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
      this.launchDrift = seconds;
      // The carousel settles where it is heading, so the launch starts from a still pad.
      this.spinFrom = this.spinTo;
      this.spinAt = Number.NEGATIVE_INFINITY;
    }
  }

  /** Hold a launch in flight at `at` seconds in until play knows where the pilot is. */
  holdLaunch(seconds: number, at: number): void {
    if (this.launchAt !== null && seconds - this.launchAt > at) {
      this.launchAt = seconds - at;
    }
  }

  /** Where play puts the pilot; the launch lands there. */
  arrive(arrival: StageArrival): void {
    this.arrival = arrival;
  }

  /** A failed join puts the ship back on its pedestal. */
  resetLaunch(): void {
    this.launchAt = null;
    this.launchDrift = null;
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
    flight: number | null,
    arrived: number | null = null
  ): {
    x: number;
    y: number;
    z: number;
    heading: number;
    roll: number;
    pitch: number;
  } {
    const angle = carousel + slot.offset;
    const x = Math.cos(angle) * CAROUSEL_RADIUS;
    const y = Math.sin(angle) * CAROUSEL_RADIUS;
    const top = TURNTABLE_TOP + slot.pedestal * PEDESTAL_HEIGHT;
    const phase = phaseOf(slot);
    // The hull turns with the turntable from its three-quarter pose.
    const turned = hullTurn(slot, carousel);
    const sway = this.motion ? 1 : 0;
    let heading = turned + sway * 0.06 * Math.sin(drift * 0.9 + phase);
    let roll = sway * 0.045 * Math.sin(drift * 1.23 + phase);
    let pitch = 0;
    let z = top + slot.radius * 0.42 + sway * slot.radius * 0.06 * Math.sin(drift * 1.85 + phase);
    if (arrived !== null) {
      // A hull just swung forward dips and settles on its pad's lift.
      z -= slot.radius * 0.1 * Math.exp(-arrived / 0.38) * Math.sin(arrived * 11);
    }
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
    const drift = motion ? (this.launchDrift ?? seconds) : 0;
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
    const arrived = launch === null ? this.sinceArrived(seconds) : null;
    const flare =
      arrived === null ? 0 : Math.exp(-arrived / 0.45) * (1 - Math.exp(-arrived / 0.05));
    const base: StageMeshInstance[] = [];
    const bodies: StageMeshInstance[] = [];
    const streaks: StageStreak[] = [];
    const backdrop: StageStreak[] = [];
    const decals: StageDecal[] = [];
    const reflections: StageReflection[] = [];

    const spool = flight === null ? (launch === null ? 0 : 1) : clamp01(flight / LAUNCH.hit);
    const since = flight === null ? -1 : flight - LAUNCH.hit;
    const dive = since < 0 ? 0 : clamp01(since / LAUNCH.dive);
    const diveEase = easeInOutCubic(dive);
    // The hangar stays in shot while the camera climbs after the ship, then thins out as play's
    // live world shows through on the same camera.
    const veil = flight === null ? 1 : 1 - smooth((dive - REVEAL.from) / (REVEAL.to - REVEAL.from));

    const grids: StageGridPlacement[] = [
      {
        lines: 'deck',
        angle: carousel,
        x: 0,
        y: 0,
        z: TURNTABLE_TOP + 0.25,
        radius: TURNTABLE_RADIUS,
        alpha: (0.5 + 0.35 * spool) * veil,
      },
    ];
    base.push({
      mesh: 'turntable',
      model: modelMatrix(shipRotation(carousel, 0, 0), TURNTABLE_RADIUS, 0, 0, 0),
      normal: shipRotation(carousel, 0, 0),
      identity: LOOKS.turntable.identity,
      albedo: LOOKS.turntable.albedo,
      gloss: LOOKS.turntable.gloss,
      glow: 0,
      rim: 0.8,
      alpha: veil,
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
      alpha: veil,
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
        // The deck's landing marks and the skirt's lamps come up with the chosen pad.
        glow: 0.06 + 0.3 * lit,
        rim: 1,
        alpha: veil,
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
        glow: 0.12 + 2.1 * lit + charge * 2.4 + (isSelected ? flare * 1.6 : 0),
        rim: 0,
        alpha: veil,
      });
      decals.push({
        x: px,
        y: py,
        z: TURNTABLE_TOP + 0.3,
        ring: 0,
        width: slot.pedestal * (1.4 + 0.8 * lit + charge),
        color: CREW_LOOK.local.identity,
        intensity: (0.03 + 0.4 * lit + charge * 0.6) * veil,
      });
      // A spotlight from the hangar roof onto each pad: the chosen one is lit, the other dim.
      backdrop.push({
        a: [px, py, top + slot.radius * 9],
        b: [px, py, top + slot.radius * 0.2],
        radius: slot.pedestal * (0.45 + 0.3 * lit),
        color: LOOKS.shaft,
        intensity: (0.02 + 0.13 * lit) * veil,
      });
      // The chosen ship's fore and beam axes, called out on the deck round its pad.
      const called = lit * lit * (1 - spool) * veil;
      if (called > 0.01) {
        grids.push({
          lines: slot.kit,
          angle: hullTurn(slot, carousel),
          x: px,
          y: py,
          z: TURNTABLE_TOP + 0.4,
          radius: slot.pedestal,
          alpha: 0.85 * called,
        });
      }
      if (isSelected && arrived !== null) {
        // The pad rings out as its hull arrives.
        decals.push({
          x: px,
          y: py,
          z: top + 0.4,
          ring: slot.pedestal * (0.55 + arrived * 2.4),
          width: slot.pedestal * 0.09,
          color: CREW_LOOK.local.identity,
          intensity: 0.7 * Math.exp(-arrived / 0.3),
        });
      }

      const onPad = this.padPose(
        slot,
        carousel,
        drift,
        isSelected ? flight : null,
        isSelected ? arrived : null
      );
      let { x, y, z, heading, roll, pitch } = onPad;
      let radius = slot.radius;
      // Idle engines breathe and flicker; a hull just chosen flares them.
      const flicker = motion
        ? 0.06 * Math.sin(drift * 23 + phaseOf(slot)) * Math.sin(drift * 7.3)
        : 0;
      let glow = (0.5 + 0.5 * lit) * (1 + flicker) + (isSelected ? flare * 1.8 : 0);
      let flame = slot.radius * (0.3 + 0.3 * lit) * (1 + (isSelected ? flare * 1.6 : 0) + flicker);
      if (isSelected) {
        pad = [px, py];
        focus = [px, py, top + slot.radius * 0.35];
      }
      if (isSelected && flight !== null) {
        glow = lerp(glow, 2.1, spool) + 0.25 * spool * Math.sin(flight * 61);
        flame = slot.radius * (0.4 + 1.4 * spool * spool);
        if (since >= 0) {
          const path = this.divePath(slot, carousel, drift);
          const s = flown(dive);
          const at = pathAt(path, s);
          x = at.x;
          y = at.y;
          z = path.from[2] * (1 - easeOut(dive, 1.6));
          const pathHeading = Math.atan2(at.ty, at.tx);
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
          // The burn flares on the ignition and settles to an idle glow as the ship sets down,
          // where play's own hull takes over without a pop.
          const burn = Math.exp(-since / 0.35);
          glow = lerp(0.8, 1.9 + 1.1 * burn, 1 - diveEase);
          flame = radius * lerp(0.45, 1.5 + 2 * burn, 1 - diveEase);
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
      // The other hull stays on its pad and thins out with the hangar.
      const coverage = isSelected ? 1 : veil;
      if (coverage > 0.01) {
        const hull: StageMeshInstance = {
          mesh: slot.kit,
          model: modelMatrix(rotation, radius, x, y, z),
          normal: rotation,
          identity: CREW_LOOK.local.identity,
          // The ship waiting its turn stands back in shade, a dim silhouette with a rim.
          albedo: CREW_LOOK.local.albedo * (0.42 + 0.58 * lit),
          gloss: CREW_LOOK.local.gloss,
          glow,
          rim: 0.8 + 0.8 * lit,
          alpha: coverage,
        };
        bodies.push(hull);
        const polish = DECK_POLISH * (0.45 + 0.55 * lit) * veil * coverage;
        if (polish > 0.01 && since < 0.5) {
          reflections.push({
            body: { ...hull, model: mirrorModel(hull.model, top), alpha: polish },
            deck: [px, py, top, slot.pedestal * PEDESTAL_DECK],
          });
        }
        pushEngines(
          streaks,
          this.engines[slot.kit],
          rotation,
          radius,
          [x, y, z],
          glow * coverage,
          flame
        );
      }
      if (isSelected) {
        shipAt = [x, y, z];
      }
      // A soft contact shadow on the pad, spreading and fading as the hull lifts off it.
      const height = Math.max(0, z - top) / slot.radius;
      decals.push({
        x: px,
        y: py,
        z: top + 0.5,
        ring: 0,
        width: slot.radius * (0.7 + 0.35 * height),
        color: [0, 0, 0],
        intensity: (0.62 / (1 + 1.4 * height * height)) * veil * coverage,
        shadow: true,
      });
      if (isSelected && since >= 0) {
        // Ignition: a burst of light at the nozzles that outshines the hull for a moment.
        const burst = Math.exp(-since / 0.18);
        streaks.push({
          a: [x, y, z],
          b: [x, y, z],
          radius: radius * (1.8 + 3 * (1 - burst)),
          color: LOOKS.ignition,
          intensity: 0.6 * burst,
        });
        // The flash itself: a white bloom off the engines that fills the shot and is gone.
        streaks.push({
          a: [x, y, z],
          b: [x, y, z],
          radius: radius * 4.5,
          color: LOOKS.ignition,
          intensity: Math.exp(-since / LAUNCH.flashDecay),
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
    const rest = heroPose(viewport, focus, this.lit.scout);
    if (veil > 0.01) {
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
        intensity: 0.13 * veil,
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
        intensity: 0.1 * veil,
      });
      // The hangar's depth: nebula banks and far stars behind the turntable, light shafts
      // falling through the dust, all fixed in the world so they slide as the camera drifts.
      const home = heroPose(viewport, [0, 0, TURNTABLE_TOP], 0);
      const ray = (sx: number, sy: number, depth: number) =>
        stageRayPoint(home, viewport.width, viewport.height, sx, sy, depth * home.distance);
      for (const bank of NEBULA) {
        const at = ray(bank.sx, viewport.compact ? bank.sy * 0.6 : bank.sy, bank.depth);
        backdrop.push({
          a: at,
          b: at,
          radius: home.distance * bank.size,
          color: bank.color,
          intensity: bank.intensity * veil,
        });
      }
      for (const star of FAR_STARS) {
        const at = ray(star.sx, viewport.compact ? star.sy * 0.55 : star.sy, star.depth);
        const twinkle = motion ? 0.75 + 0.25 * Math.sin(drift * star.rate + star.phase) : 1;
        backdrop.push({
          a: at,
          b: at,
          radius: home.distance * star.depth * star.size,
          color: LOOKS.star,
          intensity: star.intensity * twinkle * veil,
        });
      }
      for (const [i, shaft] of SHAFTS.entries()) {
        const sway = motion ? 0.015 * Math.sin(drift * 0.21 + i * 2.1) : 0;
        backdrop.push({
          a: ray(shaft.sx + sway, -0.15, shaft.depth),
          b: ray(shaft.sx + shaft.lean + sway, 0.95, shaft.depth),
          radius: home.distance * shaft.width,
          color: LOOKS.shaft,
          intensity: shaft.intensity * (0.8 + 0.2 * Math.sin(drift * 0.37 + i)) * veil,
        });
      }
      // Dust drifting up through the pad lights.
      for (const mote of MOTES) {
        const rise = motion ? (mote.z + drift * mote.speed) % 1 : mote.z;
        const fade = Math.sin(Math.PI * rise);
        const wander = motion ? Math.sin(drift * 0.3 + mote.phase) * 0.06 : 0;
        const at: [number, number, number] = [
          (mote.x + wander) * TURNTABLE_RADIUS,
          (mote.y + wander * 0.6) * TURNTABLE_RADIUS,
          TURNTABLE_TOP + rise * TURNTABLE_RADIUS * 0.9,
        ];
        streaks.push({
          a: at,
          b: at,
          radius: mote.size * STAGE_SCALE,
          color: mote.gold ? LOOKS.gold : LOOKS.engine,
          intensity: 0.35 * fade * veil,
        });
      }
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
          alpha: veil,
        });
      }
    }

    if (this.path && since >= 0 && veil > 0.01) {
      const speed = Math.max(0, (flown(dive + 0.02) - flown(dive)) / 0.02);
      const here = flown(dive);
      // Every line runs the way the ship is heading right now, so a curved launch never tangles.
      const { tx, ty } = pathAt(this.path, here);
      const going = Math.hypot(tx, ty) || 1;
      const [dx, dy] = [tx / going, ty / going];
      for (const rush of RUSH) {
        const at = pathAt(this.path, rush.along);
        const size = Math.hypot(at.tx, at.ty) || 1;
        const px = at.x - (at.ty / size) * rush.side;
        const py = at.y + (at.tx / size) * rush.side;
        // Drawn out while the ship is passing, and dim well ahead of it and behind.
        const near = Math.exp(-(((rush.along - here) / 0.26) ** 2));
        const half = (rush.length * Math.min(1, speed / 2.2)) / 2;
        streaks.push({
          a: [px - dx * half, py - dy * half, rush.z],
          b: [px + dx * half, py + dy * half, rush.z],
          radius: 1.9 * STAGE_SCALE,
          color: rush.gold ? LOOKS.gold : LOOKS.engine,
          intensity: rush.intensity * near * Math.min(1, speed) * veil,
        });
      }
      for (const pool of POOLS) {
        const at = pathAt(this.path, pool.along);
        const size = Math.hypot(at.tx, at.ty) || 1;
        decals.push({
          x: at.x - (at.ty / size) * pool.side * STAGE_SCALE,
          y: at.y + (at.tx / size) * pool.side * STAGE_SCALE,
          z: 0.4,
          ring: 0,
          width: pool.width * STAGE_SCALE,
          color: pool.color,
          intensity: pool.intensity * smooth(dive / 0.1) * veil,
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
      intensity: 0.5 * veil,
    });

    const pose = this.cameraPose(viewport, rest, focus, shipAt, flight, since, dive);
    const view = stageView(pose, viewport.width, viewport.height);
    const path = this.path;
    // The floor is placed under the dive so the path ends over the spawn point play reports.
    const floorX = path ? path.to[0] - this.arrival.x : 0;
    const floorY = path ? path.to[1] - this.arrival.y : 0;
    const ring =
      since > 0
        ? {
            radius: since * 900 * STAGE_SCALE,
            strength: 1.4 * Math.exp(-since * 1.6) * veil,
          }
        : { radius: 0, strength: 0 };
    const flash =
      flight === null
        ? 0
        : since < 0
          ? clamp01(1 + since / LAUNCH.flashRise) ** 2
          : Math.exp(-since / LAUNCH.flashDecay);
    let landing: StageLanding | null = null;
    if (path && since >= 0) {
      const at = projectPoint(view, path.to[0], path.to[1], 0, this.projected);
      if (at.depth > 1) {
        landing = { x: at.x, y: at.y, scale: view.focalPx / at.depth };
      }
    }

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
        alpha: veil,
        lights: this.lights,
        lightCount,
      },
      floor: { x: floorX, y: floorY },
      grids,
      decals,
      reflections,
      streaks,
      backdrop,
      starGain: veil,
      flash: flash * LAUNCH.flashPeak,
      fresnel: 1 - diveEase,
      veil,
      landing,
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
    this.path = { from: [pose.x, pose.y, pose.z], control, to };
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
    const drift = this.motion ? (this.launchDrift ?? this.lastTime ?? 0) : 0;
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
    // The camera whips up after the ship on the ignition, climbing over it and turning
    // north-up early (so the floor it reveals is the floor play draws), while it pulls back
    // smoothly all the way to the play camera's height.
    const rise = smooth(dive / LAUNCH.rise) * 0.35 + easeOut(dive / LAUNCH.rise, 2.4) * 0.65;
    const pull = easeInOutCubic(dive);
    const follow = smooth(dive / 0.16);
    const arrival = this.arrival;
    const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
    const playDistance = focalPx / Math.max(0.05, arrival.scale);
    const kick = radius * 0.05 * Math.exp(-since / 0.25);
    return {
      targetX: lerp(start.targetX, shipAt[0], follow) + kick * Math.sin(since * 67),
      targetY: lerp(start.targetY, shipAt[1], follow) + kick * Math.sin(since * 59 + 1),
      targetZ: lerp(start.targetZ, shipAt[2], follow),
      azimuth: lerpAngle(start.azimuth, 0, rise),
      elevation: lerp(start.elevation, Math.PI / 2, rise),
      distance: Math.exp(lerp(Math.log(start.distance), Math.log(playDistance), pull)),
      fov: CAMERA.fov,
      anchorX: lerp(start.anchorX, arrival.anchorX, rise),
      anchorY: lerp(start.anchorY, arrival.anchorY, rise),
    };
  }
}

/**
 * A ship card's portrait: `kit` with `loadout` mounted, alone in three-quarter view under the stage's own lights,
 * its engines lit, on a clear ground, so the card shows the same lit hull as the hero shot.
 */
export function stagePortraitFrame(
  kit: ShipKitId,
  loadout: ShipLoadout,
  width: number,
  height: number
): StageFrame {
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
  pushEngines(
    streaks,
    stageEngineMounts(kit, loadout),
    rotation,
    radius,
    [0, 0, 0],
    1.4,
    radius * 0.75
  );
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
    grids: [],
    decals: [],
    reflections: [],
    backdrop: [],
    streaks,
    starGain: 0,
    flash: 0,
    fresnel: 1,
    veil: 1,
    landing: null,
  };
}

/** Nozzle glows and flames of one hull. */
function pushEngines(
  streaks: StageStreak[],
  mounts: EngineMounts,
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
  for (const mount of mounts) {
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
  const next = scatter(0x5eed);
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
