import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mountRuntime, type RuntimeMountState } from '../../../src/runtime/runtimeMount';
import { logger } from '../../../src/utils/Logger';
import {
  FakeLogSocket,
  type ForwardedDiagnosticRecord,
  installFakeLogSocket,
  readForwardedLogRecords,
} from '../../support/fakeLogSocket';

/** The newest record the in-page diagnostics trail holds, as a report would carry it. */
function lastDiagnostic(): ForwardedDiagnosticRecord {
  const line = logger.getRecentDiagnostics().at(-1);
  if (line === undefined) {
    throw new Error('Expected a diagnostic record, but the trail was empty.');
  }
  return JSON.parse(line) as ForwardedDiagnosticRecord;
}

function deferred<Value>() {
  let resolve: (value: Value) => void = () => {
    throw new Error('Promise is not initialized');
  };
  let reject: (error: Error) => void = () => {
    throw new Error('Promise is not initialized');
  };
  const promise = new Promise<Value>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 6; turn++) {
    await Promise.resolve();
  }
}

let restoreWebSocket: (() => void) | undefined;
const activeMounts: { dispose(): void }[] = [];
const activeLeases: (() => void)[] = [];

function startMount<Runtime extends { dispose(): void }>(
  initialize: (signal: AbortSignal) => Promise<Runtime>,
  present: (state: RuntimeMountState<Runtime>) => void
): { retry(): void; dispose(): void } {
  const mount = mountRuntime(initialize, present);
  activeMounts.push(mount);
  return mount;
}

function attachRuntimeLease(): () => void {
  const release = logger.attachForwarding();
  activeLeases.push(release);
  return release;
}

beforeEach(() => {
  restoreWebSocket = installFakeLogSocket();
});

