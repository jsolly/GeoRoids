/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { testWorld } from './server.helpers';

/** Open field far from Town Square's furnace intake and the landmark belt. */
const FIELD = { x: -9_000, y: 9_000 };

test('A pilot can chip a colossal metal deposit twice while a crewmate watches, and both are told the mineral, the shooter and a wear that climbs with each chip', async () => {
  const rock = { x: FIELD.x + 160, y: FIELD.y };
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [
        { name: 'Miner', kit: 'scout', at: FIELD },
        { name: 'Wingman', kit: 'scout', at: { x: FIELD.x, y: FIELD.y + 30 } },
      ],
      rocks: [{ id: 'wire-metal-deposit', material: 'metal', size: 100, at: rock }],
      pickupsAt: { x: FIELD.x - 2_400, y: FIELD.y - 2_400 },
    },
  });
  const [miner, wingman] = [world.pilot('Miner'), world.pilot('Wingman')];
  const marks = [miner.wire.mark(), wingman.wire.mark()] as const;

  await world.shoot(miner, 'wire-metal-deposit');
  await world.shoot(miner, 'wire-metal-deposit');
  await miner.frame();
  await wingman.frame();

  const heard = [miner, wingman].map((pilot, index) =>
    pilot.wire.messages
      .slice(marks[index])
      .filter((message) => message.type === 'asteroidHit')
      .map((message) => message.data as Record<string, unknown>)
  );
  for (const hits of heard) {
    expect(hits).toHaveLength(2);
    for (const hit of hits) {
      expect(hit).toMatchObject({
        asteroidId: 'wire-metal-deposit',
        material: 'metal',
        shooterId: miner.id,
      });
    }
    const [first, second] = hits.map((hit) => hit['wear'] as number);
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first as number);
    expect(second).toBeLessThan(1);
  }
  expect(heard[1]).toEqual(heard[0]);
});
