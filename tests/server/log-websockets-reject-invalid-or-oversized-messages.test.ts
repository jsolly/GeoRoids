/* @vitest-environment node */
import { once } from 'node:events';
import { createConnection, type Socket } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createConnectionAdmission } from '../../server/communication/connectionAdmission';
import type { createServerInstance } from '../../server/createServer';
import { ClientLogger, createClientLogger } from '../../server/services/ClientLogger';
import { logger } from '../../setup/serverLogger';
import { createLogRecord, stringifyLogRecord } from '../../shared/logRecords';
import { SNAPSHOT_VERSION } from '../../shared/snapshotProtocol';
import { closePlayerMotionScenario } from '../helpers/scenario-cleanup';
import { WireClient } from '../helpers/wire-client';
import { testWorld } from './server.helpers';

// Kept from main's suite (jsolly/GeoRoids#1097), which John curated: what /logs refuses and how
// an operator sees it. Every quota reads one fixed instant and connection admission reads the
// manual loop's stepped clock, so no window opens or closes mid-scenario however slow the machine
// is; every wait is on a socket event or the server's own counters, and a timeout only bounds a
// hang. A page's well-formed record is covered by
// pilot-pages-forward-logs-through-the-log-socket.test.ts.

/**
 * The instant every log quota in these scenarios reads: the windows they count in never pass, so
 * a slow machine cannot reopen a quota mid-scenario.
 */
const QUOTA_CLOCK = () => Date.UTC(2026, 0, 1);

let server: ReturnType<typeof createServerInstance> | undefined;
const clients = new Map<WebSocket, WireClient>();
const negativeSockets = new Set<WebSocket>();
const rawSockets = new Set<Socket>();

async function connect(path: string): Promise<WebSocket> {
  if (!server) {
    throw new Error('Test server is not running');
  }
  const url = new URL(`ws://127.0.0.1:${await server.listening}${path}`);
  if (url.pathname === '/ws') {
    url.searchParams.set('snapshotVersion', String(SNAPSHOT_VERSION));
    url.searchParams.set('asteroidInteractions', '1');
    url.searchParams.set('explorationVersion', '1');
  }
  const socket = new WebSocket(url);
  const client = new WireClient(socket);
  clients.set(socket, client);
  await client.open();
  return socket;
}

/**
 * A /logs socket opened by hand over raw TCP, so a scenario can hand the server several frames in
 * one write. Returns the TCP socket and the server's peer for it.
 */
