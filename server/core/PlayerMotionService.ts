import type { WebSocket } from 'ws';
import { checkBoundaryCollision } from '../../shared/boundary';
import { GAME, SHIP } from '../../shared/constants/gameplay';
import { CONTOUR_BRIDGE, contourDraftMultiplier } from '../../shared/contourBridge';
import {
  CONTOUR_LOCK,
  canHopContour,
  contourLockDistance,
  contourLockGeometry,
  contourLockSpeed,
  contourRailVelocity,
  isContourLockState,
} from '../../shared/contourLock';
import { GAME_TICK_MS, MAX_CATCH_UP_TICKS, MAX_TICK_DEBT_MS } from '../../shared/gameClock';
import { navigationCaptureRadius } from '../../shared/navigationSalvage';
import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import { capMotionVelocity, finiteMotionVector, PLAYER_MOTION } from '../../shared/playerMotion';
import { clearHaulerLatch } from '../../shared/shipAbilities';
import { hullRadiusForKit } from '../../shared/shipKits';
import { TERRAIN } from '../../shared/terrainConfig';
import { terrainSpeedLimit } from '../../shared/terrainTravel';
import type {
  ContourLockState,
  MotionKick,
  PlayerMotionState,
  Position,
  ResumeRefusal,
  RetryableResumeRefusal,
  Velocity,
} from '../../shared-types';
import type { GameEntity } from './EntityManager';

/** Which envelope check failed, with the numbers behind it.
 * Mostly diagnostics, but `check: 'boundary'` is gameplay-load-bearing:
 * `MessageHandler.applyBoundaryContact` reads it to apply the lethal wall rule.
 * The ordering that makes it safe to read lives on `failedEnvelopeCheck`. */
interface MotionEnvelopeRejection {
  check: 'velocity' | 'displacement' | 'boundary' | 'anchor' | 'rail';
  mode: PlayerMotionState['mode'];
  elapsedMs: number;
  /** Part of `elapsedMs` during which the server loop itself was blocked. */
  blockedMs: number;
  speed: number;
  velocity: number;
  displacement: number;
  credit: number;
}

interface ContourPoseRejection {
  reason: 'rail-distance' | 'rail-heading';
  position: Position;
  previousPosition: Position;
  velocity: Position;
  lock: ContourLockState;
  /** Height left to the rail's level at the last accepted pose, and at this one. */
  heightLeftBefore: number;
  heightLeft: number;
  allowedDistance: number;
  distance: number | null;
  gradientMagnitude: number;
  height: number;
  alignment: number | null;
}

/** A server-time span during which the event loop could not read any pose. */
interface BlockedSpan {
  from: number;
  to: number;
}

export type MotionOutcome =
  /** `blockedMs` is the server-blocked time this pose was credited beyond client silence. */
  | { ok: true; blockedMs: number }
  | {
      ok: false;
      error: string;
      /**
       * Set for a pose its browser sent before it heard of the epoch the
       * server has since opened: every epoch change leaves a trip's worth of
       * them in flight, so they are dropped without being a fault.
       */
      superseded?: true;
      envelope?: MotionEnvelopeRejection;
      contour?: ContourPoseRejection;
    };

/** A new motion session under its guest key, or why none opened. */
type MotionRegistration =
  | { ok: true; resumeToken: string; state: PlayerMotionState }
  | { ok: false; refusal: RetryableResumeRefusal; error: string };

/** A live session taken over by its guest key, or why the key took nothing over. */
type MotionResume =
  | { ok: true; actor: GameEntity; resumeToken: string; supersededSocket?: WebSocket }
  | { ok: false; refusal: Exclude<ResumeRefusal, 'capacity'>; error: string };

type FreePose = Pick<GameEntity, 'position' | 'velocity' | 'angle' | 'thrusting'> & {
  epoch: number;
  sequence: number;
  /** The server tick the browser flew this pose for; absent reads as the current tick. */
  tick?: number;
  contourLock?: ContourLockState | null;
  /** The rocks its browser bounced the hull off since the last pose, by id. */
  bounced?: readonly string[];
  /** How many of this epoch's kicks its browser has given the hull; absent reads as none. */
  kicked?: number;
};

/** Where a pose puts its hull, and the rocks it says the hull bounced off. */
export type PoseKinematics = Pick<FreePose, 'position' | 'bounced'>;

/**
 * Ship-on-rock contact for client-flown hulls, read from the poses this
 * service accepts (`ContactCombat`). The browser already resolved the contact
 * and keeps flying; the server repeats it against its own rocks, so the rock
 * takes its share, the hull takes damage, and the envelope learns how fast the
 * bounce may be. Nothing here moves the hull or opens an epoch.
 */
interface PoseContactPort {
  /**
   * The fastest `actor` can be moving after the contacts this pose shows, or
   * undefined when it touches nothing. `incoming` is the hull's velocity
   * before the pose. Changes nothing.
   */
  probe(
    actor: GameEntity,
    pose: PoseKinematics,
    incoming: Velocity,
    tick: number | undefined
  ): number | undefined;
  /** Apply the same contacts to the rocks, once the pose is accepted. */
  commit(
    actor: GameEntity,
    pose: PoseKinematics,
    incoming: Velocity,
    tick: number | undefined
  ): void;
}

/**
 * Extra speed the server lets a hull fly with after a contact or a kick. It
 * decays as the browser's own knockback limit does, once for each step the
 * hull has flown since the pose that showed the contact or felt the kick.
 */
interface Knockback {
  speed: number;
  /** When the server read that pose, later by however long the page has hung since. */
  at: number;
  /** Steps flown since, counted from the poses read (`flownFrames`). */
  steps: number;
}

/** A kick on its way to its pilot: no pose has said yet that the browser felt it. */
interface UnfeltKick extends Velocity {
  /** Its place in the epoch's running total (`MotionKick.count`). */
  count: number;
}

/** Poses remembered per pilot for its tow cable: half a second past the longest rewind. */
const FLOWN_POSES = SHIP_CONTACT.MAX_REWIND_TICKS + GAME.FPS / 2;

/**
 * The poses a pilot flew, by the tick each reports (`FreePose.tick`). A pose
 * reaches the server ahead of the frame it was flown for, so the tow cable
 * reads the hull where it was on the frame being run, as the browser that
 * predicts the same cable does from its own hull history.
 */
class FlownPoses {
  private readonly ticks = new Float64Array(FLOWN_POSES).fill(Number.NaN);
  private readonly values = new Float64Array(FLOWN_POSES * 4);
  private newest = Number.NaN;

