import type { Position } from '../../shared-types';
import { registerSoundStopHook } from './audioRuntime';
import { playCue } from './soundEngine';

// C-major pentatonic: composed three-note answers, all compatible with the
// lower extraction ostinato. A shared clock keeps both parts in one phrase.
const PICKUP_NOTES = [4, 7, 12, 2, 4, 9, 7, 9, 16, 7, 4, 12];
const EXTRACTION_NOTES = [0, 7, 4, 12];
const PHRASE_GAP_MS = 1400;
let lastNoteAt = Number.NEGATIVE_INFINITY;
let pickupStep = 0;
let extractionStep = 0;

/** New flights, reconnects, mute and hidden tabs must not retain a half-phrase. */
export function resetResourceMusic(): void {
  lastNoteAt = Number.NEGATIVE_INFINITY;
  pickupStep = 0;
  extractionStep = 0;
}
registerSoundStopHook(resetResourceMusic);

function playResourceNote(part: 'extraction' | 'pickup', position?: Position): void {
  const now = performance.now();
  if (now - lastNoteAt > PHRASE_GAP_MS) {
    pickupStep = 0;
    extractionStep = 0;
  }
  const semitones =
    part === 'extraction'
      ? (EXTRACTION_NOTES[extractionStep] ?? 0)
      : (PICKUP_NOTES[pickupStep] ?? 4);
  const cue = part === 'extraction' ? 'tap-eject' : 'loot-pickup';
  // Muted, offscreen and still-loading notes never advance the melody.
  if (!playCue(cue, { ...(position ? { at: position } : {}), semitones })) {
    return;
  }
  lastNoteAt = now;
  if (part === 'extraction') {
    extractionStep = (extractionStep + 1) % EXTRACTION_NOTES.length;
  } else {
    pickupStep = (pickupStep + 1) % PICKUP_NOTES.length;
  }
}

export function playTapEjection(position: Position): void {
  playResourceNote('extraction', position);
}

export function playLootPickup(position?: Position): void {
  playResourceNote('pickup', position);
}
