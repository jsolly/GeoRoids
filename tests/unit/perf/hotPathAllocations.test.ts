import { expect, onTestFinished, test, vi } from 'vitest';
import type { AsteroidData } from '../../../shared-types';
import { Player } from '../../../src/entities/player/Player';
import { advanceRemotePlayerShips } from '../../../src/entities/player/remoteLasers';
import { Roid } from '../../../src/entities/roid/Roid';

import { MotionDiagnostics } from '../../../src/network/prediction/motionDiagnostics';
import { INTERPOLATION_DELAY_TICKS, NetClock } from '../../../src/network/prediction/netClock';
import { RockMotion } from '../../../src/network/prediction/rockMotion';
import {
  applyAsteroidRow,
  createAsteroidFieldSyncScratch,
  partitionAsteroidSnapshot,
} from '../../../src/network/services/asteroidFieldSync';
import { PlayerListCache } from '../../../src/network/services/playerListCache';
import {
  fillSnapshotEntityIds,
  pruneStaleRemotePlayers,
} from '../../../src/network/services/playerPresence';

function roid(id: string, x: number, y: number): AsteroidData {
  return {
    id,
    position: { x, y },
    velocity: { x: 1, y: 0 },
    size: 20,
    jaggedness: 0.5,
    rotation: 0,
    angularVelocity: 0,
    health: 10,
    maxHealth: 10,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

/**
 * Steady-state apply/loop budget: after warmup, 120 ticks must keep the same
 * player list, snapshot set, partition buffers, and entity vectors.
 */
test('120 gameState-style apply ticks reuse lists, sets, and entity vectors', () => {
  const monotonic = vi.spyOn(performance, 'now').mockReturnValue(0);
  onTestFinished(() => monotonic.mockRestore());
  const cache = new PlayerListCache<Player>();
  const snapshotIds = new Set<string>();
  const scratch = createAsteroidFieldSyncScratch();
  const belt: { id: string }[] = [];
  const remote = new Player({
    id: 'remote',
    name: 'Castle',
    type: 'remote',
  });
  const players = new Map<string, Player>([['remote', remote]]);
  const localRoid = new Roid({ ...roid('server-asteroid-0', 1, 2), velocity: { x: 0, y: 0 } });

  const firstList = cache.allPlayers(players);
  const firstPosition = remote.ship.position;
  const firstVelocity = remote.ship.velocity;
  const firstRoidPosition = localRoid.position;
  const firstRoidVelocity = localRoid.velocity;
  const firstCreated = scratch.created;

  const clock = new NetClock();
  const rocks = new RockMotion(new MotionDiagnostics());
  for (let tick = 0; tick < 120; tick++) {
    const entities = [{ id: 'remote' }];
    fillSnapshotEntityIds(entities, snapshotIds);
    clock.noteSnapshot(tick);
    remote.updateFromServer(
      {
        position: { x: tick, y: -tick },
        velocity: { x: 0.5, y: 0.25 },
        angle: tick * 0.01,
      },
      { tick, renderTick: clock.interpolationTick() }
    );
    expect(pruneStaleRemotePlayers(players, snapshotIds)).toBe(0);
    expect(cache.allPlayers(players)).toBe(firstList);
    clock.advanceFrame();
    advanceRemotePlayerShips(firstList, clock.interpolationTick());

    const live = roid('server-asteroid-0', tick, -tick);
    const partitioned = partitionAsteroidSnapshot([live], belt, scratch);
    if (tick === 0) {
      expect(partitioned.created).toHaveLength(1);
      belt.push({ id: live.id });
    } else {
      expect(partitioned.updated).toHaveLength(1);
      applyAsteroidRow(localRoid, live);
    }
    rocks.receive(localRoid, live, tick);
    rocks.step({ clock, hull: undefined, remoteCargo: new Set() });

    expect(scratch.created).toBe(firstCreated);
    expect(remote.ship.position).toBe(firstPosition);
    expect(remote.ship.velocity).toBe(firstVelocity);
    expect(localRoid.position).toBe(firstRoidPosition);
    expect(localRoid.velocity).toBe(firstRoidVelocity);
  }

  // Remote presentation reaches the last snapshot on its timeline, while the
  // entity vectors must stay owned through both apply and frame ticks.
  for (let frame = 0; frame < INTERPOLATION_DELAY_TICKS - 1; frame++) {
    clock.advanceFrame();
    advanceRemotePlayerShips(firstList, clock.interpolationTick());
    rocks.step({ clock, hull: undefined, remoteCargo: new Set() });
    expect(remote.ship.position).toBe(firstPosition);
    expect(remote.ship.velocity).toBe(firstVelocity);
  }
  expect(firstPosition.x).toBeCloseTo(119, 10);
  expect(firstPosition.y).toBeCloseTo(-119, 10);
  expect(firstVelocity).toEqual({ x: 0.5, y: 0.25 });
  expect(firstRoidPosition.x).toBeCloseTo(119, 10);
  expect(firstRoidPosition.y).toBeCloseTo(-119, 10);
  expect(firstList).toHaveLength(1);
});

test('120 predicted rock frames reuse each live roid vector pair and advance their known positions', () => {
  const clock = new NetClock();
  clock.noteSnapshot(0);
  const rocks = new RockMotion(new MotionDiagnostics());
  const first = new Roid({ ...roid('first-moving-rock', 10, 4), velocity: { x: 1, y: -0.5 } });
  // Clear of each other, so no rock-on-rock contact moves them off their drift.
  const second = new Roid({ ...roid('second-moving-rock', -40, 8), velocity: { x: -1, y: 0.25 } });
  rocks.receive(first, { ...roid('first-moving-rock', 10, 4), velocity: { x: 1, y: -0.5 } }, 0);
  rocks.receive(second, { ...roid('second-moving-rock', -40, 8), velocity: { x: -1, y: 0.25 } }, 0);
  const hull = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    kitId: 'scout' as const,
    harpoonTargetId: null,
    exploding: false,
    health: 100,
  };
  const positions = [first.position, second.position];
  const velocities = [first.velocity, second.velocity];
  const frame = { clock, hull, remoteCargo: new Set<string>() };
  for (let tick = 0; tick < 120; tick++) {
    clock.advanceFrame();
    rocks.step(frame);
    rocks.present();
  }
  expect(rocks.predicted()).toHaveLength(2);
  expect(first.position).toBe(positions[0]);
  expect(first.velocity).toBe(velocities[0]);
  expect(second.position).toBe(positions[1]);
  expect(second.velocity).toBe(velocities[1]);
  expect(first.position.x).toBeCloseTo(130, 10);
  expect(first.position.y).toBeCloseTo(-56, 10);
  expect(second.position.x).toBeCloseTo(-160, 10);
  expect(second.position.y).toBeCloseTo(38, 10);
});
