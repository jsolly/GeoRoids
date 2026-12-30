/**
 * The orange conduits that carry a furnace's fire back to Town Square. A run is lengths of worn pipe
 * laid on the ground: a clamp holds it at every ledge it crosses, where it bends down and its shadow
 * falls away from it. Its fire shows along its top, lights the ledges beside it, and carries embers
 * and deliveries. Work stays local: only what is near the view is laid or drawn.
 */

import {
  CIVIC_LOTS,
  pipeHopToParent,
  pipeToTownSquare,
  TOWN_HEARTH,
} from '../../../shared/furnaces';
import { type Heightfield, sampleHeight } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import { activeFurnacePipePulses, furnacePipeFrame } from '../../fx/furnacePipePulse';
import { worldFurnaces } from '../../network/worldExploration';
import { CONDUIT, meshAtlas } from './meshes';
import {
  type LineLook,
  pushFloorLight,
  pushLine,
  pushMesh,
  pushRibbonSegment,
  ribbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';
import { underTownSquare } from './townFootprint';

const EMBER_A = hexToRgb(PALETTE.LASER_LOCAL);
const EMBER_B = hexToRgb(PALETTE.LOOT);
/** World units between embers riding a lit conduit, how fast they go (spacings a second), and their look. */
const EMBER = {
  spacing: 28,
  speed: 0.85,
  length: 15,
  halfWidth: 1.7,
  alpha: 0.9,
  heat: 0.7,
} as const;
/** A delivery's light along its whole run, and the head that leads it. */
const PULSE = { halfWidth: 2.6, alpha: 0.8, heat: 0.8, head: 30, headHalfWidth: 5 } as const;
/** The fire's own glow on the ground beside the pipe, in one stroke along it. */
const glowLook: LineLook = {
  color: hexToRgb('#FB923C'),
  halfWidth: 2.2,
  glow: 8,
  alpha: 0.4,
  occlusion: 0,
};
/** What it lights further out: every `spacing` along it, at most `most` of them in a view. */
const CAST = {
  spacing: 170,
  most: 6,
  look: { color: [1, 0.58, 0.12] as Rgb, reach: 105, intensity: 0.5, pool: 1.7 },
} as const;
const PIPE_LOOK = {
  identity: hexToRgb('#55647A'),
  gloss: 0.7,
  albedo: 0.46,
  // Under Town Square's deck and every hearth.
  depthBias: -80,
  lift: 0,
} as const;

/** A piece this long is laid at a time, and the ground under it read this often (world units). */
const LAID = 480;
const READ_EVERY = 6;

/** One length of pipe: where its middle lies, its way, and whether a ledge crosses it. */
interface PipePiece {
  x: number;
  y: number;
  angle: number;
  step: boolean;
}

/** The pieces of each laid stretch, for the one ground they lie on. */
const laidOn = new WeakMap<Heightfield, Map<string, readonly PipePiece[]>>();

/** Lay the pipe from `from` to `to` along the straight run a→b, which is `span` long. */
function layPipe(
  field: Heightfield,
  a: Position,
  b: Position,
  from: number,
  to: number
): PipePiece[] {
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  const [ux, uy] = [(b.x - a.x) / span, (b.y - a.y) / span];
  const angle = Math.atan2(uy, ux);
  const terrace = (at: number) =>
    Math.floor(sampleHeight(field, a.x + ux * at, a.y + uy * at) / TERRAIN.CONTOUR_INTERVAL);
  const pieces: PipePiece[] = [];
  const add = (at: number, step: boolean, turned: boolean) => {
    pieces.push({
      x: a.x + ux * at,
      y: a.y + uy * at,
      angle: turned ? angle + Math.PI : angle,
      step,
    });
  };
  const half = CONDUIT.length / 2;
  /** Fill the gap between two places with straight lengths, the last ones overlapping. */
  const fill = (start: number, end: number) => {
    const count = Math.ceil((end - start) / CONDUIT.length);
    for (let n = 0; n < count; n++) {
      const at =
        count === 1
          ? (start + end) / 2
          : start + half + ((end - start - 2 * half) * n) / (count - 1);
      add(at, false, false);
    }
  };
  let laid = from;
  let low = terrace(from);
  for (let at = from + READ_EVERY; at <= to; at += READ_EVERY) {
    const next = terrace(at);
    if (next === low) {
      continue;
    }
    // Close in on the ledge itself: the clamp stands on its lip.
    let [before, after] = [at - READ_EVERY, at];
    for (let n = 0; n < 4; n++) {
      const middle = (before + after) / 2;
      if (terrace(middle) === low) {
        before = middle;
      } else {
        after = middle;
      }
    }
    const down = next < low;
    low = next;
    // Ledges closer together than a length share one bend.
    if (after - half >= laid - half * 0.5 && after + half <= to) {
      fill(laid, after - half);
      add(after, true, !down);
      laid = after + half;
    }
  }
  if (to > laid) {
    fill(laid, to);
  }
  return pieces;
}

/** Draw the part of the run a→b that is near the view, out of the hearths at its ends. */
function emitPipe(frame: SceneFrame, a: Position, b: Position, trimA: number, trimB: number): void {
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  const end = span - trimB;
  if (end <= trimA) {
    return;
  }
  const [ux, uy] = [(b.x - a.x) / span, (b.y - a.y) / span];
  const field = getTerrainField();
  let stretches = laidOn.get(field);
  if (!stretches) {
    stretches = new Map();
    laidOn.set(field, stretches);
  }
  const { entries } = meshAtlas();
  const { centerX, centerY, width, height, zoom } = frame.view;
  const middle = (centerX - a.x) * ux + (centerY - a.y) * uy;
  const reach = Math.hypot(width, height) / (2 * zoom) + CONDUIT.length;
  const first = Math.max(0, Math.floor((middle - reach - trimA) / LAID));
  for (let n = first; trimA + n * LAID < Math.min(end, middle + reach); n++) {
    const from = trimA + n * LAID;
    const key = `${a.x},${a.y}:${b.x},${b.y}:${from}`;
    let pieces = stretches.get(key);
    if (pieces === undefined) {
      pieces = layPipe(field, a, b, from, Math.min(end, from + LAID));
      stretches.set(key, pieces);
    }
    for (const { x, y, angle, step } of pieces) {
      if (frame.isVisible(x, y, CONDUIT.length)) {
        const mesh = entries[step ? 'conduit-step' : 'conduit-run'];
        pushMesh(frame, mesh, x, y, 1 / mesh.sourceScale, angle, PIPE_LOOK);
      }
    }
  }
  const [near, far] = [Math.max(trimA, middle - reach), Math.min(end, middle + reach)];
  if (near < far) {
    const [ax, ay] = [a.x + ux * near, a.y + uy * near];
    pushLine(frame, 'floor', ax, ay, a.x + ux * far, a.y + uy * far, glowLook);
  }
  for (
    let at = trimA + CAST.spacing * Math.max(0.5, Math.ceil((near - trimA) / CAST.spacing) + 0.5);
    at < far && casts < CAST.most;
    at += CAST.spacing
  ) {
    const [x, y] = [a.x + ux * at, a.y + uy * at];
    if (frame.isVisible(x, y, CAST.look.reach)) {
      pushFloorLight(frame, x, y, CAST.look);
      casts += 1;
    }
  }
}

/** The lights the conduits have thrown on the ground so far this frame. */
let casts = 0;

const tail = ribbonKnot();
const heart = ribbonKnot();
const tip = ribbonKnot();

/** Light in the pipe with its head at (x, y), going (ux, uy), lying `length` back along it. */
function emitPipeLight(
  frame: SceneFrame,
  x: number,
  y: number,
  ux: number,
  uy: number,
  length: number,
  halfWidth: number,
  alpha: number,
  heat: number,
  color: Readonly<Rgb>
): void {
  for (const [knot, back, wide] of [
    [tail, length, 0.4],
    [heart, length * 0.25, 1],
    [tip, 0, 0.3],
  ] as const) {
    knot.x = x - ux * back;
    knot.y = y - uy * back;
    knot.nx = -uy;
    knot.ny = ux;
    knot.halfWidth = halfWidth * wide;
    knot.alpha = knot === heart ? alpha : 0;
    knot.heat = knot === heart ? heat : 0;
    [knot.r, knot.g, knot.b] = color;
  }
  pushRibbonSegment(frame, tail, heart);
  pushRibbonSegment(frame, heart, tip);
}

function hearthRadiusAt(point: Position): number {
  if (point.x === TOWN_HEARTH.position.x && point.y === TOWN_HEARTH.position.y) {
    return TOWN_HEARTH.radius;
  }
  for (const lot of CIVIC_LOTS) {
    if (lot.position.x === point.x && lot.position.y === point.y) {
      return lot.radius;
    }
  }
  return 0;
}

function segmentNear(center: Position, a: Position, b: Position, reach: number): boolean {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lengthSquared = abx * abx + aby * aby;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((center.x - a.x) * abx + (center.y - a.y) * aby) / lengthSquared));
  const dx = center.x - (a.x + abx * t);
  const dy = center.y - (a.y + aby * t);
  return dx * dx + dy * dy <= reach * reach;
}