  record(tick: number, position: Position, velocity: Velocity): void {
    const slot = tick % FLOWN_POSES;
    this.ticks[slot] = tick;
    this.values[slot * 4] = position.x;
    this.values[slot * 4 + 1] = position.y;
    this.values[slot * 4 + 2] = velocity.x;
    this.values[slot * 4 + 3] = velocity.y;
    this.newest = Number.isNaN(this.newest) ? tick : Math.max(this.newest, tick);
  }

  /**
   * The hull at `tick`: the newest pose flown at or before it carried on at its
   * velocity, or, when every remembered pose is newer, the oldest one within
   * reach run back along its velocity. False when nothing within
   * `SHIP_CONTACT.MAX_REWIND_TICKS` is remembered.
   */
  at(tick: number, out: { position: Position; velocity: Velocity }): boolean {
    if (Number.isNaN(this.newest)) {
      return false;
    }
    const reach = SHIP_CONTACT.MAX_REWIND_TICKS;
    let from = Number.NaN;
    for (let t = Math.min(tick, this.newest); t >= tick - reach; t--) {
      if (this.ticks[t % FLOWN_POSES] === t) {
        from = t;
        break;
      }
    }
    if (Number.isNaN(from)) {
      for (let t = tick + 1; t <= Math.min(this.newest, tick + reach); t++) {
        if (this.ticks[t % FLOWN_POSES] === t) {
          from = t;
          break;
        }
      }
    }
    if (Number.isNaN(from)) {
      return false;
    }
    const slot = (from % FLOWN_POSES) * 4;
    const vx = this.values[slot + 2] ?? 0;
    const vy = this.values[slot + 3] ?? 0;
    out.position.x = (this.values[slot] ?? 0) + vx * (tick - from);
    out.position.y = (this.values[slot + 1] ?? 0) + vy * (tick - from);
    out.velocity.x = vx;
    out.velocity.y = vy;
    return true;
  }

  clear(): void {
    this.ticks.fill(Number.NaN);
    this.newest = Number.NaN;
  }
}

interface Session {
  actor: GameEntity;
  socket?: WebSocket | undefined;
  token: string;
  epoch: number;
  mode: PlayerMotionState['mode'];
  ack: number;
  poseSequence: number;
  disconnectedUntil?: number | undefined;
  anchor?: Position | undefined;
  anchorAt: number;
  poseAt: number;
  poseCredit: number;
  /** Earned travel above the lead, spendable only by poses released together. */
  burstCredit: number;
  burstAt: number;
  wasAlive: boolean;
  hopCount: number;
  hopAt: number;
  knockback?: Knockback;
  /** Kicks given this epoch, summed; the browser applies what it has not seen. */
  kick?: MotionKick;
  /** The part of `kick` no pose has said its browser felt, oldest first. */
  unfelt: UnfeltKick[];
  /** This epoch's accepted poses by tick, for the tow cable (`flownHullInto`). */
  flown: FlownPoses;
}

/** Server frames from `at` to `now`. */
function framesBetween(at: number, now: number): number {
  return (Math.max(0, now - at) * GAME.FPS) / 1000;
}

/**
 * The fewest steps a browser can have flown since `at`: the server frames
 * passed, less the most that transport and a page that paints late can hold
 * its poses back (`SHIP_CONTACT.MAX_REWIND_TICKS`). It bounds what a pose that
 * claims fewer steps can gain.
 */
function fewestFlownFrames(at: number, now: number): number {
  return Math.max(0, framesBetween(at, now) - SHIP_CONTACT.MAX_REWIND_TICKS);
}

/**
 * Steps flown since `knockback` was granted, on a pose `steps` steps after the
 * last one read. A browser sends one numbered pose for each step it flies and
 * decays its knockback once in each, so the count is exact however late or
 * bunched the poses arrive. The tick a pose is flown for (`FreePose.tick`)
 * cannot stand in for it: a browser that measures its latency afresh relabels
 * its next step many ticks on, having flown just the one.
 */
function flownFrames(knockback: Knockback, steps: number, now: number): number {
  return Math.max(knockback.steps + steps, fewestFlownFrames(knockback.at, now));
}

/** Kicks kept apart for a pilot whose poses have yet to feel them; past this the oldest join. */
const MAX_UNFELT_KICKS = 64;

/**
 * Buffered 60 Hz poses released after a network hold or server stall land
 * within the transport jitter window. Credit earned across the gap stays
 * spendable for that long after it was last earned or drawn on, and then
 * expires, so hovering cannot bank a jump. Under loss one hold often follows
 * another: a lost segment holds every pose behind it, and the next hold can
 * release a run of poses flown during the first gap more than this window
 * later. So a release keeps the unspent credit, and every pose that draws on
 * it restarts its clock. Held credit never exceeds the catch-up a single gap
 * may earn.
 */
const BURST_CREDIT_MS = PLAYER_MOTION.poseLeadFrames * GAME_TICK_MS;

/**
 * The fastest a hull at `velocity` goes while `kicks` land on it one after
 * another, or 0 for none. Kicks may reach the browser in separate snapshots,
 * and it may thrust up to the fastest speed any of them left it with.
 */
function fastestKicked(velocity: Velocity, kicks: readonly UnfeltKick[]): number {
  let { x, y } = velocity;
  let fastest = 0;
  for (const kick of kicks) {
    x += kick.x;
    y += kick.y;
    fastest = Math.max(fastest, Math.hypot(x, y));
  }
  return fastest;
}

/** Cosine of the widest angle between a flown step and the one the rail's guidance takes. */
const RAIL_ALIGNMENT = 0.92;

/** Ordinary timer jitter is not a blocked loop; anything past two ticks is. */
const BLOCKED_SPAN_MIN_MS = 2 * GAME_TICK_MS;

/** Matches the 30 s stale-actor timeout in EntityManager, so every live pose gap is covered. */
const BLOCKED_SPAN_RETENTION_MS = 30_000;

/**
 * Authoritative lifecycle and pose ownership for players.
 *
 * The service owns only the player transform/session boundary. Ordinary ship
 * flight, asteroid physics, combat, and the Hauler's persistent tow cable stay
 * on their existing systems.
 */
export class PlayerMotionService {
  constructor(
    private readonly onHop?: (
      actorId: string,
      from: Position,
      source: ContourLockState,
      target: ContourLockState,
      count: number
    ) => void,
    private readonly contacts?: PoseContactPort
  ) {}
  private readonly sessions = new Map<string, Session>();
  private readonly tokens = new Map<string, Session>();
  private readonly sockets = new Map<WebSocket, Session>();
  /**
   * Pilots whose expired grace `register` swept before `step` could, because
   * a new session took their key; the next `step` reports them for departure
   * as if it had swept them itself.
   */
  private readonly sweptEarly: string[] = [];
  private blockedSpans: BlockedSpan[] = [];

