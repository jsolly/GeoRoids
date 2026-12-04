/* @vitest-environment node */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  CLIENT_LOG_LOSS_REPORT_MESSAGE,
  type ClientLogLossReportContext,
  clientLogLossReportContext,
  createLogRecord,
  LOG_LINE_MAX_BYTES,
  stringifyLogRecord,
} from '../../../shared/logRecords';
import type { DiagnosticLogRecord } from '../../../shared-types';

const state = vi.hoisted(() => ({
  writes: [] as string[],
  stalled: false,
  statSize: 0,
  rm: vi.fn(async () => undefined),
  rename: vi.fn(async () => undefined),
  appendError: null as Error | null,
}));
const serverLogging = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  emitExternal: vi.fn(),
}));
const CLIENT_LOG_ROTATED_PATTERN = /client\.log\.1$/u;
const CLIENT_LOG_PATTERN = /client\.log$/u;

vi.mock('../../../setup/serverLogger', () => ({
  logger: { error: serverLogging.error, warn: serverLogging.warn },
  emitExternalLogRecord: serverLogging.emitExternal,
}));

vi.mock('node:fs', () => ({
  promises: {
    mkdir: vi.fn(async () => undefined),
    stat: vi.fn(async () => ({ size: state.statSize })),
    appendFile: vi.fn(async (_path: string, value: string) => {
      state.writes.push(value);
      if (state.appendError) {
        throw state.appendError;
      }
      if (state.stalled) {
        await new Promise(() => undefined);
      }
    }),
    rm: state.rm,
    rename: state.rename,
  },
}));

