/** The chords and the grid the title, the score and the stingers are all written on. */
import { CHORD_ROOTS, type ScoreChord } from '../../src/audio/scoreSheet';

export interface Chord {
  /** Bass root, MIDI. */
  bass: number;
  /** Pad voicing, MIDI. */
  tones: number[];
  /** A bright, open voicing of the same harmony for rewards. */
  bright: number[];
}

export const CHORDS: Record<ScoreChord, Chord> = {
  Am: { bass: 33, tones: [57, 60, 64, 67, 71], bright: [57, 64, 72, 76, 79, 84] },
  F: { bass: 29, tones: [53, 57, 60, 64, 67], bright: [53, 60, 69, 72, 76, 81] },
  C: { bass: 36, tones: [55, 60, 64, 67, 71], bright: [48, 60, 67, 72, 76, 79] },
  G: { bass: 31, tones: [55, 59, 62, 67, 69], bright: [55, 62, 67, 71, 74, 79] },
  Dm: { bass: 38, tones: [53, 57, 60, 62, 64], bright: [50, 57, 65, 69, 72, 77] },
  Em: { bass: 28, tones: [55, 59, 62, 64, 67], bright: [52, 59, 67, 71, 74, 79] },
  Bb: { bass: 34, tones: [53, 58, 60, 62, 65], bright: [58, 65, 70, 74, 77, 82] },
  E: { bass: 28, tones: [52, 56, 59, 62, 64], bright: [52, 59, 68, 71, 76, 80] },
};

export interface Grid {
  step: number;
  beat: number;
  bar: number;
  bars: number;
  loop: number;
}

export function grid(bpm: number, bars: number): Grid {
  const beat = 60 / bpm;
  return { step: beat / 4, beat, bar: beat * 4, bars, loop: beat * 4 * bars };
}

export function stepsWhere(g: Grid, keep: (stepInBar: number, bar: number) => boolean): number[] {
  const out: number[] = [];
  for (let step = 0; step < g.bars * 16; step++) {
    if (keep(step % 16, Math.floor(step / 16))) {
      out.push(step);
    }
  }
  return out;
}

/** Notes of a tune: [step, length in steps, MIDI]. */
export type Phrase = ReadonlyArray<readonly [number, number, number]>;

/**
 * The GeoRoids theme, six notes long: a leap up a fourth, two steps back to where it began, a dip under it and home,
 * in a 3-3-2. Everything that sings in the game sings this. It is five semitones and three over the note it
 * starts from whichever chord it is on, a minor chord's fifth or a major chord's third, so it is the same tune everywhere.
 */
const THEME = [
  [0, 3, 0],
  [3, 3, 5],
  [6, 2, 3],
  [8, 4, 0],
  [12, 2, -2],
  [14, 2, 0],
] as const satisfies Phrase;

interface ThemeUse {
  /** How long its last note is held, steps. */
  hold?: number;
  /** Which of its notes are sung, from and to (not included). */
  notes?: readonly [number, number];
  /** How many times slower than the title it goes. */
  pace?: number;
  /** How much of each note's length is sung: a riff bites its notes short. */
  bite?: number;
}

/** The theme on `chord`, starting from the lowest of its own notes at or over `above` (MIDI). */
export function theme(
  chord: ScoreChord,
  above: number,
  { hold, notes: [from, to] = [0, THEME.length], pace = 1, bite = 1 }: ThemeUse = {}
): Phrase {
  const { root, minor } = CHORD_ROOTS[chord];
  // The dominant of danger has no third to lean on: it takes the fifth, as a minor chord does.
  const degree = root + (minor || chord === 'E' ? 7 : 4);
  const start = above + ((((degree - above) % 12) + 12) % 12);
  return THEME.slice(from, to).map(([step, length, up], k, sung) => [
    step * pace,
    (k === sung.length - 1 && hold !== undefined ? hold : length * pace) * bite,
    start + up,
  ]);
}
