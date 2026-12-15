import { afterEach, describe, expect, test } from 'vitest';
import { createGuestKey, createPageSessionId } from '../../shared/pilotResume';
import { actor, Crew, snapshotV3World } from './server.helpers';

// A world saved by a snapshot-v3 server is an earlier generation: the first v4 server to start
// on it begins a fresh world instead of loading it, and from then on that new world is the one
// every restart restores. Scene setup awards points through the pilot ledger the way a delivery
// does; everything asserted is what the returning pilot's client reads off the wire.

describe('A veteran pilot returning after the v4 release', () => {
  const crew = new Crew();
  const cleanups: Array<() => void> = [];
  afterEach(async () => {
    try {
      await crew.close();
    } finally {
      for (const cleanup of cleanups.splice(0)) {
        cleanup();
      }
    }
  });

  test('A pilot can return to a snapshot-v3 world and find a fresh v4 world, then keep the points earned there through the next restart', async () => {
    const veteranKey = createGuestKey();
    const saved = snapshotV3World(veteranKey);
    cleanups.push(saved.discard);

    const engine = await crew.start({ path: saved.path, seed: 77 });
    const veteran = await crew.join('Veteran', 'scout', veteranKey, createPageSessionId());
    const fresh = await veteran.frame();
    // Nothing of the v3 world survives: not its terrain, not the veteran's 900 points.
    expect(fresh.state.terrainSeed).toBe(77);
    expect(actor(fresh, veteran.id).score).toBe(0);
    expect(fresh.state.asteroids.some((rock) => rock.id === 'v3-deposit')).toBe(false);

    expect(engine.pilotLedger.awardPoints(veteran.id, 30)).toBe(30);
    expect(actor(await veteran.frame(), veteran.id).score).toBe(30);
    const firstId = veteran.id;
    // The once-a-second save carries the points to disk; the wait ends when the writer commits.
    engine.checkpointer.checkpoint();
    expect(await engine.checkpointer.whenIdle(15_000)).toBe(true);
    await crew.close();

    // The next start is given another seed, but the saved v4 world is the one it restores.
    await crew.start({ path: saved.path, seed: 99 });
    const returning = await crew.join('Veteran', 'scout', veteranKey, createPageSessionId());
    const restored = await returning.frame();
    expect(returning.id).toBe(firstId);
    expect(restored.state.terrainSeed).toBe(77);
    expect(actor(restored, returning.id).score).toBe(30);
  });
});
