import { asteroidCrewNeeded } from '../../../shared/asteroidScale';
import {
  asteroidBodyInto,
  type ContactBody,
  emptyContactBody,
  ROCK_SEPARATION,
} from '../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../shared/physics/contact';
import { stepRockMotion } from '../../../shared/physics/rockStep';
import {
  resolvePoseContact,
  rockIsAnchored,
  rockTakesRam,
  SHIP_CONTACT,
} from '../../../shared/physics/shipContact';
import { isTowCableUtility } from '../../../shared/shipUtilities';
import { tickTowCable } from '../../../shared/towCable';
import type {
  AsteroidBoost,
  AsteroidData,
  AsteroidMaterial,
  HaulerUtilityId,
  Position,
  ShipKitId,
  TowCable,
  Velocity,
} from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';
import { worldFurnaces } from '../worldExploration';
import type { MotionDiagnostics } from './motionDiagnostics';
import {
  emptySampledPose,
  MotionSamples,
  ROCK_EXTRAPOLATION_TICKS,
  type SampledPose,
} from './motionSamples';
import type { NetClock } from './netClock';

/** A rock whose edge comes this close to the local hull is predicted. */
const PREDICT_ENTER_PX = 300;
/** ...and stays predicted until its edge is this far away. */
const PREDICT_EXIT_PX = 420;
/**
 * The most ticks a snapshot is carried forward to meet the local hull's tick:
 * a second, enough for a 150 ms trip each way plus a lost TCP segment's
 * retransmit stall, after which every snapshot behind it arrives at once.
 */
const MAX_FORWARD_TICKS = 60;
/** A drawn rock further than this from its corrected pose jumps there instead of easing. */
const ROCK_SNAP_PX = 160;
/** Per-frame retention of a rock's drawn error: a 150 ms time constant. */
const ERROR_RETENTION = Math.exp(-1 / 9);
/** The drawn error never closes faster than this, so a large correction reads as motion. */
const ERROR_STEP_CAP_PX = 4;
/** Below this a correction is not worth counting. */
const NOTICEABLE_PX = 0.5;
/** Local hull poses remembered for replaying a tow: two seconds, past the longest carry. */
const HULL_HISTORY = 128;
/** Sent poses remembered for replaying their contacts: two seconds of 60 Hz poses. */
const POSE_LOG = 128;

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
  /** Fill `out` with the predicted rock as the contact solver sees it; velocity writes through. */
  contactBodyInto(out: ContactBody): ContactBody;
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
  return {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    angularVelocity: 0,
    angle: 0,
  };
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** Whether a predicted rock takes part in rock-on-rock contact (`AsteroidManager.collideAwake`). */
function collides(track: RockTrack, which: 'body' | 'forward', cargo: string | null): boolean {
  return (
    track.roid.health > 0 && track.roid.id !== cargo && track[which].boost?.phase !== 'burning'
  );
}

/** The fields `asteroidBodyInto` reads, kept per rock so a contact allocates nothing. */
interface RockShape {
  position: Position;
  velocity: Velocity;
  angularVelocity: number;
  size: number;
  material?: AsteroidMaterial;
}

class RockTrack implements PredictedRock {
  readonly samples = new MotionSamples(ROCK_EXTRAPOLATION_TICKS);
  /** The newest server row's pose, at `serverTick`. */
  readonly server = emptyBody();
  serverTick = -1;
  /** True while the newest server row has not been folded into the predicted body. */
  unreconciled = false;
  predicted = false;
  /** The simulated rock, at the local hull's tick. Drawn at `body + error`. */
  readonly body = emptyBody();
  /** The newest server pose being carried forward to the local hull's tick. */
  readonly forward = emptyBody();
  /** The tick `forward` stands at while it is carried. */
  forwardTick = 0;
  /** The next sent pose whose contact `forward` has yet to meet. */
  nextPose: number | undefined;
  errorX = 0;
  errorY = 0;
  errorAngle = 0;
  private readonly shape: RockShape;

  constructor(readonly roid: Roid) {
    this.shape = {
      position: this.body.position,
      velocity: this.body.velocity,
      angularVelocity: 0,
      size: roid.r,
      ...(roid.material !== undefined ? { material: roid.material } : {}),
    };
  }

