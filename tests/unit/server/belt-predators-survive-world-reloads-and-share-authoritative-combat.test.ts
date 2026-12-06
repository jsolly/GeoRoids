/* @vitest-environment node */
import assert from 'node:assert/strict';
import { expect, test } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import { InlineWorldPersistence } from '../../../server/world/InlineWorldPersistence';
import { WorldStore } from '../../../server/world/WorldStore';
import { beltSlotForAsteroid, beltSlotPosition } from '../../../shared/asteroidBelt';
import { BELT_CRAWLER } from '../../../shared/beltCrawler';
import { DAMAGE } from '../../../shared/constants/gameplay';
import { TOWN_HEARTH } from '../../../shared/furnaces';
import { captureSnapshot } from '../../../shared/snapshotProtocol';
import { SURVEY_PROBE } from '../../../shared/surveyProbe';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';

function addPilot(engine: GameEngine) {
  const player = engine.addPlayer('miner', 'Miner', new RecordingSocket(), beltSlotPosition(60));
  player.spawnProtectionTimer = 0;
  return player;
}

test('a natural belt shares valid snapshots with roaming spiders and retains crawler wounds across a saved-world reload', () => {
  const store = new WorldStore(':memory:');
  const engine = new GameEngine(82, undefined, new InlineWorldPersistence(store));
  let restarted: GameEngine | undefined;
  try {
    const player = addPilot(engine);
    engine.asteroidField.ensure();
    engine.advanceCombatFrame();
    const crawler = engine.spiderField.snapshot().spiders.find((spider) => spider.crawler);
    assert(crawler?.crawler);
    const host = engine.asteroidManager.getAsteroid(crawler.crawler.hostId);
    assert(host);
    expect(beltSlotForAsteroid(host.id)).toBeDefined();
    const wound = BELT_CRAWLER.MAX_HEALTH - DAMAGE.LASER_HIT * 0.5;
    host.beltCrawlerHealth = [wound];
    engine.spiderManager.spawnSpider({ x: player.position.x, y: player.position.y + 400 });
    engine.advanceCombatFrame();
    expect(engine.spiderField.snapshot().spiders.some((spider) => !spider.crawler)).toBe(true);
    expect(() =>
      captureSnapshot({
        ...engine.snapshots.wholeWorld(),
        playerProjectiles: engine.laserCombat.projectiles(),
      })
    ).not.toThrow();
    engine.checkpointer.checkpoint();
    engine.stopGameLoop();
    restarted = new GameEngine(99, undefined, new InlineWorldPersistence(store));
    addPilot(restarted);
    restarted.asteroidField.ensure();
    restarted.advanceCombatFrame();
    const recovered = restarted.asteroidManager.getAsteroid(host.id);
    expect(recovered?.beltCrawlerHealth).toEqual([wound]);
    const survivors = restarted.spiderField
      .snapshot()
      .spiders.filter((spider) => spider.crawler?.hostId === host.id);
    expect(survivors).toHaveLength(1);
    expect(survivors[0]?.health).toBe(wound);
  } finally {
    engine.stopGameLoop();
    restarted?.stopGameLoop();
    store.close();
  }
});

