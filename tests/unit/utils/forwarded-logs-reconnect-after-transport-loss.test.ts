import { afterEach, expect, test, vi } from 'vitest';
import {
  CLIENT_LOG_LOSS_REPORT_MESSAGE,
  type ClientLogLossReportContext,
  createLogRecord,
  LOG_LINE_MAX_BYTES,
  readClientLogLossReport,
  stringifyLogRecord,
} from '../../../shared/logRecords';

vi.mock('../../../src/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/constants')>();
  return {
    ...actual,
    LOGGING: { ...actual.LOGGING, WRITE_TO_CONSOLE: false, FORWARD_TO_SERVER: true },
  };
});

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  bufferedAmount = 0;
  sent: string[] = [];
  /** While set, sent frames stay in `bufferedAmount`, as on a stalled network. */
  stalled = false;
  failNextSend = false;
  failClose = false;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(message: string): void {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error('send failed');
    }
    this.sent.push(message);
    if (this.stalled) {
      this.bufferedAmount += new TextEncoder().encode(message).byteLength;
    }
  }

  /** As in a browser, `close()` only starts closing; `close` arrives later, from `finishClosing`. */
  close(): void {
    if (this.failClose) {
      throw new Error('close failed');
    }
    if (this.readyState === FakeWebSocket.CONNECTING || this.readyState === FakeWebSocket.OPEN) {
      this.readyState = FakeWebSocket.CLOSING;
    }
  }

  /**
   * Ends the connection and delivers `close`, as the browser does once a closing
   * handshake completes or the connection drops. `bufferedAmount` keeps
   * whatever was never transmitted.
   */
  finishClosing(code = 1006, reason = ''): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason });
  }
}

const originalGlobalWebSocket = globalThis.WebSocket;
const originalWindowWebSocket = window.WebSocket;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: originalGlobalWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: originalWindowWebSocket,
  });
});

test('an idle log socket stays down after it closes', async () => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });

  const { startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );

  try {
    startClientLogForwarder();
    expect(FakeWebSocket.instances).toHaveLength(1);

    FakeWebSocket.instances[0]?.finishClosing();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  } finally {
    stopClientLogForwarder();
  }
});

test('a queued warning waits out a five-second gap instead of opening another log socket', async () => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });

  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );

  try {
    startClientLogForwarder();
    const first = FakeWebSocket.instances[0];
    if (!first) {
      throw new Error('Expected first log socket');
    }
    first.readyState = FakeWebSocket.CLOSING;
    forwardLogToServer(
      '{"version":1,"timestamp":"2026-01-01T00:00:00.000Z","source":"client","level":"warn","releaseId":"test","message":"kept across the gap"}'
    );
    expect(FakeWebSocket.instances).toHaveLength(1);

    first.readyState = FakeWebSocket.CLOSED;
    first.onclose?.({ code: 1006, reason: 'lost' });
    forwardLogToServer(
      '{"version":1,"timestamp":"2026-01-01T00:00:00.000Z","source":"client","level":"error","releaseId":"test","message":"second while down"}'
    );
    await vi.advanceTimersByTimeAsync(400);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4599);
    expect(FakeWebSocket.instances).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
    const replacement = FakeWebSocket.instances[1];
    if (!replacement) {
      throw new Error('Expected replacement log socket');
    }
    replacement.readyState = FakeWebSocket.OPEN;
    replacement.onopen?.();
    expect(replacement.sent.some((message) => message.includes('kept across the gap'))).toBe(true);
    expect(replacement.sent.some((message) => message.includes('second while down'))).toBe(true);

    replacement.readyState = FakeWebSocket.CLOSED;
    replacement.onclose?.({ code: 1006, reason: 'lost again' });
    forwardLogToServer(
      '{"version":1,"timestamp":"2026-01-01T00:00:00.000Z","source":"client","level":"warn","releaseId":"test","message":"third after the replacement died"}'
    );
    await vi.advanceTimersByTimeAsync(4999);
    expect(FakeWebSocket.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.instances).toHaveLength(3);
  } finally {
    stopClientLogForwarder();
  }
});

test('a log socket that is still closing does not open another after the gap', async () => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });

  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );

  try {
    startClientLogForwarder();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    const first = FakeWebSocket.instances[0];
    if (!first) {
      throw new Error('Expected first log socket');
    }
    first.readyState = FakeWebSocket.CLOSING;
    forwardLogToServer(
      '{"version":1,"timestamp":"2026-01-01T00:00:00.000Z","source":"client","level":"warn","releaseId":"test","message":"held while closing"}'
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.instances).toHaveLength(1);

    first.readyState = FakeWebSocket.CLOSED;
    first.onclose?.({ code: 1006, reason: 'finished closing' });
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.instances).toHaveLength(2);
  } finally {
    stopClientLogForwarder();
  }
});

