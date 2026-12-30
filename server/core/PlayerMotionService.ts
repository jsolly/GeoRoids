import type { WebSocket } from 'ws';
import { checkBoundaryCollision } from '../../shared/boundary';
import { GAME } from '../../shared/constants/gameplay';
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
import { GAME_TICK_MS, MAX_CATCH_UP_TICKS } from '../../shared/gameClock';
import { loadoutCruise } from '../../shared/loadoutStats';
import { navigationCaptureRadius } from '../../shared/navigationSalvage';
import { SHIP_CONTACT, velocityAtRocks } from '../../shared/physics/shipContact';
import {
  CONNECTION_STALE_TIMEOUT_MS,
  capMotionVelocity,
  finiteMotionVector,
  LINK_HOLD_TICKS,
  PLAYER_MOTION,
} from '../../shared/playerMotion';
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
  check: 'velocity' | 'displacement' | 'boundary';
  mode: PlayerMotionState['mode'];
  elapsedMs: number;
  /** Part of `elapsedMs` during which the server loop itself was blocked. */
  blockedMs: number;
  speed: number;
  velocity: number;
  displacement: number;
  /** Steps of flight that displacement takes, and how many the pose could spend. */
  travel: number;
  credit: number;
  /** Steps the hull flew since the last pose read. */
  flownSteps: number;
  /** Rocks the pose says its browser bounced the hull off. */
  bounced: string[];
  /** The speed the server's own repeat of the pose's contacts allowed it; 0 when it met none. */
  contactAllowance: number;
  /** The speed the kicks this pose first felt allowed it; 0 when it felt none. */
  kickAllowance: number;
}

