/* @vitest-environment node */

import { once } from 'node:events';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import * as serverLogging from '../../setup/serverLogger';
import { HANG_GUARD_MS } from '../helpers/hang-guard';
import { openWebSocket, testWorld } from './server.helpers';

afterEach(() => {
  vi.restoreAllMocks();
});

test.for([
  { written: true, answer: 'it was written' },
  { written: false, answer: 'it was not' },
])(
  'An operator can ask a test server for a diagnostic log write and learn that $answer',
  async ({ written }) => {
    vi.spyOn(serverLogging, 'writeServerDiagnostic').mockResolvedValue(written);
    const { origin } = await testWorld({ seed: 37 });
    const response = await fetch(`${origin}/test-server-log`, {
      method: 'POST',
      signal: AbortSignal.timeout(HANG_GUARD_MS),
    });
    expect(response.status).toBe(written ? 200 : 503);
    expect(await response.json()).toMatchObject({ status: written ? 'success' : 'error' });
  }
);

test('An operator can stop the server once however often a deploy asks, and every game socket closes', async () => {
  const world = await testWorld({ seed: 37 });
  const server = world.server;
  const socket = await openWebSocket(world.socketUrl());
  const stopped = vi.spyOn(server.gameEngine, 'stopGameLoop');
  const closed = once(socket, 'close');
  const shutdown = server.close();
  expect(server.close()).toBe(shutdown);
  await shutdown;
  const [code] = await closed;
  expect(code).toBe(1001);
  expect(stopped).toHaveBeenCalledOnce();
  expect(server.httpServer.listening).toBe(false);
  expect(server.wss.clients.size).toBe(0);
});

test('An operator can read a production server’s health while its diagnostic log route stays closed', async () => {
  const write = vi.spyOn(serverLogging, 'writeServerDiagnostic').mockResolvedValue(true);
  const { origin } = await testWorld({ seed: 37, server: { nodeEnv: 'production' } });
  const diagnostic = await fetch(`${origin}/test-server-log`, {
    method: 'POST',
    signal: AbortSignal.timeout(HANG_GUARD_MS),
  });
  expect(diagnostic.status).toBe(404);
  expect(write).not.toHaveBeenCalled();
  const status = await fetch(`${origin}/status`, {
    headers: { Accept: 'text/html' },
    signal: AbortSignal.timeout(HANG_GUARD_MS),
  });
  expect(await status.text()).not.toContain('id="serverLogBtn"');
  const health = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(HANG_GUARD_MS) });
  expect(health.status).toBe(200);
  const body = await health.json();
  expect(body).toMatchObject({
    status: 'healthy',
    world: { players: 0, loop: { stalls: 0 } },
    logging: { activeLogClients: 0 },
  });
  expect(body).not.toHaveProperty('players');
});

test('An operator can rely on a development server refusing a log write from a peer posing as loopback', async () => {
  const write = vi.spyOn(serverLogging, 'writeServerDiagnostic').mockResolvedValue(true);
  const { server } = await testWorld({ seed: 37, server: { nodeEnv: 'development' } });
  const peer = new Socket();
  Object.defineProperty(peer, 'remoteAddress', { value: '192.0.2.10' });
  const request = new IncomingMessage(peer);
  request.method = 'POST';
  request.url = '/test-server-log';
  request.headers['x-forwarded-for'] = '127.0.0.1';
  const response = new ServerResponse(request);
  try {
    server.httpServer.emit('request', request, response);
    expect(response.statusCode).toBe(404);
    expect(response.writableEnded).toBe(true);
    expect(write).not.toHaveBeenCalled();
  } finally {
    peer.destroy();
  }
});

test('An operator can read the connected log clients and the log writer’s counters from /status', async () => {
  const { origin } = await testWorld({ seed: 37 });
  await openWebSocket(`${origin.replace('http:', 'ws:')}/logs`);
  const status = await fetch(`${origin}/status`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(HANG_GUARD_MS),
  });
  expect(status.status).toBe(200);
  const body = await status.json();
  expect(body).toMatchObject({
    server: { status: 'healthy' },
    websockets: { game: { status: 'available' } },
    connections: {
      activeLogClients: 1,
      maxConcurrentLogSockets: expect.any(Number),
    },
    logging: {
      activeLogClients: 1,
      clientIngress: {
        accepted: expect.any(Number),
        rateLimited: expect.any(Number),
        aggregateRateLimited: expect.any(Number),
        framesDiscardedAfterClose: expect.any(Number),
        queueFullRecords: expect.any(Number),
        writeFailedRecords: expect.any(Number),
        clientReportedLostLocally: expect.any(Number),
        clientReportedUnsentAtClose: expect.any(Number),
        writeErrors: expect.any(Number),
      },
      connectionAdmission: {
        logUpgradesRateLimited: 0,
        logUpgradesConcurrencyLimited: 0,
        gameplayUpgradesRateLimited: 0,
      },
      gameplayIngress: { rejected: 0, disconnected: 0 },
      serverWriter: {
        queuedBytes: expect.any(Number),
        droppedRecords: expect.any(Number),
        writeErrors: expect.any(Number),
      },
    },
  });
});
