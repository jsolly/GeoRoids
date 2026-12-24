import { ASTEROID_INTERACTIONS, advanceReflectionEnergy } from '../../../shared/asteroidPhenomena';
import { findNearestAsteroidImpact, reflectVector } from '../../../shared/asteroidReflection';
import { boltLifeTicks } from '../../../shared/boltFlight';
import { findLaserSurfaceImpact } from '../../../shared/laserSurface';
import type {
  PlayerProjectileState,
  PlayerShotAcknowledgement,
  Position,
} from '../../../shared-types';
import { type BoltLanding, Laser } from '../../entities/laser/Laser';
import type { NetClock } from './netClock';
import type { PathRock, RockMotion } from './rockMotion';

/** The share of a bolt's distance from its clock it makes up a tick: about 150 ms to close. */
const CLOSE_SHARE = 1 - Math.exp(-1 / 9);
/** The most a bolt runs fast or slow while it does: half its speed, so it never stands or backs up. */
const CLOSE_CAP = 0.5;
/** A bolt this many ticks short of its clock jumps to it: the page hung, or the clock started over. */
const JUMP_TICKS = 30;
/** Closer than this, in ticks, a bolt is on its clock. */
const ON_CLOCK = 0.01;
/** How far a server row may lie from the flown path and still be that path, in px (rows are rounded). */
const SAME_PATH_PX = 0.05;

/** A bolt somewhere along its flight, `age` ticks after it left the guns. */
interface Flight {
  age: number;
  readonly position: Position;
  readonly velocity: Position;
  bounces: number;
  energy: number;
  /** The mirror rock it last bounced off, which it leaves without striking again. */
  leaving: string | undefined;
  landing: BoltLanding | null;
}

interface Bolt {
  readonly laser: Laser;
  /** Whose guns it left; the local pilot's own bolts fly on the prediction clock. */
  readonly ownerId: string | undefined;
  /** The shot this page asked the server for and has yet to hear of, by request. */
  requestId: string | undefined;
  /** The server's name for it. */
  id: string | undefined;
  /** The server tick it left the guns at: at age `a` it flies among the rocks of `born + a`. */
  born: number;
  /** The age it is drawn at. */
  drawn: number;
  /** The path flown, at a whole age no later than the drawn one. */
  readonly flight: Flight;
  /** The newest row the flight has yet to reach, when the server is ahead of the drawn bolt. */
  ahead: PlayerProjectileState | undefined;
  /** The oldest age the server has shown it alive at. */
  alive: number;
  /** The age by which the server says it is gone. */
  gone: number;
}

function flightAt(row: PlayerProjectileState): Flight {
  return {
    age: row.age,
    position: { ...row.position },
    velocity: { ...row.velocity },
    bounces: row.bounces,
    energy: row.energy,
    leaving: undefined,
    landing: null,
  };
}

function place(flight: Flight, row: PlayerProjectileState): void {
  flight.age = row.age;
  flight.position.x = row.position.x;
  flight.position.y = row.position.y;
  flight.velocity.x = row.velocity.x;
  flight.velocity.y = row.velocity.y;
  flight.bounces = row.bounces;
  flight.energy = row.energy;
  flight.leaving = undefined;
  flight.landing = null;
}

/** Whether `flight`, already past `row`, went through it. */
function wentThrough(flight: Flight, row: PlayerProjectileState): boolean {
  const since = flight.age - row.age;
  return (
    flight.landing === null &&
    flight.bounces === row.bounces &&
    Math.hypot(
      flight.position.x - flight.velocity.x * since - row.position.x,
      flight.position.y - flight.velocity.y * since - row.position.y
    ) <= SAME_PATH_PX
  );
}

/**
 * Every bolt this browser draws, flown each step along its one path instead of put where a
 * snapshot last had it.
 *
 * A bolt flies straight from the guns until something turns or swallows it, so a server row (`age`,
 * position, velocity) and the snapshot's tick give the whole of it: the tick it was born at and
 * where it is at any age. A snapshot therefore never moves a bolt, however late, early or repeated
 * it is; it can only say when the bolt was born, that it lives past a rock this browser had it
 * strike, or that it is gone.
 *
 * The local pilot's own bolts fly on the prediction clock, with the hull they left and the rocks
 * around it; everyone else's fly at the newest tick heard, where the server's word on what they hit
 * arrives with them. A bolt off its clock, because the server read the shot a little later than the
 * page guessed, runs up to half as fast or as slow until it is on it, and never backward. Between
 * the server's words it meets the rocks as they stand at its own tick (`RockMotion.rocksAlong`) and
 * the fixed surfaces: it stops in the first rock that swallows it, bounces off a mirror, and is
 * spent at the end of its reach.
 */
export class BoltMotion {
  private readonly bolts: Bolt[] = [];
  private shots = 0;
  private readonly rocksNear: PathRock[] = [];
  private readonly peek: Flight = {
    age: 0,
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    bounces: 0,
    energy: 1,
    leaving: undefined,
    landing: null,
  };

