/** Shows reconnecting and terminal-loss status; clears it on a successful connection. */
let listenerScope: AbortController | null = null;

import { isRetryableResumeRefusal } from '../../shared/pilotResume';
import type { RetryableResumeRefusal } from '../../shared-types';
import { playFeedback } from '../audio/feedbackSounds';
import { logger } from '../utils/Logger';

export interface NetworkStatusView {
  readonly message: string;
}
let lossAnnounced = false;
let current: NetworkStatusView | null = null;
const subscribers = new Set<() => void>();

export function readNetworkStatus(): NetworkStatusView | null {
  return current;
}

export function subscribeNetworkStatus(listener: () => void): () => void {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

function publish(next: NetworkStatusView | null): void {
  if (current?.message === next?.message) {
    return;
  }
  current = next ? Object.freeze(next) : null;
  for (const listener of subscribers) {
    listener();
  }
}

export const DISCONNECT_BANNER_TEXT =
  'Disconnected from game server. Select Enter Universe to try again.';
export const RECONNECTING_BANNER_TEXT = 'Reconnecting to game server…';
/** The server kept the pilot's credential; Enter Universe resumes the same pilot. */
export const RESUME_REFUSED_BANNER_TEXT: Record<RetryableResumeRefusal, string> = {
  capacity: 'Server full. Your pilot is saved; select Enter Universe to try again.',
  conflict: 'Rejoin refused. Your pilot is saved; select Enter Universe to try again.',
};

export function showNetworkBanner(message: string): void {
  publish({ message: message.slice(0, 500) });
}

export function hideNetworkBanner(): void {
  lossAnnounced = false;
  publish(null);
}

/**
 * Wire the banner to the network lifecycle events dispatched by
 * ConnectionManager. Idempotent — safe to call more than once.
 */
export function mountNetworkStatus(): () => void {
  if (listenerScope !== null || typeof window === 'undefined') {
    return () => {};
  }
  const scope = new AbortController();
  listenerScope = scope;
  const { signal } = scope;

  window.addEventListener('networkConnected', () => hideNetworkBanner(), { signal });
  window.addEventListener('networkReconnected', () => hideNetworkBanner(), { signal });
  window.addEventListener(
    'networkReconnecting',
    () => {
      showNetworkBanner(RECONNECTING_BANNER_TEXT);
    },
    { signal }
  );
  window.addEventListener(
    'networkPermanentlyDisconnected',
    (event) => {
      const detail = (event as CustomEvent<{ reason?: unknown; refusal?: unknown } | null>).detail;
      const reason = detail?.reason;
      const refusal = detail?.refusal;
      // Play has already ended, so an unknown refusal still lands the pilot on
      // the title screen: report it loudly and show the plain loss banner.
      const retryable = isRetryableResumeRefusal(refusal);
      if (refusal !== undefined && !retryable) {
        logger.error(
          'NETWORK',
          'Unknown resume refusal',
          new Error(`Unknown resume refusal: ${String(refusal)}`),
          { refusal: String(refusal) }
        );
      }
      if (!lossAnnounced) {
        playFeedback('connectionLost');
        lossAnnounced = true;
      }
      showNetworkBanner(retryable ? RESUME_REFUSED_BANNER_TEXT[refusal] : DISCONNECT_BANNER_TEXT);
      logger.warn('NETWORK', 'Displayed permanent disconnect banner', { reason });
    },
    { signal }
  );
  return () => {
    if (listenerScope !== scope) {
      return;
    }
    scope.abort();
    listenerScope = null;
    hideNetworkBanner();
  };
}
