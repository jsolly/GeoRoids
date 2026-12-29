/** How much longer than its shortest a trip runs once a snapshot has queued on the link, in ms. */
const QUEUED_MS = 80;
/** This many landings in a row that had queued are a full link, not jitter. */
const FULL_LANDINGS = 3;
/** Snapshots applied within this of one another landed together, in ms. */
const TOGETHER_MS = 10;
/** A link on which nothing has queued for this long carries everything again. */
const FREE_MS = 6000;
/** What a link has carried is counted over this long, in ms, and the best of its last counts taken. */
const COUNT_MS = 1200;
const COUNTS = 4;

/** A snapshot on its way: when it left, its size, and the bytes unacknowledged once it had. */
interface SentSnapshot {
  readonly submittedAt: number;
  readonly bytes: number;
  readonly inFlight: number;
}

/** The newest snapshot to land, alone or together with those before it, and its trip in ms. */
interface Landing extends SentSnapshot {
  readonly at: number;
  readonly together: boolean;
  readonly took: number;
}

/**
 * What a pilot's acknowledgments say of their link: whether it is merely long, or has lost a
 * segment, and may be sent every snapshot, or carries less than the game sends and is full.
 *
 * On a full link every snapshot waits behind the ones before it: they land one by one, each after
 * a longer trip, and a pilot sent more would only hear all of it later. A lost segment holds the
 * snapshots behind it too, but they all land together.
 */
export class SnapshotLink {
  /** The link's own trip there and back, in ms. */
  private shortest = Number.POSITIVE_INFINITY;
  private landing: Landing | undefined;
  /** How many landings in a row had queued, and when they last made the link full. */
  private queued = 0;
  private fullAt = Number.NEGATIVE_INFINITY;
  /** The bytes a full link may have in flight; no bound on one that carries everything. */
  private window = Number.POSITIVE_INFINITY;
  /** The bytes landed in each of the last counts, newest first; the first began at `countedFrom`. */
  private counts = [0];
  private countedFrom = Number.NEGATIVE_INFINITY;

  /** The pilot has applied `sent`. */
  acknowledge(sent: SentSnapshot, now: number): void {
    if (now - this.countedFrom >= COUNT_MS) {
      this.countedFrom = now;
      this.counts = [0, ...this.counts].slice(0, COUNTS);
    }
    this.counts[0] = (this.counts[0] ?? 0) + sent.bytes;
    const took = now - sent.submittedAt;
    // A snapshot with the link to itself takes the link's own trip, even once that has grown longer.
    this.shortest = sent.inFlight === sent.bytes ? took : Math.min(this.shortest, took);
    const together = this.landing !== undefined && now - this.landing.at < TOGETHER_MS;
    if (this.landing && !together) {
      this.judge(this.landing);
    }
    this.landing = { ...sent, at: now, together, took };
  }

  private judge({ at, together, took, bytes, inFlight }: Landing): void {
    if (took <= this.shortest + QUEUED_MS) {
      this.queued = 0;
      // It has room for one more than it has just carried without a queue.
      this.window =
        at - this.fullAt < FREE_MS
          ? Math.max(this.window, inFlight + bytes)
          : Number.POSITIVE_INFINITY;
    } else if (!together) {
      this.queued += 1;
      if (this.queued >= FULL_LANDINGS) {
        this.fullAt = at;
        // It lands bytes at a steady rate, so this many land in its shortest trip.
        this.window = (inFlight * this.shortest) / took;
      }
    }
  }

  /**
   * Whether another snapshot might only queue behind the `inFlight` bytes already on the link: it
   * is full, or has never carried so much. The first one goes alone, to measure the trip.
   */
  isFull(inFlight: number): boolean {
    return (
      inFlight > 0 &&
      (this.landing === undefined ||
        inFlight + this.landing.bytes > Math.min(this.window, Math.max(...this.counts)))
    );
  }
}
