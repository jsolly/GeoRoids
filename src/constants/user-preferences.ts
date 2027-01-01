import { getStoredItem, setStoredItem } from '../utils/safeStorage';
import { LOG_LEVEL_NAMES, type LogLevelName } from './index';

export const LOCAL_STORAGE_KEYS = {
  soundOn: 'soundOn',
  musicOn: 'musicOn',
  hapticsOn: 'hapticsOn',
  motionOn: 'motionOn',
  debugHudHidden: 'debugHudHidden',
};

/* Preferences from Localstorage */

/** Camera motion (shake, zoom pulses, hit-stop). On unless the pilot turned it off. */
function motionIsOn(): boolean {
  return getStoredItem(LOCAL_STORAGE_KEYS.motionOn) !== 'false';
}

export function setMotionPreference(enabled: boolean): void {
  setStoredItem(LOCAL_STORAGE_KEYS.motionOn, String(enabled));
}

/** The in-game Motion setting and the operating system's reduced-motion request both apply. */
export function cameraMotionAllowed(): boolean {
  return motionIsOn() && !systemReducesMotion();
}

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** The operating system's own request for less motion, which the Motion setting cannot override. */
export function systemReducesMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia?.(REDUCED_MOTION_QUERY).matches === true
  );
}

export function soundIsOn(): boolean {
  return getStoredItem(LOCAL_STORAGE_KEYS.soundOn) !== 'false';
}

export function musicIsOn(): boolean {
  return getStoredItem(LOCAL_STORAGE_KEYS.musicOn) !== 'false';
}

/** Diagnostics are scoped to the debug route, never remembered on the player page. */
export function debugIsOn(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window.location.pathname === '/debug' || window.location.pathname === '/debug/')
  );
}

export function clientLogLevel(): LogLevelName {
  if (!debugIsOn()) {
    return 'info';
  }
  const level = new URLSearchParams(window.location.search).get('log-level');
  return LOG_LEVEL_NAMES.find((name) => name === level && name !== 'error') ?? 'info';
}
