/**
 * The in-game score, section by section (`src/audio/scoreSheet.ts` holds its chords and form).
 *
 * Each section is four eight-bar phrases, an A idea and its answer and a B idea and its answer.
 * A phrase renders into three layers that ring on past their last bar, so any phrase can follow any other
 * and the first tail lies under the next downbeat. The kit is a mono layer in the middle of the field,
 * recorded hits (`drums.ts`) placed one by one; the harmony, the tune and every room go out to the
 * sides, with the bass in the middle of them.
 *
 *   explore  A minor: a light kit to tap to, a walking bass and a horn over a wide pad, then the
 *            title's motif sung out over it; the lift is a plucked run and high percussion that
 *            the ship's speed and a busy crew open
 *   home     a walking groove in C: the title's motif in the major, sung by brass and bells
 *   work     the title's 3-3-2 as a riff in D minor over the whole kit, with an anvil on it; the
 *            lift is open hats, stabs and a lead that answers the riff
 *   haul     D minor, half time and heavy: one great stroke a bar under low brass and a running chain;
 *            the lift doubles it into a backbeat as the furnace nears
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
import { clap, crash, hat, kick, rim, shaker, snare, tom } from './drums';
import {
  eq,
  fadeTail,
  filter,
  gainBus,
  type Mono,
  mixStereo,
  modes,
  noise,
  pingPong,
  place,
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
  driveVoice,
  feltBass,
  glassPluck,
  hits,
  hookVoice,
  hornVoice,
  type Note,
  padVoice,
  playPart,
  pumpAt,
  riser,
  runVoice,
  stabVoice,
  subVoice,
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

/** A backbeat for the middle of the field: the drum with a clap laid on it. */
function backbeat(rng: Rng): Mono {
  return sum(0.45, [
    [snare(rng), 1],
    [clap(rng), 0.5],
  ]);
}

interface Feel {
  pan?: number;
  /** How far behind the beat the whole part sits, ms: a backbeat leans, a kick never does. */
  late?: number;
  /** How far any one stroke may stray, ms. */
  loose?: number;
  /** How far the off sixteenths hang back, ms. */
  swing?: number;
}

/**
 * A drum part as it is written: sixteen characters a bar, '.' for a rest and 1-9 for how hard the
 * stroke is. A soft stroke is duller as well as quieter. `bars` are played round and round.
 */
function drums(
  layer: Stereo,
  bars: readonly string[],
  stroke: (rng: Rng, step: number) => Mono,
  gain: number,
  seed: number,
  { pan = 0, late = 0, loose = 0, swing = 0 }: Feel = {}
): void {
  if (bars.some((bar) => bar.length !== 16)) {
    throw new Error(`A bar is sixteen strokes long: ${bars.join(' | ')}`);
  }
  const rng = new Rng(seed);
  for (let step = 0; step < SCORE_PHRASE_BARS * 16; step++) {
    const force = Number(bars[barOf(step) % bars.length]?.[step % 16]) / 9;
    if (!(force > 0)) {
      continue;
    }
    const struck = Float32Array.from(stroke(rng, step));
    if (force < 0.9) {
      filter(struck, 'lowpass', 2500 + 15000 * force ** 1.5, 0.7);
    }
    const strays = late + loose * rng.bipolar() + (step % 2 === 1 ? swing : 0);
    place(layer, struck, Math.max(0, step * G.step + strays / 1000), gain * force ** 1.3, pan);
  }
}

/** Where a written part is struck, s. */
function strokes(bars: readonly string[]): number[] {
  return on((s, bar) => Number(bars[bar % bars.length]?.[s]) > 0).map((step) => step * G.step);
}

/** Eight bars of one bar, or of a pair, with an ending of its own. */
const withEnding = (ending: string, ...bars: readonly string[]): string[] =>
  Array.from({ length: SCORE_PHRASE_BARS }, (_, bar) =>
    bar === SCORE_PHRASE_BARS - 1 ? ending : (bars[bar % bars.length] ?? '')
  );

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