  contactBodyInto(out: ContactBody): ContactBody {
    return this.contactBodyAt(out, this.body);
  }

  /** `contactBodyInto` for another pose of this rock, such as a snapshot being carried forward. */
  contactBodyAt(out: ContactBody, body: RockBody): ContactBody {
    this.shape.size = this.roid.r;
    asteroidBodyInto(out, this.shape, rockIsAnchored(this.roid));
    out.position = body.position;
    out.velocity = body.velocity;
    out.spin = body.angularVelocity;
    return out;
  }
}

/**
 * The poses this browser sent, by sequence: where the hull was, its velocity
 * and the velocity of the pose before it (what the server holds when it reads
 * this one), the tick it was flown for, and whether the hull rammed rocks
 * then. A snapshot that has not read a pose yet is carried forward through
 * that pose's contacts exactly as the server will repeat them.
 */
class SentPoses {
  private readonly sequences = new Float64Array(POSE_LOG).fill(-1);
  private readonly ticks = new Float64Array(POSE_LOG);
  private readonly xs = new Float64Array(POSE_LOG);
  private readonly ys = new Float64Array(POSE_LOG);
  private readonly vxs = new Float64Array(POSE_LOG);
  private readonly vys = new Float64Array(POSE_LOG);
  private readonly ixs = new Float64Array(POSE_LOG);
  private readonly iys = new Float64Array(POSE_LOG);
  private readonly rams = new Uint8Array(POSE_LOG);
  private newest = -1;

  record(
    sequence: number,
    tick: number,
    pose: { position: Position; velocity: Velocity },
    rams: boolean
  ): void {
    if (sequence <= this.newest) {
      // A new motion epoch numbers its poses from the start again.
      this.clear();
    }
    const previous = this.has(sequence - 1) ? this.slot(sequence - 1) : -1;
    const slot = this.slot(sequence);
    this.sequences[slot] = sequence;
    this.ticks[slot] = tick;
    this.xs[slot] = pose.position.x;
    this.ys[slot] = pose.position.y;
    this.vxs[slot] = pose.velocity.x;
    this.vys[slot] = pose.velocity.y;
    this.ixs[slot] = previous < 0 ? pose.velocity.x : (this.vxs[previous] ?? 0);
    this.iys[slot] = previous < 0 ? pose.velocity.y : (this.vys[previous] ?? 0);
    this.rams[slot] = rams ? 1 : 0;
    this.newest = sequence;
  }

  /** The oldest remembered pose no snapshot has acknowledged, or undefined when all are read. */
  firstUnread(clock: NetClock): number | undefined {
    if (this.newest < 0 || clock.poseAcknowledged(this.newest)) {
      return undefined;
    }
    let first = this.newest;
    while (this.has(first - 1) && !clock.poseAcknowledged(first - 1)) {
      first -= 1;
    }
    return first;
  }

  /** The pose after `sequence`, or undefined past the newest. */
  after(sequence: number): number | undefined {
    return sequence < this.newest && this.has(sequence + 1) ? sequence + 1 : undefined;
  }

  tick(sequence: number): number {
    return this.ticks[this.slot(sequence)] ?? 0;
  }

  rammed(sequence: number): boolean {
    return this.rams[this.slot(sequence)] === 1;
  }

  /** Pose `sequence` into `pose`, and the velocity the server holds before it into `incoming`. */
  read(
    sequence: number,
    pose: { position: Position; velocity: Velocity },
    incoming: Velocity
  ): void {
    const slot = this.slot(sequence);
    pose.position.x = this.xs[slot] ?? 0;
    pose.position.y = this.ys[slot] ?? 0;
    pose.velocity.x = this.vxs[slot] ?? 0;
    pose.velocity.y = this.vys[slot] ?? 0;
    incoming.x = this.ixs[slot] ?? 0;
    incoming.y = this.iys[slot] ?? 0;
  }

  clear(): void {
    this.sequences.fill(-1);
    this.newest = -1;
  }

  private has(sequence: number): boolean {
    return sequence >= 0 && this.sequences[this.slot(sequence)] === sequence;
  }

