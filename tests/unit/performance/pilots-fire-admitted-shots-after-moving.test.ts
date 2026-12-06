/* @vitest-environment node */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { expect, test } from 'vitest';
import { Pilot } from '../../../benchmarks/pilot';
import { createServerInstance } from '../../../server/createServer';
import { GAME, LASER } from '../../../shared/constants/gameplay';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { parkSatellitePickups } from '../../support/satellitePickups';

test('a benchmark pilot moves and fires a shot that the authoritative world publishes', async () => {
  const server = createServerInstance({ port: 0, nodeEnv: 'test', seed: 42 });
  server.gameEngine.stopGameLoop();
  server.wsCore.stopPeriodicGameStateBroadcast();
  const port = await server.listening;
  const failures: unknown[] = [];
  const pilot = new Pilot(0, {
    url: new URL(
      `ws://127.0.0.1:${port}/ws?snapshotVersion=${SNAPSHOT_VERSION}&asteroidInteractions=1&explorationVersion=1`
    ),
    measuring: () => false,
    fail: (error) => failures.push(error),
  });
  try {
    const deadline = AbortSignal.timeout(2000);
    while (!pilot.state) {
      await once(pilot.socket, 'message', { signal: deadline });
    }
    const actor = server.gameEngine.getPlayer(pilot.id);
    assert(actor);
    actor.position = { x: 0, y: 0 };
    actor.velocity = { x: 0, y: 0 };
    actor.angle = 0;
    for (const rock of server.gameEngine.asteroidManager.getAllAsteroids()) {
      server.gameEngine.asteroidLifecycle.remove(rock.id);
    }
    parkSatellitePickups(server.gameEngine.satellitePickupManager, { x: -2400, y: -2400 });
    const barrier = async () => {
      const pong = once(pilot.socket, 'pong', { signal: AbortSignal.timeout(2000) });
      pilot.socket.ping();
      await pong;
    };
    // The initial world can exceed the applied-credit window. Retire its actual
    // client ACK before offering the arranged state, rather than skipping it.
    await barrier();
    const initialSequence = pilot.lastSnapshot?.sequence;
    assert(initialSequence, 'applied initial snapshot sequence');
    const arranged = once(pilot.socket, 'message', { signal: AbortSignal.timeout(2000) });
    server.wsCore.getBroadcaster().broadcastGameState();
    await arranged;
    expect(pilot.lastSnapshot?.sequence).toBe(initialSequence + 1);
    expect(pilot.state?.entities.find((entity) => entity.id === pilot.id)?.position).toEqual({
      x: 0,
      y: 0,
    });
    await barrier();
    // Broadcasting can replenish the field; isolate the actual shot corridor again.
    for (const rock of server.gameEngine.asteroidManager.getAllAsteroids()) {
      server.gameEngine.asteroidLifecycle.remove(rock.id);
    }
    pilot.drive(10);
    await barrier();
    expect(actor.position.x).toBeCloseTo(Math.cos(0.4));
    expect(actor.position.y).toBeCloseTo(Math.sin(0.4));
    expect(actor.playerMotion).toMatchObject({ epoch: 1, ack: 1, mode: 'free' });
    const shots = server.gameEngine.laserCombat.shots();
    expect(shots).toHaveLength(1);
    const shot = shots[0];
    assert(shot);
    expect(shot.ownerId).toBe(pilot.id);
    expect(shot.velocity.x).toBe(LASER.SPEED / GAME.FPS);
    expect(shot.velocity.y).toBe(0);
    const published = once(pilot.socket, 'message', { signal: AbortSignal.timeout(2000) });
    server.wsCore.getBroadcaster().broadcastGameState();
    await published;
    await barrier();
    expect(
      pilot.state?.entities.find((entity) => entity.id === pilot.id)?.playerMotion
    ).toMatchObject({ epoch: 1, ack: 1, mode: 'free' });
    expect(pilot.state?.playerProjectiles.map((projectile) => projectile.id)).toContain(shot.id);
    expect(failures).toEqual([]);
  } finally {
    try {
      await pilot.close();
    } finally {
      await server.close();
    }
  }
});
