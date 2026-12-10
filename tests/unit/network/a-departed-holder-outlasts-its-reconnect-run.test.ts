import { expect, test } from 'vitest';
import { PILOT_HOLDER_MEMORY_MS } from '../../../shared/pilotResume';
import { JOIN_COMPLETION_TIMEOUT_MS } from '../../../src/network/services/connectionHealth';
import { RECONNECT_DELAYS_MS } from '../../../src/network/services/connectionReconnect';

test('a departed holder keeps its pilot from other tabs for as long as a fast-failing reconnect run lasts', () => {
  // The run's last attempt starts after every backoff delay and may wait one
  // join deadline; another page's automatic join must not take the pilot sooner.
  const run = RECONNECT_DELAYS_MS.reduce((total, delay) => total + delay, 0);
  expect(PILOT_HOLDER_MEMORY_MS).toBeGreaterThanOrEqual(run + JOIN_COMPLETION_TIMEOUT_MS);
});
