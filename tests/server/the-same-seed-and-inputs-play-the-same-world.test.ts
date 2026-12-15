/* @vitest-environment node */
import { expect, test } from 'vitest';
import { firstDifference, playReplay, savedReplays, unmetExpectations } from './server.helpers';

// Determinism as a scenario: every saved replay in tests/server/replays/ (a seed, a scene and
// what each pilot does on which frame) plays twice in fresh worlds, and both runs must agree on
// the whole world after every frame. A bug becomes a saved replay before it is fixed; its
// `expect` names the right outcome, so the replay fails until the fix lands.

const replays = await savedReplays();

test.for(replays)(
  'A pilot can replay “$name” and the world plays out the same on every frame of every run',
  async (replay) => {
    const first = await playReplay(replay);
    const second = await playReplay(replay);

    expect(first).toHaveLength(replay.frames);
    const diverged = firstDifference(first, second);
    if (diverged !== 0) {
      // Show the first differing world, so the diff names the rows that disagree.
      expect(second[diverged - 1]?.state, `the runs first differ on frame ${diverged}`).toEqual(
        first[diverged - 1]?.state
      );
    }
    expect(diverged).toBe(0);
    // The replay is not still: the world it plays changes between its first and last frame.
    expect(first.at(-1)?.hash).not.toBe(first[0]?.hash);
    expect(unmetExpectations(replay, first.at(-1))).toEqual([]);
  }
);
