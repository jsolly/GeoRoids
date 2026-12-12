import { asteroidCrewNeeded } from '../../../shared/asteroidScale';
import { stepRockMotion } from '../../../shared/physics/rockStep';
import { isTowCableUtility } from '../../../shared/shipUtilities';
import { tickTowCable } from '../../../shared/towCable';
import type {
  AsteroidBoost,
  AsteroidData,
  HaulerUtilityId,
  Position,
  ShipKitId,
  TowCable,
  Velocity,
} from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';
import { worldFurnaces } from '../worldExploration';
import type { MotionDiagnostics } from './motionDiagnostics';
import { emptySampledPose, MotionSamples, type SampledPose } from './motionSamples';
import type { NetClock } from './netClock';

/** A rock whose edge comes this close to the local hull is predicted. */
const PREDICT_ENTER_PX = 300;
/** ...and stays predicted until its edge is this far away. */
const PREDICT_EXIT_PX = 420;
/** The most ticks a snapshot is carried forward to meet the local hull's tick: half a second. */
const MAX_FORWARD_TICKS = 30;
/** A drawn rock further than this from its corrected pose jumps there instead of easing. */
export const ROCK_SNAP_PX = 160;
/** Per-frame retention of a rock's drawn error: a 150 ms time constant. */
const ERROR_RETENTION = Math.exp(-1 / 9);
/** The drawn error never closes faster than this, so a large correction reads as motion. */
const ERROR_STEP_CAP_PX = 4;
/** Below this a correction is not worth counting. */
const NOTICEABLE_PX = 0.5;
/** A rock the local hull hit waits at most this long for the server to read that pose. */
const CONTACT_HOLD_FRAMES = 90;
/** Local hull poses remembered for replaying a tow: one second. */
const HULL_HISTORY = 64;

/** The local hull as rock prediction reads it. */
interface PredictingHull {
  position: Position;
  velocity: Velocity;
  kitId: ShipKitId;
  haulerUtility?: HaulerUtilityId;
  harpoonTargetId: string | null;
  towCable?: TowCable | null;
  exploding: boolean;
  health: number;
}

/** What one frame of rock motion needs to know. */
export interface RockFrame {
  clock: NetClock;
  /** The flying local hull rocks are predicted around; undefined draws every rock from snapshots. */
  hull: PredictingHull | undefined;
  /** Rocks other pilots hold on a harpoon. Their tow is not predicted here, so they are drawn from snapshots. */
  remoteCargo: ReadonlySet<string>;
}

/** The pose of a predicted rock the contact solver may push. */
interface PredictedRock {
  readonly roid: Roid;
  readonly body: RockBody;
}

interface RockBody {
  position: Position;
  velocity: Velocity;
  angularVelocity: number;
  angle: number;
  boost?: AsteroidBoost | null;
  contourRider?: AsteroidData['contourRider'];
}

function emptyBody(): RockBody {
  return { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 }, angularVelocity: 0, angle: 0 };
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

class RockTrack implements PredictedRock {
  readonly samples = new MotionSamples();
  /** The newest server row's pose, at `serverTick`. */
  readonly server = emptyBody();
  serverTick = -1;
  /** True while the newest server row has not been folded into the predicted body. */
  unreconciled = false;
  predicted = false;
  /** The simulated rock, at the local hull's tick. Drawn at `body + error`. */
  readonly body = emptyBody();
  errorX = 0;
  errorY = 0;
  errorAngle = 0;
  /** The pose the local hull hit this rock on; snapshots older than its reading are not reconciled. */
  holdSequence: number | undefined;
  holdFrames = 0;

  constructor(readonly roid: Roid) {}
}

/** The local hull's recent poses keyed by the server tick each was flown for. */
class HullHistory {
  private readonly ticks = new Float64Array(HULL_HISTORY).fill(Number.NaN);
  private readonly xs = new Float64Array(HULL_HISTORY);
  private readonly ys = new Float64Array(HULL_HISTORY);
  private readonly vxs = new Float64Array(HULL_HISTORY);
  private readonly vys = new Float64Array(HULL_HISTORY);

  record(tick: number, hull: PredictingHull): void {
    const slot = tick % HULL_HISTORY;
    this.ticks[slot] = tick;
    this.xs[slot] = hull.position.x;
    this.ys[slot] = hull.position.y;
    this.vxs[slot] = hull.velocity.x;
    this.vys[slot] = hull.velocity.y;
  }

