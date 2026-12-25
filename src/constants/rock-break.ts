import { cameraMotionAllowed } from './user-preferences';

/** A shot-apart rock holds still, its cracks opening, this long before it bursts, ms (a visual hit-stop). */
const HOLD_MS = 66;
/** One frame this long (ms) would freeze the rock far longer than the hit-stop, so it bursts at once. */
const HOLD_FRAME_MS = 45;

/**
 * How long a break holds, counted from the first frame that draws it, when frames are `frameMs`
 * apart; none under reduced motion. The scene draws the hold (`rockEffects.ts`); every
 * layer of the sound starts with it, since it is short enough to read as one blow.
 */
export function rockBreakHoldMs(frameMs: number) {
  return !cameraMotionAllowed() || frameMs >= HOLD_FRAME_MS ? 0 : HOLD_MS;
}