beforeEach(() => {
  vi.resetModules();
  state.writes = [];
  state.stalled = false;
  state.statSize = 0;
  state.rm.mockClear();
  state.rename.mockClear();
  state.appendError = null;
  serverLogging.error.mockClear();
  serverLogging.warn.mockClear();
  serverLogging.emitExternal.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

function payload(message: string, level: DiagnosticLogRecord['level'] = 'info') {
  return {
    level,
    sessionId: 'page-session',
    line: stringifyLogRecord(
      createLogRecord({
        timestamp: '2026-01-01T00:00:00.000Z',
        source: 'client',
        level,
        releaseId: 'client-release',
        message,
      })
    ),
  };
}

function clientFrame(data: unknown): string {
  return JSON.stringify({ type: 'clientLog', data });
}

test('forwarded client records redact secrets and use the envelope session for correlation', async () => {
  const { ClientLogger } = await import('../../../server/services/ClientLogger');
  const line = JSON.stringify({
    version: 1,
    timestamp: '2026-01-01T00:00:00.000Z',
    source: 'client',
    level: 'warn',
    releaseId: 'client-release',
    sessionId: 'record-session',
    message: 'first\r\nforged\u001b[31m token=private-token',
    context: { authorization: 'private-credential', pageUrl: 'https://example.test/play?secret' },
  });
  expect(
    ClientLogger.logClientFrame(
      clientFrame({
        level: 'warn',
        line,
        sessionId: 'session\nforged',
        userAgent: 'browser\nforged',
        pageUrl: 'https://example.test/status?token=private-token#fragment',
      }),
      {}
    )
  ).toBe('accepted');
  expect(await ClientLogger.flushPending()).toBe(true);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).not.toContain('\r');
  expect(state.writes[0]?.match(/\n/gu)).toHaveLength(1);
  expect(JSON.parse(state.writes[0] ?? '')).toMatchObject({
    source: 'client',
    level: 'warn',
    message: 'first  forged [31m token=[redacted]',
    sessionId: 'session forged',
    context: {
      authorization: '[redacted]',
      userAgent: 'browser forged',
      pageUrl: 'https://example.test/status',
    },
    receivedAt: expect.any(String),
    receiverReleaseId: expect.any(String),
  });
  expect(state.writes[0]).not.toContain('private-token');
  expect(state.writes[0]).not.toContain('private-credential');
  expect(state.writes[0]).not.toContain('record-session');
});

test('client ingress rejects plaintext, malformed records, level mismatches and oversized lines', async () => {
  const { ClientLogger } = await import('../../../server/services/ClientLogger');
  const valid = payload('bounded record');
  for (const invalid of [
    { level: 'info', message: 'plaintext' },
    { ...valid, message: 'extra plaintext alternative' },
    { ...valid, level: 'INFO' },
    { ...valid, level: 'TRACE' },
    { ...valid, level: 'warn' },
    { ...valid, arbitrary: true },
    { ...valid, sessionId: 'x'.repeat(129) },
    { ...valid, userAgent: 'x'.repeat(513) },
    { ...valid, pageUrl: 'x'.repeat(2049) },
    { ...valid, line: 'plaintext' },
    { ...valid, line: '{broken' },
    { ...valid, line: valid.line.replace('client', 'server') },
    { ...valid, line: valid.line.replace('2026-01-01T00:00:00.000Z', 'not a date') },
    { ...valid, line: 'x'.repeat(LOG_LINE_MAX_BYTES + 1) },
    { ...valid, line: JSON.stringify({ ...JSON.parse(valid.line), message: '😀'.repeat(2100) }) },
  ]) {
    expect(ClientLogger.logClientFrame(clientFrame(invalid), {})).toBe('invalid');
  }
  expect(state.writes).toHaveLength(0);
  expect(ClientLogger.getDiagnostics()).toMatchObject({ accepted: 0, invalid: 15 });
});

test('a rejected client-log append makes the completed flush fail', async () => {
  state.appendError = new Error('client disk unavailable');
  const { ClientLogger } = await import('../../../server/services/ClientLogger');
  expect(ClientLogger.logClientFrame(clientFrame(payload('persist me', 'error')), {})).toBe(
    'accepted'
  );
  await expect(ClientLogger.flushPending()).resolves.toBe(false);
  expect(serverLogging.error).toHaveBeenCalledExactlyOnceWith(
    'LOGGING',
    'Failed to write forwarded client log',
    { error: state.appendError }
  );
  expect(ClientLogger.getDiagnostics()).toMatchObject({
    writeErrors: 1,
    writeFailedRecords: 1,
    queueFullRecords: 0,
    lastWriteErrorAt: expect.any(String),
  });
});

test('a flush deadline records an actionable failure before returning false', async () => {
  vi.useFakeTimers();
  state.stalled = true;
  const { ClientLogger } = await import('../../../server/services/ClientLogger');
  expect(ClientLogger.logClientFrame(clientFrame(payload('stalled write', 'error')), {})).toBe(
    'accepted'
  );

  const flushing = ClientLogger.flushPending(50);
  await vi.advanceTimersByTimeAsync(49);
  expect(ClientLogger.getDiagnostics().writeErrors).toBe(0);
  await vi.advanceTimersByTimeAsync(1);
  await expect(flushing).resolves.toBe(false);
  expect(ClientLogger.getDiagnostics()).toMatchObject({
    writeErrors: 1,
    writeFailedRecords: 0,
    lastWriteErrorAt: expect.any(String),
  });
  expect(serverLogging.error).toHaveBeenCalledWith(
    'LOGGING',
    'Failed to write forwarded client log',
    {
      error: expect.objectContaining({
        message: 'Forwarded client log flush timed out after 50 ms',
      }),
    }
  );
});

test('the client log rotates before a write would exceed its disk bound', async () => {
  state.statSize = 10 * 1024 * 1024;
  const { ClientLogger } = await import('../../../server/services/ClientLogger');

  expect(ClientLogger.logClientFrame(clientFrame(payload('after rotation')), {})).toBe('accepted');
  expect(await ClientLogger.flushPending()).toBe(true);
  expect(state.rm).toHaveBeenCalledWith(expect.stringMatching(CLIENT_LOG_ROTATED_PATTERN), {
    force: true,
  });
  expect(state.rename).toHaveBeenCalledWith(
    expect.stringMatching(CLIENT_LOG_PATTERN),
    expect.stringMatching(CLIENT_LOG_ROTATED_PATTERN)
  );
  expect(state.writes).toHaveLength(1);
});

test('a browser loss report adds only its bounded deltas to the browser-reported counters', async () => {
  const { ClientLogger } = await import('../../../server/services/ClientLogger');
  const report = (context: Record<string, unknown>) =>
    clientFrame({
      level: 'error',
      sessionId: 'page-session',
      line: JSON.stringify({
        version: 1,
        timestamp: new Date().toISOString(),
        source: 'client',
        level: 'error',
        releaseId: 'client-release',
        category: 'STATE',
        message: CLIENT_LOG_LOSS_REPORT_MESSAGE,
        context,
      }),
    });

  expect(
    ClientLogger.logClientFrame(
      report(
        clientLogLossReportContext(
          { lostLocally: 9, unsentAtClose: 3, handedToSocket: 40 },
          { lostLocally: 4, unsentAtClose: 3 }
        )
      ),
      {}
    )
  ).toBe('accepted');
  expect(ClientLogger.getDiagnostics()).toMatchObject({
    clientReportedLostLocally: 4,
    clientReportedUnsentAtClose: 3,
  });

  // A delta above the one-report cap of 1,000,000, below one or missing adds nothing.
  expect(
    ClientLogger.logClientFrame(
      report(
        clientLogLossReportContext(
          { lostLocally: 2_000_000, unsentAtClose: 0, handedToSocket: 0 },
          { lostLocally: 1_000_001, unsentAtClose: -2 }
        )
      ),
      {}
    )
  ).toBe('accepted');
  expect(
    ClientLogger.logClientFrame(
      report({ unsentAtCloseSinceLastReport: 2 } satisfies Partial<ClientLogLossReportContext>),
      {}
    )
  ).toBe('accepted');
  expect(ClientLogger.getDiagnostics()).toMatchObject({
    clientReportedLostLocally: 4,
    clientReportedUnsentAtClose: 5,
  });
  expect(await ClientLogger.flushPending()).toBe(true);
});

function receiverLossErrors(reason: string): unknown[][] {
  return serverLogging.error.mock.calls.filter(
    ([category, message, context]) =>
      category === 'LOGGING' &&
      message === 'Forwarded client log records lost at the receiver' &&
      (context as { reason?: unknown } | undefined)?.reason === reason
  );
}

test('records arriving while client.log writes stall are dropped as queue-full and reported once per window', async () => {
  state.stalled = true;
  const { createClientLogger } = await import('../../../server/services/ClientLogger');
  let now = 7_000_000;
  const ingress = createClientLogger({ now: () => now });
  const largeFrame = clientFrame(payload(`slow disk evidence ${'x'.repeat(2000)}`, 'info'));

  // The first append never settles, so every later record waits in the 256 KiB file queue.
  const outcomes: string[] = [];
  for (let index = 0; index < 150; index += 1) {
    outcomes.push(ingress.logClientFrame(largeFrame, {}));
  }
  const accepted = outcomes.filter((outcome) => outcome === 'accepted').length;
  expect(accepted).toBeGreaterThan(100);
  expect(accepted).toBeLessThan(150);
  expect(outcomes.slice(accepted)).toEqual(Array(150 - accepted).fill('queue-full'));
  expect(ingress.getDiagnostics()).toMatchObject({
    accepted,
    queueFullRecords: 150 - accepted,
    writeFailedRecords: 0,
    rateLimited: 0,
  });
  expect(ingress.getDiagnostics().queuedBytes).toBeLessThanOrEqual(256 * 1024);
  expect(receiverLossErrors('queue-full')).toHaveLength(1);
  expect(receiverLossErrors('queue-full')[0]?.[2]).toMatchObject({
    queueFullRecords: 1,
  });

  now += 60_000;
  expect(ingress.logClientFrame(largeFrame, {})).toBe('queue-full');
  expect(ingress.getDiagnostics().queueFullRecords).toBe(151 - accepted);
  expect(receiverLossErrors('queue-full')).toHaveLength(2);
});

test('valid records retain per-source message and byte quotas with a fresh minute window', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  const { ClientLogger } = await import('../../../server/services/ClientLogger');
  const source = {};
  const smallFrame = clientFrame(payload('small record'));
  for (let index = 0; index < 120; index++) {
    expect(ClientLogger.logClientFrame(smallFrame, source)).toBe('accepted');
  }
  expect(ClientLogger.logClientFrame(smallFrame, source)).toBe('rate-limited');
  expect(ClientLogger.logClientFrame(smallFrame, {})).toBe('accepted');
  vi.setSystemTime(new Date('2026-01-01T00:01:00.000Z'));
  expect(ClientLogger.logClientFrame(smallFrame, source)).toBe('accepted');

  const byteSource = {};
  const small = payload('small record');
  const largeFrame = clientFrame({
    ...small,
    line: JSON.stringify({ ...JSON.parse(small.line), context: { padding: 'x'.repeat(7000) } }),
  });
  const allowance = Math.floor((256 * 1024) / Buffer.byteLength(largeFrame, 'utf8'));
  expect(allowance).toBeLessThan(120);
  for (let index = 0; index < allowance; index++) {
    expect(ClientLogger.logClientFrame(largeFrame, byteSource)).toBe('accepted');
  }
  expect(ClientLogger.logClientFrame(largeFrame, byteSource)).toBe('rate-limited');
  expect(ClientLogger.getDiagnostics().rateLimited).toBe(2);
  expect(ClientLogger.getDiagnostics().aggregateRateLimited).toBe(0);
  // The two closures fall a full window apart, so each reports its loss as an error.
  expect(receiverLossErrors('socket-rate-limit')).toHaveLength(2);
  expect(receiverLossErrors('aggregate-rate-limit')).toHaveLength(0);
  expect(serverLogging.warn).not.toHaveBeenCalled();
  expect(await ClientLogger.flushPending()).toBe(true);
});

