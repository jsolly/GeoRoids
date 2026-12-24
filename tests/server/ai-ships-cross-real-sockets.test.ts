/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { testWorld } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };

test('A pilot can fly beside the AI Worker, but can neither steer it nor claim it', async () => {
  const world = await testWorld({
    seed: 29,
    scene: { pilots: [{ name: 'Human', kit: 'scout', at: FIELD }], worker: true },
  });
  const human = world.pilot('Human');

  const seen = await human.frame();
  const bots = seen.state.entities.filter((row) => row.botRole);
  expect(bots.map((row) => [row.botRole, row.name])).toEqual([['worker', 'AI Worker']]);
  const [worker] = bots;
  if (!worker) {
    throw new Error('The AI Worker is not on the wire');
  }
  expect(worker.id).toBe('bot-1');

  // The human's client reports a pose for the worker, as if it flew it far away.
  human.wire.send({
    type: 'update',
    id: worker.id,
    data: {
      position: { x: 40_000, y: 40_000 },
      velocity: { x: 0, y: 0 },
      angle: 0,
      thrusting: false,
    },
  });
  await human.settle();
  const after = await human.frame();
  const unmoved = after.state.entities.find((row) => row.id === worker.id);
  expect(unmoved?.position).toEqual(worker.position);
  expect(world.engine.getPlayer(worker.id)?.ws).toBeUndefined();
  expect(world.engine.pilotLedger.has(worker.id)).toBe(false);
  expect(world.engine.getPlayerCount()).toBe(1);
});
