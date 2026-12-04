/* @vitest-environment node */

import { afterEach, expect, test, vi } from 'vitest';
import {
  CONNECTION_ADMISSION_WINDOW_MS,
  connectionLimitsDisabled,
  createConnectionAdmission,
  GAMEPLAY_CONNECTIONS_PER_WINDOW,
  LOG_CONNECTIONS_PER_WINDOW,
  MAX_CONCURRENT_LOG_SOCKETS,
} from '../../../server/communication/connectionAdmission';

afterEach(() => {
  vi.useRealTimers();
});

test('production enables connection budgets and test or development runs leave them off', () => {
  // Pinned as literals so a derived budget cannot move both sides of its own
  // sizing assertion. Both are fleet-sized because the edge charges every pilot
  // to one bucket; the derivation is asserted in
  // a-full-server-rejoins-after-a-deploy-through-one-bucket.
  expect(LOG_CONNECTIONS_PER_WINDOW).toBe(300);
  expect(MAX_CONCURRENT_LOG_SOCKETS).toBe(100);
  expect(GAMEPLAY_CONNECTIONS_PER_WINDOW).toBe(600);
  expect(CONNECTION_ADMISSION_WINDOW_MS).toBe(60_000);
  expect(connectionLimitsDisabled({ nodeEnv: 'production' })).toBe(false);
  expect(connectionLimitsDisabled({ nodeEnv: 'test', vitest: 'true' })).toBe(true);
  expect(connectionLimitsDisabled({ nodeEnv: 'development' })).toBe(true);
  expect(connectionLimitsDisabled({ nodeEnv: 'production', processNodeEnv: 'test' })).toBe(true);
  expect(connectionLimitsDisabled({ nodeEnv: 'production', vitest: 'true' })).toBe(true);
});

test('a log-socket burst keeps its own budget, replenishes at the exact window boundary, and leaves gameplay joins open', () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const admission = createConnectionAdmission(false);

  for (let index = 0; index < LOG_CONNECTIONS_PER_WINDOW; index += 1) {
    expect(admission.admit('203.0.113.8', '/logs', Date.now()).accepted).toBe(true);
  }

  vi.advanceTimersByTime(400);
  const rejected = admission.admit('203.0.113.8', '/logs', Date.now());
  expect(rejected).toMatchObject({
    accepted: false,
    lane: 'logs',
    reason: 'rate-limit',
    firstRejection: true,
    count: LOG_CONNECTIONS_PER_WINDOW,
    limit: LOG_CONNECTIONS_PER_WINDOW,
  });

  vi.advanceTimersByTime(400);
  expect(admission.admit('203.0.113.8', '/logs', Date.now())).toMatchObject({
    accepted: false,
    lane: 'logs',
    reason: 'rate-limit',
    firstRejection: false,
  });
  expect(admission.admit('203.0.113.8', '/ws', Date.now())).toMatchObject({
    accepted: true,
    lane: 'gameplay',
  });

  // One millisecond before the sliding window expires, all 300 timestamps are still active.
  vi.setSystemTime(1_000_000 + CONNECTION_ADMISSION_WINDOW_MS - 1);
  expect(admission.admit('203.0.113.8', '/logs', Date.now()).accepted).toBe(false);

  // At the exact 60-second boundary, the oldest burst expires and replenishment opens again.
  vi.setSystemTime(1_000_000 + CONNECTION_ADMISSION_WINDOW_MS);
  expect(admission.admit('203.0.113.8', '/logs', Date.now())).toMatchObject({
    accepted: true,
    lane: 'logs',
    count: 1,
    limit: LOG_CONNECTIONS_PER_WINDOW,
  });
});

