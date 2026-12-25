import type {
  AsteroidBoost,
  AsteroidMaterial,
  Position,
  ShipKitId,
  Velocity,
} from '../../shared-types';
import { ROID } from '../constants/gameplay';
import type { ShipLoadout } from '../loadout';
import { loadoutMass } from '../loadoutStats';

/**
 * How each mineral answers a contact. Density is mass per square unit of hit
 * radius, so a rock's mass is `density × size²`: heavy metal shoves light ice,
 * crystal rings off what it hits, and rubble soaks a blow and grips.
 */
export const MATERIAL_BODIES: Record<
  AsteroidMaterial,
  { density: number; restitution: number; friction: number }
> = {
  ice: { density: 0.8, restitution: 0.35, friction: 0.08 },
  rubble: { density: 1, restitution: 0.15, friction: 0.5 },
  crystal: { density: 1.2, restitution: 0.55, friction: 0.15 },
  metal: { density: 1.7, restitution: 0.4, friction: 0.3 },
};

/** A row older than materials answers as rubble. */
const UNNAMED_MATERIAL: AsteroidMaterial = 'rubble';

/**
 * How a ship hull answers a contact. Mass comes from the kit
 * (`shared/shipKits.ts`); ships keep their heading under the pilot's hands,
 * so a contact never spins one (zero inverse inertia).
 */
const HULL_RESPONSE = { restitution: 0.25, friction: 0.25 } as const;

/** Units follow the belt: positions in px, velocities in px and spin in rad per 60 Hz tick. */
export const PHYSICS = {
  /**
   * Space keeps a body's drift. Only speed above the belt's fastest natural
   * drift bleeds off, by this fraction per tick, so an undisturbed belt never
   * slows while a hard knock settles back to cruising rock.
   */
  DRIFT_CEILING: ROID.SERVER_VELOCITY_MAX,
  LINEAR_DRAG: 0.015,
  /** The same rule for spin, above the fastest a deposit is born turning. */
  SPIN_CEILING: ROID.SPIN_MAX * ROID.SMALL_ROCK_SPIN,
  ANGULAR_DRAG: 0.03,
  /** Overlap a resting contact keeps, so stacked rocks do not jitter. */
  POSITION_SLOP: 0.25,
  /** Closing speeds below this settle instead of bouncing. */
  REST_SPEED: 0.05,
  /**
   * Frames a body stays awake after its last touch. Sleeping rocks still
   * drift in the belt pass; they only skip pair tests until something wakes
   * them.
   */
  SLEEP_FRAMES: 90,
  /** Rocks within this reach of a hull are kept awake so every visible pair collides. */
  WAKE_RADIUS: 1_000,
  /** How often the hull wake refreshes; well inside `SLEEP_FRAMES`. */
  WAKE_REFRESH_FRAMES: 15,
  /**
   * How far past its own circle an awake rock looks for neighbours. The free
   * gap it finds, up to this, lets it skip searching until drift could have
   * closed that gap (`shared/physics/activeBodies.ts`).
   */
  SCAN_MARGIN: 64,
} as const;

/**
 * Position correction for one kind of pair. Rocks share overlap over a few
 * ticks, capped, so a deep spawn-time overlap eases apart instead of
 * exploding; a hull the server flies is pushed clear at once. A hull its
 * browser flies eases out instead and moves alone (`FLOWN_HULL_SEPARATION`
 * in `shipContact.ts`): a corrected rock never throws the ship, and the
 * rock keeps the place the server, which never pushes it for that hull,
 * will also give it.
 */
export interface Separation {
  fraction: number;
  maxPush: number;
  /** `both` splits the push by inverse mass; `first` moves only the first body. */
  moves: 'both' | 'first';
}

export const ROCK_SEPARATION: Separation = { fraction: 0.6, maxPush: 4, moves: 'both' };
export const HULL_SEPARATION: Separation = {
  fraction: 1,
  maxPush: Number.POSITIVE_INFINITY,
  moves: 'both',
};

/**
 * One circle body as the contact solver sees it. Position and velocity are
 * the live row objects, so the solver writes straight through; spin is a
 * number, so the caller copies it back.
 */
export interface ContactBody {
  position: Position;
  velocity: Velocity;
  spin: number;
  radius: number;
  invMass: number;
  invInertia: number;
  restitution: number;
  friction: number;
}

export function emptyContactBody(): ContactBody {
  return {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    spin: 0,
    radius: 0,
    invMass: 0,
    invInertia: 0,
    restitution: 0,
    friction: 0,
  };
}

function asteroidMass(rock: { size: number; material?: AsteroidMaterial }): number {
  return MATERIAL_BODIES[rock.material ?? UNNAMED_MATERIAL].density * rock.size * rock.size;
}

