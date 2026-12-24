/**
 * The GeoRoids score.
 *
 * One hook runs through everything: a syncopated 3-3-2 figure in A minor
 * (E-A-G-E, D-E, C-D-E). The title states it on bells, then on a lead over a
 * building groove. In flight the same arrangement is cut into four stems that
 * share one grid and one harmony, and game intensity brings them in one by one:
 *
 *   cruise always: a kick and a sub bass in the hook's 3-3-2, half a bar of air
 *          after them, a pad breathing round the kick and the hook on bells;
 *          its sixteen bars open, build, break down and refill on their own
 *   pulse  a driving saw ostinato, the bass that fills the cruise's air and a
 *          plucked sixteenth arpeggio
 *   drums  snare and clap, hats, shakers, the off-beat kicks, fills and crashes
 *   lead   the hook on a bright lead with chord stabs and risers (big moments)
 *
 * Chord-aware stingers (rock breaks, deliveries, discoveries) render once per
 * chord of `SCORE_CHORD_SET`; the runtime lands them on the music grid in the
 * chord that is sounding, so an accent is always a payoff inside the music.
 */
import {
  LAUNCH_HUSH_SECONDS,
  LAUNCH_SWELL_SECONDS,
  SCORE_BARS_PER_CHORD,
  SCORE_BPM,
  SCORE_CHORD_SET,
  SCORE_LOOP_SECONDS,
  SCORE_PROGRESSION,
  type ScoreChord,
  TITLE_BARS,
  TITLE_BPM,
} from '../../src/audio/soundBank';
import {
  eq,
  fadeTail,
  filter,
  fm,
  type Mono,
  midiHz,
  mixStereo,
  noise,
  oscillator,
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
  supersaw,
  surround,
  widen,
} from './dsp';
import {
  bassVoice,
  bellVoice,
  boom,
  clap,
  crash,
  foldLoop,
  hat,
  hits,
  kick,
  type Note,
  padVoice,
  playPart,
  pump,
  pumpAt,
  riser,
  shaker,
  snare,
  stabVoice,
  subVoice,
  tom,
} from './instruments';

interface Chord {
  /** Bass root, MIDI. */
  bass: number;
  /** Pad voicing, MIDI. */
  tones: number[];
  /** A bright, open voicing of the same harmony for rewards. */
  bright: number[];
}

const CHORDS: Record<ScoreChord, Chord> = {
  Am: { bass: 33, tones: [57, 60, 64, 67, 71], bright: [57, 64, 72, 76, 79, 84] },
  F: { bass: 29, tones: [53, 57, 60, 64, 67], bright: [53, 60, 69, 72, 76, 81] },
  C: { bass: 36, tones: [55, 60, 64, 67, 71], bright: [48, 60, 67, 72, 76, 79] },
  G: { bass: 31, tones: [55, 59, 62, 67, 69], bright: [55, 62, 67, 71, 74, 79] },
  Dm: { bass: 38, tones: [53, 57, 60, 62, 64], bright: [50, 57, 65, 69, 72, 77] },
};

interface Grid {
  step: number;
  beat: number;
  bar: number;
  bars: number;
  loop: number;
}

function grid(bpm: number, bars: number): Grid {
  const beat = 60 / bpm;
  return { step: beat / 4, beat, bar: beat * 4, bars, loop: beat * 4 * bars };
}

function chordAt(bar: number): Chord {
  const slot = Math.floor(bar / SCORE_BARS_PER_CHORD) % SCORE_PROGRESSION.length;
  return CHORDS[SCORE_PROGRESSION[slot] ?? 'Am'];
}

