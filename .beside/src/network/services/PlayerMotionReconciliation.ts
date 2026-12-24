import { finiteMotionVector } from '../../../shared/playerMotion';
import type {
  ContourLockState,
  PlayerMotionState,
  Position,
  ServerEntityData,
} from '../../../shared-types';
import type { Ship } from '../../entities/ship/Ship';
import type { LocalCorrection } from '../prediction/localCorrection';
import type { MotionDiagnostics } from '../prediction/motionDiagnostics';
import type { NetClock } from '../prediction/netClock';

interface PlayerPose {
  motionEpoch: number;
  motionSequence: number;
  motionTick: number;
  position: Position;
  velocity: Position;
  angle: number;
  thrusting: boolean;
  contourLock: ContourLockState | null;
  bounced?: string[];
  kicked?: number;
}

/** Below this a pose copy is not a visible correction. */
const NOTICEABLE_PX = 0.5;

/**
 * Reconcile authoritative corrections, respawns and reconnects; ordinary
 * flight stays predicted. A new epoch places the hull once, on the snapshot
 * that opens it, and the browser flies on from there at once: it never waits
 * for the server to confirm the epoch, so nothing is copied when that comes.
 * A page that stalled across the news still owes steps for ticks before the
 * server placed the hull. The hull was the server's then, so it stands where it
 * was placed through those and flies the rest.
 * Only a hull the server is `carried` along by follows every snapshot. A
 * correction of a living hull is eased on screen by `LocalCorrection`; kicks
 * from the server (hull bumps, surge rings) change the predicted velocity
 * without moving the hull.
 */
export class PlayerMotionReconciliation {
  private appliedKick = { count: 0, x: 0, y: 0 };

  constructor(
    private readonly clock: NetClock,
    private readonly correction: LocalCorrection,
    private readonly diagnostics: MotionDiagnostics
  ) {}

  private actorId?: string;
  private motion?: PlayerMotionState;
  private nextPoseSequence = 0;
  private lastSnapshotAt = -1;
  /** The server tick of the snapshot that last placed the hull. */
  private placedTick = -1;
  private waitingForResume = false;
  private authoritativeAlive = false;
  private acknowledgedContourLockVersion = 0;
  private pendingContourLock: { version: number; sequence: number } | undefined;

  private assertTime(now: number): void {
    if (!Number.isFinite(now) || now < 0) {
      throw new RangeError('Prediction requires a finite local clock');
    }
  }

  public awaitAuthoritativePose(): void {
    this.waitingForResume = true;
  }

  /**
   * Whether the server moves the hull on the step being flown, so the browser
   * neither flies it nor sends a pose: it carries the hull, a new socket has
   * yet to place it, or the step was due before the server placed it.
   */
  public serverMovesHull(): boolean {
    return (
      this.waitingForResume ||
      this.motion?.mode === 'carried' ||
      (this.motion !== undefined && this.clock.owedSince(this.placedTick))
    );
  }

  /** Fold in the local pilot's row from the snapshot stamped `tick`. */
  public rebase(snapshot: ServerEntityData, ship: Ship, tick: number, now: number): boolean {
    this.assertTime(now);
    const state = snapshot.playerMotion;
    if (!state) {
      // Absence is terminal only when not awaiting a resumable keyframe. A
      // pre-acknowledgment row cannot turn constrained movement on.
      if (this.waitingForResume) {
        return false;
      }
      if (this.motion) {
        throw new Error('Player snapshot omitted its motion state');
      }
      return false;
    }
    if (
      !snapshot.id ||
      !Number.isSafeInteger(state.epoch) ||
      state.epoch < 0 ||
      !Number.isSafeInteger(state.ack) ||
      state.ack < 0 ||
      !['free', 'handoff', 'carried'].includes(state.mode) ||
      !finiteMotionVector(snapshot.position) ||
      !finiteMotionVector(snapshot.velocity) ||
      !Number.isFinite(snapshot.angle) ||
      !Number.isFinite(snapshot.mass) ||
      snapshot.mass <= 0
    ) {
      throw new RangeError('Invalid authoritative player motion snapshot');
    }
    if (this.actorId != null && this.actorId !== '' && snapshot.id !== this.actorId) {
      this.reset();
    }
    const previous = this.motion;
    if (
      now < this.lastSnapshotAt ||
      (previous &&
        (state.epoch < previous.epoch ||
          (state.epoch === previous.epoch && state.ack < previous.ack)))
    ) {
      return false;
    }
    const newEpoch = !previous || state.epoch !== previous.epoch;
    const resumed = this.waitingForResume;
    const carried = state.mode === 'carried';
    const placed = newEpoch || resumed || carried;
    const wasFlying = this.authoritativeAlive && ship.health > 0 && !ship.exploding;
    if (newEpoch || resumed) {
      this.nextPoseSequence = state.ack + 1;
    } else {
      this.nextPoseSequence = Math.max(this.nextPoseSequence, state.ack + 1);
    }
    this.actorId = snapshot.id;
    this.motion = { ...state };
    this.lastSnapshotAt = now;
    this.waitingForResume = false;
    this.authoritativeAlive =
      snapshot.health > 0 && !snapshot.exploding && snapshot.respawnTimer === undefined;
    // Never write health or resurrect a local predicted death. Lifecycle belongs
    // to Player.updateFromServer; motion/resources are reconciled here, while
    // ship.thrusting remains owned by local keyboard, mouse, and touch intent.
    this.reconcileContourLock(snapshot, ship, placed);
    if (placed) {
      this.placedTick = tick;
      const flying =
        wasFlying && this.authoritativeAlive && !resumed && !ship.furnaceTransit && !ship.rescue;
      // A hull the server carries is copied every snapshot; only the copy that
      // starts or ends the ride is a correction.
      this.showCorrection(ship, snapshot.position, flying, newEpoch || resumed);
      if (newEpoch && previous && flying) {
        this.diagnostics.noteServerEpoch();
      }
      ship.position = { ...snapshot.position };
      ship.velocity = { ...snapshot.velocity };
      ship.knockbackVelocityLimit = snapshot.contourLock
        ? 0
        : Math.hypot(snapshot.velocity.x, snapshot.velocity.y);
      ship.angle = snapshot.angle;
      ship.mass = snapshot.mass;
    }
    this.applyKick(state, ship, newEpoch || resumed);
    return true;
  }