/** A furnace's own run to the next hearth, with embers riding it. */
function emitRun(
  frame: SceneFrame,
  points: readonly Position[],
  nowMs: number,
  center: Position,
  reach: number
): void {
  const last = points.length - 1;
  let travelled = 0;
  for (let i = 1; i <= last; i++) {
    const a = points[i - 1] as Position;
    const b = points[i] as Position;
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    const startTravel = travelled;
    travelled += span;
    if (!segmentNear(center, a, b, reach)) {
      continue;
    }
    const trimA = i === 1 ? hearthRadiusAt(a) : 0;
    const trimB = i === last ? hearthRadiusAt(b) : 0;
    emitPipe(frame, a, b, trimA, trimB);
    // Embers march from the furnace toward Town Square along the whole run.
    const { spacing } = EMBER;
    const phase = ((nowMs / 1000) * spacing * EMBER.speed) % spacing;
    const first = Math.ceil((startTravel + trimA + EMBER.length - phase) / spacing);
    for (let k = first; k * spacing + phase <= travelled - trimB; k++) {
      const t = (k * spacing + phase - startTravel) / span;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      if (frame.isVisible(x, y, EMBER.length) && !underTownSquare(x, y)) {
        const color = k % 2 === 0 ? EMBER_A : EMBER_B;
        const [ux, uy] = [(b.x - a.x) / span, (b.y - a.y) / span];
        const { length, halfWidth, alpha, heat } = EMBER;
        emitPipeLight(frame, x, y, ux, uy, length, halfWidth, alpha, heat, color);
      }
    }
  }
}