function stepsWhere(g: Grid, keep: (stepInBar: number, bar: number) => boolean): number[] {
  const out: number[] = [];
  for (let step = 0; step < g.bars * 16; step++) {
    if (keep(step % 16, Math.floor(step / 16))) {
      out.push(step);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The hook: [step within two bars, length in steps, MIDI], one phrase per chord slot
// ---------------------------------------------------------------------------

type Phrase = ReadonlyArray<readonly [number, number, number]>;

const RHYTHM = [0, 3, 6, 8, 12, 14, 16, 19, 22] as const;
const LENGTHS = [3, 3, 2, 4, 2, 2, 3, 3, 6] as const;

function phrase(pitches: readonly number[]): Phrase {
  return RHYTHM.map((step, index) => [step, LENGTHS[index] ?? 2, pitches[index] ?? 76] as const);
}

const HOOK: readonly Phrase[] = [
  phrase([76, 81, 79, 76, 74, 76, 72, 74, 76]), // Am
  phrase([77, 81, 79, 77, 76, 77, 76, 72, 69]), // F
  phrase([76, 79, 81, 79, 76, 74, 72, 74, 76]), // C
  phrase([74, 79, 83, 81, 79, 76, 74, 71, 74]), // G
  phrase([76, 81, 79, 76, 74, 76, 81, 83, 84]), // Am, answered an octave up
  phrase([84, 81, 79, 77, 79, 81, 79, 77, 76]), // F
  phrase([77, 81, 84, 81, 79, 77, 76, 74, 77]), // Dm
  phrase([74, 79, 83, 86, 83, 81, 79, 81, 83]), // G, climbing back to the top
];

/** `slots` two-bar phrases of the hook from phrase `fromSlot`, starting at bar `atBar`. */
function hookNotes(
  g: Grid,
  atBar: number,
  fromSlot: number,
  slots: number,
  transpose = 0,
  velocity = 0.9
): Note[] {
  const notes: Note[] = [];
  for (let k = 0; k < slots; k++) {
    for (const [step, length, midi] of HOOK[(fromSlot + k) % HOOK.length] ?? []) {
      notes.push({
        time: ((atBar + k * 2) * 16 + step) * g.step,
        length: length * g.step * 0.92,
        midi: midi + transpose,
        velocity: step === 0 || step === 16 ? velocity : velocity * 0.85,
      });
    }
  }
  return notes;
}

// ---------------------------------------------------------------------------
// Voices only the score uses
// ---------------------------------------------------------------------------

/** Bright singing lead: detuned saws, a square an octave down, a breath on the attack. */
function hookVoice(note: Note, rng: Rng): Mono {
  const seconds = note.length + 0.35;
  const hz = midiHz(note.midi);
  const swell = (t: number) => Math.min(1, Math.max(0, (t - 0.18) / 0.2));
  const vibrato = (t: number) => hz * (1 + 0.007 * Math.sin(2 * Math.PI * 5.4 * t) * swell(t));
  const body = supersaw(seconds, vibrato, 5, 11, rng);
  const square = oscillator(seconds, (t) => vibrato(t) / 2, 'square', rng.next());
  const breath = noise(0.06, rng);
  filter(breath, 'bandpass', Math.min(12000, hz * 4), 1.2);
  shape(breath, strike(0.001, 0.015));
  const out = sum(seconds, [
    [body, 0.55],
    [square, 0.2],
    [breath, 0.15],
  ]);
  filter(out, 'lowpass', (t) => 3600 + 5200 * Math.exp(-t / 0.18), 1.1);
  return shape(out, (t) => {
    if (t < 0.008) {
      return t / 0.008;
    }
    if (t < note.length) {
      return 1 - 0.2 * Math.min(1, t / 0.6);
    }
    return Math.max(0, 0.8 * (1 - (t - note.length) / 0.35));
  });
}

/** Short glassy pluck for arpeggios and runs. */
function glassPluck(note: Note, rng: Rng): Mono {
  const seconds = 0.45;
  const hz = midiHz(note.midi);
  const tone = fm(seconds, hz, 2, (t) => 2.2 * Math.exp(-t / 0.04) + 0.15);
  const saw = oscillator(seconds, hz * 1.003, 'saw', rng.next());
  filter(saw, 'lowpass', (t) => 1100 + 9000 * Math.exp(-t / 0.05), 1.6);
  const out = sum(seconds, [
    [tone, 0.5],
    [saw, 0.35],
  ]);
  return shape(out, strike(0.001, 0.11));
}

function arpPart(g: Grid, everySteps: number, pattern: readonly number[], lift: number): Note[] {
  const notes: Note[] = [];
  for (let step = 0, k = 0; step < g.bars * 16; step += everySteps, k++) {
    const chord = chordAt(Math.floor(step / 16));
    const index = (pattern[k % pattern.length] ?? 0) % chord.tones.length;
    notes.push({
      time: step * g.step,
      length: g.step * everySteps * 0.85,
      midi: (chord.tones[index] ?? 60) + lift,
      velocity: k % 4 === 0 ? 1 : 0.7,
    });
  }
  return notes;
}

function padPart(g: Grid): Note[] {
  const notes: Note[] = [];
  for (let bar = 0; bar < g.bars; bar += SCORE_BARS_PER_CHORD) {
    for (const midi of chordAt(bar).tones) {
      notes.push({
        time: bar * g.bar,
        length: SCORE_BARS_PER_CHORD * g.bar - 0.08,
        midi,
        velocity: 0.5,
      });
    }
  }
  return notes;
}

function subPart(g: Grid): Note[] {
  const notes: Note[] = [];
  for (let bar = 0; bar < g.bars; bar += SCORE_BARS_PER_CHORD) {
    notes.push({
      time: bar * g.bar,
      length: SCORE_BARS_PER_CHORD * g.bar - 0.15,
      midi: chordAt(bar).bass + 12,
      velocity: 1,
    });
  }
  return notes;
}

/** Eighth-note ostinato: root, root, octave, root, fifth, root, octave, seventh. */
const BASS_FIGURE = [0, 0, 12, 0, 7, 0, 12, 10];

function bassPart(g: Grid, fromBar = 0, toBar = g.bars): Note[] {
  return stepsWhere(g, (s, bar) => s % 2 === 0 && bar >= fromBar && bar < toBar).map((step) => {
    const k = (step % 16) / 2;
    return {
      time: step * g.step,
      length: g.step * 1.5,
      midi: chordAt(Math.floor(step / 16)).bass + 12 + (BASS_FIGURE[k] ?? 0),
      velocity: k % 4 === 0 ? 1 : 0.72,
    };
  });
}

/** Above this the score belongs to the sides, and how far it is pushed there. */
const AIR_FROM_HZ = 4000;
const AIR_WIDTH = 1.1;

/** Finish a looping stem: spread it, fold tails over the seam, clean the lows, wrap the room. */
function finishLoop(
  bus: Stereo,
  g: Grid,
  room: number,
  mix: number,
  seed: number,
  width: number
): Stereo {
  surround(bus, width, seed + 1000);
  // Hats, shakers, plucks and air open right out to the sides; the kick, bass and snare body stay put.
  surround(bus, AIR_WIDTH, seed + 2000, AIR_FROM_HZ);
  const folded = foldLoop(bus, g.loop);
  // Air: synth voices roll off early, and a game mix needs top end to cut
  // through effects on small speakers.
  eq(folded, 'highshelf', 5000, 0.7, 3);
  reverb(folded, {
    decay: room,
    preDelay: 0.02,
    mix,
    damping: 6000,
    lowCut: 240,
    seed,
    wrap: true,
  });
  return folded;
}

// ---------------------------------------------------------------------------
// In-game stems
// ---------------------------------------------------------------------------

/** The groove's sixteenths in each bar: the hook's 3-3-2, and then half a bar of air. */
const GROOVE = [0, 3, 6] as const;
/** Bars of the cruise that break down to pad and bells before the arrangement refills. */
const isBreakdown = (bar: number) => bar === 12 || bar === 13;

/**
 * The cruise's kick. It lands with the bass on the groove's first and last
 * hits, picks up into the next bar once the arrangement has opened, rests
 * through the breakdown and marches back in under the fill.
 */
function cruiseKicks(g: Grid): number[] {
  return stepsWhere(g, (s, bar) => {
    if (isBreakdown(bar)) {
      return bar === 12 && s === 0;
    }
    if (bar >= 14) {
      return s === 0 || s === 8 || (bar === 15 && s === 4);
    }
    return s === 0 || s === 6 || (bar >= 4 && bar % 2 === 1 && s === 14);
  });
}

/** Root, root, octave on the groove, a fifth leading into every second bar; one long note opens the breakdown. */
function cruiseBass(g: Grid): Note[] {
  const notes: Note[] = [];
  for (let bar = 0; bar < g.bars; bar++) {
    const root = chordAt(bar).bass + 12;
    const at = (step: number, length: number, midi: number, velocity: number) =>
      notes.push({ time: (bar * 16 + step) * g.step, length: length * g.step, midi, velocity });
    if (isBreakdown(bar)) {
      if (bar === 12) {
        at(0, 7, root, 0.8);
      }
      continue;
    }
    at(GROOVE[0], 2.4, root, 1);
    at(GROOVE[1], 2, root, 0.8);
    at(GROOVE[2], 3, bar % 4 === 3 ? root + 7 : root, 0.95);
    if (bar % 2 === 1) {
      at(14, 1.6, root + 7, 0.7);
    }
  }
  return notes;
}

/**
 * Bells answer in the groove's air: three chord tones climbing on the back
 * half of every other bar, and two falling back, softer, in the bars between.
 */
function cruiseAnswers(g: Grid): Note[] {
  const notes: Note[] = [];
  for (let bar = 0; bar < g.bars; bar++) {
    const { tones } = chordAt(bar);
    const call = bar % 2 === 0;
    (call ? [8, 11, 14] : [8, 12]).forEach((step, k) => {
      const tone = call ? k * 2 + (bar % 8 === 0 ? 0 : 1) : 3 - k * 2;
      notes.push({
        time: (bar * 16 + step) * g.step,
        length: g.step * 3,
        midi: (tones[tone % tones.length] ?? 64) + 12,
        velocity: call ? 0.75 + 0.12 * k : 0.55,
      });
    });
  }
  return notes;
}

/**
 * The bed of every flight, written like a track rather than a wash: a kick and
 * a sub bass state the hook's rhythm in the first half of each bar and leave
 * the second half to a bell answer, so the level breathes ten decibels inside
 * a bar; the pad ducks under every kick and stays thin; the hook arrives on
 * bells in bars 8-11, the low end drops out for two bars, and a fill brings it
 * back at the top.
 */
function stemCruise(g: Grid): Stereo {
  const bus = stereo(g.loop + 6);
  const kicks = cruiseKicks(g);
  const kickTimes = kicks.map((step) => step * g.step);
  hits(
    bus,
    g.step,
    kicks,
    (rng) => kick(rng, 0.9),
    (step) => (step % 16 === 0 ? 0.46 : 0.36),
    0,
    10
  );
  playPart(bus, cruiseBass(g), bassVoice, 0.4, 0, 11);
  const bed = stereo(g.loop + 6);
  playPart(bed, padPart(g), padVoice, 0.17, -0.3, 1, 9);
  playPart(bed, padPart(g), padVoice, 0.17, 0.3, 2, -9);
  // The pad keeps out of the low mids, where an impact's body speaks.
  eq(bed, 'highpass', 260, 0.7);
  pumpAt(bed, kickTimes, 0.85, 0.32, g.loop);
  mixStereo(bus, surround(setWidth(bed, 1.5), 0.6, 15), 0, 1.1);
  const bells = stereo(g.loop + 6);
  playPart(bells, cruiseAnswers(g), bellVoice, 0.26, 0, 4);
  playPart(bells, hookNotes(g, 8, 0, 2, 0, 1), bellVoice, 0.27, 0.1, 5);
  playPart(bells, hookNotes(g, 12, 6, 2, 0, 0.9), bellVoice, 0.24, -0.1, 6);
  pingPong(bells, g.step * 3, 0.4, 0.34, 4200);
  mixStereo(bus, bells, 0, 1);
  // Plucks keep the open half of each bar moving: under the bells at first, up front from bar 4.
  const arp = arpPart(g, 2, [0, 2, 4, 2, 1, 3, 4, 3], 12).map((note) => {
    const bar = Math.floor(note.time / g.bar + 1e-6);
    return { ...note, velocity: note.velocity * (bar >= 4 && bar < 12 ? 1 : 0.6) };
  });
  const plucks = stereo(g.loop + 6);
  playPart(plucks, arp, glassPluck, 0.28, 0.2, 7);
  pingPong(plucks, g.step * 3, 0.3, 0.25, 5200);
  pumpAt(plucks, kickTimes, 0.6, 0.2, g.loop);
  mixStereo(bus, plucks, 0, 1);
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => bar === 15 && s >= 12),
    (rng, step) => tom(rng, [210, 175, 145, 120][(step % 16) - 12] ?? 140),
    0.42,
    0,
    8
  );
  hits(bus, g.step, [0, 8 * 16], (rng) => crash(rng, 2.6), 0.13, 0, 9);
  mixStereo(bus, widen(riser(new Rng(12), g.bar * 2), 1, 13), g.bar * 14, 0.12);
  return finishLoop(bus, g, 2.4, 0.24, 14, 0.75);
}

/** The driving ostinato: a saw whose filter snaps shut on every eighth, with nothing under 120 Hz. */
function driveVoice(note: Note, rng: Rng): Mono {
  const seconds = note.length + 0.1;
  const hz = midiHz(note.midi);
  const saw = supersaw(seconds, hz, 3, 9, rng);
  filter(saw, 'lowpass', (t) => 420 + 2600 * note.velocity * Math.exp(-t / 0.06), 1.8);
  filter(saw, 'highpass', 120, 0.7);
  saturate(saw, 1.8);
  return shape(saw, (t) => Math.min(1, t / 0.003) * Math.exp(-t / 0.16));
}

function stemPulse(g: Grid): Stereo {
  const bus = stereo(g.loop + 3);
  const drive = bassPart(g).map((note) => ({ ...note, midi: note.midi + 12 }));
  playPart(bus, drive, driveVoice, 0.34, 0, 21);
  // The bass the cruise leaves out: two more hits in the back half of the bar,
  // so under fire the low end runs straight through it.
  const fills: Note[] = [];
  for (let bar = 0; bar < g.bars; bar++) {
    const root = chordAt(bar).bass + 12;
    for (const [step, midi, velocity] of [
      [9, root, 0.8],
      [12, root, 0.9],
    ] as const) {
      fills.push({ time: (bar * 16 + step) * g.step, length: g.step * 1.8, midi, velocity });
    }
  }
  playPart(bus, fills, bassVoice, 0.42, 0, 20);
  const arp = stereo(g.loop + 3);
  const pattern = [0, 2, 4, 2, 1, 3, 4, 3, 0, 4, 2, 4, 1, 3, 2, 3];
  playPart(arp, arpPart(g, 1, pattern, 12), glassPluck, 0.12, 0.15, 22);
  pingPong(arp, g.step * 3, 0.35, 0.3, 6000);
  pump(arp, g.beat, 0.5, g.loop);
  // No tick of its own: the hats belong to the drums, so a run that only
  // lifts the score to its pulse has a bass line and a pluck under it, and the
  // pilot's own shots and chips are the rhythm on top.
  mixStereo(bus, arp, 0, 1);
  return finishLoop(bus, g, 1.4, 0.18, 23, 0.75);
}

function stemDrums(g: Grid): Stereo {
  const bus = stereo(g.loop + 3);
  // The off-beat kicks the cruise leaves out (and the whole pattern through its
  // breakdown); a tom fill closes every fourth bar.
  const fill = (s: number, bar: number) => bar % 4 === 3 && s >= 12;
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => {
      if (bar === 13 || bar >= 14) {
        return bar === 13 ? s === 0 || s === 6 || s === 10 : s === 6;
      }
      return s === 10 || (bar === 12 && s === 6);
    }),
    (rng) => kick(rng, 0.8),
    0.42,
    0,
    31
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s) => s === 4 || s === 12),
    (rng) => snare(rng, true),
    0.42,
    0,
    32
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s) => s === 4 || s === 12),
    (rng) => clap(rng),
    0.3,
    0.12,
    33
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => !fill(s, bar)),
    (rng, step) => hat(rng, step % 4 === 2),
    (step) => [0.22, 0.08, 0.15, 0.08][step % 4] ?? 0.08,
    0.3,
    34
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s) => s % 2 === 1),
    (rng) => shaker(rng),
    0.1,
    -0.45,
    35
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, fill),
    (rng, step) => tom(rng, [210, 175, 145, 120][(step % 16) - 12] ?? 140),
    0.55,
    0,
    36
  );
  hits(bus, g.step, [0, 8 * 16], (rng) => crash(rng, 2.2), 0.24, 0, 37);
  return finishLoop(bus, g, 0.9, 0.16, 38, 0.6);
}

