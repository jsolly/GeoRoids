import type { Position } from '../../shared-types';
import { registerSoundStopHook } from './audioRuntime';
import { playCue } from './soundEngine';

// C-major pentatonic, compatible with the extraction ostinato under it. Ore banked in a row
// climbs: each note starts a step over the last, whether the pieces came one by one or in a heap.
const PICKUP_NOTES = [0, 4, 7, 9, 12, 14, 16, 19, 21, 24];
const EXTRACTION_NOTES = [0, 7, 4, 12];
const PHRASE_GAP_MS = 1400;
/** Notes stand at least this far apart (ms): a heap of ore is a run up the scale, never a chord. */
const NOTE_SPACING_MS = 75;
/** The run is at most this far behind the ore (ms); what lands past it is heard in the notes already due. */
const NOTE_BACKLOG_MS = 230;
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
  const at = Math.max(now, lastNoteAt + NOTE_SPACING_MS);
  if (at - now > NOTE_BACKLOG_MS) {
    return;
  }
  const semitones =
    part === 'extraction'
      ? (EXTRACTION_NOTES[extractionStep] ?? 0)
      : (PICKUP_NOTES[pickupStep] ?? 0);
  const cue = part === 'extraction' ? 'tap-eject' : 'loot-pickup';
  // Muted, offscreen and still-loading notes never advance the melody.
  if (
    !playCue(cue, {
      ...(position ? { at: position } : {}),
      semitones,
      delaySeconds: (at - now) / 1000,
    })
  ) {
    return;
  }
  lastNoteAt = at;
  if (part === 'extraction') {
    extractionStep = (extractionStep + 1) % EXTRACTION_NOTES.length;
  } else {
    // At the top it stays there, going between its last two notes.
    pickupStep = pickupStep + 1 < PICKUP_NOTES.length ? pickupStep + 1 : PICKUP_NOTES.length - 2;
  }
}

export function playTapEjection(position: Position): void {
  playResourceNote('extraction', position);
}

export function playLootPickup(position?: Position): void {
  playResourceNote('pickup', position);
}
