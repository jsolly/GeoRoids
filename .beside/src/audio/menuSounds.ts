/**
 * Menu feel: a soft tick when the pointer or keyboard focus arrives on a
 * control of a menu screen (title, ship picker, preferences, Enter Universe).
 * Clicks keep their own cues (`select-scout`, `select-hauler`, `launch-ignition`, `ui-tick`); this only
 * voices arriving, once per control, so sweeping across a card is not a buzz.
 */
import { playCue } from './soundEngine';

const MENU_CONTROLS =
  '.start-screen button, .start-screen a[href], .start-screen [role="checkbox"], .start-screen [role="radio"]';

export function mountMenuSounds(root: Document = document): () => void {
  let current: Element | null = null;
  const arrive = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest(MENU_CONTROLS) : null;
    if (target === current) {
      return;
    }
    current = target;
    if (target && !target.matches(':disabled, [aria-disabled="true"]')) {
      playCue('ui-hover');
    }
  };
  const scope = new AbortController();
  root.addEventListener('pointerover', arrive, { signal: scope.signal });
  root.addEventListener('focusin', arrive, { signal: scope.signal });
  return () => scope.abort();
}
