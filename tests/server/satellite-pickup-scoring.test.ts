/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { satellitePickupRow } from '../../scripts/harness/satellitePickups';
import { SATELLITE_PICKUP } from '../../shared/constants/gameplay';
import { actor, testWorld } from './server.helpers';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Inside the pickup's collection range, without touching its hull. */
const NEARBY = SATELLITE_PICKUP.AUTO_COLLECT_RANGE - 30;

test('A pilot can fly near a loose satellite pickup and collect it for points without claiming it', async () => {
  // The world stands still while the scene is set: nothing moves until the scenario steps it.
  const world = await testWorld({
    seed: 23,
    scene: { pilots: [{ name: 'Collector', kit: 'scout' }], joinProtection: false },
  });
  const collector = world.pilot('Collector');
  const pickup = world.engine.satellitePickupManager.getAllPickups()[0];
  if (!pickup) {
    throw new Error('A fresh world gives its first pilot satellite pickups to find');
  }
  const spot = { x: pickup.position.x + NEARBY, y: pickup.position.y };
  world.place(collector, spot);
  const before = collector.wire.mark();

  // One frame passes with the pilot in range; the pilot sends nothing.
  await world.step(1);
  const seen = await collector.frame();

  expect(actor(seen, collector.id).cargo).toBe(SATELLITE_PICKUP.SCORE_BONUS);
  // A connected pilot with nothing in orbit deploys the collected satellite at once.
  expect(satellitePickupRow(world.engine.satellitePickupManager, pickup.id)).toMatchObject({
    ownerId: collector.id,
    state: 'orbiting',
  });
  const collected = collector.wire.messages
    .slice(before)
    .find((message) => message.type === 'satellitePickupCollected');
  if (!collected || !isRecord(collected.data)) {
    throw new Error('The pilot was never told of the collection');
  }
  expect(collected.data['playerId']).toBe(collector.id);
  expect(collected.data['pickupId']).toBe(pickup.id);
  expect(collected.data['scoreBonus']).toBe(SATELLITE_PICKUP.SCORE_BONUS);
  const source = collected.data['position'];
  if (!isRecord(source) || typeof source['x'] !== 'number' || typeof source['y'] !== 'number') {
    throw new Error('The collection names where it happened');
  }
  expect(Math.hypot(source['x'] - spot.x, source['y'] - spot.y)).toBeLessThanOrEqual(
    SATELLITE_PICKUP.AUTO_COLLECT_RANGE
  );
});
