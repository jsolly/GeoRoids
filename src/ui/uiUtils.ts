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
 * The title's launch is flying the pilot in, or has set the ship down and the pilot has not
 * touched a control yet: play holds the hull still and out of collisions, as an open map
 * does, and releasing it arms the usual spawn blink, so the pilot's first seconds in control
 * are safe wherever the launch set them down.
 */
export function isLaunchHoldOn(): boolean {
  return launchHold;
}
export function setLaunchHold(held: boolean): void {
  launchHold = held;
}

let playCovered = false;

/**
 * The title launch's arrival, for the page's play chrome: `flying` while the launch still
 * flies the pilot in (the HUD waits), `landed` as it sets the ship down (the HUD arrives with
 * the score's downbeat), absent otherwise. Published on `body[data-launch]`.
 */
export function setLaunchArrival(state: 'flying' | 'landed' | null): void {
  if (state === null) {
    delete document.body.dataset['launch'];
  } else {
    document.body.dataset['launch'] = state;
  }
}

/** Whether the title's launch is still flying the pilot in over play. */
export function launchFlying(): boolean {
  return document.body.dataset['launch'] === 'flying';
}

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