async function rawLogSocket({
  allowHalfOpen = false,
}: {
  allowHalfOpen?: boolean;
} = {}): Promise<{ socket: Socket; peer: WebSocket }> {
  if (!server) {
    throw new Error('Test server is not running');
  }
  const port = await server.listening;
  const connected = once(server.wss, 'connection', { signal: AbortSignal.timeout(15_000) });
  const socket = createConnection({ host: '127.0.0.1', port, allowHalfOpen });
  rawSockets.add(socket);
  await once(socket, 'connect', { signal: AbortSignal.timeout(15_000) });
  const upgraded = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for 101 upgrade')), 15_000);
    let head = '';
    const onData = (chunk: Buffer) => {
      head += chunk.toString('latin1');
      if (head.includes('\r\n\r\n')) {
        socket.off('data', onData);
        clearTimeout(timer);
        if (head.startsWith('HTTP/1.1 101 ')) {
          resolve();
        } else {
          reject(new Error(`Unexpected handshake response: ${head.split('\r\n', 1)[0]}`));
        }
      }
    };
    socket.on('data', onData);
  });
  const handshakeKey = Buffer.alloc(16, 0x41).toString('base64');
  socket.write(
    'GET /logs HTTP/1.1\r\n' +
      `Host: 127.0.0.1:${port}\r\n` +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Key: ${handshakeKey}\r\n` +
      'Sec-WebSocket-Version: 13\r\n\r\n'
  );
  const [, [peer]] = await Promise.all([upgraded, connected]);
  if (!(peer instanceof WebSocket)) {
    throw new Error('Missing owned log peer');
  }
  return { socket, peer };
}

/** One masked client text frame (RFC 6455), as a browser sends it. */
function maskedTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length > 0xffff) {
    throw new Error('maskedTextFrame builds frames up to 64 KiB');
  }
  const length =
    payload.length < 126
      ? Buffer.from([0x80 | payload.length])
      : Buffer.from([0x80 | 126, payload.length >> 8, payload.length & 0xff]);
  const mask = Buffer.from([0x11, 0x22, 0x33, 0x44]);
  const masked = Buffer.from(payload.map((byte, index) => byte ^ (mask[index % 4] ?? 0)));
  return Buffer.concat([Buffer.from([0x81]), length, mask, masked]);
}

/**
 * Hands `frames` to the server in a single write of one pre-built buffer, so they cross loopback
 * together and the server's receiver parses them from one read: a frame after the one that ends
 * the socket is still parsed, and counted as discarded, rather than dropped unread with the socket.
 * A WebSocket client's own `send` writes each frame separately, which promises nothing of the kind.
 */
function sendInOneWrite(socket: Socket, frames: readonly string[]): void {
  socket.write(Buffer.concat(frames.map(maskedTextFrame)));
}

afterEach(async () => {
  try {
    await closePlayerMotionScenario({
      clients: [...clients].map(([socket, client]) => ({
        async close() {
          await client.close();
          if (!negativeSockets.has(socket)) {
            client.assertHealthy();
          }
        },
      })),
      server: undefined,
    });
  } finally {
    for (const socket of rawSockets) {
      socket.destroy();
    }
    rawSockets.clear();
    clients.clear();
    negativeSockets.clear();
    server = undefined;
  }
});

test('An operator can rely on every public socket refusing a frame larger than 64 KiB', async () => {
  server = (await testWorld({ seed: 59 })).server;
  const logs = await connect('/logs');
  negativeSockets.add(logs);
  const closed = once(logs, 'close', { signal: AbortSignal.timeout(15_000) });

  logs.send(
    JSON.stringify({
      type: 'clientLog',
      data: { level: 'error', line: 'x'.repeat(70 * 1024) },
    })
  );

  const [code] = await closed;
  expect(code).toBe(1009);
});

function structuredLogFrame(): string {
  return JSON.stringify({
    type: 'clientLog',
    data: {
      level: 'info',
      sessionId: 'wire-session',
      line: stringifyLogRecord(
        createLogRecord({
          timestamp: '2026-01-01T00:00:00.000Z',
          source: 'client',
          level: 'info',
          releaseId: 'test',
          message: 'bounded forwarding remains active',
        })
      ),
    },
  });
}

test('An operator can rely on the game socket refusing log telemetry, since /logs is the only log ingress', async () => {
  server = (await testWorld({ seed: 59 })).server;
  const before = ClientLogger.getDiagnostics();
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    const gameplay = await connect('/ws');
    const received: unknown[] = [];
    gameplay.on('message', (raw) => received.push(JSON.parse(String(raw))));
    gameplay.send(structuredLogFrame());
    // The server handles the text frame before answering the following ping.
    const pong = once(gameplay, 'pong', { signal: AbortSignal.timeout(15_000) });
    gameplay.ping();
    await pong;
    expect(received).toContainEqual(
      expect.objectContaining({ type: 'error', data: 'Unknown message type: clientLog' })
    );
    expect(gameplay.readyState).toBe(WebSocket.OPEN);
    expect(ClientLogger.getDiagnostics().accepted).toBe(before.accepted);
  } finally {
    warn.mockRestore();
  }
});

test('An operator can rely on /logs closing a socket that sends retired plaintext or an invalid record', async () => {
  server = (await testWorld({ seed: 59 })).server;
  for (const data of [
    { level: 'info', message: 'retired plaintext' },
    { level: 'info', line: '{broken', sessionId: 'wire-session' },
    { level: 'TRACE', line: 'not allowed', sessionId: 'wire-session' },
  ]) {
    const invalid = await connect('/logs');
    negativeSockets.add(invalid);
    const closed = once(invalid, 'close', { signal: AbortSignal.timeout(15_000) });
    invalid.send(JSON.stringify({ type: 'clientLog', data }));
    const [code] = await closed;
    expect(code).toBe(1006);
  }
});

test('An operator can rely on a bad log frame ending its socket before the next frame is read', async () => {
  server = (await testWorld({ seed: 59 })).server;
  const before = ClientLogger.getDiagnostics();
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    for (const frame of [
      '{broken',
      JSON.stringify({ type: 'unexpected', data: { message: 'discard this' } }),
    ]) {
      const { socket, peer } = await rawLogSocket();
      const closed = once(socket, 'close', { signal: AbortSignal.timeout(15_000) });
      // Server close follows receiver completion, including buffered messages.
      const peerClosed = once(peer, 'close', { signal: AbortSignal.timeout(15_000) });
      sendInOneWrite(socket, [frame, frame]);
      const [[code]] = await Promise.all([peerClosed, closed]);
      // The server ends the socket without a close handshake.
      expect(code).toBe(1006);
      expect(socket.destroyed).toBe(true);
    }
    const after = ClientLogger.getDiagnostics();
    expect(after.invalid).toBe(before.invalid + 2);
    expect(after.accepted).toBe(before.accepted);
    // Each socket's second frame reached the handler after the socket ended and was counted as a frame.
    expect(after.framesDiscardedAfterClose).toBe(before.framesDiscardedAfterClose + 2);
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});

test('An operator can count a rate-limited log record as lost and the frames after it as discarded', async () => {
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  try {
    const clientLogger = createClientLogger({ perSocketMessagesPerWindow: 2, now: QUOTA_CLOCK });
    server = (
      await testWorld({
        seed: 59,
        server: {
          clientLogger,
        },
      })
    ).server;
    const port = await server.listening;
    const { socket, peer } = await rawLogSocket();
    const closed = once(socket, 'close', { signal: AbortSignal.timeout(15_000) });
    const peerClosed = once(peer, 'close', { signal: AbortSignal.timeout(15_000) });

    // A browser hands five records to its socket in one burst; send() succeeds for every one.
    sendInOneWrite(socket, Array(5).fill(structuredLogFrame()));
    const [[code]] = await Promise.all([peerClosed, closed]);
    // The server ends the socket without a close handshake.
    expect(code).toBe(1006);

    const health = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(15_000),
    });
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({
      logging: {
        clientIngress: {
          accepted: 2,
          rateLimited: 1,
          aggregateRateLimited: 0,
          framesDiscardedAfterClose: 2,
          queueFullRecords: 0,
          writeFailedRecords: 0,
        },
      },
    });
    const lossErrors = error.mock.calls
      .filter(
        ([category, message]) =>
          category === 'LOGGING' &&
          typeof message === 'string' &&
          message.startsWith('Forwarded client log ')
      )
      .map(([, message, context]) => [message, (context as { reason?: unknown }).reason]);
    expect(lossErrors).toEqual([
      ['Forwarded client log records lost at the receiver', 'socket-rate-limit'],
      ['Forwarded client log frames discarded after their socket was ended', 'after-close'],
    ]);
    expect(await clientLogger.flushPending(Number.POSITIVE_INFINITY)).toBe(true);
  } finally {
    error.mockRestore();
  }
});

async function expectUpgradeRejected(path: string): Promise<{ statusCode: number; body: string }> {
  if (!server) {
    throw new Error('Test server is not running');
  }
  const socket = new WebSocket(`ws://127.0.0.1:${await server.listening}${path}`);
  return await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error(`Timed out waiting for rejected upgrade on ${path}`));
    }, 15_000);
    socket.once('unexpected-response', (_req, res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.once('end', () => {
        clearTimeout(timer);
        resolve({
          statusCode: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    socket.once('open', () => {
      clearTimeout(timer);
      socket.terminate();
      reject(new Error(`Expected upgrade rejection on ${path}, but socket opened`));
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function connectLogPeer(): Promise<{ socket: WebSocket; peer: WebSocket }> {
  if (!server) {
    throw new Error('Test server is not running');
  }
  const connected = once(server.wss, 'connection', { signal: AbortSignal.timeout(15_000) });
  const [socket, [peer]] = await Promise.all([connect('/logs'), connected]);
  if (!(peer instanceof WebSocket)) {
    throw new Error('Missing owned log peer');
  }
  return { socket, peer };
}

test('An operator can rely on /logs limiting concurrent and repeated sockets while the game socket stays open', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    server = (
      await testWorld({
        seed: 59,
        server: {
          connectionAdmission: createConnectionAdmission(false, {
            logConnectionsPerWindow: 3,
            maxConcurrentLogSockets: 2,
          }),
        },
      })
    ).server;
    const port = await server.listening;

    const first = await connectLogPeer();
    const second = await connectLogPeer();

    // Third concurrent /logs upgrade hits the concurrency cap with 429 without blocking /ws.
    expect(await expectUpgradeRejected('/logs')).toEqual({
      statusCode: 429,
      body: 'Log connection concurrency limit exceeded',
    });
    const gameplay = await connect('/ws');
    expect(gameplay.readyState).toBe(WebSocket.OPEN);

    // Server-initiated termination on a malformed frame releases the concurrency slot.
    negativeSockets.add(first.socket);
    const firstClientClosed = once(first.socket, 'close', { signal: AbortSignal.timeout(15_000) });
    const firstPeerClosed = once(first.peer, 'close', { signal: AbortSignal.timeout(15_000) });
    first.socket.send('{broken');
    await Promise.all([firstClientClosed, firstPeerClosed]);

    const third = await connectLogPeer();
    expect(third.socket.readyState).toBe(WebSocket.OPEN);

    // Closing another frees concurrency, but the 4th upgrade in the window hits the rate limit.
    const secondClient = clients.get(second.socket);
    if (!secondClient) {
      throw new Error('Missing WireClient for second log socket');
    }
    const secondPeerClosed = once(second.peer, 'close', { signal: AbortSignal.timeout(15_000) });
    await Promise.all([secondClient.close(), secondPeerClosed]);
    clients.delete(second.socket);

    expect(await expectUpgradeRejected('/logs')).toEqual({
      statusCode: 429,
      body: 'Log connection rate limit exceeded',
    });
    // Gameplay remains unaffected by the exhausted /logs upgrade window.
    const secondGameplay = await connect('/ws');
    expect(secondGameplay.readyState).toBe(WebSocket.OPEN);

    const healthResponse = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(15_000),
    });
    expect(healthResponse.status).toBe(200);
    expect(await healthResponse.json()).toMatchObject({
      logging: {
        connectionAdmission: {
          logUpgradesRateLimited: 1,
          logUpgradesConcurrencyLimited: 1,
          gameplayUpgradesRateLimited: 0,
        },
      },
    });

    const warnMessages = warn.mock.calls.map(([firstArg]) => String(firstArg));
    expect(warnMessages).toEqual([
      expect.stringContaining('Concurrent log socket limit reached'),
      'Rejected malformed client log message',
      expect.stringContaining('Rate limited log connection'),
    ]);
  } finally {
    warn.mockRestore();
  }
});

test('An operator can rely on a half-open /logs socket that breaks protocol holding its slot until it closes', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  try {
    server = (
      await testWorld({
        seed: 59,
        server: {
          connectionAdmission: createConnectionAdmission(false, {
            logConnectionsPerWindow: 10,
            maxConcurrentLogSockets: 1,
          }),
        },
      })
    ).server;
    // Open a raw half-open TCP socket and complete a valid /logs WebSocket handshake.
    const { socket, peer } = await rawLogSocket({ allowHalfOpen: true });

    // Send an unmasked client frame (RFC 6455 protocol error) while withholding TCP FIN.
    const peerErrored = once(peer, 'error', { signal: AbortSignal.timeout(15_000) });
    socket.write(Buffer.from([0x81, 0x00]));
    await peerErrored;

    // The concurrency slot must remain held while the half-open peer stays alive. The ws library
    // destroys that peer on its own 30 s close timer, which is the only bound here, so add no wait
    // between the error above and this upgrade.
    expect(await expectUpgradeRejected('/logs')).toEqual({
      statusCode: 429,
      body: 'Log connection concurrency limit exceeded',
    });

    // Once the peer actually closes, the slot is released and a fresh /logs socket opens.
    const peerClosed = once(peer, 'close', { signal: AbortSignal.timeout(15_000) });
    socket.destroy();
    await peerClosed;

    const replacement = await connect('/logs');
    expect(replacement.readyState).toBe(WebSocket.OPEN);
    expect(errorSpy).toHaveBeenCalled();
  } finally {
    warn.mockRestore();
    errorSpy.mockRestore();
  }
});

test('An operator can rely on fresh /logs sockets sharing one message and byte budget, with bounded diagnostics', async () => {
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  try {
    const clientLogger = createClientLogger({
      aggregateMessagesPerWindow: 4,
      aggregateBytesPerWindow: 4096,
      perSocketMessagesPerWindow: 120,
      perSocketBytesPerWindow: 256 * 1024,
      now: QUOTA_CLOCK,
    });
    server = (
      await testWorld({
        seed: 59,
        server: {
          clientLogger,
          connectionAdmission: createConnectionAdmission(false, {
            logConnectionsPerWindow: 10,
            maxConcurrentLogSockets: 2,
          }),
        },
      })
    ).server;
    const port = await server.listening;

    // Socket 1 sends two valid records, then closes cleanly on both client and server sides.
    const first = await connectLogPeer();
    first.socket.send(structuredLogFrame());
    first.socket.send(structuredLogFrame());
    const firstPong = once(first.socket, 'pong', { signal: AbortSignal.timeout(15_000) });
    first.socket.ping();
    await firstPong;
    const firstClient = clients.get(first.socket);
    if (!firstClient) {
      throw new Error('Missing WireClient for first log socket');
    }
    const firstPeerClosed = once(first.peer, 'close', { signal: AbortSignal.timeout(15_000) });
    await Promise.all([firstClient.close(), firstPeerClosed]);
    clients.delete(first.socket);

    // Fresh socket 2 sends two more valid records, exhausting the 4-message aggregate window.
    const second = await connectLogPeer();
    second.socket.send(structuredLogFrame());
    second.socket.send(structuredLogFrame());
    const secondPong = once(second.socket, 'pong', { signal: AbortSignal.timeout(15_000) });
    second.socket.ping();
    await secondPong;
    expect(clientLogger.getDiagnostics()).toMatchObject({
      accepted: 4,
      rateLimited: 0,
      aggregateRateLimited: 0,
    });

    // Fresh socket 3 opens within concurrency cap, sends one valid record, and is terminated by the aggregate cap.
    const third = await connectLogPeer();
    negativeSockets.add(third.socket);
    const thirdClosed = once(third.socket, 'close', { signal: AbortSignal.timeout(15_000) });
    const thirdPeerClosed = once(third.peer, 'close', { signal: AbortSignal.timeout(15_000) });
    third.socket.send(structuredLogFrame());
    const [[thirdCode]] = await Promise.all([thirdClosed, thirdPeerClosed]);
    expect(thirdCode).toBe(1006);

    // Fresh socket 4 still cannot bypass the exhausted aggregate budget, and warning remains bounded to one.
    const fourth = await connectLogPeer();
    negativeSockets.add(fourth.socket);
    const fourthClosed = once(fourth.socket, 'close', { signal: AbortSignal.timeout(15_000) });
    const fourthPeerClosed = once(fourth.peer, 'close', { signal: AbortSignal.timeout(15_000) });
    fourth.socket.send(structuredLogFrame());
    const [[fourthCode]] = await Promise.all([fourthClosed, fourthPeerClosed]);
    expect(fourthCode).toBe(1006);

    // Gameplay /ws remains open and unaffected while /logs aggregate ingress is saturated.
    const gameplay = await connect('/ws');
    expect(gameplay.readyState).toBe(WebSocket.OPEN);

    const healthResponse = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(15_000),
    });
    expect(healthResponse.status).toBe(200);
    expect(await healthResponse.json()).toMatchObject({
      logging: {
        clientIngress: {
          accepted: 4,
          rateLimited: 2,
          aggregateRateLimited: 2,
        },
        connectionAdmission: {
          logUpgradesRateLimited: 0,
          logUpgradesConcurrencyLimited: 0,
          gameplayUpgradesRateLimited: 0,
        },
      },
    });

    const statusResponse = await fetch(`http://127.0.0.1:${port}/status`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    expect(statusResponse.status).toBe(200);
    expect(await statusResponse.json()).toMatchObject({
      connections: {
        maxConcurrentLogSockets: 2,
      },
      logging: {
        clientIngress: {
          accepted: 4,
          rateLimited: 2,
          aggregateRateLimited: 2,
        },
      },
    });

    const aggregateErrors = error.mock.calls.filter(
      ([category, message, context]) =>
        category === 'LOGGING' &&
        message === 'Forwarded client log records lost at the receiver' &&
        (context as { reason?: unknown }).reason === 'aggregate-rate-limit'
    );
    expect(aggregateErrors).toHaveLength(1);
    expect(await clientLogger.flushPending(Number.POSITIVE_INFINITY)).toBe(true);
  } finally {
    error.mockRestore();
  }
});

test('An operator can rely on fresh /logs sockets sharing the byte cap across reconnects', async () => {
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  try {
    const paddedFrame = JSON.stringify({
      type: 'clientLog',
      data: {
        level: 'warn',
        sessionId: 'byte-budget-session',
        line: stringifyLogRecord(
          createLogRecord({
            timestamp: '2026-01-01T00:00:00.000Z',
            source: 'client',
            level: 'warn',
            releaseId: 'test',
            message: 'bounded byte record',
            context: { padding: 'x'.repeat(1800) },
          })
        ),
      },
    });
    const frameBytes = Buffer.byteLength(paddedFrame, 'utf8');
    const clientLogger = createClientLogger({
      aggregateMessagesPerWindow: 50,
      aggregateBytesPerWindow: frameBytes * 2 + 256,
      perSocketMessagesPerWindow: 120,
      perSocketBytesPerWindow: 256 * 1024,
      now: QUOTA_CLOCK,
    });
    server = (
      await testWorld({
        seed: 59,
        server: {
          clientLogger,
        },
      })
    ).server;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const socket = await connect('/logs');
      socket.send(paddedFrame);
      const pong = once(socket, 'pong', { signal: AbortSignal.timeout(15_000) });
      socket.ping();
      await pong;
      const client = clients.get(socket);
      if (!client) {
        throw new Error('Missing WireClient for padded log socket');
      }
      await client.close();
      clients.delete(socket);
    }

    // Third fresh socket pushes total bytes past the aggregate byte cap and is terminated.
    const third = await connect('/logs');
    negativeSockets.add(third);
    const closed = once(third, 'close', { signal: AbortSignal.timeout(15_000) });
    third.send(paddedFrame);
    const [code] = await closed;
    expect(code).toBe(1006);
    expect(clientLogger.getDiagnostics()).toMatchObject({
      accepted: 2,
      rateLimited: 1,
      aggregateRateLimited: 1,
    });
    expect(await clientLogger.flushPending(Number.POSITIVE_INFINITY)).toBe(true);
  } finally {
    error.mockRestore();
  }
});
