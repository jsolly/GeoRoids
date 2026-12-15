/* @vitest-environment node */

import { afterEach, expect, test } from 'vitest';
import { WebSocket } from 'ws';
import { createServerInstance } from '../../server/createServer';
import { SNAPSHOT_VERSION, SnapshotDecoder } from '../../shared/snapshotProtocol';
import { closePlayerMotionScenario } from '../helpers/scenario-cleanup';
import { WireClient } from '../helpers/wire-client';

let server: ReturnType<typeof createServerInstance> | undefined;
const clients: WireClient[] = [];
const rejected = new Set<WireClient>();
function connect(port: number, path: string): WireClient {
  const client = new WireClient(new WebSocket(`ws://127.0.0.1:${port}${path}`));
  clients.push(client);
  return client;
}
function receive(client: WireClient, type: string): Promise<unknown> {
  const after = client.mark();
  return client.waitFor(
    () => client.messages.slice(after).find((message) => message.type === type),
    type,
    15_000
  );
}
afterEach(async () => {
  try {
    await closePlayerMotionScenario({
      clients: clients.map((client) => ({
        async close() {
          await client.close();
          if (!rejected.has(client)) {
            client.assertHealthy();
          }
        },
      })),
      server,
    });
  } finally {
    clients.length = 0;
    rejected.clear();
    server = undefined;
  }
});

test('the server rejects stale gameplay clients before open and accepts a refreshed pilot', async () => {
  server = createServerInstance({ port: 0, nodeEnv: 'test', loop: 'manual', seed: 47 });
  const port = await server.listening;
  for (const path of [
    '/ws',
    '/ws?asteroidInteractions=1&explorationVersion=1',
    '/ws?snapshotVersion=1&asteroidInteractions=1&explorationVersion=1',
    '/ws?snapshotVersion=2&asteroidInteractions=1&explorationVersion=1',
    // A tab still running the snapshot-v3 client.
    '/ws?snapshotVersion=3&asteroidInteractions=1&explorationVersion=1',
    '/other?snapshotVersion=1&asteroidInteractions=1&explorationVersion=1',
    `/ws?snapshotVersion=${SNAPSHOT_VERSION + 1}&asteroidInteractions=1&explorationVersion=1`,
    `/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=2`,
    `/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1`,
    `/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=2`,
  ]) {
    const stale = connect(port, path);
    let opened = false;
    stale.ws.on('open', () => {
      opened = true;
    });
    rejected.add(stale);
    await expect(stale.open()).rejects.toThrow('426');
    expect(stale.failures).toHaveLength(1);
    expect(stale.failures[0]?.message).toContain('426');
    expect(opened).toBe(false);
    expect(server.gameEngine.getPlayerCount()).toBe(0);
  }

  const updated = connect(
    port,
    `/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=1`
  );
  await updated.open();
  const joined = receive(updated, 'joined');
  const world = updated.waitFor(
    () => updated.wireMessages.find(({ message }) => message.type === 'snapshot'),
    'first snapshot',
    15_000
  );
  updated.send({
    type: 'join',
    data: {
      id: 'current-pilot',
      name: 'Current pilot',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
    },
  });
  expect(await joined).toMatchObject({
    type: 'joined',
    data: {
      id: 'current-pilot',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
    },
  });
  // The refreshed pilot plays: its first world is a v4 frame stamped with the server tick.
  const decoder = new SnapshotDecoder('live');
  const first = (await world).raw;
  expect(JSON.parse(first)).toMatchObject({ data: { version: 4, kind: 'keyframe' } });
  const applied = decoder.readMessage(first, { acceptSnapshots: true });
  if (applied.kind !== 'snapshot') {
    throw new Error('The refreshed pilot could not apply its first v4 world');
  }
  expect(applied.metadata.tick).toBe(applied.state.gameTime);
  expect(applied.state.entities.map((entity) => entity.id)).toContain('current-pilot');
  const logs = connect(port, '/logs');
  await logs.open();
  expect(logs.ws.readyState).toBe(WebSocket.OPEN);
});

test('a current gameplay socket rejects missing, retired and future snapshot join offers', async () => {
  server = createServerInstance({ port: 0, nodeEnv: 'test', loop: 'manual', seed: 47 });
  const port = await server.listening;
  for (const offer of [undefined, 1, 2, 3, SNAPSHOT_VERSION + 1, String(SNAPSHOT_VERSION)]) {
    const socket = connect(
      port,
      `/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=1`
    );
    await socket.open();
    expect(socket.ws.readyState).toBe(WebSocket.OPEN);
    const error = receive(socket, 'error');
    socket.send({
      type: 'join',
      data: {
        id: 'stale-pilot',
        name: 'Stale pilot',
        asteroidInteractions: 1,
        explorationVersion: 1,
        ...(offer === undefined ? {} : { snapshotVersion: offer }),
      },
    });
    await expect(error).resolves.toMatchObject({
      type: 'error',
      data: 'Client update required; refresh GeoRoids',
    });
    expect(server.gameEngine.getPlayerCount()).toBe(0);
  }
});