test('aggregate client-log limits are sized against client.log retention and reject invalid options', async () => {
  const {
    CLIENT_LOG_AGGREGATE_BYTES_PER_WINDOW,
    CLIENT_LOG_AGGREGATE_MESSAGES_PER_WINDOW,
    CLIENT_LOG_BYTES_PER_SOCKET_PER_WINDOW,
    CLIENT_LOG_MESSAGES_PER_SOCKET_PER_WINDOW,
    CLIENT_LOG_QUOTA_WINDOW_MS,
    createClientLogger,
  } = await import('../../../server/services/ClientLogger');
  const { LOG_FILE_MAX_BYTES, LOG_FILE_RETENTION_SEGMENTS } = await import(
    '../../../setup/rotatingLogFile'
  );

  expect(CLIENT_LOG_QUOTA_WINDOW_MS).toBe(60_000);
  expect(CLIENT_LOG_MESSAGES_PER_SOCKET_PER_WINDOW).toBe(120);
  expect(CLIENT_LOG_BYTES_PER_SOCKET_PER_WINDOW).toBe(256 * 1024);
  expect(CLIENT_LOG_AGGREGATE_MESSAGES_PER_WINDOW).toBe(600);
  expect(CLIENT_LOG_AGGREGATE_BYTES_PER_WINDOW).toBe(1024 * 1024);
  expect(LOG_FILE_MAX_BYTES).toBe(10 * 1024 * 1024);
  expect(LOG_FILE_RETENTION_SEGMENTS).toBe(2);
  // At max sustained saturation (1 MiB/min), a 10 MiB active segment takes at least 10 minutes
  // to fill and the two-segment envelope retains at least 10–20 minutes of evidence.
  expect(LOG_FILE_MAX_BYTES / CLIENT_LOG_AGGREGATE_BYTES_PER_WINDOW).toBeGreaterThanOrEqual(10);
  expect(
    (LOG_FILE_MAX_BYTES * LOG_FILE_RETENTION_SEGMENTS) / CLIENT_LOG_AGGREGATE_BYTES_PER_WINDOW
  ).toBeGreaterThanOrEqual(20);

  expect(() => createClientLogger({ windowMs: 0 })).toThrow(RangeError);
  expect(() => createClientLogger({ perSocketMessagesPerWindow: -1 })).toThrow(RangeError);
  expect(() => createClientLogger({ perSocketBytesPerWindow: 1.5 })).toThrow(RangeError);
  expect(() => createClientLogger({ aggregateMessagesPerWindow: 0 })).toThrow(RangeError);
  expect(() => createClientLogger({ aggregateBytesPerWindow: Number.NaN })).toThrow(RangeError);
});

