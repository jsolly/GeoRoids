export const CONNECTION_ADMISSION_WINDOW_MS = 60_000;
/** Joins and saved resumes beyond this many live pilots are refused before an actor exists. */
export const MAX_PLAYERS = 100;
const CONCURRENT_LOG_SOCKETS_PER_PILOT = 1;
/** One concurrent `/logs` socket per full-fleet pilot. */
export const MAX_CONCURRENT_LOG_SOCKETS = MAX_PLAYERS * CONCURRENT_LOG_SOCKETS_PER_PILOT;

/**
 * One drop episode's gameplay demand from one pilot: the upgrade it makes when
 * its socket drops, plus every rung of the client's retry ladder.
 *
 * This is NOT a per-window worst case. The client resets its ladder on every
 * successful open and the floor between rungs is 500 ms, so a link that flaps
 * can spend more than this in a window. It is the demand a deploy or a stall
 * produces, which is the burst these budgets exist to carry.
 *
 * `server/` may not import `src/`, so the step count is restated here and
 * pinned against the real `RECONNECT_DELAYS_MS` by a test that imports both.
 */
const RECONNECT_LADDER_STEPS = 5;
export const UPGRADES_PER_DROP_EPISODE = 1 + RECONNECT_LADDER_STEPS;

/**
 * One pilot's diagnostics demand when a deploy reopens the fleet's sockets: the
 * record it forwards, plus two retries inside the window.
 *
 * This is deliberately BELOW the ceiling the client's own floor permits. A page
 * waits five seconds between log-socket attempts, so a pilot whose sockets keep
 * closing -- each one passing its message quota -- can attempt twelve times in a
 * window and will be refused for the rest of it. Keeping the upgrade lane tight
 * complements the process-wide aggregate log ingress budget in `ClientLogger.ts`
 * (600 messages and 1 MiB per sliding 60-second window) that protects the 20 MiB
 * `client.log` retention envelope against reconnect churn and multi-socket spam.
 */
const LOG_SOCKETS_PER_PILOT_ON_DEPLOY = 3;

/**
 * These budgets are spent by the WHOLE FLEET, not by one pilot, so they are
 * sized for a full fleet.
 *
 * Behind Railway's public HTTP ingress `req.socket.remoteAddress` is the edge
 * proxy, so every pilot shares the same peer address. With the old gameplay
 * budget of 50 against `MAX_PLAYERS` of 100, a deploy that re-upgraded the
 * whole fleet refused the 51st reconnect with 429; the old log budget of 6 was
 * worse.
 *
 * The two lanes intentionally use separate admission mechanisms and never draw
 * from one shared counter:
 *
 * - **`/logs` (global sliding window + global concurrency cap):** all peer
 *   addresses share ONE process-wide sliding window of `LOG_CONNECTIONS_PER_WINDOW`
 *   (300) accepted upgrades over the last `CONNECTION_ADMISSION_WINDOW_MS`
 *   (60,000 ms), plus a process-wide cap of `MAX_CONCURRENT_LOG_SOCKETS` (100)
 *   live or upgrading `/logs` sockets. Each accepted upgrade expires exactly
 *   `CONNECTION_ADMISSION_WINDOW_MS` after its timestamp (`now - ts >= window`),
 *   so steady traffic at or below 300 upgrades per minute never exhausts a
 *   lifetime counter, a full fleet reconnect burst of 300 succeeds immediately,
 *   idle periods replenish the full burst after one window, rejected upgrades
 *   never push timestamps or extend wait time, and multiple peer addresses
 *   cannot multiply the budget or grow a per-IP map.
 *
 * - **`/ws` (per-address busy-period budget):** keeps its separate per-address
 *   bucket of `GAMEPLAY_CONNECTIONS_PER_WINDOW` (600) upgrades that resets
 *   after a full window with no accepted gameplay upgrade from that address.
 *
 * Charging each pilot's own forwarded address instead was tried and abandoned
 * (see jsolly/GeoRoids#873): per-client fairness needs a caller-supplied
 * header as the bucket key, which makes the bucket map attacker-diverse.
 * Neither lane provides per-client fairness behind a single edge proxy; the
 * global caps bound total process exposure instead.
 */
