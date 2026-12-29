import type { Position, Velocity } from '../shared-types';
import {
  ASTEROID_INTERACTIONS,
  advanceReflectionEnergy,
  segmentCircleContact,
} from './asteroidPhenomena';
import {
  type DriftingAsteroid,
  findDriftingAsteroidImpact,
  isMirrorRock,
  reflectOffMoving,
} from './asteroidReflection';
import { laserDamagesShips } from './combat';
import { LASER } from './constants/gameplay';
import { findLaserSurfaceImpact } from './laserSurface';

/** How far from a hull's centre its guns' muzzle stands, in hull radii. */
export const MUZZLE_REACH = 4 / 3;
/** How far past the face it bounced off a bolt sets out again, in px. */
const CLEAR_OF_FACE = 1e-5;
const STANDING: Velocity = { x: 0, y: 0 };

/**
 * The age, in ticks, at which a bolt flying at `velocity` is spent: it has crossed its reach, or
 * outlived the guard that ends a shot its ship's own motion left all but standing still. A bounce
 * turns a bolt and never changes its speed, so one velocity tells its whole life, to the server
 * that ends it and to every browser that draws it.
 */
export function boltLifeTicks(velocity: Velocity): number {
  const speed = Math.hypot(velocity.x, velocity.y);
  return Math.min(
    Math.ceil(LASER.MAX_TRAVEL_DISTANCE / speed),
    ASTEROID_INTERACTIONS.maxLaserFrames + 1
  );
}

/** What of a bolt its flight turns: `flyBolt` writes it where the flight leaves it. */
interface BoltPath {
  readonly position: Position;
  readonly velocity: Velocity;
  bounces: number;
  energy: number;
}

/** Anything but a rock that swallows a bolt: a circle, where it stands during the flight. */
export interface BoltBody {
  readonly id: string;
  readonly position: Position;
  readonly radius: number;
  /** A crew's own hulls and satellites let its straight shots by: only a bounced bolt hits them. */
  readonly ricochetOnly?: true;
}

/** What ended a flight, and where: on a rock, the point of its face as the flight leaves it. */
type BoltStop<Rock, Body> = { readonly at: Position } & (
  | { readonly kind: 'rock'; readonly rock: Rock }
  | { readonly kind: 'body'; readonly body: Body }
  | { readonly kind: 'spent' }
);

function firstBody<Body extends BoltBody>(
  start: Position,
  end: Position,
  bodies: readonly Body[],
  bounces: number
): { body: Body; share: number } | null {
  let first: { body: Body; share: number } | null = null;
  for (const body of bodies) {
    if (body.ricochetOnly && !laserDamagesShips(bounces)) {
      continue;
    }
    const share = segmentCircleContact(start, end, body.position, body.radius);
    if (
      share !== undefined &&
      (!first || share < first.share || (share === first.share && body.id < first.body.id))
    ) {
      first = { body, share };
    }
  }
  return first;
}

/**
 * The first of `rocks` between a hull centred at `hull` and its guns' `muzzle`, which stands out past
 * it: a shot fired there strikes the rock as it leaves the ship, however small. A mirror there is met
 * at the muzzle, by the face the bolt flies at (`flyBolt`).
 */
export function rockBeforeMuzzle<Rock extends DriftingAsteroid>(
  hull: Position,
  hullRadius: number,
  muzzle: Position,
  rocks: readonly Rock[]
): Extract<BoltStop<Rock, never>, { kind: 'rock' }> | null {
  const length = Math.hypot(muzzle.x - hull.x, muzzle.y - hull.y);
  const barrel = (MUZZLE_REACH - 1) * hullRadius;
  const from = { ...hull };
  if (length > barrel) {
    moveAlong(from, muzzle, 1 - barrel / length);
  }
  const plain = rocks.filter((rock) => !isMirrorRock(rock));
  const impact = findDriftingAsteroidImpact(from, muzzle, plain, 0);
  return impact && { kind: 'rock', rock: impact.rock, at: impact.point };
}

/**
 * Fly `bolt` for `ticks`, a tick or a part of one, that end with `rocks` and `bodies` where they
 * stand now. It bounces off mirrors and fixed surfaces, and stops at the first thing on its way
 * that swallows it. The server flies the shots it judges with this and every browser the bolts it
 * draws, so both end a bolt in the same place.
 *
 * `charge` hears of each blow on a mirror rock, with the energy that leaves in the rock.
 */
export function flyBolt<Rock extends DriftingAsteroid, Body extends BoltBody>(
  bolt: BoltPath,
  ticks: number,
  rocks: readonly Rock[],
  bodies: readonly Body[],
  charge?: (rock: Rock, energy: number) => void
): BoltStop<Rock, Body> | null {
  const { position, velocity } = bolt;
  let left = ticks;
  for (;;) {
    const end = { x: position.x + velocity.x * left, y: position.y + velocity.y * left };
    const length = Math.hypot(end.x - position.x, end.y - position.y);
    const surface = findLaserSurfaceImpact(position, end);
    const surfaceShare =
      surface && length > 0 ? surface.distance / length : Number.POSITIVE_INFINITY;
    const struck = firstBody(position, end, bodies, bolt.bounces);
    const impact = findDriftingAsteroidImpact(position, end, rocks, left);
    const rockShare = impact?.share ?? Number.POSITIVE_INFINITY;

    if (struck && struck.share <= rockShare && struck.share < surfaceShare) {
      moveAlong(position, end, struck.share);
      return { kind: 'body', body: struck.body, at: { ...position } };
    }
    if (surface && surfaceShare <= rockShare) {
      place(position, surface.point);
      if (bolt.bounces >= ASTEROID_INTERACTIONS.maxBounces) {
        return { kind: 'spent', at: { ...position } };
      }
      turn(bolt, surface.normal, STANDING);
      left *= 1 - surfaceShare;
      continue;
    }
    if (!impact) {
      place(position, end);
      return null;
    }
    const rock = impact.rock;
    moveAlong(position, end, impact.share);
    if (rock.phenomenon && isMirrorRock(rock)) {
      const blow = advanceReflectionEnergy(
        rock.phenomenon.energy,
        rock.phenomenon.maxEnergy,
        bolt.energy,
        bolt.bounces
      );
      charge?.(rock, blow.asteroidEnergy);
      if (blow.reflects) {
        turn(bolt, impact.normal, rock.velocity);
        bolt.energy = blow.laserEnergy;
        left *= 1 - impact.share;
        continue;
      }
    }
    return { kind: 'rock', rock, at: impact.point };
  }
}

function place(position: Position, at: Position): void {
  position.x = at.x;
  position.y = at.y;
}

function moveAlong(position: Position, end: Position, share: number): void {
  position.x += (end.x - position.x) * share;
  position.y += (end.y - position.y) * share;
}

/** Bounce where the bolt stands, off a face with `normal` moving at `face`, just clear of it. */
function turn(bolt: BoltPath, normal: Position, face: Velocity): void {
  const out = reflectOffMoving(bolt.velocity, normal, face);
  place(bolt.velocity, out);
  const speed = Math.hypot(out.x, out.y) || 1;
  bolt.position.x += (out.x / speed) * CLEAR_OF_FACE;
  bolt.position.y += (out.y / speed) * CLEAR_OF_FACE;
  bolt.bounces += 1;
}
