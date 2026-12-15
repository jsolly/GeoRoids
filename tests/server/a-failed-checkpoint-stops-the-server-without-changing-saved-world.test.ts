/* @vitest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, onTestFinished, test, vi } from 'vitest';
import { WebSocket } from 'ws';
import { WorldStore } from '../../server/world/WorldStore';
import { logger } from '../../setup/serverLogger';
import { createGuestKey, createPageSessionId } from '../../shared/pilotResume';
import { SNAPSHOT_VERSION } from '../../shared/snapshotProtocol';
import type { AsteroidData } from '../../shared-types';
import { WireClient } from '../helpers/wire-client';
import { testWorld } from './server.helpers';

function asteroid(id: string, position: { x: number; y: number }): AsteroidData {
  return {
    id,
    position,
    velocity: { x: 0, y: 0 },
    size: 25,
    jaggedness: 0.2,
    rotation: 0,
    angularVelocity: 0,
    health: 75,
    maxHealth: 75,
    vertices: 4,
    offsets: [1, 1, 1, 1],
    material: 'metal',
    surveyedBy: ['scout'],
    phenomenon: {
      kind: 'reflective',
      clusterId: id,
      energy: 0,
      maxEnergy: 6,
    },
  };
}

// Kept from main's suite (jsolly/GeoRoids#1097), which John curated: the one scenario that makes a
// world write fail, because nothing else shows an operator that a failed commit stops gameplay and
// leaves the saved world as it was. It runs on the manual loop: no frame passes unless it is
// stepped, and every wait is on the writer or the server, never on elapsed time.

test('An operator can trust a failed save to leave the saved world untouched and stop gameplay', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'georoids-rollback-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'world.sqlite');
  const world = await testWorld({
    seed: 19,
    path,
    scene: {
      pilots: [{ name: 'Miner', kit: 'scout', key: createGuestKey(), page: createPageSessionId() }],
    },
  });
  const db = new DatabaseSync(path);
  onTestFinished(() => db.close());
  const engine = world.engine;
  const miner = world.pilot('Miner');
  const target: AsteroidData = {
    ...asteroid('rollback-target', { x: 500, y: 500 }),
    material: 'rubble' as const,
    size: 50,
  };
  delete target.phenomenon;
  engine.asteroidLifecycle.insert(target);
  // The miner has earned points already, so the saved world holds the miner's row.
  expect(engine.pilotLedger.awardPoints(miner.id, 5)).toBe(5);
  await world.save();
  const read = () => ({
    world: db.prepare('SELECT * FROM world ORDER BY id').all(),
    sectors: db.prepare('SELECT * FROM sectors ORDER BY id').all(),
    pilots: db.prepare('SELECT * FROM pilots ORDER BY id').all(),
  });
  const before = read();
  // World and sector statements run first; fail the later score write.
  db.exec(
    "CREATE TRIGGER fail_score BEFORE INSERT ON pilots BEGIN SELECT RAISE(ABORT, 'injected score write failure'); END"
  );
  // The rock is mined out in memory; the next flush carries that to the worker, whose failed
  // transaction rolls the whole batch back together.
  const errorLog = vi.spyOn(logger, 'error');
  engine.asteroidLifecycle.remove(target.id);
  expect(engine.asteroidManager.getAsteroid(target.id)).toBeUndefined();
  // The miner's score changes in the same batch, so the batch reaches the failing score write;
  // on the stepped clock no time passes, so nothing else would rewrite the pilot's row.
  expect(engine.pilotLedger.awardPoints(miner.id, 10)).toBe(15);
  await world.save();
  expect(read()).toEqual(before);
  expect(engine.checkpointer.healthy()).toBe(false);
  // The operator gets the store's own reason once, not only the wrapper.
  const failures = errorLog.mock.calls.filter(
    ([category, event]) => category === 'WORLD' && event === 'world_persistence_failed'
  );
  expect(failures).toHaveLength(1);
  const failure = failures[0]?.[2] as { error: Error; persistence: { failed: boolean } };
  expect(failure.error.message).toContain('injected score write failure');
  expect(failure.persistence).toMatchObject({ mode: 'worker', failed: true });
  errorLog.mockRestore();
  const health = await world.health();
  expect(health.status).toBe(503);
  const healthBody = health.body;
  expect(healthBody).toMatchObject({
    status: 'unhealthy',
    world: { players: 1, persistence: { failed: true } },
  });
  expect(healthBody).not.toHaveProperty('players');
  // The operator status JSON reports the same outage instead of a fixed healthy answer.
  const status = await fetch(`${world.origin}/status`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  expect(status.status).toBe(503);
  expect(await status.json()).toMatchObject({
    server: { status: 'unhealthy' },
    websockets: { game: { status: 'unavailable' }, logs: { status: 'available' } },
  });
  // A pilot opening the game now is turned away instead of joining a world that cannot save.
  const blocked = new WireClient(new WebSocket(world.socketUrl()));
  onTestFinished(() => blocked.close());
  await blocked.open();
  blocked.send({
    type: 'join',
    data: {
      id: 'blocked',
      name: 'Blocked pilot',
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
    },
  });
  const refusal = await blocked.waitFor(
    () => blocked.messages.find((message) => message.type === 'error'),
    'the join is refused'
  );
  expect(refusal.data).toBe('World storage unavailable; server restarting');
  expect(blocked.messages.some((message) => message.type === 'joined')).toBe(false);
  expect(engine.getPlayer('blocked')).toBeUndefined();
  await expect(world.step(1)).rejects.toThrow('Persistent world checkpoint failed');
  // Even if the underlying fault clears, this process cannot commit its unacknowledged state.
  db.exec('DROP TRIGGER fail_score');
  await expect(world.shutdown()).rejects.toThrow('Persistent world checkpoint failed');
  const reopened = new WorldStore(path);
  try {
    expect([...reopened.loadSectors().values()].flat().some((rock) => rock.id === target.id)).toBe(
      true
    );
    expect(reopened.loadPilots().find((row) => row.id === miner.id)?.score).toBe(5);
    expect(read()).toEqual(before);
  } finally {
    reopened.close();
  }
});
