import { contourRailVelocity } from '../../../shared/contourLock';
import { asteroidBodyInto, emptyContactBody, shipBodyInto } from '../../../shared/physics/body';
import { hullShoulders, rockIsAnchored, rockTakesRam } from '../../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../../shared/shipKits';
import type { ContourLockState, Position, Velocity } from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';
import type { Ship } from '../../entities/ship/Ship';
import type { RideEnd } from '../../entities/ship/shipCombatNetwork';
import type { RockMotion } from './rockMotion';

/**
 * How far a pilot looks down a rail: `frames` of the ride, five seconds. The first `join` are flown
 * one by one, as the hull is drawn in to its line and comes up to speed; from there on the ride goes
 * `stride` frames at a time, each in `substeps`.
 */
const RIDE_AHEAD = { frames: 300, join: 24, stride: 4, substeps: 2 } as const;

/** A rock that would end the ride, relative to where the ride begins. */
interface Hazard {
  readonly roid: Roid;
  /** Where it stands, and its drift a frame. */
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  /** How near the hull it touches. */
  readonly reach: number;
}

const hull = emptyContactBody();
const rock = emptyContactBody();
const STILL = { x: 0, y: 0 };

/**
 * The rocks too heavy to shoulder that could be in the way of a ride from `position`, where each
 * will be when it begins `after` frames from now.
 */
function hazardsNear(
  ship: Ship,
  position: Position,
  after: number,
  reach: number,
  rocks: RockMotion
): Hazard[] {
  const radius = hullRadiusForKit(ship.kitId);
  shipBodyInto(hull, { position, velocity: STILL, loadout: ship.loadout }, ship.kitId, radius);
  const hazards: Hazard[] = [];
  for (const { roid, body, ago } of rocks.courses()) {
    const { x: vx, y: vy } = body.velocity;
    const x = body.position.x + vx * (ago + after);
    const y = body.position.y + vy * (ago + after);
    const touching = radius + roid.r;
    const drift = Math.hypot(vx, vy) * RIDE_AHEAD.frames;
    if (
      Math.hypot(x - position.x, y - position.y) >= reach + drift + touching ||
      !rockTakesRam(ship, roid)
    ) {
      continue;
    }
    const { velocity, angularVelocity } = body;
    asteroidBodyInto(
      rock,
      {
        position: body.position,
        velocity,
        angularVelocity,
        size: roid.r,
        ...(roid.material === undefined ? {} : { material: roid.material }),
      },
      rockIsAnchored(roid)
    );
    if (!hullShoulders(hull, rock)) {
      hazards.push({ roid, x, y, vx, vy, reach: touching });
    }
  }
  return hazards;
}

/**
 * How far into a stride a rock strikes the hull, 0..1, or null when it does not. It goes from (x, y)
 * by (dx, dy) as the hull sees it. A rock already touching the hull strikes only while it closes, as
 * a contact does (`contactStrikes`).
 */
function strikesAt(x: number, y: number, dx: number, dy: number, reach: number): number | null {
  const closing = x * dx + y * dy;
  const outside = x * x + y * y - reach * reach;
  if (closing >= 0) {
    return null;
  }
  if (outside <= 0) {
    return 0;
  }
  const travel = dx * dx + dy * dy;
  const root = closing * closing - travel * outside;
  if (root < 0) {
    return null;
  }
  const at = (-closing - Math.sqrt(root)) / travel;
  return at <= 1 ? at : null;
}

/**
 * Where a ride of `rail` ends if its pilot never steers: the ride is flown ahead from `pose`, `after`
 * frames from now, with the rail's own guidance and the ship's own engine, against every rock where
 * its drift will have it by then. Rocks the hull will shoulder aside, or that will have drifted clear,
 * end nothing. Null while the ride runs on past `RIDE_AHEAD`.
 */
export function rideAhead(
  ship: Ship,
  rail: ContourLockState,
  pose: { position: Position; velocity: Velocity },
  after: number,
  rocks: RockMotion
): RideEnd | null {
  const { frames, join, stride, substeps } = RIDE_AHEAD;
  const cruise = ship.rideSpeed;
  const hazards = hazardsNear(ship, pose.position, after, cruise * frames, rocks);
  let { position, velocity } = pose;
  let distance = 0;
  for (let frame = 0; frame < frames; ) {
    const taken = frame < join ? 1 : stride;
    const speed = Math.hypot(velocity.x, velocity.y);
    const step =
      taken === 1
        ? ship.railStep(rail, { position, velocity })
        : contourRailVelocity(position, rail, speed * taken, substeps);
    if (!step) {
      return { frames: frame, distance, rock: null };
    }
    const length = Math.hypot(step.x, step.y);
    let first = 1;
    let struck: Roid | null = null;
    for (const { roid, x, y, vx, vy, reach } of hazards) {
      const at = strikesAt(
        x + vx * frame - position.x,
        y + vy * frame - position.y,
        vx * taken - step.x,
        vy * taken - step.y,
        reach
      );
      if (
        at !== null &&
        (struck === null || at < first) &&
        rocks.isThere(roid, Math.ceil(after + frame))
      ) {
        first = at;
        struck = roid;
      }
    }
    if (struck) {
      return { frames: frame + first * taken, distance: distance + first * length, rock: struck };
    }
    distance += length;
    position = { x: position.x + step.x, y: position.y + step.y };
    velocity = { x: step.x / taken, y: step.y / taken };
    frame += taken;
  }
  return null;
}
