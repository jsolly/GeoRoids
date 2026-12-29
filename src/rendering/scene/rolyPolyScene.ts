/**
 * Roly-polys in the scene: a lit shell with a head, feelers and legs while one walks, a ridged ball
 * while it is curled. Every motion comes from how far the animal has gone: a leg's foot stays where
 * it was set down while the body passes over it, and a ball turns by exactly the ground it covers.
 */

import { GAME } from '../../../shared/constants/gameplay';
import { ROLY_POLY } from '../../../shared/rolyPoly';
import type { RolyPolyState } from '../../../shared-types';
import { getRolyPolys } from '../../physics/terrain/rolyPolySession';
import { meshAtlas } from './meshes';
import {
  PLATE,
  ROLL_REPEAT,
  ROLY_CURLS,
  ROLY_CURLS_TURNED,
  ROLY_ROLLS,
  type RolyMeshId,
} from './rolyPolyMesh';
import { type LineLook, pushLine, pushMesh, type SceneFrame } from './sceneFrame';
import { hexToRgb } from './shading';

/** Seconds a curl and an uncurl take; a hull that knocks one mid-curl shuts it `knocked` times as fast. */
const CURL = { shut: 0.24, open: 0.4, knocked: 3 } as const;
/**
 * How fast (radians per second) a ball that has stopped runs on, about as fast as it rolled. It goes
 * less than one plate, until its head is under it and it can open.
 */
const RUN_ON = 6.4;
/** How fast (radians per second) a walking body turns onto a new course. */
const TURN = 5;
/** The drawn animal glides between snapshots, closes on the server's within this many seconds, and jumps past `jump` units. */
const GLIDE = { seconds: 0.07, ahead: 4, jump: 60 } as const;

/** Legs down each side, in hit radii: where they stand, how much of each is drawn, how far they step. */
const LEGS = {
  pairs: 7,
  first: 0.56,
  apart: 0.215,
  foot: 0.77,
  length: 0.26,
  /** Half the length of a step, the share of it a foot is down, and how far each pair trails the one ahead. */
  step: 0.1,
  down: 0.62,
  wave: 0.19,
} as const;
/** Ground covered in one full step of a leg, so that a foot that is down never slides. */
const STRIDE = (2 * LEGS.step * ROLY_POLY.radius) / LEGS.down;

const LOOK = {
  identity: hexToRgb('#82C98F'),
  gloss: 0.3,
  albedo: 0.56,
  lift: 0.3,
  // It stands on the floor: rocks and ships pass over it.
  depthBias: -6,
} as const;
const LEG: LineLook = {
  color: hexToRgb('#668F72'),
  halfWidth: 0.62,
  glow: 0,
  alpha: 1,
  occlusion: 1,
};

interface DrawnAnimal {
  x: number;
  y: number;
  /** The way the head points. */
  angle: number;
  /** 0 walking, 1 a closed ball. */
  curl: number;
  /** Radians the ball has rolled forward, within half a `ROLL_REPEAT`. It opens at 0 or at one plate. */
  roll: number;
  /** Ground walked, in strides. */
  strides: number;
  /** The row last drawn from, and when it arrived (ms). */
  row: RolyPolyState;
  rowAt: number;
  frame: number;
}

const drawn = new Map<string, DrawnAnimal>();
let frames = 0;

/** `angle` within half a `whole` of zero. */
function wrapped(angle: number, whole: number): number {
  return angle - whole * Math.round(angle / whole);
}

/** Move the drawn animal on by `seconds`; returns the ground it covered. */
function glide(animal: DrawnAnimal, row: RolyPolyState, nowMs: number, seconds: number): number {
  if (animal.row !== row) {
    animal.row = row;
    animal.rowAt = nowMs;
  }
  const { x: vx, y: vy } = row.velocity;
  const ticks = Math.min(GLIDE.ahead, ((nowMs - animal.rowAt) * GAME.FPS) / 1000);
  const targetX = row.position.x + vx * ticks;
  const targetY = row.position.y + vy * ticks;
  if (Math.hypot(targetX - animal.x, targetY - animal.y) > GLIDE.jump) {
    animal.x = targetX;
    animal.y = targetY;
    return 0;
  }
  const close = 1 - Math.exp(-seconds / GLIDE.seconds);
  const goneX = vx * GAME.FPS * seconds;
  const goneY = vy * GAME.FPS * seconds;
  const dx = goneX + (targetX - animal.x - goneX) * close;
  const dy = goneY + (targetY - animal.y - goneY) * close;
  animal.x += dx;
  animal.y += dy;
  const speed = Math.hypot(vx, vy);
  return speed > 0 ? (dx * vx + dy * vy) / speed : 0;
}

/**
 * Turn the animal onto its course. A closed ball is the same from both ends: it just rolls the other
 * way. One knocked while it closes turns whichever end is nearer, and is on course as it shuts.
 */
function steer(animal: DrawnAnimal, row: RolyPolyState, seconds: number, still: boolean): void {
  const { x, y } = row.velocity;
  if (x === 0 && y === 0) {
    return;
  }
  const course = Math.atan2(y, x);
  const turn = wrapped(course - animal.angle, Math.PI * 2);
  if (animal.curl >= 1 || still) {
    if (Math.abs(turn) > Math.PI / 2) {
      animal.roll = -animal.roll;
    }
    animal.angle = course;
  } else if (row.phase === 'rolling') {
    const shutIn = ((1 - animal.curl) * CURL.shut) / CURL.knocked;
    animal.angle += (wrapped(turn, Math.PI) * seconds) / (seconds + shutIn);
  } else {
    animal.angle += Math.max(-TURN * seconds, Math.min(TURN * seconds, turn));
  }
}