  private slot(sequence: number): number {
    return sequence % POSE_LOG;
  }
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
 * hull's tick, predicted rocks meet each other with the server's rock-on-rock
 * contact, and the local hull's contacts and tow act on them at once. Each
 * snapshot is carried forward from its own tick to that tick, all predicted
 * rocks together and with the same steps, before it corrects them. Carrying
 * forward replays the local tow and rock-on-rock contact and repeats, with
 * the shared `resolvePoseContact`, every contact of the poses that snapshot
 * has not read yet, as the server will once it reads them; so a rock the
 * hull is still shoving, and the rocks it shoves that one into, stay where
 * the server will put them, and every snapshot is folded in. The correction
 * leaves the simulated rock exactly on the forwarded pose and moves the drawn
 * rock there over about 150 ms, never faster than 4 px a frame; past
 * `ROCK_SNAP_PX` it jumps.
 *
 * Every other rock is **interpolated**: drawn about 100 ms behind the newest
 * snapshot, between two real samples (`MotionSamples`), like remote ships.
 * Crossing between the two modes eases the same way.
 */
export class RockMotion {
  private readonly tracks = new Map<string, RockTrack>();
  private readonly hullHistory = new HullHistory();
  private readonly drawn = emptySampledPose();
  private readonly before = emptySampledPose();
  private readonly after = emptySampledPose();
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
  private readonly poses = new SentPoses();
  private readonly replayPose = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
  };
  private readonly replayIncoming = { x: 0, y: 0 };
  private readonly contactA = emptyContactBody();
  private readonly contactB = emptyContactBody();
  private readonly contact = emptyContactResult();
  /** The predicted rocks carried forward on the current tick of a reconcile. */
  private readonly moving: RockTrack[] = [];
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
    // An interpolated rock is drawn where its samples put it at the render
    // tick; a sample that moves that point (the end of a stall, a knock the
    // coast did not foresee) becomes drawn error that eases away.
    const renderTick = this.frame?.clock.interpolationTick();
    const blend =
      !fresh &&
      !track.predicted &&
      renderTick !== undefined &&
      track.samples.evaluate(renderTick, this.before);
    if (!track.samples.push(tick, pose)) {
      return;
    }
    if (blend && renderTick !== undefined && track.samples.evaluate(renderTick, this.after)) {
      this.blendInterpolated(track, this.before, this.after);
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
  }

  /** The rock left the belt. */
  forget(id: string): void {
    this.tracks.delete(id);
  }

  /**
   * The local hull sent pose `sequence`, flown for server `tick`; `rams` says
   * whether the hull met rocks then (`localHullRams`).
   */
  notePoseSent(
    sequence: number,
    tick: number,
    pose: { position: Position; velocity: Velocity },
    rams: boolean
  ): void {
    this.poses.record(sequence, tick, pose, rams);
  }

  /** A new world: forget every rock, the hull's history and its poses. */
  clear(): void {
    this.tracks.clear();
    this.hullHistory.clear();
    this.poses.clear();
    this.predictedRocks.length = 0;
    this.frame = undefined;
  }

  /** The rocks the local hull's contacts act on this frame. */
  predicted(): readonly PredictedRock[] {
    return this.predictedRocks;
  }

  /** Advance every rock one frame. Run after the local hull moved and before its contacts. */
  step(frame: RockFrame): void {
    this.frame = frame;
    const hull = frame.hull;
    const predictionTick = Math.round(frame.clock.predictionTick());
    if (hull) {
      this.hullHistory.record(predictionTick, hull);
    }
    const predicted = this.predictedRocks;
    predicted.length = 0;
    const renderTick = frame.clock.interpolationTick();
    let stale = false;
    for (const track of this.tracks.values()) {
      const wanted = this.wantsPrediction(track, frame);
      if (wanted !== track.predicted) {
        this.switchMode(track, wanted, renderTick);
      }
      if (track.predicted) {
        predicted.push(track);
        stale ||= track.unreconciled;
      } else {
        this.stepInterpolated(track, renderTick);
      }
    }
    if (stale) {
      // Carried to the tick before this frame's; the frame's own step follows.
      this.reconcile(frame, predictionTick - 1);
    }
    for (const track of predicted) {
      const body = track.body;
      body.boost = track.roid.boost ?? null;
      stepRockMotion(body, track.roid.r, worldFurnaces);
      body.angle = wrapAngle(body.angle + body.angularVelocity);
      if (hull) {
        this.tow(track, body, hull);
      }
    }
    this.collide(predicted, predicted.length, 'body', hull);
    for (const track of predicted) {
      this.writeDrawn(track);
    }
  }

