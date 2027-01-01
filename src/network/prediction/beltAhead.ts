import {
  asteroidBodyInto,
  type ContactBody,
  emptyContactBody,
  ROCK_SEPARATION,
  shipBodyInto,
} from '../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../shared/physics/contact';
import type { DriftingRock } from '../../../shared/physics/rockStep';
import { hullShoulders, rockIsAnchored, rockTakesRam } from '../../../shared/physics/shipContact';
import { RIDE_WAVE, type RideCourse, waveShove } from '../../../shared/rideWave';
import { hullRadiusForKit } from '../../../shared/shipKits';
import type { Velocity } from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';
import type { Ship } from '../../entities/ship/Ship';
import type { RockMotion } from './rockMotion';

/**
 * How far off the line, in px, a rock standing still can matter to a ride: one the wave shoves may
 * run into it there and come back.
 */
const BACKSTOP = 200;

/** Places along the course from one check for rocks near it to the next. */
const GLANCE = 4;

/** A rock on its way through the ticks a ride is flown ahead. */
interface PassingRock {
  readonly roid: Roid;
  /** How it goes from tick `at` of the ride on, until something turns it. */
  readonly body: ContactBody;
  at: number;
  /** Whether it ends the ride it meets. */
  readonly heavy: boolean;
  /** Whether the wave leaves it be. */
  readonly spared: boolean;
  /** The next rock it touches if nothing turns either before, and the tick it does. */
  meets: PassingRock | null;
  meetsAt: number;
}

const hull = emptyContactBody();
const contact = emptyContactResult();
const STILL = { x: 0, y: 0 };

/**
 * How far into a stretch something strikes a hull, 0..1, or null when it does not. It goes from
 * (x, y) by (dx, dy) as the hull sees it. One already touching strikes only while it closes, as a
 * contact does (`contactStrikes`).
 */
