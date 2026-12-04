import { expect, test } from 'vitest';
import { EntityManager } from '../../../server/core/EntityManager';
import { RNGService } from '../../../server/core/RNGService';
import { TOWN_HEARTH } from '../../../shared/furnaces';
import { activatePlayerShield, PLAYER_SHIELD } from '../../../shared/playerShield';
import { GameServerWorld, useQuietServerConsole } from '../scenarios/support/gameServerWorld';

useQuietServerConsole();

test('shield blocks damage for two seconds and stays on cooldown after protection ends', () => {
  const entities = new EntityManager(new RNGService(7));
  const pilot = entities.addPlayer('pilot', 'Pilot', undefined, { x: 2000, y: 0 });
  delete pilot.spawnProtectionTimer;
  expect(activatePlayerShield(pilot)).toBe(true);
  expect(entities.damageEntity(pilot.id, 30)).toBeNull();
  expect(pilot.health).toBe(pilot.maxHealth);
  expect(activatePlayerShield(pilot)).toBe(false);
  for (let tick = 0; tick < PLAYER_SHIELD.durationFrames; tick++) {
    entities.updateRespawns();
  }
  expect(pilot.shieldFrames).toBe(0);
  expect(activatePlayerShield(pilot)).toBe(false);
  entities.damageEntity(pilot.id, 30);
  expect(pilot.health).toBe(pilot.maxHealth - 30);
  for (let tick = PLAYER_SHIELD.durationFrames; tick < PLAYER_SHIELD.cooldownFrames; tick++) {
    entities.updateRespawns();
  }
  expect(activatePlayerShield(pilot)).toBe(true);
});

test('a shield command raises protection only for a live pilot who is flying freely', () => {
  const world = new GameServerWorld();
  try {
    const pilot = world.join('Pilot', { x: 2000, y: 0 });
    const actor = world.entity(pilot);
    const raise = () => world.send(pilot, { type: 'activateShield', id: pilot.id, data: {} });

    world.engine.pilotSessions.setOverlayHold(pilot.id, true);
    raise();
    expect(actor.shieldFrames ?? 0).toBe(0);
    world.engine.pilotSessions.setOverlayHold(pilot.id, false);

    actor.downedUntil = world.engine.getServerTime() + 10_000;
    raise();
    expect(actor.shieldFrames ?? 0).toBe(0);
    expect(actor.shieldCooldownFrames ?? 0).toBe(0);
    actor.downedUntil = null;

    // A real pipe ride also holds the hull, which refuses first; this ride
    // carries no hold, so the transit check alone must refuse.
    actor.furnaceTransit = {
      sourceId: TOWN_HEARTH.id,
      destinationId: 'street-1-0',
      startedAt: world.engine.getServerTime(),
      durationMs: 3_000,
    };
    raise();
    expect(actor.shieldFrames ?? 0).toBe(0);
    expect(actor.shieldCooldownFrames ?? 0).toBe(0);
    actor.furnaceTransit = null;

    raise();
    expect(actor.shieldFrames).toBe(PLAYER_SHIELD.durationFrames);
    expect(actor.shieldCooldownFrames).toBe(PLAYER_SHIELD.cooldownFrames);
  } finally {
    world.dispose();
  }
});