/** Fill `out` from a rock row. An anchored rock (a pinball bumper) is immovable. */
export function asteroidBodyInto(
  out: ContactBody,
  rock: {
    position: Position;
    velocity: Velocity;
    angularVelocity: number;
    size: number;
    material?: AsteroidMaterial;
  },
  anchored = false
): ContactBody {
  const response = MATERIAL_BODIES[rock.material ?? UNNAMED_MATERIAL];
  const mass = asteroidMass(rock);
  out.position = rock.position;
  out.velocity = rock.velocity;
  out.spin = rock.angularVelocity;
  out.radius = rock.size;
  // A solid disc: I = m r² / 2.
  out.invMass = anchored ? 0 : 1 / mass;
  out.invInertia = anchored ? 0 : 2 / (mass * rock.size * rock.size);
  out.restitution = response.restitution;
  out.friction = response.friction;
  return out;
}

/** Fill `out` from a ship hull of `radius`. */
export function shipBodyInto(
  out: ContactBody,
  ship: { position: Position; velocity: Velocity; loadout?: ShipLoadout | undefined },
  kitId: ShipKitId,
  radius: number
): ContactBody {
  out.position = ship.position;
  out.velocity = ship.velocity;
  out.spin = 0;
  out.radius = radius;
  out.invMass = 1 / loadoutMass({ kitId, loadout: ship.loadout });
  out.invInertia = 0;
  out.restitution = HULL_RESPONSE.restitution;
  out.friction = HULL_RESPONSE.friction;
  return out;
}

/**
 * Bleed speed and spin above the belt's natural ceilings. Both sides run it
 * on every rock every tick, beside the drift step, so a knocked rock slows
 * the same way in prediction and in the authoritative world. A burning rock
 * flies under its own thrust (`shared/asteroidBoost.ts` caps that speed), so
 * it sheds nothing. Returns the square of the speed the body had coming into
 * the tick (px per tick, how far it just moved), so a pass over the belt can
 * keep the fastest without a square root per rock.
 */
export function shedExcessMotion(body: {
  velocity: Velocity;
  angularVelocity: number;
  boost?: AsteroidBoost | null;
}): number {
  const { x, y } = body.velocity;
  const speedSq = x * x + y * y;
  if (body.boost?.phase === 'burning') {
    return speedSq;
  }
  if (speedSq > PHYSICS.DRIFT_CEILING * PHYSICS.DRIFT_CEILING) {
    const speed = Math.sqrt(speedSq);
    const next = Math.max(PHYSICS.DRIFT_CEILING, speed * (1 - PHYSICS.LINEAR_DRAG));
    const scale = next / speed;
    body.velocity.x *= scale;
    body.velocity.y *= scale;
  }
  const spin = Math.abs(body.angularVelocity);
  if (spin > PHYSICS.SPIN_CEILING) {
    const next = Math.max(PHYSICS.SPIN_CEILING, spin * (1 - PHYSICS.ANGULAR_DRAG));
    body.angularVelocity = Math.sign(body.angularVelocity) * next;
  }
  return speedSq;
}

/**
 * How far past a ceiling a value counts as on it when drag is undone: more
 * than rounding, or a snapshot's four decimals (`shared/snapshotPrecision.ts`),
 * leaves on a body that has settled there.
 */
const SETTLED_MARGIN = 1.0002;
const SETTLED_SPEED_SQ = (PHYSICS.DRIFT_CEILING * SETTLED_MARGIN) ** 2;

/**
 * Whether the tick a body came into at the squared speed `cameAtSq`
 * (`shedExcessMotion`) is the one that brought it down to its drift ceiling.
 */
export function justSettled(body: { velocity: Velocity }, cameAtSq: number): boolean {
  if (cameAtSq <= SETTLED_SPEED_SQ) {
    return false;
  }
  const { x, y } = body.velocity;
  return x * x + y * y <= SETTLED_SPEED_SQ;
}

/**
 * Undo one tick of `shedExcessMotion`: the speed and spin the body had coming
 * into it. A body that has settled at a ceiling, or is under it, is taken to
 * have shed nothing, since what it shed on the way down cannot be told.
 */
export function regainExcessMotion(body: { velocity: Velocity; angularVelocity: number }): void {
  const speed = Math.hypot(body.velocity.x, body.velocity.y);
  if (speed * speed > SETTLED_SPEED_SQ) {
    body.velocity.x /= 1 - PHYSICS.LINEAR_DRAG;
    body.velocity.y /= 1 - PHYSICS.LINEAR_DRAG;
  }
  if (Math.abs(body.angularVelocity) > PHYSICS.SPIN_CEILING * SETTLED_MARGIN) {
    body.angularVelocity /= 1 - PHYSICS.ANGULAR_DRAG;
  }
}

/** Whether `body` is within both of the belt's ceilings: drag leaves it alone, and undoing drag does too. */
export function coasts(body: { velocity: Velocity; angularVelocity: number }): boolean {
  return (
    Math.hypot(body.velocity.x, body.velocity.y) <= PHYSICS.DRIFT_CEILING &&
    Math.abs(body.angularVelocity) <= PHYSICS.SPIN_CEILING
  );
}

/** How far a body moving at `speed` now came in the last `ticks` ticks at most, above the ceiling all the way. */
export function fastestTravel(speed: number, ticks: number): number {
  return (speed * ((1 - PHYSICS.LINEAR_DRAG) ** -ticks - 1)) / PHYSICS.LINEAR_DRAG;
}