export function strikesAt(
  x: number,
  y: number,
  dx: number,
  dy: number,
  reach: number
): number | null {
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

/** Whether a rock that drifts on from (x, y) comes within `near` px of the line of `course` in time. */
function passesNear(
  { ticks, places }: RideCourse,
  x: number,
  y: number,
  velocity: Velocity,
  near: number
): boolean {
  const last = ticks.at(-1) ?? 0;
  const speedSq = velocity.x * velocity.x + velocity.y * velocity.y;
  for (let i = 0; i < places.length; i += GLANCE) {
    const place = places[i];
    if (!place) {
      break;
    }
    const dx = place.x - x;
    const dy = place.y - y;
    const closest = speedSq > 0 ? (dx * velocity.x + dy * velocity.y) / speedSq : 0;
    const then = Math.max(0, Math.min(last, closest));
    const gapX = dx - velocity.x * then;
    const gapY = dy - velocity.y * then;
    if (gapX * gapX + gapY * gapY < near * near) {
      return true;
    }
  }
  return false;
}

/**
 * The rocks that could come into the way of a ride of `course`, or turn one that could, each as it
 * will be when the ride begins `after` frames from now.
 */
function rocksNear(
  ship: Ship,
  course: RideCourse,
  after: number,
  rocks: RockMotion
): PassingRock[] {
  const radius = hullRadiusForKit(ship.kitId);
  shipBodyInto(
    hull,
    { position: ship.position, velocity: STILL, loadout: ship.loadout },
    ship.kitId,
    radius
  );
  const belt: PassingRock[] = [];
  for (const { roid, body: known, ago } of rocks.courses()) {
    const { angularVelocity } = known;
    const velocity = { x: known.velocity.x, y: known.velocity.y };
    const x = known.position.x + velocity.x * (ago + after);
    const y = known.position.y + velocity.y * (ago + after);
    const near = radius + roid.r + BACKSTOP;
    if (!passesNear(course, x, y, velocity, near) || !rockTakesRam(ship, roid)) {
      continue;
    }
    const material = roid.material === undefined ? {} : { material: roid.material };
    const body = asteroidBodyInto(
      emptyContactBody(),
      { position: { x, y }, velocity, angularVelocity, size: roid.r, ...material },
      rockIsAnchored(roid)
    );
    belt.push({
      roid,
      body,
      at: 0,
      heavy: !hullShoulders(hull, body),
      spared: rocks.sparedByWave(roid),
      meets: null,
      meetsAt: Infinity,
    });
  }
  return belt;
}

/** The tick, after `tick`, on which `a` and `b` first touch and close; the belt looks once a tick. */
function meetingOf(a: PassingRock, b: PassingRock, tick: number, ticks: number): number {
  const [one, other] = [a.body, b.body];
  if (one.invMass + other.invMass === 0) {
    return Infinity;
  }
  const left = ticks - tick;
  const dx = other.velocity.x - one.velocity.x;
  const dy = other.velocity.y - one.velocity.y;
  const x =
    other.position.x +
    other.velocity.x * (tick - b.at) -
    one.position.x -
    one.velocity.x * (tick - a.at);
  const y =
    other.position.y +
    other.velocity.y * (tick - b.at) -
    one.position.y -
    one.velocity.y * (tick - a.at);
  const part = strikesAt(x, y, dx * left, dy * left, one.radius + other.radius);
  return part === null ? Infinity : tick + Math.max(1, Math.ceil(part * left));
}

/** A blow on a ride: the rock that strikes the hull, as it comes on the tick of the ride it does. */
export interface RailBlow {
  readonly tick: number;
  readonly roid: Roid;
  /** Whether the ride ends on it: the hull shoulders a lighter rock aside and rides on. */
  readonly ends: boolean;
  readonly body: Pick<DriftingRock, 'position' | 'velocity' | 'angularVelocity'>;
}

/** What the rocks of the belt do to each other, and to a hull that rides `course` through them. */
class BeltAhead {
  /** The first blow found that ends the ride. */
  private end: RailBlow | null = null;
  /** The first blow of each rock the hull shoulders aside. */
  private readonly shouldered = new Map<PassingRock, RailBlow>();
  private readonly ticks: number;

  constructor(
    private readonly course: RideCourse,
    private readonly hullRadius: number,
    private readonly belt: readonly PassingRock[],
    private readonly there: (roid: Roid, tick: number) => boolean
  ) {
    this.ticks = course.ticks.at(-1) ?? 0;
    for (const rock of belt) {
      this.lookFrom(rock, 0);
    }
  }

  /** Beat `beat` of the wave goes out from place `from` of the course. */
  shove(from: number, beat: number): void {
    const tick = this.course.ticks[from] ?? 0;
    const turned = new Set<PassingRock>();
    for (const rock of this.belt) {
      if (rock.spared) {
        continue;
      }
      this.carry(rock, tick);
      const change = waveShove(this.course, from, beat, this.hullRadius, rock.body);
      if (change) {
        rock.body.velocity.x += change.x;
        rock.body.velocity.y += change.y;
        turned.add(rock);
      }
    }
    this.turn(turned, tick);
  }

  /** Every contact between two rocks up to `until`, each turning both as the belt's own pass does. */
  collide(until: number): void {
    for (;;) {
      let first: PassingRock | null = null;
      for (const rock of this.belt) {
        if (rock.meetsAt < (first?.meetsAt ?? until)) {
          first = rock;
        }
      }
      const other = first?.meets;
      if (!first || !other) {
        return;
      }
      const tick = first.meetsAt;
      this.carry(first, tick);
      this.carry(other, tick);
      resolveContact(first.body, other.body, ROCK_SEPARATION, contact);
      this.turn(new Set([first, other]), tick);
    }
  }

  /** Every rock's course to the end of the ride. */
  finish(): void {
    for (const rock of this.belt) {
      this.carry(rock, this.ticks);
    }
  }

  /** Whether a blow before `tick` ends the ride. */
  endsBefore(tick: number): boolean {
    return this.end !== null && this.end.tick < tick;
  }

  /** Every blow found up to the one that ends the ride, soonest first. */
  blows(): RailBlow[] {
    const { end } = this;
    const before = [...this.shouldered.values()].filter(({ tick }) => !end || tick < end.tick);
    return [...before, ...(end ? [end] : [])].sort((a, b) => a.tick - b.tick);
  }

  /** Bring `rock` to `tick`, and note the blow if it strikes the hull on the way. */
  private carry(rock: PassingRock, tick: number): void {
    const { body, at } = rock;
    if (tick <= at) {
      return;
    }
    if (!this.shouldered.has(rock)) {
      const struck = this.strikesHull(body, at, Math.min(tick, this.end?.tick ?? tick));
      if (struck !== null && this.there(rock.roid, struck)) {
        this.note(rock, struck);
      }
    }
    body.position.x += body.velocity.x * (tick - at);
    body.position.y += body.velocity.y * (tick - at);
    rock.at = tick;
  }

  /** `rock` strikes the hull on tick `struck`, on the course it is on. */
  private note(rock: PassingRock, struck: number): void {
    const { position, velocity, spin } = rock.body;
    const on = struck - rock.at;
    const blow: RailBlow = {
      tick: struck,
      roid: rock.roid,
      ends: rock.heavy,
      body: {
        position: { x: position.x + velocity.x * on, y: position.y + velocity.y * on },
        velocity: { x: velocity.x, y: velocity.y },
        angularVelocity: spin,
      },
    };
    if (rock.heavy) {
      this.end = blow;
    } else {
      this.shouldered.set(rock, blow);
    }
  }

  /** The tick between `from` and `to` on which `body` strikes the hull on its course. */
  private strikesHull({ position, velocity, radius }: ContactBody, from: number, to: number) {
    const { ticks, places } = this.course;
    for (let i = 0; i + 1 < places.length; i++) {
      const [here, there] = [places[i], places[i + 1]];
      const [began, ends] = [ticks[i] ?? 0, ticks[i + 1] ?? 0];
      if (!here || !there || began >= to) {
        return null;
      }
      if (ends <= from) {
        continue;
      }
      const start = Math.max(began, from);
      const taken = Math.min(ends, to) - start;
      const stepX = (there.x - here.x) / (ends - began);
      const stepY = (there.y - here.y) / (ends - began);
      const at = strikesAt(
        position.x + velocity.x * (start - from) - here.x - stepX * (start - began),
        position.y + velocity.y * (start - from) - here.y - stepY * (start - began),
        (velocity.x - stepX) * taken,
        (velocity.y - stepY) * taken,
        this.hullRadius + radius
      );
      if (at !== null) {
        return start + at * taken;
      }
    }
    return null;
  }

  /** `turned` go another way from `tick` on: find what they, and the rocks that were to meet them, meet now. */
  private turn(turned: ReadonlySet<PassingRock>, tick: number): void {
    for (const rock of this.belt) {
      if (turned.has(rock) || (rock.meets && turned.has(rock.meets))) {
        this.lookFrom(rock, tick);
      } else {
        for (const other of turned) {
          this.lookAt(rock, other, tick);
        }
      }
    }
  }

  /** Find afresh which rock `rock` meets next, as they all go on `tick`. */
  private lookFrom(rock: PassingRock, tick: number): void {
    rock.meets = null;
    rock.meetsAt = Infinity;
    for (const other of this.belt) {
      if (other !== rock) {
        this.lookAt(rock, other, tick);
      }
    }
  }

  private lookAt(rock: PassingRock, other: PassingRock, tick: number): void {
    const at = meetingOf(rock, other, tick, this.ticks);
    if (at < rock.meetsAt) {
      rock.meets = other;
      rock.meetsAt = at;
    }
  }
}

/**
 * Every rock that strikes the hull on a ride of `course` begun `after` frames from now, soonest
 * first: those it shoulders aside, each the first time it does, and last the one too heavy to
 * shoulder that ends the ride, if one does. The ride is flown against the rocks where their drift,
 * the beats of its own wave (the first of them `next`) and the rocks they run into will have them by
 * then.
 */
export function rocksInTheWay(
  ship: Ship,
  course: RideCourse,
  next: { beat: number; wait: number },
  after: number,
  rocks: RockMotion
): RailBlow[] {
  const belt = new BeltAhead(
    course,
    hullRadiusForKit(ship.kitId),
    rocksNear(ship, course, after, rocks),
    (roid, tick) => rocks.isThere(roid, Math.ceil(after + tick))
  );
  let due = next.wait;
  let beat = next.beat;
  for (const [from, tick] of course.ticks.entries()) {
    if (tick < due) {
      continue;
    }
    belt.collide(tick);
    if (belt.endsBefore(tick)) {
      return belt.blows();
    }
    belt.shove(from, beat);
    due += RIDE_WAVE.beatTicks;
    beat += 1;
  }
  belt.collide(Infinity);
  belt.finish();
  return belt.blows();
}
