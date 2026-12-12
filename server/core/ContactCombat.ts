import { checkBoundaryCollision } from '../../shared/boundary';
import { isCombatantImmune } from '../../shared/combat';
import { DAMAGE } from '../../shared/constants/gameplay';
import {
  asteroidBodyInto,
  emptyContactBody,
  HULL_SEPARATION,
  ROCK_SEPARATION,
  type Separation,
  shipBodyInto,
} from '../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../shared/physics/contact';
import { hullImpactDamage, IMPACT, rockBreaksOnImpact } from '../../shared/physics/impact';
import {
  hullRams,
  POSE_CONTACT,
  rockIsAnchored,
  rockTakesRam,
  SHIP_CONTACT,
} from '../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { AsteroidData, Velocity } from '../../shared-types';
import { towedCargoId } from './BeltPhysics';
import type { GameEntity } from './EntityManager';
import type { PoseKinematics } from './PlayerMotionService';
import type { AppliedAsteroidHit, CombatBroadcast, CombatSink, ContactCombatInputs } from './types';

/** Hulls bump without separating by force: two pilots only push apart while closing. */
const HULL_BUMP: Separation = { fraction: 0, maxPush: 0 };

/**
 * Frames before the same two hulls bump again, or the same hull rams the same
 * rock again. A pilot feels a kick only once the snapshot carrying it
 * arrives, so the poses in flight still close on what they met; this keeps
 * one meeting to one blow. A contact inside the window still pushes the rock
 * (its pose renews the window), but deals no second damage or kick.
 */
const BUMP_COOLDOWN_FRAMES = 45;

const anchored = rockIsAnchored;

/** What a ram read from a pose leaves for the next frame: damage and a break. */
interface PendingRam {
  shipId: string;
  asteroidId: string;
  damage: number;
  breaks: boolean;
  /** The pilot rode a rail into the rock without its browser releasing it. */
  releaseRail: boolean;
}

/**
 * Owns authoritative hull contacts, towed-cargo contacts and combat result
 * delivery. Every contact is a physical one (`shared/physics/contact.ts`):
 * momentum moves both bodies, and the speed change each felt decides damage
 * and breaks (`shared/physics/impact.ts`).
 */
export class ContactCombat {
  private combatSink: CombatSink | null = null;
  private readonly first = emptyContactBody();
  private readonly second = emptyContactBody();
  private readonly contact = emptyContactResult();
  /** Scratch for pose contacts: the hull and the rock as the pose met it. */
  private readonly poseHull = emptyContactBody();
  private readonly poseRock = emptyContactBody();
  private readonly poseCandidates: AsteroidData[] = [];
  private pendingRams: PendingRam[] = [];
  /** Frame each hull pair last bumped, keyed `a|b` in entity order. */
  private readonly bumpedAt = new Map<string, number>();
  /** Frame each hull last rammed each rock from a pose, keyed `ship|rock`. */
  private readonly rammedAt = new Map<string, number>();

  constructor(private readonly inputs: ContactCombatInputs) {}

  public setSink(sink: CombatSink | null): void {
    this.combatSink = sink;
  }

  public emit(result: CombatBroadcast): void {
    this.combatSink?.(result);
  }

  /**
   * Server-owned hull, cargo and boundary resolution. Asteroid motion and
   * rock-rock contacts already ran (`updateMotion`, `BeltPhysics`).
   */
  public advance(): CombatBroadcast[] {
    const results: CombatBroadcast[] = [];
    const entities = this.inputs.actors.getAllEntities();
    for (const entity of entities) {
      const radius = hullRadiusForKit(entity.kitId);
      if (checkBoundaryCollision(entity.position, radius)) {
        const result = this.directedHit(entity.id, 'boundary', entity.health);
        if (result) {
          results.push(result);
        }
      }
    }

    const pickupBodyHits = this.inputs.collisions.collectAsteroidPickupHits(
      this.inputs.rocks.spatialIndex(),
      this.inputs.pickups.getAllPickups()
    );
    for (const hit of pickupBodyHits) {
      this.inputs.pickups.damage(hit.pickupId, DAMAGE.LASER_HIT);
    }

    const breaks: AppliedAsteroidHit[] = [];
    const destroyed = new Set<string>();
    this.settlePoseRams(results, breaks, destroyed);
    this.resolveRams(entities, results, breaks, destroyed);
    this.resolveCargoContacts(entities, breaks, destroyed);
    this.resolveHullBumps(entities);
    this.inputs.asteroidHits.emit(breaks);

    for (const attack of this.inputs.spiders.drainAttacks()) {
      if (!this.inputs.spiders.isAttackActive(attack)) {
        continue;
      }
      const target = this.inputs.actors.getEntity(attack.targetId);
      if (!target) {
        continue;
      }
      const result = this.directedHit(attack.targetId, attack.attackerId, target.health);
      if (result) {
        results.push(result);
      }
    }

    for (const result of results) {
      this.emit(result);
    }
    return results;
  }

