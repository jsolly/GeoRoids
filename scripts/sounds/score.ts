/**
 * The in-game score, section by section (`src/audio/scoreSheet.ts` holds its chords and form).
 *
 * Each section is four eight-bar phrases, an A idea and its answer and a B idea and its answer.
 * A phrase renders into three layers that ring on past their last bar, so any phrase can follow any other
 * and the first tail lies under the next downbeat. What sits in the middle of the field is one
 * mono layer; the harmony, the tune and every room go out to the sides.
 *
 *   explore  half time in A minor: a soft kick, a long warm bass and a horn over a wide pad, then the
 *            title's motif sung out over it; the lift is a plucked run and light high percussion that
 *            the ship's speed and a busy crew open
 *   home     a walking groove in C: the title's motif in the major, sung by brass and bells
 *   work     the title's 3-3-2 as a riff in D minor over a hard backbeat, with an anvil on it; the
 *            lift is sixteenth hats and a lead that answers the riff
 *   danger   E against F: a kick on every beat, a galloping bass, brass stabs and a lead that keeps
 *            falling back to the note it cannot leave
 */
import {
  CHORD_ROOTS,
  SCORE_BPM,
  SCORE_CHORDS,
  SCORE_PHRASE_BARS,
  SCORE_PHRASE_SECONDS,
  SCORE_TAIL_SECONDS,
  type ScoreChord,
  type ScoreLayer,
  type ScoreSection,
} from '../../src/audio/scoreSheet';
import {
  eq,
  fadeTail,
  filter,
  type Mono,
  mixStereo,
  modes,
  noise,
  pingPong,
  Rng,
  reverb,
  type Stereo,
  saturate,
  setWidth,
  shape,
  stereo,
  strike,
  sum,
  surround,
  widen,
} from './dsp';
import { CHORDS, type Chord, grid, type Phrase, stepsWhere } from './harmony';
import {
  bassVoice,
  bellVoice,
  boom,
  brassVoice,
  clap,
  crash,
  driveVoice,
  feltBass,
  glassPluck,
  hat,
  hits,
  hookVoice,
  hornVoice,
  kick,
  type Note,
  padVoice,
  playPart,
  pumpAt,
  rimVoice,
  riser,
  runVoice,
  shaker,
  snare,
  stabVoice,
  subVoice,
  tom,
} from './instruments';

type Layers = Record<ScoreLayer, Stereo>;

const G = grid(SCORE_BPM, SCORE_PHRASE_BARS);
const LENGTH = SCORE_PHRASE_SECONDS + SCORE_TAIL_SECONDS;
const bus = (): Stereo => stereo(LENGTH);
const on = (keep: (step: number, bar: number) => boolean): number[] => stepsWhere(G, keep);
const barOf = (step: number): number => Math.floor(step / 16);

/** A tune written bar by bar: [step within its bar, length in steps, MIDI]. */
type Tune = readonly Phrase[];

function sing(tune: Tune, lift = 0, velocity = 1): Note[] {
  return tune.flatMap((notes, bar) =>
    notes.map(([step, length, midi]) => ({
      time: (bar * 16 + step) * G.step,
      length: length * G.step * 0.95,
      midi: midi + lift,
      velocity: velocity * (step === 0 ? 1 : 0.88),
    }))
  );
}

/** A bass figure: [step, length, semitones over the root, level]. */
type Figure = ReadonlyArray<readonly [number, number, number, number]>;

function bassLine(chords: readonly ScoreChord[], figure: (bar: number) => Figure): Note[] {
  return chords.flatMap((name, bar) =>
    figure(bar).map(([step, length, up, velocity]) => ({
      time: (bar * 16 + step) * G.step,
      length: length * G.step,
      midi: CHORDS[name].bass + 12 + up,
      velocity,
    }))
  );
}

/** Each run of bars on one chord, held as one pad. */
function heldChords(chords: readonly ScoreChord[], voicing: (chord: Chord) => number[]): Note[] {
  const notes: Note[] = [];
  let from = 0;
  for (let bar = 1; bar <= chords.length; bar++) {
    const name = chords[from];
    if (name !== undefined && chords[bar] !== name) {
      for (const midi of voicing(CHORDS[name])) {
        notes.push({
          time: from * G.bar,
          length: (bar - from) * G.bar - 0.08,
          midi,
          velocity: 0.5,
        });
      }
      from = bar;
    }
  }
  return notes;
}

/** A line of chord tones, one per listed step of every bar: `tones[index]`, up an octave past the fifth. */
function broken(
  chords: readonly ScoreChord[],
  pattern: (bar: number) => ReadonlyArray<readonly [number, number, number]>,
  lift: number
): Note[] {
  return chords.flatMap((name, bar) => {
    const { tones } = CHORDS[name];
    return pattern(bar).map(([step, index, velocity]) => ({
      time: (bar * 16 + step) * G.step,
      length: G.step * 1.2,
      midi: (tones[index % 5] ?? 60) + lift + 12 * Math.floor(index / 5),
      velocity,
    }));
  });
}

function chordHits(
  chords: readonly ScoreChord[],
  steps: (bar: number) => readonly number[],
  voicing: (chord: Chord) => readonly number[],
  length: number
): Note[] {
  return chords.flatMap((name, bar) =>
    steps(bar).flatMap((step) =>
      voicing(CHORDS[name]).map((midi) => ({
        time: (bar * 16 + step) * G.step,
        length: length * G.step,
        midi,
        velocity: step === 0 ? 1 : 0.8,
      }))
    )
  );
}

/** An anvil across the bay: beating pairs of struck partials with a hard edge. The sound of the work itself. */
function anvil(rng: Rng, pitch: number): Mono {
  const seconds = 0.5;
  const ring = modes(
    seconds,
    [1, 2.09, 2.13, 3.6, 5.38].map((ratio, k) => ({
      frequency: pitch * ratio,
      gain: 0.45 - k * 0.07,
      decay: 0.16 - k * 0.025,
    })),
    rng
  );
  shape(ring, strike(0.0006, 0.12));
  const edge = noise(0.05, rng);
  filter(edge, 'highpass', 3500, 0.7);
  shape(edge, strike(0.0004, 0.008));
  return saturate(
    sum(seconds, [
      [ring, 0.8],
      [edge, 0.5],
    ]),
    1.5
  );
}

