/**
 * What lies flat under the title's heroes: the belt's own contour floor in
 * play's ink, lit by the stage's floor lights, and the measured grid round the
 * chosen pad with its fore and port callouts. Both stage renderers draw these
 * line sets, and `floorInk` and `FLOOR_INK_GLSL` are the same expression.
 */

import { WORLD_BOUNDARY } from '../../../shared/boundary';
import { controlBlock, createHeightfield, createHeightGrid } from '../../../shared/heightfield';
import { hullRadiusForKit } from '../../../shared/shipKits';
import { TERRAIN } from '../../../shared/terrainConfig';
import type { ShipKitId } from '../../../shared-types';
import { marchHeightGrid, traceContourRails } from '../../physics/terrain/contours';
import {
  type ContourInkStyle,
  contourInk,
  type FloorLightSample,
  floorLightAt,
  litInk,
} from '../scene/floorLook';
import { glslFloat, glslVec3, hexToRgb, type Rgb } from '../scene/shading';
import type { StageView } from './stageCamera';

/** The turntable's measured grid, in GeoRoids teal. */
export const GRID_COLOR: Rgb = [0.55, 0.85, 0.95];

/** Shared inputs of the floor ink both backends evaluate per contour (`floorInk`). */
export interface StageInk {
  readonly focusX: number;
  readonly focusY: number;
  readonly fadeRadius: number;
  /** Centre of the launch's shock ring: the pedestal the ship left. */
  readonly ringX: number;
  readonly ringY: number;
  readonly ringRadius: number;
  readonly ringWidth: number;
  readonly ringStrength: number;
  /** A pool of quiet floor behind the hero, so its outline stands clear of the lines. */
  readonly shadeX: number;
  readonly shadeY: number;
  readonly shadeRadius: number;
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
export interface StageGridPlacement {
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

/**
 * What the stage adds to play's lit contour ink; the WebGL2 line shader is
 * string-built from these. The floor fades out away from the turntable, and
 * a launch sends a shock ring out across it.
 */
export const FLOOR_INK = {
  ringColor: hexToRgb('#CCFBF1'),
  ringGain: 1.1,
  /** Share of the ink left far from the turntable. */
  farFloor: 0.1,
  /** Share of the ink the quiet pool behind the hero takes at its middle. */
  shade: 0.82,
  /** How far a line's glow is drawn, in glow radii: past this nothing of it shows. */
  glowReach: 2.5,
  /** Lines keep play's width this far down the camera's view, past where a launch lands; beyond it they thin with distance, or their glow would smear the horizon. */
  full: 1100,
  /** Core half width no line goes under, in CSS pixels: from there it fades instead. */
  finest: 0.5,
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
  const sd = Math.hypot(x - ink.shadeX, y - ink.shadeY) / ink.shadeRadius;
  const quiet = 1 - FLOOR_INK.shade * Math.exp(-sd * sd);
  const rd = (Math.hypot(x - ink.ringX, y - ink.ringY) - ink.ringRadius) / ink.ringWidth;
  const ring = Math.exp(-rd * rd) * ink.ringStrength;
  const flash = Math.min(1, ring);
  for (const c of CHANNELS) {
    out.color[c] += (FLOOR_INK.ringColor[c] - out.color[c]) * flash;
  }
  out.alpha = (out.alpha * near * quiet + ring * FLOOR_INK.ringGain) * ink.alpha;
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
  float sd = length(p - u_ink[2].yz) / u_ink[2].w;
  float quiet = 1.0 - ${glslFloat(FLOOR_INK.shade)} * exp(-sd * sd);
  float rd = (length(p - u_ink[1].xy) - u_ink[1].z) / u_ink[1].w;
  float ring = exp(-rd * rd) * u_ink[2].x;
  color = mix(color, ${glslVec3(FLOOR_INK.ringColor)}, min(1.0, ring));
  return (alpha * near * quiet + ring * ${glslFloat(FLOOR_INK.ringGain)}) * u_ink[0].w;
}`;

/** How much of play's rim a stage rock's edge-on facet takes. */
const FACET_RIM = 0.3;
/** How much brighter the line is where two of a stage rock's faces meet. */
export const ROCK_BORDER = 0.9;
/** How far a stage rock's flat faces lean toward the round of the whole lump. */
export const ROCK_ROUND = 0.42;
/** How dark a face low on the lump sits against one out at its reach. */
export const ROCK_HOLLOW = 0.55;

/**
 * The rim term's silhouette weight on a stage rock, seen from the side: whatever turns edge-on to
 * the camera (`facing` is the normal's z in the camera's frame). A whole flat facet takes it where
 * play's rim is a hairline, so `FACET_RIM` keeps it to a tint. `STAGE_RIM_GLSL` is the same.
 */
export function stageRimEdge(facing: number): number {
  return FACET_RIM * (1 - Math.max(facing, 0)) ** 3;
}

export const STAGE_RIM_GLSL = `
float stageRimEdge(float facing) {
  float turned = 1.0 - max(facing, 0.0);
  return ${glslFloat(FACET_RIM)} * turned * turned * turned;
}`;

/** A stage rock's radius on screen, in CSS pixels. */
export function rockPixels(
  view: StageView,
  { model: m }: { readonly model: Float32Array }
): number {
  const [x, y, z] = [m[12] as number, m[13] as number, m[14] as number];
  const depth = Math.hypot(view.eye[0] - x, view.eye[1] - y, view.eye[2] - z);
  const size = Math.hypot(m[0] as number, m[1] as number, m[2] as number);
  return (size * view.focalPx) / Math.max(1, depth);
}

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
    ink.shadeX,
    ink.shadeY,
    ink.shadeRadius,
  ]);
  return out;
}

/** The stage was placed round a hull of hit radius 30; it grows with play's hulls by this factor. */
export const STAGE_SCALE = hullRadiusForKit('hauler') / 30;

/**
 * The contour floor: the real belt's terrain around Town Square, in world units. The stage
 * stands on it, and the launch lands the ship on it exactly where play puts the pilot, so the
 * floor under the ship when the stage hands over is the floor play draws there.
 */
const FLOOR_RADIUS = 1700 * STAGE_SCALE;
const FLOOR_CELLS = 170;

/** The contour floor around the world origin, from the world's own heightfield and contour interval, in play's ink. */
export function stageFloorLines(): StageFloor {
  const field = createHeightfield(TERRAIN.DEFAULT_SEED, WORLD_BOUNDARY);
  const bounds = { cx: 0, cy: 0, radius: FLOOR_RADIUS };
  const grid = createHeightGrid(field, FLOOR_CELLS, bounds);
  const levels = marchHeightGrid(field, grid, FLOOR_CELLS, TERRAIN.CONTOUR_INTERVAL, bounds);
  // Play's own curves, so no corner shows where the chase runs low over the floor.
  const tracing = traceContourRails(
    {
      field,
      controls: controlBlock(field, bounds),
      originX: -FLOOR_RADIUS,
      originY: -FLOOR_RADIUS,
      cell: (2 * FLOOR_RADIUS) / FLOOR_CELLS,
      gridSize: FLOOR_CELLS,
      heights: grid.heights,
    },
    levels
  );
  while (!tracing.next().done) {
    // The whole floor at once: the stage is drawn whole or not at all.
  }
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

/** The measured grid round the chosen pad, in hull radii: range rings ticked every 10 degrees. */
function stageRingLines(): StageLines {
  const segments: number[] = [];
  const index: number[] = [];
  for (const [ring, steps, weight] of [
    [1.62, 96, 0],
    [2.1, 120, 1],
    [2.9, 120, 0],
    [3.9, 144, 0],
  ] as const) {
    for (let i = 0; i < steps; i++) {
      const a0 = (i / steps) * Math.PI * 2;
      const a1 = ((i + 1) / steps) * Math.PI * 2;
      segments.push(
        Math.cos(a0) * ring,
        Math.sin(a0) * ring,
        Math.cos(a1) * ring,
        Math.sin(a1) * ring
      );
      index.push(weight);
    }
  }
  for (let degree = 0; degree < 360; degree += 10) {
    const a = (degree / 180) * Math.PI;
    const heavy = degree % 30 === 0;
    const outer = heavy ? 2.24 : 2.16;
    segments.push(Math.cos(a) * 2.1, Math.sin(a) * 2.1, Math.cos(a) * outer, Math.sin(a) * outer);
    index.push(heavy ? 1 : 0);
  }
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
  return { deck: stageRingLines(), scout: stageAxisLines(true), hauler: stageAxisLines(false) };
}
