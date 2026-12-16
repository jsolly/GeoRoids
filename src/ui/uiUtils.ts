let playView = false;
let launchHold = false;

export function isPlayViewOn(): boolean {
  return playView;
}
export function resetPlayView(): void {
  playView = false;
  launchHold = false;
  playCovered = false;
}

/**
 * The title's launch is still flying the pilot in: play holds the hull still and out of
 * collisions, as an open map does, and releasing it arms the usual spawn blink, so the
 * pilot's first seconds in control are safe wherever the launch set them down.
 */
export function isLaunchHoldOn(): boolean {
  return launchHold;
}
export function setLaunchHold(held: boolean): void {
  launchHold = held;
}

let playCovered = false;

/**
 * The title's launch covers the whole playfield (before its dissolve begins): play keeps
 * simulating and sounding but need not paint frames nobody can see, so the launch gets the
 * frame budget.
 */
export function isPlayCovered(): boolean {
  return playCovered;
}
export function setPlayCovered(covered: boolean): void {
  playCovered = covered;
}

/** Publish the new state before notifying the shell and other synchronous readers. */
export function setPlayView(inPlay: boolean): void {
  playView = inPlay;
  window.dispatchEvent(new CustomEvent(inPlay ? 'playViewOn' : 'playViewOff'));
}