/** Above this the harmony belongs to the sides. */
const SIDES_FROM_HZ = 260;

/** Spread a bed or a lift across the field, clear its lows for the bass and the kit, put it in its room and let it ring out. */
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

/** The bass goes into the bed's middle, dry and whole: `finish` has cleared the lows for it. */
function withBass(bed: Stereo, bass: Stereo): Stereo {
  mixStereo(bed, setWidth(bass, 0), 0, 1);
  return fadeTail(bed, 0.6);
}

/** The kit stays in the middle: a small room, no width at all. */
function finishKit(layer: Stereo, seed: number, mix: number, level = 1): Stereo {
  gainBus(layer, level);
  reverb(layer, { decay: 0.4, preDelay: 0.008, mix, damping: 6000, lowCut: 300, seed });
  return fadeTail(setWidth(layer, 0), 0.6);
}

/** What announces a new idea: a deep hit in the middle and a wide crash. */
function open(kit: Stereo, bed: Stereo, seed: number, low: number, bright: number): void {
  mixStereo(kit, widen(boom(new Rng(seed), 1.2), 0, seed), 0, low);
  mixStereo(bed, widen(crash(new Rng(seed + 1), 2), 1, seed + 2), 0, bright);
}

/** A swell over the last bar, into whatever comes next. */
function lead(layer: Stereo, seed: number, gain: number, bars = 1): void {
  const swell = widen(riser(new Rng(seed), G.bar * bars), 1, seed + 1);
  mixStereo(layer, swell, G.bar * (SCORE_PHRASE_BARS - bars), gain);
}

