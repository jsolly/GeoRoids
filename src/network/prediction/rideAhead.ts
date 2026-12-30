import { type RideCourse, rideCourse, rideEngine } from '../../../shared/rideWave';
import { hullRadiusForKit } from '../../../shared/shipKits';
import type { ContourLockState, Position, Velocity } from '../../../shared-types';
import type { Ship } from '../../entities/ship/Ship';
import type { RideEnd } from '../../entities/ship/shipCombatNetwork';
import { rockInTheWay, strikesAt } from './beltAhead';
import type { CrewHull, RockMotion } from './rockMotion';

/** How far a pilot looks down a rail, in frames of the ride: five seconds. */
const LOOK_AHEAD_FRAMES = 300;

/**
 * The frame a crewmate riding `rail` strikes this hull on `course`, or null when they pass clear.
 * They ride on from where they stood `ago` frames before this ride begins.
 */
function crewStrikes(
  course: RideCourse,
  crew: CrewHull,
  rail: ContourLockState,
  ago: number,
  reach: number
): number | null {
  const { ticks, places } = course;
  const theirs = rideCourse(rail, crew, rideEngine(crew, !crew.thrusting), ago + LOOK_AHEAD_FRAMES);
  let from = placeOn(theirs, ago);
  for (let i = 0; i + 1 < places.length; i++) {
    const here = places[i];
    const there = places[i + 1];
    const tick = ticks[i] ?? 0;
    const taken = (ticks[i + 1] ?? 0) - tick;
    const to = placeOn(theirs, ago + tick + taken);
    if (!here || !there || !from || !to) {
      break;
    }
    const at = strikesAt(
      from.x - here.x,
      from.y - here.y,
      to.x - from.x - (there.x - here.x),
      to.y - from.y - (there.y - here.y),
      reach
    );
    if (at !== null) {
      return tick + at * taken;
    }
    from = to;
  }
  return null;
}

/** Where `course` has its hull on `tick`, or null once it has run out. */
function placeOn({ ticks, places }: RideCourse, tick: number): Position | null {
  const next = ticks.findIndex((at) => at >= tick);
  const to = places[next];
  const from = places[next - 1] ?? to;
  if (!from || !to) {
    return null;
  }
  const began = ticks[next - 1] ?? 0;
  const part = next > 0 ? (tick - began) / ((ticks[next] ?? 0) - began) : 0;
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
}

/** How far along `course` the hull has come by `frame` of it. */
function flownBy({ ticks, places }: RideCourse, frame: number): number {
  let distance = 0;
  for (let i = 0; i + 1 < places.length && (ticks[i] ?? 0) < frame; i++) {
    const here = places[i];
    const there = places[i + 1];
    const from = ticks[i] ?? 0;
    const to = ticks[i + 1] ?? 0;
    if (here && there) {
      const part = Math.min(1, (frame - from) / (to - from));
      distance += part * Math.hypot(there.x - here.x, there.y - here.y);
    }
  }
  return distance;
}

/**
 * Where a ride of `rail` ends if its pilot never steers: the ride is flown ahead from `pose`, `after`
 * frames from now, with the rail's own guidance and the engine the ship has, a held brake included,
 * against every rock where the belt will have it by then (`rockInTheWay`), and every crewmate on a
 * rail where their own ride will. Rocks the hull will shoulder aside, or that will be clear of the
 * line, end nothing. Null while the ride runs on as far as a pilot looks. A ride yet to begin is
 * judged with the brake let go, whatever is held: a press must not catch a line that a rock closes
 * the moment it is.
 */
export function rideAhead(
  ship: Ship,
  rail: ContourLockState,
  pose: { position: Position; velocity: Velocity },
  after: number,
  rocks: RockMotion
): RideEnd | null {
  const next = rocks.nextBeat(after);
  const engine = rideEngine(ship, ship.contourLocked && !ship.thrusting);
  const course = rideCourse(rail, pose, engine, LOOK_AHEAD_FRAMES, next.wait);
  const struck = rockInTheWay(ship, course, next, after, rocks);
  const runsOut = course.runsOut ? (course.ticks.at(-1) ?? 0) : Number.POSITIVE_INFINITY;
  let frames = struck?.tick ?? runsOut;
  let blocker: RideEnd['blocker'] = struck?.roid ?? null;
  const { hulls, ago } = rocks.crew();
  for (const crew of hulls) {
    const theirs = crew.immune ? null : crew.contourLock;
    const at =
      theirs &&
      crewStrikes(course, crew, theirs, ago + after, hullRadiusForKit(ship.kitId) + crew.r);
    if (typeof at === 'number' && at < frames) {
      frames = at;
      blocker = crew;
    }
  }
  return Number.isFinite(frames) ? { frames, distance: flownBy(course, frames), blocker } : null;
}