function stemLead(g: Grid): Stereo {
  const bus = stereo(g.loop + 4);
  const lead = stereo(g.loop + 4);
  playPart(lead, hookNotes(g, 0, 0, 8), hookVoice, 0.52, 0, 41);
  playPart(lead, hookNotes(g, 0, 0, 8, -12, 0.6), glassPluck, 0.32, -0.2, 42);
  pingPong(lead, g.step * 3, 0.32, 0.26, 5000);
  mixStereo(bus, lead, 0, 1);
  // Off-beat chord stabs push the hook forward.
  const stabs: Note[] = [];
  for (let bar = 0; bar < g.bars; bar++) {
    for (const step of [6, 14]) {
      for (const midi of chordAt(bar).tones) {
        const time = (bar * 16 + step) * g.step;
        stabs.push({ time, length: g.step, midi: midi - 12, velocity: 0.7 });
      }
    }
  }
  playPart(bus, stabs, stabVoice, 0.12, 0, 43);
  mixStereo(bus, widen(riser(new Rng(44), g.bar * 2), 1, 45), g.bar * 6, 0.22);
  mixStereo(bus, widen(riser(new Rng(46), g.bar * 2), 1, 47), g.bar * 14, 0.22);
  hits(bus, g.step, [0, 8 * 16], (rng) => boom(rng, 1.6), 0.55, 0, 48);
  return setWidth(finishLoop(bus, g, 2.2, 0.26, 49, 0.35), 1.15);
}

