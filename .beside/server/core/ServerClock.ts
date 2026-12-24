import { performance } from 'node:perf_hooks';
import { GAME_TICK_MS } from '../../shared/gameClock';

interface ServerClockSource {
  wallNow: () => number;
  monotonicNow: () => number;
}

const DEFAULT_SOURCE: ServerClockSource = {
  wallNow: () => Date.now(),
  monotonicNow: () => performance.now(),
};

/** Epoch-valued clock for deadlines that must survive wall-clock adjustments. */
export class ServerClock {
  private readonly wallOriginMs: number;
  private readonly monotonicOriginMs: number;
  private readonly monotonicNow: () => number;
  private lastMonotonicMs: number;

  constructor(source: ServerClockSource = DEFAULT_SOURCE) {
    const wallOriginMs = source.wallNow();
    const monotonicOriginMs = source.monotonicNow();
    if (
      !Number.isFinite(wallOriginMs) ||
      wallOriginMs < 0 ||
      !Number.isFinite(monotonicOriginMs) ||
      monotonicOriginMs < 0
    ) {
      throw new RangeError('Server clock requires finite non-negative origins');
    }
    this.wallOriginMs = wallOriginMs;
    this.monotonicOriginMs = monotonicOriginMs;
    this.monotonicNow = source.monotonicNow;
    this.lastMonotonicMs = monotonicOriginMs;
  }

  /** Return Unix epoch milliseconds while following monotonic elapsed time. */
  public now(): number {
    const monotonicNowMs = this.monotonicNow();
    if (!Number.isFinite(monotonicNowMs) || monotonicNowMs < this.lastMonotonicMs) {
      throw new RangeError('Server clock moved backwards');
    }
    this.lastMonotonicMs = monotonicNowMs;
    return Math.floor(this.wallOriginMs + monotonicNowMs - this.monotonicOriginMs);
  }
}

/** Where a stepped clock starts when a scenario names no other time: 2026-01-01T00:00:00Z. */
const STEPPED_CLOCK_ORIGIN_MS = Date.UTC(2026, 0, 1);

/**
 * The clock of a server on the manual loop: it reads the same epoch milliseconds a
 * `ServerClock` does, but time passes only when the loop steps a game tick, so every window the
 * server measures on it (the reconnect grace, a laser's lifetime, a join throttle) spans the same
 * frames on every run, however fast the machine is.
 */
export class SteppedServerClock extends ServerClock {
  private readonly elapsed: { ticks: number };

  constructor(originMs = STEPPED_CLOCK_ORIGIN_MS) {
    // Counting whole ticks and multiplying keeps every reading exact: repeated addition of a
    // fractional tick could land a hair under a whole millisecond and floor one short.
    const elapsed = { ticks: 0 };
    super({
      wallNow: () => originMs,
      monotonicNow: () => elapsed.ticks * GAME_TICK_MS,
    });
    this.elapsed = elapsed;
  }

  /** Lets one game tick of time pass. */
  tick(): void {
    this.elapsed.ticks++;
  }
}