/** A backbeat for the middle of the field: a snare with a clap laid on it. */
function backbeat(rng: Rng): Mono {
  return sum(0.45, [
    [snare(rng, true), 1],
    [clap(rng), 0.6],
  ]);
}

/** Above this the harmony belongs to the sides. */
/** A small bar of metal tapped once, far over the tune. */
function glint(rng: Rng, hz: number): Mono {
  const bar = modes(
    0.3,
    [1, 1.51, 2.13].map((ratio, k) => ({
      frequency: hz * ratio,
      gain: 0.5 - 0.14 * k,
      decay: 0.09 - 0.02 * k,
    })),
    rng
  );
  return shape(bar, strike(0.0008, 0.09));
}

const SIDES_FROM_HZ = 260;

/** Spread a bed or a lift across the field, clear its lows for the core, put it in its room and let it ring out. */
function finish(
  layer: Stereo,
  room: number,
  mix: number,
  seed: number,
  width: number,
  lowCut = 180
): Stereo {
  eq(layer, 'highpass', lowCut, 0.7);
  surround(layer, width, seed, SIDES_FROM_HZ);
  eq(layer, 'highshelf', 5000, 0.7, 3);
  reverb(layer, { decay: room, preDelay: 0.02, mix, damping: 6000, lowCut: 260, seed: seed + 1 });
  return fadeTail(layer, 0.9);
}

/** The core stays in the middle: a small room, no width at all. */
function finishCore(layer: Stereo, seed: number, mix: number): Stereo {
  eq(layer, 'highshelf', 5000, 0.7, 2);
  reverb(layer, { decay: 0.5, preDelay: 0.008, mix, damping: 5000, lowCut: 260, seed });
  return fadeTail(setWidth(layer, 0), 0.6);
}

/** What announces a new idea: a deep hit in the middle and a wide crash. */
function open(core: Stereo, bed: Stereo, seed: number, low: number, bright: number): void {
  mixStereo(core, widen(boom(new Rng(seed), 1.5), 0, seed), 0, low);
  mixStereo(bed, widen(crash(new Rng(seed + 1), 2), 1, seed + 2), 0, bright);
}

/** A swell over the last bar, into whatever comes next. */
function lead(layer: Stereo, seed: number, gain: number, bars = 1): void {
  const swell = widen(riser(new Rng(seed), G.bar * bars), 1, seed + 1);
  mixStereo(layer, swell, G.bar * (SCORE_PHRASE_BARS - bars), gain);
}

/** Toms falling across the last beat. */
function toms(core: Stereo, seed: number, gain: number, bar: number): void {
  hits(
    core,
    G.step,
    [12, 13, 14, 15].map((step) => bar * 16 + step),
    (rng, step) => tom(rng, [210, 175, 145, 120][(step % 16) - 12] ?? 140),
    gain,
    0,
    seed
  );
}

// ---------------------------------------------------------------------------
// Explore
// ---------------------------------------------------------------------------

/**
 * The tune of open space. Its first idea is the motif slowed down, a leap up a fourth and a step back,
 * landing somewhere new each time; its second is the motif itself, in the title's 3-3-2, answered every other bar.
 */
const EXPLORE_TUNE: readonly Tune[] = [
  [
    [
      [0, 6, 76],
      [6, 6, 81],
      [12, 4, 79],
    ],
    [
      [0, 4, 79],
      [4, 4, 76],
      [8, 8, 74],
    ],
    [
      [0, 6, 72],
      [6, 6, 77],
      [12, 4, 76],
    ],
    [[0, 12, 76]],
    [
      [0, 6, 76],
      [6, 6, 79],
      [12, 4, 84],
    ],
    [
      [0, 4, 84],
      [4, 4, 83],
      [8, 8, 79],
    ],
    [
      [0, 6, 83],
      [6, 6, 79],
      [12, 4, 76],
    ],
    [
      [0, 6, 74],
      [6, 8, 79],
    ],
  ],
  [
    [
      [4, 4, 81],
      [8, 8, 84],
    ],
    [
      [0, 6, 83],
      [6, 10, 79],
    ],
    [
      [0, 6, 81],
      [6, 6, 77],
      [12, 4, 76],
    ],
    [[0, 12, 72]],
    [
      [0, 6, 74],
      [6, 6, 77],
      [12, 4, 81],
    ],
    [
      [0, 6, 86],
      [6, 10, 81],
    ],
    [
      [0, 6, 79],
      [6, 6, 83],
      [12, 4, 86],
    ],
    [
      [0, 6, 88],
      [6, 10, 83],
    ],
  ],
  [
    [
      [0, 3, 72],
      [3, 3, 77],
      [6, 2, 76],
      [8, 8, 72],
    ],
    [
      [0, 3, 72],
      [3, 5, 77],
      [8, 8, 81],
    ],
    [
      [0, 3, 74],
      [3, 3, 79],
      [6, 2, 77],
      [8, 8, 74],
    ],
    [
      [0, 3, 74],
      [3, 5, 79],
      [8, 8, 83],
    ],
    [
      [0, 3, 79],
      [3, 3, 84],
      [6, 2, 83],
      [8, 8, 79],
    ],
    [
      [0, 3, 79],
      [3, 5, 84],
      [8, 8, 88],
    ],
    [
      [0, 3, 76],
      [3, 3, 81],
      [6, 2, 79],
      [8, 8, 76],
    ],
    [
      [0, 3, 84],
      [3, 5, 83],
      [8, 8, 81],
    ],
  ],
  [
    [
      [0, 3, 84],
      [3, 3, 89],
      [6, 2, 88],
      [8, 8, 84],
    ],
    [
      [0, 3, 81],
      [3, 5, 84],
      [8, 8, 81],
    ],
    [
      [0, 3, 83],
      [3, 3, 88],
      [6, 2, 86],
      [8, 8, 83],
    ],
    [
      [0, 3, 79],
      [3, 5, 83],
      [8, 8, 79],
    ],
    [
      [0, 3, 81],
      [3, 3, 86],
      [6, 2, 84],
      [8, 8, 81],
    ],
    [
      [0, 3, 77],
      [3, 5, 81],
      [8, 8, 86],
    ],
    [
      [0, 3, 74],
      [3, 3, 79],
      [6, 2, 77],
      [8, 8, 74],
    ],
    [
      [0, 3, 79],
      [3, 3, 81],
      [6, 8, 83],
    ],
  ],
];

