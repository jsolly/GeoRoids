import type { ResumeRefused, RetryableResumeRefusal } from '../shared-types';

/** Every retryable refusal the protocol names; a reason missing here fails to compile. */
const RETRYABLE_RESUME_REFUSALS: Record<RetryableResumeRefusal, true> = {
  capacity: true,
  conflict: true,
};

/** True only for a retryable refusal the protocol names. */
export function isRetryableResumeRefusal(value: unknown): value is RetryableResumeRefusal {
  return typeof value === 'string' && Object.hasOwn(RETRYABLE_RESUME_REFUSALS, value);
}

/**
 * Read a `resumeRefused` body. The protocol is strict: any other shape, an
 * extra field or a reason it does not name reads as undefined, and the client
 * rejects it rather than guessing whether its credential survived.
 */
export function readResumeRefused(value: unknown): ResumeRefused | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  if (Object.keys(fields).length !== 1 || !isRetryableResumeRefusal(fields['reason'])) {
    return undefined;
  }
  return { reason: fields['reason'] };
}