  /**
   * Ship against rock, read from a pose its pilot's browser flew. The browser
   * already bounced its hull off the rock it predicts and keeps flying; this
   * repeats the contact against the server's rock, rewound to the tick the
   * pose was flown for, with the hull's velocity from before the pose. Returns
   * the fastest the hull can be moving afterwards, or undefined when the pose
   * touches nothing. With `commit` false nothing changes; with it the rock takes its
   * share of the blow at once, so later poses meet the knocked rock, and the
   * damage and any break wait for the next frame.
   *
   * A pose that sits within `SHIP_CONTACT.POSE_SKIN` of the rock counts only
   * when it shows the bounce: that is the contact the browser resolved
   * against a rock it predicted a few px off. A touching pose that shows no
   * bounce met a rock its browser did not predict, and is kicked instead.
   */
  public poseContact(
    actor: GameEntity,
    pose: PoseKinematics,
    incoming: Velocity,
    tick: number | undefined,
    commit: boolean
  ): number | undefined {
    if (
      !hullRams({
        immune: isCombatantImmune(actor),
        contourLocked: actor.contourLock !== null,
        contourTransit: Boolean(actor.contourTransit),
      })
    ) {
      return undefined;
    }
    const radius = hullRadiusForKit(actor.kitId);
    const rewind =
      tick === undefined
        ? 0
        : Math.max(0, Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, this.inputs.frame() - tick));
    const reach = radius + SHIP_CONTACT.POSE_SKIN + rewind * SHIP_CONTACT.REWIND_SEARCH_SPEED;
    const candidates = this.poseCandidates;
    candidates.length = 0;
    this.inputs.rocks.spatialIndex().visitNear(
      {
        minX: pose.position.x - reach,
        minY: pose.position.y - reach,
        maxX: pose.position.x + reach,
        maxY: pose.position.y + reach,
      },
      (rock) => {
        if (rock.health > 0 && rockTakesRam(actor, rock)) {
          candidates.push(rock);
        }
      }
    );
    const hull = this.poseHull;
    hull.position = { x: pose.position.x, y: pose.position.y };
    hull.velocity = { x: incoming.x, y: incoming.y };
    hull.spin = 0;
    let fastest: number | undefined;
    for (const rock of candidates) {
      const rockX = rock.position.x - rock.velocity.x * rewind;
      const rockY = rock.position.y - rock.velocity.y * rewind;
      const dx = rockX - pose.position.x;
      const dy = rockY - pose.position.y;
      const distance = Math.hypot(dx, dy);
      const touching = radius + rock.size;
      if (distance >= touching + SHIP_CONTACT.POSE_SKIN || distance < 1e-6) {
        continue;
      }
      if (distance >= touching) {
        const bounce =
          ((pose.velocity.x - incoming.x) * dx + (pose.velocity.y - incoming.y) * dy) / distance;
        if (bounce > -SHIP_CONTACT.BOUNCE_EVIDENCE) {
          continue;
        }
      }
      shipBodyInto(hull, hull, actor.kitId, Math.max(radius, distance - rock.size + 0.01));
      const body = asteroidBodyInto(this.poseRock, rock, anchored(rock));
      body.position = { x: rockX, y: rockY };
      const before = { x: rock.velocity.x, y: rock.velocity.y };
      if (!commit) {
        body.velocity = before;
      }
      const contact = this.contact;
      const hullBeforeX = hull.velocity.x;
      const hullBeforeY = hull.velocity.y;
      if (!resolveContact(hull, body, POSE_CONTACT, contact) || contact.impulse === 0) {
        continue;
      }
      fastest = Math.max(fastest ?? 0, Math.hypot(hull.velocity.x, hull.velocity.y));
      if (!commit) {
        continue;
      }
      // Poses already in flight when the blow landed still sit at the rock;
      // the rock takes their share, but one meeting is one ram.
      const pair = `${actor.id}|${rock.id}`;
      const fresh = !this.rammedAt.has(pair);
      this.rammedAt.set(pair, this.inputs.frame());
      // A rock the browser did not predict (another pilot's cargo, or one it
      // had a little off) left no bounce in the pose: the hull's share
      // reaches it as a kick instead.
      const shown =
        (pose.velocity.x - incoming.x) * contact.normalX +
        (pose.velocity.y - incoming.y) * contact.normalY;
      if (fresh && shown > -SHIP_CONTACT.BOUNCE_EVIDENCE) {
        this.inputs.motion.kick(actor.id, this.inputs.serverNow(), {
          x: hull.velocity.x - hullBeforeX,
          y: hull.velocity.y - hullBeforeY,
        });
      }
      if (!anchored(rock)) {
        // The blow landed `rewind` ticks ago: carry the rock on as if it had.
        rock.position.x += (rock.velocity.x - before.x) * rewind;
        rock.position.y += (rock.velocity.y - before.y) * rewind;
      }
      this.settleRock(rock, body.spin);
      if (!fresh) {
        continue;
      }
      this.inputs.impacts.record(contact, 'ship', 'rock');
      this.pendingRams.push({
        shipId: actor.id,
        asteroidId: rock.id,
        damage: hullImpactDamage(contact.deltaA),
        breaks: rockBreaksOnImpact(rock, contact.deltaB),
        releaseRail: actor.contourLock !== null,
      });
    }
    return fastest;
  }

  /** Damage, breaks and rail releases the poses since the last frame rammed into. */
  private settlePoseRams(
    results: CombatBroadcast[],
    breaks: AppliedAsteroidHit[],
    destroyed: Set<string>
  ): void {
    if (this.pendingRams.length === 0) {
      return;
    }
    const pending = this.pendingRams;
    this.pendingRams = [];
    const now = this.inputs.serverNow();
    for (const ram of pending) {
      if (ram.releaseRail) {
        this.inputs.motion.releaseContourLock(ram.shipId, now);
      }
      if (ram.damage > 0) {
        const result = this.directedHit(ram.shipId, 'asteroid', ram.damage);
        if (result) {
          results.push(result);
        }
      }
      if (ram.breaks && !destroyed.has(ram.asteroidId)) {
        this.breakRock(ram.asteroidId, ram.shipId, breaks, destroyed);
      }
    }
  }

  /**
   * Ship against rock for hulls the server moves itself: AI ships, and pilots
   * on a ride, in a handoff or between sockets. The hull is pushed clear at
   * once and both bodies take the impulse. A hard enough blow damages the hull
   * and shatters a light rock, while a heavy rock only tumbles away. Hulls
   * their own browser flies meet rocks through `poseContact` instead.
   */
  private resolveRams(
    entities: GameEntity[],
    results: CombatBroadcast[],
    breaks: AppliedAsteroidHit[],
    destroyed: Set<string>
  ): void {
    const serverFlown = entities.filter((entity) => !this.inputs.motion.clientFlies(entity.id));
    if (serverFlown.length === 0) {
      return;
    }
    const ramHits = this.inputs.collisions.collectShipAsteroidHits(
      serverFlown,
      this.inputs.rocks.spatialIndex(),
      (shipId, rock) => {
        const ship = this.inputs.actors.getEntity(shipId);
        return ship !== undefined && rockTakesRam(ship, rock);
      }
    );
    const now = this.inputs.serverNow();
    for (const hit of ramHits) {
      const ship = this.inputs.actors.getEntity(hit.shipId);
      const rock = this.inputs.rocks.getAsteroid(hit.asteroidId);
      if (!ship || !rock) {
        continue;
      }
      shipBodyInto(this.first, ship, ship.kitId, hullRadiusForKit(ship.kitId));
      asteroidBodyInto(this.second, rock, anchored(rock));
      const contact = this.contact;
      if (
        !resolveContact(this.first, this.second, HULL_SEPARATION, contact) ||
        (contact.impulse === 0 && contact.correction === 0)
      ) {
        continue;
      }
      this.settleRock(rock, this.second.spin);
      this.inputs.impacts.record(contact, 'ship', 'rock');
      this.inputs.motion.releaseContourLock(ship.id, now);
      const damage = hullImpactDamage(contact.deltaA);
      if (damage > 0) {
        const result = this.directedHit(ship.id, 'asteroid', damage);
        if (result) {
          results.push(result);
        }
      }
      if (!destroyed.has(rock.id) && rockBreaksOnImpact(rock, contact.deltaB)) {
        this.breakRock(rock.id, ship.id, breaks, destroyed);
      }
    }
  }

  /**
   * Towed cargo against whatever it swings into. A blow past
   * `IMPACT.CARGO_SMASH` shatters both rocks, scored to the towing crew, and
   * the cable drops; a softer one bounces the cargo off. A burning rock flies
   * itself and takes part in no contact.
   */
  private resolveCargoContacts(
    entities: GameEntity[],
    breaks: AppliedAsteroidHit[],
    destroyed: Set<string>
  ): void {
    const owners = new Map<string, string[]>();
    const cargoRocks: AsteroidData[] = [];
    for (const entity of entities) {
      const cargoId = towedCargoId(entity);
      const rock = cargoId === undefined ? undefined : this.inputs.rocks.getAsteroid(cargoId);
      if (!rock || rock.health <= 0 || rock.boost?.phase === 'burning') {
        continue;
      }
      const crew = owners.get(rock.id);
      if (crew) {
        crew.push(entity.id);
      } else {
        owners.set(rock.id, [entity.id]);
        cargoRocks.push(rock);
      }
    }
    const smashes: { cargoId: string; otherId: string; scorerId: string }[] = [];
    const settled = new Set<string>();
    const index = this.inputs.rocks.spatialIndex();
    for (const cargo of cargoRocks) {
      const scorerId = owners.get(cargo.id)?.[0];
      if (scorerId === undefined || destroyed.has(cargo.id)) {
        continue;
      }
      const touched: AsteroidData[] = [];
      index.visitNear(
        {
          minX: cargo.position.x - cargo.size,
          minY: cargo.position.y - cargo.size,
          maxX: cargo.position.x + cargo.size,
          maxY: cargo.position.y + cargo.size,
        },
        (other) => {
          const reach = cargo.size + other.size;
          if (
            other !== cargo &&
            !settled.has(other.id) &&
            !destroyed.has(other.id) &&
            other.health > 0 &&
            other.boost?.phase !== 'burning' &&
            (other.position.x - cargo.position.x) ** 2 +
              (other.position.y - cargo.position.y) ** 2 <
              reach * reach
          ) {
            touched.push(other);
          }
        }
      );
      for (const other of touched) {
        asteroidBodyInto(this.first, cargo);
        asteroidBodyInto(this.second, other, anchored(other));
        const contact = this.contact;
        if (
          !resolveContact(this.first, this.second, ROCK_SEPARATION, contact) ||
          (contact.impulse === 0 && contact.correction === 0)
        ) {
          continue;
        }
        this.settleRock(cargo, this.first.spin);
        this.settleRock(other, this.second.spin);
        this.inputs.impacts.record(contact, 'cargo', owners.has(other.id) ? 'cargo' : 'rock');
        if (Math.max(contact.deltaA, contact.deltaB) >= IMPACT.CARGO_SMASH) {
          smashes.push({ cargoId: cargo.id, otherId: other.id, scorerId });
        }
      }
      settled.add(cargo.id);
    }
    for (const smash of smashes) {
      for (const asteroidId of [smash.cargoId, smash.otherId]) {
        if (!destroyed.has(asteroidId)) {
          this.breakRock(asteroidId, smash.scorerId, breaks, destroyed);
        }
      }
    }
  }

  /**
   * Ship against ship: a gentle bump while two hulls close on each other, no
   * damage and no forced separation, so pilots parked together stay put. Each
   * hull's share reaches its pilot as a kick on the motion row; a pair bumps
   * once per meeting (`BUMP_COOLDOWN_FRAMES`).
   */
  private resolveHullBumps(entities: GameEntity[]): void {
    const now = this.inputs.serverNow();
    const frame = this.inputs.frame();
    for (const [pair, at] of this.bumpedAt) {
      if (frame - at >= BUMP_COOLDOWN_FRAMES) {
        this.bumpedAt.delete(pair);
      }
    }
    for (const [pair, at] of this.rammedAt) {
      if (frame - at >= BUMP_COOLDOWN_FRAMES) {
        this.rammedAt.delete(pair);
      }
    }
    for (let i = 0; i < entities.length; i++) {
      const a = entities[i];
      if (!a || isCombatantImmune(a) || a.contourTransit) {
        continue;
      }
      const radiusA = hullRadiusForKit(a.kitId);
      for (let j = i + 1; j < entities.length; j++) {
        const b = entities[j];
        if (!b || isCombatantImmune(b) || b.contourTransit) {
          continue;
        }
        const radiusB = hullRadiusForKit(b.kitId);
        const reach = radiusA + radiusB;
        if (
          (b.position.x - a.position.x) ** 2 + (b.position.y - a.position.y) ** 2 >=
          reach * reach
        ) {
          continue;
        }
        const pair = `${a.id}|${b.id}`;
        if (this.bumpedAt.has(pair)) {
          continue;
        }
        const aBefore = { x: a.velocity.x, y: a.velocity.y };
        const bBefore = { x: b.velocity.x, y: b.velocity.y };
        // Resolve on copies: the kick, not this frame, moves each hull.
        shipBodyInto(
          this.first,
          { position: a.position, velocity: { ...aBefore } },
          a.kitId,
          radiusA
        );
        shipBodyInto(
          this.second,
          { position: b.position, velocity: { ...bBefore } },
          b.kitId,
          radiusB
        );
        if (
          !resolveContact(this.first, this.second, HULL_BUMP, this.contact) ||
          this.contact.impulse === 0
        ) {
          continue;
        }
        this.bumpedAt.set(pair, frame);
        this.inputs.impacts.record(this.contact, 'ship', 'ship');
        this.inputs.motion.kick(a.id, now, {
          x: this.first.velocity.x - aBefore.x,
          y: this.first.velocity.y - aBefore.y,
        });
        this.inputs.motion.kick(b.id, now, {
          x: this.second.velocity.x - bBefore.x,
          y: this.second.velocity.y - bBefore.y,
        });
      }
    }
  }

  /** Write back a rock a hull or cargo contact moved: spin, rail, cells, and keep it awake. */
  private settleRock(rock: AsteroidData, spin: number): void {
    if (anchored(rock)) {
      return;
    }
    rock.angularVelocity = spin;
    if (rock.contourRider) {
      rock.contourRider = null;
    }
    this.inputs.rocks.refileContact(rock);
    this.inputs.rocks.wake(rock.id);
  }

  private breakRock(
    asteroidId: string,
    scorerId: string,
    breaks: AppliedAsteroidHit[],
    destroyed: Set<string>
  ): void {
    const applied = this.inputs.mining.apply(asteroidId, scorerId, 'collision');
    if (applied.applied && applied.outcome === 'destroyed') {
      destroyed.add(asteroidId);
      breaks.push(applied);
    }
  }

  public directedHit(targetId: string, attackerId: string, damage: number): CombatBroadcast | null {
    const outcome = this.inputs.damage.apply(targetId, attackerId, damage);
    if (!outcome.applied) {
      return null;
    }
    const broadcast: CombatBroadcast = {
      targetId,
      attackerId,
      damage,
      remainingHealth: outcome.entity.health,

      isDestroyed: outcome.isDestroyed,
      targetType: outcome.entity.type,
    };
    return broadcast;
  }
}
