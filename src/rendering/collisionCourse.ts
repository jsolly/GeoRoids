/**
 * What is about to hit the local ship. Every frame the pilot's own path is run against the
 * falling meteors and the rocks around them, and each body whose path meets the hull becomes a
 * threat with a time, a place and a price. Every rock's price is told quietly, by an arc closing
 * on the ship and a glow on the rock. The few blows that matter are *called* as well: a meteor, a
 * blow that would down the pilot, or one that would spill a good part of the hold. A call has the
 * triangle, the count, the call-out, the radar's red mark and the tone. Rocks are called seconds
 * apart and only `CALLS_PER_WINDOW` times in `CALL_WINDOW_MS`, so in a thick field the loud warning
 * still means something.
 */
import { isCombatantImmune } from '../../shared/combat';
import { GAME } from '../../shared/constants/gameplay';
import { ECONOMY } from '../../shared/economy';
import { METEOR } from '../../shared/meteors';
import { asteroidBodyInto, emptyContactBody, shipBodyInto } from '../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../shared/physics/contact';
import { hullImpactDamage } from '../../shared/physics/impact';
import { rockIsAnchored, rockTakesRam } from '../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { Position, Velocity } from '../../shared-types';
import type { Player } from '../entities/player/Player';
import type { Roid } from '../entities/roid/Roid';
import { fallingMeteors } from '../network/meteorField';
import { localHullRams } from '../network/prediction/localShipContacts';

export interface CollisionThreat {
  readonly id: string;
  readonly kind: 'meteor' | 'rock';
  /** Where the body is now, its radius and its velocity in world units per tick. */
  position: Position;
  velocity: Velocity;
  r: number;
  /** Seconds until the hull and the body touch. */
  seconds: number;
  /** The blow's weight in points of damage, before the hold takes its share. */
  cost: number;
  /** The fastest this approach has closed since it was last priced, in world units per tick. */
  closing: number;
  /** What it would take from this pilot as they are now. */
  readonly stakes: { ore: number; hull: number; downs: boolean };
  /** The HUD calls it out loud; every other threat is told by its arc and its glow alone. */
  called: boolean;
  /** Where the hull will be when they touch. */
  readonly meet: { x: number; y: number };
  /** 0..1 how much of the warning time is gone. */
  urgency: number;
  /** 0..1 easing in as the warning opens and out as the course clears. */
  level: number;
  /** The course met the hull this frame; a threat on its way out keeps its last count. */
  live: boolean;
  /** Milliseconds the course has met the hull without a break. */
  held: number;
  /** Milliseconds what it would take has been worth calling, without a break. */
  worthFor: number;
}

/** A blow this heavy is a crash and closes an arc on the ship; a lighter knock only lights the rock. */
export const HEAVY_THREAT = 20;
/** How long before contact each kind of blow is told, in seconds. */
const WARNING_SECONDS = { meteor: 3.2, crash: 1.5, knock: 0.8 } as const;
/** A rock that would spill at least this much ore is worth a call. */
const CALL_ORE = 150;
/**
 * A rock's course and what it would take must hold this long before it is called out loud: steering
 * past it is not a crash, and two rocks that line up for an instant are not one blow.
 */
const CALL_CONFIRM_MS = 220;
/** Damage doubles at a fixed speed, so a blow this close under it is told as the harder one. */
const SPEED_MARGIN = 1.08;
/**
 * A price told on the way in stands until the pilot has braked away this share of the closing
 * speed. Slopes under the ship move its speed by less, so they never make the figure flicker.
 */
const EASED_OFF = 0.3;
/** Rocks that land this soon after the first are told as one blow. */
const TOGETHER_SECONDS = 0.7;
/** With less time than this left a call only talks over the blow: too late to read it and steer. */
const CALL_LEAST_SECONDS = 0.8;
/** Two calls for rocks are at least this far apart. */
const CALL_GAP_MS = 2000;
/** Calls for cargo alone are this few in any such stretch; one that would down the pilot may add to them. */
const CALLS_PER_WINDOW = 2;
const CALL_WINDOW_MS = 18_000;
/** A course must hold this long before it is called, so a turn across a rock never blinks. */
const CONFIRM_MS = 90;
const EASE_IN_MS = 110;
const EASE_OUT_MS = 260;
/** A threat last seen this close to the hull met it. */
export const LANDED_SECONDS = 0.12;
/** Slack round the hull: a meteor that grazes past this close is still called. */
const METEOR_SLACK = 8;
/** Nothing rock-sized further off than this can arrive inside the longest rock warning. */
const ROCK_SEARCH = 900;
/** A meteor that crossed this close to the hull and missed was dodged. */
const DODGE_REACH = 210;

