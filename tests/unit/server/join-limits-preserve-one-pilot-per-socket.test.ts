/* @vitest-environment node */

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WebSocketCore } from '../../../server/communication/WebSocketCore';
import { GameEngine } from '../../../server/core/GameEngine';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { RecordingSocket } from '../../support/recordingSocket';

let engine: GameEngine;
let core: WebSocketCore;
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

beforeEach(() => {
  engine = new GameEngine(17);
  core = new WebSocketCore(engine);
});
afterEach(() => engine.stopGameLoop());
function transport() {
  const socket = new RecordingSocket();
  vi.spyOn(socket, 'close');
  return {
    socket,
    replies() {
      return socket.inbox.filter(
        (message) => message.type === 'joined' || message.type === 'error'
      );
    },
  };
}
function join(socket: RecordingSocket, id: string, name = id) {
  core.handleClientMessage(
    {
      type: 'join',
      data: {
        id,
        name,
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: 1,
        explorationVersion: 1,
      },
    },
    socket
  );
}

test.each([
  ['x'.repeat(129), 'Pilot'],
  ['pilot', 'é'.repeat(33)],
  ['pilot\nforged', 'Pilot'],
])('oversized or control-bearing identity %s is rejected before entering the world', (id, name) => {
  const { socket, replies } = transport();
  join(socket, id, name);
  expect(engine.getPlayerCount()).toBe(0);
  expect(replies().map((reply) => reply.type)).toEqual(['error']);
  expect(replies()[0]?.data).toBe('Player ID or name is missing or invalid');
});

test('a current-capability join reaches pilot admission on its own socket', () => {
  const { socket, replies } = transport();
  join(socket, 'admitted', 'Pilot');
  expect(engine.getPlayer('admitted')?.ws).toBe(socket);
  expect(engine.getPlayerCount()).toBe(1);
  expect(replies().map((reply) => reply.type)).toEqual(['joined']);
});

test('a full server refuses a new pilot without disturbing the existing population', () => {
  for (let i = 0; i < 100; i++) {
    engine.addPlayer(`pilot-${i}`, `Pilot ${i}`, transport().socket, { x: 0, y: 0 });
  }
  const { socket, replies } = transport();
  join(socket, 'overflow');
  expect(engine.getPlayerCount()).toBe(100);
  expect(engine.getPlayer('overflow')).toBeUndefined();
  expect(replies().map((reply) => reply.type)).toEqual(['error']);
  expect(replies()[0]?.data).toBe('The game server is full');
});

test('a case-variant name cannot bypass the full-server player cap', () => {
  for (let i = 0; i < 100; i++) {
    engine.addPlayer(`pilot-${i}`, i === 0 ? 'Pilot' : `Pilot ${i}`, transport().socket, {
      x: 0,
      y: 0,
    });
  }
  const { socket, replies } = transport();

  join(socket, 'attacker', 'pilot');

  expect(engine.getPlayerCount()).toBe(100);
  expect(engine.getPlayer('attacker')).toBeUndefined();
  expect(replies().map((reply) => reply.type)).toEqual(['error']);
  expect(replies()[0]?.data).toBe('Another pilot is flying under that name');
});

test('a keyless join cannot take a current pilot id, and the pilot guest key moves it to a new socket', () => {
  const owner = transport();
  const data = {
    id: 'owner',
    name: 'Owner',
    asteroidInteractions: 1,
    explorationVersion: 1,
    snapshotVersion: SNAPSHOT_VERSION,
  };
  core.handleClientMessage({ type: 'join', data }, owner.socket);
  const joined = owner.replies().find((reply) => reply.type === 'joined');
  if (!joined || !isRecord(joined.data) || typeof joined.data['resumeToken'] !== 'string') {
    throw new Error('Expected a joined reply with a guest key');
  }
  // A cached client's first join keeps the id it asked for, and the server makes its key.
  expect(joined.data['id']).toBe('owner');
  const key = joined.data['resumeToken'];
  const other = transport();
  core.handleClientMessage({ type: 'join', data: { ...data, name: 'Other' } }, other.socket);
  expect(other.replies().map((reply) => reply.data)).toEqual([
    'This pilot id is taken; refresh GeoRoids',
  ]);
  expect(engine.getPlayer('owner')?.ws).toBe(owner.socket);
  expect(owner.socket.close).not.toHaveBeenCalled();
  const resumed = transport();
  core.handleClientMessage({ type: 'join', data: { ...data, resumeToken: key } }, resumed.socket);
  expect(engine.getPlayer('owner')?.ws).toBe(resumed.socket);
  expect(resumed.replies().map((reply) => reply.type)).toEqual(['joined']);
  expect(owner.socket.close).toHaveBeenCalledWith(4001, 'Session moved to another socket');
});
