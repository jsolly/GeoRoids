import type {
  AsteroidBoost,
  ContourLockState,
  Position,
  ShipKitId,
  Velocity,
} from '../shared-types';
import { GAME } from './constants/gameplay';
import { contourDraftMultiplier } from './contourBridge';
import {
  acceleratedContourVelocity,
  brakedContourVelocity,
  CONTOUR_LOCK,
  contourRailVelocity,
} from './contourLock';
import type { FurnaceField } from './furnaceField';
import type { ShipLoadout } from './loadout';
import { loadoutCruise, loadoutThrust } from './loadoutStats';
import { type ContactBody, PHYSICS } from './physics/body';
import { hullRadiusForKit } from './shipKits';

/**
 * The wave a contour rider sends out along its rail. It shoves the loose rocks the ride is about to
 * meet sideways, off the line: once as the ship locks on, then on a beat for as long as it rides,
 * each beat stronger than the last until the wave is at its full weight. A shove is one change of
 * velocity on one tick, so a snapshot carries it once and every page shows it as it shows a ram. The
 * server gives it, on the pose that beat fell on (`server/core/RideWaves.ts`), and the rider's own
 * page works out the same one (`src/network/prediction/rockMotion.ts`).
 */
export const RIDE_WAVE = {
  /** Ticks from one beat to the next: a second. */
  beatTicks: GAME.FPS,
  /**
   * What the wave weighs on each beat, the lock's own first, in the masses of `body.ts`. The last is
   * its full weight. A rock lighter than the wave is swept along with it, and one far heavier barely
   * stirs.
   */
  mass: [1000, 1500, 2000, 2500, 3000],
  /** How fast the wave runs outward from the rail, in px a tick: the belt's own fastest drift. */
  speed: PHYSICS.DRIFT_CEILING,
  /** How far ahead along the ride a beat reaches, in ticks of it. */
  ticks: 160,
  /** Room a shoved rock is given past the hull, in px. */
  room: 6,
} as const;

/**
 * How far a ride is flown ahead. Its first `join` ticks go one by one, as the hull is drawn in to its
 * line and comes up to speed, and so do those a held brake takes to slow it; from there on it goes
 * `stride` ticks at a time, each in `substeps`.
 */
const COURSE = { join: 24, stride: 4, substeps: 2 } as const;

/** What pushes a hull along its rail: the cruise a ride multiplies, and the engine's push. */
export interface RideEngine {
  readonly cruise: number;
  /** Px a tick, each tick. */
  readonly thrust: number;
  /** Whether the pilot holds the brake, so the ride slows to a crawl and stays at one. */
  readonly braked: boolean;
}

/**
 * The engine of a ship as it rides, with the brake held or not: its modules, and for a while the
 * draft a bridge leaves.
 */
export function rideEngine(
  ship: {
    kitId: ShipKitId;
    loadout?: ShipLoadout | undefined;
    contourDraftFrames?: number;
  },
  braked: boolean
): RideEngine {
  return {
    cruise: loadoutCruise(ship) * contourDraftMultiplier(ship.contourDraftFrames),
    thrust: loadoutThrust(ship) / GAME.FPS,
    braked,
  };
}

/** One tick of a ride of `rail` from `place`, at the speed `engine` brings `speed` to. */
export function rideStep(
  place: Position,
  rail: ContourLockState,
  engine: RideEngine,
  speed: number
): Velocity | null {
  return engine.braked
    ? brakedContourVelocity(place, rail, engine.cruise, speed)
    : acceleratedContourVelocity(place, rail, engine.cruise, speed, engine.thrust);
}

/** Where a ride nobody steers will have its hull: `places[i]` on tick `ticks[i]` of it. */
export interface RideCourse {
  readonly ticks: readonly number[];
  readonly places: readonly Position[];
  /** Whether the rail gives out where the course ends. */
  readonly runsOut: boolean;
}

/**
 * The first `ticks` ticks of a ride of `rail` from `pose`, with the rail's own guidance. A beat of
 * the wave due `beatIn` ticks into it, and every one after that, falls on one of its places.
 */
export function rideCourse(
  rail: ContourLockState,
  pose: { position: Position; velocity: Velocity },
  engine: RideEngine,
  ticks: number,
  beatIn = 0
): RideCourse {
  const slowed = Math.ceil(CONTOUR_LOCK.brakeFrames / COURSE.stride) * COURSE.stride;
  const join = (engine.braked ? slowed : COURSE.join) + (beatIn % COURSE.stride);
  const at = [0];
  let place = { x: pose.position.x, y: pose.position.y };
  const places = [place];
  let speed = Math.hypot(pose.velocity.x, pose.velocity.y);
  for (let tick = 0; tick < ticks; ) {
    const taken = tick < join ? 1 : COURSE.stride;
    const step =
      taken === 1
        ? rideStep(place, rail, engine, speed)
        : contourRailVelocity(place, rail, speed * taken, COURSE.substeps);
    if (!step) {
      return { ticks: at, places, runsOut: true };
    }
    speed = Math.hypot(step.x, step.y) / taken;
    place = { x: place.x + step.x, y: place.y + step.y };
    tick += taken;
    at.push(tick);
    places.push(place);
  }
  return { ticks: at, places, runsOut: false };
}