/** The four stems render together so they normalize as one mix. */
export function renderScoreStems(): { cruise: Stereo; pulse: Stereo; drums: Stereo; lead: Stereo } {
  const g = grid(SCORE_BPM, 16);
  const stems = {
    cruise: stemCruise(g),
    pulse: stemPulse(g),
    drums: stemDrums(g),
    lead: stemLead(g),
  };
  if (Math.abs(stems.cruise.left.length / 48000 - SCORE_LOOP_SECONDS) > 0.001) {
    throw new Error('Score stem length drifted from SCORE_LOOP_SECONDS');
  }
  return stems;
}

// ---------------------------------------------------------------------------
// Title theme: the hook on bells, then the band builds under it; a second half
// breaks down to a new tune and returns bigger
// ---------------------------------------------------------------------------

/**
 * The title's second tune, sung low over the half-time breakdown: long notes
 * climbing against the falling harmony, so a player who lingers in the hangar
 * hears a new idea rather than the hook again.
 */
const COUNTER: readonly Phrase[] = [
  [
    [0, 7, 69],
    [8, 7, 72],
    [16, 10, 76],
    [28, 4, 74],
  ], // Am
  [
    [0, 7, 72],
    [8, 7, 69],
    [16, 10, 77],
    [28, 4, 76],
  ], // F
];

/** Bars of the title in which the full kit, lead and off-beat stabs play. */
const titleFull = (bar: number) => (bar >= 4 && bar < 14) || (bar >= 20 && bar < 30);
/** Bars in which only a half-time kick keeps time under the bells or the second tune. */
const titleHalfTime = (bar: number) => (bar >= 1 && bar < 4) || (bar >= 17 && bar < 20);
/** Bars whose last beat is a tom fill into the next section. */
const titleFill = (bar: number) => bar === 3 || bar === 13 || bar === 19 || bar === 29;

