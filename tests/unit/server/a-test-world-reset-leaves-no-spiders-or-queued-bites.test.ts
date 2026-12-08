/* @vitest-environment node */
import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import { BeltCrawlerManager } from '../../../server/core/BeltCrawlerManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { BELT_CRAWLER } from '../../../shared/beltCrawler';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';
import { useQuietServerConsole } from '../scenarios/support/gameServerWorld';

useQuietServerConsole();
const engines: GameEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) {
    engine.stopGameLoop();
  }
});

function crawlerHost(): AsteroidData {
  return {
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
}

test('a test world reset removes terrain spiders and belt crawlers and drops a crawler bite still queued', () => {
  const engine = new GameEngine(82);
  engines.push(engine);
  const miner = engine.addPlayer('miner', 'Miner', new RecordingSocket(), { x: 0, y: 0 });
  miner.spawnProtectionTimer = 0;
  for (const rock of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(rock.id);
  }
  engine.spiderField.clear();
  const host = crawlerHost();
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
  expect(queued).toContainEqual(expect.objectContaining({ targetId: miner.id }));
  const before = engine.snapshots.state().spiderField.spiders;
  const crawler = before.find((spider) => spider.crawler?.hostId === host.id);
  assert(crawler, 'Expected a crawler on the arranged host');
  expect(crawler.crawler?.phase).toBe('lunging');
  expect(before.some((spider) => !spider.crawler)).toBe(true);

  engine.resetForTesting();

  // The reset world shows no spider of either kind and holds no bite.
  expect(engine.snapshots.state().spiderField.spiders).toEqual([]);
  expect(engine.spiderField.drainAttacks()).toEqual([]);

  // The next crew starts in Town Square, far from the old site, and its first
  // frame brings nothing back there.
  engine.addPlayer('next', 'Next', new RecordingSocket(), { x: 0, y: 0 });
  engine.advanceOneFrame();
  expect(
    engine.snapshots
      .state()
      .spiderField.spiders.filter(
        (spider) =>
          Math.hypot(spider.position.x - host.position.x, spider.position.y - host.position.y) <
          2_000
      )
  ).toEqual([]);
});
