import { GAME } from './constants/gameplay';

/** One bounded fleet per inhabited world, independent of explored sector count. */
export const AI_SHIPS = {
  spawnDelayFrames: 5 * GAME.FPS,
  tetherRadius: 1_800,
  workRadius: 700,
  workerLoiterRadius: 450,
  workerLoiterTolerance: 100,
  avoidRadius: 200,
} as const;