  constructor(
    private readonly clock: NetClock,
    private readonly rocks: RockMotion
  ) {}

  /**
   * The local pilot fired `laser` since the last step, from the hull as it is flown at the
   * prediction tick. Returns the request to send with the shot.
   */
  fire(laser: Laser): string {
    this.shots += 1;
    const requestId = `shot-${this.shots}`;
    this.bolts.push({
      laser,
      ownerId: undefined,
      requestId,
      id: undefined,
      born: Math.round(this.clock.predictionTick()),
      drawn: 0,
      flight: {
        age: 0,
        position: { ...laser.position },
        velocity: { ...laser.velocity },
        bounces: 0,
        energy: 1,
        leaving: undefined,
        landing: null,
      },
      ahead: undefined,
      alive: 0,
      gone: Number.POSITIVE_INFINITY,
    });
    return requestId;
  }

  /** The server named the shot, or refused it: a refused bolt was never fired. */
  acknowledge({ requestId, projectileId }: PlayerShotAcknowledgement): void {
    const index = this.bolts.findIndex((shot) => shot.requestId === requestId);
    const bolt = this.bolts[index];
    if (!bolt) {
      return;
    }
    if (projectileId === null) {
      this.bolts.splice(index, 1);
      return;
    }
    bolt.requestId = undefined;
    bolt.id = projectileId;
  }

  /** A snapshot stamped `tick` holds `rows`, every bolt in flight near the pilot `localId`. */
  receive(rows: readonly PlayerProjectileState[], tick: number, localId: string | null): void {
    const known = new Map(this.bolts.map((bolt) => [bolt.id, bolt]));
    const live = new Set<string>();
    for (const row of rows) {
      live.add(row.id);
      const bolt = known.get(row.id);
      if (bolt) {
        this.hear(bolt, row, tick);
      } else {
        this.meet(row, tick, row.ownerId === localId ? undefined : row.ownerId);
      }
    }
    for (const bolt of this.bolts) {
      if (bolt.id !== undefined && !live.has(bolt.id)) {
        bolt.gone = Math.min(bolt.gone, tick - bolt.born);
      }
    }
  }

  /** The bolts to draw of pilot `ownerId`, undefined for the local one's own. */
  drawnFor(ownerId: string | undefined): Laser[] {
    return this.bolts
      .filter((bolt) => bolt.ownerId === ownerId && bolt.drawn >= 0)
      .map((bolt) => bolt.laser);
  }

  /** Fly every bolt one frame. Run once the rocks stand where this frame has them. */
  step(): void {
    const predicted = Math.round(this.clock.predictionTick());
    const heard = this.clock.heardTick();
    for (let index = this.bolts.length - 1; index >= 0; index--) {
      const bolt = this.bolts[index];
      const tick = bolt?.ownerId === undefined ? predicted : heard;
      if (!bolt || tick === undefined) {
        continue;
      }
      this.approach(bolt, tick - bolt.born);
      if (bolt.drawn >= Math.min(bolt.gone, boltLifeTicks(bolt.flight.velocity))) {
        this.bolts.splice(index, 1);
        continue;
      }
      this.fly(bolt);
    }
  }

  /** A new world or socket: every bolt belonged to the old one. */
  clear(): void {
    this.bolts.length = 0;
  }

  /** A row for a bolt this browser did not fire, or no longer remembers firing. */
  private meet(row: PlayerProjectileState, tick: number, ownerId: string | undefined): void {
    const born = tick - row.age;
    const clock = ownerId === undefined ? this.clock.predictionTick() : this.clock.heardTick();
    const bolt: Bolt = {
      laser: new Laser({ ...row.position }, { ...row.velocity }),
      ownerId,
      requestId: undefined,
      id: row.id,
      born,
      // The next step flies it on from here, on its clock from the first frame it is seen.
      drawn: (ownerId === undefined ? Math.round(clock ?? tick) : (clock ?? tick)) - born,
      flight: flightAt(row),
      ahead: undefined,
      alive: row.age,
      gone: Number.POSITIVE_INFINITY,
    };
    this.bolts.push(bolt);
  }

  /** The server's word on a bolt being drawn: when it was born, and that it lives. */
  private hear(bolt: Bolt, row: PlayerProjectileState, tick: number): void {
    bolt.born = tick - row.age;
    bolt.alive = Math.max(bolt.alive, row.age);
    bolt.gone = Number.POSITIVE_INFINITY;
    const flight = bolt.flight;
    if (flight.landing === null && flight.age < row.age) {
      bolt.ahead = row;
      return;
    }
    const landsLater = flight.landing !== null && flight.age > row.age;
    if (!landsLater && !wentThrough(flight, row)) {
      place(flight, row);
    }
  }