test('authoritative laser ordering hits an exposed crawler before its host and removes its dead body', () => {
  const store = new WorldStore(':memory:');
  const engine = new GameEngine(82, undefined, new InlineWorldPersistence(store));
  try {
    const player = addPilot(engine);
    engine.laserCombat.observeFixtureShots('test', [player.id]);
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    engine.spiderField.clear();
    const rock: AsteroidData = {
      id: 'belt-82-0-0',
      position: { x: 10000, y: 10000 },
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
    engine.asteroidLifecycle.insert(rock);
    player.position = { x: 10500, y: 10000 };
    engine.advanceCombatFrame();
    const crawler = engine.spiderField
      .snapshot()
      .spiders.find((spider) => spider.crawler?.hostId === rock.id && spider.id.endsWith(':0'));
    assert(crawler);
    const shot = engine.laserCombat.spawn(
      player.id,
      { x: crawler.position.x + 45, y: crawler.position.y },
      { x: -80, y: 0 }
    );
    assert(shot);
    engine.laserCombat.advance();
    expect(shot.hasExploded).toBe(true);
    expect(engine.laserCombat.getFixtureCombatEvidence().events).toContainEqual(
      expect.objectContaining({
        kind: 'terminal',
        projectileId: shot.id,
        reason: 'belt-crawler',
        targetId: crawler.id,
        targetBefore: expect.objectContaining({ health: DAMAGE.LASER_HIT }),
        targetAfter: null,
      })
    );
    expect(engine.asteroidManager.getAsteroid(rock.id)?.health).toBe(150);
    expect(engine.spiderField.snapshot().spiders.some((spider) => spider.id === crawler.id)).toBe(
      false
    );
    expect(engine.asteroidManager.getAsteroid(rock.id)?.beltCrawlerHealth?.[0]).toBe(0);
  } finally {
    engine.stopGameLoop();
    store.close();
  }
});

test('destroying the host cancels a crawler bite queued earlier in the same authoritative frame', () => {
  const store = new WorldStore(':memory:');
  const engine = new GameEngine(82, undefined, new InlineWorldPersistence(store));
  try {
    const player = addPilot(engine);
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    engine.spiderField.clear();
    const rock: AsteroidData = {
      id: 'belt-82-0-0',
      position: { x: 10000, y: 10000 },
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
    engine.asteroidLifecycle.insert(rock);
    player.position = { x: 10165, y: 9990 };
    for (let frame = 0; frame < BELT_CRAWLER.WINDUP_FRAMES + 10; frame++) {
      engine.advanceCombatFrame();
    }
    expect(
      engine.spiderField.snapshot().spiders.some((spider) => spider.crawler?.phase === 'lunging')
    ).toBe(true);
    const health = player.health;
    engine.asteroidLifecycle.remove(rock.id);
    engine.contactCombat.advance();
    expect(player.health).toBe(health);
    engine.advanceCombatFrame();
    expect(engine.spiderField.snapshot().spiders.filter((spider) => spider.crawler)).toEqual([]);
  } finally {
    engine.stopGameLoop();
    store.close();
  }
});

test('the last miner leaving immediately after removing a belt rock saves its recovery deadline', () => {
  const store = new WorldStore(':memory:');
  const engine = new GameEngine(82, undefined, new InlineWorldPersistence(store));
  try {
    const player = addPilot(engine);
    engine.asteroidField.ensure();
    const host = engine.asteroidManager
      .getAllAsteroids()
      .find((rock) => beltSlotForAsteroid(rock.id) !== undefined);
    assert(host);
    const slot = beltSlotForAsteroid(host.id);
    engine.asteroidLifecycle.remove(host.id);
    engine.removePlayer(player.id);
    const savedSlot = store.load().world?.asteroidBelt?.find((entry) => entry.slot === slot);
    expect(savedSlot?.recoverAt).toEqual(expect.any(Number));
    expect(savedSlot?.generation).toBe(0);
  } finally {
    engine.stopGameLoop();
    store.close();
  }
});

test('mining a host transfers a wounded crawler and a database reload preserves its identity on the destination', () => {
  const store = new WorldStore(':memory:');
  const engine = new GameEngine(82, undefined, new InlineWorldPersistence(store));
  let restarted: GameEngine | undefined;
  try {
    const player = addPilot(engine);
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    engine.spiderField.clear();
    const home = beltSlotPosition(60);
    const rock: AsteroidData = {
      id: 'belt-82-60-0',
      position: home,
      velocity: { x: 0, y: 0 },
      size: 30,
      health: 25,
      maxHealth: 150,
      rotation: 0,
      angularVelocity: 0,
      jaggedness: 0,
      vertices: 4,
      offsets: [1, 1, 1, 1],
      material: 'metal',
      beltCrawlerHealth: [50], // Older than one laser hit; adoption clamps it.
    };
    const destination: AsteroidData = {
      ...rock,
      id: 'escape-destination',
      position: { x: home.x + 200, y: home.y },
      health: 150,
    };
    delete destination.beltCrawlerHealth;
    engine.asteroidLifecycle.insert(rock);
    engine.asteroidLifecycle.insert(destination);
    player.position = { x: home.x - 500, y: home.y };
    engine.advanceCombatFrame();
    const before = engine.spiderField
      .snapshot()
      .spiders.find((body) => body.crawler?.hostId === rock.id);
    assert(before);
    expect(engine.asteroidMining.hit(rock.id, player.id, 'laser', 25).outcome).toBe('destroyed');
    expect(
      engine.spiderField.snapshot().spiders.find((body) => body.id === before.id)
    ).toMatchObject({
      health: BELT_CRAWLER.MAX_HEALTH,
      crawler: { phase: 'escaping', hostId: destination.id },
    });
    engine.checkpointer.checkpoint();
    engine.stopGameLoop();
    restarted = new GameEngine(99, undefined, new InlineWorldPersistence(store));
    addPilot(restarted);
    restarted.asteroidField.ensure();
    restarted.advanceCombatFrame();
    expect(
      restarted.spiderField.snapshot().spiders.find((body) => body.id === before.id)
    ).toMatchObject({
      health: BELT_CRAWLER.MAX_HEALTH,
      crawler: { hostId: destination.id },
    });
    expect(
      restarted.spiderField.snapshot().spiders.filter((body) => body.id === before.id)
    ).toHaveLength(1);
    const snapshot = {
      ...restarted.snapshots.wholeWorld(),
      playerProjectiles: restarted.laserCombat.projectiles(),
    };
    expect(() => captureSnapshot(snapshot)).not.toThrow();
    for (const candidate of restarted.asteroidManager.getAllAsteroids()) {
      if (candidate.id !== destination.id) {
        restarted.asteroidLifecycle.remove(candidate.id);
      }
    }
    restarted.asteroidLifecycle.update(destination.id, { material: 'rubble', size: 50 });
    const shattered = restarted.asteroidMining.hit(destination.id, player.id, 'laser');
    expect(shattered.outcome).toBe('destroyed');
    expect(shattered.newAsteroids).toHaveLength(3);
    const escaping = restarted.spiderField.snapshot().spiders.find((body) => body.id === before.id);
    assert(escaping?.crawler);
    expect(escaping.crawler.phase).toBe('escaping');
    expect(shattered.newAsteroids.map((fragment) => fragment.id)).toContain(
      escaping.crawler.hostId
    );
    expect(restarted.asteroidManager.spatialIndex().get(escaping.crawler.hostId)).toBe(
      restarted.asteroidManager.getAsteroid(escaping.crawler.hostId)
    );
  } finally {
    engine.stopGameLoop();
    restarted?.stopGameLoop();
    store.close();
  }
});

test('furnace consumption clears the attached probe and retires its identified crawler host before feedback', () => {
  const engine = new GameEngine(82);
  try {
    const hauler = engine.addPlayer(
      'intake-hauler',
      'Intake Hauler',
      new RecordingSocket(),
      { x: 10000, y: 10000 },
      'hauler'
    );
    for (const row of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(row.id);
    }
    engine.spiderField.clear();
    const host: AsteroidData = {
      id: 'belt-82-0-0',
      position: { x: 10000, y: 10000 },
      velocity: { x: 0, y: 0 },
      size: 100,
      material: 'metal',
      ore: 'metal',
      health: 150,
      maxHealth: 150,
      rotation: 0,
      angularVelocity: 0,
      jaggedness: 0,
      vertices: 4,
      offsets: [1, 1, 1, 1],
    };
    engine.asteroidLifecycle.insert(host);
    engine.advanceCombatFrame();
    const crawler = engine.spiderField
      .snapshot()
      .spiders.find((row) => row.crawler?.hostId === host.id);
    assert(crawler?.crawler);
    const now = engine.getServerTime();
    engine.asteroidLifecycle.update(host.id, {
      position: { ...TOWN_HEARTH.position },
      probe: {
        id: 'furnace-host-probe',
        ownerId: hauler.id,
        health: SURVEY_PROBE.MAX_HEALTH,
        maxHealth: SURVEY_PROBE.MAX_HEALTH,
        attachedAt: now,
        expiresAt: now + SURVEY_PROBE.LIFETIME_MS,
        angle: 0,
        radialOffset: 105,
      },
    });
    hauler.position = { x: 80, y: 0 };
    engine.advanceCombatFrame();
    expect(host.probe?.id).toBe('furnace-host-probe');
    expect(engine.spiderField.snapshot().spiders).toContainEqual(
      expect.objectContaining({
        id: crawler.id,
        crawler: expect.objectContaining({ hostId: host.id }),
      })
    );
    hauler.harpoonTargetId = host.id;
    hauler.harpoonLatchPos = { ...host.position };

    engine.furnaceDeliveries.advance();

    expect(engine.asteroidManager.getAsteroid(host.id)).toBeUndefined();
    expect(host.probe).toBeNull();
    expect(
      engine.spiderField
        .snapshot()
        .spiders.some((row) => row.id === crawler.id && row.crawler?.hostId === host.id)
    ).toBe(false);
    expect(hauler.harpoonTargetId).toBeNull();
    expect(hauler.harpoonLatchPos).toBeUndefined();
    expect(engine.furnaceDeliveries.drainDeliveries()).toContainEqual(
      expect.objectContaining({ asteroidId: host.id, furnaceId: TOWN_HEARTH.id })
    );
  } finally {
    engine.stopGameLoop();
  }
});