export const GAMEPLAY_CONNECTIONS_PER_WINDOW = MAX_PLAYERS * UPGRADES_PER_DROP_EPISODE;
export const LOG_CONNECTIONS_PER_WINDOW = MAX_PLAYERS * LOG_SOCKETS_PER_PILOT_ON_DEPLOY;

export function connectionLimitsDisabled(env: {
  nodeEnv: string;
  processNodeEnv?: string;
  vitest?: string;
}): boolean {
  const isTest = env.nodeEnv === 'test' || env.vitest === 'true' || env.processNodeEnv === 'test';
  const isDevelopment = env.nodeEnv === 'development' || env.processNodeEnv === 'development';
  return isTest || isDevelopment;
}

type ConnectionLane = 'gameplay' | 'logs';
type ConnectionRejectionReason = 'rate-limit' | 'concurrency-limit';

interface ConnectionAdmissionDecision {
  accepted: boolean;
  lane: ConnectionLane;
  reason?: ConnectionRejectionReason;
  /** First rejection in this window. Later rejects stay quiet so a flap cannot warn per socket. */
  firstRejection: boolean;
  count: number;
  limit: number;
}

interface ConnectionAdmissionLimits {
  readonly windowMs?: number;
  readonly logConnectionsPerWindow?: number;
  readonly maxConcurrentLogSockets?: number;
  readonly gameplayConnectionsPerWindow?: number;
}

interface ConnectionAdmissionDiagnostics {
  logUpgradesRateLimited: number;
  logUpgradesConcurrencyLimited: number;
  gameplayUpgradesRateLimited: number;
}

