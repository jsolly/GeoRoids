/* @vitest-environment node */

import { strict as assert } from 'node:assert';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { WebSocketCore } from '../../../server/communication/WebSocketCore';
import { AsteroidLifecycle } from '../../../server/core/AsteroidLifecycle';
import { AsteroidManager } from '../../../server/core/AsteroidManager';
import { BeltCrawlerManager } from '../../../server/core/BeltCrawlerManager';
import { GameEngine } from '../../../server/core/GameEngine';
import { RNGService } from '../../../server/core/RNGService';
import { ServerClock } from '../../../server/core/ServerClock';
import { SurveyProbeManager } from '../../../server/core/SurveyProbeManager';
import { AsteroidSpatialIndex } from '../../../server/world/AsteroidSpatialIndex';
import { sectorDeposits } from '../../../server/world/depositLayout';
import { RegionalAsteroidField } from '../../../server/world/RegionalAsteroidField';
import { SNAPSHOT_VERSION } from '../../../shared/snapshotProtocol';
import { probePosition, SURVEY_PROBE } from '../../../shared/surveyProbe';
import { sectorAt, WORLD } from '../../../shared/world';
import type { AsteroidData } from '../../../shared-types';
import { RecordingSocket } from '../../support/recordingSocket';
import { parkSatellitePickups } from '../../support/satellitePickups';
import { fireProbe, resolveToolFlights } from '../../support/tool-flight';