const frontierSegments = new Set<string>();

/** Lit furnaces' pipelines back to Town Square, plus any delivery light racing along one. */
export function emitConduits(
  frame: SceneFrame,
  center: Position,
  reach: number,
  nowMs: number
): void {
  casts = 0;
  for (const lot of CIVIC_LOTS) {
    if (!worldFurnaces.isLit(lot.id)) {
      continue;
    }
    const hop = pipeHopToParent(lot.id);
    if (hop.length >= 2) {
      emitRun(frame, hop, nowMs, center, reach);
    }
  }
  // Frontier routes span tens of thousands of units and share their trunk: only
  // segments near the view emit, each shared segment once.
  frontierSegments.clear();
  for (const site of worldFurnaces.frontierHearths()) {
    const route = pipeToTownSquare(site.id);
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1] as Position;
      const b = route[i] as Position;
      if (!segmentNear(center, a, b, reach)) {
        continue;
      }
      const key =
        a.x < b.x || (a.x === b.x && a.y < b.y)
          ? `${a.x},${a.y}:${b.x},${b.y}`
          : `${b.x},${b.y}:${a.x},${a.y}`;
      if (frontierSegments.has(key)) {
        continue;
      }
      frontierSegments.add(key);
      emitPipe(frame, a, b, i === 1 ? site.radius : hearthRadiusAt(a), hearthRadiusAt(b));
    }
  }
  emitDeliveries(frame, center, reach, nowMs);
}

