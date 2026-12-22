import { cameraMotionAllowed } from './user-preferences';

/** A shot-apart rock holds still and hot this long before it bursts, ms (a visual hit-stop). */
const HOLD_MS = 50;
/** One frame this long (ms) would freeze the rock far longer than the hit-stop, so it bursts at once. */
const HOLD_FRAME_MS = 30;

/**
 * How long a break holds, counted from the first frame that draws it, when frames are `frameMs`
 * apart; none under reduced motion. The scene draws the hold (`rockEffects.ts`) and the sound
 * keeps it (`worldSounds.ts`): the crack and the thump land with the held rock, the blast and the
 * debris with the burst.
 */
export function rockBreakHoldMs(frameMs: number) {
  return !cameraMotionAllowed() || frameMs >= HOLD_FRAME_MS ? 0 : HOLD_MS;
}
