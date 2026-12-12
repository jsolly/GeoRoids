import { strict as assert } from 'node:assert';
import { expect, test } from 'vitest';
import {
  SNAPSHOT_VERSION,
  SnapshotDecoder,
  SnapshotEncoder,
} from '../../../shared/snapshotProtocol';
import { RecordingSocket } from '../../support/recordingSocket';
import { GameServerWorld, useQuietServerConsole } from '../scenarios/support/gameServerWorld';
import { snapshotFixture } from './snapshotFixture';

useQuietServerConsole();

function record(value: unknown): Record<string, unknown> {
  assert(value !== null && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

test('the server refuses a cached v3 client’s join and stamps every v4 world with its tick', () => {
  expect(SNAPSHOT_VERSION).toBe(4);
  const world = new GameServerWorld();
  try {
    const cached = new RecordingSocket();
    world.core.handleClientMessage(
      {
        type: 'join',
        id: 'cached-tab',
        data: {
          name: 'Cached tab',
          position: { x: 0, y: 0 },
          snapshotVersion: 3,
          asteroidInteractions: 1,
          explorationVersion: 1,
          cooperativeVersion: 1,
        },
      },
      cached
    );
    expect(cached.lastReceived('error')?.data).toBe('Client update required; refresh GeoRoids');
    expect(cached.received('joined')).toEqual([]);
    expect(cached.received('snapshot')).toEqual([]);
    expect(world.engine.getPlayerCount()).toBe(0);

    // A current page joins and plays: its worlds are v4 and name their tick.
    const pilot = world.join('Pilot', { x: 0, y: 0 });
    expect(world.engine.getPlayerCount()).toBe(1);
    const first = record(pilot.socket.lastReceived('snapshot')?.data);
    expect(first['version']).toBe(4);
    expect(first['tick']).toBe(world.gameTime());
    for (let frame = 0; frame < 3; frame++) {
      world.engine.advanceOneFrame();
    }
    world.broadcastGameState();
    const later = record(pilot.socket.lastReceived('snapshot')?.data);
    expect(later['kind']).toBe('delta');
    expect(later['tick']).toBe((first['tick'] as number) + 3);
    expect(world.snapshot(pilot).gameTime).toBe(later['tick']);
  } finally {
    world.dispose();
  }
});

test('a v4 pilot refuses frames from another version, without a tick, or whose tick disagrees', () => {
  const state = snapshotFixture(10);
  const encoder = new SnapshotEncoder(state);
  const keyframe = encoder.encode(1);
  expect(keyframe).toMatchObject({ version: 4, tick: 10, kind: 'keyframe' });
  const decoder = new SnapshotDecoder('diagnostic');
  const read = (frame: unknown) =>
    decoder.readMessage(JSON.stringify({ type: 'snapshot', data: frame }), {
      acceptSnapshots: true,
    });
  const refused = (frame: unknown): string => {
    const result = read(frame);
    assert(result.kind === 'snapshot-rejected', 'the frame is refused');
    return result.error.message;
  };

  expect(refused({ ...keyframe, version: 3 })).toBe('Unsupported or malformed snapshot');
  const { tick: _tick, ...unstamped } = keyframe;
  expect(refused(unstamped)).toBe('Unsupported or malformed snapshot');
  expect(refused({ ...keyframe, tick: 10.5 })).toBe('Unsupported or malformed snapshot');
  expect(refused({ ...keyframe, tick: 11 })).toBe('Snapshot tick does not match its state');

  const accepted = read(keyframe);
  assert(accepted.kind === 'snapshot');
  expect(accepted.metadata).toMatchObject({ sequence: 1, tick: 10 });
  expect(accepted.state.gameTime).toBe(10);

  // A delta continues its baseline's timeline; it never moves time backwards.
  const next = new SnapshotEncoder(snapshotFixture(12));
  const delta = next.encode(2, { sequence: 1, state: encoder.state });
  expect(delta).toMatchObject({ kind: 'delta', tick: 12 });
  const backwards = new SnapshotEncoder(snapshotFixture(9)).encode(2, {
    sequence: 1,
    state: encoder.state,
  });
  expect(refused(backwards)).toBe('Snapshot tick moved backwards');
  const rejected = read(backwards);
  assert(rejected.kind === 'snapshot-rejected');
  expect(rejected.metadata).toMatchObject({ sequence: 2, tick: 9 });
  const advanced = read(delta);
  assert(advanced.kind === 'snapshot');
  expect(advanced.state.gameTime).toBe(12);
});
