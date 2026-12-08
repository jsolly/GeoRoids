/* @vitest-environment node */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { WebSocket } from 'ws';
import { BeltCrawlerManager } from '../../../server/core/BeltCrawlerManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { BELT_CRAWLER } from '../../../shared/beltCrawler';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';

describe('test-world reset lifecycle', () => {
  let gameEngine: GameEngine | undefined;

  afterEach(() => {
    gameEngine?.stopGameLoop();
    gameEngine = undefined;
    vi.restoreAllMocks();
  });

  test('reports a live socket close failure before clearing the world', () => {
    const close = vi.fn(() => {
      throw new Error('socket close failed');
    });
    const socket = {
      CLOSED: WebSocket.CLOSED,
      close,
      readyState: WebSocket.OPEN,
    } as unknown as WebSocket;
    const engine = new GameEngine(921);
    gameEngine = engine;
    engine.addPlayer('pilot', 'Pilot', socket, { x: 0, y: 0 });

    let failure: unknown;
    try {
      engine.resetForTesting();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(AggregateError);
    if (!(failure instanceof AggregateError)) {
      return;
    }
    expect(failure.errors).toHaveLength(1);
    expect(failure.errors[0]).toBeInstanceOf(Error);
    expect((failure.errors[0] as Error).cause).toMatchObject({ message: 'socket close failed' });
    expect(close).toHaveBeenCalledWith(1000, 'Test world reset');
    expect(engine.getPlayer('pilot')).toBeDefined();
    expect(engine.getDiagnostics().players).toBe(1);
  });

  test('removes terrain spiders and belt crawlers and drops a crawler bite still queued', () => {
    const engine = new GameEngine(82);
    gameEngine = engine;
    const miner = engine.addPlayer('miner', 'Miner', new RecordingSocket(), { x: 0, y: 0 });
    miner.spawnProtectionTimer = 0;
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    engine.spiderField.clear();
    const host: AsteroidData = {
      id: 'belt-82-0-0',
      position: { x: 10_000, y: 10_000 },
      velocity: { x: 0, y: 0 },
      size: 100,
      health: 150,
      maxHealth: 150,
      rotation: 0,
      angularVelocity: 0,
      jaggedness: 0,
      vertices: 4,
      offsets: [1, 1, 1, 1],
    };
    engine.asteroidLifecycle.insert(host);
    miner.position = { x: 10_165, y: 9_990 };
    expect(engine.spiderManager.spawnSpider({ x: 9_000, y: 9_000 })).not.toBeNull();

    // The scenario frame advances spiders without the contact pass, so the
    // crawler's real lunge leaves its bite queued for combat to consume.
    const lunges = vi.spyOn(BeltCrawlerManager.prototype, 'advance');
    for (let frame = 0; frame < BELT_CRAWLER.WINDUP_FRAMES + 10; frame++) {
      engine.advanceCombatFrame();
    }
    const queued = lunges.mock.results.flatMap((result) =>
      result.type === 'return' ? result.value : []
    );
    lunges.mockRestore();
    expect(queued).toContainEqual(expect.objectContaining({ targetId: miner.id }));
    const before = engine.snapshots.state().spiderField.spiders;
    expect(before).toContainEqual(
      expect.objectContaining({
        crawler: expect.objectContaining({ hostId: host.id, phase: 'lunging' }),
      })
    );
    expect(before.some((spider) => !spider.crawler)).toBe(true);

    engine.resetForTesting();

    // The reset world shows no spider of either kind and holds no bite.
    // Full frames consume every bite in the frame that queues it, so only a
    // bite left by the scenario frame or a thrown frame can reach a reset.
    expect(engine.snapshots.state().spiderField.spiders).toEqual([]);
    expect(engine.spiderField.drainAttacks()).toEqual([]);
  });
});