const hull = emptyContactBody();
const rock = emptyContactBody();
const contact = emptyContactResult();
const still = { x: 0, y: 0 };

/** Ticks until two discs `reach` apart at contact touch on straight paths, or NaN when they never do. */
function ticksToContact(
  dx: number,
  dy: number,
  vx: number,
  vy: number,
  reach: number,
  slack: number
): number {
  const speedSquared = vx * vx + vy * vy;
  const closing = -(dx * vx + dy * vy);
  if (closing <= 0 || speedSquared < 1e-6) {
    return Number.NaN;
  }
  const gapSquared = dx * dx + dy * dy;
  if (gapSquared <= reach * reach) {
    return 0;
  }
  const missSquared = gapSquared - (closing * closing) / speedSquared;
  const wide = reach + slack;
  if (missSquared > wide * wide) {
    return Number.NaN;
  }
  const inside = Math.max(0, reach * reach - missSquared);
  return (closing - Math.sqrt(inside * speedSquared)) / speedSquared;
}

/** The ore a blow would knock out: the hold takes it before the hull does (`ShipDamage.apply`). */
function oreLoss(cost: number, local: Player): number {
  return Math.min(Math.max(0, Math.floor(local.cargo)), Math.ceil(cost * ECONOMY.cargoPointsPerHp));
}

function hullLoss(cost: number, local: Player): number {
  return Math.max(0, cost - oreLoss(cost, local) / ECONOMY.cargoPointsPerHp);
}

/** What a blow of this weight would take from the pilot as they are now. */
function price({ stakes }: CollisionThreat, cost: number, local: Player): void {
  stakes.ore = oreLoss(cost, local);
  stakes.hull = hullLoss(cost, local);
  stakes.downs = stakes.hull >= local.ship.health;
}

class CollisionCourse {
  private readonly known = new Map<string, CollisionThreat>();
  private readonly ordered: CollisionThreat[] = [];
  /** Meteors that were on course for this hull, and whether they have since passed it. */
  private readonly called = new Set<string>();
  private lastNow = Number.NaN;
  private dodged = Number.NEGATIVE_INFINITY;
  /** When rocks were last called, oldest first. */
  private readonly rockCalls: number[] = [];

  /** Read the paths for this frame. */
  observe(local: Player, roids: readonly Roid[], now: number): void {
    const elapsed = Number.isNaN(this.lastNow) ? 0 : Math.max(0, Math.min(100, now - this.lastNow));
    this.lastNow = now;
    for (const threat of this.known.values()) {
      threat.live = false;
    }
    const ship = local.ship;
    const flying =
      ship.health > 0 &&
      !ship.exploding &&
      !ship.furnaceTransit &&
      !ship.rescue &&
      (ship.downedUntil ?? 0) === 0;
    if (flying) {
      if (
        !isCombatantImmune({
          exploding: ship.exploding,
          health: ship.health,
          blinkCount: ship.blinkCount,
          spawnProtectionTimer: local.serverSpawnProtectionTimer,
          overlayHold: ship.movementLocked,
        })
      ) {
        this.readMeteors(local, now);
      }
      if (localHullRams(ship, local.serverSpawnProtectionTimer)) {
        this.readRocks(local, roids);
      }
    }
    this.settle(local, elapsed, now);
  }

