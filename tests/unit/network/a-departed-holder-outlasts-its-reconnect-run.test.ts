import { expect, test } from 'vitest';
import { PILOT_HOLDER_MEMORY_MS } from '../../../shared/pilotResume';
import {
  CONNECTION_HANDSHAKE_TIMEOUT_MS,
  CONNECTION_STALE_TIMEOUT_MS,
  HEARTBEAT_INTERVAL_MS,
  JOIN_COMPLETION_TIMEOUT_MS,
} from '../../../src/network/services/connectionHealth';
import { RECONNECT_DELAYS_MS } from '../../../src/network/services/connectionReconnect';

test('a departed holder keeps its pilot from other tabs for as long as its slowest reconnect run lasts, and no longer than needed', () => {
  // The run starts once the client sees the link is dead: staleness is polled
  // every heartbeat interval, so it can start a stale timeout plus one poll
  // after the last server message. (A hidden tab's throttled timers are not
  // covered.) Each attempt waits
  // its backoff delay, then may spend a whole handshake deadline and a whole
  // join deadline before it gives up; another page's automatic join must not
  // take the pilot sooner.
  const run =
    CONNECTION_STALE_TIMEOUT_MS +
    HEARTBEAT_INTERVAL_MS +
    RECONNECT_DELAYS_MS.reduce(
      (total, delay) =>
        total + delay + CONNECTION_HANDSHAKE_TIMEOUT_MS + JOIN_COMPLETION_TIMEOUT_MS,
      0
    );
  expect(PILOT_HOLDER_MEMORY_MS).toBeGreaterThanOrEqual(run);
  // A longer claim only keeps other tabs out longer, so it stays within a second.
  expect(PILOT_HOLDER_MEMORY_MS - run).toBeLessThan(1000);
});
