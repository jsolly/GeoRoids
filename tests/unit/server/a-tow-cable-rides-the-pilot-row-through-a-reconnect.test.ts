import { strict as assert } from 'node:assert';
import { expect, test } from 'vitest';
import type { AsteroidData, ServerEntityData } from '../../../shared-types';
import { resolveToolFlights } from '../../support/tool-flight';
import {
  GameServerWorld,
  type Pilot,
  useQuietServerConsole,
} from '../scenarios/support/gameServerWorld';

useQuietServerConsole();

/** Far from Town Square, so no furnace intake swallows the cargo. */
const FIELD = { x: 6_000, y: 0 };

function cargo(): AsteroidData {
  return {
    id: 'towed-ore',
    position: { x: FIELD.x + 100, y: FIELD.y },
    velocity: { x: 0, y: 0 },
    size: 25,
    material: 'metal',
    ore: 'metal',
    health: 75,
    maxHealth: 75,
    jaggedness: 0,
    rotation: 0,
    angularVelocity: 0,
    vertices: 4,
    offsets: [1, 1, 1, 1],
  };
}

function row(world: GameServerWorld, viewer: Pilot, pilotId: string): ServerEntityData {
  const found = world.snapshot(viewer).entities.find((entity) => entity.id === pilotId);
  assert(found, `${viewer.name} sees ${pilotId}`);
  return found;
}

test('a Hauler’s tow cable reaches every pilot’s snapshot and still holds its cargo after a reconnect', () => {
  const world = new GameServerWorld();
  try {
    const hauler = world.join('Hauler', FIELD, { kitId: 'hauler' });
    const wingmate = world.join('Wingmate', { x: FIELD.x, y: FIELD.y + 150 });
    world.clearAsteroids();
    const rock = cargo();
    world.engine.asteroidLifecycle.insert(rock);
    world.send(hauler, {
      type: 'setHaulerUtility',
      id: hauler.id,
      data: { utilityId: 'tow_cable' },
    });
    // The Hauler faces the rock and fires the tow line.
    const actor = world.entity(hauler);
    actor.angle = 0;
    world.send(hauler, { type: 'useAbility', id: hauler.id, data: {} });
    resolveToolFlights(world.engine);
    expect(actor.harpoonTargetId).toBe(rock.id);

    world.broadcastGameState();
    const attached = row(world, hauler, hauler.id).towCable;
    assert(attached, 'the Hauler’s own snapshot row carries its cable');
    expect(attached.targetId).toBe(rock.id);
    expect(attached.restLength).toBeGreaterThanOrEqual(99);
    expect(row(world, wingmate, hauler.id).towCable).toEqual(attached);

    // The connection drops and the same browser key resumes the pilot.
    world.dropTransport(hauler);
    world.tick();
    const back = world.resume(hauler);
    expect(row(world, back, hauler.id).towCable).toEqual(attached);

    // The resumed Hauler flies off and the cable it kept drags the cargo after it.
    actor.position = { x: FIELD.x - 200, y: FIELD.y };
    world.engine.advanceOneFrame();
    expect(rock.velocity.x).toBeLessThan(0);
    world.broadcastGameState();
    expect(row(world, back, hauler.id).towCable).toEqual(attached);

    // Releasing the cable clears it from every pilot's row.
    world.send(back, { type: 'useAbility', id: hauler.id, data: {} });
    world.broadcastGameState();
    expect(actor.harpoonTargetId).toBeNull();
    expect(row(world, back, hauler.id).towCable).toBeNull();
    expect(row(world, wingmate, hauler.id).towCable).toBeNull();
  } finally {
    world.dispose();
  }
});
