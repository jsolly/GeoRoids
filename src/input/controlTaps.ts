/** A finger lifted farther than this from where it landed was dragging, as a browser judges a tap. */
const TAP_DRIFT_PX = 16;

const SCROLLS = new Set(['auto', 'scroll']);

/** What a finger on `target` would scroll: the nearest box round it with more than it shows. */
function scrollerAt(target: EventTarget | null): Element | null {
  for (let box = target instanceof Element ? target : null; box; box = box.parentElement) {
    if (box.scrollHeight > box.clientHeight && SCROLLS.has(getComputedStyle(box).overflowY)) {
      return box;
    }
  }
  return null;
}

interface Drag {
  box: Element;
  from: { x: number; y: number };
  fromTop: number;
  /** Where this drag last left the box, or null before its first move, which says which way it goes. */
  top: number | null;
}

/**
 * A browser may scroll nothing for a finger that lands while another one steers, so a menu opened in
 * flight is scrolled here by the finger on it. One the browser scrolls by itself is left to it, as is
 * a finger that sets off sideways.
 */
export function scrollWithAnyFinger(signal: AbortSignal): void {
  const drags = new Map<number, Drag>();
  const move = (ev: TouchEvent) => {
    for (const { identifier, clientX, clientY } of ev.changedTouches) {
      const drag = drags.get(identifier);
      if (!drag) {
        continue;
      }
      const sideways =
        drag.top === null && Math.abs(clientX - drag.from.x) > Math.abs(clientY - drag.from.y);
      if (sideways || Math.abs(drag.box.scrollTop - (drag.top ?? drag.fromTop)) > 1) {
        drags.delete(identifier);
        continue;
      }
      if (ev.cancelable) {
        ev.preventDefault();
      }
      drag.box.scrollTop = drag.fromTop + drag.from.y - clientY;
      drag.top = drag.box.scrollTop;
    }
  };
  document.addEventListener(
    'touchstart',
    (ev) => {
      // A finger whose menu closed under it lifts unheard, and its number is soon another's.
      const held = new Set([...ev.touches].map(({ identifier }) => identifier));
      for (const identifier of drags.keys()) {
        if (!held.has(identifier)) {
          drags.delete(identifier);
        }
      }
      for (const { identifier, clientX: x, clientY: y, target } of ev.changedTouches) {
        drags.delete(identifier);
        const box = scrollerAt(target);
        // Two fingers on the menu itself are the browser's to read.
        const steers = [...ev.touches].some(
          (other) => !(other.target instanceof Node && box?.contains(other.target))
        );
        if (box && steers) {
          drags.set(identifier, { box, from: { x, y }, fromTop: box.scrollTop, top: null });
          // Heard only while it scrolls: a listener that may cancel a touch slows every other one.
          document.addEventListener('touchmove', move, { capture: true, passive: false, signal });
        }
      }
    },
    { capture: true, passive: true, signal }
  );
  const lift = (ev: TouchEvent) => {
    for (const { identifier } of ev.changedTouches) {
      drags.delete(identifier);
    }
    if (drags.size === 0) {
      document.removeEventListener('touchmove', move, { capture: true });
    }
  };
  for (const end of ['touchend', 'touchcancel'] as const) {
    document.addEventListener(end, lift, { capture: true, passive: true, signal });
  }
}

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
  const forgetDragged = (ev: TouchEvent) => {
    for (const { identifier, clientX, clientY } of ev.changedTouches) {
      const start = landed.get(identifier);
      if (start && Math.hypot(clientX - start.x, clientY - start.y) > TAP_DRIFT_PX) {
        landed.delete(identifier);
      }
    }
  };
  // Judged on the way too: a finger that scrolled a list and came back is no tap.
  document.addEventListener('touchmove', forgetDragged, { capture: true, passive: true, signal });
  document.addEventListener(
    'touchend',
    (ev) => {
      forgetDragged(ev);
      if (!amongOthers) {
        return;
      }
      for (const { identifier, target, clientX, clientY } of ev.changedTouches) {
        const button = target instanceof Element ? target.closest('button:enabled') : null;
        if (!landed.has(identifier) || !button) {
          continue;
        }
        // No browser may add a click of its own, which would land on whatever this one opens. Once
        // the steering thumb has slid, Chromium lets no finger's touch be cancelled, and adds none.
        if (ev.cancelable) {
          ev.preventDefault();
        }
        // `detail` 1, as a finger's click has: 0 is a keyboard's, which some controls answer apart.
        button.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX, clientY })
        );
      }
    },
    { capture: true, passive: false, signal }
  );
}
