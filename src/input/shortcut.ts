/**
 * Whether a key press or wheel turn belongs to the browser or the system: Ctrl, Alt or Cmd is down
 * with it. The game binds none of them, so every handler of the page's keys and wheel leaves such
 * an event alone: it moves nothing in the game, and the browser still gets it. Shift by itself is
 * Contour Lock, and no part of a shortcut here.
 */
export function isShortcut(event: KeyboardEvent | WheelEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey;
}