function asteroidAt(id: string, position: { x: number; y: number }): AsteroidData {
  return {
    id,
    position,
    velocity: { x: 0, y: 0 },
    size: 25,
    jaggedness: 0.4,
    rotation: 0,
    angularVelocity: 0,
    health: 40,
    maxHealth: 40,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

function clearAsteroids(engine: GameEngine): void {
  for (const asteroid of engine.asteroidManager.getAllAsteroids()) {
    engine.asteroidLifecycle.remove(asteroid.id);
  }
}

function launchWorld(): {
  engine: GameEngine;
  scout: ReturnType<GameEngine['getPlayer']>;
  now: { value: number };
} {
  const now = { value: Date.now() };
  const clock = new ServerClock({
    wallNow: () => now.value,
    monotonicNow: () => now.value,
  });
  const engine = new GameEngine(42, clock);
  const pilot = engine.addPlayer('scout', 'Scout', new RecordingSocket(), { x: 0, y: 0 });
  pilot.position = { x: 0, y: 0 };
  pilot.angle = 0;
  clearAsteroids(engine);
  pilot.equipment = ['survey_probe'];
  engine.abilities.setScoutUtility(pilot.id, 'survey_probe');
  vi.spyOn(engine, 'getServerTime').mockImplementation(() => now.value);
  return { engine, scout: engine.getPlayer(pilot.id), now };
}

function probePilot(position: { x: number; y: number }) {
  return {
    id: 'pilot',
    position,
    angle: 0,
    kitId: 'scout' as const,
    exploding: false,
    health: 100,
    abilityCooldownFrames: 0,
  };
}

describe('authoritative Scout probes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('a forward launch attaches to the first polygon face and credits its host', () => {
    const { engine, scout, now } = launchWorld();
    assert.ok(scout);
    const host = asteroidAt('first-host', { x: 200, y: 0 });
    const fartherHost = asteroidAt('farther-host', { x: 400, y: 0 });
    engine.asteroidLifecycle.insert(host);
    engine.asteroidLifecycle.insert(fartherHost);

    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    assert.ok(host.probe);
    expect(host.probe.ownerId).toBe(scout.id);
    expect(host.probe.health).toBe(SURVEY_PROBE.MAX_HEALTH);
    expect(host.probe.attachedAt).toBe(now.value);
    expect(host.probe.expiresAt).toBe(now.value + SURVEY_PROBE.LIFETIME_MS);
    expect(host.surveyedBy).toEqual([scout.id]);
    expect(fartherHost.probe).toBeUndefined();
    expect(probePosition(host, host.probe).x).toBeLessThan(host.position.x);
    expect(
      engine.snapshots.wholeWorld().asteroids.find((asteroid) => asteroid.id === host.id)?.probe
    ).toEqual(host.probe);
  });

  test('a beacon follows host motion and pulses a nearby deposit at its world position', () => {
    const { engine, scout, now } = launchWorld();
    assert.ok(scout);
    const host = asteroidAt('moving-host', { x: 200, y: 0 });
    engine.asteroidLifecycle.insert(host);
    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    assert.ok(host.probe);
    const before = probePosition(host, host.probe);

    host.position = { x: 320, y: 80 };
    host.rotation = Math.PI / 2;
    const after = probePosition(host, host.probe);
    const nearby = asteroidAt('beacon-target', { x: after.x + 30, y: after.y });
    const outside = asteroidAt('outside-beacon-range', {
      x: after.x + SURVEY_PROBE.RANGE + 30,
      y: after.y,
    });
    engine.asteroidLifecycle.insert(nearby);
    engine.asteroidLifecycle.insert(outside);
    now.value += SURVEY_PROBE.PULSE_MS;
    // The clock has reached the deadline, but this frame was admitted one millisecond before it.
    engine.advanceOneFrame(now.value - 1);

    expect(after).not.toEqual(before);
    expect(nearby.surveyedBy).toBeUndefined();
    expect(outside.surveyedBy).toBeUndefined();
    engine.advanceOneFrame(now.value);
    expect(nearby.surveyedBy).toContain(scout.id);
    expect(outside.surveyedBy).toBeUndefined();
  });

  test('a due beacon surveys a trailing deposit before its host moves out of range', () => {
    const { engine, scout, now } = launchWorld();
    try {
      assert.ok(scout);
      parkSatellitePickups(engine.satellitePickupManager);
      engine.spiderField.clear();
      const host = asteroidAt('departing-host', { x: 200, y: 0 });
      engine.asteroidLifecycle.insert(host);
      expect(engine.abilities.use(scout.id)).toBe(true);
      resolveToolFlights(engine);
      assert.ok(host.probe);
      expect(
        engine.asteroidLifecycle.update(host.id, {
          position: { x: 4_400, y: 0 },
          velocity: { x: 2, y: 0 },
        })
      ).toBe(host);
      const before = probePosition(host, host.probe);
      const trailing = asteroidAt('trailing-deposit', {
        x: before.x - SURVEY_PROBE.RANGE,
        y: before.y,
      });
      engine.asteroidLifecycle.insert(trailing);
      expect(trailing.surveyedBy).toBeUndefined();
      now.value += SURVEY_PROBE.PULSE_MS;

      engine.advanceOneFrame(now.value);

      assert.ok(host.probe);
      const after = probePosition(host, host.probe);
      expect(
        Math.hypot(after.x - trailing.position.x, after.y - trailing.position.y)
      ).toBeGreaterThan(SURVEY_PROBE.RANGE);
      expect(trailing.surveyedBy).toContain(scout.id);
    } finally {
      engine.stopGameLoop();
    }
  });

  test('an expiring beacon disappears without a final survey of a new deposit', () => {
    const { engine, scout, now } = launchWorld();
    try {
      assert.ok(scout);
      parkSatellitePickups(engine.satellitePickupManager);
      engine.spiderField.clear();
      const host = asteroidAt('expired-survey-host', { x: 200, y: 0 });
      engine.asteroidLifecycle.insert(host);
      expect(engine.abilities.use(scout.id)).toBe(true);
      resolveToolFlights(engine);
      assert.ok(host.probe);
      expect(engine.asteroidLifecycle.update(host.id, { position: { x: 4_400, y: 0 } })).toBe(host);
      const position = probePosition(host, host.probe);
      const fresh = asteroidAt('unseen-at-expiry', { x: position.x + 30, y: position.y });
      engine.asteroidLifecycle.insert(fresh);
      expect(fresh.surveyedBy).toBeUndefined();
      now.value = host.probe.expiresAt;
      scout.lastUpdate = now.value;

      engine.advanceOneFrame(now.value);

      expect(host.probe).toBeNull();
      expect(fresh.surveyedBy).toBeUndefined();
    } finally {
      engine.stopGameLoop();
    }
  });

  test('launch selects the nearest polygon and rejects range and occupied hosts', () => {
    const manager = new SurveyProbeManager();
    const pilot = probePilot({ x: 0, y: 0 });
    const near = asteroidAt('near-host', { x: 300, y: 0 });
    const far = asteroidAt('far-host', { x: 500, y: 0 });

    expect(fireProbe(manager, pilot, new AsteroidSpatialIndex([near, far]), 1_000)).toMatchObject({
      host: near,
    });
    expect(far.probe).toBeUndefined();

    pilot.abilityCooldownFrames = 0;
    expect(fireProbe(manager, pilot, new AsteroidSpatialIndex([near]), 1_001)).toBeNull();

    pilot.position = { x: 0, y: 1_000 };
    pilot.abilityCooldownFrames = 0;
    const outside = asteroidAt('outside-launch-range', { x: 800, y: 1_000 });
    expect(fireProbe(manager, pilot, new AsteroidSpatialIndex([outside]), 1_002)).toBeNull();

    pilot.position = { x: 1_800, y: 1_000 };
    pilot.abilityCooldownFrames = 0;
    const distantHost = asteroidAt('distant-host', { x: 2_100, y: 1_000 });
    expect(fireProbe(manager, pilot, new AsteroidSpatialIndex([distantHost]), 1_003)).toMatchObject(
      {
        host: distantHost,
      }
    );
  });

  test('idle pulse ticks do not materialize the asteroid source before a due pulse', () => {
    const manager = new SurveyProbeManager();
    const pilot = probePilot({ x: 0, y: 0 });
    const host = asteroidAt('lazy-host', { x: 300, y: 0 });
    expect(fireProbe(manager, pilot, new AsteroidSpatialIndex([host]), 1_000)).not.toBeNull();
    let materializations = 0;
    const source = () => {
      materializations++;
      return new AsteroidSpatialIndex([host]);
    };
    const lookup = (asteroidId: string) => (asteroidId === host.id ? host : undefined);
    const inputs = {
      rocks: { spatialIndex: source, getAsteroid: lookup },
      spiders: { getBody: () => undefined },
      abilities: { survey: () => undefined },
    };

    manager.advance(1_000 + SURVEY_PROBE.PULSE_MS - 1, inputs);
    expect(materializations).toBe(0);
    manager.advance(1_000 + SURVEY_PROBE.PULSE_MS, inputs);
    expect(materializations).toBe(1);
  });

  test('registration keeps the pulse clock for an edited host and restarts it for a replacement host', () => {
    const manager = new SurveyProbeManager();
    const host = asteroidAt('registered-host', { x: 300, y: 0 });
    const index = new AsteroidSpatialIndex([host]);
    assert.ok(fireProbe(manager, probePilot({ x: 0, y: 0 }), index, 1_000));
    assert.ok(host.probe);
    let current = host;
    let pulses = 0;
    const tick = (now: number) =>
      manager.advance(now, {
        rocks: { spatialIndex: () => index, getAsteroid: () => current },
        spiders: { getBody: () => undefined },
        abilities: { survey: () => pulses++ },
      });

    tick(4_000);
    expect(pulses).toBe(1);
    host.health -= 1;
    manager.registerAsteroid(host);
    tick(6_999);
    expect(pulses).toBe(1);
    tick(7_000);
    expect(pulses).toBe(2);

    host.probe = { ...host.probe, id: 'replacement-probe', attachedAt: 7_500 };
    manager.registerAsteroid(host);
    tick(9_999);
    expect(pulses).toBe(2);
    tick(10_000);
    expect(pulses).toBe(3);

    current = { ...host, probe: { ...host.probe, attachedAt: 10_500 } };
    manager.registerAsteroid(current);
    index.add(current);
    tick(13_000);
    expect(pulses).toBe(3);
    tick(13_499);
    expect(pulses).toBe(3);
    tick(13_500);
    expect(pulses).toBe(4);
  });

  test('explicit asteroid edits keep the live index and probe hosts aligned, including missing-row removal', () => {
    const rocks = new AsteroidManager(new RNGService(42));
    const probes = new SurveyProbeManager();
    const lifecycle = new AsteroidLifecycle({
      rocks,
      probes,
      crawlers: new BeltCrawlerManager((id) => rocks.getAsteroid(id)),
      surges: { ignite: () => undefined },
      currentFrame: () => 17,
    });
    const host = asteroidAt('lifecycle-host', { x: 300, y: 0 });
    const probe = {
      id: 'lifecycle-beacon',
      ownerId: 'scout',
      health: SURVEY_PROBE.MAX_HEALTH,
      maxHealth: SURVEY_PROBE.MAX_HEALTH,
      attachedAt: 1_000,
      expiresAt: 1_000 + SURVEY_PROBE.LIFETIME_MS,
      angle: 0,
      radialOffset: 35,
    };
    host.probe = probe;
    lifecycle.insert(host);
    expect(rocks.getAsteroid(host.id)).toBe(host);
    expect(rocks.spatialIndex().get(host.id)).toBe(host);
    expect(probes.observerPositions()).toEqual([{ x: 300, y: 0 }]);

    expect(lifecycle.update(host.id, { position: { x: 2_000, y: 0 } })).toBe(host);
    expect(rocks.spatialIndex().query({ minX: 250, minY: -50, maxX: 350, maxY: 50 })).toEqual([]);
    expect(rocks.spatialIndex().query({ minX: 1_950, minY: -50, maxX: 2_050, maxY: 50 })).toEqual([
      host,
    ]);
    expect(probes.observerPositions()).toEqual([{ x: 2_000, y: 0 }]);
    lifecycle.update(host.id, { probe: null });
    expect(probes.observerPositions()).toEqual([]);
    lifecycle.update(host.id, { probe });
    expect(probes.observerPositions()).toEqual([{ x: 2_000, y: 0 }]);

    const replacement = { ...host, position: { x: 3_000, y: 0 }, probe: { ...probe } };
    lifecycle.insert(replacement);
    expect(rocks.getAsteroid(host.id)).toBe(replacement);
    expect(rocks.spatialIndex().get(host.id)).toBe(replacement);
    expect(probes.observerPositions()).toEqual([{ x: 3_000, y: 0 }]);
    rocks.removeAsteroid(host.id);
    expect(lifecycle.update(host.id, { health: 1 })).toBeUndefined();
    expect(probes.observerPositions()).toEqual([{ x: 3_000, y: 0 }]);
    expect(lifecycle.remove(host.id)).toBeUndefined();
    expect(probes.observerPositions()).toEqual([]);
    expect(replacement.probe).toEqual(probe);
  });

  test('a scan can replace or clear its registration without duplicate pulses or restored membership', () => {
    const manager = new SurveyProbeManager();
    const host = asteroidAt('replaced-during-pulse', { x: 300, y: 0 });
    const index = new AsteroidSpatialIndex([host]);
    assert.ok(fireProbe(manager, probePilot({ x: 0, y: 0 }), index, 1_000));
    const probe = host.probe;
    assert.ok(probe);
    const replacement = { ...host, position: { x: 500, y: 0 } };
    let current = host;
    let pulses = 0;
    const tick = (now: number) =>
      manager.advance(now, {
        rocks: { spatialIndex: () => index, getAsteroid: () => current },
        spiders: { getBody: () => undefined },
        abilities: {
          survey: () => {
            pulses++;
            if (pulses === 1) {
              manager.unregister(host.id);
              current = replacement;
              index.add(replacement);
              manager.registerAsteroid(replacement);
            } else {
              manager.clear();
            }
          },
        },
      });

    tick(4_000);
    expect(pulses).toBe(1);
    expect(manager.observerPositions()).toEqual([{ x: 500, y: 0 }]);
    tick(6_999);
    expect(pulses).toBe(1);
    tick(7_000);
    expect(pulses).toBe(2);
    expect(manager.observerPositions()).toEqual([]);
    expect(replacement.probe).toBe(probe);
    tick(10_000);
    expect(pulses).toBe(2);
  });

  test('a large host is identified immediately even when its center is outside pulse range', () => {
    const { engine, scout } = launchWorld();
    assert.ok(scout);
    const largeHost = asteroidAt('large-host', { x: 1_200, y: 0 });
    largeHost.size = 1_000;
    engine.asteroidLifecycle.insert(largeHost);

    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    assert.ok(largeHost.probe);
    const beacon = probePosition(largeHost, largeHost.probe);
    expect(
      Math.hypot(beacon.x - largeHost.position.x, beacon.y - largeHost.position.y)
    ).toBeGreaterThan(SURVEY_PROBE.RANGE);
    expect(largeHost.surveyedBy).toContain(scout.id);
  });

  test('the fourth successful launch replaces the oldest beacon while a miss preserves it', () => {
    const { engine, scout, now } = launchWorld();
    assert.ok(scout);
    const hosts = [0, 1, 2, 3].map((index) =>
      asteroidAt(`host-${index}`, { x: 200, y: index * 120 })
    );
    for (const [index, host] of hosts.entries()) {
      engine.asteroidLifecycle.insert(host);
      scout.position = { x: 0, y: host.position.y };
      scout.abilityCooldownFrames = 0;
      now.value += 1_000;
      expect(engine.abilities.use(scout.id)).toBe(true);
      resolveToolFlights(engine);
      if (index < 3) {
        expect(host.probe).toBeDefined();
      }
    }
    expect(hosts[0]?.probe).toBeNull();
    expect(hosts.slice(1).every((host) => host.probe?.ownerId === scout.id)).toBe(true);

    scout.position = { x: 0, y: -400 };
    scout.abilityCooldownFrames = 0;
    now.value += 1_000;
    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    expect(scout.utilityFlight?.phase).toBe('disintegrating');
    expect(hosts[1]?.probe).toBeDefined();
    expect(hosts[2]?.probe).toBeDefined();
    expect(hosts[3]?.probe).toBeDefined();
  });

  test('an unbounced authoritative laser damages a beacon before its asteroid', () => {
    const { engine, scout, now } = launchWorld();
    assert.ok(scout);
    const host = asteroidAt('projectile-host', { x: 200, y: 0 });
    engine.asteroidLifecycle.insert(host);
    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    assert.ok(host.probe);

    engine.laserCombat.spawn('shooter', { x: 120, y: 0 }, { x: 60, y: 0 });
    engine.laserCombat.advance(now.value + 1);
    expect(host.probe?.health).toBe(SURVEY_PROBE.MAX_HEALTH - 25);
    expect(host.health).toBe(host.maxHealth);

    engine.laserCombat.spawn('shooter', { x: 120, y: 0 }, { x: 60, y: 0 });
    engine.laserCombat.advance(now.value + 3);
    expect(host.probe).toBeNull();
    expect(engine.asteroidManager.getAsteroid(host.id)).toBe(host);
  });

  test('expiry and host removal clear the embedded beacon metadata', () => {
    const { engine, scout, now } = launchWorld();
    assert.ok(scout);
    const host = asteroidAt('expiring-host', { x: 200, y: 0 });
    engine.asteroidLifecycle.insert(host);
    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    now.value += SURVEY_PROBE.LIFETIME_MS;
    scout.lastUpdate = now.value;
    engine.advanceOneFrame(now.value);
    expect(host.probe).toBeNull();

    scout.abilityCooldownFrames = 0;
    now.value += 1;
    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    expect(engine.asteroidLifecycle.remove(host.id)).toBe(host);
    expect(engine.asteroidManager.getAsteroid(host.id)).toBeUndefined();
    expect(host.probe).toBeNull();
    expect(engine.asteroidLifecycle.remove(host.id)).toBeUndefined();
  });

  test('a beacon survives owner departure and keeps its distant sector active for a follower', () => {
    const { engine, scout, now } = launchWorld();
    assert.ok(scout);
    const host = asteroidAt('distant-host', { x: 200, y: 0 });
    engine.asteroidLifecycle.insert(host);
    expect(engine.abilities.use(scout.id)).toBe(true);
    resolveToolFlights(engine);
    assert.ok(host.probe);

    host.position = { x: 5_000, y: 0 };
    engine.removePlayer(scout.id);
    expect(host.probe).toBeDefined();

    engine.addPlayer('hauler', 'Hauler', new RecordingSocket(), { x: 0, y: 100 });
    engine.asteroidField.ensure();
    expect(engine.asteroidManager.getAsteroid(host.id)).toBe(host);

    const target = asteroidAt('distant-target', { x: 5_030, y: 0 });
    engine.asteroidLifecycle.insert(target);
    now.value += SURVEY_PROBE.PULSE_MS;
    engine.advanceOneFrame(now.value);
    expect(target.surveyedBy).toContain(scout.id);
  });

  test('regional checkpoints and restored fields strip transient beacon metadata', () => {
    const host = asteroidAt('persisted-host', { x: 200, y: 200 });
    host.probe = {
      id: 'transient-probe',
      ownerId: 'pilot',
      health: SURVEY_PROBE.MAX_HEALTH,
      maxHealth: SURVEY_PROBE.MAX_HEALTH,
      attachedAt: 1_000,
      expiresAt: 1_000 + SURVEY_PROBE.LIFETIME_MS,
      angle: 0,
      radialOffset: 35,
    };
    const field = new RegionalAsteroidField(42, new Map([['0,0', [host]]]));
    const manager = new AsteroidManager(new RNGService(42));
    field.update(manager, [{ x: 0, y: 0 }]);
    const checkpoint = field.checkpoint(manager);
    const savedHost = checkpoint.get('0,0')?.find((rock) => rock.id === host.id);
    expect(savedHost).toBeDefined();
    expect(savedHost).not.toHaveProperty('probe');

    const restored = new RegionalAsteroidField(42, new Map([['0,0', checkpoint.get('0,0') ?? []]]));
    const restoredManager = new AsteroidManager(new RNGService(42));
    restored.update(restoredManager, [{ x: 0, y: 0 }]);
    expect(restoredManager.getAsteroid(host.id)?.probe).toBeUndefined();
  });

  test('split fragments never inherit the destroyed host beacon', () => {
    const { engine, scout, now } = launchWorld();
    assert.ok(scout);
    const secondShooter = engine.addPlayer('second-shooter', 'Second', new RecordingSocket(), {
      x: 0,
      y: 100,
    });
    const host = asteroidAt('split-host', { x: 200, y: 0 });
    host.size = 50;
    host.material = 'rubble';
    host.probe = {
      id: 'split-probe',
      ownerId: scout.id,
      health: SURVEY_PROBE.MAX_HEALTH,
      maxHealth: SURVEY_PROBE.MAX_HEALTH,
      attachedAt: now.value,
      expiresAt: now.value + SURVEY_PROBE.LIFETIME_MS,
      angle: 0,
      radialOffset: 125,
    };
    engine.asteroidLifecycle.insert(host);

    const probe = host.probe;
    const destroyed = engine.asteroidMining.apply(host.id, secondShooter.id, 'laser');
    expect(destroyed.outcome).toBe('destroyed');
    expect(destroyed.newAsteroids.length).toBeGreaterThan(0);
    expect(destroyed.newAsteroids.every((fragment) => fragment.probe === undefined)).toBe(true);
    expect(host.probe).toBe(probe);
    expect(engine.asteroidManager.spatialIndex().get(host.id)).toBeUndefined();
    for (const fragment of destroyed.newAsteroids) {
      expect(engine.asteroidManager.spatialIndex().get(fragment.id)).toBe(fragment);
    }
  });

  test('only the owning socket equips and launches a Scout probe with E', () => {
    const engine = new GameEngine(42);
    const core = new WebSocketCore(engine);
    const ownerSocket = new RecordingSocket();
    const attackerSocket = new RecordingSocket();
    const join = (socket: RecordingSocket, id: string) =>
      core.handleClientMessage(
        {
          type: 'join',
          id,
          name: id,
          data: {
            position: { x: 0, y: id === 'owner' ? 0 : 100 },
            snapshotVersion: SNAPSHOT_VERSION,
            asteroidInteractions: 1,
            explorationVersion: 1,
          },
        },
        socket
      );
    join(ownerSocket, 'owner');
    join(attackerSocket, 'attacker');
    clearAsteroids(engine);
    const owner = engine.getPlayer('owner');
    assert.ok(owner);
    const host = asteroidAt('spoof-host', { x: owner.position.x + 200, y: owner.position.y });
    engine.asteroidLifecycle.insert(host);
    owner.angle = 0;
    owner.equipment = ['survey_probe'];

    core.handleClientMessage(
      { type: 'setScoutUtility', id: owner.id, data: { utilityId: 'survey_probe' } },
      attackerSocket
    );
    core.handleClientMessage({ type: 'useAbility', id: owner.id }, attackerSocket);

    expect(owner.scoutUtility).toBeUndefined();
    expect(host.probe).toBeUndefined();

    core.handleClientMessage(
      { type: 'setScoutUtility', id: owner.id, data: { utilityId: 'survey_probe' } },
      ownerSocket
    );
    expect(owner.scoutUtility).toBe('survey_probe');
    core.handleClientMessage({ type: 'useAbility', id: owner.id }, ownerSocket);
    // E with Survey Probe selected launches a beacon flight instead of a Mineral Scan.
    expect(owner.utilityFlight).toMatchObject({ kind: 'probe', phase: 'outbound' });
    expect(owner.abilityActiveFrames).toBe(0);
    resolveToolFlights(engine);
    expect(host.probe?.ownerId).toBe(owner.id);
    expect(host.surveyedBy).toEqual([owner.id]);
  });

  test('a distant attached probe wakes a neighboring sector outside every human pilot view', () => {
    const { engine, scout } = launchWorld();
    try {
      assert.ok(scout);
      const host = asteroidAt('distant-observer-host', { x: 7_900, y: 7_000 });
      scout.position = { x: 7_700, y: 7_000 };
      engine.asteroidLifecycle.insert(host);
      expect(engine.abilities.use(scout.id)).toBe(true);
      resolveToolFlights(engine);
      assert.ok(host.probe);
      scout.position = { x: 0, y: 0 };
      const target = sectorDeposits(42, 4, 3).find(
        (row) =>
          Math.hypot(row.position.x - host.position.x, row.position.y - host.position.y) <
          WORLD.interestRadius
      );
      assert.ok(target, 'Known deposit within the remote observer radius');
      expect(sectorAt(target.position).id).not.toBe(sectorAt(host.position).id);
      expect(Math.hypot(target.position.x, target.position.y)).toBeGreaterThan(
        WORLD.interestRadius
      );
      expect(engine.asteroidManager.getAsteroid(target.id)).toBeUndefined();
      const loaded = engine.asteroidField.ensure();
      expect(loaded.find((row) => row.id === target.id)).toEqual(target);
      expect(engine.asteroidManager.getAsteroid(target.id)).toBe(
        loaded.find((row) => row.id === target.id)
      );
    } finally {
      engine.stopGameLoop();
    }
  });
});
