/* @vitest-environment node */

import { expect, test } from 'vitest';
import { WebSocket } from 'ws';
import { SNAPSHOT_VERSION, SnapshotDecoder } from '../../shared/snapshotProtocol';
import { nextMessage, testWorld, wireSocket } from './server.helpers';

test('A pilot can refresh an out-of-date page, told so before a game socket opens, and play once refreshed', async () => {
  const world = await testWorld({ seed: 47 });
  const origin = world.origin.replace('http:', 'ws:');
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
    const stale = wireSocket(`${origin}${path}`, { refused: true });
    let opened = false;
    stale.ws.on('open', () => {
      opened = true;
    });
    await expect(stale.open()).rejects.toThrow('426');
    expect(stale.failures).toHaveLength(1);
    expect(stale.failures[0]?.message).toContain('426');
    expect(opened).toBe(false);
    expect(world.engine.getPlayerCount()).toBe(0);
  }

  const updated = wireSocket(world.socketUrl('/ws'));
  await updated.open();
  const joined = nextMessage(updated, 'joined');
  const firstFrame = updated.waitFor(
    () => updated.wireMessages.find(({ message }) => message.type === 'snapshot'),
    'first snapshot'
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
  const first = (await firstFrame).raw;
  expect(JSON.parse(first)).toMatchObject({ data: { version: 4, kind: 'keyframe' } });
  const applied = decoder.readMessage(first, { acceptSnapshots: true });
  if (applied.kind !== 'snapshot') {
    throw new Error('The refreshed pilot could not apply its first v4 world');
  }
  expect(applied.metadata.tick).toBe(applied.state.gameTime);
  expect(applied.state.entities.map((entity) => entity.id)).toContain('current-pilot');
  const logs = wireSocket(world.socketUrl('/logs'));
  await logs.open();
  expect(logs.ws.readyState).toBe(WebSocket.OPEN);
});

test('A pilot can learn to refresh when their join offers a missing, retired or future snapshot version', async () => {
  const world = await testWorld({ seed: 47 });
  for (const offer of [undefined, 1, 2, 3, SNAPSHOT_VERSION + 1, String(SNAPSHOT_VERSION)]) {
    const socket = wireSocket(world.socketUrl('/ws'));
    await socket.open();
    expect(socket.ws.readyState).toBe(WebSocket.OPEN);
    const error = nextMessage(socket, 'error');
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
      refusal: 'outdated-page',
    });
    expect(world.engine.getPlayerCount()).toBe(0);
  }
});