afterEach(() => {
  while (activeMounts.length > 0) {
    activeMounts.pop()?.dispose();
  }
  while (activeLeases.length > 0) {
    activeLeases.pop()?.();
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  restoreWebSocket?.();
  restoreWebSocket = undefined;
});

describe('shell runtime startup', () => {
  test('aborts a pending mount and disposes a late runtime without publishing ready', async () => {
    const result = deferred<{ dispose(): void }>();
    const dispose = vi.fn();
    const states: string[] = [];
    let signal: AbortSignal | undefined;
    const mount = startMount(
      (current) => {
        signal = current;
        return result.promise;
      },
      (state) => states.push(state.kind)
    );
    await settle();
    expect(signal?.aborted).toBe(false);
    expect(FakeLogSocket.instances).toHaveLength(0);
    mount.dispose();
    mount.dispose();
    expect(signal?.aborted).toBe(true);
    result.resolve({ dispose });
    await settle();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(states).toEqual(['loading']);
    expect(FakeLogSocket.instances).toHaveLength(0);
  });

  test('retries failed initialization once, forwards the failure before runtime attachment, and tears down cleanly', async () => {
    const dispose = vi.fn();
    const initialize = vi
      .fn<(signal: AbortSignal) => Promise<{ dispose(): void }>>()
      .mockRejectedValueOnce(new Error('GPU unavailable'))
      .mockResolvedValueOnce({ dispose });
    const states: RuntimeMountState<{ dispose(): void }>[] = [];
    const mount = startMount(initialize, (state) => states.push(state));
    mount.retry();
    await settle();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(states).toEqual([{ kind: 'loading' }, { kind: 'error', message: 'GPU unavailable' }]);

    const failed = lastDiagnostic();
    expect(failed.category).toBe('RUNTIME');
    expect(failed.message).toBe('Game runtime failed to initialize');
    expect(failed.context?.error).toMatchObject({
      message: 'GPU unavailable',
      stack: expect.stringContaining('GPU unavailable'),
    });

    // The failure opens one /logs socket before any runtime attaches and keeps it across retry.
    expect(FakeLogSocket.instances).toHaveLength(1);
    const logSocket = FakeLogSocket.instances[0];
    if (!logSocket) {
      throw new Error('Expected startup log socket');
    }
    expect(logSocket.url).toMatch(/\/logs$/u);

    mount.retry();
    mount.retry();
    await settle();
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(states.map((state) => state.kind)).toEqual(['loading', 'error', 'loading', 'ready']);
    expect(FakeLogSocket.instances).toHaveLength(1);

    logSocket.open();
    expect(readForwardedLogRecords(logSocket)).toEqual([
      expect.objectContaining({
        category: 'RUNTIME',
        level: 'error',
        message: 'Game runtime failed to initialize',
        context: expect.objectContaining({
          attempt: 1,
          error: expect.objectContaining({ message: 'GPU unavailable' }),
        }),
      }),
    ]);

    mount.dispose();
    mount.dispose();
    mount.retry();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(logSocket.closed).toBe(true);
  });

  test('a startup failure that is not an Error still records its bounded redacted value remotely and a readable panel message', async () => {
    const states: RuntimeMountState<{ dispose(): void }>[] = [];
    const mount = startMount(
      () =>
        Promise.reject(
          'chunk 4f21a9 is no longer served at https://www.georoids.com/_astro/gameRuntime.js?resumeToken=secret-token#frag'
        ),
      (state) => states.push(state)
    );
    await settle();

    expect(states).toEqual([
      { kind: 'loading' },
      { kind: 'error', message: 'The game could not initialize.' },
    ]);
    const failed = lastDiagnostic();
    expect(failed.category).toBe('RUNTIME');
    expect(failed.message).toBe('Game runtime failed to initialize');
    expect(JSON.stringify(failed.context)).toContain('chunk 4f21a9 is no longer served');
    expect(JSON.stringify(failed)).not.toContain('secret-token');

    const logSocket = FakeLogSocket.instances[0];
    if (!logSocket) {
      throw new Error('Expected startup log socket');
    }
    logSocket.open();
    const sent = readForwardedLogRecords(logSocket);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain('chunk 4f21a9 is no longer served');
    expect(JSON.stringify(sent[0])).toContain('https://www.georoids.com/_astro/gameRuntime.js');
    expect(JSON.stringify(sent[0])).not.toContain('secret-token');
    expect(JSON.stringify(sent[0])).not.toContain('#frag');
    mount.dispose();
  });

  test('initialization exceptions still forward remotely after runtime cleanup detaches and redact secrets', async () => {
    const states: RuntimeMountState<{ dispose(): void }>[] = [];
    const mount = startMount(
      () => {
        const releaseRuntime = attachRuntimeLease();
        try {
          throw new Error(
            'Canvas init failed for https://www.georoids.com/?token=top-secret Bearer jwt-secret'
          );
        } finally {
          releaseRuntime();
        }
      },
      (state) => states.push(state)
    );
    await settle();

    expect(states[1]).toEqual({
      kind: 'error',
      message: 'Canvas init failed for https://www.georoids.com/ Bearer jwt-secret',
    });
    const logSocket = FakeLogSocket.instances[0];
    if (!logSocket) {
      throw new Error('Expected startup log socket');
    }
    logSocket.open();
    const sent = readForwardedLogRecords(logSocket);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      category: 'RUNTIME',
      level: 'error',
      message: 'Game runtime failed to initialize',
    });
    expect(JSON.stringify(sent[0])).not.toContain('top-secret');
    expect(JSON.stringify(sent[0])).not.toContain('jwt-secret');
    mount.dispose();
  });

  test('rejected object values do not serialize arbitrary properties into remote startup records', async () => {
    const states: RuntimeMountState<{ dispose(): void }>[] = [];
    const mount = startMount(
      () => Promise.reject({ resumeToken: 'must-not-leak', rawPayload: 'private-body' }),
      (state) => states.push(state)
    );
    await settle();

    expect(states).toEqual([
      { kind: 'loading' },
      { kind: 'error', message: 'The game could not initialize.' },
    ]);
    const logSocket = FakeLogSocket.instances[0];
    if (!logSocket) {
      throw new Error('Expected startup log socket');
    }
    logSocket.open();
    const sent = readForwardedLogRecords(logSocket);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).not.toContain('must-not-leak');
    expect(JSON.stringify(sent[0])).not.toContain('private-body');
    mount.dispose();
  });

  test('startup reporting stays bounded across retries, stops on dispose, and resets cleanly on reinitialization', async () => {
    vi.useFakeTimers();
    const states: RuntimeMountState<{ dispose(): void }>[] = [];
    let attempt = 0;
    const mount = startMount(
      () => Promise.reject(new Error(`chunk failure ${++attempt}`)),
      (state) => states.push(state)
    );
    await settle();

    const firstSocket = FakeLogSocket.instances[0];
    if (!firstSocket) {
      throw new Error('Expected startup log socket');
    }
    firstSocket.open();

    for (let retryIndex = 0; retryIndex < 7; retryIndex++) {
      mount.retry();
      await settle();
    }

    expect(attempt).toBe(8);
    expect(FakeLogSocket.instances).toHaveLength(1);
    expect(states.filter((state) => state.kind === 'error')).toHaveLength(8);
    const firstMountRecords = readForwardedLogRecords(firstSocket);
    expect(firstMountRecords).toHaveLength(5);
    expect(firstMountRecords.map((record) => record.context?.attempt)).toEqual([1, 2, 3, 4, 5]);
    expect(firstMountRecords[4]?.context?.reportLimitReached).toBe(true);

    // Early page errors before runtime attach also forward while mounted, and stop after dispose.
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('early shell page error') }));
    expect(readForwardedLogRecords(firstSocket)).toHaveLength(6);

    mount.dispose();
    expect(firstSocket.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('post-dispose error') }));
    expect(FakeLogSocket.instances).toHaveLength(1);

    // Reinitialization starts a fresh bounded reporting budget.
    const secondMount = startMount(
      () => Promise.reject(new Error('second mount failure')),
      () => {}
    );
    await settle();
    expect(FakeLogSocket.instances).toHaveLength(2);
    const secondSocket = FakeLogSocket.instances[1];
    if (!secondSocket) {
      throw new Error('Expected fresh log socket after reinitialization');
    }
    secondSocket.open();
    const secondRecords = readForwardedLogRecords(secondSocket);
    expect(secondRecords).toHaveLength(1);
    expect(secondRecords[0]?.context?.attempt).toBe(1);
    secondMount.dispose();
  });

  test.each(['shell-first', 'runtime-first'] as const)(
    'overlapping shell and runtime leases preserve queued startup diagnostics across %s disposal',
    async (order) => {
      const mount = startMount(
        () => Promise.reject(new Error('first startup failure')),
        () => {}
      );
      await settle();
      const socket = FakeLogSocket.instances[0];
      if (!socket) {
        throw new Error('Expected startup log socket');
      }
      const releaseRuntime = attachRuntimeLease();

      if (order === 'shell-first') {
        mount.dispose();
        expect(socket.closed).toBe(false);
        socket.open();
        expect(readForwardedLogRecords(socket)).toHaveLength(1);
        releaseRuntime();
        expect(socket.closed).toBe(true);
      } else {
        releaseRuntime();
        expect(socket.closed).toBe(false);
        socket.open();
        expect(readForwardedLogRecords(socket)).toHaveLength(1);
        mount.dispose();
        expect(socket.closed).toBe(true);
      }
    }
  );

  test('a failed reporter or unreadable error cannot break the retry UI or recovery', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {
      throw new Error('console unavailable');
    });
    const loggerError = vi.spyOn(logger, 'error').mockImplementationOnce(() => {
      throw new Error('logger sink failed');
    });
    FakeLogSocket.throwOnConstruct = true;

    const unreadable = new Error('hidden');
    Object.defineProperty(unreadable, 'message', {
      get() {
        throw new Error('unreadable message');
      },
    });
    const dispose = vi.fn();
    const initialize = vi
      .fn<(signal: AbortSignal) => Promise<{ dispose(): void }>>()
      .mockRejectedValueOnce(new Error('First chunk failure'))
      .mockRejectedValueOnce(unreadable)
      .mockRejectedValueOnce(new Error(''))
      .mockResolvedValueOnce({ dispose });

    const states: RuntimeMountState<{ dispose(): void }>[] = [];
    const mount = startMount(initialize, (state) => states.push(state));
    await settle();
    expect(states.at(-1)).toEqual({ kind: 'error', message: 'First chunk failure' });
    expect(loggerError).toHaveBeenCalledTimes(1);

    mount.retry();
    await settle();
    expect(states.at(-1)).toEqual({
      kind: 'error',
      message: 'The game could not initialize.',
    });

    mount.retry();
    await settle();
    expect(states.at(-1)).toEqual({
      kind: 'error',
      message: 'The game could not initialize.',
    });

    mount.retry();
    await settle();
    expect(states.at(-1)?.kind).toBe('ready');

    mount.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  test('never invokes initialization if the shell unmounts before import begins', async () => {
    const initialize = vi.fn(async () => ({ dispose: vi.fn() }));
    const present = vi.fn();
    const mount = startMount(initialize, present);
    mount.dispose();
    await settle();
    expect(initialize).not.toHaveBeenCalled();
    expect(present).toHaveBeenCalledExactlyOnceWith({ kind: 'loading' });
    expect(FakeLogSocket.instances).toHaveLength(0);
  });
});