test('opening fresh sockets cannot reset the aggregate message budget or trigger double-bursts', async () => {
  const {
    CLIENT_LOG_AGGREGATE_MESSAGES_PER_WINDOW,
    CLIENT_LOG_QUOTA_WINDOW_MS,
    createClientLogger,
  } = await import('../../../server/services/ClientLogger');
  const now = 1_000_000;
  const ingress = createClientLogger({ now: () => now });
  const smallFrame = clientFrame(payload('fleet warning', 'warn'));

  // Ten distinct sockets each stay well inside the 120/min per-socket quota yet fill the 600/min aggregate cap.
  for (let socketIndex = 0; socketIndex < 10; socketIndex += 1) {
    const source = {};
    for (let messageIndex = 0; messageIndex < 60; messageIndex += 1) {
      expect(ingress.logClientFrame(smallFrame, source)).toBe('accepted');
    }
  }
  expect(ingress.getDiagnostics().accepted).toBe(CLIENT_LOG_AGGREGATE_MESSAGES_PER_WINDOW);
  expect(serverLogging.error).not.toHaveBeenCalled();

  // Opening brand-new sockets cannot bypass the aggregate budget, and warnings are bounded once per window.
  expect(ingress.logClientFrame(smallFrame, {})).toBe('rate-limited');
  expect(ingress.logClientFrame(smallFrame, {})).toBe('rate-limited');
  expect(ingress.getDiagnostics()).toMatchObject({
    accepted: CLIENT_LOG_AGGREGATE_MESSAGES_PER_WINDOW,
    rateLimited: 2,
    aggregateRateLimited: 2,
  });
  expect(serverLogging.error).toHaveBeenCalledExactlyOnceWith(
    'LOGGING',
    'Forwarded client log records lost at the receiver',
    expect.objectContaining({
      reason: 'aggregate-rate-limit',
      rateLimited: 1,
      aggregateRateLimited: 1,
      aggregateMessagesLimit: CLIENT_LOG_AGGREGATE_MESSAGES_PER_WINDOW,
    })
  );

  // Sliding window blocks boundary double-bursts on a smaller budget.
  let slidingNow = 2_000_000;
  const sliding = createClientLogger({
    windowMs: CLIENT_LOG_QUOTA_WINDOW_MS,
    aggregateMessagesPerWindow: 4,
    now: () => slidingNow,
  });
  expect(sliding.logClientFrame(smallFrame, {})).toBe('accepted');
  slidingNow += CLIENT_LOG_QUOTA_WINDOW_MS - 1;
  expect(sliding.logClientFrame(smallFrame, {})).toBe('accepted');
  expect(sliding.logClientFrame(smallFrame, {})).toBe('accepted');
  expect(sliding.logClientFrame(smallFrame, {})).toBe('accepted');
  expect(sliding.logClientFrame(smallFrame, {})).toBe('rate-limited');

  // At t=60,000 only the single t=0 entry expires; a second fresh socket is still refused.
  slidingNow += 1;
  expect(sliding.logClientFrame(smallFrame, {})).toBe('accepted');
  expect(sliding.logClientFrame(smallFrame, {})).toBe('rate-limited');

  // Once the remaining t=59,999 entries expire, fresh capacity replenishes.
  slidingNow += CLIENT_LOG_QUOTA_WINDOW_MS - 1;
  expect(sliding.logClientFrame(smallFrame, {})).toBe('accepted');
  expect(await ingress.flushPending()).toBe(true);
  expect(await sliding.flushPending()).toBe(true);
});