  /** Advance the drawn age one frame toward `target`, the age its clock has it at. */
  private approach(bolt: Bolt, target: number): void {
    const next = bolt.drawn + 1;
    const short = target - next;
    if (Math.abs(short) < ON_CLOCK || short > JUMP_TICKS) {
      bolt.drawn = target;
      return;
    }
    bolt.drawn = next + Math.max(-CLOSE_CAP, Math.min(CLOSE_CAP, short * CLOSE_SHARE));
  }

  /** Bring the flight up to the drawn age, and the drawn bolt with it. */
  private fly(bolt: Bolt): void {
    const { flight, laser } = bolt;
    const whole = Math.floor(bolt.drawn);
    while (flight.age < whole && flight.landing === null) {
      this.advance(bolt, flight, 1);
      flight.age += 1;
      if (bolt.ahead && flight.age >= bolt.ahead.age) {
        place(flight, bolt.ahead);
        bolt.ahead = undefined;
      }
    }
    const peek = this.peek;
    peek.age = flight.age;
    peek.position.x = flight.position.x;
    peek.position.y = flight.position.y;
    peek.velocity.x = flight.velocity.x;
    peek.velocity.y = flight.velocity.y;
    peek.bounces = flight.bounces;
    peek.energy = flight.energy;
    peek.leaving = flight.leaving;
    peek.landing = flight.landing;
    const part = bolt.drawn - flight.age;
    if (part > 0 && peek.landing === null) {
      this.advance(bolt, peek, part);
    } else if (part < 0) {
      // Not yet as old as the row that told of it: it flew straight here.
      peek.position.x += peek.velocity.x * part;
      peek.position.y += peek.velocity.y * part;
    }
    laser.position.x = peek.position.x;
    laser.position.y = peek.position.y;
    laser.velocity.x = peek.velocity.x;
    laser.velocity.y = peek.velocity.y;
    laser.bounceCount = peek.bounces;
    laser.energy = peek.energy;
    laser.landing = peek.landing;
  }

  /**
   * Fly `part` of the tick after `flight.age`, as `LaserCombat` flies it: against the rocks where
   * that tick leaves them, off mirrors and fixed surfaces, and into the first rock that swallows
   * it, unless the server has already shown the bolt alive past it.
   */
  private advance(bolt: Bolt, flight: Flight, part: number): void {
    const { position, velocity } = flight;
    const speed = Math.hypot(velocity.x, velocity.y);
    let left = speed * part;
    const rocks = this.rocks.rocksAlong(position, left, bolt.born + flight.age + 1, this.rocksNear);
    for (let turn = 0; turn <= ASTEROID_INTERACTIONS.maxBounces && left > 0; turn++) {
      const end = {
        x: position.x + (velocity.x / speed) * left,
        y: position.y + (velocity.y / speed) * left,
      };
      const impact = findNearestAsteroidImpact(position, end, rocks, flight.leaving);
      const surface = findLaserSurfaceImpact(position, end);
      if (surface && (!impact || surface.distance <= impact.distance)) {
        if (flight.bounces >= ASTEROID_INTERACTIONS.maxBounces) {
          position.x = surface.point.x;
          position.y = surface.point.y;
          bolt.gone = Math.min(bolt.gone, flight.age + 1);
          return;
        }
        this.turn(flight, surface.normal, surface.point);
        flight.leaving = undefined;
        left -= surface.distance;
        continue;
      }
      const rock = impact && rocks.find((near) => near.id === impact.asteroidId);
      if (!rock) {
        position.x = end.x;
        position.y = end.y;
        return;
      }
      const charge =
        rock.phenomenon?.kind === 'reflective'
          ? advanceReflectionEnergy(
              rock.phenomenon.energy,
              rock.phenomenon.maxEnergy,
              flight.energy,
              flight.bounces
            )
          : undefined;
      if (charge?.reflects === true) {
        this.turn(flight, impact.normal, impact.point);
        flight.energy = charge.laserEnergy;
        flight.leaving = rock.id;
        left -= impact.distance;
        continue;
      }
      if (flight.age + 1 > bolt.alive) {
        position.x = impact.point.x;
        position.y = impact.point.y;
        flight.landing = {
          rockId: rock.id,
          at: { x: impact.point.x - rock.position.x, y: impact.point.y - rock.position.y },
        };
        return;
      }
      // The server saw it miss by a hair what this browser has it graze.
      position.x = end.x;
      position.y = end.y;
      return;
    }
  }

  /** Bounce at `point` off a face with outward `normal`, and stand just clear of it. */
  private turn(flight: Flight, normal: Position, point: Position): void {
    const { position, velocity } = flight;
    const out = reflectVector(velocity, normal);
    const speed = Math.hypot(out.x, out.y) || 1;
    velocity.x = out.x;
    velocity.y = out.y;
    position.x = point.x + (out.x / speed) * 1e-5;
    position.y = point.y + (out.y / speed) * 1e-5;
    flight.bounces += 1;
  }
}
