import { boundedDiagnosticError } from '../../shared/stateDiagnostics';
import { LOCAL_STORAGE_KEYS } from '../constants/user-preferences';
import { logger } from '../utils/Logger';
import { getStoredItem, setStoredItem } from '../utils/safeStorage';

type HapticKind = 'asteroidIgnition' | 'preview' | 'shot' | 'hit' | 'boom' | 'ability' | 'pickup';

const PATTERNS: Record<HapticKind, number | number[]> = {
  asteroidIgnition: 20,
  preview: 24,
  shot: 12,
  hit: 32,
  boom: [40, 40, 80],
  ability: 28,
  pickup: 16,
};

const MIN_GAP_MS: Record<HapticKind, number> = {
  asteroidIgnition: 80,
  preview: 0,
  shot: 40,
  hit: 50,
  boom: 180,
  ability: 80,
  pickup: 40,
};

const lastPlayedAt = new Map<HapticKind, number>();
let failureReported = false;

/** Desktop Chrome exposes `vibrate` without a motor; require a touch device too. */
export function hapticsApiAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.vibrate === 'function' &&
    typeof matchMedia === 'function' &&
    matchMedia('(pointer: coarse)').matches
  );
}

export function hapticsPreferenceOn(): boolean {
  return getStoredItem(LOCAL_STORAGE_KEYS.hapticsOn) === 'true';
}

function hapticsIsEnabled(): boolean {
  return hapticsApiAvailable() && hapticsPreferenceOn();
}

function vibrateNow(pattern: number | number[]): void {
  if (!hapticsApiAvailable()) {
    return;
  }
  try {
    navigator.vibrate(pattern);
    failureReported = false;
  } catch (error) {
    if (!failureReported) {
      failureReported = true;
      logger.error(
        'HAPTICS',
        'Vibration failed; continuing without this cue',
        boundedDiagnosticError(error, 'Unknown browser failure')
      );
    }
  }
}

function playHaptic(kind: HapticKind): void {
  if (!hapticsIsEnabled()) {
    return;
  }
  const now = performance.now();
  const previous = lastPlayedAt.get(kind) ?? Number.NEGATIVE_INFINITY;
  if (now - previous < MIN_GAP_MS[kind]) {
    return;
  }
  lastPlayedAt.set(kind, now);
  vibrateNow(PATTERNS[kind]);
}

/** Crew and world FX share sound helpers; only the local ship should buzz. */
export function playLocalHaptic(isLocal: boolean, kind: HapticKind): void {
  if (isLocal) {
    playHaptic(kind);
  }
}

export function setHaptics(enabled: boolean): void {
  if (enabled && !hapticsApiAvailable()) {
    return;
  }
  setStoredItem(LOCAL_STORAGE_KEYS.hapticsOn, String(enabled));
  if (!enabled) {
    vibrateNow(0);
    return;
  }
  vibrateNow(PATTERNS.preview);
}