  private readMeteors(local: Player, now: number): void {
    const ship = local.ship;
    const reach = METEOR.radius + hullRadiusForKit(ship.kitId);
    for (const meteor of fallingMeteors()) {
      const dx = meteor.position.x - ship.position.x;
      const dy = meteor.position.y - ship.position.y;
      const vx = meteor.velocity.x - ship.velocity.x;
      const vy = meteor.velocity.y - ship.velocity.y;
      const ticks = ticksToContact(dx, dy, vx, vy, reach, METEOR_SLACK);
      if (ticks <= WARNING_SECONDS.meteor * GAME.FPS) {
        this.called.add(meteor.id);
        this.note(meteor.id, 'meteor', meteor, meteor.r, ticks, METEOR.damage, local);
      } else if (this.called.has(meteor.id) && dx * vx + dy * vy > 0) {
        // It has gone by: called at this hull, and it missed.
        this.called.delete(meteor.id);
        if (dx * dx + dy * dy < DODGE_REACH * DODGE_REACH) {
          this.dodged = now;
        }
      }
    }
    if (this.called.size > METEOR.max * 2) {
      this.called.clear();
    }
  }

  private readRocks(local: Player, roids: readonly Roid[]): void {
    const ship = local.ship;
    const radius = hullRadiusForKit(ship.kitId);
    const horizon = WARNING_SECONDS.crash * GAME.FPS;
    for (const roid of roids) {
      const dx = roid.position.x - ship.position.x;
      const dy = roid.position.y - ship.position.y;
      if (
        Math.abs(dx) > ROCK_SEARCH ||
        Math.abs(dy) > ROCK_SEARCH ||
        roid.health <= 0 ||
        !rockTakesRam(ship, roid)
      ) {
        continue;
      }
      const reach = radius + roid.r;
      const vx = roid.velocity.x - ship.velocity.x;
      const vy = roid.velocity.y - ship.velocity.y;
      const ticks = ticksToContact(dx, dy, vx, vy, reach, 0);
      if (!(ticks <= horizon)) {
        continue;
      }
      // The blow itself, with the same contact the hull will resolve when they meet.
      const nx = dx + vx * ticks;
      const ny = dy + vy * ticks;
      const gap = Math.max(1e-6, Math.hypot(nx, ny));
      shipBodyInto(hull, ship, ship.kitId, radius);
      asteroidBodyInto(
        rock,
        {
          position: roid.position,
          velocity: roid.velocity,
          angularVelocity: 0,
          size: roid.r,
          ...(roid.material ? { material: roid.material } : {}),
        },
        rockIsAnchored(roid)
      );
      hull.position = still;
      hull.velocity = { x: ship.velocity.x, y: ship.velocity.y };
      rock.position = {
        x: (nx / gap) * (reach - 0.01),
        y: (ny / gap) * (reach - 0.01),
      };
      rock.velocity = { x: roid.velocity.x, y: roid.velocity.y };
      const cost = resolveContact(hull, rock, { fraction: 0, maxPush: 0, moves: 'both' }, contact)
        ? hullImpactDamage(contact.deltaA * SPEED_MARGIN)
        : 0;
      const seconds = cost >= HEAVY_THREAT ? WARNING_SECONDS.crash : WARNING_SECONDS.knock;
      if (cost > 0 && ticks <= seconds * GAME.FPS) {
        this.note(roid.id, 'rock', roid, roid.r, ticks, cost, local);
      }
    }
  }

  private note(
    id: string,
    kind: CollisionThreat['kind'],
    body: { position: Position; velocity: Velocity },
    r: number,
    ticks: number,
    cost: number,
    local: Player
  ): void {
    const { ship } = local;
    let threat = this.known.get(id);
    if (!threat) {
      threat = {
        id,
        kind,
        position: body.position,
        velocity: body.velocity,
        r,
        seconds: 0,
        cost,
        closing: 0,
        stakes: { ore: 0, hull: 0, downs: false },
        called: false,
        meet: { x: 0, y: 0 },
        urgency: 0,
        level: 0,
        live: true,
        held: 0,
        worthFor: 0,
      };
      this.known.set(id, threat);
    }
    const seconds = ticks / GAME.FPS;
    const span =
      kind === 'meteor'
        ? WARNING_SECONDS.meteor
        : threat.cost >= HEAVY_THREAT
          ? WARNING_SECONDS.crash
          : WARNING_SECONDS.knock;
    threat.position = body.position;
    threat.velocity = body.velocity;
    threat.r = r;
    threat.seconds = seconds;
    const closing = Math.hypot(
      body.velocity.x - ship.velocity.x,
      body.velocity.y - ship.velocity.y
    );
    if (closing < threat.closing * (1 - EASED_OFF)) {
      threat.closing = closing;
      threat.cost = cost;
    } else {
      threat.closing = Math.max(threat.closing, closing);
      threat.cost = Math.max(threat.cost, cost);
    }
    price(threat, threat.cost, local);
    threat.meet.x = ship.position.x + ship.velocity.x * ticks;
    threat.meet.y = ship.position.y + ship.velocity.y * ticks;
    threat.urgency = Math.max(0, Math.min(1, 1 - seconds / span));
    threat.live = true;
  }

