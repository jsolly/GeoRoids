/* @vitest-environment node */
import { strict as assert } from 'node:assert';
import { describe, expect, test } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import { SurveyProbeManager } from '../../../server/core/SurveyProbeManager';
import { TerrainSpiderManager } from '../../../server/core/TerrainSpiderManager';
import { AsteroidSpatialIndex } from '../../../server/world/AsteroidSpatialIndex';
import { probePosition, SURVEY_PROBE } from '../../../shared/surveyProbe';
import { SPIDER } from '../../../shared/terrainSpider';
import type { AsteroidData, TerrainSpider } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';
import { spiderAdvanceFixture } from '../../support/spiderAdvanceFixture';
import { fireProbe, resolveToolFlights } from '../../support/tool-flight';

const pilot = {
  id: 'scout',
  position: { x: 0, y: 0 },
  angle: 0,
  kitId: 'scout' as const,
  exploding: false,
  radius: 0,
  health: 100,
  abilityCooldownFrames: 0,
};
function spiderAt(id: string, x: number, y = 0): TerrainSpider {
  return {
    id,
    position: { x, y },
    angle: 0,
    health: 75,
    maxHealth: 75,
    phase: 'scuttling',
    targetId: null,
  };
}
function rockAt(id: string, x: number, y = 0): AsteroidData {
  return {
    id,
    position: { x, y },
    velocity: { x: 0, y: 0 },
    size: 25,
    jaggedness: 0,
    rotation: 0,
    angularVelocity: 0,
    health: 40,
    maxHealth: 40,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

describe('spiders carry Scout probes', () => {
  test('a spider intercepts the launch before a rock and an occupied spider blocks another launch', () => {
    const manager = new SurveyProbeManager();
    const spider = spiderAt('spider', 200);
    const rock = rockAt('rock', 400);
    expect(fireProbe(manager, pilot, new AsteroidSpatialIndex([rock]), 100, [spider])?.host).toBe(
      spider
    );
    expect(rock.probe).toBeUndefined();
    expect(fireProbe(manager, pilot, new AsteroidSpatialIndex([rock]), 101, [spider])).toBeNull();
    const blocker = rockAt('blocker', 100);
    expect(
      fireProbe(manager, pilot, new AsteroidSpatialIndex([blocker]), 102, [spider])?.host
    ).toBe(blocker);
  });

  test('a probe rotates with its spider and scans resources after the spider travels home', () => {
    const manager = new SurveyProbeManager();
    const spiders = new TerrainSpiderManager(() => 0.5);
    const spawned = spiders.spawnSpider({ x: 200, y: 0 });
    assert.ok(spawned);
    const spider = spiders.getBody(spawned.id);
    assert.ok(spider);
    const rock = rockAt('nest-resource', 2000, 100);
    assert.ok(fireProbe(manager, pilot, new AsteroidSpatialIndex([]), 100, [spider]));
    assert.ok(spider.probe);
    const before = probePosition(spider, spider.probe);
    spider.position = { x: 2000, y: 0 };
    spider.angle = Math.PI / 2;
    const after = probePosition(spider, spider.probe);
    expect(after.x).toBeCloseTo(2000);
    expect(after.y).toBeLessThan(0);
    expect(after).not.toEqual(before);
    const pulses: string[] = [];
    manager.advance(100 + SURVEY_PROBE.PULSE_MS, {
      rocks: {
        spatialIndex: () => new AsteroidSpatialIndex([rock]),
        getAsteroid: () => undefined,
      },
      spiders,
      abilities: {
        survey: (ownerId, position, asteroids) => {
          expect(position).toEqual(after);
          expect(ownerId).toBe(pilot.id);
          pulses.push(...asteroids.map((asteroid) => asteroid.id));
        },
      },
    });
    expect(pulses).toEqual([rock.id]);
    expect(manager.targetsIn([spider])).toMatchObject([{ hostId: spider.id, position: after }]);
  });

  test('a probed nest guard remains active after the scout retreats and carries scans home', () => {
    const spiders = new TerrainSpiderManager(() => 0.5);
    const probes = new SurveyProbeManager();
    const resource = { id: 'guarded-metal', position: { x: 15000, y: 5000 }, value: 1 as const };
    const scout = {
      id: 'scout',
      position: { x: 17000, y: 5000 },
      health: 100,
      exploding: false,
      radius: 0,
    };
    const options = {
      players: [scout],
      resources: () => [resource],
    };
    spiders.advance(spiderAdvanceFixture({ ...options, nowFrame: 1 }));
    const guard = spiders.getBodies()[0];
    assert.ok(guard);
    scout.position = { x: guard.position.x + 300, y: guard.position.y };
    for (let frame = 2; frame < 50; frame++) {
      spiders.advance(spiderAdvanceFixture({ ...options, nowFrame: frame }));
    }
    assert.ok(
      fireProbe(
        probes,
        { ...pilot, position: { x: guard.position.x - 200, y: guard.position.y } },
        new AsteroidSpatialIndex([]),
        100,
        [guard]
      )
    );
    scout.position = { x: 21000, y: 5000 };
    for (let frame = 50; frame < 500; frame++) {
      spiders.advance(spiderAdvanceFixture({ ...options, nowFrame: frame }));
    }
    expect(spiders.getBody(guard.id)).toBe(guard);
    expect(
      Math.hypot(guard.position.x - resource.position.x, guard.position.y - resource.position.y)
    ).toBeLessThan(300);
    const ore = rockAt(resource.id, resource.position.x, resource.position.y);
    const revealed: string[] = [];
    probes.advance(100 + SURVEY_PROBE.PULSE_MS, {
      rocks: {
        spatialIndex: () => new AsteroidSpatialIndex([ore]),
        getAsteroid: () => undefined,
      },
      spiders,
      abilities: {
        survey: (_ownerId, _position, asteroids) =>
          revealed.push(...asteroids.map((rock) => rock.id)),
      },
    });
    expect(revealed).toContain(ore.id);
  });

  test('asteroid and spider probes share the owner cap, damage, expiry, and host loss cleanup', () => {
    const manager = new SurveyProbeManager();
    const rock = rockAt('oldest', 200);
    assert.ok(fireProbe(manager, pilot, new AsteroidSpatialIndex([rock]), 100));
    const spiders = [0, 1, 2].map((i) => spiderAt(`spider-${i}`, 200, (i + 1) * 200));
    for (const [i, spider] of spiders.entries()) {
      assert.ok(
        fireProbe(
          manager,
          { ...pilot, position: { x: 0, y: spider.position.y } },
          new AsteroidSpatialIndex([]),
          101 + i,
          [spider]
        )
      );
    }
    expect(rock.probe).toBeNull();
    const [damaged, expired, removed] = spiders;
    assert.ok(damaged && expired && removed);
    expect(manager.damage(damaged.id, SURVEY_PROBE.MAX_HEALTH)).toBe(true);
    expect(damaged.probe).toBeNull();
    manager.prune(102 + SURVEY_PROBE.LIFETIME_MS, (id) =>
      id === expired.id ? expired : undefined
    );
    expect(expired.probe).toBeNull();
    expect(manager.observerPositions()).toEqual([]);
  });

  test('a Scout attaches a networked spider beacon that a laser can shoot off', () => {
    const engine = new GameEngine(42);
    const scout = engine.addPlayer('scout', 'Scout', new RecordingSocket(), { x: 0, y: 0 });
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    scout.position = { x: 0, y: 0 };
    scout.angle = 0;
    scout.equipment = ['survey_probe'];
    engine.abilities.setScoutUtility(scout.id, 'survey_probe');
    const spider = engine.spiderManager.spawnSpider({ x: 200, y: 0 });
    assert.ok(spider);
    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    expect(
      engine.spiderField.snapshot().spiders.find((body) => body.id === spider.id)?.probe?.ownerId
    ).toBe(scout.id);
    const now = engine.getServerTime();
    engine.laserCombat.spawn('shooter', { x: 120, y: 0 }, { x: 60, y: 0 });
    engine.laserCombat.advance(now + 1);
    expect(
      engine.spiderField.snapshot().spiders.find((body) => body.id === spider.id)?.probe?.health
    ).toBe(15);
    expect(
      engine.spiderField.snapshot().spiders.find((body) => body.id === spider.id)?.health
    ).toBe(SPIDER.MAX_HEALTH);
  });
});
