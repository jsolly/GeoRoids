import type {
  JoinRefusal,
  ResumeRefused,
  ResumeRefusedReason,
  RetryableResumeRefusal,
} from '../shared-types';

/**
 * A browser's guest key: 64 lowercase hex characters (32 random bytes). The
 * browser makes it once and keeps it; the server stores only its SHA-256
 * digest. Older servers minted keys of this same shape.
 */
const GUEST_KEY_PATTERN = /^[0-9a-f]{64}$/u;

/** A page load's session id: 32 lowercase hex characters (16 random bytes). */
const PAGE_SESSION_PATTERN = /^[0-9a-f]{32}$/u;

/** The close code a socket gets when another page takes its pilot over. */
export const PILOT_MOVED_CLOSE_CODE = 4001;

/**
 * How long a pilot's departed holder keeps its claim against other pages'
 * automatic joins: as long as the holder's own reconnect run can last, so the
 * last tab where the player chose Play keeps the pilot through every run, not
 * only fast-failing ones. A run starts at most one stale-link timeout (6 s)
 * after the socket left, plus the heartbeat poll that notices it (2 s), since
 * the client checks staleness only every heartbeat interval; then each of its
 * five attempts waits its backoff delay (15.5 s in all) and may spend a
 * handshake deadline and a join deadline (10 s each): 123.5 s. A tab left by
 * such a run shows Play here sooner; a player's join never waits on this. The
 * holder's own automatic join never needs this window. A hidden tab's
 * throttled timers can run later than this and are not covered. Pinned
 * against the client's run by a test, since `server/` cannot import `src/`.
 */
export const PILOT_HOLDER_MEMORY_MS = 124_000;

function randomHex(bytes: number): string {
  const values = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(values, (value) => value.toString(16).padStart(2, '0')).join('');
}

export function isGuestKey(value: unknown): value is string {
  return typeof value === 'string' && GUEST_KEY_PATTERN.test(value);
}

/** A new guest key: the browser makes one before its first join, the server one for an older client. */
export function createGuestKey(): string {
  return randomHex(32);
}

export function isPageSessionId(value: unknown): value is string {
  return typeof value === 'string' && PAGE_SESSION_PATTERN.test(value);
}

/** A new page session id, made once per page load and kept only in memory. */
export function createPageSessionId(): string {
  return randomHex(16);
}

/** Every refusal reason the protocol names; a reason missing here fails to compile. */
const RESUME_REFUSED_REASONS: Record<ResumeRefusedReason, true> = {
  capacity: true,
  conflict: true,
  restarting: true,
  elsewhere: true,
};

function isResumeRefusedReason(value: unknown): value is ResumeRefusedReason {
  return typeof value === 'string' && Object.hasOwn(RESUME_REFUSED_REASONS, value);
}

/** Every reason a join's `error` reply names; a reason missing here fails to compile. */
const JOIN_REFUSALS: Record<JoinRefusal, true> = {
  capacity: true,
  conflict: true,
  restarting: true,
  fault: true,
  'name-invalid': true,
  'name-taken': true,
  'outdated-page': true,
  'saved-pilot': true,
};

export function isJoinRefusal(value: unknown): value is JoinRefusal {
  return typeof value === 'string' && Object.hasOwn(JOIN_REFUSALS, value);
}

/** Whether an automatic reconnect retries after this refusal; `elsewhere` ends the run. */
export function isRetryableResumeRefusal(
  reason: ResumeRefusedReason
): reason is RetryableResumeRefusal {
  return reason !== 'elsewhere';
}

/**
 * Read a `resumeRefused` body. The protocol is strict: any other shape, an
 * extra field or a reason it does not name reads as undefined, and the client
 * rejects it rather than guessing what the server kept.
 */
export function readResumeRefused(value: unknown): ResumeRefused | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  if (Object.keys(fields).length !== 1 || !isResumeRefusedReason(fields['reason'])) {
    return undefined;
  }
  return { reason: fields['reason'] };
}
