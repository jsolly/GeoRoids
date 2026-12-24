import { checkBoundaryCollision } from '../../shared/boundary';
import { isCombatantImmune } from '../../shared/combat';
import { DAMAGE } from '../../shared/constants/gameplay';
import {
  asteroidBodyInto,
  type ContactBody,
  emptyContactBody,
  fastestTravel,
  HULL_SEPARATION,
  ROCK_SEPARATION,
  shipBodyInto,
} from '../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../shared/physics/contact';
import { rockThereAt } from '../../shared/physics/fragments';
import { hullImpactDamage, IMPACT, rockBreaksOnImpact } from '../../shared/physics/impact';
import { type DriftingRock, driftRock } from '../../shared/physics/rockStep';
import {
  contactEndsRide,
  hullRams,
  IMPULSE_ONLY,
  resolvePoseContact,
  rockIsAnchored,
  rockTakesRam,
  SHIP_CONTACT,
} from '../../shared/physics/shipContact';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { AsteroidData, Position, Velocity } from '../../shared-types';
import { towedCargoId } from './BeltPhysics';
import type { GameEntity } from './EntityManager';
import type { PoseKinematics } from './PlayerMotionService';
import type { RockPast } from './RockPasts';
import type { AppliedAsteroidHit, CombatBroadcast, CombatSink, ContactCombatInputs } from './types';

/**
 * Frames before the same two hulls bump again, or the same hull rams the same
 * rock again. A pilot feels a kick only once the snapshot carrying it
 * arrives, so the poses in flight still close on what they met; this keeps
 * one meeting to one blow. A contact inside the window still pushes the rock
 * (its pose renews the window), but deals no second damage or kick.
 */
const BUMP_COOLDOWN_FRAMES = 45;

const anchored = rockIsAnchored;

/** Whether `actor`'s hull meets rocks now (`hullRams`). */
function ramsRocks(actor: GameEntity): boolean {
  return hullRams({
    immune: isCombatantImmune(actor),
    contourLocked: actor.contourLock !== null,
    contourTransit: Boolean(actor.contourTransit),
  });
}

/** What a ram read from a pose leaves for the next frame: damage and a break. */
interface PendingRam {
  shipId: string;
  asteroidId: string;
  damage: number;
  breaks: boolean;
}

/**
 * The fastest a hull going `velocity` can leave a bounce off `rock`, wherever
 * around the rock it met it. The browser bounced off a rock it had a few px
 * off, so it can have struck a different side of it, and a graze costs a hull
 * far less speed than a blow square on. Over every side, the bounce
 * `v - c (w . n) n`, for `w` the hull's velocity against the rock, sweeps a
 * circle: `v - c w / 2` out by `c |w| / 2`. Every figure is the server's own,
 * never the speed the pose reports.
 */