test('stopping before a log socket opens permits a fresh start', async () => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  const { startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    expect(FakeWebSocket.instances).toHaveLength(1);
    stopClientLogForwarder();
    startClientLogForwarder();
    expect(FakeWebSocket.instances).toHaveLength(2);
  } finally {
    stopClientLogForwarder();
  }
});

test.each([false, true])(
  'an error-only socket failure reports once and preserves queued records when close throws: %s',
  async (closeThrows) => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
      '../../../src/utils/logForwarder'
    );
    try {
      startClientLogForwarder();
      const first = FakeWebSocket.instances[0];
      if (!first) {
        throw new Error('Expected first log socket');
      }
      first.readyState = FakeWebSocket.OPEN;
      first.onopen?.();
      first.readyState = FakeWebSocket.CONNECTING;
      first.failClose = closeThrows;
      forwardLogToServer(
        stringifyLogRecord(
          createLogRecord({
            timestamp: new Date().toISOString(),
            source: 'client',
            level: 'warn',
            releaseId: 'test',
            message: 'queued before socket error',
          })
        )
      );
      first.onerror?.(new Event('error'));
      expect(failure).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('socket error; retaining queued records'),
        {}
      );
      await vi.advanceTimersByTimeAsync(5000);
      const replacement = FakeWebSocket.instances[1];
      if (!replacement) {
        throw new Error('Expected replacement log socket');
      }
      replacement.readyState = FakeWebSocket.OPEN;
      replacement.onopen?.();
      expect(replacement.sent).toHaveLength(1);
      expect(replacement.sent[0]).toContain('queued before socket error');
      replacement.failClose = true;
      stopClientLogForwarder();
      expect(failure).toHaveBeenLastCalledWith(
        expect.stringContaining('Failed to close log transport during stop'),
        { error: 'close failed' }
      );
      await vi.advanceTimersByTimeAsync(15_000);
      expect(FakeWebSocket.instances).toHaveLength(2);
    } finally {
      stopClientLogForwarder();
      failure.mockRestore();
      vi.unstubAllGlobals();
    }
  }
);

test('a synchronous send failure retains the record for the reconnected socket', async () => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    const first = FakeWebSocket.instances[0];
    if (!first) {
      throw new Error('Expected first log socket');
    }
    first.readyState = FakeWebSocket.OPEN;
    first.onopen?.();
    first.failNextSend = true;
    forwardLogToServer(
      '{"version":1,"timestamp":"2026-01-01T00:00:00.000Z","source":"client","level":"warn","releaseId":"test","message":"retained"}'
    );
    await vi.advanceTimersByTimeAsync(5000);
    const second = FakeWebSocket.instances[1];
    if (!second) {
      throw new Error('Expected replacement log socket');
    }
    second.readyState = FakeWebSocket.OPEN;
    second.onopen?.();
    expect(second.sent).toHaveLength(1);
    expect(second.sent[0]).toContain('retained');
    expect(failure).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledWith(
      expect.stringContaining('Failed to send client log'),
      expect.any(Object)
    );
  } finally {
    stopClientLogForwarder();
    failure.mockRestore();
  }
});

test('a stalled handshake reconnects and delivers the original queued record', async () => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    forwardLogToServer(
      '{"version":1,"timestamp":"2026-01-01T00:00:00.000Z","source":"client","level":"warn","releaseId":"test","message":"queued during handshake"}'
    );
    await vi.advanceTimersByTimeAsync(15_000);
    const replacement = FakeWebSocket.instances[1];
    if (!replacement) {
      throw new Error('Expected replacement log socket');
    }
    replacement.readyState = FakeWebSocket.OPEN;
    replacement.onopen?.();
    expect(replacement.sent).toHaveLength(1);
    expect(replacement.sent[0]).toContain('queued during handshake');
    expect(failure).toHaveBeenCalledWith(
      expect.stringContaining('handshake timed out'),
      expect.any(Object)
    );
  } finally {
    stopClientLogForwarder();
    failure.mockRestore();
  }
});

