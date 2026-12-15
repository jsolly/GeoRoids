/* @vitest-environment node */
import { expect, onTestFinished, test } from 'vitest';
import { createGuestKey, createPageSessionId } from '../../shared/pilotResume';
import { actor, snapshotV3World, testWorld } from './server.helpers';

// A world saved by a snapshot-v3 server is an earlier generation: the first v4 server to start
// on it begins a fresh world instead of loading it, and from then on that new world is the one
// every restart restores. Scene setup awards points through the pilot ledger the way a delivery
// does; everything asserted is what the returning pilot's client reads off the wire.

test('A pilot can return to a snapshot-v3 world and find a fresh v4 world, then keep the points earned there through the next restart', async () => {
  const veteranKey = createGuestKey();
  const saved = snapshotV3World(veteranKey);
  onTestFinished(saved.discard);

  const world = await testWorld({
    seed: 77,
    path: saved.path,
    scene: {
      pilots: [{ name: 'Veteran', kit: 'scout', key: veteranKey, page: createPageSessionId() }],
    },
  });
  const veteran = world.pilot('Veteran');
  const fresh = await veteran.frame();
  // Nothing of the v3 world survives: not its terrain, not the veteran's 900 points.
  expect(fresh.state.terrainSeed).toBe(77);
  expect(actor(fresh, veteran.id).score).toBe(0);
  expect(fresh.state.asteroids.some((rock) => rock.id === 'v3-deposit')).toBe(false);

  expect(world.engine.pilotLedger.awardPoints(veteran.id, 30)).toBe(30);
  expect(actor(await veteran.frame(), veteran.id).score).toBe(30);
  const firstId = veteran.id;
  // The scenario commits the save itself, the batch the once-a-second save would write, and
  // waits for the writer to report it committed; the restart then only reads the file.
  world.engine.checkpointer.checkpoint();
  expect(await world.engine.checkpointer.whenIdle(15_000)).toBe(true);

  // The next start is given another seed, but the saved v4 world is the one it restores.
  await world.restart({ path: saved.path, seed: 99 });
  const returning = await world.join('Veteran', 'scout', veteranKey, createPageSessionId());
  const restored = await returning.frame();
  expect(returning.id).toBe(firstId);
  expect(restored.state.terrainSeed).toBe(77);
  expect(actor(restored, returning.id).score).toBe(30);
});