/**
 * The beat of one pilot's wave, counted in the ticks their poses are flown for. The server and the
 * pilot's page each keep one and tell it of the same poses. However often a pilot lets go and locks
 * on again, one beat follows the last no sooner than a beat's length.
 */
export class WaveBeat {
  private riding = false;
  private beats = 0;
  private due = Number.NEGATIVE_INFINITY;

  /**
   * A pose flown for `tick`, on a rail or not. Returns the beat that goes out with it, 0 for the
   * lock's own, or null when none does.
   */
  pose(locked: boolean, tick: number): number | null {
    if (!locked) {
      this.riding = false;
      return null;
    }
    if (!this.riding) {
      this.riding = true;
      this.beats = 0;
    }
    if (tick < this.due) {
      return null;
    }
    this.due = tick + RIDE_WAVE.beatTicks;
    this.beats += 1;
    return this.beats - 1;
  }

  /**
   * The next beat of a ride that goes on, or starts, `after` ticks past `tick`, and the ticks of that
   * ride until it goes out.
   */
  next(tick: number, after: number): { beat: number; wait: number } {
    return {
      beat: this.riding ? this.beats : 0,
      wait: Math.max(1, this.due - tick - after),
    };
  }
}

/** The wave's own weight on `beat` of a ride. */
function waveMass(beat: number) {
  return RIDE_WAVE.mass[Math.min(beat, RIDE_WAVE.mass.length - 1)] ?? 0;
}

/**
 * What beat `beat` of the wave does to `rock`, or null when it leaves it be: the change to its
 * velocity on the tick the ride stands at `course.ticks[from]`, where `rock` is as it stands then. A
 * rock the hull will pass clear of takes none, and nor does one it is already leaving behind. The
 * rest are shoved out from the rail to the side they would meet the hull on, by the momentum they
 * share with the wave: `speed · M / (M + m)` for one that stood still.
 */
export function waveShove(
  course: RideCourse,
  from: number,
  beat: number,
  hullRadius: number,
  rock: Pick<ContactBody, 'position' | 'velocity' | 'radius' | 'invMass'>
): Velocity | null {
  const { ticks, places } = course;
  const { position, velocity } = rock;
  const began = ticks[from] ?? 0;
  const clear = hullRadius + rock.radius + RIDE_WAVE.room;
  let nearest = clear * clear;
  let sideX = 0;
  let sideY = 0;
  let offset = 0;
  for (let i = from; i + 1 < places.length; i++) {
    const start = (ticks[i] ?? 0) - began;
    const here = places[i];
    const there = places[i + 1];
    if (!here || !there || start >= RIDE_WAVE.ticks) {
      break;
    }
    const taken = (ticks[i + 1] ?? 0) - began - start;
    // The rock as the hull sees it: where it stands, and how it goes until the next place.
    const x = position.x + velocity.x * start - here.x;
    const y = position.y + velocity.y * start - here.y;
    const alongX = there.x - here.x;
    const alongY = there.y - here.y;
    const dx = velocity.x * taken - alongX;
    const dy = velocity.y * taken - alongY;
    const travel = dx * dx + dy * dy;
    const part = travel > 0 ? Math.max(0, Math.min(1, -(x * dx + y * dy) / travel)) : 0;
    const gapX = x + dx * part;
    const gapY = y + dy * part;
    const gap = gapX * gapX + gapY * gapY;
    if (gap >= nearest) {
      continue;
    }
    nearest = gap;
    if (i === from && part === 0) {
      offset = 0;
      sideX = 0;
      sideY = 0;
      continue;
    }
    const length = Math.hypot(alongX, alongY) || 1;
    sideX = -alongY / length;
    sideY = alongX / length;
    offset = gapX * sideX + gapY * sideY;
  }
  const outward = velocity.x * sideX + velocity.y * sideY;
  const sign = Math.sign(Math.abs(offset) >= 1 ? offset : outward) || 1;
  const mass = waveMass(beat);
  const gain =
    ((RIDE_WAVE.speed - outward * sign) * mass * rock.invMass) / (1 + mass * rock.invMass);
  return gain > 0 && (sideX !== 0 || sideY !== 0)
    ? { x: sideX * sign * gain, y: sideY * sign * gain }
    : null;
}

/** A hull that keeps the rocks beside it where they are. */
interface Bystander {
  readonly position: Position;
  readonly kitId: ShipKitId;
}

/**
 * Whether the wave leaves `rock` alone, wherever the ride goes: one an engine or a cable has hold of
 * (`held`), one on a lit furnace, and one that lies beside another ship, within that hull's own
 * length of it. A rock fixed in place has no give in it anyway (`rockIsAnchored`).
 */
export function waveSpares(
  rock: { position: Position; radius: number; boost?: AsteroidBoost | null | undefined },
  held: boolean,
  furnaces: Pick<FurnaceField, 'intakeAt'>,
  others: Iterable<Bystander>
): boolean {
  if (held || rock.boost || furnaces.intakeAt(rock.position, rock.radius)) {
    return true;
  }
  for (const { position, kitId } of others) {
    const reach = rock.radius + 3 * hullRadiusForKit(kitId);
    if (Math.hypot(rock.position.x - position.x, rock.position.y - position.y) < reach) {
      return true;
    }
  }
  return false;
}