const EXPLORE_BASS_A: readonly Figure[] = [
  [
    [0, 5, 0, 1],
    [10, 3, 0, 0.7],
    [13, 3, 7, 0.6],
  ],
  [
    [0, 5, 0, 1],
    [6, 3, 12, 0.6],
    [10, 5, 7, 0.7],
  ],
];
const EXPLORE_BASS_B: readonly Figure[] = [
  [
    [0, 2, 0, 1],
    [4, 2, 7, 0.65],
    [6, 2, 12, 0.7],
    [10, 2, 7, 0.65],
    [12, 3, 0, 0.8],
  ],
  [
    [0, 2, 0, 1],
    [4, 2, 7, 0.65],
    [6, 2, 12, 0.7],
    [8, 2, 14, 0.6],
    [12, 3, 12, 0.7],
  ],
];
/** The plucked run: chord tones by index, 5 and up an octave higher. */
const RUN = [0, 2, 4, 5, 2, 4, 6, 4, 0, 2, 5, 7, 4, 6, 2, 4] as const;
const RUN_ACCENTS: ReadonlySet<number> = new Set([0, 3, 6, 8, 11, 14]);

function explore(p: number, seed: number): Layers {
  const chords = SCORE_CHORDS.explore[p] ?? SCORE_CHORDS.explore[0];
  const second = p >= 2;
  const kicks = on(
    (s, bar) => s === 0 || (second ? s === 6 : bar % 2 === 1 && s === 10) || (bar === 7 && s === 14)
  );
  const times = kicks.map((step) => step * G.step);
  const core = bus();
  const figures = second ? EXPLORE_BASS_B : EXPLORE_BASS_A;
  playPart(
    core,
    bassLine(chords, (bar) => figures[bar % 2] ?? []),
    feltBass,
    0.62,
    0,
    seed
  );
  pumpAt(core, times, 0.5, 0.06, LENGTH);
  hits(
    core,
    G.step,
    kicks,
    (rng) => kick(rng, 0.72),
    // Soft: open space has no backbeat, and a kick as tall as a breaking rock hides one.
    (s) => (s % 16 === 0 ? 0.95 : 0.7),
    0,
    seed + 1
  );
  hits(
    core,
    G.step,
    on((s) => s === 8),
    (rng) => rimVoice(rng),
    0.8,
    0,
    seed + 2
  );
  hits(
    core,
    G.step,
    on((s, bar) => bar % 2 === 1 && s === 15),
    (rng) => rimVoice(rng),
    0.4,
    0,
    seed + 3
  );

  const bed = bus();
  const pad = bus();
  playPart(
    pad,
    heldChords(chords, (c) => c.tones),
    padVoice,
    0.12,
    -0.4,
    seed + 4,
    9
  );
  playPart(
    pad,
    heldChords(chords, (c) => c.tones),
    padVoice,
    0.12,
    0.4,
    seed + 5,
    -9
  );
  pumpAt(pad, times, 0.6, 0.2, LENGTH);
  mixStereo(bed, setWidth(pad, 1.8), 0, 1);
  const tune = EXPLORE_TUNE[p] ?? [];
  const horn = bus();
  playPart(horn, sing(tune), hornVoice, 0.66, -0.1, seed + 6);
  pingPong(horn, G.step * 6, 0.35, 0.3, 2600);
  mixStereo(bed, horn, 0, 1);
  const bells = bus();
  // The answers are the bells' own: an octave over the horn, and brighter.
  playPart(bells, sing(tune), bellVoice, p % 2 === 1 ? 0.44 : 0.34, 0.25, seed + 7);
  if (p % 2 === 1) {
    playPart(bells, sing(tune, 12, 0.8), bellVoice, 0.12, -0.35, seed + 8);
  }
  pingPong(bells, G.step * 6, 0.45, 0.4, 3800);
  mixStereo(bed, bells, 0, 1);
  if (second) {
    // The motif is the lead here, in front of the horn and in the middle, where a tune is sung.
    const front = bus();
    playPart(front, sing(tune), hookVoice, 0.8, 0, seed + 24);
    pingPong(front, G.step * 6, 0.3, 0.22, 3600);
    mixStereo(bed, front, 0, 1);
  }
  hits(
    bed,
    G.step,
    on((s) => s % 4 === 2),
    (rng) => hat(rng),
    0.16,
    -0.4,
    seed + 9
  );
  if (p % 2 === 0) {
    open(core, bed, seed + 10, 0.4, 0.14);
  } else {
    lead(bed, seed + 13, 0.2);
  }

  const lift = bus();
  const run: Note[] = broken(
    chords,
    (bar) =>
      second
        ? // The second idea is a wider, slower turn: threes across the beat.
          [0, 3, 6, 9, 12, 14].map(
            (s, k) => [s, [0, 4, 7, 5, 4, 6][k] ?? 0, k === 0 ? 1 : 0.8] as const
          )
        : RUN.map(
            (index, s) =>
              [s, index, (0.65 + (0.35 * bar) / 7) * (RUN_ACCENTS.has(s) ? 1 : 0.55)] as const
          ),
    12
  );
  const plucks = bus();
  playPart(plucks, run, second ? glassPluck : runVoice, second ? 0.34 : 0.5, 0.12, seed + 14);
  pingPong(plucks, G.step * 3, 0.42, 0.4, 5200);
  pumpAt(plucks, times, 0.45, 0.09, LENGTH);
  mixStereo(lift, plucks, 0, 1);
  hits(
    lift,
    G.step,
    on(() => true),
    (rng) => shaker(rng),
    (step) => (step % 4 === 2 ? 0.5 : step % 2 === 0 ? 0.3 : 0.2),
    -0.35,
    seed + 15
  );
  hits(
    lift,
    G.step,
    on((s) => s % 8 === 6),
    (rng) => hat(rng, true),
    0.28,
    0.4,
    seed + 16
  );
  // High and light: ticking hats on the motif's 3-3-2, and a glint of metal that answers them.
  hits(
    lift,
    G.step,
    on((s) => s % 8 === 0 || s % 8 === 3 || s % 8 === 6),
    (rng) => hat(rng),
    (step) => (step % 8 === 0 ? 0.5 : 0.36),
    0.2,
    seed + 25
  );
  hits(
    lift,
    G.step,
    on((s, bar) => s === 11 || s === 14 || (bar % 2 === 1 && s === 5)),
    (rng, step) => glint(rng, step % 16 === 14 ? 5200 : 4350),
    0.2,
    -0.5,
    seed + 26
  );
  return {
    core: finishCore(core, seed + 17, 0.08),
    bed: finish(bed, 2.6, 0.32, seed + 18, 0.9),
    lift: finish(lift, 1.6, 0.2, seed + 20, 0.9, 260),
  };
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

/** The motif in the major, over and over, each time with a warmer answer. */
const HOME_TUNE: readonly Tune[] = [
  [
    [
      [0, 3, 79],
      [3, 3, 84],
      [6, 2, 83],
      [8, 8, 79],
    ],
    [
      [0, 3, 81],
      [3, 5, 79],
      [8, 8, 76],
    ],
    [
      [0, 3, 81],
      [3, 3, 84],
      [6, 2, 83],
      [8, 8, 81],
    ],
    [
      [0, 3, 79],
      [3, 5, 81],
      [8, 8, 84],
    ],
    [
      [0, 3, 76],
      [3, 3, 81],
      [6, 2, 79],
      [8, 8, 76],
    ],
    [
      [0, 3, 74],
      [3, 5, 79],
      [8, 8, 83],
    ],
    [
      [0, 3, 81],
      [3, 3, 84],
      [6, 2, 81],
      [8, 8, 77],
    ],
    [
      [0, 3, 79],
      [3, 3, 81],
      [6, 8, 83],
    ],
  ],
  [
    [
      [0, 3, 79],
      [3, 3, 84],
      [6, 2, 83],
      [8, 8, 79],
    ],
    [
      [0, 3, 83],
      [3, 5, 79],
      [8, 8, 76],
    ],
    [
      [0, 3, 77],
      [3, 3, 81],
      [6, 2, 84],
      [8, 8, 81],
    ],
    [
      [0, 3, 79],
      [3, 5, 83],
      [8, 8, 86],
    ],
    [
      [0, 3, 88],
      [3, 3, 84],
      [6, 2, 81],
      [8, 8, 84],
    ],
    [
      [0, 3, 83],
      [3, 5, 79],
      [8, 8, 76],
    ],
    [
      [0, 6, 77],
      [6, 6, 81],
      [12, 4, 84],
    ],
    [
      [0, 6, 83],
      [6, 8, 86],
    ],
  ],
  [
    [
      [0, 4, 84],
      [4, 4, 81],
      [8, 4, 77],
      [12, 4, 81],
    ],
    [
      [0, 6, 83],
      [6, 10, 79],
    ],
    [
      [0, 4, 83],
      [4, 4, 79],
      [8, 4, 76],
      [12, 4, 79],
    ],
    [
      [0, 6, 81],
      [6, 10, 76],
    ],
    [
      [0, 4, 77],
      [4, 4, 81],
      [8, 4, 84],
      [12, 4, 86],
    ],
    [
      [0, 6, 88],
      [6, 10, 86],
    ],
    [
      [0, 3, 79],
      [3, 3, 84],
      [6, 2, 83],
      [8, 8, 84],
    ],
    [[0, 10, 88]],
  ],
  [
    [
      [0, 4, 84],
      [4, 4, 81],
      [8, 4, 77],
      [12, 4, 81],
    ],
    [
      [0, 6, 83],
      [6, 10, 86],
    ],
    [
      [0, 4, 88],
      [4, 4, 83],
      [8, 4, 79],
      [12, 4, 83],
    ],
    [
      [0, 6, 84],
      [6, 10, 81],
    ],
    [
      [0, 4, 81],
      [4, 4, 77],
      [8, 4, 74],
      [12, 4, 77],
    ],
    [
      [0, 4, 79],
      [4, 4, 83],
      [8, 8, 86],
    ],
    [
      [0, 3, 79],
      [3, 3, 84],
      [6, 2, 83],
      [8, 8, 79],
    ],
    [[0, 12, 79]],
  ],
];

const HOME_BASS: readonly Figure[] = [
  [
    [0, 3, 0, 1],
    [4, 2, 0, 0.7],
    [6, 2, 7, 0.75],
    [8, 3, 12, 0.8],
    [12, 2, 7, 0.7],
    [14, 2, 0, 0.6],
  ],
  [
    [0, 3, 0, 1],
    [4, 2, 0, 0.7],
    [6, 2, 12, 0.75],
    [8, 3, 7, 0.8],
    [12, 2, 4, 0.7],
    [14, 2, 2, 0.6],
  ],
];
const HOME_ARP = [0, 2, 3, 5, 3, 2, 5, 3] as const;

function home(p: number, seed: number): Layers {
  const chords = SCORE_CHORDS.home[p] ?? SCORE_CHORDS.home[0];
  const second = p >= 2;
  const kicks = on((s, bar) => s === 0 || s === 8 || (bar % 2 === 1 && s === 14));
  const times = kicks.map((step) => step * G.step);
  const core = bus();
  const minor = (bar: number): boolean => chords[bar]?.endsWith('m') === true;
  playPart(
    core,
    // The walk down passes through the chord's own third.
    bassLine(chords, (bar) =>
      (HOME_BASS[bar % 2] ?? []).map(
        ([step, length, up, velocity]) =>
          [step, length, up === 4 && minor(bar) ? 3 : up, velocity] as const
      )
    ),
    feltBass,
    0.6,
    0,
    seed
  );
  pumpAt(core, times, 0.5, 0.06, LENGTH);
  hits(
    core,
    G.step,
    kicks,
    (rng) => kick(rng, 0.7),
    (s) => (s % 16 === 0 ? 1.1 : 0.85),
    0,
    seed + 1
  );
  hits(
    core,
    G.step,
    on((s) => s === 4 || s === 12),
    (rng) => backbeat(rng),
    0.42,
    0,
    seed + 2
  );
  toms(core, seed + 3, 0.35, 7);

  const bed = bus();
  const pad = bus();
  playPart(
    pad,
    heldChords(chords, (c) => c.tones),
    padVoice,
    0.12,
    -0.4,
    seed + 4,
    10
  );
  playPart(
    pad,
    heldChords(chords, (c) => c.tones),
    padVoice,
    0.12,
    0.4,
    seed + 5,
    -10
  );
  pumpAt(pad, times, 0.45, 0.15, LENGTH);
  mixStereo(bed, setWidth(pad, 1.8), 0, 1);
  const tune = HOME_TUNE[p] ?? [];
  const brass = bus();
  // Brass an octave down carries it, warm rather than loud; the second idea hands it to the horn.
  playPart(
    brass,
    sing(tune, -12),
    second ? hornVoice : brassVoice,
    second ? 0.75 : 0.2,
    -0.15,
    seed + 6
  );
  pingPong(brass, G.step * 6, 0.25, 0.18, 2600);
  mixStereo(bed, brass, 0, 1);
  const bells = bus();
  playPart(bells, sing(tune), bellVoice, 0.32, 0.25, seed + 7);
  pingPong(bells, G.step * 3, 0.4, 0.3, 4200);
  mixStereo(bed, bells, 0, 1);
  hits(
    bed,
    G.step,
    on((s) => s % 4 === 2),
    (rng, step) => hat(rng, step % 16 === 14),
    0.2,
    -0.35,
    seed + 8
  );
  if (p % 2 === 0) {
    open(core, bed, seed + 9, 0.35, 0.18);
  } else {
    lead(bed, seed + 12, 0.2);
  }

  const lift = bus();
  const arp = bus();
  playPart(
    arp,
    broken(
      chords,
      () => HOME_ARP.map((index, k) => [k * 2, index, k % 2 === 0 ? 1 : 0.7] as const),
      12
    ),
    glassPluck,
    0.4,
    0.2,
    seed + 13
  );
  pingPong(arp, G.step * 3, 0.42, 0.4, 5200);
  mixStereo(lift, arp, 0, 1);
  playPart(
    lift,
    chordHits(
      chords,
      () => [6, 14],
      (c) => c.bright.slice(2),
      1.5
    ),
    stabVoice,
    0.09,
    -0.2,
    seed + 14
  );
  hits(
    lift,
    G.step,
    on((s) => s % 2 === 0),
    (rng) => shaker(rng),
    (step) => (step % 4 === 2 ? 0.5 : 0.28),
    0.35,
    seed + 15
  );
  return {
    core: finishCore(core, seed + 17, 0.12),
    bed: finish(bed, 2.4, 0.3, seed + 18, 0.9),
    lift: finish(lift, 1.8, 0.24, seed + 20, 0.9, 260),
  };
}

// ---------------------------------------------------------------------------
// Work
// ---------------------------------------------------------------------------

const WORK_BASS_A: readonly Figure[] = [
  [
    [0, 2, 0, 1],
    [3, 1.4, 0, 0.8],
    [6, 1.8, 0, 0.95],
    [10, 1.2, 12, 0.7],
    [12, 1.2, 0, 0.9],
    [14, 1.1, 10, 0.75],
  ],
  [
    [0, 2, 0, 1],
    [3, 1.4, 0, 0.8],
    [6, 1.8, 0, 0.95],
    [8, 1.2, 7, 0.7],
    [11, 1.2, 0, 0.85],
    [14, 1.1, 7, 0.75],
  ],
];
const WORK_BASS_B: readonly Figure[] = [
  [
    [0, 1.5, 0, 1],
    [2, 1.5, 0, 0.7],
    [6, 1.5, 0, 0.9],
    [8, 1.5, 0, 0.85],
    [10, 1.5, 0, 0.7],
    [14, 1.5, 12, 0.8],
  ],
];
/** The riff, in chord tones: the motif's 3-3-2, then a turn. A dry, filtered figure that never stops digging. */
const RIFF_A: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 1],
  [2, 0, 0.45],
  [3, 2, 0.9],
  [5, 0, 0.45],
  [6, 3, 1],
  [8, 2, 0.6],
  [10, 5, 0.9],
  [11, 3, 0.5],
  [13, 2, 0.7],
  [14, 1, 0.8],
];
const RIFF_B: ReadonlyArray<readonly [number, number, number]> = [
  [0, 5, 1],
  [1, 3, 0.5],
  [3, 2, 0.9],
  [4, 3, 0.5],
  [6, 5, 1],
  [7, 3, 0.5],
  [9, 2, 0.9],
  [10, 3, 0.5],
  [12, 6, 1],
  [14, 5, 0.8],
];
/** The lead that answers the riff once the work is going: long notes over it, climbing. */
const WORK_TUNE: readonly Tune[] = [
  [
    [
      [0, 6, 74],
      [6, 6, 81],
      [12, 4, 79],
    ],
    [
      [0, 6, 77],
      [6, 8, 74],
    ],
    [
      [0, 6, 74],
      [6, 6, 77],
      [12, 4, 82],
    ],
    [
      [0, 6, 79],
      [6, 8, 76],
    ],
    [
      [0, 6, 74],
      [6, 6, 81],
      [12, 4, 84],
    ],
    [
      [0, 6, 86],
      [6, 8, 81],
    ],
    [
      [0, 6, 84],
      [6, 6, 81],
      [12, 4, 77],
    ],
    [
      [0, 6, 79],
      [6, 8, 83],
    ],
  ],
  [
    [
      [0, 6, 86],
      [6, 6, 81],
      [12, 4, 84],
    ],
    [
      [0, 6, 81],
      [6, 8, 77],
    ],
    [
      [0, 6, 82],
      [6, 6, 77],
      [12, 4, 74],
    ],
    [
      [0, 6, 76],
      [6, 8, 79],
    ],
    [
      [0, 6, 76],
      [6, 6, 84],
      [12, 4, 81],
    ],
    [
      [0, 6, 79],
      [6, 8, 76],
    ],
    [
      [0, 6, 77],
      [6, 6, 82],
      [12, 4, 86],
    ],
    [
      [0, 6, 88],
      [6, 8, 84],
    ],
  ],
  [
    [
      [0, 3, 82],
      [3, 3, 81],
      [6, 10, 77],
    ],
    [
      [8, 3, 77],
      [11, 5, 82],
    ],
    [
      [0, 3, 81],
      [3, 3, 79],
      [6, 10, 77],
    ],
    [
      [8, 3, 77],
      [11, 5, 81],
    ],
    [
      [0, 3, 79],
      [3, 3, 77],
      [6, 10, 76],
    ],
    [
      [8, 3, 79],
      [11, 5, 84],
    ],
    [
      [0, 3, 81],
      [3, 3, 84],
      [6, 10, 86],
    ],
    [
      [0, 3, 84],
      [3, 3, 81],
      [6, 8, 77],
    ],
  ],
  [
    [
      [0, 3, 82],
      [3, 3, 81],
      [6, 10, 86],
    ],
    [
      [0, 3, 84],
      [3, 3, 81],
      [6, 10, 77],
    ],
    [
      [0, 3, 79],
      [3, 3, 84],
      [6, 10, 88],
    ],
    [
      [0, 3, 86],
      [3, 3, 81],
      [6, 10, 77],
    ],
    [
      [0, 3, 82],
      [3, 3, 86],
      [6, 10, 89],
    ],
    [
      [0, 3, 88],
      [3, 3, 84],
      [6, 10, 81],
    ],
    [
      [0, 3, 79],
      [3, 3, 83],
      [6, 10, 86],
    ],
    [
      [0, 6, 84],
      [6, 8, 88],
    ],
  ],
];

