import type { Position } from '../../shared-types';
import { registerSoundStopHook } from './audioRuntime';
import { readScoreChord } from './music';
import { CHORD_ROOTS } from './scoreSheet';
import { playCue } from './soundEngine';

// Steps of the pentatonic scale on the chord the score is playing, or on C without it, so a pickup is always a
// note of the music round it. Ore banked in a row
// climbs: each note starts a step over the last, whether the pieces came one by one or in a heap.
const PENTATONIC = { major: [0, 4, 7, 9, 12], minor: [0, 3, 7, 10, 12] } as const;
const PICKUP_STEPS = 9;
/** The tap's own turn: root, fifth, third, octave. */
const EXTRACTION_STEPS = [0, 2, 1, 4] as const;

/** Semitones from C of the `step`th note up the scale of the chord sounding `delay` seconds from now. */
function chordStep(step: number, delay: number): number {
  const { root, minor } = CHORD_ROOTS[readScoreChord(delay) ?? 'C'];
  const scale = minor ? PENTATONIC.minor : PENTATONIC.major;
  const octave = Math.floor(step / 4);
  return ((root + 6) % 12) - 6 + 12 * octave + (scale[step % 4] ?? 0);
}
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
  const delaySeconds = (at - now) / 1000;
  const step = part === 'extraction' ? (EXTRACTION_STEPS[extractionStep] ?? 0) : pickupStep;
  const cue = part === 'extraction' ? 'tap-eject' : 'loot-pickup';
  // Muted, offscreen and still-loading notes never advance the melody.
  if (
    !playCue(cue, {
      ...(position ? { at: position } : {}),
      semitones: chordStep(step, delaySeconds),
      delaySeconds,
    })
  ) {
    return;
  }
  lastNoteAt = at;
  if (part === 'extraction') {
    extractionStep = (extractionStep + 1) % EXTRACTION_STEPS.length;
  } else {
    // At the top it stays there, going between its last two notes.
    pickupStep = pickupStep + 1 < PICKUP_STEPS ? pickupStep + 1 : PICKUP_STEPS - 2;
  }
}

export function playTapEjection(position: Position): void {
  playResourceNote('extraction', position);
}

export function playLootPickup(position?: Position): void {
  playResourceNote('pickup', position);
}