/** The three toms falling across the last beat of a phrase. */
function toms(kit: Stereo, seed: number, gain: number): void {
  const fall = [152, 152, 114, 85];
  drums(
    kit,
    withEnding('............7678', '................'),
    (rng, step) => tom(rng, fall[(step % 16) - 12] ?? 114),
    gain,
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

/** The bass walks in eighths, an octave and a fifth either side of the root: it moves where a phone can play it. */
const EXPLORE_BASS_A: readonly Figure[] = [
  [
    [0, 2.6, 0, 1],
    [3, 1, 12, 0.6],
    [4, 1.8, 7, 0.75],
    [6, 1.8, 12, 0.8],
    [8, 2.6, 0, 0.9],
    [11, 1, 7, 0.6],
    [12, 1.8, 12, 0.8],
    [14, 1.8, 10, 0.7],
  ],
  [
    [0, 2.6, 0, 1],
    [3, 1, 12, 0.6],
    [4, 1.8, 7, 0.75],
    [6, 1.8, 12, 0.8],
    [8, 1.8, 14, 0.8],
    [10, 1.8, 12, 0.75],
    [12, 1.8, 7, 0.8],
    [14, 1.8, 5, 0.7],
  ],
];
const EXPLORE_BASS_B: readonly Figure[] = [
  [
    [0, 1.8, 0, 1],
    [2, 1, 12, 0.65],
    [3, 1.8, 12, 0.8],
    [6, 1.8, 7, 0.8],
    [8, 1.8, 0, 0.9],
    [10, 1, 12, 0.65],
    [11, 1.8, 12, 0.8],
    [14, 1.8, 7, 0.75],
  ],
  [
    [0, 1.8, 0, 1],
    [2, 1, 12, 0.65],
    [3, 1.8, 12, 0.8],
    [6, 1.8, 14, 0.8],
    [8, 1.8, 12, 0.85],
    [10, 1.8, 7, 0.7],
    [12, 1.8, 5, 0.75],
    [14, 1.8, 7, 0.75],
  ],
];
/** A light kit you can tap to: kick, stick and clap, and hats in sixteenths leaning on the off-beat. */
const EXPLORE_KIT = {
  kick: [
    withEnding('9.......7.....6.', '9.......8.......', '9.......8..5....'),
    withEnding('9.......8.....6.', '9.....5.8.......', '9.....5.8.....5.'),
  ],
  stick: withEnding('....8.......8..5', '....8.......8...', '....8..4....8...'),
  hats: withEnding('8374837483748...', '8374837483748374'),
  open: withEnding('............6...', '................', '..............5.'),
} as const;
/** The plucked run: chord tones by index, 5 and up an octave higher. */
const RUN = [0, 2, 4, 5, 2, 4, 6, 4, 0, 2, 5, 7, 4, 6, 2, 4] as const;
const RUN_ACCENTS: ReadonlySet<number> = new Set([0, 3, 6, 8, 11, 14]);

function explore(p: number, seed: number): Layers {
  const chords = SCORE_CHORDS.explore[p] ?? SCORE_CHORDS.explore[0];
  const second = p >= 2;
  const kick16 = EXPLORE_KIT.kick[second ? 1 : 0] ?? [];
  const times = strokes(kick16);
  const kit = bus();
  drums(kit, kick16, (rng) => kick(rng, 0.8), 0.8, seed + 1);
  drums(kit, EXPLORE_KIT.stick, (rng) => rim(rng), 0.5, seed + 2, { late: 4, loose: 2 });
  drums(kit, EXPLORE_KIT.stick, (rng) => clap(rng), 0.3, seed + 3, { late: 7, loose: 2 });
  drums(kit, EXPLORE_KIT.hats, (rng) => hat(rng), 0.42, seed + 9, { loose: 1.5, swing: 9 });
  drums(kit, EXPLORE_KIT.open, (rng) => hat(rng, true), 0.24, seed + 25);
  const bass = bus();
  const figures = second ? EXPLORE_BASS_B : EXPLORE_BASS_A;
  playPart(
    bass,
    bassLine(chords, (bar) => figures[bar % 2] ?? []),
    feltBass,
    0.55,
    0,
    seed
  );
  pumpAt(bass, times, 0.5, 0.06, LENGTH);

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
  playPart(horn, sing(tune), hornVoice, second ? 0.5 : 0.6, -0.1, seed + 6);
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
    playPart(front, sing(tune), hookVoice, 0.55, 0, seed + 24);
    pingPong(front, G.step * 6, 0.3, 0.22, 3600);
    mixStereo(bed, front, 0, 1);
  }
  if (p % 2 === 0) {
    open(kit, bed, seed + 10, 0.3, 0.16);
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
  drums(lift, ['6354635463546354'], (rng) => shaker(rng), 0.42, seed + 15, {
    pan: -0.35,
    loose: 3,
    swing: 9,
  });
  // High and light: hats on the motif's 3-3-2 against the sixteenths, and a glint of metal that answers them.
  drums(lift, ['7..5..7.7..5..7.'], (rng) => hat(rng), 0.4, seed + 16, { pan: 0.3 });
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
    kit: finishKit(kit, seed + 17, 0.06, 2),
    bed: withBass(finish(bed, 2.6, 0.32, seed + 18, 0.9), bass),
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
const HOME_KIT = {
  kick: withEnding('9.......9.......', '9.......9.......', '9.......9.....6.'),
  clap: withEnding('....9.......9...', '....9.......9...', '....9..4....9...'),
  hats: withEnding('8.747.747.74....', '8374837483748374'),
  open: withEnding('................', '................', '..............6.'),
} as const;
const HOME_ARP = [0, 2, 3, 5, 3, 2, 5, 3] as const;

function home(p: number, seed: number): Layers {
  const chords = SCORE_CHORDS.home[p] ?? SCORE_CHORDS.home[0];
  const second = p >= 2;
  const times = strokes(HOME_KIT.kick);
  const kit = bus();
  drums(kit, HOME_KIT.kick, (rng) => kick(rng, 0.8), 0.8, seed + 1);
  drums(kit, HOME_KIT.clap, (rng) => backbeat(rng), 0.4, seed + 2, { late: 5, loose: 1.5 });
  drums(kit, HOME_KIT.hats, (rng) => hat(rng), 0.4, seed + 8, { loose: 1.5, swing: 8 });
  drums(kit, HOME_KIT.open, (rng) => hat(rng, true), 0.24, seed + 16);
  toms(kit, seed + 3, 0.45);
  const bass = bus();
  const minor = (bar: number): boolean => chords[bar]?.endsWith('m') === true;
  playPart(
    bass,
    // The walk down passes through the chord's own third.
    bassLine(chords, (bar) =>
      (HOME_BASS[bar % 2] ?? []).map(
        ([step, length, up, velocity]) =>
          [step, length, up === 4 && minor(bar) ? 3 : up, velocity] as const
      )
    ),
    feltBass,
    0.55,
    0,
    seed
  );
  pumpAt(bass, times, 0.5, 0.06, LENGTH);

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
    second ? 0.55 : 0.2,
    -0.15,
    seed + 6
  );
  pingPong(brass, G.step * 6, 0.25, 0.18, 2600);
  mixStereo(bed, brass, 0, 1);
  const bells = bus();
  playPart(bells, sing(tune), bellVoice, 0.32, 0.25, seed + 7);
  pingPong(bells, G.step * 3, 0.4, 0.3, 4200);
  mixStereo(bed, bells, 0, 1);
  if (p % 2 === 0) {
    open(kit, bed, seed + 9, 0.3, 0.18);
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
  drums(lift, ['6354635463546354'], (rng) => shaker(rng), 0.4, seed + 15, {
    pan: 0.35,
    loose: 3,
    swing: 8,
  });
  return {
    kit: finishKit(kit, seed + 17, 0.1, 1.6),
    bed: withBass(finish(bed, 2.4, 0.3, seed + 18, 0.9), bass),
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
/** The whole kit, from the section's first beat: the motif's 3-3-2 in the kick against a hard two and four. */
const WORK_KIT = {
  kick: [
    withEnding('9..6..8.9.......', '9..6..8...7.....', '9..6..8...7...6.'),
    withEnding('9...8...9.6.....', '9...8...9.6.8...', '9...8...9.6.8.5.'),
  ],
  snare: withEnding('....9.......5667', '....9.......9...', '....9..3....9..4'),
  hats: withEnding('958495849584....', '9584958495849584'),
  open: withEnding('..6...6...6.....', '..6...6...6...6.'),
} as const;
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
  const kick16 = WORK_KIT.kick[second ? 1 : 0] ?? [];
  const times = strokes(kick16);
  const kit = bus();
  drums(kit, kick16, (rng) => kick(rng), 0.9, seed + 1);
  drums(
    kit,
    WORK_KIT.snare,
    (rng, step) => (step % 4 === 0 ? backbeat(rng) : snare(rng, true)),
    0.75,
    seed + 2,
    { late: 3, loose: 1 }
  );
  drums(kit, WORK_KIT.hats, (rng) => hat(rng), 0.44, seed + 3, { loose: 1 });
  drums(kit, WORK_KIT.open, (rng) => hat(rng, true), 0.3, seed + 4, { late: 1 });
  toms(kit, seed + 10, 0.5);
  const bass = bus();
  const figures = second ? WORK_BASS_B : WORK_BASS_A;
  playPart(
    bass,
    bassLine(chords, (bar) => figures[bar % figures.length] ?? []),
    bassVoice,
    0.5,
    0,
    seed
  );
  pumpAt(bass, times, 0.6, 0.07, LENGTH);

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
  if (p % 2 === 0) {
    open(kit, bed, seed + 11, 0.35, 0.26);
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
  drums(lift, ['8574857485748574'], (rng) => shaker(rng), 0.5, seed + 17, { pan: -0.4, loose: 2 });
  drums(lift, ['..7...7...7...7.'], (rng) => hat(rng, true), 0.3, seed + 21, { pan: 0.4 });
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
    kit: finishKit(kit, seed + 19, 0.1, 1.35),
    bed: withBass(finish(bed, 1.4, 0.2, seed + 20, 0.8), bass),
    lift: finish(lift, 1.7, 0.22, seed + 22, 0.7, 240),
  };
}

// ---------------------------------------------------------------------------
// Haul
// ---------------------------------------------------------------------------

/** The motif at half its pace and low, the way a heavy thing is moved. */
const HAUL_TUNE: readonly Tune[] = [
  [
    [
      [0, 8, 69],
      [8, 8, 74],
    ],
    [[0, 12, 72]],
    [
      [0, 8, 70],
      [8, 8, 74],
    ],
    [[0, 12, 77]],
    [
      [0, 8, 69],
      [8, 8, 72],
    ],
    [[0, 12, 77]],
    [
      [0, 8, 76],
      [8, 8, 72],
    ],
    [[0, 12, 67]],
  ],
  [
    [
      [0, 8, 69],
      [8, 8, 74],
    ],
    [[0, 12, 72]],
    [
      [0, 8, 70],
      [8, 8, 77],
    ],
    [[0, 12, 74]],
    [
      [0, 8, 81],
      [8, 8, 79],
    ],
    [[0, 12, 77]],
    [
      [0, 8, 76],
      [8, 8, 72],
    ],
    [[0, 12, 69]],
  ],
  [
    [
      [0, 6, 74],
      [6, 6, 77],
      [12, 4, 74],
    ],
    [[0, 12, 70]],
    [
      [0, 6, 76],
      [6, 6, 79],
      [12, 4, 76],
    ],
    [[0, 12, 72]],
    [
      [0, 6, 77],
      [6, 6, 81],
      [12, 4, 79],
    ],
    [[0, 12, 77]],
    [
      [0, 8, 74],
      [8, 8, 69],
    ],
    [[0, 12, 67]],
  ],
  [
    [
      [0, 6, 77],
      [6, 6, 82],
      [12, 4, 77],
    ],
    [[0, 12, 74]],
    [
      [0, 6, 79],
      [6, 6, 84],
      [12, 4, 79],
    ],
    [[0, 12, 76]],
    [
      [0, 6, 76],
      [6, 6, 81],
      [12, 4, 76],
    ],
    [[0, 12, 72]],
    [
      [0, 8, 69],
      [8, 8, 74],
    ],
    [[0, 12, 76]],
  ],
];

/** Digging in: the root leaned on in eighths, with a pull up to the seventh and back at the end of the bar. */
const HAUL_BASS: readonly Figure[] = [
  [
    [0, 2.8, 0, 1],
    [3, 1, 0, 0.7],
    [4, 1.8, 12, 0.75],
    [6, 1.8, 0, 0.85],
    [8, 2.8, 0, 0.95],
    [11, 1, 7, 0.7],
    [12, 1.8, 12, 0.8],
    [14, 1.8, 10, 0.8],
  ],
  [
    [0, 2.8, 0, 1],
    [3, 1, 0, 0.7],
    [4, 1.8, 12, 0.75],
    [6, 1.8, 0, 0.85],
    [8, 1.8, 7, 0.9],
    [10, 1.8, 5, 0.8],
    [12, 1.8, 3, 0.8],
    [14, 1.8, 0, 0.8],
  ],
];
/** Half time and heavy: one great stroke a bar, toms under it, and hats that say how fast it is all still going. */
const HAUL_KIT = {
  kick: withEnding('9.....5...7.....', '9.........7..6..', '9.....5...7.....'),
  slam: ['........9.......'],
  toms: withEnding('9.........567888', '9...........6.8.', '9.....7.......5.'),
  hats: ['8464846484648464'],
} as const;
/** What the haul tightens into: the slam doubles to a two and four, and everything between fills in. */
const HAUL_TIGHT = {
  kick: ['....5...8.....6.'],
  claps: withEnding('....9.......9.77', '....9.......9...', '....9.......9..5'),
  open: ['..8...8...8...8.'],
} as const;

function haul(p: number, seed: number): Layers {
  const chords = SCORE_CHORDS.haul[p] ?? SCORE_CHORDS.haul[0];
  const second = p >= 2;
  const times = strokes(HAUL_KIT.kick);
  // The last phrase lets go of the kit: the line, the bass and the chain are left, eight bars before the weight is back.
  const breather = p === 3;
  const kit = bus();
  if (!breather) {
    drums(kit, HAUL_KIT.kick, (rng) => kick(rng, 1.4), 0.9, seed + 1);
    drums(kit, HAUL_KIT.slam, (rng) => backbeat(rng), 1.1, seed + 2, { late: 6 });
    drums(kit, HAUL_KIT.slam, (rng) => tom(rng, 100), 0.6, seed + 3, { late: 4 });
    drums(kit, HAUL_KIT.toms, (rng, step) => tom(rng, step % 16 < 8 ? 85 : 114), 0.45, seed + 4);
    drums(kit, HAUL_KIT.hats, (rng) => hat(rng), 0.7, seed + 5, { loose: 1 });
  }
  const bass = bus();
  playPart(
    bass,
    bassLine(chords, (bar) => HAUL_BASS[bar % 2] ?? []),
    bassVoice,
    0.55,
    0,
    seed
  );
  pumpAt(bass, times, 0.55, 0.08, LENGTH);

  const bed = bus();
  const pad = bus();
  for (const side of [-1, 1]) {
    playPart(
      pad,
      heldChords(chords, (c) => c.tones.slice(0, 4)),
      padVoice,
      0.1,
      0.4 * side,
      seed + 6 + side,
      9 * side
    );
  }
  pumpAt(pad, times, 0.6, 0.16, LENGTH);
  mixStereo(bed, setWidth(pad, 1.8), 0, 1);
  const tune = HAUL_TUNE[p] ?? [];
  const brass = bus();
  playPart(
    brass,
    sing(tune, -12),
    second ? hornVoice : brassVoice,
    second ? 0.8 : 0.24,
    -0.15,
    seed + 8
  );
  playPart(brass, sing(tune), hornVoice, 0.4, 0.2, seed + 9);
  pingPong(brass, G.step * 6, 0.25, 0.2, 2600);
  mixStereo(bed, brass, 0, 1);
  if (p % 2 === 0) {
    open(kit, bed, seed + 11, 0.4, 0.26);
  } else {
    lead(bed, seed + 14, 0.24);
  }
  // The chain runs over the winch: a link on every third sixteenth, out to one side.
  drums(
    bed,
    ['7..5..7...7..5..'],
    (rng, step) => anvil(rng, step % 3 === 0 ? 540 : 610),
    0.22,
    seed + 10,
    { pan: 0.5, loose: 4 }
  );

  const lift = bus();
  const riff = bus();
  playPart(
    riff,
    broken(chords, () => (second ? RIFF_B : RIFF_A), 12),
    driveVoice,
    0.5,
    0.18,
    seed + 15
  );
  pingPong(riff, G.step * 3, 0.32, 0.28, 4200);
  pumpAt(riff, times, 0.5, 0.08, LENGTH);
  mixStereo(lift, riff, 0, 1);
  drums(lift, ['8574857485748574'], (rng) => shaker(rng), 0.5, seed + 16, { pan: -0.4, loose: 2 });
  const tight = bus();
  drums(tight, HAUL_TIGHT.kick, (rng) => kick(rng), 0.7, seed + 17);
  drums(tight, HAUL_TIGHT.claps, (rng) => backbeat(rng), 0.6, seed + 18, { late: 3 });
  drums(tight, HAUL_TIGHT.open, (rng) => hat(rng, true), 0.3, seed + 19);
  const kitAndBass = finishKit(kit, seed + 20, 0.16);
  mixStereo(kitAndBass, setWidth(bass, 0), 0, 1);
  const tightened = finish(lift, 1.6, 0.22, seed + 24, 0.8, 240);
  mixStereo(tightened, finishKit(tight, seed + 26, 0.14), 0, 1);
  return {
    kit: fadeTail(kitAndBass, 0.6),
    bed: finish(bed, 2, 0.26, seed + 22, 0.9),
    lift: tightened,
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

const DANGER_KIT = {
  kick: [
    withEnding('9...8...9...6...', '9...8...9.6.8...', '9...8..69...8...'),
    withEnding('9...8...9...6...', '9...8...9...8.6.', '9...8..69...8.6.'),
  ],
  snare: withEnding('....9..3.4..6789', '....9..3.4..9..4'),
  toms: withEnding('................', '................', '...........7..8.'),
  hats: withEnding('958495849584....', '9584958495849584'),
} as const;

function danger(p: number, seed: number): Layers {
  const chords = SCORE_CHORDS.danger[p] ?? SCORE_CHORDS.danger[0];
  const second = p >= 2;
  const kick16 = DANGER_KIT.kick[second ? 1 : 0] ?? [];
  const beats = on((s) => s % 4 === 0).map((step) => step * G.step);
  const kit = bus();
  drums(kit, kick16, (rng, step) => kick(rng, step % 16 === 0 ? 1.1 : 1), 0.95, seed + 2);
  drums(
    kit,
    DANGER_KIT.snare,
    (rng, step) => (step % 8 === 4 ? backbeat(rng) : snare(rng, true)),
    0.85,
    seed + 3
  );
  // Low toms push the bar's end over the line.
  drums(kit, DANGER_KIT.toms, (rng, step) => tom(rng, step % 16 === 11 ? 114 : 85), 0.6, seed + 5);
  drums(kit, DANGER_KIT.hats, (rng) => hat(rng), 0.42, seed + 4);
  const bass = bus();
  const figures = second ? DANGER_BASS_B : DANGER_BASS_A;
  const line = bassLine(chords, () => figures[0] ?? []);
  playPart(bass, line, bassVoice, 0.55, 0, seed);
  playPart(
    bass,
    heldChords(chords, (c) => [c.bass + 12]),
    subVoice,
    0.3,
    0,
    seed + 1
  );
  pumpAt(bass, beats, 0.45, 0.08, LENGTH);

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
  open(kit, bed, seed + 10, p % 2 === 0 ? 0.5 : 0.35, p % 2 === 0 ? 0.36 : 0.24);
  mixStereo(bed, widen(crash(new Rng(seed + 13), 1.8), 1, seed + 14), G.bar * 4, 0.26);
  if (p % 2 === 1) {
    lead(bed, seed + 15, 0.3);
  }

  const lift = bus();
  drums(lift, ['..8...8...8...8.'], (rng) => hat(rng, true), 0.4, seed + 17, { pan: 0.35 });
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
    kit: finishKit(kit, seed + 19, 0.1, 1.6),
    bed: withBass(finish(bed, 1.5, 0.18, seed + 20, 0.7, 150), bass),
    lift: finish(lift, 1.4, 0.2, seed + 22, 0.9, 260),
  };
}

const SECTIONS: Record<ScoreSection, (phrase: number, seed: number) => Layers> = {
  explore,
  home,
  work,
  haul,
  danger,
};

/** Every phrase of a section, ringing out over its tail: levelled together by the caller, so the phrases keep their balance. */
export function renderSection(section: ScoreSection): Layers[] {
  const first = 1000 * (1 + Object.keys(SECTIONS).indexOf(section));
  return SCORE_CHORDS[section].map((_, phrase) => SECTIONS[section](phrase, first + phrase * 100));
}