  private assertTime(now: number): void {
    if (!Number.isFinite(now) || now < 0) {
      throw new RangeError('Motion requires finite server time');
    }
  }

  /**
   * Record a span during which the server loop was blocked. Poses queued then
   * could not be read sooner, so that time is server delay, not client silence.
   */
  public recordBlockedSpan(from: number, to: number): void {
    this.assertTime(from);
    this.assertTime(to);
    if (to - from < BLOCKED_SPAN_MIN_MS) {
      return;
    }
    this.blockedSpans = this.blockedSpans.filter(
      (span) => span.to >= to - BLOCKED_SPAN_RETENTION_MS
    );
    this.blockedSpans.push({ from, to });
  }

  /**
   * Longest single blocked span inside `(from, to]`. Each span is one clock
   * step, and separate steps never add up: the loop read poses between them,
   * so that time is ordinary silence and a stream of late ticks cannot
   * accumulate into a multi-second allowance.
   */
  private blockedMsBetween(from: number, to: number): number {
    let longest = 0;
    for (const span of this.blockedSpans) {
      longest = Math.max(longest, Math.min(span.to, to) - Math.max(span.from, from));
    }
    return Math.min(longest, Math.max(0, to - from));
  }

  private alive(actor: GameEntity): boolean {
    return (
      actor.health > 0 &&
      Number.isFinite(actor.health) &&
      !actor.exploding &&
      actor.respawnTimer === undefined
    );
  }

  private validActor(actor: GameEntity): boolean {
    return (
      this.alive(actor) &&
      finiteMotionVector(actor.position) &&
      finiteMotionVector(actor.velocity) &&
      Number.isFinite(actor.angle) &&
      Number.isFinite(actor.mass) &&
      actor.mass > 0
    );
  }

  /**
   * The fastest a hull may be going now, counting every kick its browser may
   * have felt since the last pose the server read.
   */
  public legalSpeed(
    actor: GameEntity,
    now: number,
    locked = actor.contourLock !== null,
    position = actor.position
  ): number {
    const session = this.sessions.get(actor.id);
    const knockback = session?.knockback;
    return Math.max(
      this.flightSpeed(actor, locked, position),
      knockback ? this.knockbackSpeed(knockback, framesBetween(knockback.at, now)) : 0,
      session ? fastestKicked(actor.velocity, session.unfelt) : 0
    );
  }

  /** The fastest a hull flies under its own power here, with no knockback. */
  private flightSpeed(actor: GameEntity, locked: boolean, position: Position): number {
    const cruise = SHIP.MAX_VELOCITY;
    return locked
      ? contourLockSpeed(cruise) * contourDraftMultiplier(actor.contourDraftFrames)
      : terrainSpeedLimit(position, cruise);
  }

  /** Match the browser's fixed-step decay over `frames`, allowing the transport-jitter budget. */
  private knockbackSpeed(knockback: Knockback, frames: number): number {
    return (
      knockback.speed *
      PLAYER_MOTION.knockbackRetention ** Math.max(0, frames - PLAYER_MOTION.poseLeadFrames)
    );
  }

  /**
   * Grant at least `speed` of knockback on the pose read at `now`, keeping a
   * faster one still running. The browser keeps the faster of the two as well,
   * each decayed to the step they meet on, so the running one is compared
   * without the jitter budget `knockbackSpeed` allows it: a new grant brings a
   * whole one of its own.
   */
  private grantKnockback(session: Session, speed: number, now: number): void {
    const running = session.knockback;
    if (
      running &&
      running.speed * PLAYER_MOTION.knockbackRetention ** flownFrames(running, 0, now) > speed
    ) {
      return;
    }
    session.knockback = { speed, at: now, steps: 0 };
  }

  /** Buffered travel may follow stronger currents before its final reported pose. */
  private maximumTravelSpeed(
    actor: GameEntity,
    now: number,
    locked = actor.contourLock !== null
  ): number {
    return Math.max(
      this.legalSpeed(actor, now, locked),
      locked
        ? contourLockSpeed(SHIP.MAX_VELOCITY)
        : SHIP.MAX_VELOCITY * (1 + TERRAIN.CONTOUR_SPEED_BONUS)
    );
  }

  private owner(socket: WebSocket): Session | undefined {
    const session = this.sockets.get(socket);
    return session?.socket === socket && session.actor.ws === socket ? session : undefined;
  }

  private publish(session: Session): void {
    session.actor.playerMotion = {
      epoch: session.epoch,
      mode: session.mode,
      ack: session.ack,
      ...(session.anchor ? { anchor: { ...session.anchor } } : {}),
      ...(session.kick ? { kick: { ...session.kick } } : {}),
    };
  }

  /**
   * Open `actor`'s session under `token`, its guest key. The lifecycle
   * establishes that no live session holds the key, so a key an unexpired
   * session holds is a server fault and throws. A session whose grace has
   * expired but that `step` has not swept yet is swept here instead.
   */
  public register(
    actor: GameEntity,
    socket: WebSocket,
    now: number,
    token: string
  ): MotionRegistration {
    this.assertTime(now);
    const holder = this.tokens.get(token);
    if (holder && !this.expired(holder, now)) {
      throw new Error(`Motion session key for ${actor.id} is already in use`);
    }
    // A hull that cannot hold a session is a server fault, not a refusal a
    // retry could clear: throw, so an arrival undoes itself and logs it.
    if (!this.validActor(actor)) {
      throw new Error(`Motion session owner ${actor.id} is not a live, finite hull`);
    }
    if (actor.ws !== socket) {
      throw new Error(`Motion session owner ${actor.id} does not hold this socket`);
    }
    if (this.sessions.has(actor.id) || this.sockets.has(socket)) {
      return {
        ok: false,
        refusal: 'conflict',
        error: 'Motion session owner or socket is already registered',
      };
    }
    if (holder) {
      // The sweep `step` would make this frame; the actor departs at that step.
      this.removeSession(holder);
      this.sweptEarly.push(holder.actor.id);
    }
    // The owner holds no session here, so only a free one makes room.
    if (this.sessions.size >= PLAYER_MOTION.maxSessions) {
      return { ok: false, refusal: 'capacity', error: 'Motion session capacity exhausted' };
    }
    const session: Session = {
      actor,
      socket,
      token,
      epoch: 1,
      mode: 'free',
      ack: 0,
      poseSequence: -1,
      anchorAt: now,
      poseAt: now,
      poseCredit: this.maximumTravelSpeed(actor, now) * PLAYER_MOTION.poseLeadFrames,
      burstCredit: 0,
      burstAt: now,
      wasAlive: true,
      hopCount: 0,
      hopAt: -Infinity,
      unfelt: [],
      flown: new FlownPoses(),
    };
    actor.velocity = capMotionVelocity(actor.velocity, this.legalSpeed(actor, now));
    this.sessions.set(actor.id, session);
    this.tokens.set(session.token, session);
    this.sockets.set(socket, session);
    this.publish(session);
    return {
      ok: true,
      resumeToken: session.token,
      state: {
        epoch: session.epoch,
        mode: session.mode,
        ack: session.ack,
        ...(session.anchor ? { anchor: { ...session.anchor } } : {}),
      },
    };
  }

