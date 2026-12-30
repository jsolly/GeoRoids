/** Shows reconnecting and terminal-loss status; clears it on a successful connection. */
let listenerScope: AbortController | null = null;

import type { JoinRefusal, RetryableResumeRefusal } from '../../shared-types';
import { playCue } from '../audio/soundEngine';
import type { RefusedJoin } from '../network/services/ConnectionManager';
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

const DISCONNECT_BANNER_TEXT = 'Disconnected from game server. Select Enter Universe to try again.';
const RECONNECTING_BANNER_TEXT = 'Reconnecting to game server…';
/** Another tab or window of this browser holds the pilot; Play here takes it back. */
const PLAYING_ELSEWHERE_BANNER_TEXT = 'Your pilot is playing in another tab.';
/** A join made a new pilot in place of one this page flew; the old one was not found. */
const PILOT_REPLACED_BANNER_TEXT =
  "Your previous pilot could not be found; you're flying a new pilot.";
/** Why the server refused a join, and what the pilot can do about it. */
const JOIN_REFUSED_TEXT: Record<JoinRefusal, string> = {
  capacity: 'The server is full; wait for a pilot to leave, then select Enter Universe.',
  conflict: 'The server could not let you in; select Enter Universe to try again.',
  restarting: 'The server is restarting; wait a minute, then select Enter Universe.',
  fault: 'The server could not let you in; select Enter Universe to try again.',
  'name-invalid': "That name can't be used; pick another name.",
  'name-taken': 'A pilot online has that name; pick another.',
  'outdated-page': 'This page is out of date; reload it to join.',
  'saved-pilot':
    "This browser's saved pilot can't be loaded. Close other GeoRoids tabs, then clear this site's data to start a new pilot; the saved pilot is kept for repair.",
};
/** The server kept the pilot's credential; Enter Universe resumes the same pilot. */
const RESUME_REFUSED_TEXT: Record<RetryableResumeRefusal, string> = {
  capacity: 'Server full. Your pilot is saved; select Enter Universe to try again.',
  conflict: 'Rejoin refused. Your pilot is saved; select Enter Universe to try again.',
  restarting: 'Server restarting. Your pilot is saved; select Enter Universe to try again.',
};

/** An automatic reconnect the server refused keeps retrying; the banner says why. */
const RESUME_RETRYING_BANNER_TEXT: Record<RetryableResumeRefusal, string> = {
  capacity: 'Server full. Your pilot is saved; reconnecting…',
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

/** The one sentence a refused join shows, at the title or, for a lost game, on the banner. */
export function joinRefusedText(refused: RefusedJoin): string {
  return refused.pilotSaved === true
    ? RESUME_REFUSED_TEXT[refused.refusal]
    : JOIN_REFUSED_TEXT[refused.refusal];
}

function showNetworkBanner(message: string, action?: 'play-here'): void {
  publish({ message: message.slice(0, 500), ...(action === undefined ? {} : { action }) });
}

function hideNetworkBanner(): void {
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
        event as CustomEvent<
          | ({ reason?: string; told?: boolean } & (
              | RefusedJoin
              | { refusal: 'elsewhere' }
              | { refusal?: never }
            ))
          | null
        >
      ).detail;
      const reason = detail?.reason;
      if (detail?.refusal === 'elsewhere') {
        // The pilot flies on in another tab: nothing was lost, so no loss cue.
        showNetworkBanner(PLAYING_ELSEWHERE_BANNER_TEXT, 'play-here');
        logger.info('NETWORK', 'Displayed the pilot-in-another-tab banner', { reason });
        return;
      }
      if (detail?.told === true) {
        // No game was lost: the title says why beside the name, so no banner or loss cue.
        hideNetworkBanner();
        return;
      }
      if (!lossAnnounced) {
        playCue('connection-lost');
        lossAnnounced = true;
      }
      showNetworkBanner(
        detail?.refusal === undefined ? DISCONNECT_BANNER_TEXT : joinRefusedText(detail)
      );
      logger.warn('NETWORK', 'Displayed permanent disconnect banner', {
        reason,
        refusal: detail?.refusal,
      });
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
