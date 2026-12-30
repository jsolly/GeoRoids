import { type DriftingAsteroid, isMirrorRock } from '../../../shared/asteroidReflection';
import { asteroidCrewNeeded } from '../../../shared/asteroidScale';
import type { ShipLoadout } from '../../../shared/loadout';
import { loadoutTowPull } from '../../../shared/loadoutStats';
import {
  asteroidBodyInto,
  type ContactBody,
  emptyContactBody,
  ROCK_SEPARATION,
} from '../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../shared/physics/contact';
import { fragmentSizeAt, rockThereAt } from '../../../shared/physics/fragments';
import {
  carryBlow,
  type DriftingRock,
  driftRock,
  restingRock,
  stepRockMotion,
} from '../../../shared/physics/rockStep';
import {
  resolvePoseContact,
  rockIsAnchored,
  rockTakesRam,
  SHIP_CONTACT,
  velocityAtRocks,
} from '../../../shared/physics/shipContact';
import {
  emptyTowStep,
  stepTowSpring,
  type TowCargo,
  type TowEnd,
  towCargoDrag,
  towCargoInvMass,
  towHullInvMass,
} from '../../../shared/physics/towSpring';
import { LINK_HOLD_TICKS } from '../../../shared/playerMotion';
import {
  RIDE_WAVE,
  type RideCourse,
  rideCourse,
  rideEngine,
  WaveBeat,
  waveShove,
  waveSpares,
} from '../../../shared/rideWave';
import { hullRadiusForKit } from '../../../shared/shipKits';
import { isTowCableUtility } from '../../../shared/shipUtilities';
import type {
  AsteroidBoost,
  AsteroidData,
  AsteroidMaterial,
  ContourLockState,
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
/**
 * The most ticks a snapshot is carried forward to meet the local hull's tick:
 * a second, enough for a 150 ms trip each way plus a lost TCP segment's
 * retransmit stall, after which every snapshot behind it arrives at once.
 */
const MAX_FORWARD_TICKS = 60;
/**
 * The most ticks an interpolated rock coasts past its newest snapshot, five seconds: a rock
 * drifts on its own momentum, so the shared belt step carries it exactly where the server has
 * it through any snapshot stall it meets nothing in. Past this the connection is gone and the
 * rock holds rather than drift on forever.
 */
const ROCK_COAST_TICKS = 300;
/** A snapshot row off its last one's course by more than its four decimals could make it: a turn. */
const TURNED_PX = 0.05;
const TURNED_SPEED = 0.001;
/** Numbers kept for each coasted tick: position, velocity, angle and spin. */
const COAST_FIELDS = 6;
/** A drawn rock further than this from its corrected pose jumps there instead of easing. */
const ROCK_SNAP_PX = 160;
/** Per-frame retention of a rock's drawn error: a 100 ms time constant. */
const ERROR_RETENTION = Math.exp(-1 / 6);
/** The drawn error never closes faster than this, so a large correction reads as motion. */
const ERROR_STEP_CAP_PX = 4;
/** Below this a correction is not worth counting. */
const NOTICEABLE_PX = 0.5;
/**
 * The most ticks a rock's drawn timeline sits off its mode's own tick. Crossing from the
 * interpolated timeline (100 ms behind the newest snapshot) to the predicted one (a trip ahead
 * of it) spans two trips and the delay: about 40 ticks at 150 ms each way.
 */
const MAX_SHIFT_TICKS = 60;
/** Per-frame retention of how far a drawn timeline sits behind its mode's tick: 150 ms. */
const SHIFT_RETENTION = Math.exp(-1 / 9);
/** It closes at least this many ticks a frame... */
const SHIFT_MIN_STEP = 0.25;
/** ...and one ahead of it runs at least half speed: it closes at most this much a frame. */
const SHIFT_AHEAD_STEP = 0.5;
/** The furthest a rock drawn on one timeline stands from where a bolt on another meets it. */
const PATH_DRIFT_PX = 160;
/** A bolt leans onto the drawn rocks (`leanInto`) over its last this many px to one... */
const LEAN_PX = 160;
/** ...or over this many times the lean, when that is longer: it gains or loses a third of its pace at most. */
const LEAN_RUN = 3;
/** As near a rock as weighs in short of touching it, so touching two leans between them. */
const LEAN_WHOLE = 1 - 1e-6;
/** Local hull poses remembered for replaying a tow: two seconds, past the longest carry. */
const HULL_HISTORY = 128;
/** Sent poses remembered for replaying their contacts: two seconds of 60 Hz poses. */
const POSE_LOG = 128;

/** The local hull as rock prediction reads it. */
interface PredictingHull {
  position: Position;
  velocity: Velocity;
  kitId: ShipKitId;
  /** Mounted modules: the tow rig sets the cable's pull (`shared/loadout.ts`). */
  loadout?: ShipLoadout | undefined;
  haulerUtility?: HaulerUtilityId;
  harpoonTargetId: string | null;
  towCable?: TowCable | null;
  contourDraftFrames?: number;
  thrusting: boolean;
  exploding: boolean;
  health: number;
}

/** Another ship in flight, as this page last heard of it. */
export interface CrewHull {
  readonly position: Position;
  readonly velocity: Velocity;
  readonly r: number;
  readonly kitId: ShipKitId;
  readonly loadout?: ShipLoadout | undefined;
  readonly contourDraftFrames?: number;
  readonly contourLock?: ContourLockState | null | undefined;
  /** False while its pilot brakes. */
  readonly thrusting: boolean;
  /** Protected: hulls pass through it. */
  readonly immune: boolean;
}

/** A rock as a bolt meets it (`flyBolt`), where it stands at the bolt's tick. */
export type PathRock = DriftingAsteroid & Pick<AsteroidData, 'probe'>;

/** The clock a bolt flies on: the local pilot's own, or the newest tick heard for a crewmate's. */
export type BoltClock = 'predicted' | 'heard';

/** What one frame of rock motion needs to know. */
export interface RockFrame {
  clock: NetClock;
  /** The flying local hull rocks are predicted around; undefined draws every rock from snapshots. */
  hull: PredictingHull | undefined;
  /**
   * Rocks other pilots hold on a harpoon, each with how many of those pilots
   * haul it on a tow cable. Their pull is not predicted here, so these rocks
   * are drawn from snapshots; a crew cable of the local hull's on one still
   * holds the hull back (`towHeldCargo`).
   */
  remoteCargo: ReadonlyMap<string, number>;
  /** The other living ships, where they stood on tick `crewTick`. */
  crew: readonly CrewHull[];
  crewTick: number;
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
  /** A break fragment settles as it flies (`shared/physics/fragments.ts`). */
  fragment?: AsteroidData['fragment'];
}

function copyDrift(out: DriftingRock, from: DriftingRock): void {
  out.position.x = from.position.x;
  out.position.y = from.position.y;
  out.velocity.x = from.velocity.x;
  out.velocity.y = from.velocity.y;
  out.angularVelocity = from.angularVelocity;
  out.fragment = from.fragment;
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

function clampShift(shift: number): number {
  return Math.max(-MAX_SHIFT_TICKS, Math.min(MAX_SHIFT_TICKS, shift));
}

/**
 * Where a rock stands at the tick it is drawn at, before drawn error: an
 * interpolated rock's body is already its samples at that tick; a predicted
 * rock's is at the prediction tick and its shift carries it back along the
 * velocity of its last correction.
 */
function baseX(track: RockTrack): number {
  return track.body.position.x + (track.predicted ? track.shiftVx * track.shift : 0);
}

function baseY(track: RockTrack): number {
  return track.body.position.y + (track.predicted ? track.shiftVy * track.shift : 0);
}

function baseAngle(track: RockTrack): number {
  return track.body.angle + (track.predicted ? track.shiftSpin * track.shift : 0);
}

/** How far a predicted rock's shift draws it from its body, in px. */
function shiftedPx(track: RockTrack): number {
  return track.predicted ? Math.hypot(track.shiftVx, track.shiftVy) * Math.abs(track.shift) : 0;
}

/** Keep the coasting rock's pose at the tick it has just reached. */
function noteCoasted(track: RockTrack): void {
  const { position, velocity, angle, angularVelocity } = track.coast;
  track.coasted.push(position.x, position.y, velocity.x, velocity.y, angle, angularVelocity);
}

/** Whether a predicted rock takes part in rock-on-rock contact on `tick` (`AsteroidManager.collideAwake`). */
function collides(
  track: RockTrack,
  which: 'body' | 'forward',
  cargo: string | null,
  tick: number
): boolean {
  return (
    track.roid.health > 0 &&
    track.roid.id !== cargo &&
    track[which].boost?.phase !== 'burning' &&
    rockThereAt(track.roid, tick)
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

/** What `SentPoses` keeps of a pose. */
interface SentPose {
  position: Position;
  velocity: Velocity;
  contourLock?: ContourLockState | null;
  bounced?: readonly string[];
}

/** A course the snapshots showed a rock on until something turned it (`RockPasts` on the server). */
interface PastCourse {
  /** Where it had the rock on tick `at`. */
  readonly body: DriftingRock;
  readonly at: number;
  /** The first tick the rock was no longer on it. */
  readonly left: number;
}

const NO_PASTS: readonly PastCourse[] = [];

class RockTrack implements PredictedRock {
  /** Snapshot poses; past the newest the rock coasts with the belt step (`RockMotion.sampleAt`). */
  readonly samples = new MotionSamples(0);
  /** The newest server row's pose, at `serverTick`. */
  readonly server = emptyBody();
  serverTick = -1;
  /** The courses poses the server has yet to read may have met the rock on, oldest first. */
  readonly pasts: PastCourse[] = [];
  /** True while the newest server row has not been folded into the predicted body. */
  unreconciled = false;
  predicted = false;
  /** The simulated rock, at the local hull's tick. Drawn at `body + error`. */
  readonly body = emptyBody();
  /** The newest server pose being carried forward to the local hull's tick. */
  readonly forward = emptyBody();
  /** The tick `forward` stands at while it is carried. */
  forwardTick = 0;
  /** An interpolated rock carried past its newest snapshot with the belt step, at `coastTick`. */
  readonly coast = emptyBody();
  coastTick = Number.NaN;
  /** The snapshot tick `coast` was carried from; a newer snapshot starts it again. */
  coastFrom = Number.NaN;
  /** The coasting rock's pose at every tick from `coastFrom` to `coastTick`, `COAST_FIELDS` each. */
  readonly coasted: number[] = [];
  /** The tick `body` was last sampled at; undefined until the rock is first drawn from samples. */
  sampledTick: number | undefined;
  /** The next sent pose whose contact `forward` has yet to meet. */
  nextPose: number | undefined;
  /** The rider's own wave shoved it: until this tick it is predicted however far off it is. */
  shovedUntil = Number.NEGATIVE_INFINITY;
  /** The pose this page broke it with, while the server has yet to say so (`RockMotion.breakRock`). */
  brokenBy: number | undefined;
  errorX = 0;
  errorY = 0;
  errorAngle = 0;
  /**
   * The tick the rock is drawn at minus its mode's own tick (the prediction tick, or the
   * interpolation tick): a rock that changes mode keeps the timeline it was drawn on and runs
   * onto the new one, so every frame it is drawn where the server had it at one tick.
   */
  shift = 0;
  /** The velocity and spin a predicted rock's shift carries it back along, fixed per correction. */
  shiftVx = 0;
  shiftVy = 0;
  shiftSpin = 0;
  /** The rock where a bolt last looked for it (`rocksAlong`); its outline is prepared once a pose. */
  readonly onPath: PathRock;
  private readonly shape: RockShape;

  constructor(readonly roid: Roid) {
    this.shape = {
      position: this.body.position,
      velocity: this.body.velocity,
      angularVelocity: 0,
      size: roid.r,
      ...(roid.material !== undefined ? { material: roid.material } : {}),
    };
    this.onPath = {
      id: roid.id,
      position: { x: 0, y: 0 },
      velocity: { x: 0, y: 0 },
      size: roid.r,
      rotation: 0,
      angularVelocity: 0,
      vertices: roid.vertices,
      offsets: roid.offsets,
    };
  }

  contactBodyInto(out: ContactBody): ContactBody {
    return this.contactBodyAt(out, this.body);
  }

  /** `contactBodyInto` for another pose of this rock, such as a snapshot being carried forward. */
  contactBodyAt(out: ContactBody, body: DriftingRock): ContactBody {
    this.shape.size = this.roid.r;
    asteroidBodyInto(out, this.shape, rockIsAnchored(this.roid));
    out.position = body.position;
    out.velocity = body.velocity;
    out.spin = body.angularVelocity;
    return out;
  }
}

/** A beat of the wave the local hull sent out with a pose (`shared/rideWave.ts`). */
interface SentWave {
  readonly beat: number;
  readonly course: RideCourse;
  readonly hullRadius: number;
  /** The rocks it left alone. */
  readonly spared: ReadonlySet<string>;
}

/**
 * The poses this browser sent, by sequence: where the hull was, its velocity
 * and the velocity it met its rocks with (`velocityAtRocks`), the tick it was flown for, whether the
 * hull rammed rocks then, which it bounced off, the rail it rode and the wave that went out with it.
 * A snapshot that has not read a pose yet is carried forward through that pose's contacts exactly as
 * the server will repeat them.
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
  private readonly bounces: (readonly string[])[] = new Array<readonly string[]>(POSE_LOG).fill([]);
  private readonly rails: (ContourLockState | null)[] = new Array<null>(POSE_LOG).fill(null);
  private readonly waves: (SentWave | null)[] = new Array<null>(POSE_LOG).fill(null);
  private newest = -1;

  record(
    sequence: number,
    tick: number,
    pose: SentPose,
    rams: boolean,
    wave: SentWave | null
  ): void {
    const previous = this.has(sequence - 1) ? this.slot(sequence - 1) : -1;
    const slot = this.slot(sequence);
    this.sequences[slot] = sequence;
    this.ticks[slot] = tick;
    this.xs[slot] = pose.position.x;
    this.ys[slot] = pose.position.y;
    this.vxs[slot] = pose.velocity.x;
    this.vys[slot] = pose.velocity.y;
    const met = velocityAtRocks(
      pose,
      previous < 0 ? pose.velocity : { x: this.vxs[previous] ?? 0, y: this.vys[previous] ?? 0 }
    );
    this.ixs[slot] = met.x;
    this.iys[slot] = met.y;
    this.rams[slot] = rams ? 1 : 0;
    this.bounces[slot] = pose.bounced ?? [];
    this.rails[slot] = pose.contourLock ?? null;
    this.waves[slot] = wave;
    this.newest = sequence;
  }

  /** Whether `sequence` begins the poses of a new motion epoch, which numbers them from the start. */
  startsOver(sequence: number): boolean {
    return sequence <= this.newest;
  }

  /** The number the next pose of this epoch takes. */
  get next(): number {
    return this.newest + 1;
  }

  /** The wave that went out with pose `sequence`, if a beat fell on it. */
  wave(sequence: number): SentWave | null {
    return this.waves[this.slot(sequence)] ?? null;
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

  /** Whether pose `sequence` says the hull bounced off rock `id`. */
  bounced(sequence: number, id: string): boolean {
    return this.bounces[this.slot(sequence)]?.includes(id) === true;
  }

  /** Pose `sequence` into `pose`, and the velocity it met its rocks with into `incoming`. */
  read(
    sequence: number,
    pose: { position: Position; velocity: Velocity; contourLock: ContourLockState | null },
    incoming: Velocity
  ): void {
    const slot = this.slot(sequence);
    pose.position.x = this.xs[slot] ?? 0;
    pose.position.y = this.ys[slot] ?? 0;
    pose.velocity.x = this.vxs[slot] ?? 0;
    pose.velocity.y = this.vys[slot] ?? 0;
    pose.contourLock = this.rails[slot] ?? null;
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
 * The local hull's cable on `roid` when it hauls it this tick, as
 * `ShipAbilityManager` decides on the server: a live Hauler's tow cable on
 * unbroken, unburning belt cargo, with `crew` tow cables on it, enough for
 * its size (`asteroidCrewNeeded`). Undefined when the cable only holds.
 */
function haulingCable(hull: PredictingHull, roid: Roid, crew: number): TowCable | undefined {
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
    crew < asteroidCrewNeeded(roid.r)
  ) {
    return undefined;
  }
  return cable;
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
 * rock there over about 100 ms, never faster than 4 px a frame; past
 * `ROCK_SNAP_PX` it jumps.
 *
 * Every other rock is **interpolated**: drawn about 100 ms behind the newest
 * snapshot, between two real samples (`MotionSamples`), like remote ships;
 * when the snapshots stall it coasts on from the newest with the shared belt
 * step (`sampleAt`). Crossing between the two modes eases the same way.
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
  };
  /** The hull end of the local cable: a copy, so a replayed tick never moves the hull. */
  private readonly towHull: TowEnd = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    invMass: 0,
  };
  private readonly towCargo: TowCargo = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    invMass: 0,
    drag: 0,
  };
  private readonly towStep = emptyTowStep();
  /** The local cable's pull on the hull this frame, waiting for `takeHullPull`. */
  private readonly hullPull = { x: 0, y: 0 };
  /** Where crew-hauled cargo stands this tick, and how it moves, for `towHeldCargo`. */
  private readonly heldCargoAt = { x: 0, y: 0 };
  private readonly heldCargoVelocity = { x: 0, y: 0 };
  private readonly predictedRocks: RockTrack[] = [];
  private readonly poses = new SentPoses();
  /** Rocks the hull bounced off since the last pose. */
  private readonly bounces = new Set<string>();
  /** The tick the hull last bounced off each rock it is still meeting. */
  private readonly touchedAt = new Map<string, number>();
  private readonly replayPose: {
    position: Position;
    velocity: Velocity;
    contourLock: ContourLockState | null;
  } = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    contourLock: null,
  };
  /** The beat of the wave the local hull sends out as it rides. */
  private beat = new WaveBeat();
  private readonly replayIncoming = { x: 0, y: 0 };
  /** The rock a repeated pose met, as the blow leaves it and as it came to it. */
  private readonly struck = restingRock();
  private readonly unstruck = restingRock();
  private readonly contactA = emptyContactBody();
  private readonly contactB = emptyContactBody();
  private readonly contact = emptyContactResult();
  /** The predicted rocks carried forward on the current tick of a reconcile. */
  private readonly moving: RockTrack[] = [];
  private frame: RockFrame | undefined;
  /** The tick predicted rocks are simulated at this frame. */
  private predictionTick = 0;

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
    const drawnTick = renderTick === undefined ? undefined : renderTick + track.shift;
    const blend =
      !fresh &&
      !track.predicted &&
      drawnTick !== undefined &&
      this.sampleAt(track, drawnTick, this.before);
    if (!track.samples.push(tick, pose)) {
      return;
    }
    if (!fresh) {
      this.noteCourse(track, row, tick);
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
    if (track.brokenBy !== undefined) {
      if (this.frame?.clock.poseAcknowledged(track.brokenBy) === true) {
        // The server has read the blow and the rock is still here: it held after all.
        track.brokenBy = undefined;
      } else {
        roid.health = 0;
      }
    }
    if (blend && drawnTick !== undefined && this.sampleAt(track, drawnTick, this.after)) {
      this.blendInterpolated(track, this.before, this.after);
      this.takeSample(track, drawnTick, this.after);
    }
    if (fresh) {
      // Until the first frame places it, a new rock stands where the server put it.
      this.place(track, row.position.x, row.position.y, row.rotation);
    }
  }

  /** Keep the course `track` was on when `row`, at `tick`, is no longer on it. */
  private noteCourse(track: RockTrack, row: AsteroidData, tick: number): void {
    const clock = this.frame?.clock;
    if (!clock) {
      return;
    }
    const { pasts, serverTick } = track;
    const oldest = this.poses.firstUnread(clock);
    // A pose held longer than the connection may be quiet is never read.
    const from =
      oldest === undefined ? tick : Math.max(this.poses.tick(oldest), tick - LINK_HOLD_TICKS);
    while (pasts[0] && pasts[0].left <= from) {
      pasts.shift();
    }
    const foreseen = this.unstruck;
    copyDrift(foreseen, track.server);
    driftRock(foreseen, tick - serverTick);
    const dx = row.position.x - foreseen.position.x;
    const dy = row.position.y - foreseen.position.y;
    const dvx = row.velocity.x - foreseen.velocity.x;
    const dvy = row.velocity.y - foreseen.velocity.y;
    const turned = Math.hypot(dvx, dvy);
    if (Math.hypot(dx, dy) > TURNED_PX || turned > TURNED_SPEED) {
      const body = restingRock();
      copyDrift(body, track.server);
      // The server turns a rock on the tick the ramming hull flew, however late it reads the pose.
      // The two courses cross there, and it is the new one a pose flown since met.
      const ago = turned > TURNED_SPEED ? Math.round((dx * dvx + dy * dvy) / turned ** 2) : 0;
      const left = tick - Math.max(0, Math.min(LINK_HOLD_TICKS, ago));
      pasts.push({ body, at: serverTick, left });
    }
  }

  /** Whether this page has shattered rock `id` and still waits for the server to say so (`breakRock`). */
  brokeHere(id: string): boolean {
    return this.tracks.get(id)?.brokenBy !== undefined;
  }

  /** The rock left the belt. */
  forget(id: string): void {
    this.tracks.delete(id);
  }

  /**
   * The local hull sent pose `sequence`, flown for server `tick`; `rams` says
   * whether the hull met rocks then (`localHullRams`). When a beat of the ride's wave goes out with
   * it, the rocks it shoves are predicted from here on, however far ahead they are, so the pilot
   * sees them go at once and not a trip and back later.
   */
  notePoseSent(sequence: number, tick: number, pose: SentPose, rams: boolean): void {
    if (this.poses.startsOver(sequence)) {
      this.poses.clear();
      for (const track of this.tracks.values()) {
        track.brokenBy = undefined;
      }
    }
    const rail = pose.contourLock ?? null;
    const beat = this.beat.pose(rail !== null, tick);
    const frame = this.frame;
    const wave =
      beat !== null && rail && frame?.hull ? this.sendWave(beat, rail, pose, frame) : null;
    this.poses.record(sequence, tick, pose, rams, wave);
    if (wave && frame && this.shoves(wave, frame, tick)) {
      this.reconcile(frame, this.predictionTick);
    }
  }

  /** Beat `beat` of the wave of a hull that rides `rail` from `pose`. */
  private sendWave(
    beat: number,
    rail: ContourLockState,
    pose: SentPose,
    frame: RockFrame
  ): SentWave | null {
    const hull = frame.hull;
    if (!hull) {
      return null;
    }
    const spared = new Set<string>();
    for (const { roid } of this.tracks.values()) {
      if (this.sparedByWave(roid)) {
        spared.add(roid.id);
      }
    }
    return {
      beat,
      course: rideCourse(rail, pose, rideEngine(hull, !hull.thrusting), RIDE_WAVE.ticks),
      hullRadius: hullRadiusForKit(hull.kitId),
      spared,
    };
  }

  /** Take up every rock `wave`, sent on `tick`, shoves; says whether there is any. */
  private shoves(wave: SentWave, frame: RockFrame, tick: number): boolean {
    let any = false;
    for (const { roid, body, ago } of this.courses()) {
      const track = this.tracks.get(roid.id);
      copyDrift(this.struck, body);
      this.struck.position.x += body.velocity.x * ago;
      this.struck.position.y += body.velocity.y * ago;
      if (!track || !this.waveOn(track, wave, this.struck)) {
        continue;
      }
      any = true;
      track.shovedUntil = tick + RIDE_WAVE.ticks;
      if (!track.predicted && this.wantsPrediction(track, frame)) {
        this.switchMode(track, true, frame.clock.interpolationTick(), this.predictionTick);
        this.predictedRocks.push(track);
      }
    }
    return any;
  }

  /** What `wave` changes of the velocity of a rock that stands as `body` does when it goes out. */
  private waveOn(track: RockTrack, wave: SentWave, body: DriftingRock): Velocity | null {
    return wave.spared.has(track.roid.id)
      ? null
      : waveShove(
          wave.course,
          0,
          wave.beat,
          wave.hullRadius,
          track.contactBodyAt(this.contactB, body)
        );
  }

  /** Whether the wave of a ride leaves `roid` alone, held or beside a furnace or a ship as it is now. */
  sparedByWave(roid: Roid): boolean {
    const { hull, remoteCargo, crew } = this.frame ?? {};
    const held = roid.id === hull?.harpoonTargetId || remoteCargo?.has(roid.id) === true;
    const lies = { position: roid.position, radius: roid.r, boost: roid.boost };
    return waveSpares(lies, held, worldFurnaces, crew ?? []);
  }

  /** The next beat of the wave on a ride that goes on, or starts, `after` ticks from now. */
  nextBeat(after: number): { beat: number; wait: number } {
    return this.beat.next(this.predictionTick, after);
  }

  /** The other ships this hull can meet, and how many ticks ago they stood where they are given. */
  crew(): { hulls: readonly CrewHull[]; ago: number } {
    const frame = this.frame;
    return frame
      ? { hulls: frame.crew, ago: Math.max(0, this.predictionTick - frame.crewTick) }
      : { hulls: [], ago: 0 };
  }

  /**
   * The local hull has just shattered `roid`: it is gone from this page, neither met nor drawn, until
   * the server says the same, or has read the blow and still has the rock.
   */
  breakRock(roid: Roid): void {
    const track = this.tracks.get(roid.id);
    if (track) {
      track.brokenBy = this.poses.next;
      roid.health = 0;
    }
  }

  /** The local hull bounced off rock `id` this frame; the next pose reports it. */
  noteBounce(id: string): void {
    if (this.bounces.size < SHIP_CONTACT.MAX_BOUNCES) {
      this.bounces.add(id);
    }
    for (const [touched, tick] of this.touchedAt) {
      if (this.predictionTick - tick >= SHIP_CONTACT.MEETING_FRAMES) {
        this.touchedAt.delete(touched);
      }
    }
    this.touchedAt.set(id, this.predictionTick);
  }

  /**
   * Whether a contact with rock `id` on the tick flown `frames` from now would belong to the ram under
   * way, which the server has charged for already (`SHIP_CONTACT.MEETING_FRAMES`).
   */
  sameRam(id: string, frames: number): boolean {
    const touched = this.touchedAt.get(id);
    return (
      touched !== undefined && this.predictionTick + frames - touched < SHIP_CONTACT.MEETING_FRAMES
    );
  }

  /** The rocks bounced off since the last call, for the pose about to be sent. */
  takeBounces(): string[] {
    const bounced = [...this.bounces];
    this.bounces.clear();
    return bounced;
  }

  /** A new world, or a new timeline of the same one: forget every rock and all that is kept in ticks. */
  clear(): void {
    this.tracks.clear();
    this.hullHistory.clear();
    this.poses.clear();
    this.beat = new WaveBeat();
    this.bounces.clear();
    this.touchedAt.clear();
    this.predictedRocks.length = 0;
    this.frame = undefined;
    this.predictionTick = 0;
  }

  /** The rocks the local hull's contacts act on this frame. */
  predicted(): readonly PredictedRock[] {
    return this.predictedRocks;
  }

  /**
   * Every rock this page knows that is there to be met, with where it stands on the tick the local
   * hull flies now: the simulated rock for a predicted one, and for the rest their newest row, which
   * is `ago` ticks old.
   */
  *courses(): Generator<{ roid: Roid; body: DriftingRock; ago: number }> {
    for (const { roid, predicted, body, server, serverTick } of this.tracks.values()) {
      if (roid.health > 0) {
        yield predicted
          ? { roid, body, ago: 0 }
          : { roid, body: server, ago: Math.max(0, this.predictionTick - serverTick) };
      }
    }
  }

  /** Whether `roid` is there to be met on the tick the local hull flies `frames` from now. */
  isThere(roid: Roid, frames = 0): boolean {
    return rockThereAt(roid, this.predictionTick + frames);
  }

  /**
   * The server tick rock `id` is drawn at this frame: the prediction tick for a predicted
   * rock and the interpolation tick for the rest, each off by the rock's shift while it runs
   * from one timeline onto the other. Undefined before its first frame.
   */
  drawnTick(id: string): number | undefined {
    const track = this.tracks.get(id);
    const clock = this.frame?.clock;
    if (!(track && clock)) {
      return undefined;
    }
    return track.predicted
      ? this.predictionTick + track.shift
      : this.interpolatedTick(track, clock.interpolationTick());
  }

  /**
   * Fill `out` with every rock a bolt on `clock` flying `reach` px from `from` during server `tick`
   * may strike, where it stands at that tick. A towed or burning rock lets bolts by, as on the
   * server (`LaserCombat`).
   */
  rocksAlong(
    from: Position,
    reach: number,
    tick: number,
    clock: BoltClock,
    out: PathRock[]
  ): PathRock[] {
    out.length = 0;
    for (const track of this.tracks.values()) {
      const rock = this.stopsBolts(track.roid, from, reach)
        ? this.pathAt(track, tick, clock)
        : undefined;
      if (rock) {
        out.push(rock);
      }
    }
    return out;
  }

  /**
   * How far a bolt on `clock` at `position` on server `tick` is drawn from there, to meet each rock
   * where this page draws it. A rock is drawn at the pilot's own tick or some way behind the
   * server's, rarely at the bolt's, and may have drifted tens of px between the two. A bolt far
   * from any rock is drawn where it flies, and leans by the whole of that drift by the time it
   * touches one.
   */
  leanInto(position: Position, tick: number, clock: BoltClock, out: Position): Position {
    out.x = 0;
    out.y = 0;
    let total = 1;
    for (const track of this.tracks.values()) {
      const { roid } = track;
      const rock = this.stopsBolts(roid, position, LEAN_PX)
        ? this.pathAt(track, tick, clock)
        : undefined;
      if (!rock) {
        continue;
      }
      const x = roid.position.x - rock.position.x;
      const y = roid.position.y - rock.position.y;
      const girth = isMirrorRock(rock) ? rock.size * Math.max(1, ...rock.offsets) : rock.size;
      const gap = Math.hypot(position.x - rock.position.x, position.y - rock.position.y) - girth;
      const run = Math.max(LEAN_PX, LEAN_RUN * Math.hypot(x, y));
      const near = Math.min(1 - Math.max(0, gap) / run, LEAN_WHOLE);
      if (near > 0) {
        const weight = near / (1 - near);
        out.x += x * weight;
        out.y += y * weight;
        total += weight;
      }
    }
    out.x /= total;
    out.y /= total;
    return out;
  }

  /** Whether `roid` may stop a bolt within `reach` px of `from`, wherever it is drawn. */
  private stopsBolts(roid: Roid, from: Position, reach: number): boolean {
    const near = reach + 2 * roid.r + PATH_DRIFT_PX;
    const dx = roid.position.x - from.x;
    const dy = roid.position.y - from.y;
    return (
      dx * dx + dy * dy <= near * near &&
      roid.health > 0 &&
      roid.boost?.phase !== 'burning' &&
      this.frame?.hull?.harpoonTargetId !== roid.id &&
      this.frame?.remoteCargo.has(roid.id) !== true
    );
  }

  /**
   * A rock as a bolt on `clock` meets it at server `tick`. A bolt of the local pilot's meets a
   * predicted rock run along its drift from the tick it is simulated at; any other rock, and every
   * rock for a crewmate's bolt, stands on its snapshot timeline: the server's word covers that
   * tick, and a rock slowing from a break or a blow is not where its speed now would have had it.
   */
  private pathAt(track: RockTrack, tick: number, clock: BoltClock): PathRock | undefined {
    const { roid, onPath: rock } = track;
    if (!rockThereAt(roid, tick)) {
      return undefined;
    }
    if (track.predicted && clock === 'predicted') {
      const { position, velocity, angle, angularVelocity } = track.body;
      const since = tick - this.predictionTick;
      rock.position.x = position.x + velocity.x * since;
      rock.position.y = position.y + velocity.y * since;
      rock.velocity.x = velocity.x;
      rock.velocity.y = velocity.y;
      rock.rotation = angle + angularVelocity * since;
      rock.angularVelocity = angularVelocity;
    } else if (this.sampleAt(track, tick, this.drawn)) {
      rock.position.x = this.drawn.x;
      rock.position.y = this.drawn.y;
      rock.velocity.x = this.drawn.vx;
      rock.velocity.y = this.drawn.vy;
      rock.rotation = this.drawn.angle;
      rock.angularVelocity = this.drawn.spin;
    } else {
      return undefined;
    }
    rock.size = roid.fragment ? fragmentSizeAt(roid.fragment, tick) : roid.r;
    rock.vertices = roid.vertices;
    rock.offsets = roid.offsets;
    rock.probe = roid.probe ?? null;
    if (roid.phenomenon) {
      rock.phenomenon = roid.phenomenon;
    } else {
      delete rock.phenomenon;
    }
    return rock;
  }

  /** Advance every rock one frame. Run after the local hull moved and before its contacts. */
  step(frame: RockFrame): void {
    this.frame = frame;
    const hull = frame.hull;
    const predictionTick = Math.round(frame.clock.predictionTick());
    // A trip measured afresh moves the clock by more or less than this frame's own tick. Rocks that
    // took just the one step would stand a tick away from where the pose says it met them.
    const remeasured = predictionTick !== this.predictionTick + 1;
    this.predictionTick = predictionTick;
    if (hull) {
      this.hullHistory.record(predictionTick, hull);
    }
    const predicted = this.predictedRocks;
    predicted.length = 0;
    const renderTick = frame.clock.interpolationTick();
    let stale = remeasured;
    for (const track of this.tracks.values()) {
      const wanted = this.wantsPrediction(track, frame);
      if (wanted !== track.predicted) {
        this.switchMode(track, wanted, renderTick, predictionTick);
      }
      const { fragment } = track.roid;
      if (fragment) {
        // It crumbles by the tick, so the page need not wait to hear how small it has got.
        track.roid.r = fragmentSizeAt(
          fragment,
          track.predicted ? predictionTick : (renderTick ?? track.serverTick)
        );
      }
      if (track.predicted) {
        predicted.push(track);
        stale ||= track.unreconciled;
      } else {
        this.closeShift(track);
        this.stepInterpolated(track, renderTick);
      }
    }
    if (stale) {
      // Carried to the tick before this frame's, against the pose drawn last
      // frame; the frame's own step, and its run onto the prediction tick, follow.
      this.reconcile(frame, predictionTick - 1);
    }
    if (hull) {
      this.towHeldCargo(frame, hull, predictionTick);
    }
    for (const track of predicted) {
      this.closeShift(track);
      const body = track.body;
      body.boost = track.roid.boost ?? null;
      body.fragment = track.roid.fragment;
      // The server pulls cargo before the belt step moves it (`ShipAbilityManager`, then
      // `AsteroidManager.updateMotion`), with the pose flown for this tick.
      if (hull) {
        this.tow(track, body, hull, hull, true);
      }
      stepRockMotion(body, track.roid.r, worldFurnaces);
      body.angle = wrapAngle(body.angle + body.angularVelocity);
    }
    this.collide(predicted, 'body', hull, predictionTick);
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
    if (hull.harpoonTargetId === roid.id || this.predictionTick < track.shovedUntil) {
      return true;
    }
    const edge =
      Math.hypot(roid.position.x - hull.position.x, roid.position.y - hull.position.y) - roid.r;
    return edge < (track.predicted ? PREDICT_EXIT_PX : PREDICT_ENTER_PX);
  }

  /**
   * A rock starts or stops being predicted. One that starts is carried
   * forward with the others this frame (`reconcile`); one that stops is
   * drawn from its samples. Either way it keeps the tick it was drawn at as
   * its shift and runs onto its new timeline (`closeShift`), and what is left
   * of the difference between the two timelines at that tick eases as error.
   */
  private switchMode(
    track: RockTrack,
    predicted: boolean,
    renderTick: number | undefined,
    predictionTick: number
  ): void {
    if (predicted) {
      const drawnTick = this.interpolatedTick(track, renderTick) ?? predictionTick;
      track.predicted = true;
      track.shift = clampShift(drawnTick - predictionTick);
      track.unreconciled = true;
      return;
    }
    const drawnTick = predictionTick + track.shift;
    track.predicted = false;
    const roid = track.roid;
    const drawnX = roid.position.x;
    const drawnY = roid.position.y;
    const drawnAngle = roid.angle;
    const base = renderTick ?? track.samples.newestTick() ?? drawnTick;
    track.shift = clampShift(drawnTick - base);
    // The pose drawn last frame stood a tick before this frame's; this frame's step follows.
    const lastTick = (this.interpolatedTick(track, base) ?? base) - 1;
    this.sampleAt(track, lastTick, this.drawn);
    this.takeSample(track, lastTick, this.drawn);
    this.setError(track, drawnX, drawnY, drawnAngle);
  }

  /**
   * The tick an interpolated rock is drawn at: `renderTick` plus its shift,
   * never past the last tick it coasts to, where it holds.
   */
  private interpolatedTick(track: RockTrack, renderTick: number | undefined): number | undefined {
    const newest = track.samples.newestTick();
    const base = renderTick ?? newest;
    if (base === undefined) {
      return undefined;
    }
    const tick = base + track.shift;
    return newest === undefined ? tick : Math.min(tick, newest + ROCK_COAST_TICKS);
  }

  /**
   * Run a rock's drawn timeline one frame onto its mode's own tick. One
   * behind it runs fast, about 150 ms to close, never drawing the rock more
   * than `ERROR_STEP_CAP_PX` a frame ahead of its own motion; one ahead runs
   * at no less than half speed, so it never runs backward.
   */
  private closeShift(track: RockTrack): void {
    const shift = track.shift;
    if (shift === 0) {
      return;
    }
    if (shift > 0) {
      track.shift = Math.max(0, shift - SHIFT_AHEAD_STEP);
      return;
    }
    const speed = track.predicted
      ? Math.hypot(track.shiftVx, track.shiftVy)
      : Math.hypot(track.body.velocity.x, track.body.velocity.y);
    let step = Math.max(SHIFT_MIN_STEP, -shift * (1 - SHIFT_RETENTION));
    if (speed * step > ERROR_STEP_CAP_PX) {
      step = ERROR_STEP_CAP_PX / speed;
    }
    track.shift = Math.min(0, shift + step);
  }

  /**
   * An interpolated rock's pose at fractional `tick`: between its snapshots, the samples'
   * curve; past the newest, the newest server row carried on tick by tick with the shared belt
   * step the server moves it with (`stepRockMotion`), so a rock that meets nothing during a
   * snapshot stall is drawn exactly where the server has it however long the stall lasts, and
   * every pilot coasting it draws it in one place. Each tick is stepped once however often it is
   * asked for, in any order, until a newer snapshot starts the carry again from its row.
   */
  private sampleAt(track: RockTrack, tick: number, out: SampledPose): boolean {
    const newest = track.samples.newestTick();
    if (newest === undefined || tick <= newest) {
      return track.samples.evaluate(tick, out);
    }
    const target = Math.min(tick, newest + ROCK_COAST_TICKS);
    const whole = Math.floor(target);
    const coast = track.coast;
    if (track.coastFrom !== newest) {
      const server = track.server;
      coast.position.x = server.position.x;
      coast.position.y = server.position.y;
      coast.velocity.x = server.velocity.x;
      coast.velocity.y = server.velocity.y;
      coast.angle = server.angle;
      coast.angularVelocity = server.angularVelocity;
      coast.contourRider = server.contourRider ? { ...server.contourRider } : null;
      coast.boost = track.roid.boost ? { ...track.roid.boost } : null;
      coast.fragment = track.roid.fragment;
      track.coastFrom = newest;
      track.coastTick = newest;
      track.coasted.length = 0;
      noteCoasted(track);
    }
    while (track.coastTick < whole) {
      stepRockMotion(coast, track.roid.r, worldFurnaces);
      coast.angle = wrapAngle(coast.angle + coast.angularVelocity);
      track.coastTick += 1;
      noteCoasted(track);
    }
    const pose = track.coasted;
    const at = (whole - newest) * COAST_FIELDS;
    const part = target - whole;
    out.vx = pose[at + 2] ?? 0;
    out.vy = pose[at + 3] ?? 0;
    out.spin = pose[at + 5] ?? 0;
    out.x = (pose[at] ?? 0) + out.vx * part;
    out.y = (pose[at + 1] ?? 0) + out.vy * part;
    out.angle = wrapAngle((pose[at + 4] ?? 0) + out.spin * part);
    return true;
  }

  private stepInterpolated(track: RockTrack, renderTick: number | undefined): void {
    const tick = this.interpolatedTick(track, renderTick);
    if (tick === undefined || !this.sampleAt(track, tick, this.drawn)) {
      return;
    }
    if (track.shift > 0 && renderTick !== undefined) {
      // Past the coast the samples hold, so a shift reaching beyond it shows nothing.
      track.shift = Math.min(track.shift, Math.max(0, tick - renderTick));
    }
    this.easeLeap(track, tick, this.drawn);
    this.takeSample(track, tick, this.drawn);
    this.decayError(track);
    this.writeDrawn(track);
  }

  /** An interpolated rock's body is its samples at the tick it is drawn at. */
  private takeSample(track: RockTrack, tick: number, pose: SampledPose): void {
    const body = track.body;
    body.position.x = pose.x;
    body.position.y = pose.y;
    body.velocity.x = pose.vx;
    body.velocity.y = pose.vy;
    body.angle = pose.angle;
    body.angularVelocity = pose.spin;
    track.sampledTick = tick;
  }

  /**
   * A blow the server read late has been carrying the rock off since the hull flew it
   * (`carryBlow`), so between two rows the rock leaps by all it drifted meanwhile. What the
   * samples move past the rock's own speed becomes drawn error, which eases away.
   */
  private easeLeap(track: RockTrack, tick: number, pose: SampledPose): void {
    if (track.sampledTick === undefined) {
      return;
    }
    const { position, velocity, angle, angularVelocity } = track.body;
    const half = (tick - track.sampledTick) / 2;
    const flown = this.before;
    flown.x = position.x + (velocity.x + pose.vx) * half;
    flown.y = position.y + (velocity.y + pose.vy) * half;
    flown.angle = angle + (angularVelocity + pose.spin) * half;
    if (Math.hypot(pose.x - flown.x, pose.y - flown.y) > NOTICEABLE_PX) {
      this.blendInterpolated(track, flown, pose);
    }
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
        if (hull && replayed) {
          this.tow(track, forward, hull, this.replayHull, false);
        }
        stepRockMotion(forward, track.roid.r, worldFurnaces);
        forward.angle = wrapAngle(forward.angle + forward.angularVelocity);
        track.forwardTick = tick;
        moving.push(track);
      }
      this.collide(moving, 'forward', hull, tick);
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
      track.shiftVx = track.body.velocity.x;
      track.shiftVy = track.body.velocity.y;
      track.shiftSpin = track.body.angularVelocity;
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
   * each one's tick when it does. A page that paints late hears newer snapshots
   * before it flies the steps it owes, so a rock whose snapshot is ahead of
   * `targetTick` runs back to it along its drift, as the server rewinds it.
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
    forward.fragment = track.roid.fragment;
    track.unreconciled = false;
    const serverTick = track.serverTick;
    track.forwardTick = Math.min(targetTick, Math.max(serverTick, targetTick - MAX_FORWARD_TICKS));
    const hull = frame.hull;
    let pose = hull ? this.poses.firstUnread(frame.clock) : undefined;
    let pasts: readonly PastCourse[] = track.pasts;
    while (pose !== undefined && this.poses.tick(pose) <= serverTick) {
      const flown = this.poses.tick(pose);
      const past = pasts.find((course) => flown < course.left);
      if (this.repeatPose(track, hull, pose, serverTick - flown, past)) {
        // Later poses met the rock as this one left it.
        pasts = NO_PASTS;
      }
      pose = this.poses.after(pose);
    }
    track.nextPose = pose;
    const ahead = Math.max(0, serverTick - targetTick);
    forward.angle = wrapAngle(forward.angle - forward.angularVelocity * ahead);
    driftRock(forward, -ahead);
  }

  /** Meet every unread pose flown up to `tick` with the rock being carried forward. */
  private meetPoses(track: RockTrack, hull: PredictingHull | undefined, tick: number): void {
    let pose = track.nextPose;
    while (pose !== undefined && this.poses.tick(pose) <= tick) {
      this.repeatPose(track, hull, pose, 0);
      pose = this.poses.after(pose);
    }
    track.nextPose = pose;
  }

  /**
   * Repeat what one sent pose did to the rock being carried forward, as the server will: the blow of
   * its contact (`ContactCombat.poseContact`), then the shove of the wave that went out with it
   * (`RideWaves.follow`). The rock stood `ago` ticks back along its path when the pose was flown, or
   * where `past` had it if it has been turned since, and the change has been carrying it off from
   * then on. Says whether there was one.
   */
  private repeatPose(
    track: RockTrack,
    hull: PredictingHull | undefined,
    sequence: number,
    ago: number,
    past?: PastCourse
  ): boolean {
    const roid = track.roid;
    const wave = this.poses.wave(sequence);
    if (
      !hull ||
      !(wave || this.poses.rammed(sequence)) ||
      roid.health <= 0 ||
      rockIsAnchored(roid) ||
      !rockThereAt(roid, this.poses.tick(sequence))
    ) {
      return false;
    }
    const forward = track.forward;
    const { struck, unstruck } = this;
    for (const rock of [struck, unstruck]) {
      copyDrift(rock, past?.body ?? forward);
      driftRock(rock, past ? this.poses.tick(sequence) - past.at : -ago);
    }
    const met = this.repeatContact(track, hull, sequence, struck);
    const shove = wave && this.waveOn(track, wave, struck);
    if (shove) {
      struck.velocity.x += shove.x;
      struck.velocity.y += shove.y;
    }
    if (!met && !shove) {
      return false;
    }
    carryBlow(forward, unstruck, struck, Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, ago));
    forward.contourRider = null;
    return true;
  }

  /** Give `rock`, the one in `track` where pose `sequence` met it, the blow it took; false for none. */
  private repeatContact(
    track: RockTrack,
    hull: PredictingHull,
    sequence: number,
    rock: DriftingRock
  ): boolean {
    if (!this.poses.rammed(sequence) || !rockTakesRam(hull, track.roid)) {
      return false;
    }
    this.poses.read(sequence, this.replayPose, this.replayIncoming);
    const body = track.contactBodyAt(this.contactB, rock);
    const met = resolvePoseContact(
      this.contactA,
      this.replayPose,
      this.replayIncoming,
      hull,
      body,
      this.poses.bounced(sequence, track.roid.id),
      this.contact
    );
    if (met === 'none') {
      return false;
    }
    rock.angularVelocity = body.spin;
    return true;
  }

  /**
   * Rock-on-rock contact between predicted rocks on `tick`, with the shared
   * core and separation the server's belt pass uses
   * (`AsteroidManager.collideAwake`): a burning rock and the local hull's
   * towed cargo sit it out there too. `which` picks the simulated bodies or
   * the ones being carried forward.
   */
  private collide(
    tracks: readonly RockTrack[],
    which: 'body' | 'forward',
    hull: PredictingHull | undefined,
    tick: number
  ): void {
    const count = tracks.length;
    const cargo = hull && isTowCableUtility(hull) ? hull.harpoonTargetId : null;
    for (let i = 0; i < count; i++) {
      const first = tracks[i];
      if (!first || !collides(first, which, cargo, tick)) {
        continue;
      }
      const a = first[which];
      for (let j = i + 1; j < count; j++) {
        const second = tracks[j];
        if (!second || !collides(second, which, cargo, tick)) {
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
   * The local cable runs the shared spring between the hull and its cargo, as
   * `pullHarpoonTarget` does on the server, on cargo this pilot holds alone.
   * `pose` is the hull the cable pulls on: the live hull, or a remembered one
   * while replaying. The cargo takes its share at once; on a live tick the
   * hull's share waits in `hullPull` for the next flight step
   * (`takeHullPull`), so the pose this tick reports carries the velocity the
   * server pulls with, and a replayed tick leaves the hull alone, since the
   * poses it remembers already flew under the load.
   */
  private tow(
    track: RockTrack,
    body: RockBody,
    hull: PredictingHull,
    pose: { position: Position; velocity: Velocity },
    live: boolean
  ): void {
    const roid = track.roid;
    const cable = haulingCable(hull, roid, 1);
    if (!cable) {
      return;
    }
    body.contourRider = null;
    const end = this.towHull;
    end.position = pose.position;
    end.velocity.x = pose.velocity.x;
    end.velocity.y = pose.velocity.y;
    end.invMass = towHullInvMass(hull);
    end.pull = loadoutTowPull(hull);
    const cargo = this.towCargo;
    cargo.position = body.position;
    cargo.velocity = body.velocity;
    cargo.invMass = towCargoInvMass(roid);
    cargo.drag = towCargoDrag(roid);
    stepTowSpring(end, cargo, cable.restLength, this.towStep);
    if (live) {
      this.hullPull.x += end.velocity.x - pose.velocity.x;
      this.hullPull.y += end.velocity.y - pose.velocity.y;
    }
  }

  /**
   * The local hull's share of a cable on cargo other pilots also hold: an
   * ordinary rock another Hauler has latched too, or a colossal deposit a
   * full crew hauls together. The server pulls that cargo with every crew
   * cable and the browser draws it from snapshots, so only the hull's share
   * is flown here, live, against the cargo's newest snapshot carried straight
   * on to this tick. A heavy cargo barely changes speed in that time, so the
   * hull feels close to the pull the server gives the cargo, and nothing it
   * feels waits on a round trip.
   */
  private towHeldCargo(frame: RockFrame, hull: PredictingHull, tick: number): void {
    const cargoId = hull.towCable?.targetId;
    const crew = cargoId === undefined ? undefined : frame.remoteCargo.get(cargoId);
    const track = cargoId === undefined ? undefined : this.tracks.get(cargoId);
    if (crew === undefined || !track || track.predicted || track.serverTick < 0) {
      return;
    }
    const roid = track.roid;
    const cable = haulingCable(hull, roid, crew + 1);
    if (!cable) {
      return;
    }
    const ahead = Math.min(MAX_FORWARD_TICKS, Math.max(0, tick - track.serverTick));
    const server = track.server;
    const end = this.towHull;
    end.position = hull.position;
    end.velocity.x = hull.velocity.x;
    end.velocity.y = hull.velocity.y;
    end.invMass = towHullInvMass(hull);
    end.pull = loadoutTowPull(hull);
    const cargo = this.towCargo;
    const at = this.heldCargoAt;
    at.x = server.position.x + server.velocity.x * ahead;
    at.y = server.position.y + server.velocity.y * ahead;
    cargo.position = at;
    // A copy: the server moves this cargo, so its share here is dropped.
    const moving = this.heldCargoVelocity;
    moving.x = server.velocity.x;
    moving.y = server.velocity.y;
    cargo.velocity = moving;
    cargo.invMass = towCargoInvMass(roid);
    cargo.drag = towCargoDrag(roid);
    stepTowSpring(end, cargo, cable.restLength, this.towStep);
    this.hullPull.x += end.velocity.x - hull.velocity.x;
    this.hullPull.y += end.velocity.y - hull.velocity.y;
  }

  /**
   * Add the local cable's pull on the hull since the last call to `out` and
   * clear it. The hull flies it on its next step (`Ship.towPull`).
   */
  takeHullPull(out: Velocity): void {
    out.x += this.hullPull.x;
    out.y += this.hullPull.y;
    this.hullPull.x = 0;
    this.hullPull.y = 0;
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

  /**
   * Make the drawn pose stay where it is while the body moved; returns the
   * jump in px past what the rock's shift accounts for. A rock whose shift
   * alone would draw it further than `ROCK_SNAP_PX` from its body drops the
   * shift and jumps, as a correction that large does.
   */
  private setError(track: RockTrack, drawnX: number, drawnY: number, drawnAngle: number): number {
    if (shiftedPx(track) > ROCK_SNAP_PX) {
      track.shift = 0;
    }
    const errorX = drawnX - baseX(track);
    const errorY = drawnY - baseY(track);
    const jump = Math.hypot(errorX, errorY);
    if (jump > ROCK_SNAP_PX) {
      track.errorX = 0;
      track.errorY = 0;
      track.errorAngle = 0;
    } else {
      track.errorX = errorX;
      track.errorY = errorY;
      track.errorAngle = wrapAngle(drawnAngle - baseAngle(track));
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
    roid.position.x = baseX(track) + track.errorX;
    roid.position.y = baseY(track) + track.errorY;
    roid.velocity.x = body.velocity.x;
    roid.velocity.y = body.velocity.y;
    roid.angle = baseAngle(track) + track.errorAngle;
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