interface GameplayBucket {
  count: number;
  lastAttempt: number;
  rejected: boolean;
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive safe integer, received ${String(value)}`);
  }
  return value;
}

/**
 * Gameplay and log upgrades spend separate budgets.
 * A `/logs` flap must not close the next `/ws` join, and `/logs` stays globally
 * bounded across all peer addresses with a sliding replenishment window and
 * concurrent-socket cap.
 */
export function createConnectionAdmission(
  disabled: boolean,
  limits: ConnectionAdmissionLimits = {}
) {
  const windowMs = positiveInteger(limits.windowMs ?? CONNECTION_ADMISSION_WINDOW_MS, 'windowMs');
  const logLimit = positiveInteger(
    limits.logConnectionsPerWindow ?? LOG_CONNECTIONS_PER_WINDOW,
    'logConnectionsPerWindow'
  );
  const maxConcurrentLogs = positiveInteger(
    limits.maxConcurrentLogSockets ?? MAX_CONCURRENT_LOG_SOCKETS,
    'maxConcurrentLogSockets'
  );
  const gameplayLimit = positiveInteger(
    limits.gameplayConnectionsPerWindow ?? GAMEPLAY_CONNECTIONS_PER_WINDOW,
    'gameplayConnectionsPerWindow'
  );

  const gameplayBuckets = new Map<string, GameplayBucket>();
  const logTimestamps = new Float64Array(logLimit);
  let logHead = 0;
  let logSize = 0;
  let lastLogRateWarnAt: number | null = null;
  let lastLogConcurrencyWarnAt: number | null = null;
  let lastSeenNow: number | null = null;
  let logUpgradesRateLimited = 0;
  let logUpgradesConcurrencyLimited = 0;
  let gameplayUpgradesRateLimited = 0;

  function reanchorIfClockRegressed(now: number): void {
    if (lastSeenNow !== null && now < lastSeenNow) {
      const backwardStep = lastSeenNow - now;
      for (let index = 0; index < logSize; index += 1) {
        const slot = (logHead + index) % logLimit;
        logTimestamps[slot] = (logTimestamps[slot] ?? now) - backwardStep;
      }
      if (lastLogRateWarnAt !== null) {
        lastLogRateWarnAt -= backwardStep;
      }
      if (lastLogConcurrencyWarnAt !== null) {
        lastLogConcurrencyWarnAt -= backwardStep;
      }
      for (const bucket of gameplayBuckets.values()) {
        bucket.lastAttempt -= backwardStep;
      }
    }
    lastSeenNow = now;
  }

  function evictExpiredLogTimestamps(now: number): void {
    while (logSize > 0) {
      const oldest = logTimestamps[logHead] ?? 0;
      if (now - oldest < windowMs) {
        break;
      }
      logHead = (logHead + 1) % logLimit;
      logSize -= 1;
    }
  }

  return {
    admit(
      ip: string,
      pathname: string,
      now: number,
      activeLogSockets = 0
    ): ConnectionAdmissionDecision {
      const lane: ConnectionLane = pathname === '/logs' ? 'logs' : 'gameplay';
      if (lane === 'logs') {
        if (disabled) {
          return { accepted: true, lane, firstRejection: false, count: 0, limit: logLimit };
        }
        reanchorIfClockRegressed(now);
        evictExpiredLogTimestamps(now);
        if (activeLogSockets >= maxConcurrentLogs) {
          logUpgradesConcurrencyLimited += 1;
          const firstRejection =
            lastLogConcurrencyWarnAt === null || now - lastLogConcurrencyWarnAt >= windowMs;
          if (firstRejection) {
            lastLogConcurrencyWarnAt = now;
          }
          return {
            accepted: false,
            lane,
            reason: 'concurrency-limit',
            firstRejection,
            count: activeLogSockets,
            limit: maxConcurrentLogs,
          };
        }
        if (logSize >= logLimit) {
          logUpgradesRateLimited += 1;
          const firstRejection = lastLogRateWarnAt === null || now - lastLogRateWarnAt >= windowMs;
          if (firstRejection) {
            lastLogRateWarnAt = now;
          }
          return {
            accepted: false,
            lane,
            reason: 'rate-limit',
            firstRejection,
            count: logSize,
            limit: logLimit,
          };
        }
        const tail = (logHead + logSize) % logLimit;
        logTimestamps[tail] = now;
        logSize += 1;
        return { accepted: true, lane, firstRejection: false, count: logSize, limit: logLimit };
      }

      if (disabled) {
        return { accepted: true, lane, firstRejection: false, count: 0, limit: gameplayLimit };
      }
      reanchorIfClockRegressed(now);
      const existing = gameplayBuckets.get(ip);
      if (!existing || now - existing.lastAttempt > windowMs) {
        gameplayBuckets.set(ip, { count: 1, lastAttempt: now, rejected: false });
        return { accepted: true, lane, firstRejection: false, count: 1, limit: gameplayLimit };
      }
      if (existing.count >= gameplayLimit) {
        gameplayUpgradesRateLimited += 1;
        const firstRejection = !existing.rejected;
        existing.rejected = true;
        return {
          accepted: false,
          lane,
          reason: 'rate-limit',
          firstRejection,
          count: existing.count,
          limit: gameplayLimit,
        };
      }
      existing.count += 1;
      existing.lastAttempt = now;
      return {
        accepted: true,
        lane,
        firstRejection: false,
        count: existing.count,
        limit: gameplayLimit,
      };
    },
    prune(now: number): void {
      reanchorIfClockRegressed(now);
      evictExpiredLogTimestamps(now);
      if (lastLogRateWarnAt !== null && now - lastLogRateWarnAt >= windowMs) {
        lastLogRateWarnAt = null;
      }
      if (lastLogConcurrencyWarnAt !== null && now - lastLogConcurrencyWarnAt >= windowMs) {
        lastLogConcurrencyWarnAt = null;
      }
      for (const [key, bucket] of gameplayBuckets) {
        if (now - bucket.lastAttempt > windowMs) {
          gameplayBuckets.delete(key);
        }
      }
    },
    diagnostics(): ConnectionAdmissionDiagnostics {
      return {
        logUpgradesRateLimited,
        logUpgradesConcurrencyLimited,
        gameplayUpgradesRateLimited,
      };
    },
    maxConcurrentLogSockets: maxConcurrentLogs,
  };
}
