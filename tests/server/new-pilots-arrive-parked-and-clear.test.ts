/* @vitest-environment node */
import { expect, test } from 'vitest';
import { GAME_TICK_MS } from '../../shared/gameClock';
import { createGuestKey, createPageSessionId } from '../../shared/pilotResume';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { testWorld } from './server.helpers';

/** Far from Town Square's rocks, on open floor. */
const AT = { x: 3000, y: -3000 };
/** A boulder drifting straight at the pilot, which stands on them after 30 frames. */
const BOULDER = {
  id: 'boulder',
  material: 'metal',
  size: 40,
  at: { x: AT.x - 180, y: AT.y },
  velocity: { x: 6, y: 0 },
} as const;
const BOULDER_FRAMES = 30;
/** Frames until the world frees a dropped pilot's place, so they come back as a new arrival. */
const GRACE_FRAMES = Math.ceil(PLAYER_MOTION.reconnectGraceMs / GAME_TICK_MS) + 1;

test('A pilot whose page has sent nothing since it joined or rejoined is parked and unhurt as boulders drift into them', async () => {
  const key = createGuestKey();
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [{ name: 'Vera', kit: 'scout', key, page: createPageSessionId(), at: AT }],
      rocks: [BOULDER],
      joinProtection: false,
    },
  });
  const vera = world.pilot('Vera');
  const ship = async (pilot: typeof vera) =>
    (await pilot.frame()).state.entities.find((entity) => entity.id === pilot.id);

  await world.step(BOULDER_FRAMES);
  expect(await ship(vera)).toMatchObject({ health: 100, position: AT });

  await vera.drop();
  await world.left(vera);
  await world.step(GRACE_FRAMES);
  const back = await world.join('Vera', 'scout', key, createPageSessionId());
  expect(back.id).toBe(vera.id);
  world.engine.updatePlayer(back.id, { spawnProtectionTimer: 0 });
  const returned = await ship(back);
  expect(returned?.health).toBe(100);
  const { x, y } = returned?.position ?? AT;
  world.addRock({ ...BOULDER, id: 'second-boulder', at: { x: x - 180, y } });
  await world.step(BOULDER_FRAMES);
  expect(await ship(back)).toMatchObject({ health: 100, position: { x, y } });
});
