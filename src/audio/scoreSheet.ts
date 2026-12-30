/**
 * The written score, as data: which sections there are, the chords of every
 * bar, and the order a section's phrases are played in. The renderer
 * (`scripts/sounds/score.ts`) composes from this sheet, and the running game
 * reads the same one to voice its stingers and pickups in the chord that is
 * sounding, so the two can never disagree.
 *
 * Five sections share one tempo and one family of keys, so any of them can follow any
 * other on a bar line:
 *
 *   explore  A minor: open space, a light groove and a slow tune
 *   home     C major: the hearth in reach, and the game's theme sung whole
 *   work     D minor: the whole kit and the riff of mining
 *   haul     D minor, half time: a heavy thing on a line, tightening as the furnace nears
 *   danger   E phrygian: every drum, a driving bass and a lead that never resolves
 *
 * Each is 64 s long, two eight-bar phrases of an A idea and two of a B idea, and each phrase is
 * rendered as three layers that the game balances against each other.
 */

export const SCORE_BPM = 120;
export const SCORE_BAR_SECONDS = (4 * 60) / SCORE_BPM;
export const SCORE_PHRASE_BARS = 8;
export const SCORE_PHRASE_SECONDS = SCORE_BAR_SECONDS * SCORE_PHRASE_BARS;
/** Seconds a phrase rings on past its last bar, under the phrase that follows it. */
export const SCORE_TAIL_SECONDS = 2;
/** Silence stored ahead of a phrase's first beat, so neither the encoder's pre-echo nor a decoder's delay clips it. */
export const SCORE_LEAD_SECONDS = 0.05;

export type ScoreChord = 'Am' | 'C' | 'Dm' | 'Em' | 'F' | 'G' | 'Bb' | 'E';

/** Pitch class of a chord's root (0 is C) and whether its third is minor. */
export const CHORD_ROOTS: Record<ScoreChord, { root: number; minor: boolean }> = {
  Am: { root: 9, minor: true },
  C: { root: 0, minor: false },
  Dm: { root: 2, minor: true },
  Em: { root: 4, minor: true },
  F: { root: 5, minor: false },
  G: { root: 7, minor: false },
  Bb: { root: 10, minor: false },
  E: { root: 4, minor: false },
};

export const SCORE_SECTIONS = ['explore', 'home', 'work', 'haul', 'danger'] as const;
export type ScoreSection = (typeof SCORE_SECTIONS)[number];

/**
 * A phrase's layers. `kit` is the drums (and a haul's bass), in the middle of the field and stored in
 * mono; `bed` the bass, the harmony, the tune and the air round them; `lift` what the band
 * adds as the moment asks for more: flight, effort, breaks in a row, the furnace coming close.
 */
export const SCORE_LAYERS = ['kit', 'bed', 'lift'] as const;
export type ScoreLayer = (typeof SCORE_LAYERS)[number];

type Bars = readonly [
  ScoreChord,
  ScoreChord,
  ScoreChord,
  ScoreChord,
  ScoreChord,
  ScoreChord,
  ScoreChord,
  ScoreChord,
];

/** One chord a bar, four phrases a section: A, A answered, B, B answered. */
export const SCORE_CHORDS: Record<ScoreSection, readonly [Bars, Bars, Bars, Bars]> = {
  explore: [
    ['Am', 'Am', 'F', 'F', 'C', 'C', 'Em', 'G'],
    ['Am', 'Am', 'F', 'F', 'Dm', 'Dm', 'Em', 'G'],
    ['F', 'F', 'G', 'G', 'C', 'C', 'Am', 'Am'],
    ['F', 'F', 'Em', 'Em', 'Dm', 'Dm', 'G', 'G'],
  ],
  home: [
    ['C', 'C', 'F', 'F', 'Am', 'G', 'F', 'G'],
    ['C', 'Em', 'F', 'G', 'Am', 'Em', 'F', 'G'],
    ['F', 'G', 'Em', 'Am', 'F', 'G', 'C', 'C'],
    ['F', 'G', 'Em', 'Am', 'Dm', 'G', 'C', 'G'],
  ],
  work: [
    ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'F', 'G'],
    ['Dm', 'Dm', 'Bb', 'C', 'Am', 'Am', 'Bb', 'C'],
    ['Bb', 'Bb', 'F', 'F', 'C', 'C', 'Dm', 'Dm'],
    ['Bb', 'F', 'C', 'Dm', 'Bb', 'F', 'G', 'Am'],
  ],
  haul: [
    ['Dm', 'Dm', 'Bb', 'Bb', 'F', 'F', 'C', 'C'],
    ['Dm', 'Dm', 'Bb', 'Bb', 'F', 'F', 'Am', 'Am'],
    ['Bb', 'Bb', 'C', 'C', 'Dm', 'Dm', 'Dm', 'C'],
    ['Bb', 'Bb', 'C', 'C', 'Am', 'Am', 'Dm', 'C'],
  ],
  danger: [
    ['Em', 'Em', 'F', 'F', 'Em', 'Em', 'G', 'F'],
    ['Em', 'Em', 'F', 'F', 'Am', 'Am', 'Bb', 'E'],
    ['Am', 'Am', 'Bb', 'Bb', 'Am', 'Am', 'F', 'E'],
    ['F', 'F', 'G', 'G', 'Am', 'Bb', 'E', 'E'],
  ],
};