interface ContourPoseRejection {
  reason: 'rail-reach' | 'rail-step' | 'rail-distance' | 'rail-heading';
  position: Position;
  previousPosition: Position;
  velocity: Position;
  lock: ContourLockState;
  /** Height left to the rail's level at the last accepted pose, and at this one. */
  heightLeftBefore: number;
  heightLeft: number;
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
  /**
   * `blockedMs` is the server-blocked time this pose was credited beyond client silence, and
   * `tookOver` whether it is the first its pilot flew since the server handed the hull back.
   */
  | { ok: true; blockedMs: number; tookOver: boolean }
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
export type PoseKinematics = Pick<FreePose, 'position' | 'velocity' | 'bounced' | 'contourLock'>;

/**
 * Ship-on-rock contact for client-flown hulls, read from the poses this
 * service accepts (`ContactCombat`). The browser already resolved the contact
 * and keeps flying; the server repeats it against its own rocks, so the rock
 * takes its share, the hull takes damage, and the envelope learns how fast the
 * bounce may be. Nothing here moves the hull or opens an epoch.
 */
interface PoseContactPort {
  /**
   * The tick a pose that says it was flown for `tick` meets the rocks on, when its page can be at
   * most `behind` steps behind.
   */
  flownFor(tick: number | undefined, behind: number): number;
  /** Whether the rocks have been moved onto `tick` yet, and met each other there. */
  ran(tick: number): boolean;
  /**
   * The fastest `actor` can be moving after the contacts this pose shows, or
   * undefined when it touches nothing. `incoming` is the velocity the hull
   * met its rocks with (`velocityAtRocks`), and `tick` the one it meets the rocks on (`flownFor`).
   * Changes nothing.
   */
  probe(
    actor: GameEntity,
    pose: PoseKinematics,
    incoming: Velocity,
    tick: number
  ): number | undefined;
  /** Apply the same contacts to the rocks, once the pose is accepted. */
  commit(actor: GameEntity, pose: PoseKinematics, incoming: Velocity, tick: number): void;
  /** Every pose that was accepted, once its contacts have been applied, and the tick it was flown on. */
  flown(actor: GameEntity, pose: PoseKinematics, tick: number): void;
}

/** A pose read before the server ran the tick it was flown for, or behind one that was. */
interface EarlyPose {
  readonly pose: FreePose;
  /** Hears what became of the pose. */
  readonly settled: (outcome: MotionOutcome, now: number) => void;
}

/**
 * Extra speed the server lets a hull fly with after a contact or a kick. It
 * decays like the browser's own knockback limit, once for every step the hull
 * has flown since the pose that showed the contact or felt the kick. Each step
 * sends one pose, so their sequence counts them: a step a hung page dropped
 * unflown decays nothing on either side, and nor does a late or bunched arrival.
 * But a sequence is only the page's word: a pose that moves the hull as far as many steps would
 * has spent the server time of them all (`stepsToFly`), and the throw fades by those as well.
 */
interface Knockback {
  readonly speed: number;
  /** Steps faded; minus one while the browser has yet to fly its first step at the full speed. */
  readonly steps: number;
  /** The same by the server time the hull's travel took, however its poses were numbered. */
  readonly spent: number;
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

/**
 * Hops between contours in quick succession, and what has passed since the last of them. The
 * browser ends the combo by its own flown steps (`Ship.hopContour`), so a held or bunched link must
 * not make the next hop look early; but its poses only claim those steps, so no more of them count
 * than the server saw time for.
 */
interface HopCombo {
  hops: number;
  /** Steps the poses since the hop say were flown. */
  flown: number;
  /** Steps of server time for them: what the page was behind at the hop, the lead, and all since. */
  time: number;
}

function comboSettled(combo: HopCombo | undefined, elapsedFrames: number): boolean {
  return !combo || Math.min(combo.flown, combo.time + elapsedFrames) >= CONTOUR_BRIDGE.comboFrames;
}

interface Session {
  actor: GameEntity;
  socket?: WebSocket | undefined;
  token: string;
  epoch: number;
  mode: PlayerMotionState['mode'];
  ack: number;
  disconnectedUntil?: number | undefined;
  /** When the current epoch opened. */
  epochAt: number;
  poseAt: number;
  /**
   * Simulation steps of lead its poses may still fly. A step is worth whatever the pose that spends
   * it may fly in one, so steps earned in free flight carry a hull that has locked a faster rail
   * since.
   */
  poseCredit: number;
  /**
   * Steps of server time beyond the lead that no pose has been flown for yet: how far the pilot's
   * page and link are behind. Every pose uses up its own step of them, whether the hull moved or
   * not, so a pilot who hovers has none to jump with.
   */
  unflown: number;
  wasAlive: boolean;
  /** The combo of contour hops under way, or none yet. */
  combo?: HopCombo;
  knockback?: Knockback;
  /** Kicks given this epoch, summed; the browser applies what it has not seen. */
  kick?: MotionKick;
  /** The part of `kick` no pose has said its browser felt, oldest first. */
  unfelt: UnfeltKick[];
  /** This epoch's accepted poses by tick, for the tow cable (`flownHullInto`). */
  flown: FlownPoses;
  /** Poses waiting for the first of them's tick to run (`settleEarlyPoses`), oldest first. */
  early: EarlyPose[];
}

/** Kicks kept apart for a pilot whose poses have yet to feel them; past this the oldest join. */
const MAX_UNFELT_KICKS = 64;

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

/**
 * Whether `pose` repeats the last one read: a moving hull stands exactly where it was, so its
 * browser flew no step for it. A page that is not simulating (a hidden tab) sends such a pose to say
 * its pilot is still there; the blow that threw the hull has not faded by it, and the hull has used
 * up none of the travel it is owed.
 */
function standsStill(actor: GameEntity, pose: FreePose): boolean {
  return (
    pose.position.x === actor.position.x &&
    pose.position.y === actor.position.y &&
    pose.velocity.x === actor.velocity.x &&
    pose.velocity.y === actor.velocity.y &&
    (pose.velocity.x !== 0 || pose.velocity.y !== 0)
  );
}

/**
 * The knockback left `steps` after the last pose read, decayed as the browser decays its own. A rock
 * pushes a hull that leans on it a little further than its step alone, so the time its travel took
 * may run ahead of its poses by the lead they fly with.
 */
function knockbackSpeed({ speed, steps: flown, spent }: Knockback, steps: number): number {
  const faded = Math.max(flown, spent - PLAYER_MOTION.poseLeadFrames) + steps;
  return speed * PLAYER_MOTION.knockbackRetention ** Math.max(0, faded);
}

/**
 * How many steps a hull takes to cover `distance` at `cruise`, or at the speed `thrown` leaves it
 * while that is faster: a throw fades on every one of them.
 */
function stepsToFly(distance: number, cruise: number, thrown: Knockback | undefined): number {
  let left = distance;
  let steps = 0;
  if (thrown) {
    let speed = knockbackSpeed(thrown, steps);
    while (speed > cruise) {
      if (left <= speed) {
        return steps + left / speed;
      }
      left -= speed;
      steps += 1;
      speed = knockbackSpeed(thrown, steps);
    }
  }
  return steps + left / cruise;
}

/** Cosine of the widest angle between a flown step and the one the rail's guidance takes. */
const RAIL_ALIGNMENT = 0.92;
/** Two places on a rail this close are one: a pose carries its numbers whole. */
const SAME_PLACE_PX = 1e-6;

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
    private readonly onHop: (
      actorId: string,
      from: Position,
      source: ContourLockState,
      target: ContourLockState,
      count: number
    ) => void,
    private readonly contacts: PoseContactPort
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
    locked = actor.contourLock !== null,
    position = actor.position
  ): number {
    const session = this.sessions.get(actor.id);
    const normal = this.flightSpeed(actor, locked, position);
    return session
      ? Math.max(
          normal,
          session.knockback ? knockbackSpeed(session.knockback, 0) : 0,
          fastestKicked(actor.velocity, session.unfelt)
        )
      : normal;
  }

