import type { ResumeRefused, ResumeRefusedReason, RetryableResumeRefusal } from '../shared-types';
import { PLAYER_MOTION } from './playerMotion';

/**
 * A browser's guest key: 64 lowercase hex characters (32 random bytes). The
 * browser makes it once and keeps it; the server stores only its SHA-256
 * digest. Older servers minted keys of this same shape.
 */
const GUEST_KEY_PATTERN = /^[0-9a-f]{64}$/u;

/** A page load's session id: 32 lowercase hex characters (16 random bytes). */
const PAGE_SESSION_PATTERN = /^[0-9a-f]{32}$/u;

/**
 * The join error for a guest key that saved rows share (copied data): it
 * names none of them, so the join makes no pilot and the client says what
 * the player can do.
 */
export const SHARED_GUEST_KEY_ERROR = "This browser's saved pilot cannot be loaded";

/** The close code a socket gets when another page takes its pilot over. */
export const PILOT_MOVED_CLOSE_CODE = 4001;

/**
 * How long a pilot's departed holder keeps its claim against other pages'
 * automatic joins: the saved flight's return window. A reconnect run whose
 * attempts fail fast ends within the client's backoff delays plus one join
 * deadline (25.5 s), so while the holder is still trying to come back a
 * stale tab's automatic join is refused. A run slowed by stalled handshakes
 * can outlast it; then the holder's tab is refused and offers Play here.
 * The holder's own automatic join never needs this window. Pinned against
 * the client's run by a test, since `server/` cannot import `src/`.
 */
export const PILOT_HOLDER_MEMORY_MS = PLAYER_MOTION.returnToShipMs;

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