/**
 * The chords the chord-aware stingers are rendered in, one variant each. The rest are the same
 * voicing a semitone or two away, played that much faster or slower, so eight chords cost four files.
 */
export const STINGER_CHORDS = ['Am', 'Dm', 'F', 'C'] as const satisfies readonly ScoreChord[];

/** The rendered variant that voices `chord`, and the semitones to shift it by. */
export function stingerVoicing(chord: ScoreChord): { variant: number; semitones: number } {
  const { root, minor } = CHORD_ROOTS[chord];
  let best = { variant: 0, semitones: 12 };
  for (const [variant, rendered] of STINGER_CHORDS.entries()) {
    const from = CHORD_ROOTS[rendered];
    const semitones = ((root - from.root + 18) % 12) - 6;
    if (from.minor === minor && Math.abs(semitones) < Math.abs(best.semitones)) {
      best = { variant, semitones };
    }
  }
  return best;
}

/** Semitones from C of the major chord that agrees with `chord`: itself, or a minor chord's relative major. */
export function rewardShift(chord: ScoreChord): number {
  const { root, minor } = CHORD_ROOTS[chord];
  return ((root + (minor ? 3 : 0) + 6) % 12) - 6;
}

/** A layer that steps out of a phrase, from one bar to another. */
export interface Rest {
  layer: ScoreLayer;
  from: number;
  to: number;
}

interface PhrasePlan {
  /** Which of the section's four phrases, 0-based. */
  phrase: number;
  rests: readonly Rest[];
  /** Which drum fill leads out of it, 0-based, or null for the phrase's own ending. */
  fill: number | null;
}

/** How many drum fills there are to lead out of a phrase with. */
export const SCORE_FILLS = 3;

/** Eight bars with no drums: every pass has one, always the second half of an idea, so a section never opens on it. */
const BREATHER: readonly Rest[] = [{ layer: 'kit', from: 0, to: 8 }];

/**
 * The arrangement of each pass through a section's four phrases: a breather somewhere in it, and in the later ones
 * another layer away for a few bars, so the same writing is a drum break or a tune
 * left alone. With the fills on a cycle of their own, no pass sounds like another for over
 * three minutes. A haul's breather is written into its last phrase, which keeps its bass.
 */
const PASSES: Record<ScoreSection, ReadonlyArray<ReadonlyArray<readonly Rest[]>>> = {
  explore: [
    [[], [], [], BREATHER],
    [[{ layer: 'lift', from: 0, to: 4 }], BREATHER, [], [{ layer: 'lift', from: 4, to: 8 }]],
    [[{ layer: 'bed', from: 0, to: 2 }], [], [{ layer: 'lift', from: 0, to: 6 }], BREATHER],
  ],
  home: [
    [[], [], [], BREATHER],
    [[], BREATHER, [{ layer: 'lift', from: 4, to: 8 }], []],
    [[{ layer: 'lift', from: 0, to: 4 }], [], [{ layer: 'bed', from: 0, to: 2 }], BREATHER],
  ],
  work: [
    [[], [], [], BREATHER],
    [[{ layer: 'bed', from: 0, to: 2 }], BREATHER, [], [{ layer: 'bed', from: 4, to: 6 }]],
    [[{ layer: 'lift', from: 4, to: 8 }], [], [{ layer: 'bed', from: 0, to: 4 }], BREATHER],
  ],
  haul: [
    [[], [], [], []],
    [[{ layer: 'bed', from: 0, to: 2 }], [], [{ layer: 'lift', from: 0, to: 4 }], []],
    [[], [{ layer: 'lift', from: 4, to: 8 }], [], []],
  ],
  danger: [
    [[], [], [], BREATHER],
    [[{ layer: 'lift', from: 0, to: 2 }], BREATHER, [{ layer: 'bed', from: 0, to: 2 }], []],
    [[{ layer: 'bed', from: 4, to: 6 }], [], [{ layer: 'kit', from: 3.5, to: 4 }], BREATHER],
  ],
};

/** The phrase a section plays on its `count`th turn (from 0), however long the session. */
export function planPhrase(section: ScoreSection, count: number): PhrasePlan {
  const phrase = count % SCORE_CHORDS[section].length;
  const passes = PASSES[section];
  const pass = Math.floor(count / SCORE_CHORDS[section].length) % passes.length;
  // Five turns against the phrases' four and the passes' three: 60 turns, 16 minutes, before all three line up again.
  const turn = count % 5;
  return {
    phrase,
    rests: passes[pass]?.[phrase] ?? [],
    fill: turn < SCORE_FILLS ? turn : null,
  };
}

/** The chord a phrase plays `seconds` after its first beat. */
export function chordInPhrase(section: ScoreSection, phrase: number, seconds: number): ScoreChord {
  const bars = SCORE_CHORDS[section][phrase] ?? SCORE_CHORDS[section][0];
  const bar = Math.floor(seconds / SCORE_BAR_SECONDS + 1e-6);
  return bars[Math.min(SCORE_PHRASE_BARS - 1, Math.max(0, bar))] ?? bars[0];
}
