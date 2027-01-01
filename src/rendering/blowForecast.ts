/**
 * What is about to hit the local ship, and what it will cost. Everything that warns of a blow reads
 * the one prediction here: the arc burning on the body, the count on its way in, the hatched cells
 * and the figure on the pilot panel, the radar's red mark and the tone. So where one shows, all show,
 * and they name the figures the blow then takes (`blowsAhead`, by the server's own rules).
 *
 * One rock is told at a time, the soonest that will cost something; on a rail, one the hull shoulders
 * aside waits for the one that ends the ride. Every meteor on course is told, since each needs its own
 * dodge; the panel speaks for the soonest of all. A forecast stands until the course has been clear for
 * `HOLD_MS`, then clears once, in the crew's teal.
 */
import { GAME } from '../../shared/constants/gameplay';
import { shareBlow } from '../../shared/shipDamage';
import type { Position, Velocity } from '../../shared-types';
import type { Player } from '../entities/player/Player';
import type { FallingMeteor } from '../network/meteorField';
import { type BlowAhead, blowsAhead } from '../network/prediction/blowsAhead';
import type { RockMotion } from '../network/prediction/rockMotion';
import { localHit } from './localHit';

/** What a blow will take: ore out of the hold first, then hull, never more than is left of it. */
interface Stakes {
  readonly ore: number;
  readonly hull: number;
  readonly downs: boolean;
}

/** What the pilot panel shows as about to go. */
export interface BlowPrice {
  readonly stakes: Stakes;
  readonly level: number;
  readonly state: 'coming' | 'landed' | 'cleared';
}

export interface Threat {
  readonly id: string;
  readonly kind: 'meteor' | 'rock';
  /** Where the body is now, its radius and its velocity in world units per tick. */
  position: Position;
  velocity: Velocity;
  r: number;
  /** Seconds until the hull and the body touch. */
  seconds: number;
  stakes: Stakes;
  /** Where the hull will be when they touch. */
  meet: Position;
  /** 0..1 how much of the warning time is gone. */
  urgency: number;
  /** 0..1 easing in as the warning opens and out as it closes. */
  level: number;
  /** The course has cleared: the warning is on its way out. */
  cleared: boolean;
  /** Worth a sound as well. */
  loud: boolean;
}

interface Tracked extends Threat {
  /** The blow as last priced, before the hold takes its share. */
  damage: number;
  /** The hull shoulders it aside and rides on. */
  aside: boolean;
  /** Milliseconds the course has met the hull without a break, and has not. */
  held: number;
  missing: number;
  /** Milliseconds a new price has stood against the one told. */
  disputed: number;
}

/** The warning time of each kind of blow, in seconds. */
const SPAN = { meteor: 3.2, rock: 1.5 } as const;
/** A course holds this long before it is told, so a turn across a rock never blinks. */
const CONFIRM_MS = 90;
/** What is told stands until the course has been clear, or the price another, for this long. */
const HOLD_MS = 150;
/** This near the blow what is so now is told at once: there is no time to be steadier than true. */
const IMMINENT_SECONDS = 0.25;
const EASE_IN_MS = 110;
const CLEAR_MS = 280;
/** Two blows this near each other in time, as a share of the time left, do not swap places. */
const SWAP_SHARE = 0.12;
/** A body last seen this close to the hull met it. */
const LANDED_SECONDS = 0.07;
/** A blow that landed holds its figures on the panel until the server's charge arrives, at most this long. */
const LANDED_MS = 600;
/** A rock that will spill at least this much ore is worth a sound, and one such rock in this long. */
const LOUD_ORE = 150;
const LOUD_ROCK_GAP_MS = 9000;
/** A meteor that crossed this close to the hull and missed was dodged. */
const DODGE_REACH = 210;

type Pilot = Pick<Player, 'ship' | 'cargo' | 'serverSpawnProtectionTimer'>;

function stakesOf(damage: number, { ship, cargo }: Pilot): Stakes {
  const { ore, hull } = shareBlow(damage, cargo);
  return { ore, hull: Math.min(hull, ship.health), downs: hull >= ship.health };
}