function work(p: number, seed: number): Layers {
  const chords = SCORE_CHORDS.work[p] ?? SCORE_CHORDS.work[0];
  const second = p >= 2;
  const kicks = on((s, bar) =>
    second
      ? s === 0 || s === 6 || s === 8 || (bar % 2 === 1 && s === 14)
      : s === 0 || s === 6 || s === 10 || (bar % 2 === 1 && s === 14)
  );
  const times = kicks.map((step) => step * G.step);
  const core = bus();
  const figures = second ? WORK_BASS_B : WORK_BASS_A;
  playPart(
    core,
    bassLine(chords, (bar) => figures[bar % figures.length] ?? []),
    bassVoice,
    0.46,
    0,
    seed
  );
  pumpAt(core, times, 0.65, 0.07, LENGTH);
  hits(
    core,
    G.step,
    kicks,
    (rng) => kick(rng, 0.75),
    (s) => (s % 16 === 0 ? 0.98 : 0.8),
    0,
    seed + 1
  );
  hits(
    core,
    G.step,
    on((s, bar) => (s === 4 || s === 12) && !(bar === 7 && s === 12)),
    (rng) => backbeat(rng),
    1,
    0,
    seed + 2
  );
  hits(
    core,
    G.step,
    on((s, bar) => bar % 2 === 1 && s === 7),
    (rng) => snare(rng, true),
    0.2,
    0,
    seed + 3
  );
  toms(core, seed + 4, 0.5, 7);

  const bed = bus();
  const pad = bus();
  playPart(
    pad,
    heldChords(chords, (c) => c.tones.slice(1)),
    padVoice,
    0.07,
    -0.4,
    seed + 5,
    9
  );
  playPart(
    pad,
    heldChords(chords, (c) => c.tones.slice(1)),
    padVoice,
    0.07,
    0.4,
    seed + 6,
    -9
  );
  pumpAt(pad, times, 0.7, 0.14, LENGTH);
  mixStereo(bed, setWidth(pad, 1.8), 0, 1);
  const riff = bus();
  playPart(
    riff,
    broken(chords, () => (second ? RIFF_B : RIFF_A), 0),
    driveVoice,
    0.5,
    0.18,
    seed + 7
  );
  playPart(
    riff,
    broken(chords, () => (second ? RIFF_B : RIFF_A), 12),
    runVoice,
    0.24,
    -0.25,
    seed + 8
  );
  pingPong(riff, G.step * 3, 0.3, 0.26, 4200);
  pumpAt(riff, times, 0.6, 0.08, LENGTH);
  mixStereo(bed, riff, 0, 1);
  // The anvil answers the snare from the far side of the bay.
  const forge = second ? [3, 11] : [7, 14];
  hits(
    bed,
    G.step,
    on((s) => forge.includes(s)),
    (rng, step) => anvil(rng, step % 16 === forge[0] ? 620 : 740),
    0.3,
    0.5,
    seed + 9
  );
  hits(
    bed,
    G.step,
    on((s) => s % 2 === 0),
    (rng) => shaker(rng),
    (step) => (step % 4 === 2 ? 0.42 : 0.22),
    -0.4,
    seed + 10
  );
  if (p % 2 === 0) {
    open(core, bed, seed + 11, 0.45, 0.24);
  } else {
    lead(bed, seed + 14, 0.24);
  }

  const lift = bus();
  const voice = bus();
  const tune = WORK_TUNE[p] ?? [];
  playPart(voice, sing(tune), hookVoice, 0.42, 0.1, seed + 15);
  playPart(voice, sing(tune, -12), hookVoice, 0.26, -0.2, seed + 16);
  pingPong(voice, G.step * 3, 0.32, 0.28, 5000);
  mixStereo(lift, voice, 0, 1);
  hits(
    lift,
    G.step,
    on((s, bar) => !(bar === 7 && s >= 12)),
    (rng, step) => hat(rng, step % 8 === 6),
    (step) => [0.3, 0.14, 0.36, 0.17][step % 4] ?? 0.14,
    0.35,
    seed + 17
  );
  playPart(
    lift,
    chordHits(
      chords,
      (bar) => (bar % 2 === 0 ? [0, 3, 6] : [10]),
      (c) => c.tones,
      1
    ),
    stabVoice,
    0.12,
    -0.1,
    seed + 18
  );
  return {
    core: finishCore(core, seed + 19, 0.14),
    bed: finish(bed, 1.4, 0.2, seed + 20, 0.8),
    lift: finish(lift, 1.7, 0.22, seed + 22, 0.7, 240),
  };
}