test('fresh sockets share the aggregate byte budget across raw frame bytes, written expansion, and sliding eviction', async () => {
  const { CLIENT_LOG_AGGREGATE_BYTES_PER_WINDOW, CLIENT_LOG_QUOTA_WINDOW_MS, createClientLogger } =
    await import('../../../server/services/ClientLogger');
  const now = 3_000_000;
  const ingress = createClientLogger({ now: () => now });
  const base = payload('large diagnostic', 'warn');
  const largeFrame = clientFrame({
    ...base,
    line: JSON.stringify({ ...JSON.parse(base.line), context: { padding: 'x'.repeat(7000) } }),
  });

  // Send 20 records per distinct socket (well under per-socket 256 KiB) until aggregate 1 MiB caps out.
  let acceptedCount = 0;
  let rejected = false;
  for (let socketIndex = 0; socketIndex < 15 && !rejected; socketIndex += 1) {
    const source = {};
    for (let messageIndex = 0; messageIndex < 20; messageIndex += 1) {
      const outcome = ingress.logClientFrame(largeFrame, source);
      if (outcome === 'rate-limited') {
        rejected = true;
        break;
      }
      expect(outcome).toBe('accepted');
      acceptedCount += 1;
    }
  }
  expect(rejected).toBe(true);
  expect(acceptedCount).toBeGreaterThan(100);
  expect(acceptedCount).toBeLessThan(200);
  expect(ingress.getDiagnostics().aggregateRateLimited).toBe(1);
  expect(await ingress.flushPending()).toBe(true);
  const totalWrittenBytes = state.writes.reduce(
    (sum, line) => sum + Buffer.byteLength(line, 'utf8'),
    0
  );
  expect(totalWrittenBytes).toBeLessThanOrEqual(CLIENT_LOG_AGGREGATE_BYTES_PER_WINDOW);

  // Raw frame bytes (including multibyte UTF-8 outer wrapper padding) count before JSON.parse,
  // and expired byte charges release cleanly across the sliding window without losing unexpired bytes.
  let frameNow = 4_000_000;
  const smallPayload = payload('compact', 'warn');
  const rawFrame = Buffer.from(
    JSON.stringify({ type: 'clientLog', pad: '😀'.repeat(100), data: smallPayload }),
    'utf8'
  );
  const frameIngress = createClientLogger({
    windowMs: CLIENT_LOG_QUOTA_WINDOW_MS,
    aggregateMessagesPerWindow: 20,
    aggregateBytesPerWindow: rawFrame.byteLength * 2,
    now: () => frameNow,
  });
  // Admit one frame at t=0 and one at t=30s to saturate the 2-frame byte budget.
  expect(frameIngress.logClientFrame(rawFrame, {})).toBe('accepted');
  frameNow += CLIENT_LOG_QUOTA_WINDOW_MS / 2;
  expect(frameIngress.logClientFrame(rawFrame, {})).toBe('accepted');
  // Budget is now full: even a malformed frame on a fresh socket is rejected BEFORE JSON.parse.
  const invalidBefore = frameIngress.getDiagnostics().invalid;
  expect(frameIngress.logClientFrame(Buffer.from('{broken', 'utf8'), {})).toBe('rate-limited');
  expect(frameIngress.getDiagnostics().invalid).toBe(invalidBefore);
  expect(frameIngress.getDiagnostics().aggregateRateLimited).toBe(1);

  // One ms before t=60s, neither byte charge has expired.
  frameNow += CLIENT_LOG_QUOTA_WINDOW_MS / 2 - 1;
  expect(frameIngress.logClientFrame(rawFrame, {})).toBe('rate-limited');

  // At t=60s, the t=0 byte charge expires (freeing room for one frame), while t=30s remains active.
  frameNow += 1;
  expect(frameIngress.logClientFrame(rawFrame, {})).toBe('accepted');
  expect(frameIngress.logClientFrame(rawFrame, {})).toBe('rate-limited');

  // At t=90s, the t=30s byte charge expires too, freeing room for another frame.
  frameNow += CLIENT_LOG_QUOTA_WINDOW_MS / 2;
  expect(frameIngress.logClientFrame(rawFrame, {})).toBe('accepted');

  // If raw frame fits but server enrichment/redaction expands written output past the aggregate
  // byte budget, reject cleanly without emitting to stdout or enqueueing a disk write.
  const expandingFrame = clientFrame({
    level: 'warn',
    sessionId: 's',
    line: JSON.stringify({
      version: 1,
      timestamp: '2026-01-01T00:00:00.000Z',
      source: 'client',
      level: 'warn',
      releaseId: 'r',
      message: 'token=a '.repeat(20).trim(),
    }),
  });
  const expandingRawBytes = Buffer.byteLength(expandingFrame, 'utf8');
  const tightIngress = createClientLogger({
    aggregateMessagesPerWindow: 10,
    aggregateBytesPerWindow: expandingRawBytes + 1,
    now: () => frameNow,
  });
  serverLogging.emitExternal.mockClear();
  const writesBefore = state.writes.length;
  expect(tightIngress.logClientFrame(expandingFrame, {})).toBe('rate-limited');
  expect(tightIngress.getDiagnostics()).toMatchObject({
    accepted: 0,
    rateLimited: 1,
    aggregateRateLimited: 1,
  });
  expect(serverLogging.emitExternal).not.toHaveBeenCalled();
  expect(await tightIngress.flushPending()).toBe(true);
  expect(state.writes.length).toBe(writesBefore);
  expect(await frameIngress.flushPending()).toBe(true);
});