  /**
   * Whether a saved pilot's arrival would find a session for `actorId`
   * before it runs: one is free, or `actorId` already holds one that the
   * arrival vacates before it registers. `register` refuses an owner that
   * already holds a session, so it checks only for a free one.
   */
  public hasRoomFor(actorId: string): boolean {
    return this.sessions.size < PLAYER_MOTION.maxSessions || this.sessions.has(actorId);
  }

  private expired(session: Session, now: number): boolean {
    return session.disconnectedUntil !== undefined && now >= session.disconnectedUntil;
  }

  /** The pilot whose unexpired live session `token` keys, if any. */
  public liveOwner(token: string, now: number): GameEntity['id'] | undefined {
    this.assertTime(now);
    const session = this.tokens.get(token);
    return session && !this.expired(session, now) ? session.actor.id : undefined;
  }

  /** Atomic guest-key takeover; root closes supersededSocket after rebinding. */
  public resume(token: string, socket: WebSocket, now: number): MotionResume {
    this.assertTime(now);
    const session = this.tokens.get(token);
    if (!session || this.expired(session, now)) {
      return { ok: false, refusal: 'unmatched', error: 'Motion session key is absent or expired' };
    }
    const existing = this.sockets.get(socket);
    if (existing) {
      if (existing !== session || this.owner(socket) !== session) {
        return {
          ok: false,
          refusal: 'conflict',
          error: 'Socket already owns a different motion session',
        };
      }
      return { ok: true, actor: session.actor, resumeToken: session.token };
    }
    const old = session.socket;
    if (old) {
      this.sockets.delete(old);
    }
    if (session.actor.contourTransit) {
      this.handoff(session, now, 0);
    }
    session.actor.contourLock = null;
    session.actor.velocity = capMotionVelocity(
      session.actor.velocity,
      this.legalSpeed(session.actor, now)
    );
    session.socket = socket;
    session.actor.ws = socket;
    session.disconnectedUntil = undefined;
    // Pending commands were never simulated. Resume from the acknowledged pose
    // so a replacement socket starts at the same sequence frontier.
    session.poseSequence = session.ack;
    // The replacement browser adopts the row's velocity, whatever kicks it had
    // felt, and counts this epoch's kicks from here.
    this.forgetKicks(session);
    session.actor.lastUpdate = now;
    this.sockets.set(socket, session);
    this.publish(session);
    return {
      ok: true,
      actor: session.actor,
      resumeToken: session.token,
      ...(old ? { supersededSocket: old } : {}),
    };
  }

  public transportClosed(socket: WebSocket, now: number): boolean {
    this.assertTime(now);
    const session = this.owner(socket);
    if (!session) {
      return false;
    }
    this.sockets.delete(socket);
    session.socket = undefined;
    delete session.actor.ws;
    session.disconnectedUntil = now + PLAYER_MOTION.reconnectGraceMs;
    session.actor.thrusting = false;
    if (session.actor.contourTransit) {
      this.handoff(session, now, 0);
    }
    session.actor.contourLock = null;
    session.actor.velocity = capMotionVelocity(
      session.actor.velocity,
      this.legalSpeed(session.actor, now)
    );
    return true;
  }

  private clearHarpoon(actor: GameEntity): void {
    actor.abilityActiveFrames = 0;
    clearHaulerLatch(actor);
    actor.utilityFlight = null;
  }

  /**
   * Open a new epoch from where the server holds the hull. Its browser takes
   * the row's position and velocity from the first snapshot of the epoch and
   * flies on at once; the first pose the server accepts from there makes the
   * mode `free` again and needs no snapshot back, so the flight resumes once,
   * without waiting out a round trip. A `carried` hull stays the server's
   * until its ride opens the next epoch.
   */
  private handoff(
    session: Session,
    now: number,
    poseCredit?: number,
    mode: 'handoff' | 'carried' = 'handoff'
  ): void {
    delete session.actor.contourTransit;
    session.actor.contourLock = null;
    const speed = this.legalSpeed(session.actor, now);
    session.actor.velocity = capMotionVelocity(session.actor.velocity, speed);
    session.epoch += 1;
    session.mode = mode;
    session.flown.clear();
    session.ack = 0;
    this.forgetKicks(session);
    session.poseSequence = -1;
    session.anchor = { ...session.actor.position };
    session.anchorAt = now;
    session.poseAt = now;
    session.poseCredit = Math.min(
      poseCredit ?? Number.POSITIVE_INFINITY,
      this.maximumTravelSpeed(session.actor, now) * PLAYER_MOTION.poseLeadFrames
    );
    session.burstCredit = 0;
    session.burstAt = now;
    session.actor.thrusting = false;
    this.publish(session);
  }

  /** Call on authoritative death/respawn even if both occur between service ticks. */
  public invalidateLife(actorId: string, now: number): void {
    this.assertTime(now);
    const session = this.sessions.get(actorId);
    if (!session) {
      return;
    }
    session.wasAlive = this.alive(session.actor);
    delete session.knockback;
    session.actor.velocity = capMotionVelocity(
      session.actor.velocity,
      this.legalSpeed(session.actor, now)
    );
    this.clearHarpoon(session.actor);
    this.handoff(session, now);
  }

  private removeSession(session: Session): void {
    session.actor.contourLock = null;
    if (session.socket) {
      this.sockets.delete(session.socket);
    }
    this.tokens.delete(session.token);
    this.sessions.delete(session.actor.id);
    delete session.actor.playerMotion;
  }

  /**
   * Terminal authoritative removal, including an owner currently in socket
   * grace. An actor swept early by a registration that reused its key has
   * now departed, so the next `step` does not report it a second time.
   */
  public forgetActor(actorId: string): void {
    const session = this.sessions.get(actorId);
    if (session) {
      this.removeSession(session);
    }
    const swept = this.sweptEarly.indexOf(actorId);
    if (swept !== -1) {
      this.sweptEarly.splice(swept, 1);
    }
  }