  /** The hull flown for `tick`, written into `out`; false when that tick is not remembered. */
  at(tick: number, out: { position: Position; velocity: Velocity }): boolean {
    const slot = ((tick % HULL_HISTORY) + HULL_HISTORY) % HULL_HISTORY;
    if (this.ticks[slot] !== tick) {
      return false;
    }
    out.position.x = this.xs[slot] ?? 0;
    out.position.y = this.ys[slot] ?? 0;
    out.velocity.x = this.vxs[slot] ?? 0;
    out.velocity.y = this.vys[slot] ?? 0;
    return true;
  }

  clear(): void {
    this.ticks.fill(Number.NaN);
  }
}

/**
 * Where every rock the browser knows is drawn, and how the ones near the local
 * hull move between snapshots.
 *
 * A rock near the local hull, or towed by it, is **predicted**: the shared
 * belt step (`shared/physics/rockStep.ts`) moves it each frame at the local
 * hull's tick, the local hull's contacts and tow act on it at once, and each
 * snapshot is carried forward from its own tick to that tick with the same
 * step (replaying the local tow) before it corrects the rock. The correction
 * leaves the simulated rock exactly on the forwarded pose and moves the drawn
 * rock there over about 150 ms, never faster than 4 px a frame; past
 * `ROCK_SNAP_PX` it jumps. A rock the local hull just hit keeps its predicted
 * knock until a snapshot shows the server has read that pose.
 *
 * Every other rock is **interpolated**: drawn about 100 ms behind the newest
 * snapshot, between two real samples (`MotionSamples`), like remote ships.
 * Crossing between the two modes eases the same way.
 */