// ---------------------------------------------------------------------------
// Danger
// ---------------------------------------------------------------------------

/** A gallop on the root with the flat second leaning on it. */
const DANGER_BASS_A: readonly Figure[] = [
  [
    [0, 1.6, 0, 1],
    [2, 0.9, 0, 0.75],
    [3, 0.9, 0, 0.8],
    [4, 1.6, 0, 0.95],
    [6, 0.9, 0, 0.75],
    [7, 0.9, 12, 0.7],
    [8, 1.6, 0, 1],
    [10, 0.9, 0, 0.75],
    [11, 0.9, 0, 0.8],
    [12, 1.6, 1, 0.9],
    [14, 0.9, 1, 0.75],
    [15, 0.9, 0, 0.8],
  ],
];
const DANGER_BASS_B: readonly Figure[] = [
  [0, 2, 4, 6, 8, 10, 12, 14].map(
    (step, k) => [step, 1.5, [0, 0, 12, 0, 7, 0, 12, 10][k] ?? 0, k % 4 === 0 ? 1 : 0.8] as const
  ),
];
/** The lead of danger: it climbs, and every time falls back onto the E it started from. */
const DANGER_TUNE: readonly Tune[] = [
  [
    [
      [0, 4, 76],
      [4, 2, 77],
      [6, 4, 76],
      [10, 6, 71],
    ],
    [
      [0, 4, 76],
      [4, 2, 77],
      [6, 4, 79],
      [10, 2, 77],
      [12, 4, 76],
    ],
    [
      [0, 4, 77],
      [4, 2, 79],
      [6, 4, 81],
      [10, 6, 84],
    ],
    [
      [0, 6, 81],
      [6, 4, 79],
      [10, 6, 77],
    ],
    [
      [0, 4, 76],
      [4, 2, 77],
      [6, 4, 76],
      [10, 6, 83],
    ],
    [
      [0, 4, 83],
      [4, 2, 84],
      [6, 4, 83],
      [10, 6, 79],
    ],
    [
      [0, 6, 79],
      [6, 6, 83],
      [12, 4, 86],
    ],
    [
      [0, 6, 84],
      [6, 4, 81],
      [10, 6, 77],
    ],
  ],
  [
    [
      [0, 4, 88],
      [4, 2, 89],
      [6, 4, 88],
      [10, 6, 83],
    ],
    [
      [0, 4, 88],
      [4, 2, 86],
      [6, 4, 83],
      [10, 6, 79],
    ],
    [
      [0, 4, 77],
      [4, 2, 81],
      [6, 4, 84],
      [10, 6, 89],
    ],
    [
      [0, 6, 88],
      [6, 4, 84],
      [10, 6, 81],
    ],
    [
      [0, 3, 81],
      [3, 3, 84],
      [6, 2, 83],
      [8, 8, 81],
    ],
    [
      [0, 3, 81],
      [3, 3, 84],
      [6, 2, 86],
      [8, 8, 88],
    ],
    [
      [0, 6, 86],
      [6, 4, 82],
      [10, 6, 77],
    ],
    [
      [0, 6, 80],
      [6, 4, 83],
      [10, 6, 88],
    ],
  ],
  [
    [
      [0, 2, 81],
      [3, 2, 81],
      [6, 4, 84],
      [10, 6, 81],
    ],
    [
      [0, 2, 81],
      [3, 2, 81],
      [6, 4, 79],
      [10, 6, 76],
    ],
    [
      [0, 2, 82],
      [3, 2, 82],
      [6, 4, 86],
      [10, 6, 82],
    ],
    [
      [0, 2, 82],
      [3, 2, 82],
      [6, 4, 81],
      [10, 6, 77],
    ],
    [
      [0, 2, 81],
      [3, 2, 84],
      [6, 4, 88],
      [10, 6, 84],
    ],
    [
      [0, 2, 81],
      [3, 2, 84],
      [6, 4, 83],
      [10, 6, 81],
    ],
    [
      [0, 6, 89],
      [6, 4, 84],
      [10, 6, 81],
    ],
    [
      [0, 6, 80],
      [6, 4, 83],
      [10, 6, 86],
    ],
  ],
  [
    [
      [0, 8, 84],
      [8, 8, 81],
    ],
    [
      [0, 8, 77],
      [8, 8, 81],
    ],
    [
      [0, 8, 86],
      [8, 8, 83],
    ],
    [
      [0, 8, 79],
      [8, 8, 83],
    ],
    [
      [0, 6, 88],
      [6, 10, 84],
    ],
    [
      [0, 6, 89],
      [6, 10, 86],
    ],
    [
      [0, 4, 88],
      [4, 2, 89],
      [6, 4, 88],
      [10, 6, 83],
    ],
    [
      [0, 4, 80],
      [4, 4, 83],
      [8, 8, 88],
    ],
  ],
];

