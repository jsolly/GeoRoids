import type {
  AsteroidMaterial,
  ImpactBodyKind,
  ImpactEvent,
  MeteorState,
} from '../../shared-types';
import { DAMAGE } from '../constants/gameplay';
import { METEOR } from '../meteors';
import type { ContactResult } from './contact';

/**
 * What a blow does, read from the speed change each body felt (`ContactResult`
 * `deltaA`/`deltaB`, in px per tick). The same impulse moves a light body
 * further than a heavy one, so a Hauler shoulders aside the rock that cracks a
 * Scout's hull, and a small rock shatters where a big one only tumbles.
 */
export const IMPACT = {
  /** A hull shrugs off blows gentler than this. */
  HULL_HARM: 0.9,
  /** Past this a blow crushes: double damage. */
  HULL_CRUSH: 2.4,
  /** A rammed rock shatters when the blow changes its speed by this much. */
  ROCK_BREAK: { ice: 0.45, rubble: 0.6, crystal: 0.5, metal: 1.1 } satisfies Record<
    AsteroidMaterial,
    number
  >,
  /** What a rail rider's hull feels of a blow it shoulders aside, as a share of `hullImpactDamage`. */
  SHOULDER_HARM: 0.5,
  /**
   * A rock knocked aside from a rail is turned, not crushed, and the nearer its mass comes to the
   * hull's the more of the blow it rides out: it shatters at `ROCK_BREAK` times this times its share
   * of the hull's mass, and never sooner than at `ROCK_BREAK`.
   */
  SHOULDER_GIVE: 12,
  /**
   * Towed cargo smashes, with what it hits, when the blow carries this much
   * impulse (mass·px per tick, the masses of `body.ts`): a rock flung on its
   * cable shatters, a nudge only bounces. Two rubble rocks of size 25 meeting
   * at about 0.7 px per tick land it; a heavier rock needs less speed.
   */
  CARGO_SMASH_IMPULSE: 300,
  /** Contacts gentler than this send no impact event: resting rocks stay silent. */
  EVENT_SPEED: 0.15,
  /** Impact events held between broadcasts; the strongest are kept. */
  EVENT_BACKLOG: 48,
} as const;

/** Hull damage for a blow that changed the ship's speed by `speedChange`. */
export function hullImpactDamage(speedChange: number): number {
  if (speedChange < IMPACT.HULL_HARM) {
    return 0;
  }
  return speedChange < IMPACT.HULL_CRUSH
    ? DAMAGE.ASTEROID_COLLISION
    : DAMAGE.ASTEROID_COLLISION * 2;
}

/** Whether a rammed rock shatters. Colossal rocks survive any ram (`destroyFromCollision`). */
export function rockBreaksOnImpact(
  rock: { material?: AsteroidMaterial },
  speedChange: number
): boolean {
  return speedChange >= IMPACT.ROCK_BREAK[rock.material ?? 'rubble'];
}

/** Hull damage for a blow a rail rider shouldered aside (`hullShoulders`). */
export function shoulderedDamage(speedChange: number): number {
  return hullImpactDamage(speedChange) * IMPACT.SHOULDER_HARM;
}

/** Whether a rock a rail rider shouldered aside shatters, when it weighs `share` of the hull. */
export function shoulderedRockBreaks(
  rock: { material?: AsteroidMaterial },
  speedChange: number,
  share: number
): boolean {
  return rockBreaksOnImpact(rock, speedChange / Math.max(1, IMPACT.SHOULDER_GIVE * share));
}

/** The event a resolved contact reports, or undefined when it is too gentle to see. */
export function impactEvent(
  contact: ContactResult,
  first: ImpactBodyKind,
  second: ImpactBodyKind,
  smash = false
): ImpactEvent | undefined {
  const speed = Math.max(contact.deltaA, contact.deltaB);
  if (speed < IMPACT.EVENT_SPEED && !smash) {
    return undefined;
  }
  return {
    position: { x: contact.pointX, y: contact.pointY },
    normal: { x: contact.normalX, y: contact.normalY },
    impulse: contact.impulse,
    speed,
    kinds: [first, second],
    ...(smash ? { smash: true as const } : {}),
  };
}

/** The event a meteor reports when it bursts on a hull; its own speed is what it is worth. */
export function meteorImpact(meteor: Pick<MeteorState, 'position' | 'velocity'>): ImpactEvent {
  const speed = Math.hypot(meteor.velocity.x, meteor.velocity.y);
  const x = meteor.velocity.x / speed;
  const y = meteor.velocity.y / speed;
  return {
    position: {
      x: meteor.position.x + x * METEOR.radius,
      y: meteor.position.y + y * METEOR.radius,
    },
    normal: { x: -x, y: -y },
    impulse: 0,
    speed,
    kinds: ['ship', 'rock'],
    meteor: true,
  };
}

const IMPACT_BODY_KINDS: readonly string[] = ['rock', 'cargo', 'ship'] satisfies ImpactBodyKind[];

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function finitePoint(value: unknown): value is { x: number; y: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'x' in value &&
    'y' in value &&
    finiteNumber(value.x) &&
    finiteNumber(value.y)
  );
}

function readImpact(value: unknown): ImpactEvent | undefined {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('position' in value) ||
    !('normal' in value) ||
    !('impulse' in value) ||
    !('speed' in value) ||
    !('kinds' in value) ||
    !finitePoint(value.position) ||
    !finitePoint(value.normal) ||
    !finiteNumber(value.impulse) ||
    !finiteNumber(value.speed) ||
    !Array.isArray(value.kinds) ||
    value.kinds.length !== 2 ||
    ('smash' in value && value.smash !== true) ||
    ('meteor' in value && value.meteor !== true)
  ) {
    return undefined;
  }
  const [first, second]: unknown[] = value.kinds;
  if (
    typeof first !== 'string' ||
    typeof second !== 'string' ||
    !IMPACT_BODY_KINDS.includes(first) ||
    !IMPACT_BODY_KINDS.includes(second)
  ) {
    return undefined;
  }
  return {
    position: { x: value.position.x, y: value.position.y },
    normal: { x: value.normal.x, y: value.normal.y },
    impulse: value.impulse,
    speed: value.speed,
    kinds: [first as ImpactBodyKind, second as ImpactBodyKind],
    ...('smash' in value ? { smash: true as const } : {}),
    ...('meteor' in value ? { meteor: true as const } : {}),
  };
}

/** Validate an `impacts` message body; undefined when any entry is malformed. */
export function readImpacts(data: unknown): ImpactEvent[] | undefined {
  if (
    typeof data !== 'object' ||
    data === null ||
    !('impacts' in data) ||
    !Array.isArray(data.impacts)
  ) {
    return undefined;
  }
  const impacts: ImpactEvent[] = [];
  for (const entry of data.impacts as unknown[]) {
    const impact = readImpact(entry);
    if (!impact) {
      return undefined;
    }
    impacts.push(impact);
  }
  return impacts;
}