  private failedEnvelopeCheck(
    session: Session,
    pose: FreePose,
    limits: {
      speed: number;
      velocity: number;
      displacement: number;
      credit: number;
      anchorReach: number;
      hullRadius: number;
    }
  ): MotionEnvelopeRejection['check'] | undefined {
    if (limits.velocity > limits.speed + 1e-6) {
      return 'velocity';
    }
    if (limits.displacement > limits.credit + 1e-6) {
      return 'displacement';
    }
    // Must stay after the velocity and displacement returns above. This value
    // is lethal — `MessageHandler.applyBoundaryContact` kills on it — so the
    // checks that prove the reported position is one legal step from a position
    // the server already owns have to pass first. Reaching it earlier would let
    // a pilot anywhere in the world claim a wall contact and die on demand,
    // which is the exploit this rule replaced. `authoritative-combat.test.ts`'s
    // "a pilot in town cannot claim a wall pose" fails if these are reordered.
    if (checkBoundaryCollision(pose.position, limits.hullRadius)) {
      return 'boundary';
    }
    if (
      session.mode === 'handoff' &&
      session.anchor &&
      Math.hypot(pose.position.x - session.anchor.x, pose.position.y - session.anchor.y) >
        limits.anchorReach
    ) {
      return 'anchor';
    }
    return undefined;
  }

  public acceptFreePose(socket: WebSocket, pose: FreePose, now: number): MotionOutcome {
    this.assertTime(now);
    const session = this.owner(socket);
    if (
      session &&
      pose != null &&
      pose.epoch === session.epoch - 1 &&
      now - session.anchorAt <= PLAYER_MOTION.handoffTimeoutMs
    ) {
      return { ok: false, error: 'Pose from the motion epoch just closed', superseded: true };
    }
    if (!session || !this.validActor(session.actor) || session.mode === 'carried') {
      return { ok: false, error: 'Server still owns this motion transform' };
    }
    if (
      pose == null ||
      pose.epoch !== session.epoch ||
      !Number.isSafeInteger(pose.sequence) ||
      pose.sequence < 0 ||
      pose.sequence <= session.poseSequence ||
      (pose.tick !== undefined && (!Number.isSafeInteger(pose.tick) || pose.tick < 0)) ||
      !finiteMotionVector(pose.position) ||
      !finiteMotionVector(pose.velocity) ||
      !Number.isFinite(pose.angle) ||
      Math.abs(pose.angle) > Math.PI * 2 ||
      typeof pose.thrusting !== 'boolean' ||
      (pose.contourLock != null && !isContourLockState(pose.contourLock)) ||
      Object.keys(pose).some(
        (key) =>
          ![
            'epoch',
            'sequence',
            'tick',
            'position',
            'velocity',
            'angle',
            'thrusting',
            'contourLock',
            'bounced',
            'kicked',
          ].includes(key)
      ) ||
      (pose.kicked !== undefined &&
        !(
          Number.isSafeInteger(pose.kicked) &&
          pose.kicked >= 0 &&
          pose.kicked <= (session.kick?.count ?? 0)
        )) ||
      now < session.poseAt
    ) {
      return { ok: false, error: 'Invalid or stale enhanced movement pose' };
    }
    const candidate = pose.contourLock ?? null;
    const previousLock = session.actor.contourLock;
    const changingRail =
      candidate !== null &&
      previousLock !== null &&
      (candidate.height !== previousLock.height || candidate.direction !== previousLock.direction);
    if (
      changingRail &&
      candidate.height !== previousLock.height &&
      session.hopCount >= CONTOUR_BRIDGE.hopLimit &&
      now - session.hopAt < CONTOUR_BRIDGE.comboWindowMs
    ) {
      this.handoff(session, now, session.poseCredit);
      return { ok: false, error: 'Contour hop combo must settle before another jump' };
    }
    const contour = candidate ? this.contourPoseRejection(session, pose, candidate) : null;
    if (contour) {
      this.handoff(session, now, session.poseCredit);
      return { ok: false, error: 'Movement left its authoritative contour rail', contour };
    }
    // A contact this pose shows is repeated against the server's own rocks.
    // Only the speed the server itself computes for the bounce widens the
    // envelope; the pose's own claim never does.
    const incoming = { x: session.actor.velocity.x, y: session.actor.velocity.y };
    const contactSpeed = this.contacts?.probe(session.actor, pose, incoming, pose.tick);
    // The kicks this pose is the first to feel, on the velocity the server
    // held before it: the server's own figures, like a contact's.
    const felt = session.unfelt.filter((kick) => kick.count <= (pose.kicked ?? 0));
    const kickAllowance = fastestKicked(incoming, felt);
    // A kick felt on the step of a contact adds to the bounce the server computed without it.
    const contactAllowance =
      contactSpeed === undefined
        ? 0
        : contactSpeed + fastestKicked({ x: 0, y: 0 }, felt) + SHIP_CONTACT.SPEED_TOLERANCE;
    const elapsedMs = now - session.poseAt;
    // Client silence is capped at the client's own bounded catch-up so it
    // cannot bank an arbitrary jump. Time the server loop spent blocked is
    // credited in full: the client kept flying and reporting, and nothing it
    // sent could be read until the block ended.
    const blockedMs = this.blockedMsBetween(session.poseAt, now);
    const creditedMs = Math.min(MAX_TICK_DEBT_MS, elapsedMs - blockedMs) + blockedMs;
    // Past that the page hung and dropped its steps unflown, so knockback did not decay either.
    const hungMs = elapsedMs - creditedMs;
    const steps = pose.sequence - session.poseSequence;
    const knockback = session.knockback;
    // The client samples terrain before its final movement step. Include that
    // point and the last accepted position so current exits and turns do not
    // trigger a correction; displacement is still bounded by server-time credit.
    const normalSpeed = Math.max(
      this.flightSpeed(session.actor, candidate !== null, session.actor.position),
      this.flightSpeed(session.actor, candidate !== null, {
        x: pose.position.x - pose.velocity.x,
        y: pose.position.y - pose.velocity.y,
      }),
      knockback ? this.knockbackSpeed(knockback, flownFrames(knockback, steps, now - hungMs)) : 0
    );
    const speed = Math.max(normalSpeed, contactAllowance, kickAllowance);
    // Use the fastest legal terrain travel for elapsed distance credit. A local
    // endpoint current cannot bound a buffered route through stronger currents.
    // Velocity itself still uses the local ceiling above.
    const travelSpeed = this.maximumTravelSpeed(session.actor, now, candidate !== null);
    const elapsedFrames = (creditedMs * GAME.FPS) / 1000;
    const blockedFrames = (blockedMs * GAME.FPS) / 1000;
    // A pose after a silence longer than the jitter window is a hold releasing.
    const released = elapsedFrames > PLAYER_MOTION.poseLeadFrames;
    if (!released && now - session.burstAt > BURST_CREDIT_MS) {
      session.burstCredit = 0;
    }
    const reserveCap = Math.max(
      session.burstCredit,
      travelSpeed * (MAX_CATCH_UP_TICKS + blockedFrames)
    );
    // Spend elapsed travel before capping unused jitter credit. Capping first
    // rejects ordinary flight whenever updates are more than 150 ms apart.
    const credit =
      session.poseCredit + Math.min(reserveCap, session.burstCredit + elapsedFrames * travelSpeed);
    const velocity = Math.hypot(pose.velocity.x, pose.velocity.y);
    const displacement = Math.hypot(
      pose.position.x - session.actor.position.x,
      pose.position.y - session.actor.position.y
    );
    const anchorReach =
      (travelSpeed * (now - session.anchorAt) * GAME.FPS) / 1000 + PLAYER_MOTION.poseTolerance;
    const hullRadius = hullRadiusForKit(session.actor.kitId);
    // The pace the hull flew between the two poses, which decides how sharply
    // the rail's guidance turned it in.
    const pace = (Math.hypot(incoming.x, incoming.y) + velocity) / 2;
    const failed =
      candidate &&
      !(previousLock && !changingRail
        ? this.validContourRoute(
            session.actor.position,
            pose.position,
            candidate,
            pace,
            travelSpeed,
            credit
          )
        : this.validContourAcquisition(
            session.actor,
            pose.position,
            candidate,
            pace,
            travelSpeed,
            credit,
            previousLock
          ))
        ? 'rail'
        : this.failedEnvelopeCheck(session, pose, {
            speed,
            velocity,
            displacement,
            credit,
            anchorReach,
            hullRadius,
          });
    if (failed) {
      session.actor.velocity = capMotionVelocity(session.actor.velocity, speed);
      // A fresh epoch makes the client adopt the last accepted pose. Preserve
      // the earned budget so rejected commands cannot mint more movement credit.
      const mode = session.mode;
      this.handoff(session, now, Math.min(travelSpeed * PLAYER_MOTION.poseLeadFrames, credit));
      return {
        ok: false,
        error: 'Enhanced movement exceeds its server-time envelope',
        envelope: {
          check: failed,
          mode,
          elapsedMs,
          blockedMs,
          speed,
          velocity,
          displacement,
          credit,
        },
      };
    }
    const remaining = Math.max(0, credit - displacement);
    session.poseCredit = Math.min(travelSpeed * PLAYER_MOTION.poseLeadFrames, remaining);
    // Buffered poses released together all arrive with zero elapsed time, so
    // the first one must not be the only pose able to spend the gap they were
    // held for. Excess above the lead stays for one jitter window; its clock
    // starts when the excess first appears, at each hold's release, and
    // whenever a pose draws on it. Growth is bounded by the client's catch-up
    // plus any blocked server time this pose was credited; a reserve already
    // earned carries over until it is spent or expires.
    const excess = Math.min(reserveCap, remaining - session.poseCredit);
    if (excess > 0 && (session.burstCredit <= 0 || released || excess < session.burstCredit)) {
      session.burstAt = now;
    }
    session.burstCredit = excess;
    session.poseAt = now;
    session.poseSequence = pose.sequence;
    session.mode = 'free';
    session.anchor = undefined;
    session.ack = pose.sequence;
    if (changingRail && candidate && previousLock && candidate.height !== previousLock.height) {
      session.hopCount =
        now - session.hopAt < CONTOUR_BRIDGE.comboWindowMs ? session.hopCount + 1 : 1;
      session.hopAt = now;
      this.onHop?.(
        session.actor.id,
        { ...session.actor.position },
        previousLock,
        candidate,
        session.hopCount
      );
    }
    session.actor.position = { x: pose.position.x, y: pose.position.y };
    session.actor.velocity = { x: pose.velocity.x, y: pose.velocity.y };
    if (pose.tick !== undefined) {
      session.flown.record(pose.tick, pose.position, pose.velocity);
    }
    session.actor.angle = pose.angle;
    session.actor.thrusting = pose.thrusting;
    session.actor.contourLock = candidate
      ? { height: candidate.height, direction: candidate.direction }
      : null;
    session.actor.lastUpdate = now;
    if (knockback) {
      knockback.steps += steps;
      knockback.at += hungMs;
    }
    if (felt.length > 0) {
      session.unfelt = session.unfelt.slice(felt.length);
      this.grantKnockback(session, kickAllowance, now);
    }
    if (contactAllowance > 0) {
      this.grantKnockback(session, contactAllowance, now);
    }
    this.publish(session);
    if (contactSpeed !== undefined) {
      this.contacts?.commit(session.actor, pose, incoming, pose.tick);
    }
    return { ok: true, blockedMs };
  }

