/* @vitest-environment node */
import { expect, test } from 'vitest';
import { WebSocket } from 'ws';
import { ClientLogger } from '../../server/services/ClientLogger';
import { createLogRecord, stringifyLogRecord } from '../../shared/logRecords';
import { WireClient } from '../helpers/wire-client';
import { testWorld } from './server.helpers';

// A game page forwards its own log records to the server over /logs, the only log ingress, so an
// operator reads a pilot's client log beside the server's. What /logs refuses (oversized,
// malformed, retired or over-quota frames, and too many sockets) is stated in
// docs/diagnostics.md and guarded by the operator scenarios main's suite kept in
// log-websockets-reject-invalid-or-oversized-messages.test.ts.

test('A pilot can have their page forward a structured log record through /logs', async () => {
  const world = await testWorld({ seed: 59 });
  const before = ClientLogger.getDiagnostics();
  const logs = new WireClient(new WebSocket(world.socketUrl('/logs')));
  await logs.open();

  logs.send({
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
  // The server reads the record before it answers the ping that follows it.
  await logs.barrier();

  expect(logs.ws.readyState).toBe(WebSocket.OPEN);
  expect(ClientLogger.getDiagnostics().accepted).toBe(before.accepted + 1);
  expect(await ClientLogger.flushPending(Number.POSITIVE_INFINITY)).toBe(true);
  await logs.close();
  logs.assertHealthy();
});