test('sustained log traffic below or at the per-minute limit never exhausts a lifetime counter', () => {
  vi.useFakeTimers();
  vi.setSystemTime(2_000_000);
  const admission = createConnectionAdmission(false);

  // One upgrade per second (60/min) for ten minutes = 600 upgrades, twice the 300 budget.
  for (let second = 0; second < 600; second += 1) {
    const decision = admission.admit('198.51.100.1', '/logs', Date.now());
    expect(decision.accepted).toBe(true);
    expect(decision.count).toBeLessThanOrEqual(60);
    vi.advanceTimersByTime(1_000);
  }

  // Steady traffic at the exact 300/min rate (every 200 ms) over three minutes = 900 upgrades.
  vi.advanceTimersByTime(CONNECTION_ADMISSION_WINDOW_MS);
  for (let tick = 0; tick < 900; tick += 1) {
    expect(admission.admit('198.51.100.1', '/logs', Date.now()).accepted).toBe(true);
    vi.advanceTimersByTime(200);
  }
});

test('the log sliding window blocks boundary double-bursts and resets fully after an idle window', () => {
  vi.useFakeTimers();
  vi.setSystemTime(3_000_000);
  const admission = createConnectionAdmission(false);

  // One upgrade at t=0 and 299 at t=59,999 fill the sliding window.
  expect(admission.admit('198.51.100.1', '/logs', Date.now()).accepted).toBe(true);
  vi.advanceTimersByTime(CONNECTION_ADMISSION_WINDOW_MS - 1);
  for (let i = 1; i < LOG_CONNECTIONS_PER_WINDOW; i += 1) {
    expect(admission.admit('198.51.100.1', '/logs', Date.now()).accepted).toBe(true);
  }

  // At t=60,000 only the single t=0 entry has expired; a second upgrade is refused.
  vi.advanceTimersByTime(1);
  expect(admission.admit('198.51.100.1', '/logs', Date.now()).accepted).toBe(true);
  expect(admission.admit('198.51.100.1', '/logs', Date.now())).toMatchObject({
    accepted: false,
    reason: 'rate-limit',
    firstRejection: true,
  });

  // After a full idle window, prune clears expired entries and the full 300-upgrade burst returns.
  vi.advanceTimersByTime(CONNECTION_ADMISSION_WINDOW_MS);
  admission.prune(Date.now());
  for (let i = 0; i < LOG_CONNECTIONS_PER_WINDOW; i += 1) {
    expect(admission.admit('198.51.100.1', '/logs', Date.now()).accepted).toBe(true);
  }
  // A fresh overload episode after the idle window warns once again.
  expect(admission.admit('198.51.100.1', '/logs', Date.now())).toMatchObject({
    accepted: false,
    reason: 'rate-limit',
    firstRejection: true,
  });
});

test('log admission is globally bounded across distinct peer addresses and concurrent sockets', () => {
  vi.useFakeTimers();
  vi.setSystemTime(4_000_000);
  const admission = createConnectionAdmission(false);

  // Distinct peer addresses share ONE global log upgrade window.
  for (let i = 0; i < LOG_CONNECTIONS_PER_WINDOW; i += 1) {
    const peer = `198.51.100.${i % 250}`;
    expect(admission.admit(peer, '/logs', Date.now()).accepted).toBe(true);
  }
  expect(admission.admit('203.0.113.99', '/logs', Date.now())).toMatchObject({
    accepted: false,
    lane: 'logs',
    reason: 'rate-limit',
    firstRejection: true,
    count: LOG_CONNECTIONS_PER_WINDOW,
    limit: LOG_CONNECTIONS_PER_WINDOW,
  });

  // Concurrent log socket cap rejects without spending rate-limit quota and leaves /ws open.
  vi.advanceTimersByTime(CONNECTION_ADMISSION_WINDOW_MS);
  expect(
    admission.admit('203.0.113.99', '/logs', Date.now(), MAX_CONCURRENT_LOG_SOCKETS)
  ).toMatchObject({
    accepted: false,
    lane: 'logs',
    reason: 'concurrency-limit',
    firstRejection: true,
    count: MAX_CONCURRENT_LOG_SOCKETS,
    limit: MAX_CONCURRENT_LOG_SOCKETS,
  });
  expect(
    admission.admit('203.0.113.99', '/logs', Date.now(), MAX_CONCURRENT_LOG_SOCKETS)
  ).toMatchObject({
    accepted: false,
    reason: 'concurrency-limit',
    firstRejection: false,
  });
  expect(admission.admit('203.0.113.99', '/ws', Date.now()).accepted).toBe(true);

  // Dropping below the concurrency cap admits immediately with the full untouched rate budget.
  expect(
    admission.admit('203.0.113.99', '/logs', Date.now(), MAX_CONCURRENT_LOG_SOCKETS - 1)
  ).toMatchObject({
    accepted: true,
    lane: 'logs',
    count: 1,
    limit: LOG_CONNECTIONS_PER_WINDOW,
  });
  expect(admission.diagnostics()).toEqual({
    logUpgradesRateLimited: 1,
    logUpgradesConcurrencyLimited: 2,
    gameplayUpgradesRateLimited: 0,
  });
});