  /**
   * Kick a hull's velocity by `delta`: a hull bump or a surge ring. A hull its
   * pilot flies keeps its epoch; the kick joins the epoch's running total on
   * the motion row, the browser adds it when the snapshot arrives, and the
   * first pose that says so (`FreePose.kicked`) may fly as fast as the kick
   * makes the velocity the server held. A pilot between sockets takes the
   * kick at once. A hull on a ride (a contour bridge or furnace travel) is
   * carried, not kicked, and neither is a dead, exploding or respawning hull
   * or an actor with no session.
   */
  public kick(actorId: string, now: number, delta: Velocity): void {
    this.assertTime(now);
    if (!finiteMotionVector(delta)) {
      throw new RangeError('Motion kick must be finite');
    }
    const session = this.sessions.get(actorId);
    if (!session || !this.alive(session.actor) || session.mode === 'carried') {
      return;
    }
    if (this.ownsActorMotion(actorId)) {
      session.actor.velocity = {
        x: session.actor.velocity.x + delta.x,
        y: session.actor.velocity.y + delta.y,
      };
      return;
    }
    const total = session.kick ?? { count: 0, x: 0, y: 0 };
    session.kick = { count: total.count + 1, x: total.x + delta.x, y: total.y + delta.y };
    session.unfelt.push({ count: session.kick.count, x: delta.x, y: delta.y });
    if (session.unfelt.length > MAX_UNFELT_KICKS) {
      const [first, second, ...rest] = session.unfelt;
      if (first && second) {
        const joined = { count: second.count, x: first.x + second.x, y: first.y + second.y };
        session.unfelt = [joined, ...rest];
      }
    }
    this.publish(session);
  }

