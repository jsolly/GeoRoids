/**
 * Whether a key press or wheel turn belongs to the browser or the system: Ctrl, Alt or Cmd is down
 * with it. The game binds none of them, so every handler of the page's keys, and of the wheel in
 * flight, leaves such an event alone: it moves nothing in the game, and the browser still gets it.
 * The one exception is Ctrl+wheel over the open universe map (`src/ui/universeMap.ts`), which zooms
 * the map: browsers send a trackpad pinch as that. Shift by itself is Contour Lock, and no part of a
 * shortcut here.
 */
export function isShortcut(event: KeyboardEvent | WheelEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey;
}

/** The keys that press a focused button or link, and the one that steps back from it. */
const BUTTON_KEYS = new Set(['Enter', 'Space', 'ShiftLeft', 'ShiftRight']);

/**
 * Whether a key belongs to the control that has the focus: every key to a field, and to a button or
 * link only those that press it or step back from it. The ship still flies on the rest.
 */
export function focusKeeps({ target, code }: KeyboardEvent): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return (
    target.closest('input, textarea, select, [contenteditable]') !== null ||
    (BUTTON_KEYS.has(code) && target.closest('button, summary, a[href], [role=button]') !== null)
  );
}