test('browser queue overflow is bounded and reported before retained records', async () => {
  vi.stubEnv('VITE_COMMIT_SHA', 'abc123def456abc123def456abc123def456abc1');
  vi.stubEnv('VITE_COMMIT_HASH', 'retired-label');
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    const socket = FakeWebSocket.instances[0];
    if (!socket) {
      throw new Error('Expected log socket');
    }
    for (let index = 0; index < 200; index++) {
      forwardLogToServer(
        JSON.stringify({
          version: 1,
          timestamp: new Date().toISOString(),
          source: 'client',
          level: 'warn',
          releaseId: 'test',
          message: `${index}:${'x'.repeat(2000)}`,
        })
      );
    }
    socket.readyState = FakeWebSocket.OPEN;
    socket.onopen?.();

    const firstWireMessage = JSON.parse(socket.sent[0] ?? '{}');
    const lossRecord = JSON.parse(firstWireMessage.data?.line ?? '{}');
    expect(lossRecord).toMatchObject({
      source: 'client',
      level: 'error',
      category: 'STATE',
      message: CLIENT_LOG_LOSS_REPORT_MESSAGE,
      releaseId: 'abc123def456abc123def456abc123def456abc1',
      context: { unsentAtCloseSinceLastReport: 0 } satisfies Partial<ClientLogLossReportContext>,
    });
    // The receiver's reader finds the overflow in the report the forwarder built.
    expect(readClientLogLossReport(lossRecord)?.lostLocally).toBeGreaterThan(0);
    expect(socket.sent.length).toBeLessThan(200);
  } finally {
    stopClientLogForwarder();
    failure.mockRestore();
  }
});

test('oversized unstructured logs retain the published release identity', async () => {
  vi.stubEnv('VITE_COMMIT_SHA', 'abc123def456abc123def456abc123def456abc1');
  vi.stubEnv('VITE_COMMIT_HASH', 'retired-label');
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    const socket = FakeWebSocket.instances[0];
    if (!socket) {
      throw new Error('Expected log socket');
    }
    socket.readyState = FakeWebSocket.OPEN;
    socket.onopen?.();
    forwardLogToServer('x'.repeat(LOG_LINE_MAX_BYTES + 1));
    const wire = JSON.parse(socket.sent.at(-1) ?? '{}');
    expect(JSON.parse(wire.data?.line ?? '{}')).toMatchObject({
      releaseId: 'abc123def456abc123def456abc123def456abc1',
      message: 'Oversized client log record',
      context: { truncated: true },
    });
  } finally {
    stopClientLogForwarder();
  }
});

function installFakeWebSocket(): void {
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
}

function warning(message: string): string {
  return stringifyLogRecord(
    createLogRecord({
      timestamp: new Date().toISOString(),
      source: 'client',
      level: 'warn',
      releaseId: 'test',
      message,
    })
  );
}

function openSocket(index: number): FakeWebSocket {
  const socket = FakeWebSocket.instances[index];
  if (!socket) {
    throw new Error(`Expected log socket ${index}`);
  }
  socket.readyState = FakeWebSocket.OPEN;
  socket.onopen?.();
  return socket;
}

function wireBytes(message: string | undefined): number {
  return new TextEncoder().encode(message ?? '').byteLength;
}

function forwardedRecord(message: string | undefined): {
  message?: string;
  context?: Record<string, unknown>;
} {
  return JSON.parse(JSON.parse(message ?? '{}').data?.line ?? '{}');
}