/** The end of the plate the ball is rolling over: 0 or one plate either way. */
function nextLevel(roll: number): number {
  return Math.ceil(roll / PLATE - 1e-9) * PLATE;
}

function bend(animal: DrawnAnimal, phase: RolyPolyState['phase'], seconds: number): void {
  const level = nextLevel(animal.roll);
  if (animal.curl >= 1 && phase !== 'rolling' && animal.roll !== level) {
    animal.roll = Math.min(level, animal.roll + RUN_ON * seconds);
  } else if (phase === 'walking') {
    animal.curl = Math.max(0, animal.curl - seconds / CURL.open);
  } else {
    const pace = phase === 'rolling' ? CURL.knocked : 1;
    animal.curl = Math.min(1, animal.curl + (seconds / CURL.shut) * pace);
  }
}

function advance(
  animal: DrawnAnimal,
  row: RolyPolyState,
  nowMs: number,
  seconds: number,
  still: boolean
): void {
  const gone = glide(animal, row, nowMs, seconds);
  if (still) {
    animal.curl = row.phase === 'walking' ? 0 : 1;
    animal.roll = 0;
    steer(animal, row, seconds, true);
    return;
  }
  bend(animal, row.phase, seconds);
  steer(animal, row, seconds, false);
  if (animal.curl >= 1 && row.phase === 'rolling') {
    animal.roll = wrapped(animal.roll + gone / ROLY_POLY.radius, ROLL_REPEAT);
  } else if (animal.curl === 0) {
    animal.strides = (animal.strides + gone / STRIDE) % 1;
  }
}

/** One thin limb between two points given in the animal's own axes, in hit radii. */
function limb(
  frame: SceneFrame,
  animal: DrawnAnimal,
  ax: number,
  ay: number,
  bx: number,
  by: number
): void {
  const cos = Math.cos(animal.angle) * ROLY_POLY.radius;
  const sin = Math.sin(animal.angle) * ROLY_POLY.radius;
  pushLine(
    frame,
    'floor',
    animal.x + ax * cos - ay * sin,
    animal.y + ax * sin + ay * cos,
    animal.x + bx * cos - by * sin,
    animal.y + bx * sin + by * cos,
    LEG
  );
}

/** Legs and feelers, drawn in under the shell by `out` 1 to 0 as the body curls. */
function emitLimbs(frame: SceneFrame, animal: DrawnAnimal, out: number): void {
  for (let side = -1; side <= 1; side += 2) {
    for (let pair = 0; pair < LEGS.pairs; pair++) {
      const at = LEGS.first - LEGS.apart * pair;
      const through = (animal.strides + pair * LEGS.wave + (side > 0 ? 0.5 : 0)) % 1;
      const swing =
        through < LEGS.down
          ? 1 - (2 * through) / LEGS.down
          : (2 * (through - LEGS.down)) / (1 - LEGS.down) - 1;
      // The outer pairs stand in toward the narrow ends of the body.
      const reach = LEGS.foot - 0.35 * (at + 0.1) ** 2;
      const splay = at * 0.22;
      const root = reach - LEGS.length;
      const foot = at + (splay + swing * LEGS.step) * out;
      limb(frame, animal, at, side * root, foot, side * (root + LEGS.length * out));
    }
    const elbow = 0.86 + 0.17 * out;
    limb(frame, animal, 0.8, side * 0.1, elbow, side * (0.1 + 0.16 * out));
    limb(
      frame,
      animal,
      elbow,
      side * (0.1 + 0.16 * out),
      elbow + 0.15 * out,
      side * (0.1 + 0.2 * out)
    );
  }
}

function emitRolyPoly(frame: SceneFrame, animal: DrawnAnimal): void {
  const { x, y, angle, curl } = animal;
  let id: RolyMeshId;
  if (curl >= 1) {
    const step = Math.round((animal.roll / ROLL_REPEAT) * ROLY_ROLLS.length);
    id = ROLY_ROLLS[(step + ROLY_ROLLS.length) % ROLY_ROLLS.length] ?? 'roly-roll-0';
  } else {
    const eased = curl * curl * (3 - 2 * curl);
    // One that stopped a plate further round opens with its pale and dark plates the other way.
    const curls = animal.roll === 0 ? ROLY_CURLS : ROLY_CURLS_TURNED;
    id = curls[Math.floor(eased * curls.length)] ?? 'roly-curl-0';
    if (eased < 0.5) {
      emitLimbs(frame, animal, 1 - eased * 2);
    }
  }
  pushMesh(frame, meshAtlas().entries[id], x, y, ROLY_POLY.radius, angle, LOOK);
}

/** Emit every roly-poly in view; `still` is a pilot who asked for less motion. */
export function emitRolyPolys(
  frame: SceneFrame,
  nowMs: number,
  dtMs: number,
  still: boolean
): void {
  frames += 1;
  for (const row of getRolyPolys()) {
    let animal = drawn.get(row.id);
    if (!animal) {
      animal = {
        x: row.position.x,
        y: row.position.y,
        angle: Math.atan2(row.velocity.y, row.velocity.x),
        curl: row.phase === 'walking' ? 0 : 1,
        roll: 0,
        strides: 0,
        row,
        rowAt: nowMs,
        frame: frames,
      };
      drawn.set(row.id, animal);
    }
    animal.frame = frames;
    advance(animal, row, nowMs, dtMs / 1000, still);
    if (frame.isVisible(animal.x, animal.y, ROLY_POLY.radius * 2)) {
      emitRolyPoly(frame, animal);
    }
  }
  for (const [id, animal] of drawn) {
    if (animal.frame !== frames) {
      drawn.delete(id);
    }
  }
}