function danger(p: number, seed: number): Layers {
  const chords = SCORE_CHORDS.danger[p] ?? SCORE_CHORDS.danger[0];
  const second = p >= 2;
  const roll = (s: number, bar: number): boolean => bar === 7 && s >= 12;
  const kicks = on(
    (s, bar) =>
      !roll(s, bar) && (s % 4 === 0 || s === (second ? 14 : 10) || (bar % 2 === 1 && s === 7))
  );
  const beats = on((s) => s % 4 === 0).map((step) => step * G.step);
  const core = bus();
  const figures = second ? DANGER_BASS_B : DANGER_BASS_A;
  const line = bassLine(chords, () => figures[0] ?? []);
  playPart(core, line, bassVoice, 0.5, 0, seed);
  playPart(
    core,
    heldChords(chords, (c) => [c.bass + 12]),
    subVoice,
    0.5,
    0,
    seed + 1
  );
  pumpAt(core, beats, 0.45, 0.08, LENGTH);
  hits(
    core,
    G.step,
    kicks,
    (rng) => kick(rng, 0.85),
    (s) => (s % 4 === 0 ? 1.1 : 0.7),
    0,
    seed + 2
  );
  hits(
    core,
    G.step,
    on((s, bar) => (s === 4 || s === 12) && !roll(s, bar)),
    (rng) => backbeat(rng),
    1.15,
    0,
    seed + 3
  );
  hits(
    core,
    G.step,
    on((s, bar) => s === 7 || s === 9 || s === 15 || roll(s, bar)),
    (rng) => snare(rng, true),
    (step) => (roll(step % 16, barOf(step)) ? 0.5 + 0.12 * ((step % 16) - 12) : 0.22),
    0,
    seed + 4
  );
  // Low toms push the bar's end over the line.
  hits(
    core,
    G.step,
    on((s, bar) => bar % 2 === 1 && !roll(s, bar) && (s === 11 || s === 14)),
    (rng, step) => tom(rng, step % 16 === 11 ? 118 : 92),
    0.55,
    0,
    seed + 5
  );

  const bed = bus();
  const drive = bus();
  playPart(
    drive,
    line.map((note) => ({ ...note, midi: note.midi + 12 })),
    driveVoice,
    0.6,
    0.1,
    seed + 6
  );
  pumpAt(drive, beats, 0.4, 0.08, LENGTH);
  mixStereo(bed, drive, 0, 1);
  const tune = DANGER_TUNE[p] ?? [];
  const voice = bus();
  playPart(voice, sing(tune), hookVoice, 0.72, 0.08, seed + 7);
  playPart(voice, sing(tune, -12), hookVoice, 0.42, -0.2, seed + 8);
  pingPong(voice, G.step * 3, 0.3, 0.24, 5000);
  mixStereo(bed, voice, 0, 1);
  const brass = bus();
  playPart(
    brass,
    chordHits(
      chords,
      (bar) => (bar % 2 === 0 ? [0, 3, 6] : [0, 10]),
      (c) => [c.bass + 24, ...c.tones.slice(0, 3)],
      2
    ),
    brassVoice,
    0.13,
    0,
    seed + 9
  );
  mixStereo(bed, setWidth(brass, 1.4), 0, 1);
  open(core, bed, seed + 10, p % 2 === 0 ? 0.6 : 0.4, p % 2 === 0 ? 0.36 : 0.24);
  mixStereo(bed, widen(crash(new Rng(seed + 13), 1.8), 1, seed + 14), G.bar * 4, 0.26);
  if (p % 2 === 1) {
    lead(bed, seed + 15, 0.3);
  }

  const lift = bus();
  hits(
    lift,
    G.step,
    on((s, bar) => !roll(s, bar)),
    (rng, step) => hat(rng, step % 4 === 2),
    (step) => [0.45, 0.24, 0.62, 0.27][step % 4] ?? 0.24,
    0.35,
    seed + 17
  );
  // Strings sawing at the chord's fifth and leaning on the note above it, every beat.
  const saw = bus();
  const edge = chords.flatMap((name, bar) => {
    const fifth = CHORDS[name].bass + 43;
    const lean = fifth + (CHORD_ROOTS[name].minor || name === 'E' ? 1 : 2);
    return Array.from({ length: 16 }, (_, s) => ({
      time: (bar * 16 + s) * G.step,
      length: G.step * 1.2,
      midi: s % 4 === 2 ? lean : fifth,
      velocity: s % 4 === 0 ? 1 : 0.7,
    }));
  });
  playPart(saw, edge, runVoice, 0.6, -0.35, seed + 18);
  playPart(
    saw,
    edge.map((note) => ({ ...note, midi: note.midi + 12 })),
    runVoice,
    0.35,
    0.35,
    seed + 21
  );
  pingPong(saw, G.step * 3, 0.35, 0.3, 5200);
  mixStereo(lift, saw, 0, 1);
  return {
    core: finishCore(core, seed + 19, 0.14),
    bed: finish(bed, 1.5, 0.18, seed + 20, 0.7, 150),
    lift: finish(lift, 1.4, 0.2, seed + 22, 0.9, 260),
  };
}

const SECTIONS: Record<ScoreSection, (phrase: number, seed: number) => Layers> = {
  explore,
  home,
  work,
  danger,
};

/** Every phrase of a section, ringing out over its tail: levelled together by the caller, so the phrases keep their balance. */
export function renderSection(section: ScoreSection): Layers[] {
  const first = 1000 * (1 + Object.keys(SECTIONS).indexOf(section));
  return SCORE_CHORDS[section].map((_, phrase) => SECTIONS[section](phrase, first + phrase * 100));
}