export class RockMotion {
  private readonly tracks = new Map<string, RockTrack>();
  private readonly hullHistory = new HullHistory();
  private readonly forward = emptyBody();
  private readonly drawn = emptySampledPose();
  private readonly replayHull = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    towCable: null as TowCable | null,
    harpoonTargetId: null as string | null,
    exploding: false,
    health: 1,
  };
  private readonly towedRock = {
    id: '',
    health: 1,
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
  };
  private readonly predictedRocks: RockTrack[] = [];
  private frame: RockFrame | undefined;

  constructor(private readonly diagnostics: MotionDiagnostics) {}

  /** A snapshot stamped `tick` reported `row` for `roid`; its metadata is already applied. */
  receive(roid: Roid, row: AsteroidData, tick: number): void {
    let track = this.tracks.get(roid.id);
    const fresh = !track || track.roid !== roid;
    if (!track || fresh) {
      track = new RockTrack(roid);
      this.tracks.set(roid.id, track);
    }
    const pose: SampledPose = this.drawn;
    pose.x = row.position.x;
    pose.y = row.position.y;
    pose.vx = row.velocity.x;
    pose.vy = row.velocity.y;
    pose.angle = row.rotation;
    pose.spin = row.angularVelocity;
    if (!track.samples.push(tick, pose)) {
      return;
    }
    const server = track.server;
    server.position.x = row.position.x;
    server.position.y = row.position.y;
    server.velocity.x = row.velocity.x;
    server.velocity.y = row.velocity.y;
    server.angle = row.rotation;
    server.angularVelocity = row.angularVelocity;
    server.contourRider = row.contourRider ? { ...row.contourRider } : null;
    track.serverTick = tick;
    track.unreconciled = true;
    if (fresh) {
      // Until the first frame places it, a new rock stands where the server put it.
      this.place(track, row.position.x, row.position.y, row.rotation);
    }
    if (track.predicted && this.frame && track.holdSequence === undefined) {
      // Between frames: the rock is at the tick the last frame flew.
      this.reconcile(track, this.frame, Math.round(this.frame.clock.predictionTick()));
    }
  }

  /** The rock left the belt. */
  forget(id: string): void {
    this.tracks.delete(id);
  }

  /** A new world: forget every rock and the hull's history. */
  clear(): void {
    this.tracks.clear();
    this.hullHistory.clear();
    this.predictedRocks.length = 0;
    this.frame = undefined;
  }

  /** The rocks the local hull's contacts act on this frame. */
  predicted(): readonly PredictedRock[] {
    return this.predictedRocks;
  }

  /**
   * The local hull hit `rock` on the pose about to be sent: keep the knock
   * until the server has read that pose.
   */
  holdForContact(rock: PredictedRock, frame: RockFrame): void {
    const track = this.tracks.get(rock.roid.id);
    if (!track) {
      return;
    }
    track.holdSequence = frame.clock.nextPoseSequence();
    track.holdFrames = CONTACT_HOLD_FRAMES;
  }

  /** Advance every rock one frame. Run after the local hull moved and before its contacts. */
  step(frame: RockFrame): void {
    this.frame = frame;
    const hull = frame.hull;
    const predictionTick = Math.round(frame.clock.predictionTick());
    if (hull) {
      this.hullHistory.record(predictionTick, hull);
    }
    this.predictedRocks.length = 0;
    const renderTick = frame.clock.interpolationTick();
    for (const track of this.tracks.values()) {
      const wanted = this.wantsPrediction(track, frame);
      if (wanted !== track.predicted) {
        this.switchMode(track, wanted, frame, renderTick);
      }
      if (track.predicted) {
        this.stepPredicted(track, frame);
        this.predictedRocks.push(track);
      } else {
        this.stepInterpolated(track, renderTick);
      }
    }
  }

  /** Write every predicted rock's drawn pose after the frame's contacts. */
  present(): void {
    for (const track of this.predictedRocks) {
      this.decayError(track);
      this.writeDrawn(track);
    }
  }

  private wantsPrediction(track: RockTrack, frame: RockFrame): boolean {
    const hull = frame.hull;
    const roid = track.roid;
    if (!hull || track.serverTick < 0 || frame.remoteCargo.has(roid.id)) {
      return false;
    }
    if (hull.harpoonTargetId === roid.id) {
      return true;
    }
    const edge =
      Math.hypot(roid.position.x - hull.position.x, roid.position.y - hull.position.y) - roid.r;
    return edge < (track.predicted ? PREDICT_EXIT_PX : PREDICT_ENTER_PX);
  }

  private switchMode(
    track: RockTrack,
    predicted: boolean,
    frame: RockFrame,
    renderTick: number | undefined
  ): void {
    const roid = track.roid;
    const drawnX = roid.position.x;
    const drawnY = roid.position.y;
    const drawnAngle = roid.angle;
    track.predicted = predicted;
    track.holdSequence = undefined;
    if (predicted) {
      // Carried to the tick before this frame's; the frame's own step follows.
      this.forwardServer(track, frame, Math.round(frame.clock.predictionTick()) - 1);
      this.adopt(track, this.forward);
    } else {
      const tick = renderTick ?? track.samples.newestTick() ?? 0;
      track.samples.evaluate(tick, this.drawn);
      track.body.position.x = this.drawn.x;
      track.body.position.y = this.drawn.y;
      track.body.angle = this.drawn.angle;
    }
    this.setError(track, drawnX, drawnY, drawnAngle);
  }

  private stepPredicted(track: RockTrack, frame: RockFrame): void {
    if (track.holdSequence !== undefined) {
      track.holdFrames -= 1;
      if (frame.clock.poseAcknowledged(track.holdSequence) || track.holdFrames <= 0) {
        track.holdSequence = undefined;
      }
    }
    if (track.holdSequence === undefined && track.unreconciled) {
      this.reconcile(track, frame, Math.round(frame.clock.predictionTick()) - 1);
    }
    const body = track.body;
    body.boost = track.roid.boost ?? null;
    stepRockMotion(body, track.roid.r, worldFurnaces);
    body.angle = wrapAngle(body.angle + body.angularVelocity);
    if (frame.hull) {
      this.tow(track, body, frame.hull);
    }
    this.writeDrawn(track);
  }

  private stepInterpolated(track: RockTrack, renderTick: number | undefined): void {
    const tick = renderTick ?? track.samples.newestTick();
    if (tick === undefined || !track.samples.evaluate(tick, this.drawn)) {
      return;
    }
    const body = track.body;
    body.position.x = this.drawn.x;
    body.position.y = this.drawn.y;
    body.velocity.x = this.drawn.vx;
    body.velocity.y = this.drawn.vy;
    body.angle = this.drawn.angle;
    body.angularVelocity = this.drawn.spin;
    this.decayError(track);
    this.writeDrawn(track);
  }

  /**
   * Fold the newest snapshot into a predicted rock: carry it to the local
   * hull's tick, make that the simulated rock, and turn the jump into drawn
   * error.
   */
  private reconcile(track: RockTrack, frame: RockFrame, targetTick: number): void {
    const roid = track.roid;
    const drawnX = roid.position.x;
    const drawnY = roid.position.y;
    const drawnAngle = roid.angle;
    this.forwardServer(track, frame, targetTick);
    this.adopt(track, this.forward);
    const jump = this.setError(track, drawnX, drawnY, drawnAngle);
    this.writeDrawn(track);
    if (jump > ROCK_SNAP_PX) {
      this.diagnostics.noteRockCorrection('snap');
    } else if (jump > NOTICEABLE_PX) {
      this.diagnostics.noteRockCorrection('blend');
    }
  }

  /** The newest server pose carried to `targetTick`, into `this.forward`. */
  private forwardServer(track: RockTrack, frame: RockFrame, targetTick: number): void {
    const forward = this.forward;
    const server = track.server;
    forward.position.x = server.position.x;
    forward.position.y = server.position.y;
    forward.velocity.x = server.velocity.x;
    forward.velocity.y = server.velocity.y;
    forward.angle = server.angle;
    forward.angularVelocity = server.angularVelocity;
    forward.contourRider = server.contourRider ? { ...server.contourRider } : null;
    forward.boost = track.roid.boost ? { ...track.roid.boost } : null;
    track.unreconciled = false;
    const ticks = Math.max(0, Math.min(MAX_FORWARD_TICKS, targetTick - track.serverTick));
    const hull = frame.hull;
    for (let tick = 0; tick < ticks; tick++) {
      stepRockMotion(forward, track.roid.r, worldFurnaces);
      forward.angle = wrapAngle(forward.angle + forward.angularVelocity);
      if (hull && this.hullHistory.at(track.serverTick + tick + 1, this.replayHull)) {
        this.replayHull.towCable = hull.towCable ?? null;
        this.replayHull.harpoonTargetId = hull.harpoonTargetId;
        this.tow(track, forward, hull, this.replayHull);
      }
    }
  }

  private adopt(track: RockTrack, from: RockBody): void {
    const body = track.body;
    body.position.x = from.position.x;
    body.position.y = from.position.y;
    body.velocity.x = from.velocity.x;
    body.velocity.y = from.velocity.y;
    body.angle = from.angle;
    body.angularVelocity = from.angularVelocity;
    body.contourRider = from.contourRider ?? null;
  }

  /**
   * The local cable pulls its cargo, as `pullHarpoonTarget` does on the
   * server, when this pilot alone can haul it. `pose` is the hull the cable
   * pulls toward: the live hull, or a remembered one while replaying.
   */
  private tow(
    track: RockTrack,
    body: RockBody,
    hull: PredictingHull,
    pose: { position: Position; velocity: Velocity } = hull
  ): void {
    const roid = track.roid;
    const cable = hull.towCable;
    if (
      !cable ||
      cable.targetId !== roid.id ||
      hull.harpoonTargetId !== roid.id ||
      hull.kitId !== 'hauler' ||
      !isTowCableUtility(hull) ||
      hull.exploding ||
      hull.health <= 0 ||
      roid.health === 0 ||
      roid.boost?.phase === 'burning' ||
      roid.id.startsWith('frontier:') ||
      asteroidCrewNeeded(roid.r) > 1
    ) {
      return;
    }
    body.contourRider = null;
    const host = this.replayHull;
    if (pose !== host) {
      host.position.x = pose.position.x;
      host.position.y = pose.position.y;
      host.velocity.x = pose.velocity.x;
      host.velocity.y = pose.velocity.y;
    }
    host.towCable = cable;
    host.harpoonTargetId = hull.harpoonTargetId;
    const rock = this.towedRock;
    rock.id = roid.id;
    rock.health = roid.health;
    rock.position = body.position;
    rock.velocity = body.velocity;
    tickTowCable(host, rock, true);
  }

  /** Make the drawn pose stay where it is while the body moved; returns the jump in px. */
  private setError(track: RockTrack, drawnX: number, drawnY: number, drawnAngle: number): number {
    const errorX = drawnX - track.body.position.x;
    const errorY = drawnY - track.body.position.y;
    const jump = Math.hypot(errorX, errorY);
    if (jump > ROCK_SNAP_PX) {
      track.errorX = 0;
      track.errorY = 0;
      track.errorAngle = 0;
    } else {
      track.errorX = errorX;
      track.errorY = errorY;
      track.errorAngle = wrapAngle(drawnAngle - track.body.angle);
    }
    return jump;
  }

  private decayError(track: RockTrack): void {
    const length = Math.hypot(track.errorX, track.errorY);
    if (length === 0) {
      track.errorAngle *= ERROR_RETENTION;
      return;
    }
    const next = Math.max(length * ERROR_RETENTION, length - ERROR_STEP_CAP_PX);
    const scale = next < 0.01 ? 0 : next / length;
    track.errorX *= scale;
    track.errorY *= scale;
    track.errorAngle *= ERROR_RETENTION;
  }

  private writeDrawn(track: RockTrack): void {
    const roid = track.roid;
    const body = track.body;
    roid.position.x = body.position.x + track.errorX;
    roid.position.y = body.position.y + track.errorY;
    roid.velocity.x = body.velocity.x;
    roid.velocity.y = body.velocity.y;
    roid.angle = body.angle + track.errorAngle;
    roid.angularVelocity = body.angularVelocity;
    if (track.predicted) {
      roid.contourRider = body.contourRider ?? null;
    }
  }

  private place(track: RockTrack, x: number, y: number, angle: number): void {
    track.body.position.x = x;
    track.body.position.y = y;
    track.body.angle = angle;
    track.roid.position.x = x;
    track.roid.position.y = y;
    track.roid.angle = angle;
  }
}