  /** Ease predicted rocks' drawn error after the local hull's contacts. Run once per frame. */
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

  /**
   * A rock starts or stops being predicted. One that starts is carried
   * forward with the others this frame (`reconcile`); one that stops is
   * drawn from its samples. Either way its drawn pose stays put and eases.
   */
  private switchMode(track: RockTrack, predicted: boolean, renderTick: number | undefined): void {
    track.predicted = predicted;
    if (predicted) {
      track.unreconciled = true;
      return;
    }
    const roid = track.roid;
    const drawnX = roid.position.x;
    const drawnY = roid.position.y;
    const drawnAngle = roid.angle;
    const tick = renderTick ?? track.samples.newestTick() ?? 0;
    track.samples.evaluate(tick, this.drawn);
    track.body.position.x = this.drawn.x;
    track.body.position.y = this.drawn.y;
    track.body.angle = this.drawn.angle;
    this.setError(track, drawnX, drawnY, drawnAngle);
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
   * Carry every predicted rock's newest server pose to `targetTick` together,
   * then make it the simulated rock while the drawn rock stays where it is.
   * They travel in lockstep, as the server moves them: the shared belt step,
   * the local tow, rock-on-rock contacts between them, and the contact of
   * every pose the server had not read when it sent the snapshot. Rocks whose
   * snapshot is older start further back; none is carried more than
   * `MAX_FORWARD_TICKS`.
   */
  private reconcile(frame: RockFrame, targetTick: number): void {
    const tracks = this.predictedRocks;
    const hull = frame.hull;
    let earliest = targetTick;
    for (const track of tracks) {
      this.startForward(track, frame, targetTick);
      earliest = Math.min(earliest, track.forwardTick);
    }
    const moving = this.moving;
    for (let tick = earliest + 1; tick <= targetTick; tick++) {
      const replayed = hull !== undefined && this.hullHistory.at(tick, this.replayHull);
      moving.length = 0;
      for (const track of tracks) {
        if (track.forwardTick >= tick) {
          continue;
        }
        const forward = track.forward;
        stepRockMotion(forward, track.roid.r, worldFurnaces);
        forward.angle = wrapAngle(forward.angle + forward.angularVelocity);
        if (hull && replayed) {
          this.replayHull.towCable = hull.towCable ?? null;
          this.replayHull.harpoonTargetId = hull.harpoonTargetId;
          this.tow(track, forward, hull, this.replayHull);
        }
        track.forwardTick = tick;
        moving.push(track);
      }
      this.collide(moving, moving.length, 'forward', hull);
      for (const track of moving) {
        this.meetPoses(track, hull, tick);
      }
    }
    for (const track of tracks) {
      // Poses flown past the carried window meet the rock where the window ends.
      this.meetPoses(track, hull, Number.POSITIVE_INFINITY);
      const roid = track.roid;
      const drawnX = roid.position.x;
      const drawnY = roid.position.y;
      const drawnAngle = roid.angle;
      this.adopt(track, track.forward);
      const jump = this.setError(track, drawnX, drawnY, drawnAngle);
      this.writeDrawn(track);
      if (jump > ROCK_SNAP_PX) {
        this.diagnostics.noteRockCorrection('snap');
      } else if (jump > NOTICEABLE_PX) {
        this.diagnostics.noteRockCorrection('blend');
      }
    }
  }

  /**
   * Load a rock's newest server pose into `forward` and meet the poses flown
   * before that snapshot which it had not read: the server rewinds the rock to
   * each one's tick when it does.
   */
  private startForward(track: RockTrack, frame: RockFrame, targetTick: number): void {
    const forward = track.forward;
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
    const serverTick = track.serverTick;
    track.forwardTick = Math.min(targetTick, Math.max(serverTick, targetTick - MAX_FORWARD_TICKS));
    const hull = frame.hull;
    let pose = hull ? this.poses.firstUnread(frame.clock) : undefined;
    while (pose !== undefined && this.poses.tick(pose) <= serverTick) {
      const rewind = Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, serverTick - this.poses.tick(pose));
      this.repeatPoseContact(track, hull, pose, rewind);
      pose = this.poses.after(pose);
    }
    track.nextPose = pose;
  }