  /** The fastest a hull flies under its own power here, with no knockback. */
  private flightSpeed(actor: GameEntity, locked: boolean, position: Position): number {
    const cruise = loadoutCruise(actor);
    return locked
      ? contourLockSpeed(cruise) * contourDraftMultiplier(actor.contourDraftFrames)
      : terrainSpeedLimit(position, cruise);
  }

  /**
   * The fastest a hull travels under its own power: buffered travel may follow stronger currents
   * before its final reported pose.
   */
  private maximumTravelSpeed(actor: GameEntity, locked: boolean): number {
    return Math.max(
      this.flightSpeed(actor, locked, actor.position),
      locked
        ? contourLockSpeed(loadoutCruise(actor))
        : loadoutCruise(actor) * (1 + TERRAIN.CONTOUR_SPEED_BONUS)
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
      epochAt: now,
      poseAt: now,
      poseCredit: PLAYER_MOTION.poseLeadFrames,
      unflown: 0,
      wasAlive: true,
      unfelt: [],
      flown: new FlownPoses(),
      early: [],
    };
    actor.velocity = capMotionVelocity(actor.velocity, this.legalSpeed(actor));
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
      this.placeAfresh(session, now);
    }
    session.actor.contourLock = null;
    session.actor.velocity = capMotionVelocity(
      session.actor.velocity,
      this.legalSpeed(session.actor)
    );
    session.socket = socket;
    session.actor.ws = socket;
    session.disconnectedUntil = undefined;
    // The replacement browser flies on from the acknowledged pose: pending
    // commands were never simulated.
    this.flyFromRow(session);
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
    // The hull coasts from where it is: nobody is left to answer for a pose still waiting.
    session.early = [];
    session.disconnectedUntil = now + PLAYER_MOTION.reconnectGraceMs;
    session.actor.thrusting = false;
    if (session.actor.contourTransit) {
      this.placeAfresh(session, now);
    }
    session.actor.contourLock = null;
    session.actor.velocity = capMotionVelocity(
      session.actor.velocity,
      this.legalSpeed(session.actor)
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
   *
   * A hull stopped in flight, by a blow or a refused pose, keeps the travel it
   * has earned and not flown, no more and no less, so refused poses mint none.
   * One the server placed somewhere else starts over (`placeAfresh`).
   */
  private handoff(session: Session, now: number, mode: 'handoff' | 'carried' = 'handoff'): void {
    delete session.actor.contourTransit;
    session.actor.contourLock = null;
    const speed = this.legalSpeed(session.actor);
    session.actor.velocity = capMotionVelocity(session.actor.velocity, speed);
    session.epoch += 1;
    session.mode = mode;
    session.flown.clear();
    session.ack = 0;
    this.flyFromRow(session);
    session.epochAt = now;
    session.actor.thrusting = false;
    this.publish(session);
  }

  /**
   * Hand the hull back where the server put it: at the end of a ride, in a new
   * life or for a new socket. Its page flies only the steps due since then,
   * whatever it owed before (`NetClock.owedSince`), so what its poses may fly
   * is counted from now.
   */
  private placeAfresh(session: Session, now: number): void {
    this.handoff(session, now);
    this.restartTravel(session, now);
  }

  /** Forget the travel earned so far: the hull may fly the lead, and what passes from `now`. */
  private restartTravel(session: Session, now: number): void {
    delete session.combo;
    session.poseAt = now;
    session.poseCredit = PLAYER_MOTION.poseLeadFrames;
    session.unflown = 0;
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
      this.legalSpeed(session.actor)
    );
    this.clearHarpoon(session.actor);
    this.placeAfresh(session, now);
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
    pose: FreePose,
    limits: {
      speed: number;
      velocity: number;
      travel: number;
      credit: number;
      hullRadius: number;
    }
  ): MotionEnvelopeRejection['check'] | undefined {
    if (limits.velocity > limits.speed + 1e-6) {
      return 'velocity';
    }
    if (limits.travel > limits.credit + 1e-6) {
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
    return undefined;
  }

  /**
   * Read one pose from `socket`; `settled` hears what became of it. A page flies a little ahead, so
   * a pose can come before the server runs its tick, and a rock its hull bounced off may be struck
   * by another rock on that very tick. Such a bounce looks too fast until the tick has run, so the
   * pose waits for that, and those behind it wait their turn.
   */
  public acceptFreePose(
    socket: WebSocket,
    pose: FreePose,
    now: number,
    settled: EarlyPose['settled']
  ): void {
    this.assertTime(now);
    const session = this.owner(socket);
    if (session && session.early.length > 0) {
      session.early.push({ pose, settled });
      return;
    }
    const read = this.readPose(session, pose, now);
    if ('early' in read) {
      read.session.early.push({ pose: read.early, settled });
    } else {
      settled(read, now);
    }
  }

  /** Read the poses that waited for a tick the rocks have now been moved onto. */
  public settleEarlyPoses(now: number): void {
    for (const session of this.sessions.values()) {
      let next = session.early[0];
      while (next && this.contacts.ran(next.pose.tick ?? 0)) {
        const read = this.readPose(session, next.pose, now);
        if ('early' in read) {
          session.early[0] = { ...next, pose: read.early };
          break;
        }
        // A refusal opened a new epoch and dropped them all.
        session.early.shift();
        next.settled(read, now);
        next = session.early[0];
      }
    }
  }

  /** What becomes of `pose`, or the pose to read again once its tick has run. */
  private readPose(
    session: Session | undefined,
    pose: FreePose,
    now: number
  ): MotionOutcome | { early: FreePose; session: Session } {
    // Until the browser hears of the epoch and flies it, its poses are for the last one. News of it
    // and those poses may each wait as long as a live link can hold them, and the page may hang.
    if (
      session &&
      pose != null &&
      pose.epoch < session.epoch &&
      session.ack === 0 &&
      now - session.epochAt <= CONNECTION_STALE_TIMEOUT_MS
    ) {
      return { ok: false, error: 'Pose from a motion epoch just closed', superseded: true };
    }
    if (!session || !this.validActor(session.actor) || session.mode === 'carried') {
      return { ok: false, error: 'Server still owns this motion transform' };
    }
    if (
      pose == null ||
      pose.epoch !== session.epoch ||
      !Number.isSafeInteger(pose.sequence) ||
      pose.sequence <= session.ack ||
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
    const elapsedMs = now - session.poseAt;
    // A silence counts for as long as a live link can hold a pilot's poses: the
    // browser flew every step of it and keeps sending until it gives the link
    // up. Time the server loop spent blocked is credited in full: nothing the
    // client sent could be read until the block ended.
    const blockedMs = this.blockedMsBetween(session.poseAt, now);
    const creditedMs = Math.min(CONNECTION_STALE_TIMEOUT_MS, elapsedMs - blockedMs) + blockedMs;
    const elapsedFrames = (creditedMs * GAME.FPS) / 1000;
    const blockedFrames = (blockedMs * GAME.FPS) / 1000;
    const candidate = pose.contourLock ?? null;
    const previousLock = session.actor.contourLock;
    const changingRail =
      candidate !== null &&
      previousLock !== null &&
      (candidate.height !== previousLock.height || candidate.direction !== previousLock.direction);
    if (
      changingRail &&
      candidate.height !== previousLock.height &&
      (session.combo?.hops ?? 0) >= CONTOUR_BRIDGE.hopLimit &&
      !comboSettled(session.combo, elapsedFrames)
    ) {
      this.handoff(session, now);
      return { ok: false, error: 'Contour hop combo must settle before another jump' };
    }
    const contour = candidate ? this.contourPoseRejection(session, pose, candidate) : null;
    if (contour) {
      this.handoff(session, now);
      return { ok: false, error: 'Movement left its authoritative contour rail', contour };
    }
    // Use the fastest legal terrain travel for elapsed distance credit. A local
    // endpoint current cannot bound a buffered route through stronger currents.
    // Velocity itself still uses the local ceiling above.
    const travelSpeed = this.maximumTravelSpeed(session.actor, candidate !== null);
    const unflown = Math.min(
      Math.max(session.unflown, LINK_HOLD_TICKS + blockedFrames),
      session.unflown + elapsedFrames
    );
    const steps = session.poseCredit + unflown;
    // Each held pose spends the step it flew. One pose alone spends at most what
    // a page flies at once after a stall, so a silence cannot be spent on a jump.
    const credit = Math.min(
      steps,
      PLAYER_MOTION.poseLeadFrames + MAX_CATCH_UP_TICKS + blockedFrames
    );
    // A contact this pose shows is repeated against the server's own rocks.
    // Only the speed the server itself computes for the bounce widens the
    // envelope; the pose's own claim never does.
    const incoming = { x: session.actor.velocity.x, y: session.actor.velocity.y };
    const tick = this.contacts.flownFor(pose.tick, steps);
    const metAt = { ...velocityAtRocks(pose, incoming) };
    const contactSpeed = this.contacts.probe(session.actor, pose, metAt, tick);
    // The kicks this pose is the first to feel, on the velocity the server
    // held before it: the server's own figures, like a contact's.
    const felt = session.unfelt.filter((kick) => kick.count <= (pose.kicked ?? 0));
    const kickAllowance = fastestKicked(incoming, felt);
    // A kick felt on the step of a contact adds to the bounce the server computed without it. A hull
    // still on its rail bounced off nothing: what it shoulders only slows it.
    const contactAllowance =
      contactSpeed === undefined || candidate
        ? 0
        : contactSpeed + fastestKicked({ x: 0, y: 0 }, felt) + SHIP_CONTACT.SPEED_TOLERANCE;
    const flownSteps = pose.sequence - session.ack - (standsStill(session.actor, pose) ? 1 : 0);
    const displacement = Math.hypot(
      pose.position.x - session.actor.position.x,
      pose.position.y - session.actor.position.y
    );
    // The hull flew this step on the throw it was already on, or on the kick this pose is the first
    // to feel, whichever left it faster. When poses went missing before this one, its last step may
    // be the one that felt the kick, so it has yet to fade. A bounce comes at the end of its step.
    const running = session.knockback;
    const thrown =
      felt.length > 0 && !(running && knockbackSpeed(running, 1) > kickAllowance)
        ? { speed: kickAllowance, steps: -flownSteps, spent: -1 }
        : running;
    const travel = stepsToFly(displacement, travelSpeed, thrown);
    const faded = thrown && {
      speed: thrown.speed,
      steps: thrown.steps + flownSteps,
      spent: thrown.spent + travel,
    };
    // The client samples terrain before its final movement step. Include that
    // point and the last accepted position so current exits and turns do not
    // trigger a correction; displacement is still bounded by server-time credit.
    const cruise = Math.max(
      this.flightSpeed(session.actor, candidate !== null, session.actor.position),
      this.flightSpeed(session.actor, candidate !== null, {
        x: pose.position.x - pose.velocity.x,
        y: pose.position.y - pose.velocity.y,
      })
    );
    const normalSpeed = faded ? Math.max(cruise, knockbackSpeed(faded, 0)) : cruise;
    const speed = Math.max(normalSpeed, contactAllowance);
    const velocity = Math.hypot(pose.velocity.x, pose.velocity.y);
    const hullRadius = hullRadiusForKit(session.actor.kitId);
    const failed = this.failedEnvelopeCheck(pose, {
      speed,
      velocity,
      travel,
      credit,
      hullRadius,
    });
    if (failed === 'velocity' && contactSpeed !== undefined && !this.contacts.ran(tick)) {
      return { early: { ...pose, tick }, session };
    }
    if (failed) {
      session.actor.velocity = capMotionVelocity(session.actor.velocity, speed);
      // A fresh epoch makes the client adopt the last accepted pose. It keeps
      // the earned budget, so rejected commands cannot mint more movement credit.
      const mode = session.mode;
      this.handoff(session, now);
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
          travel,
          credit,
          flownSteps,
          bounced: [...(pose.bounced ?? [])],
          contactAllowance,
          kickAllowance,
        },
      };
    }
    const remaining = Math.max(0, steps - travel);
    session.poseCredit = Math.min(PLAYER_MOTION.poseLeadFrames, remaining);
    // A page that hung, or a link that held its poses, is behind by the steps no pose has been
    // flown for, and stays so until it flies them, however slowly and in however many bursts they
    // come. So each pose takes its own step off that, and time never does.
    session.unflown = Math.max(0, Math.min(unflown - flownSteps, remaining - session.poseCredit));
    session.poseAt = now;
    if (faded) {
      session.knockback = faded;
    }
    if (session.combo) {
      session.combo.time += elapsedFrames;
      // The browser flew on through the news of a new epoch by steps no pose tells of.
      session.combo.flown += session.mode === 'handoff' ? elapsedFrames : flownSteps;
    }
    const tookOver = session.mode === 'handoff';
    session.mode = 'free';
    session.ack = pose.sequence;
    if (changingRail && candidate && previousLock && candidate.height !== previousLock.height) {
      const hops = comboSettled(session.combo, 0) ? 1 : (session.combo?.hops ?? 0) + 1;
      session.combo = { hops, flown: flownSteps, time: PLAYER_MOTION.poseLeadFrames + unflown };
      this.onHop(session.actor.id, { ...session.actor.position }, previousLock, candidate, hops);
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
    session.unfelt = session.unfelt.slice(felt.length);
    // The browser keeps the faster of the throw it is on and the bounce, which its next step flies
    // whole.
    if (contactAllowance > 0 && !(faded && knockbackSpeed(faded, 0) > contactAllowance)) {
      session.knockback = { speed: contactAllowance, steps: -1, spent: -1 };
    }
    this.publish(session);
    if (contactSpeed !== undefined) {
      this.contacts.commit(session.actor, pose, metAt, tick);
    }
    this.contacts.flown(session.actor, pose, tick);
    return { ok: true, blockedMs, tookOver };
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

  /**
   * A new epoch, or a new browser in this one, adopts the row: it flies its
   * first step at the row's velocity, which then fades as any knockback does,
   * and counts its kicks from the start. That step repeats the one a throw under way has just
   * faded by, so it counts as time spent: refused pose after refused pose keeps no throw alive.
   * Poses still waiting for their tick (`settleEarlyPoses`) were flown before it, and are dropped.
   */
  private flyFromRow(session: Session): void {
    const { actor, knockback } = session;
    session.knockback = {
      speed: actor.contourLock ? 0 : Math.hypot(actor.velocity.x, actor.velocity.y),
      steps: -1,
      spent: knockback ? Math.max(0, knockback.spent - knockback.steps) : -1,
    };
    delete session.kick;
    session.unfelt = [];
    session.early = [];
  }

  /** Take the hull for a ride the server moves it on: a contour bridge or a furnace pipe. */
  public carryActor(actorId: string, now: number): void {
    const session = this.sessions.get(actorId);
    if (session) {
      delete session.knockback;
      this.handoff(session, now, 'carried');
    }
  }

  /** Give the hull back to its pilot in a fresh epoch, where the server's ride left it. */
  public handoffActor(actorId: string, now: number): void {
    const session = this.sessions.get(actorId);
    if (session) {
      delete session.knockback;
      this.placeAfresh(session, now);
    }
  }

  /** Finish the bounded server-owned bridge glide on the destination rail. */
  public finishContourBridge(actorId: string, now: number): void {
    const session = this.sessions.get(actorId);
    if (!session) {
      return;
    }
    this.beginFreeEpoch(session, now);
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
    this.flyFromRow(session);
    session.epochAt = now;
    this.restartTravel(session, now);
  }

  private placeFixtureSession(session: Session, position: Position, now: number): boolean {
    session.actor.contourLock = null;
    session.actor.position = { ...position };
    session.actor.velocity = { x: 0, y: 0 };
    this.beginFreeEpoch(session, now);
    session.actor.thrusting = false;
    session.actor.lastUpdate = now;
    this.publish(session);
    return true;
  }

  /**
   * End a rail ride or a bridge glide at a physical contact, even when
   * protection prevents health loss. A pilot riding a rail flies their own
   * hull, so the end of the ride reaches them as any blow does, as a kick:
   * their browser lets go of the rail when it feels one, and flies on from
   * where it is. Until then it is honestly still on the rail.
   */
  public releaseContourLock(actorId: string, now: number): void {
    const session = this.sessions.get(actorId);
    if (session?.actor.contourTransit) {
      this.placeAfresh(session, now);
    } else if (session?.actor.contourLock) {
      this.kick(actorId, now, { x: 0, y: 0 });
    }
  }

  /**
   * Why a pose is not on the rail it says it rides, or null when it is. A pose
   * is sent by the step that flew it, and the pilot takes a rail or hops to
   * another between two steps: so the rail must have been in reach where the
   * last pose left the hull, and this one stands exactly one step on from there,
   * the way the rail's guidance takes a hull at the speed it flew. Guidance
   * turns a slow hull in more sharply than a fast one, so a hull a tow cable
   * holds nearly still is judged at that crawl. A hull glides in to its rail at
   * its own pace, so one still off it is judged by whether it came closer,
   * never by how long it has taken or how far the slope there makes it look.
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
    const from = session.actor.position;
    const inReach =
      continuing ||
      (previous
        ? canHopContour(from, previous, candidate)
        : contourLockDistance(from, candidate) <=
          navigationCaptureRadius(session.actor.navigationAssistFrames));
    const moved = { x: pose.position.x - from.x, y: pose.position.y - from.y };
    // A pose that only says its pilot is still there repeats the place of the last.
    const oneStep =
      Math.hypot(moved.x, moved.y) < SAME_PLACE_PX ||
      Math.hypot(moved.x - pose.velocity.x, moved.y - pose.velocity.y) < SAME_PLACE_PX;
    const heightLeft = Math.abs(geometry.height - candidate.height);
    const heightLeftBefore = Math.abs(
      contourLockGeometry(from, candidate).height - candidate.height
    );
    const strayed =
      continuing &&
      heightLeft > heightLeftBefore &&
      (geometry.distance === null || geometry.distance > CONTOUR_LOCK.railTolerance);
    const actualSpeed = Math.hypot(pose.velocity.x, pose.velocity.y);
    const flown = contourRailVelocity(
      { x: pose.position.x - pose.velocity.x, y: pose.position.y - pose.velocity.y },
      candidate,
      actualSpeed
    );
    const alignment = !flown
      ? null
      : actualSpeed < 1e-6
        ? 1
        : (pose.velocity.x * flown.x + pose.velocity.y * flown.y) /
          (actualSpeed * Math.hypot(flown.x, flown.y));
    const reason = !inReach
      ? 'rail-reach'
      : !oneStep
        ? 'rail-step'
        : strayed
          ? 'rail-distance'
          : alignment === null || alignment < RAIL_ALIGNMENT
            ? 'rail-heading'
            : null;
    return reason
      ? {
          reason,
          position: { ...pose.position },
          previousPosition: { ...from },
          velocity: { ...pose.velocity },
          lock: { ...candidate },
          heightLeftBefore,
          heightLeft,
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
        this.placeAfresh(session, now);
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
    return state ? { ...state } : undefined;
  }

  public reset(): void {
    for (const session of this.sessions.values()) {
      this.removeSession(session);
    }
    this.sweptEarly.length = 0;
    this.blockedSpans = [];
  }
}
