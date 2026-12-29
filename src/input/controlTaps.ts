/** A finger lifted farther than this from where it landed was dragging, as a browser judges a tap. */
const TAP_DRIFT_PX = 16;

/**
 * A browser makes a click only of a tap with no other finger on the screen, and a phone pilot nearly
 * always has one down: it steers. So a button tapped among other fingers gets here, as its own
 * finger lifts, the click a lone tap would have sent it.
 */
export function clickWithAnyFinger(signal: AbortSignal): void {
  const landed = new Map<number, { x: number; y: number }>();
  let amongOthers = false;
  document.addEventListener(
    'touchstart',
    (ev) => {
      if (ev.touches.length === 1) {
        landed.clear();
      }
      amongOthers = ev.touches.length > 1;
      for (const { identifier, clientX: x, clientY: y } of ev.changedTouches) {
        landed.set(identifier, { x, y });
      }
    },
    { capture: true, passive: true, signal }
  );
  document.addEventListener(
    'touchend',
    (ev) => {
      // A touch that scrolled a list can no longer be cancelled, and is no tap.
      if (!amongOthers || !ev.cancelable) {
        return;
      }
      for (const { identifier, target, clientX, clientY } of ev.changedTouches) {
        const start = landed.get(identifier);
        const button = target instanceof Element ? target.closest('button:enabled') : null;
        if (!start || !button || Math.hypot(clientX - start.x, clientY - start.y) > TAP_DRIFT_PX) {
          continue;
        }
        // No browser may add a click of its own, which would land on whatever this one opens.
        ev.preventDefault();
        // `detail` 1, as a finger's click has: 0 is a keyboard's, which some controls answer apart.
        button.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX, clientY })
        );
      }
    },
    { capture: true, passive: false, signal }
  );
}
