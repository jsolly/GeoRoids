import { GAME } from '../../../shared/constants/gameplay';
import { MAX_CATCH_UP_TICKS } from '../../../shared/gameClock';

/**
 * How far behind the newest snapshot remote ships, their cargo and rocks no
 * local body touches are drawn: 100 ms, three 30 Hz snapshots, so ordinary
 * jitter always leaves a later sample to interpolate toward.
 */
const INTERPOLATION_DELAY_TICKS = Math.round(GAME.FPS / 10);

/** Samples older than this stop shaping either offset: three seconds of play. */
const WINDOW_FRAMES = GAME.FPS * 3;
/** Pose sequences remembered for the lead estimate; a second of 60 Hz poses with room to spare. */
const SENT_CAPACITY = 256;
/** Past this the drawn timeline jumps instead of easing: a new world or a long hidden tab. */
const RENDER_RESYNC_TICKS = 30;
/**
 * The furthest behind the newest snapshot anything is drawn: the page owes a whole catch-up of
 * steps, and its drawn timeline has yet to ease onto a connection that just got quicker.
 */
export const DRAWN_BEHIND_TICKS =
  MAX_CATCH_UP_TICKS + RENDER_RESYNC_TICKS + INTERPOLATION_DELAY_TICKS;
/** The most the drawn timeline runs fast or slow while it eases onto its target. */
const RENDER_SLEW = 0.1;

interface Sample {
  frame: number;
  value: number;
}

function pushSample(samples: Sample[], frame: number, value: number): void {
  samples.push({ frame, value });
  while (samples.length > 0 && (samples[0]?.frame ?? frame) < frame - WINDOW_FRAMES) {
    samples.shift();
  }
}

/**
 * Maps this browser's 60 Hz simulation frames onto the server's ticks, the
 * stamp every v4 snapshot carries.
 *
 * Two clocks come out of it. The **prediction tick** is the server tick at
 * which a pose sent now will be read: the local ship, its cargo and the rocks
 * around it are simulated at that tick, so the contacts the browser resolves
 * are the ones the server sees when the pose arrives. It is measured from the
 * pose sequence each snapshot acknowledges. The **interpolation tick** trails
 * the newest snapshot by `INTERPOLATION_DELAY_TICKS`; everything the browser
 * cannot predict is drawn there, between two real samples.
 */
export class NetClock {
  private frame = 0;
  private readonly sentSequences = new Float64Array(SENT_CAPACITY).fill(-1);
  private readonly sentFrames = new Float64Array(SENT_CAPACITY);
  /** `tick - frame` at each receipt: the largest is the least-delayed snapshot. */
  private receipts: Sample[] = [];
  /** `tick - frame sent` for each acknowledged pose: the smallest is the one-way lead. */
  private leads: Sample[] = [];
  private newestTick = -1;
  /** The last tick heard on any socket: a server's own ticks never count back. */
  private lastTick = -1;
  /** The offsets above are from before a `resync`: the next snapshot starts them over. */
  private outdated = false;
  /** Ticks a pose is read past the newest one heard, as last measured before a `resync`. */
  private trip = 0;
  private renderTick: number | undefined;
  private lastAck = -1;
  /** Steps the page still owes in this paint, the one being flown included. */
  private owed = 0;

  /** One local simulation frame passed; the drawn timeline eases toward its target. */
  advanceFrame(): void {
    this.frame += 1;
    this.owed = Math.max(0, this.owed - 1);
    const target = this.renderTarget();
    if (this.renderTick === undefined || target === undefined) {
      this.renderTick = target;
      return;
    }
    const error = target - (this.renderTick + 1);
    this.renderTick =
      Math.abs(error) > RENDER_RESYNC_TICKS
        ? target
        : this.renderTick + 1 + Math.max(-RENDER_SLEW, Math.min(RENDER_SLEW, error * 0.05));
  }

  /**
   * The page paints, and flies the `owed` steps due since it last did, having dropped `dropped`
   * more unflown because it stalled for longer than it catches up. The server flew those, so both
   * clocks pass over them. No frame passed here while the page was stalled, so a snapshot heard
   * meanwhile is dated to this paint: at the frame it was noted on it would look that much
   * earlier than it came, and put the drawn timeline ahead of every snapshot.
   */
  catchUp(owed: number, dropped: number): void {
    const late = dropped + Math.max(0, owed - 1);
    for (const receipt of this.receipts) {
      if (receipt.frame === this.frame) {
        receipt.value -= late;
      }
    }
    this.owed = owed;
    this.frame += dropped;
    if (this.renderTick !== undefined) {
      this.renderTick += dropped;
    }
  }

