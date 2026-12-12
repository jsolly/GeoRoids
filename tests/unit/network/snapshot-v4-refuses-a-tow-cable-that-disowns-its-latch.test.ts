import { strict as assert } from 'node:assert';
import { expect, test } from 'vitest';
import { validateSnapshotDto } from '../../../shared/snapshotDto';
import { SnapshotDecoder, SnapshotEncoder } from '../../../shared/snapshotProtocol';
import type { ServerGameSnapshot } from '../../../shared-types';
import { snapshotFixture } from './snapshotFixture';

const INVALID = 'Incomplete or invalid public snapshot DTO';

/** A Hauler on pilot-0 has harpooned asteroid-1 and paid out `restLength` of cable. */
function towingWorld(tick: number, restLength: number): ServerGameSnapshot {
  const world = snapshotFixture(tick);
  const hauler = world.entities[0];
  assert(hauler, 'the fixture has a pilot to tow with');
  hauler.kitId = 'hauler';
  hauler.harpoonTargetId = 'asteroid-1';
  hauler.towCable = { targetId: 'asteroid-1', restLength };
  return world;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

type Row = Record<string, unknown>;

function haulerRow(keyframe: Row): Row {
  const state = keyframe['state'] as { entities: Row[] };
  const row = state.entities[0];
  assert(row, 'the keyframe carries the hauler');
  return row;
}

/** The first entity update of a delta is the hauler's (pilot-0 moves every frame). */
function haulerUpdate(delta: Row): [number, Row, string[]?] {
  const patch = delta['patch'] as {
    collections: { entities: { update: [number, Row, string[]?][] } };
  };
  const first = patch.collections.entities.update[0];
  assert(first && first[0] === 0, 'the delta updates the hauler row');
  return first;
}

function haulerPatch(delta: Row): Row {
  return haulerUpdate(delta)[1];
}

function reader() {
  const decoder = new SnapshotDecoder('diagnostic');
  const send = (text: string) =>
    decoder.readMessage(`{"type":"snapshot","data":${text}}`, {
      acceptSnapshots: true,
    });
  return {
    read: (frame: unknown) => send(JSON.stringify(frame)),
    refusal: (frame: unknown, text = JSON.stringify(frame)): string => {
      const result = send(text);
      assert(result.kind === 'snapshot-rejected', `the frame is refused: ${text.slice(0, 120)}`);
      return result.error.message;
    },
  };
}

test('a towing pilot’s cable reaches teammates in keyframes and deltas', () => {
  const first = new SnapshotEncoder(towingWorld(10, 88));
  const { read } = reader();
  const keyframe = read(first.encode(1));
  assert(keyframe.kind === 'snapshot');
  expect(keyframe.state.entities[0]).toMatchObject({
    harpoonTargetId: 'asteroid-1',
    towCable: { targetId: 'asteroid-1', restLength: 88 },
  });

  // The pilot reels in: the delta carries only the shorter cable.
  const reeled = new SnapshotEncoder(towingWorld(11, 70)).encode(2, {
    sequence: 1,
    state: first.state,
  });
  expect(haulerPatch(reeled as unknown as Row)['towCable']).toEqual({
    targetId: 'asteroid-1',
    restLength: 70,
  });
  const delta = read(reeled);
  assert(delta.kind === 'snapshot');
  expect(delta.state.entities[0]?.towCable).toEqual({
    targetId: 'asteroid-1',
    restLength: 70,
  });
});

test('a keyframe whose cable disowns the latch or has no length is refused whole', () => {
  const keyframe = new SnapshotEncoder(towingWorld(10, 88)).encode(1) as unknown as Row;
  const { read, refusal } = reader();
  const variant = (change: (row: Row) => void): Row => {
    const frame = clone(keyframe);
    change(haulerRow(frame));
    return frame;
  };

  // (a) The cable names a rock the harpoon is not latched to.
  expect(
    refusal(variant((row) => (row['towCable'] = { targetId: 'asteroid-2', restLength: 88 })))
  ).toBe(INVALID);
  // (b) A cable with no latch at all: harpoon released (null) or never sent.
  expect(refusal(variant((row) => (row['harpoonTargetId'] = null)))).toBe(INVALID);
  expect(refusal(variant((row) => delete row['harpoonTargetId']))).toBe(INVALID);
  // (c) A slack-less, inverted or non-numeric cable length.
  for (const restLength of [0, -5, null, '88']) {
    expect(
      refusal(variant((row) => (row['towCable'] = { targetId: 'asteroid-1', restLength })))
    ).toBe(INVALID);
  }
  // NaN cannot cross JSON (it arrives as null above); an overflowing literal arrives as Infinity.
  const text = JSON.stringify(keyframe).replace('"restLength":88', '"restLength":1e999');
  expect(text).toContain('1e999');
  expect(refusal(undefined, text)).toBe(INVALID);
  // A cable missing its target is malformed too.
  expect(refusal(variant((row) => (row['towCable'] = { restLength: 88 })))).toBe(INVALID);

  // None of those refusals poisoned the reader: the true frame still decodes.
  const accepted = read(keyframe);
  assert(accepted.kind === 'snapshot');
  expect(accepted.state.entities[0]?.towCable).toEqual({
    targetId: 'asteroid-1',
    restLength: 88,
  });
});

test('a delta that leaves the cable disowning the latch or without length is refused', () => {
  const first = new SnapshotEncoder(towingWorld(10, 88));
  const keyframe = first.encode(1);
  const baseline = { sequence: 1, state: first.state };
  const reeled = new SnapshotEncoder(towingWorld(11, 70)).encode(2, baseline) as unknown as Row;
  const { read, refusal } = reader();
  const accepted = read(keyframe);
  assert(accepted.kind === 'snapshot');
  const variant = (change: (patch: Row) => void): Row => {
    const frame = clone(reeled);
    change(haulerPatch(frame));
    return frame;
  };

  // (a) The cable is re-pointed at another rock while the harpoon holds asteroid-1.
  expect(
    refusal(variant((patch) => (patch['towCable'] = { targetId: 'asteroid-2', restLength: 70 })))
  ).toBe(INVALID);
  // (b) The harpoon lets go (null, or the field cleared) but the cable stays.
  expect(refusal(variant((patch) => (patch['harpoonTargetId'] = null)))).toBe(INVALID);
  const cleared = clone(reeled);
  haulerUpdate(cleared)[2] = ['harpoonTargetId'];
  expect(refusal(cleared)).toBe(INVALID);
  // (c) The cable is reeled to nothing, inverted or loses its number.
  for (const restLength of [0, -5, null]) {
    expect(
      refusal(variant((patch) => (patch['towCable'] = { targetId: 'asteroid-1', restLength })))
    ).toBe(INVALID);
  }

  // Each refusal left the baseline intact: the true delta still applies on top of it.
  const applied = read(reeled);
  assert(applied.kind === 'snapshot');
  expect(applied.state.entities[0]?.towCable).toEqual({
    targetId: 'asteroid-1',
    restLength: 70,
  });
  // And a release that drops cable and latch together is accepted.
  const released = towingWorld(12, 70);
  const hauler = released.entities[0];
  assert(hauler);
  hauler.harpoonTargetId = null;
  hauler.towCable = null;
  const freed = read(
    new SnapshotEncoder(released).encode(3, {
      sequence: 2,
      state: new SnapshotEncoder(towingWorld(11, 70)).state,
    })
  );
  assert(freed.kind === 'snapshot');
  expect(freed.state.entities[0]).toMatchObject({
    harpoonTargetId: null,
    towCable: null,
  });
});

test('the shared rule refuses a NaN cable length held in memory', () => {
  const world = towingWorld(10, 88);
  const hauler = world.entities[0];
  assert(hauler?.towCable);
  validateSnapshotDto(world);
  hauler.towCable.restLength = Number.NaN;
  expect(() => validateSnapshotDto(world)).toThrow(INVALID);
});
