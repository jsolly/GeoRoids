/* @vitest-environment node */
import { once } from 'node:events';
import { expect, test, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createConnectionAdmission } from '../../server/communication/connectionAdmission';
import { ClientLogger, createClientLogger } from '../../server/services/ClientLogger';
import { logger } from '../../setup/serverLogger';
import { createLogRecord, stringifyLogRecord } from '../../shared/logRecords';
import { HANG_GUARD_MS } from '../helpers/hang-guard';
import {
  logPeer,
  rawLogSocket,
  refusedUpgrade,
  sendInOneWrite,
  structuredLogFrame,
  testWorld,
  wireSocket,
} from './server.helpers';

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

test('An operator can rely on every public socket refusing a frame larger than 64 KiB', async () => {
  const world = await testWorld({ seed: 59 });
  const logs = wireSocket(world.socketUrl('/logs'), { refused: true });
  await logs.open();
  const closed = once(logs.ws, 'close', { signal: AbortSignal.timeout(HANG_GUARD_MS) });

  logs.ws.send(
    JSON.stringify({
      type: 'clientLog',
      data: { level: 'error', line: 'x'.repeat(70 * 1024) },
    })
  );

  const [code] = await closed;
  expect(code).toBe(1009);
});

test('An operator can rely on the game socket refusing log telemetry, since /logs is the only log ingress', async () => {
  const world = await testWorld({ seed: 59 });
  const before = ClientLogger.getDiagnostics();
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    const gameplay = wireSocket(world.socketUrl('/ws'));
    await gameplay.open();
    gameplay.ws.send(structuredLogFrame());
    // The server handles the text frame before answering the following ping.
    await gameplay.barrier();
    expect(gameplay.messages).toContainEqual(
      expect.objectContaining({ type: 'error', data: 'Unknown message type: clientLog' })
    );
    expect(gameplay.ws.readyState).toBe(WebSocket.OPEN);
    expect(ClientLogger.getDiagnostics().accepted).toBe(before.accepted);
  } finally {
    warn.mockRestore();
  }
});