function title(): Stereo {
  const g = grid(TITLE_BPM, TITLE_BARS);
  const bus = stereo(g.loop + 6);
  // Bar 0 opens on a soft blast and crash under the pad, sub and the hook on
  // bells, so the first thing a player hears is a downbeat, not a fade-in;
  // the bass pulse joins on bar 1. The title has no hat grid: its time is
  // kept by the bass, the claps and the bells.
  const bed = stereo(g.loop + 6);
  playPart(bed, padPart(g), padVoice, 0.09, -0.3, 61, 11);
  playPart(bed, padPart(g), padVoice, 0.09, 0.3, 62, -11);
  playPart(bed, subPart(g), subVoice, 0.2, 0, 63);
  pump(bed, g.beat, 0.3, g.loop + 6);
  mixStereo(bus, bed, 0, 1);
  const bells = stereo(g.loop + 6);
  playPart(bells, hookNotes(g, 0, 0, 2, 0, 1), bellVoice, 0.24, 0, 64);
  playPart(bells, hookNotes(g, 14, 6, 1, 12, 0.8), bellVoice, 0.2, 0, 65);
  // The return: the hook's answering half an octave up on bells over the lead, then alone.
  playPart(bells, hookNotes(g, 24, 4, 3, 12, 0.8), bellVoice, 0.13, 0.15, 92);
  playPart(bells, hookNotes(g, 30, 7, 1, 0, 0.9), bellVoice, 0.2, 0, 93);
  pingPong(bells, g.step * 3, 0.42, 0.34, 4200);
  mixStereo(bus, bells, 0, 1);
  const groove = stereo(g.loop + 6);
  playPart(groove, bassPart(g, 1, 14), bassVoice, 0.4, 0, 66);
  playPart(groove, bassPart(g, 20, 30), bassVoice, 0.4, 0, 94);
  const arp = arpPart(g, 2, [0, 2, 4, 2, 1, 3, 4, 3], 12).filter(({ time }) => {
    const bar = Math.floor(time / g.bar + 1e-6);
    return bar >= 1 && bar < 30 && bar !== 14 && bar !== 15;
  });
  playPart(groove, arp, glassPluck, 0.1, 0.2, 67);
  pump(groove, g.beat, 0.4, g.loop + 6);
  mixStereo(bus, groove, 0, 1);
  // Bars 4-13: the lead sings the hook over the full kit; 14-15 break down.
  // Bars 16-19: the second tune over a half-time kick. Bars 20-29: the hook
  // returns from its middle, doubled in octaves with off-beat stabs; 30-31
  // break down to bells and lead back into the opening.
  const lead = stereo(g.loop + 6);
  playPart(lead, hookNotes(g, 4, 0, 5, 0, 1), hookVoice, 0.5, 0, 68);
  playPart(lead, hookNotes(g, 4, 0, 5, -12, 0.6), glassPluck, 0.2, -0.2, 69);
  const second = COUNTER.flatMap((notes, slot) =>
    notes.map(([step, length, midi]) => ({
      time: ((16 + slot * 2) * 16 + step) * g.step,
      length: length * g.step,
      midi,
      velocity: 1,
    }))
  );
  playPart(lead, second, hookVoice, 0.42, 0, 95);
  playPart(lead, hookNotes(g, 20, 2, 5, 0, 1), hookVoice, 0.46, 0, 96);
  playPart(lead, hookNotes(g, 20, 2, 5, -12, 0.7), hookVoice, 0.2, -0.2, 97);
  const stabs: Note[] = [];
  for (let bar = 20; bar < 30; bar++) {
    for (const midi of chordAt(bar).tones) {
      stabs.push({ time: (bar * 16 + 6) * g.step, length: g.step, midi, velocity: 0.8 });
    }
  }
  playPart(lead, stabs, stabVoice, 0.09, 0.15, 98);
  pingPong(lead, g.step * 3, 0.33, 0.28, 4500);
  mixStereo(bus, lead, 0, 1);
  hits(
    bus,
    g.step,
    stepsWhere(
      g,
      (s, bar) =>
        (titleHalfTime(bar) && s === 0) || (titleFull(bar) && (s === 0 || s === 8 || s === 6))
    ),
    (rng) => kick(rng, 1),
    0.72,
    0,
    70
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => titleFull(bar) && (s === 4 || s === 12)),
    (rng) => clap(rng),
    0.45,
    0,
    71
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => titleFull(bar) && (s === 4 || s === 12)),
    (rng) => snare(rng, true),
    0.42,
    0,
    72
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => titleFill(bar) && s >= 12),
    (rng, step) => tom(rng, [220, 185, 155, 130][(step % 16) - 12] ?? 150),
    0.5,
    0,
    74
  );
  for (const bar of [4, 12, 20, 28]) {
    hits(bus, g.step, [bar * 16], (rng) => crash(rng, 3), 0.26, 0, 75 + bar);
    hits(bus, g.step, [bar * 16], (rng) => boom(rng, 2.4), 0.5, 0, 76 + bar);
  }
  hits(bus, g.step, [0], (rng) => crash(rng, 3), 0.16, 0, 90);
  hits(bus, g.step, [0], (rng) => boom(rng, 2.4), 0.32, 0, 91);
  mixStereo(bus, widen(riser(new Rng(77), g.bar * 2), 1, 78), 0, 0.12);
  mixStereo(bus, widen(riser(new Rng(79), g.bar * 2), 1, 80), g.bar * 2, 0.14);
  mixStereo(bus, widen(riser(new Rng(81), g.bar * 2), 1, 82), g.bar * 10, 0.12);
  mixStereo(bus, widen(riser(new Rng(84), g.bar * 2), 1, 85), g.bar * 18, 0.14);
  surround(bus, 0.85, 86);
  surround(bus, AIR_WIDTH, 2086, AIR_FROM_HZ);
  const out = foldLoop(bus, g.loop);
  eq(out, 'highshelf', 5000, 0.7, 3);
  reverb(out, {
    decay: 3.4,
    preDelay: 0.03,
    mix: 0.3,
    damping: 5200,
    lowCut: 200,
    seed: 83,
    wrap: true,
  });
  return setWidth(out, 1.2);
}

/**
 * The band's way back in after it drops out: a beat of toms falling across the
 * field into a snare flam, and a crash and a kick on the downbeat it lands on.
 */