test('gameplay joins and log sockets do not spend one shared connection budget', () => {
  const admission = createConnectionAdmission(false);
  const now = 5_000;
  for (let index = 0; index < GAMEPLAY_CONNECTIONS_PER_WINDOW; index += 1) {
    expect(admission.admit('203.0.113.9', '/ws', now).accepted).toBe(true);
  }
  expect(admission.admit('203.0.113.9', '/ws', now + 1)).toMatchObject({
    accepted: false,
    reason: 'rate-limit',
  });
  expect(admission.admit('203.0.113.9', '/logs', now + 1).accepted).toBe(true);
  expect(admission.admit('203.0.113.10', '/logs', now).accepted).toBe(true);
  expect(admission.diagnostics()).toEqual({
    logUpgradesRateLimited: 0,
    logUpgradesConcurrencyLimited: 0,
    gameplayUpgradesRateLimited: 1,
  });
});

test('disabled admission accepts a log storm and concurrency excess without touching the gameplay lane', () => {
  const admission = createConnectionAdmission(true);
  for (let index = 0; index < LOG_CONNECTIONS_PER_WINDOW + 10; index += 1) {
    expect(
      admission.admit('203.0.113.11', '/logs', index, MAX_CONCURRENT_LOG_SOCKETS + 5).accepted
    ).toBe(true);
  }
  expect(admission.admit('203.0.113.11', '/ws', 0).accepted).toBe(true);
});

test('invalid admission limits fail loudly', () => {
  expect(() => createConnectionAdmission(false, { windowMs: 0 })).toThrow(RangeError);
  expect(() => createConnectionAdmission(false, { logConnectionsPerWindow: -1 })).toThrow(
    RangeError
  );
  expect(() => createConnectionAdmission(false, { maxConcurrentLogSockets: 1.5 })).toThrow(
    RangeError
  );
  expect(() =>
    createConnectionAdmission(false, { gameplayConnectionsPerWindow: Number.NaN })
  ).toThrow(RangeError);
});

test('a backward clock step neither clears active log quota nor head-of-line locks replenishment', () => {
  const admission = createConnectionAdmission(false, {
    logConnectionsPerWindow: 3,
    windowMs: CONNECTION_ADMISSION_WINDOW_MS,
  });

  expect(admission.admit('198.51.100.1', '/logs', 1_000_000).accepted).toBe(true);

  // Clock steps backward 5 minutes: the existing entry stays active (no bypass)
  // and two more upgrades fill the 3-slot window.
  expect(admission.admit('198.51.100.1', '/logs', 700_000)).toMatchObject({
    accepted: true,
    count: 2,
  });
  expect(admission.admit('198.51.100.1', '/logs', 700_000)).toMatchObject({
    accepted: true,
    count: 3,
  });
  expect(admission.admit('198.51.100.1', '/logs', 759_999)).toMatchObject({
    accepted: false,
    reason: 'rate-limit',
    firstRejection: true,
    count: 3,
  });

  // Exactly 60 seconds after the backward step, all three re-anchored entries expire cleanly.
  expect(admission.admit('198.51.100.1', '/logs', 760_000)).toMatchObject({
    accepted: true,
    count: 1,
  });
});
