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
import { fragmentSizeAt, rockThereAt } from '../../shared/physics/fragments';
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
import type { AsteroidData, Velocity } from '../../shared-types';
import { towedCargoId } from './BeltPhysics';
import type { GameEntity } from './EntityManager';
import type { PoseFlight, PoseKinematics } from './PlayerMotionService';
import type { RockCourse } from './RockPasts';
import type { AppliedAsteroidHit, CombatBroadcast, CombatSink, ContactCombatInputs } from './types';

/**
 * Frames before the same two hulls bump again, or the same hull rams the same
 * rock again. A pilot feels a kick only once the snapshot carrying it
 * arrives, so the poses in flight still close on what they met; this keeps
 * one meeting to one blow. A contact inside the window still pushes the rock
 * (its pose renews the window), but deals no second damage or kick.
 */
const BUMP_COOLDOWN_FRAMES = 45;

/** Whether `actor`'s hull meets rocks now (`hullRams`). */
function ramsRocks(actor: GameEntity): boolean {
  return hullRams({
    immune: isCombatantImmune(actor),
    contourLocked: actor.contourLock !== null,
    contourTransit: Boolean(actor.contourTransit),
  });
}

/**
 * One hull at one rock, from the first pose that shows them touching until none has for
 * `BUMP_COOLDOWN_FRAMES`. However often they touch meanwhile, one rock can only throw a hull so fast.
 */
interface Meeting {
  /** The frame a pose last showed them touching. */
  at: number;
  /**
   * The fastest the hull came at the rock of its own: its speed before their first touch, or what
   * its engine makes, in px a tick.
   */
  from: number;
  /** The fastest the rock was going at any of them. */
  rockSpeed: number;
  /** How many of the server's kicks the hull had felt: another begins the meeting afresh. */
  readonly kicked: number;
  /** Whether the hull has rammed the rock yet, as the server has it. */
  rammed: boolean;
}

/** How a hull came at a rock: its velocity before, and the fastest its own engine flies it there. */
interface Approach {
  readonly velocity: Velocity;
  readonly cruise: number;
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
  /** The hulls and rocks poses have shown touching lately, keyed `ship|rock`. */
  private readonly meetings = new Map<string, Meeting>();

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
   * The tick a pose was flown for, no further from now than a page can be: at most `behind` steps
   * back, and no more ahead than the jitter window. The rest of the pose's contacts take this figure,
   * never the pose's own, which is only its pilot's word: rocks are run tick by tick to it, and the
   * further from now, the more places a rock has ever been or will be.
   */
  public flownFor(tick: number | undefined, behind: number): number {
    const now = this.inputs.frame();
    return Math.min(
      now + PLAYER_MOTION.poseLeadFrames,
      Math.max(now - Math.ceil(behind), tick ?? now)
    );
  }