function scoreFill(): Stereo {
  const g = SCORE_GRID;
  const bus = stereo(g.beat + 2.2);
  const rng = new Rng(181);
  for (const [k, pitch] of [215, 180, 150, 122].entries()) {
    place(bus, tom(rng, pitch), k * g.step, 0.5 + 0.1 * k, -0.6 + 0.4 * k);
  }
  for (const at of [g.step * 2, g.step * 3, g.step * 3.5]) {
    place(bus, snare(rng, true), at, 0.2 + 0.25 * (at / g.beat), 0.1);
  }
  mixStereo(bus, widen(riser(rng, g.beat), 1, 182), 0, 0.3);
  place(bus, kick(rng, 1), g.beat, 0.5, 0);
  mixStereo(bus, widen(crash(rng, 2), 1, 183), g.beat, 0.4);
  reverb(bus, { decay: 1.4, preDelay: 0.01, mix: 0.16, damping: 6000, lowCut: 220, seed: 184 });
  return fadeTail(setWidth(bus, 1.2), 0.4);
}

// ---------------------------------------------------------------------------
// Stingers
// ---------------------------------------------------------------------------

const SCORE_GRID = grid(SCORE_BPM, 16);

function chordStab(bus: Stereo, at: number, notes: readonly number[], gain: number, seed: number) {
  const stab = notes.map((midi) => ({ time: at, length: 0.35, midi, velocity: 1 }));
  playPart(bus, stab, stabVoice, gain, 0, seed);
}

function bellRun(
  bus: Stereo,
  at: number,
  notes: readonly number[],
  spacing: number,
  gain: number,
  seed: number
): void {
  notes.forEach((midi, index) => {
    const rendered = bellVoice({ time: 0, length: 0.6, midi, velocity: 1 }, new Rng(seed + index));
    place(bus, rendered, at + index * spacing, gain, (index % 2 === 0 ? -1 : 1) * 0.45);
  });
}

/** Enter Universe: a reverse swell that lands on a full A minor chord and the hook's first notes. */
function stingerLaunch(): Stereo {
  const swell = LAUNCH_SWELL_SECONDS;
  const bus = stereo(swell + 4.2);
  const rng = new Rng(201);
  const held = swell - LAUNCH_HUSH_SECONDS;
  mixStereo(bus, widen(riser(rng, held), 1, 202), 0, 0.3);
  const suck = noise(held, rng, 'pink');
  filter(suck, 'lowpass', (t) => 200 * 30 ** (t / held), 1.2);
  shape(suck, (t) => (t / held) ** 3);
  mixStereo(bus, widen(suck, 1, 203), 0, 0.35);
  const chord = CHORDS.Am;
  const pad = chord.bright.map((midi) => ({ time: swell, length: 2.4, midi, velocity: 0.9 }));
  playPart(bus, pad, padVoice, 0.12, 0, 204);
  chordStab(bus, swell, [45, 57, 64, 69, 72, 76], 0.1, 205);
  playPart(bus, [{ time: swell, length: 2.2, midi: 33, velocity: 1 }], subVoice, 0.5, 0, 206);
  place(bus, boom(rng, 2.8), swell, 0.7, 0);
  place(bus, crash(rng, 3), swell, 0.28, 0);
  const hook = hookNotes(SCORE_GRID, 0, 0, 1, 12, 1)
    .slice(0, 4)
    .map((note) => ({ ...note, time: swell + note.time }));
  playPart(bus, hook, bellVoice, 0.18, 0, 207);
  pingPong(bus, SCORE_GRID.step * 3, 0.32, 0.22, 4500);
  reverb(bus, { decay: 3, preDelay: 0.03, mix: 0.3, damping: 5200, lowCut: 180, seed: 208 });
  // One hit that falls away, not a held wall: the ship's pass has to be heard over it, and the
  // band's entry on the landing has to be the next big thing.
  const fall = (t: number) => (t < swell ? 1 : 0.14 + 0.86 * Math.exp(-(t - swell) / 0.42));
  shape(bus.left, fall);
  shape(bus.right, fall);
  return fadeTail(setWidth(bus, 1.2), 0.8);
}

/** A rock break answered by the band: low stab, timpani boom, crash and a bell flick, in key. */
function stingerBreak(chordName: ScoreChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 300 + SCORE_CHORD_SET.indexOf(chordName) * 10;
  const bus = stereo(2.2);
  const rng = new Rng(seed);
  chordStab(bus, 0, [chord.bass + 12, ...chord.tones.map((m) => m - 12)], 0.12, seed + 1);
  place(bus, tom(rng, midiHz(chord.bass + 12) * 1.5), 0, 0.6, -0.2);
  place(bus, boom(rng, 1.4), 0, 0.5, 0);
  place(bus, crash(rng, 1.6), 0, 0.2, 0.2);
  bellRun(bus, SCORE_GRID.step, chord.bright.slice(-3), SCORE_GRID.step, 0.12, seed + 2);
  reverb(bus, {
    decay: 1.8,
    preDelay: 0.02,
    mix: 0.26,
    damping: 5600,
    lowCut: 200,
    seed: seed + 3,
  });
  return fadeTail(setWidth(bus, 1.2), 0.4);
}

/**
 * A brass section voice for the payoff: a detuned saw stack whose filter
 * blooms open over the first 80 ms (the "bwah" of a horn section), with a
 * square an octave down for chest and a breathy attack.
 */
function brassVoice(note: Note, rng: Rng): Mono {
  const seconds = note.length + 0.6;
  const hz = midiHz(note.midi);
  const body = supersaw(seconds, hz, 7, 14, rng);
  const chest = oscillator(seconds, hz / 2, 'square', rng.next());
  const breath = noise(0.09, rng);
  filter(breath, 'bandpass', Math.min(10000, hz * 3), 1);
  shape(breath, strike(0.002, 0.03));
  const out = sum(seconds, [
    [body, 0.6],
    [chest, 0.18],
    [breath, 0.2],
  ]);
  filter(
    out,
    'lowpass',
    (t) => 900 + 5200 * Math.min(1, t / 0.08) * (0.7 + 0.3 * Math.exp(-t / 0.25)),
    1.4
  );
  saturate(out, 1.6);
  return shape(out, (t) => {
    if (t < 0.012) {
      return t / 0.012;
    }
    if (t < note.length) {
      return 1 - 0.3 * Math.min(1, t / 0.8);
    }
    return Math.max(0, 0.7 * (1 - (t - note.length) / 0.6));
  });
}

