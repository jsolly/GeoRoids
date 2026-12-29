import { probeBoltBody } from '../../../shared/boltBodies';
import {
  type BoltBody,
  boltLifeTicks,
  flyBolt,
  MUZZLE_REACH,
  rockBeforeMuzzle,
} from '../../../shared/boltFlight';
import type {
  PlayerProjectileState,
  PlayerShotAcknowledgement,
  Position,
} from '../../../shared-types';
import { type BoltLanding, Laser } from '../../entities/laser/Laser';
import type { Ship } from '../../entities/ship/Ship';
import type { BoltTargets } from './boltTargets';
import type { NetClock } from './netClock';
import type { BoltClock, PathRock, RockMotion } from './rockMotion';

/** The share of a bolt's distance from its clock it makes up a tick: about 150 ms to close. */
const CLOSE_SHARE = 1 - Math.exp(-1 / 9);
/** The most a bolt runs fast or slow while it does: half its speed, so it never stands or backs up. */
const CLOSE_CAP = 0.5;
/** A bolt this many ticks short of its clock jumps to it: the page hung, or the clock started over. */
const JUMP_TICKS = 30;
/**
 * The most a bolt's lean toward the drawn rocks turns in a frame, as a share of its speed: what it
 * does as the bolt nears one (`RockMotion.leanInto`), so it eases out too when that rock is gone.
 */
const LEAN_STEP = 1 / 3;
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
  /** The path flown, at a whole age: the newest row's when the server is ahead of the drawn bolt. */
  readonly flight: Flight;
  /** The age by which the server says it is gone. */
  gone: number;
  /** How far from its flight it is drawn, to meet the rocks as drawn; unset until it is. */
  lean: Position | undefined;
}

/** The clock of whoever fired it. */
function clockOf(bolt: Bolt): BoltClock {
  return bolt.ownerId === undefined ? 'predicted' : 'heard';
}

function emptyFlight(): Flight {
  return {
    age: 0,
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    bounces: 0,
    energy: 1,
    landing: null,
  };
}

/** The blow of a bolt that ended on `target`, at the point `at` of the world. */
function landingOn({ id, position }: BoltBody | PathRock, at: Position): BoltLanding {
  return { targetId: id, at: { x: at.x - position.x, y: at.y - position.y } };
}