  /**
   * The velocity `actor` will fly at once its browser has felt every kick on
   * its way: what the next blow meets. Blows on a hull whose page is not
   * painting would otherwise each resolve from the same old velocity and pile up.
   */
  public kickedVelocity(actor: GameEntity): Velocity {
    const velocity = { x: actor.velocity.x, y: actor.velocity.y };
    for (const kick of this.sessions.get(actor.id)?.unfelt ?? []) {
      velocity.x += kick.x;
      velocity.y += kick.y;
    }
    return velocity;
  }

  /** A new epoch, or a new browser in this one, counts its kicks from the start. */
  private forgetKicks(session: Session): void {
    delete session.kick;
    session.unfelt = [];
  }

  /** Take the hull for a ride the server moves it on: a contour bridge or a furnace pipe. */
  public carryActor(actorId: string, now: number): void {
    const session = this.sessions.get(actorId);
    if (session) {
      delete session.knockback;
      this.handoff(session, now, 0, 'carried');
    }
  }

  /** Give the hull back to its pilot in a fresh epoch, where the server's ride left it. */
  public handoffActor(actorId: string, now: number): void {
    const session = this.sessions.get(actorId);
    if (session) {
      delete session.knockback;
      this.handoff(session, now, 0);
    }
  }

  /** Finish the bounded server-owned bridge glide on the destination rail. */
  public finishContourBridge(actorId: string, now: number): void {
    const session = this.sessions.get(actorId);
    if (!session) {
      return;
    }
    this.beginFreeEpoch(session, now);
    delete session.knockback;
    this.publish(session);
  }

  /** Keep test-only fixture placement coherent with server motion ownership. */
  public placeActorForTesting(actorId: string, position: Position, now: number): boolean {
    this.assertTime(now);
    if (!finiteMotionVector(position)) {
      return false;
    }
    const session = this.sessions.get(actorId);
    if (!session) {
      return false;
    }
    this.clearHarpoon(session.actor);
    return this.placeFixtureSession(session, position, now);
  }

  private beginFreeEpoch(session: Session, now: number): void {
    session.epoch += 1;
    session.flown.clear();
    session.mode = 'free';
    session.ack = 0;
    this.forgetKicks(session);
    session.poseSequence = -1;
    session.anchor = undefined;
    session.poseAt = now;
    session.anchorAt = now;
    session.poseCredit = this.maximumTravelSpeed(session.actor, now) * PLAYER_MOTION.poseLeadFrames;
    session.burstCredit = 0;
    session.burstAt = now;
  }

  private placeFixtureSession(session: Session, position: Position, now: number): boolean {
    this.beginFreeEpoch(session, now);
    session.actor.contourLock = null;
    session.actor.position = { ...position };
    session.actor.velocity = { x: 0, y: 0 };
    session.actor.thrusting = false;
    session.actor.lastUpdate = now;
    this.publish(session);
    return true;
  }

  /**
   * End a rail ride or a bridge glide at a physical contact, even when
   * protection prevents health loss. `blow` is the velocity change of a
   * contact the browser never felt: the new epoch starts with it.
   */
  public releaseContourLock(actorId: string, now: number, blow?: Velocity): void {
    const session = this.sessions.get(actorId);
    if (!session) {
      return;
    }
    const { actor } = session;
    if (actor.contourLock || actor.contourTransit) {
      if (blow) {
        actor.velocity = { x: actor.velocity.x + blow.x, y: actor.velocity.y + blow.y };
      }
      this.handoff(session, now, session.poseCredit);
    } else if (blow) {
      this.kick(actorId, now, blow);
    }
  }

  private validContourAcquisition(
    actor: GameEntity,
    end: Position,
    state: ContourLockState,
    pace: number,
    speed: number,
    credit: number,
    previous: ContourLockState | null
  ): boolean {
    // The first locked packet can contain ordinary flight before the toggle.
    // A hopping packet can likewise contain old-rail travel before the flick.
    // Search bounded switch points, spending that distance before checking the
    // new forward route. A hop must be eligible at its actual switch point.
    const freeSpeed = Math.hypot(actor.velocity.x, actor.velocity.y);
    const frames = Math.min(MAX_CATCH_UP_TICKS + PLAYER_MOTION.poseLeadFrames, credit / speed);
    let railCursor = { ...actor.position };
    let previousElapsed = 0;
    for (let halfFrame = 0; halfFrame <= Math.ceil(frames * 2); halfFrame++) {
      const elapsed = Math.min(frames, halfFrame / 2);
      const spent = elapsed * freeSpeed;
      const remaining = credit - spent;
      if (remaining < 0) {
        break;
      }
      if (previous && elapsed > previousElapsed) {
        const velocity = contourRailVelocity(railCursor, previous, freeSpeed);
        if (!velocity) {
          break;
        }
        const step = elapsed - previousElapsed;
        railCursor = { x: railCursor.x + velocity.x * step, y: railCursor.y + velocity.y * step };
      }
      previousElapsed = elapsed;
      const start = previous
        ? railCursor
        : {
            x: actor.position.x + actor.velocity.x * elapsed,
            y: actor.position.y + actor.velocity.y * elapsed,
          };
      if (
        previous
          ? !canHopContour(start, previous, state)
          : contourLockDistance(start, state) >
            navigationCaptureRadius(actor.navigationAssistFrames)
      ) {
        continue;
      }
      const residual = Math.hypot(end.x - start.x, end.y - start.y);
      if (
        residual <= Math.min(remaining, PLAYER_MOTION.poseTolerance) ||
        this.validContourRoute(start, end, state, pace, speed, remaining)
      ) {
        return true;
      }
      if (freeSpeed < 1e-6) {
        break;
      }
    }
    return false;
  }