  private settle(local: Player, elapsed: number, now: number): void {
    this.ordered.length = 0;
    for (const [id, threat] of this.known) {
      threat.held = threat.live ? threat.held + elapsed : 0;
      if (threat.live && (threat.held >= CONFIRM_MS || threat.level > 0)) {
        threat.level = Math.min(1, threat.level + elapsed / EASE_IN_MS);
      } else if (!threat.live) {
        // Averted, the call eases away. Landed, the hit speaks: a count of nothing left would only
        // talk over it.
        threat.level =
          threat.seconds < LANDED_SECONDS ? 0 : Math.max(0, threat.level - elapsed / EASE_OUT_MS);
        if (threat.level <= 0) {
          this.known.delete(id);
          continue;
        }
      }
      if (threat.level > 0) {
        this.ordered.push(threat);
      }
    }
    this.ordered.sort((a, b) => a.seconds - b.seconds || a.id.localeCompare(b.id));
    this.priceTogether(local);
    for (const threat of this.ordered) {
      const { downs, ore } = threat.stakes;
      const worth = threat.live && (threat.kind === 'meteor' || downs || ore >= CALL_ORE);
      threat.worthFor = worth ? threat.worthFor + elapsed : 0;
      threat.called ||= worth && this.mayCall(threat, now);
    }
  }

  /** Two rocks the hull could take one at a time can still down it together: the first one says so. */
  private priceTogether(local: Player): void {
    const first = this.ordered.find((threat) => threat.live && threat.cost >= HEAVY_THREAT);
    if (first === undefined || first.stakes.downs) {
      return;
    }
    let cost = 0;
    for (const { live, seconds, cost: each } of this.ordered) {
      cost += live && seconds - first.seconds <= TOGETHER_SECONDS ? each : 0;
    }
    if (hullLoss(cost, local) >= local.ship.health) {
      price(first, cost, local);
    }
  }

  /** Whether to say this one out loud now, which a rock may only do after a gap since the last. */
  private mayCall(threat: CollisionThreat, now: number): boolean {
    if (threat.kind === 'meteor') {
      return true;
    }
    if (threat.worthFor < CALL_CONFIRM_MS || threat.seconds < CALL_LEAST_SECONDS) {
      return false;
    }
    while (now - (this.rockCalls[0] ?? now) > CALL_WINDOW_MS) {
      this.rockCalls.shift();
    }
    const last = this.rockCalls.at(-1) ?? Number.NEGATIVE_INFINITY;
    if (
      now - last < CALL_GAP_MS ||
      (!threat.stakes.downs && this.rockCalls.length >= CALLS_PER_WINDOW)
    ) {
      return false;
    }
    this.rockCalls.push(now);
    return true;
  }

  /** Every body on course for the hull, soonest first. */
  threats(): readonly CollisionThreat[] {
    return this.ordered;
  }

  threat(id: string): CollisionThreat | undefined {
    const known = this.known.get(id);
    return known !== undefined && known.level > 0 ? known : undefined;
  }

  /** The soonest called blow still on course: what the call-out, the tone and the screen edge speak for. */
  imminent(): CollisionThreat | undefined {
    return this.ordered.find((threat) => threat.live && threat.called);
  }

  /** When the last meteor called on this hull went by without landing. */
  dodgedAt(): number {
    return this.dodged;
  }

  reset(): void {
    this.known.clear();
    this.ordered.length = 0;
    this.called.clear();
    this.lastNow = Number.NaN;
    this.dodged = Number.NEGATIVE_INFINITY;
    this.rockCalls.length = 0;
  }
}

/** The one course every painter reads; `drawGame` observes it before the scene is built. */
export const collisionCourse = new CollisionCourse();