  /**
   * Whether the step being flown was due by server `tick` and a later one waits behind it, as when
   * a page that stalled catches up. The step due now never was, however the clock is measured.
   */
  owedSince(tick: number): boolean {
    return this.owed > 0 && this.predictionTick() <= tick;
  }

  /** The newest snapshot tick heard, or 0 before any. */
  newestSnapshotTick(): number {
    return Math.max(0, this.newestTick);
  }

  /** Remember which frame a pose sequence left on. */
  notePoseSent(sequence: number): void {
    const slot = sequence % SENT_CAPACITY;
    this.sentSequences[slot] = sequence;
    this.sentFrames[slot] = this.frame;
  }

  /** Whether the server has read pose `sequence` (or a later one) and said so in a snapshot. */
  poseAcknowledged(sequence: number): boolean {
    return this.lastAck >= sequence;
  }

  /**
   * Whether a snapshot stamped `tick` comes from a server that has restarted: its ticks count from
   * zero again, so whatever this page holds in the ticks it heard before means nothing now. A server
   * that ran on while the page was away counts on, and what the page holds stays true.
   */
  startsNewTimeline(tick: number): boolean {
    return tick < this.lastTick;
  }

  /**
   * A snapshot stamped `tick` arrived, acknowledging pose `ack` when the local
   * pilot's row carried one. One on a new timeline measures everything afresh.
   */
  noteSnapshot(tick: number, ack?: number): void {
    if (!Number.isSafeInteger(tick) || tick < 0) {
      throw new RangeError(`Snapshot tick ${tick} is not a tick`);
    }
    if (this.startsNewTimeline(tick)) {
      this.resync();
    }
    this.lastTick = tick;
    if (this.outdated) {
      this.outdated = false;
      const heard = this.newestReceipt();
      if (this.leads.length > 0 && heard !== undefined) {
        this.trip = Math.max(0, this.predictionTick() - (this.frame + heard));
      }
      this.receipts = [];
      this.leads = [];
    }
    this.newestTick = tick;
    pushSample(this.receipts, this.frame, tick - this.frame);
    // Only the first snapshot to acknowledge a pose measures its trip. A page that sends nothing
    // while it is stalled hears the same acknowledgement over and over, later every time.
    if (ack !== undefined && ack !== this.lastAck) {
      this.lastAck = ack;
      const slot = ack % SENT_CAPACITY;
      if (ack > 0 && this.sentSequences[slot] === ack) {
        pushSample(this.leads, this.frame, tick - (this.sentFrames[slot] ?? 0));
      }
    }
    this.renderTick ??= this.renderTarget();
  }

  /**
   * The server tick the local simulation is flying now. Before any pose is
   * acknowledged it is the newest tick heard, carried forward by the trip
   * measured before the last `resync`.
   */
  predictionTick(): number {
    if (this.leads.length > 0) {
      let lead = Number.POSITIVE_INFINITY;
      for (const sample of this.leads) {
        lead = Math.min(lead, sample.value);
      }
      return this.frame + lead;
    }
    const receipt = this.newestReceipt();
    return receipt === undefined ? 0 : this.frame + receipt + this.trip;
  }

  /** The fractional server tick remote motion is drawn at, or undefined before any snapshot. */
  interpolationTick(): number | undefined {
    return this.renderTick;
  }

  /**
   * The server tick the newest snapshot would show had none ever come late: the tick what the
   * server reports is drawn at when it is not held back for interpolation. It passes at the drawn
   * timeline's even pace however unevenly snapshots arrive. Undefined before any snapshot.
   */
  heardTick(): number | undefined {
    return this.renderTick === undefined ? undefined : this.renderTick + INTERPOLATION_DELAY_TICKS;
  }

  /**
   * Measure afresh from the next snapshot: a new socket, a new world, or a tab
   * that dropped its frame debt. Until it arrives the hull flies on among the
   * rocks of the old timeline, so its poses keep the ticks of that timeline:
   * the server then meets each pose with the rocks its browser flew it among.
   */
  resync(): void {
    this.outdated = true;
    this.newestTick = -1;
    this.renderTick = undefined;
    this.sentSequences.fill(-1);
    this.lastAck = -1;
  }

  private newestReceipt(): number | undefined {
    let newest: number | undefined;
    for (const sample of this.receipts) {
      newest = Math.max(newest ?? sample.value, sample.value);
    }
    return newest;
  }

  private renderTarget(): number | undefined {
    const receipt = this.outdated ? undefined : this.newestReceipt();
    return receipt === undefined ? undefined : this.frame + receipt - INTERPOLATION_DELAY_TICKS;
  }
}