  /**
   * Whether a hull flying `state` from `start` at `pace` px a tick comes to
   * `end`. The rail's guidance turns a slow hull in more sharply than a fast
   * one the same distance off, so the route is walked at the pace the hull
   * flew it, one a tow cable holds nearly still as well as one at full sprint.
   */
  private validContourRoute(
    start: Position,
    end: Position,
    state: ContourLockState,
    pace: number,
    speed: number,
    credit: number
  ): boolean {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const displacement = Math.hypot(dx, dy);
    if (displacement > credit + 1e-6) {
      return false;
    }
    if (displacement < 1e-6) {
      return true;
    }
    const ticks = Math.min(
      MAX_CATCH_UP_TICKS + PLAYER_MOTION.poseLeadFrames,
      Math.max(1, pace > 0 ? Math.round(displacement / pace) : Number.POSITIVE_INFINITY)
    );
    const step = displacement / ticks;
    let cursor = start;
    if (displacement <= speed * 2) {
      // Too short to tell apart from standing still by distance: the hull must
      // have gone the way the rail took it.
      for (let tick = 0; tick < ticks; tick++) {
        const velocity = contourRailVelocity(cursor, state, step);
        if (!velocity) {
          return false;
        }
        cursor = { x: cursor.x + velocity.x, y: cursor.y + velocity.y };
      }
      const railX = cursor.x - start.x;
      const railY = cursor.y - start.y;
      return dx * railX + dy * railY >= RAIL_ALIGNMENT * displacement * Math.hypot(railX, railY);
    }
    // Walk a bounded forward rail route. Checking only endpoints or the claimed
    // velocity allows a client to fly backwards or jump across a contour bend.
    const steps = Math.min(128, Math.max(1, Math.ceil(credit / step)));
    for (let walked = 0; walked < steps; walked++) {
      const velocity = contourRailVelocity(cursor, state, step);
      if (!velocity) {
        return false;
      }
      const fraction = Math.max(
        0,
        Math.min(
          1,
          ((end.x - cursor.x) * velocity.x + (end.y - cursor.y) * velocity.y) / (step * step)
        )
      );
      const distance = Math.hypot(
        end.x - cursor.x - velocity.x * fraction,
        end.y - cursor.y - velocity.y * fraction
      );
      if (distance <= CONTOUR_LOCK.railTolerance) {
        return true;
      }
      cursor = { x: cursor.x + velocity.x, y: cursor.y + velocity.y };
    }
    return false;
  }

  /**
   * Why a pose is not on the rail it says it rides, or null when it is. A hull
   * takes a rail from up to a hop away and glides in at its own pace: a loaded
   * browser flies fewer frames than the server runs, and a tow cable can hold
   * a hull nearly still. So a hull still off its rail is judged by whether it
   * came closer since the last pose, never by how long it has taken.
   */
  private contourPoseRejection(
    session: Session,
    pose: FreePose,
    candidate: ContourLockState
  ): ContourPoseRejection | null {
    const geometry = contourLockGeometry(pose.position, candidate);
    const previous = session.actor.contourLock;
    const continuing =
      previous?.height === candidate.height && previous.direction === candidate.direction;
    const heightLeft = Math.abs(geometry.height - candidate.height);
    const heightLeftBefore = Math.abs(
      contourLockGeometry(session.actor.position, candidate).height - candidate.height
    );
    const allowedDistance =
      continuing && heightLeft > heightLeftBefore
        ? CONTOUR_LOCK.railTolerance
        : CONTOUR_LOCK.hopRadius;
    // Match the actual accelerated step, including its curved chord, rather than
    // comparing slow flight against a full-speed turn.
    const actualSpeed = Math.hypot(pose.velocity.x, pose.velocity.y);
    const alignmentAt = (position: Position) => {
      const expected = contourRailVelocity(position, candidate, actualSpeed);
      if (!expected) {
        return null;
      }
      if (actualSpeed < 1e-6) {
        return 1;
      }
      return (
        (pose.velocity.x * expected.x + pose.velocity.y * expected.y) /
        (actualSpeed * Math.hypot(expected.x, expected.y))
      );
    };
    const before = alignmentAt({
      x: pose.position.x - pose.velocity.x,
      y: pose.position.y - pose.velocity.y,
    });
    // Taking a rail turns the velocity onto it at once, so a pose sent before
    // the next flight step is aligned where it stands, not where it came from.
    const at = alignmentAt(pose.position);
    const alignment = before === null ? at : at === null ? before : Math.max(before, at);
    const reason =
      geometry.distance === null || geometry.distance > allowedDistance
        ? 'rail-distance'
        : alignment === null || alignment < RAIL_ALIGNMENT
          ? 'rail-heading'
          : null;
    return reason
      ? {
          reason,
          position: { ...pose.position },
          previousPosition: { ...session.actor.position },
          velocity: { ...pose.velocity },
          lock: { ...candidate },
          heightLeftBefore,
          heightLeft,
          allowedDistance,
          ...geometry,
          alignment,
        }
      : null;
  }

  /** Advance session deadlines and lifecycle epochs; ship/asteroid physics stay elsewhere. */
  public step(now: number): string[] {
    this.assertTime(now);
    // An id a new arrival has since taken has a session again and stays.
    const expired =
      this.sweptEarly.length > 0
        ? this.sweptEarly.splice(0).filter((id) => !this.sessions.has(id))
        : [];
    for (const session of this.sessions.values()) {
      if (this.expired(session, now)) {
        expired.push(session.actor.id);
        this.removeSession(session);
        continue;
      }
      const alive = this.alive(session.actor);
      if (alive !== session.wasAlive) {
        session.wasAlive = alive;
        this.handoff(session, now);
      }
      if (session.mode === 'handoff' && now - session.anchorAt >= PLAYER_MOTION.handoffTimeoutMs) {
        this.handoff(session, now);
      }
      this.publish(session);
    }
    return expired;
  }

  /**
   * Fill `out` with where `actorId`'s own browser flew its hull at server
   * frame `frame`, from the poses this epoch accepted. False when the server
   * moves the hull itself, or no pose this epoch reaches that frame; the tow
   * cable then pulls on the actor row.
   */
  public flownHullInto(
    actorId: string,
    frame: number,
    out: { position: Position; velocity: Velocity }
  ): boolean {
    const session = this.sessions.get(actorId);
    return session !== undefined && !this.ownsActorMotion(actorId) && session.flown.at(frame, out);
  }

  /** True while this actor's own browser flies it: a live socket, and no ride. */
  public clientFlies(actorId: string): boolean {
    return this.sessions.has(actorId) && !this.ownsActorMotion(actorId);
  }

  private ownsActorMotion(actorId: string): boolean {
    const session = this.sessions.get(actorId);
    if (!session) {
      return false;
    }
    return session.mode === 'carried' || !session.socket;
  }

  public getState(actorId: string): PlayerMotionState | undefined {
    const state = this.sessions.get(actorId)?.actor.playerMotion;
    return state
      ? { ...state, ...(state.anchor ? { anchor: { ...state.anchor } } : {}) }
      : undefined;
  }

  public reset(): void {
    for (const session of this.sessions.values()) {
      this.removeSession(session);
    }
    this.sweptEarly.length = 0;
    this.blockedSpans = [];
  }
}
