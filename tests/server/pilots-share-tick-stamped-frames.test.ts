/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { actor, serverTick, testWorld } from './server.helpers';

test('A pilot can join and get a v4 keyframe stamped with the tick it shows, and every later frame keeps time moving forward', async () => {
  const world = await testWorld({ seed: 11, scene: { pilots: [{ name: 'Ada', kit: 'scout' }] } });
  const ada = world.pilot('Ada');

  const first = await ada.frame();
  expect(first).toMatchObject({ version: 4, kind: 'keyframe' });
  expect(first.tick).toBe(serverTick(world.engine));
  expect(first.state.gameTime).toBe(first.tick);
  expect(actor(first, ada.id).id).toBe('Ada');

  await world.step(3);
  const delta = await ada.next('delta');
  expect(delta.version).toBe(4);
  expect(delta.tick).toBe(first.tick + 3);
  expect(delta.state.gameTime).toBe(delta.tick);

  await world.step(2);
  const keyframe = await ada.frame();
  expect(keyframe.tick).toBe(first.tick + 5);
  expect(keyframe.state.gameTime).toBe(keyframe.tick);
  const ticks = ada.frames.map((frame) => frame.tick);
  expect(ticks).toEqual([...ticks].sort((a, b) => a - b));
});

test('A pilot can see a crewmate who joins later, and both see each other in frames stamped with one tick', async () => {
  const world = await testWorld({ seed: 11, scene: { pilots: [{ name: 'Ada', kit: 'scout' }] } });
  const ada = world.pilot('Ada');
  await ada.frame();
  await world.step(4);

  const grace = await world.join('Grace', 'scout');
  const [adaView, graceView] = [await ada.frame(), await grace.frame()];
  expect(graceView.tick).toBe(serverTick(world.engine));
  expect(adaView.tick).toBe(graceView.tick);
  expect(actor(adaView, grace.id).position).toEqual(actor(graceView, grace.id).position);
  expect(actor(graceView, ada.id).position).toEqual(actor(adaView, ada.id).position);
});
