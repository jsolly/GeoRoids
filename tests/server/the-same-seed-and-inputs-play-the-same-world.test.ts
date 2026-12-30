/* @vitest-environment node */
import { expect, test } from 'vitest';
import {
  firstDifference,
  playReplay,
  playReplayInAnotherProcess,
  savedReplays,
  unmetExpectations,
} from './server.helpers';

// Determinism as a scenario: every saved replay in tests/server/replays/ (a seed, a scene and
// what each pilot does on which frame) plays twice in fresh worlds in this process and once in a
// separate process, and every run must agree on the whole world from the moment its scene is
// placed, through the scene's own setup frames, after every frame. A bug becomes a saved replay
// before it is fixed; its `expect` names the right outcome, so the replay fails until the fix.

const replays = await savedReplays();

test.for(replays)(
  'A pilot can replay “$name” and the world plays out the same on every frame of every run',
  async (replay) => {
    const first = await playReplay(replay);
    const second = await playReplay(replay);
    const elsewhere = await playReplayInAnotherProcess(replay);

    expect(first.length).toBeGreaterThan(replay.frames);
    const diverged = firstDifference(first, second);
    if (diverged !== 0) {
      // Show the first differing world, so the diff names the rows that disagree.
      expect(
        second[diverged - 1]?.state,
        `the runs first differ at tick ${first[diverged - 1]?.state.tick}`
      ).toEqual(first[diverged - 1]?.state);
    }
    expect(diverged).toBe(0);
    const apart = firstDifference(
      first,
      elsewhere.map((hash) => ({ hash }))
    );
    expect(
      apart,
      `a run in another process first differs at tick ${first[apart - 1]?.state.tick}`
    ).toBe(0);
    // The replay is not still: the world it plays changes between its first and last frame.
    expect(first.at(-1)?.hash).not.toBe(first[0]?.hash);
    expect(unmetExpectations(replay, first.at(-1))).toEqual([]);
  }
);