test('a per-socket rejection leaves the aggregate budget intact and a backward clock step cannot bypass or lock it', async () => {
  const { CLIENT_LOG_QUOTA_WINDOW_MS, createClientLogger } = await import(
    '../../../server/services/ClientLogger'
  );
  let now = 5_000_000;
  const ingress = createClientLogger({
    windowMs: CLIENT_LOG_QUOTA_WINDOW_MS,
    perSocketMessagesPerWindow: 2,
    aggregateMessagesPerWindow: 3,
    now: () => now,
  });
  const smallFrame = clientFrame(payload('steady record', 'info'));
  const noisySocket = {};

  expect(ingress.logClientFrame(smallFrame, noisySocket)).toBe('accepted');
  expect(ingress.logClientFrame(smallFrame, noisySocket)).toBe('accepted');
  // Third frame on the same socket trips the per-socket quota, not the aggregate budget.
  expect(ingress.logClientFrame(smallFrame, noisySocket)).toBe('rate-limited');
  expect(ingress.getDiagnostics()).toMatchObject({
    accepted: 2,
    rateLimited: 1,
    aggregateRateLimited: 0,
  });
  expect(receiverLossErrors('socket-rate-limit')).toHaveLength(1);
  expect(receiverLossErrors('aggregate-rate-limit')).toHaveLength(0);

  // A fresh socket can still use the remaining 1 aggregate slot.
  expect(ingress.logClientFrame(smallFrame, {})).toBe('accepted');
  expect(ingress.logClientFrame(smallFrame, {})).toBe('rate-limited');
  expect(ingress.getDiagnostics().aggregateRateLimited).toBe(1);

  // Clock steps backward 5 minutes: active quota stays enforced (no bypass).
  now -= 300_000;
  expect(ingress.logClientFrame(smallFrame, {})).toBe('rate-limited');

  // After one full 60-second window of real elapsed time from the backward point, capacity returns.
  now += CLIENT_LOG_QUOTA_WINDOW_MS;
  expect(ingress.logClientFrame(smallFrame, {})).toBe('accepted');
  expect(await ingress.flushPending()).toBe(true);
});

test('invalid frames over /logs still preserve the client-source trust boundary and spend aggregate budget', async () => {
  const { createClientLogger } = await import('../../../server/services/ClientLogger');
  const ingress = createClientLogger({
    aggregateMessagesPerWindow: 2,
    now: () => 6_000_000,
  });
  const forgedServerLine = payload('forged', 'warn').line.replace('"client"', '"server"');
  const forgedFrame = JSON.stringify({
    type: 'clientLog',
    data: { level: 'warn', sessionId: 'forged-session', line: forgedServerLine },
  });

  expect(ingress.logClientFrame('{broken', {})).toBe('malformed');
  expect(ingress.logClientFrame(forgedFrame, {})).toBe('invalid');
  // The two invalid frames exhausted the aggregate message budget; a third frame is rate-limited before parse.
  expect(ingress.logClientFrame('{broken', {})).toBe('rate-limited');
  expect(ingress.getDiagnostics()).toMatchObject({
    accepted: 0,
    invalid: 2,
    rateLimited: 1,
    aggregateRateLimited: 1,
  });
});