/**
 * A delivery lights its whole run back to Town Square; like the pipe it stops at every hearth rim it
 * passes, and its head hides inside one.
 */
function emitDeliveries(frame: SceneFrame, center: Position, reach: number, nowMs: number): void {
  for (const pulse of activeFurnacePipePulses(nowMs)) {
    const lit = furnacePipeFrame(pulse, nowMs);
    if (!lit) {
      continue;
    }
    let ahead: readonly [ux: number, uy: number] = [1, 0];
    let nearest = Number.POSITIVE_INFINITY;
    for (let i = 1; i < pulse.points.length; i++) {
      const a = pulse.points[i - 1] as Position;
      const b = pulse.points[i] as Position;
      const span = Math.hypot(b.x - a.x, b.y - a.y);
      const [trimA, trimB] = [hearthRadiusAt(a), hearthRadiusAt(b)];
      if (span <= trimA + trimB || !segmentNear(center, a, b, reach)) {
        continue;
      }
      const [ux, uy] = [(b.x - a.x) / span, (b.y - a.y) / span];
      const off = Math.abs((lit.head.x - a.x) * uy - (lit.head.y - a.y) * ux);
      const at = (lit.head.x - a.x) * ux + (lit.head.y - a.y) * uy;
      if (off < nearest && at >= -1 && at <= span + 1) {
        nearest = off;
        ahead = [ux, uy];
      }
      emitGlowing(frame, a, ux, uy, trimA, span - trimB, lit.alpha);
    }
    if (
      frame.isVisible(lit.head.x, lit.head.y, PULSE.head) &&
      !insideHearth(lit.head, pulse.points) &&
      !underTownSquare(lit.head.x, lit.head.y)
    ) {
      const [ux, uy] = ahead;
      const { head, headHalfWidth } = PULSE;
      emitPipeLight(
        frame,
        lit.head.x,
        lit.head.y,
        ux,
        uy,
        head,
        headHalfWidth,
        lit.alpha,
        1,
        EMBER_A
      );
    }
  }
}

/** The whole of a straight run burning while a delivery goes through it, but for what lies under Town Square. */
function emitGlowing(
  frame: SceneFrame,
  a: Position,
  ux: number,
  uy: number,
  from: number,
  to: number,
  strength: number
): void {
  const pieces = Math.ceil((to - from) / CONDUIT.length);
  let [back, front] = [tail, tip];
  let shown = false;
  for (let n = 0; n <= pieces; n++) {
    const at = from + ((to - from) * n) / pieces;
    front.x = a.x + ux * at;
    front.y = a.y + uy * at;
    front.nx = -uy;
    front.ny = ux;
    front.halfWidth = PULSE.halfWidth;
    front.alpha = PULSE.alpha * strength;
    front.heat = PULSE.heat;
    [front.r, front.g, front.b] = EMBER_A;
    const seen =
      frame.isVisible(front.x, front.y, CONDUIT.length) && !underTownSquare(front.x, front.y);
    if (seen && shown) {
      pushRibbonSegment(frame, back, front);
    }
    shown = seen;
    [back, front] = [front, back];
  }
}

function insideHearth(point: Position, run: readonly Position[]): boolean {
  for (const stop of run) {
    const radius = hearthRadiusAt(stop);
    if (radius > 0 && Math.hypot(point.x - stop.x, point.y - stop.y) < radius) {
      return true;
    }
  }
  return false;
}