/**
 * A delivery is the payoff, so it plays like a fanfare rather than a ping: a
 * full brass chord across three octaves on the beat with a boom, a crash and
 * the root in the bass, two syncopated answering stabs an octave up, a
 * sixteenth-note run up the chord and a high bell and shimmer on beat four.
 */
function stingerDelivery(chordName: ScoreChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 400 + SCORE_CHORD_SET.indexOf(chordName) * 10;
  const g = SCORE_GRID;
  const bus = stereo(4.4);
  const rng = new Rng(seed);
  const top = chord.bright.at(-1) ?? 84;
  const section = [chord.bass + 12, chord.bass + 19, ...chord.bright.slice(1, 5)];
  const held = section.map((midi) => ({ time: 0, length: g.beat * 1.6, midi, velocity: 1 }));
  playPart(bus, held.slice(0, 3), brassVoice, 0.14, -0.35, seed + 1);
  playPart(bus, held.slice(3), brassVoice, 0.14, 0.35, seed + 2);
  playPart(bus, held, padVoice, 0.08, 0, seed + 3);
  const root = [{ time: 0, length: g.beat * 2.5, midi: chord.bass + 12, velocity: 1 }];
  playPart(bus, root, subVoice, 0.3, 0, seed + 4);
  playPart(bus, root, bassVoice, 0.2, 0, seed + 5);
  place(bus, boom(rng, 2.2), 0, 0.6, 0);
  place(bus, kick(rng, 1.2), 0, 0.55, 0);
  place(bus, tom(rng, midiHz(chord.bass + 24)), 0, 0.4, -0.25);
  place(bus, crash(rng, 2.8), 0, 0.26, 0.15);
  for (const at of [g.step * 3, g.beat]) {
    chordStab(
      bus,
      at,
      chord.bright.slice(2).map((m) => m + 12),
      0.07,
      seed + 6
    );
    place(bus, tom(rng, midiHz(chord.bass + 31)), at, 0.3, 0.25);
  }
  const run = [...chord.bright.slice(1), top + 5].map((midi, k) => ({
    time: g.beat * 2 + k * g.step,
    length: g.step * 0.9,
    midi: midi < 72 ? midi + 12 : midi,
    velocity: 0.9,
  }));
  playPart(bus, run, glassPluck, 0.15, 0.1, seed + 7);
  bellRun(bus, g.beat * 3, [top + 12, top + 7], 0.03, 0.2, seed + 8);
  const shimmer = noise(1.6, rng);
  filter(shimmer, 'highpass', 7000, 0.7);
  shape(shimmer, (t) => Math.min(1, t / 0.05) * Math.exp(-t / 0.5));
  mixStereo(bus, widen(shimmer, 1, seed + 9), g.beat * 3, 0.05);
  pingPong(bus, g.step * 3, 0.28, 0.2, 5000);
  reverb(bus, {
    decay: 2.6,
    preDelay: 0.02,
    mix: 0.3,
    damping: 5200,
    lowCut: 200,
    seed: seed + 10,
  });
  return fadeTail(setWidth(bus, 1.3), 0.5);
}

/**
 * A towed rock's smash is the game's showcase hit, so the band answers it
 * with its own family rather than a bigger break: a low brass chord slammed
 * on the hit over the root in the sub and a crash, then a falling
 * three-tom answer and a second brass blast an octave up on the next beat,
 * the "drop" the swing's build-up leads into.
 */
function stingerSmash(chordName: ScoreChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 700 + SCORE_CHORD_SET.indexOf(chordName) * 10;
  const g = SCORE_GRID;
  const bus = stereo(3.4);
  const rng = new Rng(seed);
  const low = [chord.bass + 12, chord.bass + 19, ...chord.tones.map((m) => m - 12)];
  const slam = low.map((midi) => ({ time: 0, length: g.beat * 0.9, midi, velocity: 1 }));
  playPart(bus, slam, brassVoice, 0.16, 0, seed + 1);
  const root = [{ time: 0, length: g.beat * 2, midi: chord.bass + 12, velocity: 1 }];
  playPart(bus, root, subVoice, 0.32, 0, seed + 2);
  // No boom of its own: the smash's blast is the hit, the brass is its answer.
  place(bus, crash(rng, 2.6), 0, 0.24, -0.15);
  for (const [index, pitch] of [190, 150, 115].entries()) {
    place(bus, tom(rng, pitch), g.step * (2 + index), 0.5, 0.3 - index * 0.3);
  }
  const answer = chord.tones.map((midi) => ({
    time: g.beat * 1.25,
    length: g.beat * 0.6,
    midi,
    velocity: 0.85,
  }));
  playPart(bus, answer, brassVoice, 0.1, 0, seed + 3);
  place(bus, kick(rng, 1.2), g.beat * 1.25, 0.45, 0);
  reverb(bus, {
    decay: 2.2,
    preDelay: 0.02,
    mix: 0.28,
    damping: 5000,
    lowCut: 180,
    seed: seed + 4,
  });
  return fadeTail(setWidth(bus, 1.25), 0.5);
}

/** Town Square grew: a tom roll, IV-V stabs and the hook over a big C major arrival. */
function stingerMilestone(): Stereo {
  const g = SCORE_GRID;
  const bus = stereo(6.5);
  const rng = new Rng(91);
  for (const [index, pitch] of [220, 190, 160, 130].entries()) {
    place(bus, tom(rng, pitch), index * g.step, 0.55, (index - 1.5) * 0.3);
  }
  chordStab(bus, g.beat, CHORDS.F.bright, 0.1, 92);
  chordStab(bus, g.beat * 2, CHORDS.G.bright, 0.1, 93);
  const arrive = g.beat * 3;
  const big = CHORDS.C.bright;
  const held = big.map((midi) => ({ time: arrive, length: 3.2, midi, velocity: 0.9 }));
  playPart(bus, held, padVoice, 0.13, 0, 94);
  chordStab(bus, arrive, big, 0.12, 95);
  const hook = hookNotes(g, 0, 2, 1, 12, 1)
    .slice(0, 5)
    .map((note) => ({ ...note, time: arrive + note.time }));
  playPart(bus, hook, hookVoice, 0.1, 0, 96);
  place(bus, boom(rng, 2.6), arrive, 0.6, 0);
  place(bus, crash(rng, 3.2), arrive, 0.24, 0);
  mixStereo(bus, widen(riser(rng, arrive), 1, 97), 0, 0.1);
  reverb(bus, { decay: 3.2, preDelay: 0.03, mix: 0.3, damping: 4800, lowCut: 180, seed: 98 });
  return fadeTail(setWidth(bus, 1.2), 0.8);
}

