/* @vitest-environment node */

import { afterEach, expect, test, vi } from 'vitest';
import { GameEngine } from '../../../server/core/GameEngine';
import { ServerClock } from '../../../server/core/ServerClock';

const engines: GameEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) {
    engine.stopGameLoop();
  }
  vi.restoreAllMocks();
});

test('a motion step with no pilot swept early copies nothing, and one with a swept pilot still reports it', () => {
  const engine = new GameEngine(
    82,
    new ServerClock({ wallNow: () => 100_000, monotonicNow: () => 0 })
  );
  engines.push(engine);
  const motion = engine.playerMotion;
  const swept: string[] = motion['sweptEarly'];
  const splice = vi.spyOn(swept, 'splice');
  expect(motion.step(1)).toEqual([]);
  expect(splice).not.toHaveBeenCalled();

  swept.push('departed-early');
  expect(motion.step(2)).toEqual(['departed-early']);
  expect(splice).toHaveBeenCalledTimes(1);
  expect(swept).toEqual([]);
});