/** Put `flight` where `from` is, a server row or another flight. */
function place(
  flight: Flight,
  from: PlayerProjectileState | Flight,
  landing: BoltLanding | null = null
): Flight {
  flight.age = from.age;
  flight.position.x = from.position.x;
  flight.position.y = from.position.y;
  flight.velocity.x = from.velocity.x;
  flight.velocity.y = from.velocity.y;
  flight.bounces = from.bounces;
  flight.energy = from.energy;
  flight.landing = landing;
  return flight;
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
 * it is; it can only say when the bolt was born, that it lives past something this browser had it
 * strike, or that it is gone.
 *
 * The local pilot's own bolts fly on the prediction clock, with the hull they left and the rocks
 * around it; everyone else's fly at the newest tick heard, where the server's word on what they hit
 * arrives with them. A bolt off its clock, because the server read the shot a little later than the
 * page guessed, runs up to half as fast or as slow until it is on it, and never backward. Between
 * the server's words it flies as the server flies it (`flyBolt`), past the rocks as they stand at
 * its own tick on its own clock (`RockMotion.rocksAlong`) and everything else where this page draws
 * it (`BoltTargets`), and is spent at the end of its reach. What it nears is seldom drawn at the
 * bolt's own tick, so it leans that way (`RockMotion.leanInto`) and is drawn to meet each rock on
 * the face the pilot sees.
 */
export class BoltMotion {
  private readonly bolts: Bolt[] = [];
  private shots = 0;
  private readonly rocksNear: PathRock[] = [];
  private readonly peek = emptyFlight();
  private readonly drift: Position = { x: 0, y: 0 };

  constructor(
    private readonly clock: NetClock,
    private readonly rocks: RockMotion,
    private readonly targets: BoltTargets
  ) {}

  /**
   * The local pilot fired `laser` since the last step, from `ship` as it is flown at the
   * prediction tick. Returns the request to send with the shot.
   */
  fire(laser: Laser, ship: Pick<Ship, 'position' | 'r'>): string {
    this.shots += 1;
    const requestId = `shot-${this.shots}`;
    const born = Math.round(this.clock.predictionTick());
    const flight: Flight = {
      ...emptyFlight(),
      position: { ...laser.position },
      velocity: { ...laser.velocity },
    };
    // The guns stand out past the hull: a rock between the two swallows the shot as it leaves.
    const { position } = flight;
    const reach = MUZZLE_REACH * ship.r;
    const rocks = this.rocks.rocksAlong(position, reach, born, 'predicted', this.rocksNear);
    const struck = rockBeforeMuzzle(ship.position, ship.r, position, rocks);
    if (struck) {
      flight.position.x = struck.at.x;
      flight.position.y = struck.at.y;
      flight.landing = landingOn(struck.rock, struck.at);
    }
    this.bolts.push({
      laser,
      ownerId: undefined,
      requestId,
      id: undefined,
      born,
      drawn: 0,
      flight,
      gone: Number.POSITIVE_INFINITY,
      lean: { x: 0, y: 0 },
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
      if (!bolt) {
        continue;
      }
      const tick = clockOf(bolt) === 'predicted' ? predicted : heard;
      if (tick === undefined) {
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
      flight: place(emptyFlight(), row),
      gone: Number.POSITIVE_INFINITY,
      lean: undefined,
    };
    this.bolts.push(bolt);
  }

  /** The server's word on a bolt being drawn: when it was born, and that it lives. */
  private hear(bolt: Bolt, row: PlayerProjectileState, tick: number): void {
    bolt.born = tick - row.age;
    bolt.gone = Number.POSITIVE_INFINITY;
    const { flight } = bolt;
    if (flight.landing !== null && row.age < flight.age) {
      return;
    }
    if (flight.age < row.age || !wentThrough(flight, row)) {
      if (flight.landing !== null) {
        // It comes back from a blow it never struck, among rocks it was not drawn past.
        bolt.lean = undefined;
      }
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
    }
    const peek = place(this.peek, flight, flight.landing);
    const part = bolt.drawn - flight.age;
    if (part > 0 && peek.landing === null) {
      this.advance(bolt, peek, part);
    } else if (part < 0) {
      // Not yet as old as the newest row: it flew straight there.
      peek.position.x += peek.velocity.x * part;
      peek.position.y += peek.velocity.y * part;
    }
    const lean = this.lean(bolt, peek);
    laser.position.x = peek.position.x + lean.x;
    laser.position.y = peek.position.y + lean.y;
    laser.velocity.x = peek.velocity.x;
    laser.velocity.y = peek.velocity.y;
    laser.bounceCount = peek.bounces;
    laser.energy = peek.energy;
    // One blow, one landing, though the step after the frame it first shows on lands it again.
    if (laser.landing?.targetId !== peek.landing?.targetId) {
      laser.landing = peek.landing;
    }
  }

  /** Turn the drawn bolt's lean toward the one its place among the rocks asks for. */
  private lean(bolt: Bolt, { position, velocity }: Flight): Position {
    const wanted = this.rocks.leanInto(position, bolt.born + bolt.drawn, clockOf(bolt), this.drift);
    if (!bolt.lean) {
      bolt.lean = { ...wanted };
      return bolt.lean;
    }
    const x = wanted.x - bolt.lean.x;
    const y = wanted.y - bolt.lean.y;
    const most = LEAN_STEP * Math.hypot(velocity.x, velocity.y);
    const share = Math.min(1, most / (Math.hypot(x, y) || 1));
    bolt.lean.x += x * share;
    bolt.lean.y += y * share;
    return bolt.lean;
  }

  /**
   * Fly `part` of the tick after `flight.age`, as the server does, into the first thing on its way
   * that swallows it.
   */
  private advance(bolt: Bolt, flight: Flight, part: number): void {
    const reach = Math.hypot(flight.velocity.x, flight.velocity.y) * part;
    const tick = bolt.born + flight.age + part;
    const rocks = this.rocks.rocksAlong(
      flight.position,
      reach,
      tick,
      clockOf(bolt),
      this.rocksNear
    );
    const bodies = this.targets.near(flight.position, reach, bolt.ownerId);
    for (const rock of rocks) {
      if (rock.probe) {
        bodies.push(probeBoltBody(rock, rock.probe));
      }
    }
    const stop = flyBolt(flight, part, rocks, bodies);
    if (stop?.kind === 'spent') {
      bolt.gone = Math.min(bolt.gone, flight.age + 1);
    } else if (stop) {
      flight.landing = landingOn(stop.kind === 'rock' ? stop.rock : stop.body, stop.at);
    }
  }
}