test('An operator can rely on /logs closing a socket that sends retired plaintext or an invalid record', async () => {
  const world = await testWorld({ seed: 59 });
  for (const data of [
    { level: 'info', message: 'retired plaintext' },
    { level: 'info', line: '{broken', sessionId: 'wire-session' },
    { level: 'TRACE', line: 'not allowed', sessionId: 'wire-session' },
  ]) {
    const invalid = wireSocket(world.socketUrl('/logs'), { refused: true });
    await invalid.open();
    const closed = once(invalid.ws, 'close', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
    invalid.ws.send(JSON.stringify({ type: 'clientLog', data }));
    const [code] = await closed;
    expect(code).toBe(1006);
  }
});

test('An operator can rely on a bad log frame ending its socket before the next frame is read', async () => {
  const world = await testWorld({ seed: 59 });
  const before = ClientLogger.getDiagnostics();
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    for (const frame of [
      '{broken',
      JSON.stringify({ type: 'unexpected', data: { message: 'discard this' } }),
    ]) {
      const { socket, peer } = await rawLogSocket(world);
      const closed = once(socket, 'close', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
      // Server close follows receiver completion, including buffered messages.
      const peerClosed = once(peer, 'close', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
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
    const world = await testWorld({ seed: 59, server: { clientLogger } });
    const { socket, peer } = await rawLogSocket(world);
    const closed = once(socket, 'close', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
    const peerClosed = once(peer, 'close', { signal: AbortSignal.timeout(HANG_GUARD_MS) });

    // A browser hands five records to its socket in one burst; send() succeeds for every one.
    sendInOneWrite(socket, Array(5).fill(structuredLogFrame()));
    const [[code]] = await Promise.all([peerClosed, closed]);
    // The server ends the socket without a close handshake.
    expect(code).toBe(1006);

    const health = await fetch(`${world.origin}/health`, {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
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

test('An operator can rely on /logs limiting concurrent and repeated sockets while the game socket stays open', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    const world = await testWorld({
      seed: 59,
      server: {
        connectionAdmission: createConnectionAdmission(false, {
          logConnectionsPerWindow: 3,
          maxConcurrentLogSockets: 2,
        }),
      },
    });

    // The first socket breaks protocol below, so the server ending it is the expected outcome.
    const first = await logPeer(world, { refused: true });
    const second = await logPeer(world);

    // Third concurrent /logs upgrade hits the concurrency cap with 429 without blocking /ws.
    expect(await refusedUpgrade(world, '/logs')).toEqual({
      statusCode: 429,
      body: 'Log connection concurrency limit exceeded',
    });
    const gameplay = wireSocket(world.socketUrl('/ws'));
    await gameplay.open();

    // Server-initiated termination on a malformed frame releases the concurrency slot.
    const firstClientClosed = once(first.client.ws, 'close', {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    const firstPeerClosed = once(first.peer, 'close', {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    first.client.ws.send('{broken');
    await Promise.all([firstClientClosed, firstPeerClosed]);

    const third = await logPeer(world);
    expect(third.client.ws.readyState).toBe(WebSocket.OPEN);

    // Closing another frees concurrency, but the 4th upgrade in the window hits the rate limit.
    const secondPeerClosed = once(second.peer, 'close', {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    await Promise.all([second.client.close(), secondPeerClosed]);

    expect(await refusedUpgrade(world, '/logs')).toEqual({
      statusCode: 429,
      body: 'Log connection rate limit exceeded',
    });
    // Gameplay remains unaffected by the exhausted /logs upgrade window.
    const secondGameplay = wireSocket(world.socketUrl('/ws'));
    await secondGameplay.open();

    const healthResponse = await fetch(`${world.origin}/health`, {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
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
    const world = await testWorld({
      seed: 59,
      server: {
        connectionAdmission: createConnectionAdmission(false, {
          logConnectionsPerWindow: 10,
          maxConcurrentLogSockets: 1,
        }),
      },
    });
    // Open a raw half-open TCP socket and complete a valid /logs WebSocket handshake.
    const { socket, peer } = await rawLogSocket(world, { allowHalfOpen: true });

    // The ws library answers a protocol error by starting its own 30 s timer to destroy the peer.
    // Holding the timers until the next upgrade is refused keeps that peer half-open, as a client
    // that never sends FIN leaves it, however long the upgrade takes on this machine.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Send an unmasked client frame (RFC 6455 protocol error) while withholding TCP FIN.
      const peerErrored = once(peer, 'error', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
      socket.write(Buffer.from([0x81, 0x00]));
      await peerErrored;

      // The concurrency slot stays held while the half-open peer stays alive.
      expect(await refusedUpgrade(world, '/logs')).toEqual({
        statusCode: 429,
        body: 'Log connection concurrency limit exceeded',
      });
    } finally {
      vi.useRealTimers();
    }

    // Once the peer actually closes, the slot is released and a fresh /logs socket opens.
    const peerClosed = once(peer, 'close', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
    socket.destroy();
    await peerClosed;

    const replacement = wireSocket(world.socketUrl('/logs'));
    await replacement.open();
    expect(replacement.ws.readyState).toBe(WebSocket.OPEN);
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
    const world = await testWorld({
      seed: 59,
      server: {
        clientLogger,
        connectionAdmission: createConnectionAdmission(false, {
          logConnectionsPerWindow: 10,
          maxConcurrentLogSockets: 2,
        }),
      },
    });

    // Socket 1 sends two valid records, then closes cleanly on both client and server sides.
    const first = await logPeer(world);
    first.client.ws.send(structuredLogFrame());
    first.client.ws.send(structuredLogFrame());
    await first.client.barrier();
    const firstPeerClosed = once(first.peer, 'close', {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    await Promise.all([first.client.close(), firstPeerClosed]);

    // Fresh socket 2 sends two more valid records, exhausting the 4-message aggregate window.
    const second = await logPeer(world);
    second.client.ws.send(structuredLogFrame());
    second.client.ws.send(structuredLogFrame());
    await second.client.barrier();
    expect(clientLogger.getDiagnostics()).toMatchObject({
      accepted: 4,
      rateLimited: 0,
      aggregateRateLimited: 0,
    });

    // Fresh socket 3 opens within concurrency cap, sends one valid record, and is terminated by the aggregate cap.
    const third = await logPeer(world, { refused: true });
    const thirdClosed = once(third.client.ws, 'close', {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    const thirdPeerClosed = once(third.peer, 'close', {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    third.client.ws.send(structuredLogFrame());
    const [[thirdCode]] = await Promise.all([thirdClosed, thirdPeerClosed]);
    expect(thirdCode).toBe(1006);

    // Fresh socket 4 still cannot bypass the exhausted aggregate budget, and warning remains bounded to one.
    const fourth = await logPeer(world, { refused: true });
    const fourthClosed = once(fourth.client.ws, 'close', {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    const fourthPeerClosed = once(fourth.peer, 'close', {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    fourth.client.ws.send(structuredLogFrame());
    const [[fourthCode]] = await Promise.all([fourthClosed, fourthPeerClosed]);
    expect(fourthCode).toBe(1006);

    // Gameplay /ws remains open and unaffected while /logs aggregate ingress is saturated.
    const gameplay = wireSocket(world.socketUrl('/ws'));
    await gameplay.open();

    const healthResponse = await fetch(`${world.origin}/health`, {
      signal: AbortSignal.timeout(HANG_GUARD_MS),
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

    const statusResponse = await fetch(`${world.origin}/status`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(HANG_GUARD_MS),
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
    const world = await testWorld({ seed: 59, server: { clientLogger } });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const client = wireSocket(world.socketUrl('/logs'));
      await client.open();
      client.ws.send(paddedFrame);
      await client.barrier();
      await client.close();
    }

    // Third fresh socket pushes total bytes past the aggregate byte cap and is terminated.
    const third = wireSocket(world.socketUrl('/logs'), { refused: true });
    await third.open();
    const closed = once(third.ws, 'close', { signal: AbortSignal.timeout(HANG_GUARD_MS) });
    third.ws.send(paddedFrame);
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