  /**
   * Show a pose copy. A living hull in flight is eased to its new place by
   * the render offset; anything else (a respawn, a ride, a reconnect) or a
   * jump past the blend limit is shown at once.
   */
  private showCorrection(ship: Ship, to: Position, flying: boolean, counted: boolean): void {
    const jump = Math.hypot(to.x - ship.position.x, to.y - ship.position.y);
    if (jump <= NOTICEABLE_PX) {
      return;
    }
    if (!flying) {
      this.correction.clear();
      this.diagnostics.noteTeleport();
      return;
    }
    if (this.correction.absorb(ship.position, to) === 'snap') {
      this.diagnostics.noteCorrection('hard');
      this.diagnostics.noteTeleport();
      return;
    }
    if (counted) {
      this.diagnostics.noteCorrection('blend');
    }
  }

  /**
   * Fold in the kicks the server added to this epoch since the last snapshot:
   * the velocity change only, so the hull keeps its place and its pilot keeps
   * flying. A new epoch, or a resumed one, starts the count over: the velocity
   * just copied holds none of the kicks the row still lists.
   */
  private applyKick(state: PlayerMotionState, ship: Ship, restarted: boolean): void {
    const kick = state.kick;
    if (restarted) {
      this.appliedKick = { count: 0, x: 0, y: 0 };
    }
    if (!kick || kick.count <= this.appliedKick.count) {
      return;
    }
    if (state.mode !== 'carried') {
      ship.velocity = {
        x: ship.velocity.x + kick.x - this.appliedKick.x,
        y: ship.velocity.y + kick.y - this.appliedKick.y,
      };
      ship.knockbackVelocityLimit = Math.max(
        ship.knockbackVelocityLimit,
        Math.hypot(ship.velocity.x, ship.velocity.y)
      );
      ship.releaseContourLock(true);
      this.diagnostics.noteKick();
    }
    this.appliedKick = { ...kick };
  }

  private reconcileContourLock(snapshot: ServerEntityData, ship: Ship, reset: boolean): void {
    const authoritative = snapshot.contourLock ?? null;
    if (reset) {
      ship.contourLock = authoritative ? { ...authoritative } : null;
      this.acknowledgedContourLockVersion = ship.contourLockInputVersion;
      this.pendingContourLock = undefined;
      if (ship.movementLocked || ship.exploding || ship.health <= 0) {
        ship.releaseContourLock();
      }
      return;
    }
    const pending = this.pendingContourLock;
    if (pending && (snapshot.playerMotion?.ack ?? -1) >= pending.sequence) {
      this.acknowledgedContourLockVersion = pending.version;
      this.pendingContourLock = undefined;
    }
    if (ship.contourLockInputVersion === this.acknowledgedContourLockVersion) {
      ship.contourLock = authoritative ? { ...authoritative } : null;
    }
  }

  /**
   * The next pose of this epoch, or null while the server carries the hull or
   * it is not alive. `bounced` names the rocks the hull bounced off since the
   * last pose (`RockMotion.takeBounces`).
   */
  public buildPose(ship: Ship, bounced: string[]): PlayerPose | null {
    if (
      !this.motion ||
      this.serverMovesHull() ||
      !this.authoritativeAlive ||
      ship.exploding ||
      ship.health <= 0
    ) {
      return null;
    }
    if (
      !finiteMotionVector(ship.position) ||
      !finiteMotionVector(ship.velocity) ||
      !Number.isFinite(ship.angle)
    ) {
      throw new RangeError('Cannot acknowledge an invalid local motion pose');
    }
    const sequence = this.nextPoseSequence++;
    if (
      ship.contourLockInputVersion !== this.acknowledgedContourLockVersion &&
      this.pendingContourLock?.version !== ship.contourLockInputVersion
    ) {
      this.pendingContourLock = { version: ship.contourLockInputVersion, sequence };
    }
    const motionTick = Math.max(0, Math.round(this.clock.predictionTick()));
    this.clock.notePoseSent(sequence);
    return {
      motionEpoch: this.motion.epoch,
      motionSequence: sequence,
      motionTick,
      position: { ...ship.position },
      velocity: { ...ship.velocity },
      angle: Math.atan2(Math.sin(ship.angle), Math.cos(ship.angle)),
      thrusting: ship.thrusting,
      contourLock: ship.contourLock ? { ...ship.contourLock } : null,
      ...(bounced.length > 0 ? { bounced } : {}),
      ...(this.appliedKick.count > 0 ? { kicked: this.appliedKick.count } : {}),
    };
  }

  public reset(): void {
    delete this.actorId;
    delete this.motion;
    this.nextPoseSequence = 0;
    this.lastSnapshotAt = -1;
    this.placedTick = -1;
    this.waitingForResume = false;
    this.authoritativeAlive = false;
    this.acknowledgedContourLockVersion = 0;
    this.pendingContourLock = undefined;
    this.appliedKick = { count: 0, x: 0, y: 0 };
    this.correction.clear();
  }
}