function stingerDeath(): Stereo {
  const bus = stereo(4.2);
  const rng = new Rng(101);
  for (const [midi, gain] of [
    [33, 0.4],
    [40, 0.25],
    [45, 0.2],
    [48, 0.14],
  ] as const) {
    const hz = midiHz(midi);
    const tone: Mono = fm(
      3.4,
      (t) => hz * 2 ** ((-5 * Math.min(1, t / 2.6)) / 12),
      1,
      (t) => 0.8 * Math.exp(-t / 1.2)
    );
    filter(tone, 'lowpass', (t) => 2400 * Math.exp(-t / 0.9) + 200, 0.9);
    shape(tone, strike(0.02, 1.3));
    mixStereo(bus, widen(tone, 0.6, 102 + midi), 0, gain);
  }
  place(bus, boom(rng, 3), 0, 0.6, 0);
  const wash = noise(3.4, rng, 'pink');
  filter(wash, 'lowpass', (t) => 3000 * Math.exp(-t / 0.6) + 150, 0.7);
  shape(wash, strike(0.05, 0.9));
  mixStereo(bus, widen(wash, 1, 103), 0, 0.12);
  reverb(bus, { decay: 2.8, preDelay: 0.03, mix: 0.3, damping: 3800, lowCut: 160, seed: 104 });
  return fadeTail(setWidth(bus, 1.15), 0.6);
}

/** A find (derelicts, signals, new ground): a hushed shimmer opening onto the chord in play. */
function stingerDiscovery(chordName: ScoreChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 500 + SCORE_CHORD_SET.indexOf(chordName) * 10;
  const g = SCORE_GRID;
  const reveal = g.beat * 2;
  const bus = stereo(5);
  const rng = new Rng(seed);
  const shimmer = noise(reveal, rng, 'pink');
  filter(shimmer, 'bandpass', (t) => 2000 * 4 ** (t / reveal), 3);
  shape(shimmer, (t) => (t / reveal) ** 2);
  mixStereo(bus, widen(shimmer, 1, seed + 1), 0, 0.16);
  bellRun(
    bus,
    0,
    chord.bright.slice(-4).map((m) => m + 12),
    g.step * 2,
    0.12,
    seed + 2
  );
  const held = chord.bright.map((midi) => ({ time: reveal, length: 2.6, midi, velocity: 0.85 }));
  playPart(bus, held, padVoice, 0.14, 0, seed + 3);
  const root = [{ time: reveal, length: 2.2, midi: chord.bass, velocity: 1 }];
  playPart(bus, root, subVoice, 0.4, 0, seed + 4);
  place(bus, boom(rng, 2.4), reveal, 0.3, 0);
  pingPong(bus, g.step * 3, 0.35, 0.22);
  reverb(bus, {
    decay: 3.4,
    preDelay: 0.04,
    mix: 0.34,
    damping: 5200,
    lowCut: 180,
    seed: seed + 5,
  });
  return fadeTail(setWidth(bus, 1.25), 0.8);
}

/** A build order done: clanks lock into place, then a bright rising cadence. */
function stingerBuild(): Stereo {
  const g = SCORE_GRID;
  const bus = stereo(5.6);
  const rng = new Rng(121);
  for (const index of [0, 1, 2]) {
    place(bus, tom(rng, 150 + index * 30), index * g.step * 2, 0.5, (index - 1) * 0.4);
    place(bus, boom(rng, 0.6), index * g.step * 2, 0.18, 0);
  }
  chordStab(bus, g.beat * 2, CHORDS.F.bright, 0.1, 122);
  chordStab(bus, g.beat * 3, CHORDS.G.bright, 0.1, 123);
  const arrive = g.beat * 4;
  const big = CHORDS.C.bright;
  const held = big.map((midi) => ({ time: arrive, length: 3, midi, velocity: 0.9 }));
  playPart(bus, held, padVoice, 0.12, 0, 124);
  chordStab(bus, arrive, big, 0.11, 125);
  bellRun(bus, arrive, [72, 79, 84, 88, 91, 96], g.step, 0.13, 126);
  place(bus, boom(rng, 2.6), arrive, 0.5, 0);
  place(bus, crash(rng, 3), arrive, 0.2, 0);
  reverb(bus, { decay: 3, preDelay: 0.03, mix: 0.3, damping: 5000, lowCut: 180, seed: 127 });
  return fadeTail(setWidth(bus, 1.2), 0.8);
}

/** Chord-aware stingers render one variant per chord, in `SCORE_CHORD_SET` order. */
const perChord =
  (render: (chord: ScoreChord) => Stereo) =>
  (variant: number): Stereo => {
    const chord = SCORE_CHORD_SET[variant - 1];
    if (!chord) {
      throw new Error(`No score chord for stinger variant ${variant}`);
    }
    return render(chord);
  };

export const TITLE_RECIPE = title;
export const STINGER_RECIPES = {
  'score-fill': () => scoreFill(),
  'stinger-launch': () => stingerLaunch(),
  'stinger-break': perChord(stingerBreak),
  'stinger-delivery': perChord(stingerDelivery),
  'stinger-smash': perChord(stingerSmash),
  'stinger-milestone': () => stingerMilestone(),
  'stinger-death': () => stingerDeath(),
  'stinger-discovery': perChord(stingerDiscovery),
  'stinger-build': () => stingerBuild(),
} as const satisfies Record<string, (variant: number) => Stereo>;
