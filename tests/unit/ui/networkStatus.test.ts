import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as feedback from '../../../src/audio/feedbackSounds';
import {
  DISCONNECT_BANNER_TEXT,
  hideNetworkBanner,
  mountNetworkStatus,
  PLAYING_ELSEWHERE_BANNER_TEXT,
  RECONNECTING_BANNER_TEXT,
  RESUME_REFUSED_BANNER_TEXT,
  RESUME_RETRYING_BANNER_TEXT,
  readNetworkStatus,
  showNetworkBanner,
  subscribeNetworkStatus,
} from '../../../src/ui/networkStatus';
import { logger } from '../../../src/utils/Logger';

let dispose: (() => void) | undefined;
beforeEach(() => {
  hideNetworkBanner();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  hideNetworkBanner();
  vi.restoreAllMocks();
});

test('a new network status is hidden until an explicit terminal message is shown', () => {
  expect(readNetworkStatus()).toBeNull();
  showNetworkBanner('Disconnected');
  expect(readNetworkStatus()).toEqual({ message: 'Disconnected' });
  hideNetworkBanner();
  expect(readNetworkStatus()).toBeNull();
});

test('terminal loss publishes the banner and either connection event clears it', () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  dispose = mountNetworkStatus();
  for (const reconnect of ['networkConnected', 'networkReconnected']) {
    window.dispatchEvent(
      new CustomEvent('networkPermanentlyDisconnected', { detail: { reason: 'test' } })
    );
    expect(readNetworkStatus()).toEqual({ message: DISCONNECT_BANNER_TEXT });
    window.dispatchEvent(new CustomEvent(reconnect));
    expect(readNetworkStatus()).toBeNull();
  }
});

test('retrying publishes a temporary notice and terminal failure announces loss once until recovery', () => {
  const sound = vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  dispose = mountNetworkStatus();
  window.dispatchEvent(new CustomEvent('networkReconnecting'));
  expect(readNetworkStatus()).toEqual({ message: RECONNECTING_BANNER_TEXT });
  window.dispatchEvent(new CustomEvent('networkReconnected'));
  expect(readNetworkStatus()).toBeNull();
  window.dispatchEvent(new CustomEvent('networkPermanentlyDisconnected', { detail: {} }));
  window.dispatchEvent(new CustomEvent('networkPermanentlyDisconnected', { detail: {} }));
  expect(readNetworkStatus()).toEqual({ message: DISCONNECT_BANNER_TEXT });
  expect(sound).toHaveBeenCalledExactlyOnceWith('connectionLost');
  window.dispatchEvent(new Event('networkConnected'));
  window.dispatchEvent(new CustomEvent('networkPermanentlyDisconnected', { detail: {} }));
  expect(sound).toHaveBeenCalledTimes(2);
});

test('unchanged messages do not republish and disposing retires only the mounted lifecycle', () => {
  const changed = vi.fn();
  const unsubscribe = subscribeNetworkStatus(changed);
  dispose = mountNetworkStatus();
  const duplicate = mountNetworkStatus();
  duplicate();
  showNetworkBanner('Lost'.repeat(200));
  const snapshot = readNetworkStatus();
  expect(snapshot?.message).toHaveLength(500);
  expect(Object.isFrozen(snapshot)).toBe(true);
  showNetworkBanner('Lost'.repeat(200));
  expect(changed).toHaveBeenCalledTimes(1);
  dispose();
  expect(readNetworkStatus()).toBeNull();
  window.dispatchEvent(new Event('networkReconnecting'));
  expect(readNetworkStatus()).toBeNull();
  const previous = dispose;
  dispose = mountNetworkStatus();
  previous();
  window.dispatchEvent(new Event('networkReconnecting'));
  expect(readNetworkStatus()?.message).toBe(RECONNECTING_BANNER_TEXT);
  unsubscribe();
});

test('a kept credential shows its retry banner and announces the loss once', () => {
  const sound = vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  dispose = mountNetworkStatus();
  window.dispatchEvent(
    new CustomEvent('networkPermanentlyDisconnected', { detail: { refusal: 'conflict' } })
  );
  expect(readNetworkStatus()).toEqual({ message: RESUME_REFUSED_BANNER_TEXT.conflict });
  expect(sound).toHaveBeenCalledExactlyOnceWith('connectionLost');
});

test('a pilot taken over by another tab says so and offers Play here, with the loss announced once', () => {
  const sound = vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  dispose = mountNetworkStatus();
  window.dispatchEvent(
    new CustomEvent('networkPermanentlyDisconnected', {
      detail: { reason: 'Pilot playing in another tab', refusal: 'elsewhere' },
    })
  );
  expect(readNetworkStatus()).toEqual({
    message: PLAYING_ELSEWHERE_BANNER_TEXT,
    action: 'play-here',
  });
  expect(sound).toHaveBeenCalledExactlyOnceWith('connectionLost');
  // A later plain banner drops the action.
  showNetworkBanner('Disconnected');
  expect(readNetworkStatus()).toEqual({ message: 'Disconnected' });
});

test('a server restarting on a held pilot says so while it retries and after it gives up', () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  dispose = mountNetworkStatus();
  window.dispatchEvent(
    new CustomEvent('networkReconnecting', { detail: { attempt: 1, refusal: 'restarting' } })
  );
  expect(readNetworkStatus()).toEqual({
    message: 'Server restarting. Your pilot is saved; reconnecting…',
  });
  window.dispatchEvent(
    new CustomEvent('networkPermanentlyDisconnected', { detail: { refusal: 'restarting' } })
  );
  expect(readNetworkStatus()).toEqual({
    message: 'Server restarting. Your pilot is saved; select Enter Universe to try again.',
  });
});

test('a refusal with no banner of its own logs an error and falls back to the plain text', () => {
  vi.spyOn(feedback, 'playFeedback').mockImplementation(() => {});
  const errors = vi.spyOn(logger, 'error').mockImplementation(() => {});
  dispose = mountNetworkStatus();
  window.dispatchEvent(
    new CustomEvent('networkReconnecting', { detail: { attempt: 1, refusal: 'capacity' } })
  );
  expect(readNetworkStatus()).toEqual({ message: RESUME_RETRYING_BANNER_TEXT.capacity });
  window.dispatchEvent(
    new CustomEvent('networkReconnecting', { detail: { attempt: 2, refusal: 'toString' } })
  );
  expect(readNetworkStatus()).toEqual({ message: RECONNECTING_BANNER_TEXT });
  window.dispatchEvent(
    new CustomEvent('networkPermanentlyDisconnected', { detail: { refusal: 'constructor' } })
  );
  expect(readNetworkStatus()).toEqual({ message: DISCONNECT_BANNER_TEXT });
  expect(errors).toHaveBeenCalledTimes(2);
  expect(errors).toHaveBeenCalledWith(
    'NETWORK',
    'No banner for a resume refusal',
    new Error('Unknown resume refusal: constructor')
  );
});