test('records still in the send buffer when the receiver drops the socket are reported as unsent, not delivered', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  installFakeWebSocket();
  const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    const first = openSocket(0);
    forwardLogToServer(warning('transmitted before the stall'));

    // The network stalls: the next two records are handed to the socket but stay buffered.
    first.stalled = true;
    forwardLogToServer(warning('stranded A'));
    forwardLogToServer(warning('stranded B'));
    expect(first.sent).toHaveLength(3);
    // All but ten bytes of A leave the browser; an incomplete frame is still lost.
    first.bufferedAmount -= wireBytes(first.sent[1]) - 10;

    // The receiver ends the socket, as its rate limit does.
    first.readyState = FakeWebSocket.CLOSED;
    first.onclose?.({ code: 1006, reason: '' });
    expect(failure).toHaveBeenCalledWith(
      expect.stringContaining('closed before sending handed records'),
      { unsentAtCloseCount: 2 }
    );

    // Unreported loss alone is reason to reconnect once the five-second gap has passed.
    await vi.advanceTimersByTimeAsync(5000);
    const replacement = openSocket(1);
    expect(replacement.sent).toHaveLength(1);
    expect(forwardedRecord(replacement.sent[0])).toMatchObject({
      message: CLIENT_LOG_LOSS_REPORT_MESSAGE,
      context: {
        lostLocallySinceLastReport: 0,
        unsentAtCloseRecords: 2,
        unsentAtCloseSinceLastReport: 2,
        handedToSocketRecords: 3,
      } satisfies Partial<ClientLogLossReportContext>,
    });
  } finally {
    stopClientLogForwarder();
    failure.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('a loss report stranded in the send buffer returns its counts for the next report', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  installFakeWebSocket();
  const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    const first = openSocket(0);
    first.stalled = true;
    forwardLogToServer(warning('stranded on the first socket'));
    first.readyState = FakeWebSocket.CLOSED;
    first.onclose?.({ code: 1006, reason: '' });

    await vi.advanceTimersByTimeAsync(5000);
    const second = FakeWebSocket.instances[1];
    if (!second) {
      throw new Error('Expected second log socket');
    }
    second.stalled = true;
    openSocket(1);
    expect(forwardedRecord(second.sent[0]).context).toMatchObject({
      unsentAtCloseSinceLastReport: 1,
    } satisfies Partial<ClientLogLossReportContext>);
    // The report itself never leaves the browser before this socket drops too.
    second.readyState = FakeWebSocket.CLOSED;
    second.onclose?.({ code: 1006, reason: '' });

    await vi.advanceTimersByTimeAsync(5000);
    const third = openSocket(2);
    expect(third.sent).toHaveLength(1);
    expect(forwardedRecord(third.sent[0])).toMatchObject({
      message: CLIENT_LOG_LOSS_REPORT_MESSAGE,
      context: {
        // The stranded warning, then the stranded report that carried its count.
        unsentAtCloseRecords: 2,
        unsentAtCloseSinceLastReport: 2,
        handedToSocketRecords: 2,
      } satisfies Partial<ClientLogLossReportContext>,
    });
  } finally {
    stopClientLogForwarder();
    failure.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('a socket retired for backpressure counts the records it could not flush before closing', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  installFakeWebSocket();
  const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    const first = openSocket(0);
    first.stalled = true;
    const padding = 'x'.repeat(1900);
    let index = 0;
    while (first.bufferedAmount <= 64 * 1024) {
      forwardLogToServer(warning(`buffered ${index++} ${padding}`));
    }
    const handed = first.sent.length;
    // Past the 64 KiB bound the next record stays queued and the socket is retired.
    forwardLogToServer(warning('held for the next socket'));
    expect(first.sent).toHaveLength(handed);
    expect(first.readyState).toBe(FakeWebSocket.CLOSING);
    // It finishes closing inside the five-second gap, its buffer never sent.
    first.finishClosing();

    await vi.advanceTimersByTimeAsync(5000);
    const replacement = openSocket(1);
    expect(forwardedRecord(replacement.sent[0])).toMatchObject({
      message: CLIENT_LOG_LOSS_REPORT_MESSAGE,
      context: {
        unsentAtCloseSinceLastReport: handed,
        handedToSocketRecords: handed,
      } satisfies Partial<ClientLogLossReportContext>,
    });
    expect(forwardedRecord(replacement.sent[1]).message).toBe('held for the next socket');
  } finally {
    stopClientLogForwarder();
    failure.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('a socket retired for backpressure that finishes closing after its replacement opened reports its unsent records on that replacement', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  installFakeWebSocket();
  const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { forwardLogToServer, startClientLogForwarder, stopClientLogForwarder } = await import(
    '../../../src/utils/logForwarder'
  );
  try {
    startClientLogForwarder();
    const retired = openSocket(0);
    // Long past the five-second gap, so retiring this socket opens its replacement at once.
    await vi.advanceTimersByTimeAsync(30_000);
    retired.stalled = true;
    const padding = 'x'.repeat(1900);
    let index = 0;
    while (retired.bufferedAmount <= 64 * 1024) {
      forwardLogToServer(warning(`buffered ${index++} ${padding}`));
    }
    const handed = retired.sent.length;
    forwardLogToServer(warning('held for the replacement'));
    // Retired, but its stalled buffer keeps the closing handshake from completing.
    expect(retired.readyState).toBe(FakeWebSocket.CLOSING);

    await vi.advanceTimersByTimeAsync(0);
    const replacement = openSocket(1);
    // Nothing is known lost when the replacement opens, so it starts with the held record.
    expect(replacement.sent.map((message) => forwardedRecord(message).message)).toEqual([
      'held for the replacement',
    ]);

    retired.finishClosing();
    expect(replacement.sent).toHaveLength(2);
    expect(forwardedRecord(replacement.sent[1])).toMatchObject({
      message: CLIENT_LOG_LOSS_REPORT_MESSAGE,
      context: {
        lostLocallySinceLastReport: 0,
        unsentAtCloseRecords: handed,
        unsentAtCloseSinceLastReport: handed,
        handedToSocketRecords: handed + 1,
      } satisfies Partial<ClientLogLossReportContext>,
    });

    // Reported once: the replacement then closes with nothing stranded and no socket follows.
    replacement.finishClosing(1000);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(replacement.sent).toHaveLength(2);
  } finally {
    stopClientLogForwarder();
    failure.mockRestore();
    vi.unstubAllGlobals();
  }
});