  /**
   * Ship against rock, read from a pose its pilot's browser flew for `tick` (`flownFor`). The browser
   * already bounced its hull off the rock it predicts and keeps flying; this
   * repeats the contact against the server's rock, run back or on to that tick,
   * with the hull's velocity from before the pose. Returns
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
   * may leave nothing for the server's own contact to resolve. A browser meets a rock where it was
   * heading until it hears otherwise, so a bounce off any course the page may still have the rock on
   * counts too (`AsteroidManager.coursesAt`).
   */
  public poseContact(
    actor: GameEntity,
    pose: PoseKinematics,
    { incoming, tick, cruise }: PoseFlight,
    commit: boolean
  ): number | undefined {
    if (!ramsRocks(actor)) {
      return undefined;
    }
    let fastest: number | undefined;
    // Before any blow of this pose turns the rocks.
    for (const id of new Set(pose.bounced)) {
      const rock = this.inputs.rocks.getAsteroid(id);
      const row = rock && rockTakesRam(actor, rock) ? rock : undefined;
      for (const course of this.inputs.rocks.coursesAt(tick, id, row)) {
        if (rockThereAt(course.rock, tick)) {
          const body = this.rockAt(course, tick);
          const left = this.bounceSpeed(
            actor,
            pose,
            { velocity: incoming, cruise },
            id,
            body,
            commit
          );
          fastest = left === undefined ? fastest : Math.max(fastest ?? 0, left);
        }
      }
    }
    const radius = hullRadiusForKit(actor.kitId);
    const now = this.inputs.frame();
    const rewind = Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, now - tick);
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
        if (rock.health > 0 && rockThereAt(rock, tick) && rockTakesRam(actor, rock)) {
          candidates.push(rock);
        }
      }
    );
    // The hull's velocity before the pose; each rock it meets changes it in turn.
    const hull = this.poseHull;
    const velocity = { x: incoming.x, y: incoming.y };
    for (const rock of candidates) {
      const body = this.rockAt({ ...rock, rock, frame: now }, now - rewind);
      const contact = this.contact;
      const share = { x: velocity.x, y: velocity.y };
      const came = { velocity: share, cruise };
      const bounced = pose.bounced?.includes(rock.id) === true;
      // Before the blow slows the rock.
      const left = bounced
        ? this.bounceSpeed(actor, pose, { velocity, cruise }, rock.id, body, commit)
        : undefined;
      if (left !== undefined) {
        fastest = Math.max(fastest ?? 0, left);
      }
      const rockSpeed = Math.hypot(body.velocity.x, body.velocity.y);
      const met = resolvePoseContact(hull, pose, velocity, actor, body, bounced, contact);
      if (met === 'none') {
        if (left !== undefined && commit) {
          // Still the same meeting, however long the rock pushes.
          this.meet(actor, pose, came, rock.id, rockSpeed).rammed = true;
        }
        continue;
      }
      fastest ??= 0;
      if (!commit) {
        continue;
      }
      // Poses already in flight when the blow landed still sit at the rock;
      // the rock takes their share, but one meeting is one ram.
      const meeting = this.meet(actor, pose, came, rock.id, rockSpeed);
      const fresh = !meeting.rammed;
      meeting.rammed = true;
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
      if (!rockIsAnchored(rock)) {
        const carried = (): boolean => {
          // The blow landed `rewind` ticks ago: carry the rock to now as if it had.
          const drift = this.poseRockDrift;
          drift.angularVelocity = body.spin;
          driftRock(drift, rewind);
          rock.position.x = drift.position.x;
          rock.position.y = drift.position.y;
          rock.velocity.x = drift.velocity.x;
          rock.velocity.y = drift.velocity.y;
          rock.angularVelocity = drift.angularVelocity;
          return true;
        };
        this.inputs.rocks.turn([rock], carried, tick);
      }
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

  /** The rock on `course` as a body where its free drift has it on `tick`, as big as it is then. */
  private rockAt(course: RockCourse, tick: number): ContactBody {
    // A copy: the row itself stays where it is.
    const { rock, position, velocity } = course;
    const drift = this.poseRockDrift;
    drift.position.x = position.x;
    drift.position.y = position.y;
    drift.velocity.x = velocity.x;
    drift.velocity.y = velocity.y;
    drift.angularVelocity = course.angularVelocity;
    drift.fragment = rock.fragment;
    driftRock(drift, tick - course.frame);
    const size = rock.fragment ? fragmentSizeAt(rock.fragment, tick) : rock.size;
    const body = asteroidBodyInto(this.poseRock, { ...rock, size }, rockIsAnchored(rock));
    body.position = drift.position;
    body.velocity = drift.velocity;
    body.spin = drift.angularVelocity;
    return body;
  }

  /**
   * The fastest `actor`'s hull, that `came` at the rock so before `pose`,
   * can have left a bounce off rock `id`, met as `body` (`fastestBounce`), or undefined when the
   * pose is not beside it. Nor can one meeting ever give the hull more than twice the rock's speed:
   * in the rock's own frame no bounce leaves a hull faster than it came. Without that a page could
   * claim bounce after bounce off one rock, each a little faster than the last. With `commit` the
   * meeting is remembered.
   */
  private bounceSpeed(
    actor: GameEntity,
    pose: PoseKinematics,
    came: Approach,
    id: string,
    body: ContactBody,
    commit: boolean
  ): number | undefined {
    const radius = hullRadiusForKit(actor.kitId);
    const { position } = pose;
    const distance = Math.hypot(position.x - body.position.x, position.y - body.position.y);
    if (distance >= radius + body.radius + SHIP_CONTACT.POSE_SKIN) {
      return undefined;
    }
    const hull = shipBodyInto(
      this.poseHull,
      { position, velocity: came.velocity, loadout: actor.loadout },
      actor.kitId,
      radius
    );
    const rockSpeed = Math.hypot(body.velocity.x, body.velocity.y);
    const meeting = commit
      ? this.meet(actor, pose, came, id, rockSpeed)
      : this.meetingOf(actor, pose, came, id, rockSpeed);
    return Math.min(
      fastestBounce(hull, came.velocity, body),
      meeting.from + 2 * Math.max(meeting.rockSpeed, rockSpeed)
    );
  }

  /** The meeting `pose` belongs to: the one under way, or the one its hull begins as it `came`. */
  private meetingOf(
    actor: GameEntity,
    pose: PoseKinematics,
    came: Approach,
    id: string,
    rockSpeed: number
  ): Meeting {
    const running = this.meetings.get(`${actor.id}|${id}`);
    const kicked = pose.kicked ?? 0;
    if (running && kicked <= running.kicked) {
      return { ...running, from: Math.max(running.from, came.cruise) };
    }
    return {
      at: this.inputs.frame(),
      from: Math.max(Math.hypot(came.velocity.x, came.velocity.y), came.cruise),
      rockSpeed,
      kicked,
      rammed: running?.rammed ?? false,
    };
  }

  /** `meetingOf`, remembered as touching now. */
  private meet(
    actor: GameEntity,
    pose: PoseKinematics,
    came: Approach,
    id: string,
    rockSpeed: number
  ): Meeting {
    const meeting = this.meetingOf(actor, pose, came, id, rockSpeed);
    meeting.at = this.inputs.frame();
    meeting.rockSpeed = Math.max(meeting.rockSpeed, rockSpeed);
    this.meetings.set(`${actor.id}|${id}`, meeting);
    return meeting;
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
      asteroidBodyInto(this.second, rock, rockIsAnchored(rock));
      const contact = this.contact;
      const turned = this.inputs.rocks.turn([rock], () => {
        if (
          !resolveContact(this.first, this.second, HULL_SEPARATION, contact) ||
          (contact.impulse === 0 && contact.correction === 0)
        ) {
          return false;
        }
        rock.angularVelocity = this.second.spin;
        return true;
      });
      if (!turned) {
        continue;
      }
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
        asteroidBodyInto(this.second, other, rockIsAnchored(other));
        const contact = this.contact;
        const turned = this.inputs.rocks.turn([cargo, other], () => {
          if (
            !resolveContact(this.first, this.second, ROCK_SEPARATION, contact) ||
            (contact.impulse === 0 && contact.correction === 0)
          ) {
            return false;
          }
          cargo.angularVelocity = this.first.spin;
          other.angularVelocity = this.second.spin;
          return true;
        });
        if (!turned) {
          continue;
        }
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
    for (const [pair, { at }] of this.meetings) {
      if (frame - at >= BUMP_COOLDOWN_FRAMES) {
        this.meetings.delete(pair);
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