  /** Meet every unread pose flown up to `tick` with the rock being carried forward. */
  private meetPoses(track: RockTrack, hull: PredictingHull | undefined, tick: number): void {
    let pose = track.nextPose;
    while (pose !== undefined && this.poses.tick(pose) <= tick) {
      this.repeatPoseContact(track, hull, pose, 0);
      pose = this.poses.after(pose);
    }
    track.nextPose = pose;
  }

  /**
   * Repeat one sent pose's contact with the rock being carried forward, as
   * `ContactCombat.poseContact` will on the server: the rock stood `rewind`
   * ticks back along its path when the pose was flown, and the blow carries
   * it on from there.
   */
  private repeatPoseContact(
    track: RockTrack,
    hull: PredictingHull | undefined,
    sequence: number,
    rewind: number
  ): void {
    const roid = track.roid;
    if (!hull || !this.poses.rammed(sequence) || roid.health <= 0 || !rockTakesRam(hull, roid)) {
      return;
    }
    this.poses.read(sequence, this.replayPose, this.replayIncoming);
    const forward = track.forward;
    const position = forward.position;
    position.x -= forward.velocity.x * rewind;
    position.y -= forward.velocity.y * rewind;
    const rock = track.contactBodyAt(this.contactB, forward);
    if (
      resolvePoseContact(
        this.contactA,
        this.replayPose,
        this.replayIncoming,
        hull.kitId,
        rock,
        this.contact
      ) !== 'none' &&
      !rockIsAnchored(roid)
    ) {
      forward.angularVelocity = rock.spin;
      forward.contourRider = null;
    }
    position.x += forward.velocity.x * rewind;
    position.y += forward.velocity.y * rewind;
  }

  /**
   * Rock-on-rock contact between the first `count` predicted rocks, with the
   * shared core and separation the server's belt pass uses
   * (`AsteroidManager.collideAwake`): a burning rock and the local hull's
   * towed cargo sit it out there too. `which` picks the simulated bodies or
   * the ones being carried forward.
   */
  private collide(
    tracks: readonly RockTrack[],
    count: number,
    which: 'body' | 'forward',
    hull: PredictingHull | undefined
  ): void {
    const cargo = hull && isTowCableUtility(hull) ? hull.harpoonTargetId : null;
    for (let i = 0; i < count; i++) {
      const first = tracks[i];
      if (!first || !collides(first, which, cargo)) {
        continue;
      }
      const a = first[which];
      for (let j = i + 1; j < count; j++) {
        const second = tracks[j];
        if (!second || !collides(second, which, cargo)) {
          continue;
        }
        const b = second[which];
        const dx = b.position.x - a.position.x;
        const dy = b.position.y - a.position.y;
        const reach = first.roid.r + second.roid.r;
        if (dx * dx + dy * dy >= reach * reach) {
          continue;
        }
        const bodyA = first.contactBodyAt(this.contactA, a);
        const bodyB = second.contactBodyAt(this.contactB, b);
        const contact = this.contact;
        if (
          !resolveContact(bodyA, bodyB, ROCK_SEPARATION, contact) ||
          (contact.impulse === 0 && contact.correction === 0)
        ) {
          continue;
        }
        a.angularVelocity = bodyA.spin;
        b.angularVelocity = bodyB.spin;
        if (!rockIsAnchored(first.roid)) {
          a.contourRider = null;
        }
        if (!rockIsAnchored(second.roid)) {
          b.contourRider = null;
        }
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

  /** Keep an interpolated rock's drawn pose where it was while its timeline moved from `before` to `after`. */
  private blendInterpolated(track: RockTrack, before: SampledPose, after: SampledPose): void {
    track.errorX += before.x - after.x;
    track.errorY += before.y - after.y;
    track.errorAngle = wrapAngle(track.errorAngle + before.angle - after.angle);
    if (Math.hypot(track.errorX, track.errorY) > ROCK_SNAP_PX) {
      track.errorX = 0;
      track.errorY = 0;
      track.errorAngle = 0;
    }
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