export class BlowForecast {
  private readonly known = new Map<string, Tracked>();
  private readonly told: Tracked[] = [];
  private current: Tracked | undefined;
  /** The blow that has just landed, until its charge arrives. */
  private landed: { stakes: Stakes; at: number } | null = null;
  /** Meteors told as on course for this hull that have yet to pass it. */
  private readonly aimed = new Set<string>();
  private lastNow = Number.NaN;
  private dodged = Number.NEGATIVE_INFINITY;
  private loudRockAt = Number.NEGATIVE_INFINITY;

  /** Read the paths for this frame. */
  observe(pilot: Pilot, rocks: RockMotion, meteors: readonly FallingMeteor[], now: number): void {
    const elapsed = Number.isNaN(this.lastNow) ? 0 : Math.max(0, Math.min(100, now - this.lastNow));
    this.lastNow = now;
    const blows = blowsAhead(pilot.ship, pilot.serverSpawnProtectionTimer, rocks, meteors);
    const ahead = new Set<string>();
    for (const blow of blows) {
      ahead.add(blow.id);
      this.note(blow, elapsed);
    }
    for (const threat of this.known.values()) {
      if (!ahead.has(threat.id)) {
        this.miss(threat, rocks, elapsed, now);
      }
    }
    this.settle(pilot, elapsed, now);
    this.watchDodges(pilot.ship.position, pilot.ship.velocity, meteors, now);
  }

  private note(blow: BlowAhead, elapsed: number): void {
    const { id, kind, body, damage, meet, aside } = blow;
    const seconds = blow.steps / GAME.FPS;
    let threat = this.known.get(id);
    if (!threat) {
      threat = {
        id,
        kind,
        position: body.position,
        velocity: body.velocity,
        r: body.r,
        seconds,
        stakes: { ore: 0, hull: 0, downs: false },
        meet,
        urgency: 0,
        level: 0,
        cleared: false,
        loud: false,
        damage,
        aside,
        held: 0,
        missing: 0,
        disputed: 0,
      };
      this.known.set(id, threat);
    }
    threat.position = body.position;
    threat.velocity = body.velocity;
    threat.r = body.r;
    threat.meet = meet;
    threat.aside = aside;
    threat.seconds = seconds;
    threat.held += elapsed;
    threat.missing = 0;
    threat.disputed = damage === threat.damage ? 0 : threat.disputed + elapsed;
    if (threat.disputed >= HOLD_MS || seconds <= IMMINENT_SECONDS) {
      threat.damage = damage;
      threat.disputed = 0;
    }
    if (threat.held >= CONFIRM_MS || seconds <= IMMINENT_SECONDS) {
      threat.cleared = false;
    }
  }

  /** The course of `threat` did not meet the hull this frame: it landed, or it may be clear. */
  private miss(threat: Tracked, rocks: RockMotion, elapsed: number, now: number): void {
    const touched = threat.kind === 'rock' && rocks.sameRam(threat.id, 0);
    if (threat.level > 0 && !threat.cleared && (touched || threat.seconds <= LANDED_SECONDS)) {
      if (threat === this.current) {
        this.landed = { stakes: threat.stakes, at: now };
      }
      this.known.delete(threat.id);
      this.aimed.delete(threat.id);
      return;
    }
    threat.held = 0;
    threat.missing += elapsed;
    threat.seconds = Math.max(LANDED_SECONDS + 0.01, threat.seconds - elapsed / 1000);
    threat.cleared ||= threat.missing >= HOLD_MS;
  }

