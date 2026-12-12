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
import { hullRadiusForKit } from '../../shared/shipKits';
import type { AsteroidData } from '../../shared-types';
import { towedCargoId } from './BeltPhysics';
import type { GameEntity } from './EntityManager';
import type { AppliedAsteroidHit, CombatBroadcast, CombatSink, ContactCombatInputs } from './types';

/** Hulls bump without separating by force: two pilots only push apart while closing. */
const HULL_BUMP: Separation = { fraction: 0, maxPush: 0 };

function anchored(rock: AsteroidData): boolean {
  return rock.phenomenon?.kind === 'reflective';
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
   * Ship against rock. The hull is pushed clear at once and both bodies take
   * the impulse; the ship's new velocity reaches its pilot as a knockback. A
   * hard enough blow damages the hull and shatters a light rock, while a heavy
   * rock only tumbles away.
   */
  private resolveRams(
    entities: GameEntity[],
    results: CombatBroadcast[],
    breaks: AppliedAsteroidHit[],
    destroyed: Set<string>
  ): void {
    const ramHits = this.inputs.collisions.collectShipAsteroidHits(
      entities,
      this.inputs.rocks.spatialIndex(),
      (shipId, rock) =>
        rock.boost?.phase !== 'burning' && !this.isActiveHarpoonTarget(shipId, rock.id)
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
      this.inputs.motion.applyExternalImpulse(ship.id, now, ship.velocity);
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
   * damage and no forced separation, so pilots parked together stay put.
   */
  private resolveHullBumps(entities: GameEntity[]): void {
    const now = this.inputs.serverNow();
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
        shipBodyInto(this.first, a, a.kitId, radiusA);
        shipBodyInto(this.second, b, b.kitId, radiusB);
        if (
          !resolveContact(this.first, this.second, HULL_BUMP, this.contact) ||
          this.contact.impulse === 0
        ) {
          continue;
        }
        this.inputs.impacts.record(this.contact, 'ship', 'ship');
        this.inputs.motion.applyExternalImpulse(a.id, now, a.velocity);
        this.inputs.motion.applyExternalImpulse(b.id, now, b.velocity);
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

  /** An active Hauler harpoon lets its owner pass through that exact rock. */
  private isActiveHarpoonTarget(shipId: string, asteroidId: string): boolean {
    const ship = this.inputs.actors.getEntity(shipId);
    return ship?.kitId === 'hauler' && ship.harpoonTargetId === asteroidId;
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