function fastestBounce(hull: ContactBody, velocity: Velocity, rock: ContactBody): number {
  const share =
    ((1 + Math.max(hull.restitution, rock.restitution)) * hull.invMass) /
    (hull.invMass + rock.invMass);
  const wx = velocity.x - rock.velocity.x;
  const wy = velocity.y - rock.velocity.y;
  return (
    Math.hypot(velocity.x - (share * wx) / 2, velocity.y - (share * wy) / 2) +
    (share * Math.hypot(wx, wy)) / 2
  );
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
  private readonly poseRockDrift: DriftingRock = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    angularVelocity: 0,
  };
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
   * repeats the contact against the server's rock, run back or on to the tick the
   * pose was flown for, with the hull's velocity from before the pose. Returns
   * the fastest the hull can be moving afterwards, or undefined when the pose
   * touches nothing. With `commit` false nothing changes; with it the rock takes its
   * share of the blow at once, so later poses meet the knocked rock, and the
   * damage and any break wait for the next frame.
   *
   * A pose within `SHIP_CONTACT.POSE_SKIN` of a rock counts when it names that
   * rock among its bounces: the contact its browser resolved against a rock it
   * predicted a few px off. A pose inside a rock it does not name met one its
   * browser did not predict, and is kicked instead.
   *
   * How fast the hull left a bounce its browser resolved is judged from the
   * server's own figures for every side of the rock (`fastestBounce`): a rock a
   * few px off is struck somewhere else, and one that carries the hull along
   * may leave nothing for the server's own contact to resolve.
   */
  public poseContact(
    actor: GameEntity,
    pose: PoseKinematics,
    incoming: Velocity,
    tick: number | undefined,
    commit: boolean
  ): number | undefined {
    if (!ramsRocks(actor)) {
      return undefined;
    }
    const radius = hullRadiusForKit(actor.kitId);
    const flownFor = tick ?? this.inputs.frame();
    const rewind = tick === undefined ? 0 : this.poseAge(tick);
    const reach =
      radius +
      SHIP_CONTACT.POSE_SKIN +
      fastestTravel(SHIP_CONTACT.REWIND_SEARCH_SPEED, Math.abs(rewind));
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
        if (rock.health > 0 && rockThereAt(rock, flownFor) && rockTakesRam(actor, rock)) {
          candidates.push(rock);
        }
      }
    );
    // The hull's velocity before the pose; each rock it meets changes it in turn.
    const hull = this.poseHull;
    const velocity = { x: incoming.x, y: incoming.y };
    let fastest: number | undefined;
    for (const rock of candidates) {
      const drift = this.poseRockDrift;
      const body = this.rockAt({ ...rock, rock }, -rewind);
      const contact = this.contact;
      const share = { x: velocity.x, y: velocity.y };
      const bounced = pose.bounced?.includes(rock.id) === true;
      // Before the blow slows the rock.
      const left = bounced ? this.bounceSpeed(actor, pose.position, velocity, body) : undefined;
      const met = resolvePoseContact(hull, pose, velocity, actor, body, bounced, contact);
      const pair = `${actor.id}|${rock.id}`;
      if (left !== undefined) {
        fastest = Math.max(fastest ?? 0, left);
      }
      if (met === 'none') {
        if (left !== undefined && commit) {
          // Still the same meeting, however long the rock pushes.
          this.rammedAt.set(pair, this.inputs.frame());
        }
        continue;
      }
      fastest ??= 0;
      if (!commit) {
        continue;
      }
      // Poses already in flight when the blow landed still sit at the rock;
      // the rock takes their share, but one meeting is one ram.
      const fresh = !this.rammedAt.has(pair);
      this.rammedAt.set(pair, this.inputs.frame());
      // A contact the browser missed left no bounce in the pose: the hull's
      // share, the change this rock made to the velocity the server held
      // before the pose, reaches it as a kick instead, which ends a rail ride
      // too (`PlayerMotionReconciliation`).
      if (fresh && met === 'missed') {
        this.inputs.motion.kick(actor.id, this.inputs.serverNow(), {
          x: velocity.x - share.x,
          y: velocity.y - share.y,
        });
      }
      if (!anchored(rock)) {
        this.inputs.rocks.pasts.note(rock);
        // The blow landed `rewind` ticks ago: carry the rock to now as if it had.
        drift.angularVelocity = body.spin;
        driftRock(drift, rewind);
        rock.position.x = drift.position.x;
        rock.position.y = drift.position.y;
        rock.velocity.x = drift.velocity.x;
        rock.velocity.y = drift.velocity.y;
      }
      this.settleRock(rock, drift.angularVelocity);
      if (!fresh) {
        continue;
      }
      this.inputs.impacts.record(contact, 'ship', 'rock');
      this.pendingRams.push({
        shipId: actor.id,
        asteroidId: rock.id,
        damage: hullImpactDamage(contact.deltaA),
        breaks: rockBreaksOnImpact(rock, contact.deltaB),
      });
    }
    return fastest;
  }

  /**
   * The fastest the hull can be moving after `pose`: the contacts the server repeats
   * (`poseContact`), or a bounce off a rock the pose names on a course that rock has left since. A
   * browser meets a rock where it was heading until it hears otherwise. `behind` is the most steps
   * the page can be behind, so the furthest back a pose may say it was flown. Changes nothing.
   */
  public probePose(
    actor: GameEntity,
    pose: PoseKinematics,
    incoming: Velocity,
    tick: number | undefined,
    behind: number
  ): number | undefined {
    if (!ramsRocks(actor)) {
      return undefined;
    }
    let fastest = this.poseContact(actor, pose, incoming, tick, false);
    const now = this.inputs.frame();
    const flownFor = Math.max(now - Math.ceil(behind), tick ?? now);
    for (const id of pose.bounced ?? []) {
      const courses = [...this.inputs.rocks.pasts.unheardAt(flownFor, id)];
      const rock = this.inputs.rocks.getAsteroid(id);
      if (rock && rockTakesRam(actor, rock)) {
        // Its row tells the course it is on now.
        courses.push({ ...rock, rock, frame: now });
      }
      for (const course of courses) {
        if (!rockThereAt(course.rock, flownFor)) {
          continue;
        }
        const body = this.rockAt(course, flownFor - course.frame);
        const left = this.bounceSpeed(actor, pose.position, incoming, body);
        if (left !== undefined) {
          fastest = Math.max(fastest ?? 0, left);
        }
      }
    }
    return fastest;
  }

  /** The rock of `past` as a body where its free drift has it `ticks` ticks on, or back when negative. */
  private rockAt(
    past: Pick<RockPast, 'rock' | 'position' | 'velocity' | 'angularVelocity'>,
    ticks: number
  ): ContactBody {
    // A copy: the row itself stays where it is.
    const { rock, position, velocity } = past;
    const drift = this.poseRockDrift;
    drift.position.x = position.x;
    drift.position.y = position.y;
    drift.velocity.x = velocity.x;
    drift.velocity.y = velocity.y;
    drift.angularVelocity = past.angularVelocity;
    drift.fragment = rock.fragment;
    driftRock(drift, ticks);
    const body = asteroidBodyInto(this.poseRock, rock, anchored(rock));
    body.position = drift.position;
    body.velocity = drift.velocity;
    body.spin = drift.angularVelocity;
    return body;
  }

  /**
   * The fastest `actor`'s hull, going `velocity` before a pose at `position`,
   * can have left a bounce off `rock` (`fastestBounce`), or undefined when the
   * pose is not beside the rock.
   */
  private bounceSpeed(
    actor: GameEntity,
    position: Position,
    velocity: Velocity,
    rock: ContactBody
  ): number | undefined {
    const radius = hullRadiusForKit(actor.kitId);
    const distance = Math.hypot(position.x - rock.position.x, position.y - rock.position.y);
    if (distance >= radius + rock.radius + SHIP_CONTACT.POSE_SKIN) {
      return undefined;
    }
    const hull = shipBodyInto(
      this.poseHull,
      { position, velocity, loadout: actor.loadout },
      actor.kitId,
      radius
    );
    return fastestBounce(hull, velocity, rock);
  }

  /**
   * How many ticks the rocks are run back to meet a pose flown for `tick`, as
   * its browser met them. The poses read between two frames are flown for the
   * next and meet the rocks carried on to it (a negative age): a rock that
   * drifts across a hull's path is a few px somewhere else by then. One read
   * earlier still, as when the connection's trip has just got shorter, meets
   * them at most the jitter window on.
   */
  private poseAge(tick: number): number {
    return Math.max(
      -PLAYER_MOTION.poseLeadFrames,
      Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, this.inputs.frame() - tick)
    );
  }

  /** Damage and breaks the poses since the last frame rammed into. */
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
    for (const ram of pending) {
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
   * on a ride or between sockets. The hull is pushed clear at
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
      if (contactEndsRide(contact)) {
        this.inputs.motion.releaseContourLock(ship.id, now);
      }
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
   * Towed cargo against whatever it swings into. A blow carrying
   * `IMPACT.CARGO_SMASH_IMPULSE` shatters both rocks, scored to the towing
   * crew, reports a smash impact, and the cable drops; a softer one bounces
   * the cargo off. Impulse, not speed change, decides: a rock flung hard on
   * its cable carries its momentum into the blow. A burning rock flies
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
        const smash = contact.impulse >= IMPACT.CARGO_SMASH_IMPULSE;
        this.inputs.impacts.record(
          contact,
          'cargo',
          owners.has(other.id) ? 'cargo' : 'rock',
          smash
        );
        if (smash) {
          smashes.push({ cargoId: cargo.id, otherId: other.id, scorerId });
        }
      }
      settled.add(cargo.id);
    }
    for (const smash of smashes) {
      for (const asteroidId of [smash.cargoId, smash.otherId]) {
        if (!destroyed.has(asteroidId)) {
          this.breakRock(asteroidId, smash.scorerId, breaks, destroyed, true);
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
        const aBefore = this.inputs.motion.kickedVelocity(a);
        const bBefore = this.inputs.motion.kickedVelocity(b);
        // Resolve on copies: the kick, not this frame, moves each hull.
        shipBodyInto(
          this.first,
          { position: a.position, velocity: { ...aBefore }, loadout: a.loadout },
          a.kitId,
          radiusA
        );
        shipBodyInto(
          this.second,
          { position: b.position, velocity: { ...bBefore }, loadout: b.loadout },
          b.kitId,
          radiusB
        );
        if (
          // Two pilots only push apart while closing, never by force.
          !resolveContact(this.first, this.second, IMPULSE_ONLY, this.contact) ||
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
    destroyed: Set<string>,
    smash = false
  ): void {
    const applied = this.inputs.mining.apply(asteroidId, scorerId, 'collision');
    if (applied.applied && applied.outcome === 'destroyed') {
      destroyed.add(asteroidId);
      breaks.push(smash ? { ...applied, smash: true } : applied);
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