  private settle(pilot: Pilot, elapsed: number, now: number): void {
    const sure = [...this.known.values()].filter(
      ({ cleared, level, held, seconds }) =>
        !cleared && (level > 0 || held >= CONFIRM_MS || seconds <= IMMINENT_SECONDS)
    );
    const ends = sure.some(({ kind, aside }) => kind === 'rock' && !aside);
    const coming = sure.filter(({ aside }) => !(aside && ends));
    const soonest = coming.reduce<Tracked | undefined>(
      (first, threat) => (first !== undefined && first.seconds <= threat.seconds ? first : threat),
      undefined
    );
    const { current } = this;
    const stays =
      current !== undefined &&
      soonest !== undefined &&
      coming.includes(current) &&
      soonest.seconds >= current.seconds * (1 - SWAP_SHARE);
    if (!stays) {
      this.current = soonest ?? (current && this.known.has(current.id) ? current : undefined);
    }
    this.told.length = 0;
    for (const threat of this.known.values()) {
      const told = !threat.cleared && (threat === this.current || threat.kind === 'meteor');
      if (told && coming.includes(threat)) {
        // A blow all but here is told whole: it has no time to ease in.
        threat.level =
          threat.seconds <= IMMINENT_SECONDS ? 1 : Math.min(1, threat.level + elapsed / EASE_IN_MS);
        threat.stakes = stakesOf(threat.damage, pilot);
        threat.urgency = Math.max(0, Math.min(1, 1 - threat.seconds / SPAN[threat.kind]));
        threat.loud ||= this.worthASound(threat, now);
        if (threat.kind === 'meteor') {
          this.aimed.add(threat.id);
        }
      } else {
        threat.level = Math.max(0, threat.level - elapsed / CLEAR_MS);
        if (threat.level <= 0 && threat.missing > 0) {
          this.known.delete(threat.id);
        }
      }
      if (threat.level > 0) {
        this.told.push(threat);
      }
    }
    if (this.current && this.current.level <= 0 && this.current.cleared) {
      this.current = undefined;
    }
    this.told.sort((a, b) => a.seconds - b.seconds || a.id.localeCompare(b.id));
  }

  /** Every meteor is heard coming; of the rocks, one that would down the pilot or empty the hold. */
  private worthASound({ kind, stakes, loud }: Tracked, now: number): boolean {
    if (loud || kind === 'meteor' || stakes.downs) {
      return true;
    }
    if (stakes.ore < LOUD_ORE || now - this.loudRockAt < LOUD_ROCK_GAP_MS) {
      return false;
    }
    this.loudRockAt = now;
    return true;
  }

  /** A meteor told as coming that has gone by without landing was dodged. */
  private watchDodges(
    at: Position,
    going: Velocity,
    meteors: readonly FallingMeteor[],
    now: number
  ): void {
    for (const id of this.aimed) {
      const meteor = meteors.find((each) => each.id === id);
      if (!meteor) {
        this.aimed.delete(id);
        continue;
      }
      const dx = meteor.position.x - at.x;
      const dy = meteor.position.y - at.y;
      if (dx * (meteor.velocity.x - going.x) + dy * (meteor.velocity.y - going.y) > 0) {
        this.aimed.delete(id);
        if (Math.hypot(dx, dy) < DODGE_REACH) {
          this.dodged = now;
        }
      }
    }
  }

  /** Every body told as on course, or on its way out, soonest first. */
  threats(): readonly Threat[] {
    return this.told;
  }

  threat(id: string): Threat | undefined {
    return this.told.find((threat) => threat.id === id);
  }

  /** The blow the panel, the tone and the readout speak for: the soonest on course, or none. */
  next(): Threat | undefined {
    const { current } = this;
    return current !== undefined && current.level > 0 && !current.cleared ? current : undefined;
  }

  /**
   * What the pilot panel shows as about to go: the next blow's price, one that has landed until its
   * charge arrives, or one that has just cleared, on its way out.
   */
  price(now: number): BlowPrice | null {
    const { current, landed } = this;
    const next = this.next();
    if (next) {
      return { stakes: next.stakes, level: next.level, state: 'coming' };
    }
    if (landed && now - landed.at < LANDED_MS && localHit.at() < landed.at) {
      return { stakes: landed.stakes, level: 1, state: 'landed' };
    }
    return current?.cleared === true && current.level > 0
      ? { stakes: current.stakes, level: current.level, state: 'cleared' }
      : null;
  }

  /** When the last meteor told as coming went by without landing. */
  dodgedAt(): number {
    return this.dodged;
  }

  reset(): void {
    this.known.clear();
    this.told.length = 0;
    this.current = undefined;
    this.landed = null;
    this.aimed.clear();
    this.lastNow = Number.NaN;
    this.dodged = Number.NEGATIVE_INFINITY;
    this.loudRockAt = Number.NEGATIVE_INFINITY;
  }
}

/** The one forecast every painter reads; `drawGame` observes it before the scene is built. */
export const blowForecast = new BlowForecast();
