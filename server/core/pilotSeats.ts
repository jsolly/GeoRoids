/**
 * Plain joins beyond this many live pilots are refused before an actor exists.
 * A saved resume is exempt, so a pilot whose connection blips on a full server
 * reconnects instead of landing on the menu.
 */
export const MAX_PLAYERS = 100;

/** Whether one more pilot may join the `seated` live pilots. */
export function seatAvailable(seated: readonly unknown[]): boolean {
  return seated.length < MAX_PLAYERS;
}

/** A token bucket's shape: `burst` new pilots at once, then one more per `refillMs`. */
type NewPilotPace = {
  readonly burst: number;
  readonly refillMs: number;
};

/**
 * How fast the server makes new saved pilots, for the whole process.
 *
 * Live seats are capped by `MAX_PLAYERS`, but saved rows are not: `leave`
 * frees the socket and keeps the row, every row is read at startup and held
 * in `PilotLedger`, and nothing deletes one. Without a pace, a script looping
 * join(fresh key) → leave at the per-socket limit of five joins per ten
 * seconds, on the 600 sockets connection admission lets one address open in
 * a busy period, could save some 18,000 rows a minute (a fresh row is about
 * 500 bytes of JSON, so roughly 9 MB a minute). The budget is one
 * bucket for the process, not one per address, because behind Railway's
 * edge every client shares one peer address.
 *
 * A new pilot is a browser's first visit, or one with cleared storage, a
 * private window or another device. GeoRoids is a small personal game: the
 * production smoke makes one new pilot per deploy, and a group of friends
 * arriving together makes a handful. A burst of 20 admits such a group, the
 * smoke and slack at once. One more every 20 s (three a minute, 180 an hour)
 * is far above any real first-visit rate, yet holds a flood to about 4,300
 * rows, some 2 MB, a day. A world reset (a `WORLD.generation` change) makes every
 * returning browser a new pilot at once: past the first 20 they are refused
 * and retry. Resumes of an existing pilot, live or saved, never spend from
 * it. The bucket lives in memory, so a restart starts it full.
 */
export const NEW_PILOT_PACE: NewPilotPace = { burst: 20, refillMs: 20_000 };

/**
 * A token bucket on new-pilot creation, kept as one number: the server time
 * at which the bucket is full again. Each new pilot pushes that time one
 * refill later, and a pilot may be made while it lies no more than
 * `burst - 1` refills ahead, so the bucket refills lazily from the server
 * time each call passes, with integer arithmetic only. It costs O(1) per
 * join, touches no disk and runs no timer. Tests and benchmarks that make
 * many pilots hand `GameEngine` their own; production always paces at
 * `NEW_PILOT_PACE`.
 */
export class NewPilotBudget {
  private fullAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly pace: NewPilotPace = NEW_PILOT_PACE) {
    if (!Number.isSafeInteger(pace.burst) || pace.burst < 1) {
      throw new RangeError(`New pilot burst must be a positive integer, got ${pace.burst}`);
    }
    if (!Number.isSafeInteger(pace.refillMs) || pace.refillMs < 1) {
      throw new RangeError(`New pilot refill must be a positive whole ms, got ${pace.refillMs}`);
    }
  }

  /** Whether a new pilot may be made at server time `now`. */
  available(now: number): boolean {
    return this.fullAt - now <= (this.pace.burst - 1) * this.pace.refillMs;
  }

  /** A new pilot was made at server time `now`. */
  spend(now: number): void {
    this.fullAt = Math.max(this.fullAt, now) + this.pace.refillMs;
  }
}
