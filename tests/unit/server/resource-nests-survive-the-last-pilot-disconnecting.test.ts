/* @vitest-environment node */
import assert from 'node:assert/strict';
import { expect, test } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import { DAMAGE } from '../../../shared/constants/gameplay';
import { SPIDER } from '../../../shared/terrainSpider';
import { RecordingSocket } from '../../support/recordingSocket';
import { parkSatellitePickups } from '../../support/satellitePickups';

test.each(['full', 'combat-only'] as const)(
  '%s: the last pilot disconnecting preserves a wounded resource guard and its slain nestmate',
  (mode) => {
    const engine = new GameEngine(81);
    const advance = () =>
      mode === 'full' ? engine.advanceOneFrame() : engine.advanceCombatFrame();
    try {
      const pilot = engine.addPlayer('pilot', 'Pilot', new RecordingSocket(), {
        x: 13_000,
        y: 5_000,
      });
      engine.prepareDiagnosticWorld('traversal');
      for (const rock of engine.asteroidManager.getAllAsteroids()) {
        engine.asteroidLifecycle.remove(rock.id);
      }
      parkSatellitePickups(engine.satellitePickupManager);
      pilot.position = { x: 13_000, y: 5_000 };
      engine.asteroidLifecycle.insert({
        id: 'guarded-metal',
        position: { x: 15_000, y: 5_000 },
        velocity: { x: 0, y: 0 },
        size: 24,
        health: 75,
        maxHealth: 75,
        material: 'metal',
        jaggedness: 0.5,
        rotation: 0,
        angularVelocity: 0,
        vertices: 4,
        offsets: [1, 1, 1, 1],
      });
      advance();
      const [wounded, killed] = engine.spiderField.snapshot().spiders;
      assert(wounded && killed);
      const graze = engine.laserCombat.spawn(pilot.id, wounded.position, { x: 1, y: 0 });
      assert(graze);
      graze.energy = 0.5;
      engine.laserCombat.advance();
      assert(engine.laserCombat.spawn(pilot.id, killed.position, { x: 1, y: 0 }));
      engine.laserCombat.advance();
      const before = engine.spiderField
        .snapshot()
        .spiders.map(({ id, health }) => ({ id, health }));
      expect(before).toHaveLength(SPIDER.NEST_GUARDS - 1);
      expect(before.find(({ id }) => id === wounded.id)?.health).toBe(
        SPIDER.MAX_HEALTH - DAMAGE.LASER_HIT * 0.5
      );
      engine.removePlayer(pilot.id);
      expect(engine.spiderField.snapshot().spiders).toEqual([]);
      advance();
      expect(engine.spiderField.snapshot().spiders).toEqual([]);
      engine.addPlayer('returning', 'Returning', new RecordingSocket(), { x: 13_000, y: 5_000 });
      advance();
      expect(
        engine.spiderField.snapshot().spiders.map(({ id, health }) => ({ id, health }))
      ).toEqual(before);
    } finally {
      engine.stopGameLoop();
    }
  }
);
