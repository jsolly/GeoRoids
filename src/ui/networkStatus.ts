/** Shows reconnecting and terminal-loss status; clears it on a successful connection. */
let listenerScope: AbortController | null = null;

import type { RetryableResumeRefusal } from '../../shared-types';
import { playFeedback } from '../audio/feedbackSounds';
import { logger } from '../utils/Logger';

export interface NetworkStatusView {
  readonly message: string;
  /** `play-here`: another tab holds the pilot, and the banner offers to take it back. */
  readonly action?: 'play-here';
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
  if (current?.message === next?.message && current?.action === next?.action) {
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
/** Another tab or window of this browser holds the pilot; Play here takes it back. */
export const PLAYING_ELSEWHERE_BANNER_TEXT = 'Your pilot is playing in another tab.';
/** A join made a new pilot in place of one this page flew; the old one was not found. */
export const PILOT_REPLACED_BANNER_TEXT =
  "Your previous pilot could not be found; you're flying a new pilot.";
/** A guest key saved rows share: the server refuses it, and only new site data plays on. */
export const SAVED_PILOT_UNLOADABLE_BANNER_TEXT =
  "This browser's saved pilot can't be loaded. Close other GeoRoids tabs, then clear this site's data to start a new pilot; the saved pilot is kept for repair.";
/**
 * The server kept the pilot's credential; Enter Universe resumes the same
 * pilot. `capacity` also answers a first visit while the server paces new
 * pilots, when there is no saved pilot yet, so its text promises only that
 * nothing is lost.
 */
export const RESUME_REFUSED_BANNER_TEXT: Record<RetryableResumeRefusal, string> = {
  capacity: 'Server busy. Nothing is lost; select Enter Universe to try again.',
  conflict: 'Rejoin refused. Your pilot is saved; select Enter Universe to try again.',
  restarting: 'Server restarting. Your pilot is saved; select Enter Universe to try again.',
};

/** An automatic reconnect the server refused keeps retrying; the banner says why. */
export const RESUME_RETRYING_BANNER_TEXT: Record<RetryableResumeRefusal, string> = {
  capacity: 'Server busy. Nothing is lost; reconnecting…',
  conflict: 'Rejoin refused. Your pilot is saved; reconnecting…',
  restarting: 'Server restarting. Your pilot is saved; reconnecting…',
};

/**
 * The banner for a refusal reason, or `fallback` with an error logged when
 * the reason names no entry: ConnectionManager validates before it
 * dispatches, so a miss is a client fault.
 */
function refusalBanner(
  texts: Record<RetryableResumeRefusal, string>,
  refusal: unknown,
  fallback: string
): string {
  if (typeof refusal === 'string' && Object.hasOwn(texts, refusal)) {
    return texts[refusal as RetryableResumeRefusal];
  }
  logger.error(
    'NETWORK',
    'No banner for a resume refusal',
    new Error(`Unknown resume refusal: ${String(refusal).slice(0, 64)}`)
  );
  return fallback;
}

export function showNetworkBanner(message: string, action?: 'play-here'): void {
  publish({ message: message.slice(0, 500), ...(action === undefined ? {} : { action }) });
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
    'networkPilotReplaced',
    () => showNetworkBanner(PILOT_REPLACED_BANNER_TEXT),
    { signal }
  );
  window.addEventListener(
    'networkReconnecting',
    (event) => {
      const refusal = (event as CustomEvent<{ refusal?: unknown } | null>).detail?.refusal;
      showNetworkBanner(
        refusal === undefined
          ? RECONNECTING_BANNER_TEXT
          : refusalBanner(RESUME_RETRYING_BANNER_TEXT, refusal, RECONNECTING_BANNER_TEXT)
      );
    },
    { signal }
  );
  window.addEventListener(
    'networkPermanentlyDisconnected',
    (event) => {
      const detail = (
        event as CustomEvent<{ reason?: string; refusal?: unknown; unloadable?: unknown } | null>
      ).detail;
      const reason = detail?.reason;
      const refusal = detail?.refusal;
      if (refusal === 'elsewhere') {
        // The pilot flies on in another tab: nothing was lost, so no loss cue.
        showNetworkBanner(PLAYING_ELSEWHERE_BANNER_TEXT, 'play-here');
        logger.info('NETWORK', 'Displayed the pilot-in-another-tab banner', { reason });
        return;
      }
      if (!lossAnnounced) {
        playFeedback('connectionLost');
        lossAnnounced = true;
      }
      if (detail?.unloadable === true) {
        showNetworkBanner(SAVED_PILOT_UNLOADABLE_BANNER_TEXT);
        logger.warn('NETWORK', 'Displayed the unloadable saved pilot banner', { reason });
        return;
      }
      showNetworkBanner(
        refusal === undefined
          ? DISCONNECT_BANNER_TEXT
          : refusalBanner(RESUME_REFUSED_BANNER_TEXT, refusal, DISCONNECT_BANNER_TEXT)
      );
      logger.warn('NETWORK', 'Displayed permanent disconnect banner', { reason, refusal });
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
