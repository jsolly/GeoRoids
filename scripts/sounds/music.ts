/**
 * The GeoRoids score: a title theme, three synchronized in-game layers that
 * crossfade with intensity, and stingers for deliveries, milestones and death.
 * Everything is in A minor (the relative of the C-major pickup pentatonic), so
 * resource phrases and furnace chimes always sit inside the harmony.
 */
import { SCORE_BPM, SCORE_LOOP_SECONDS, TITLE_BARS, TITLE_BPM } from '../../src/audio/soundBank';
import {
  eq,
  fadeTail,
  filter,
  fm,
  type Mono,
  midiHz,
  mixStereo,
  noise,
  pingPong,
  place,
  Rng,
  reverb,
  type Stereo,
  setWidth,
  shape,
  stereo,
  strike,
  widen,
} from './dsp';
import {
  bassVoice,
  bellVoice,
  boom,
  clap,
  crash,
  foldLoop,
  growlBassVoice,
  hat,
  hits,
  kick,
  leadVoice,
  type Note,
  padVoice,
  playPart,
  pluckVoice,
  pump,
  riser,
  shaker,
  snare,
  stabVoice,
  subVoice,
  tom,
} from './instruments';

interface Chord {
  bass: number;
  tones: number[];
}

/** Two bars per chord, eight chords: the progression both the title and the score use. */
const PROGRESSION: Chord[] = [
  { bass: 33, tones: [57, 60, 64, 67, 71] }, // Am9
  { bass: 29, tones: [53, 57, 60, 64, 67] }, // Fmaj9
  { bass: 36, tones: [55, 59, 60, 64, 67] }, // Cmaj7
  { bass: 31, tones: [55, 59, 62, 64] }, // G6
  { bass: 33, tones: [57, 60, 64, 67, 71] }, // Am9
  { bass: 29, tones: [53, 57, 60, 64, 67] }, // Fmaj9
  { bass: 38, tones: [53, 57, 60, 64] }, // Dm9 (no root)
  { bass: 28, tones: [52, 57, 59, 62] }, // Esus4(7)
];

interface Grid {
  step: number;
  bar: number;
  beat: number;
  bars: number;
  loop: number;
}

function grid(bpm: number, bars: number): Grid {
  const beat = 60 / bpm;
  return { step: beat / 4, beat, bar: beat * 4, bars, loop: beat * 4 * bars };
}

function chordAt(bar: number): Chord {
  return PROGRESSION[Math.floor(bar / 2) % PROGRESSION.length] as Chord;
}

function padPart(g: Grid): Note[] {
  return PROGRESSION.flatMap((chord, index) =>
    chord.tones.map((midi) => ({
      time: index * 2 * g.bar,
      length: 2 * g.bar - 0.1,
      midi,
      velocity: 0.5,
    }))
  );
}

function subPart(g: Grid, octave = 12): Note[] {
  return PROGRESSION.map((chord, index) => ({
    time: index * 2 * g.bar,
    length: 2 * g.bar - 0.2,
    midi: chord.bass + octave,
    velocity: 1,
  }));
}

/** Arpeggio through chord tones an octave up; `every` is in sixteenths. */
function arpPart(g: Grid, every: number, pattern: readonly number[], lift: number): Note[] {
  const notes: Note[] = [];
  const steps = g.bars * 16;
  for (let step = 0, k = 0; step < steps; step += every, k++) {
    const chord = chordAt(Math.floor(step / 16));
    const index = (pattern[k % pattern.length] ?? 0) % chord.tones.length;
    notes.push({
      time: step * g.step,
      length: g.step * every * 0.9,
      midi: (chord.tones[index] ?? 60) + lift,
      velocity: k % 4 === 0 ? 0.9 : 0.6,
    });
  }
  return notes;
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

/** Finish a looping layer: fold tails, glue, wrap the room around the seam. */
function finishLoop(bus: Stereo, g: Grid, room: number, seed: number): Stereo {
  const folded = foldLoop(bus, g.loop);
  eq(folded, 'highpass', 28, 0.7);
  reverb(folded, {
    decay: room,
    preDelay: 0.025,
    mix: 0.24,
    damping: 5000,
    lowCut: 220,
    seed,
    wrap: true,
  });
  return folded;
}

// ---------------------------------------------------------------------------
// In-game layers
// ---------------------------------------------------------------------------

function scoreCruise(): Stereo {
  const g = grid(SCORE_BPM, 16);
  const bus = stereo(g.loop + 6);
  playPart(bus, padPart(g), padVoice, 0.16, -0.25, 1, 9);
  playPart(bus, padPart(g), padVoice, 0.16, 0.25, 2, -9);
  playPart(bus, subPart(g), subVoice, 0.42, 0, 3);
  const arp = stereo(g.loop + 6);
  playPart(arp, arpPart(g, 2, [0, 2, 1, 3, 2, 4, 1, 3], 12), bellVoice, 0.12, 0, 4);
  pingPong(arp, g.step * 3, 0.42, 0.38, 3500);
  mixStereo(bus, arp, 0, 1);
  const air = noise(g.loop + 6, new Rng(5), 'pink');
  filter(air, 'bandpass', (t) => 1800 + 900 * Math.sin((2 * Math.PI * t) / (g.bar * 4)), 0.8);
  shape(air, (t) => 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / (g.bar * 8)));
  mixStereo(bus, widen(air, 1, 6), 0, 0.03);
  return finishLoop(bus, g, 2.6, 7);
}

const MOTIF = [
  // step within two bars, length in steps, semitone offset above the chord root an octave up
  [0, 2, 12],
  [3, 1, 15],
  [6, 2, 19],
  [10, 2, 17],
  [12, 4, 15],
  [19, 1, 12],
  [22, 2, 10],
  [26, 2, 12],
] as const;

function scoreWork(): Stereo {
  const g = grid(SCORE_BPM, 16);
  const bus = stereo(g.loop + 3);
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => s === 0 || s === 8 || (bar % 2 === 1 && s === 14)),
    (rng) => kick(rng, 0.8),
    0.55,
    0,
    21
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s) => s === 4 || s === 12),
    (rng) => clap(rng),
    0.22,
    0.1,
    22
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, () => true),
    (rng, step) => hat(rng, step % 16 === 6 || step % 16 === 14),
    (step) => [0.32, 0.12, 0.2, 0.12][step % 4] ?? 0.12,
    0.35,
    23
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s) => s % 4 === 2),
    (rng) => shaker(rng),
    0.14,
    -0.4,
    24
  );
  const groove = stereo(g.loop + 3);
  const bassNotes: Note[] = stepsWhere(g, (s) => s % 2 === 0).map((step) => {
    const chord = chordAt(Math.floor(step / 16));
    return {
      time: step * g.step,
      length: g.step * 1.4,
      midi: chord.bass + 12 + (step % 4 === 2 ? 12 : 0),
      velocity: step % 4 === 0 ? 1 : 0.7,
    };
  });
  playPart(groove, bassNotes, bassVoice, 0.32, 0, 25);
  const motif: Note[] = [];
  for (let pair = 0; pair < g.bars / 2; pair++) {
    const chord = chordAt(pair * 2);
    for (const [step, length, offset] of MOTIF) {
      motif.push({
        time: (pair * 32 + step) * g.step,
        length: length * g.step,
        midi: chord.bass + 24 + offset,
        velocity: 0.8,
      });
    }
  }
  const plucks = stereo(g.loop + 3);
  playPart(plucks, motif, pluckVoice, 0.14, 0.2, 26);
  pingPong(plucks, g.step * 3, 0.35, 0.3, 4000);
  mixStereo(groove, plucks, 0, 1);
  pump(groove, g.beat, 0.55, g.loop);
  mixStereo(bus, groove, 0, 1);
  return finishLoop(bus, g, 1.4, 27);
}

function scoreThreat(): Stereo {
  const g = grid(SCORE_BPM, 16);
  const bus = stereo(g.loop + 4);
  hits(
    bus,
    g.step,
    stepsWhere(g, (s) => s % 4 === 0),
    (rng) => kick(rng, 1.1),
    0.75,
    0,
    41
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s) => s === 4 || s === 12),
    (rng) => snare(rng),
    0.5,
    0,
    42
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s) => s % 4 === 2),
    (rng) => hat(rng, true),
    0.18,
    -0.3,
    43
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => bar % 8 === 7 && s >= 10),
    (rng, step) => tom(rng, [190, 160, 140, 120, 100, 85][(step % 16) - 10] ?? 120),
    0.5,
    0.2,
    44
  );
  hits(bus, g.step, [0, 128], (rng) => crash(rng), 0.22, 0, 45);
  const grind = stereo(g.loop + 4);
  const pattern = [0, 0, 12, 0, 0, 12, 0, 7, 0, 0, 12, 0, 15, 12, 7, 12];
  const bassNotes: Note[] = stepsWhere(g, () => true).map((step) => {
    const chord = chordAt(Math.floor(step / 16));
    return {
      time: step * g.step,
      length: g.step * 0.85,
      midi: chord.bass + 12 + (pattern[step % 16] ?? 0),
      velocity: step % 4 === 0 ? 1 : 0.75,
    };
  });
  playPart(grind, bassNotes, growlBassVoice, 0.24, 0, 46);
  const stabs: Note[] = [];
  for (let pair = 0; pair < g.bars / 2; pair++) {
    const chord = chordAt(pair * 2);
    for (const step of [0, 22, 26]) {
      for (const midi of chord.tones) {
        stabs.push({
          time: (pair * 32 + step) * g.step,
          length: g.step * 1.5,
          midi: midi - 12,
          velocity: 0.7,
        });
      }
    }
  }
  playPart(grind, stabs, stabVoice, 0.07, 0, 47);
  pump(grind, g.beat, 0.6, g.loop);
  mixStereo(bus, grind, 0, 1);
  const rise = riser(new Rng(48), g.bar * 2);
  mixStereo(bus, widen(rise, 1, 49), g.bar * 6, 0.1);
  mixStereo(bus, widen(riser(new Rng(50), g.bar * 2), 1, 51), g.bar * 14, 0.1);
  return finishLoop(bus, g, 1.2, 52);
}

// ---------------------------------------------------------------------------
// Title theme
// ---------------------------------------------------------------------------

/** [bar, step, length in steps, midi] */
const TITLE_MELODY: ReadonlyArray<readonly [number, number, number, number]> = [
  [4, 0, 4, 76],
  [4, 4, 2, 74],
  [4, 6, 2, 72],
  [4, 8, 4, 74],
  [4, 12, 4, 76],
  [5, 0, 8, 79],
  [5, 8, 8, 76],
  [6, 0, 4, 74],
  [6, 4, 4, 76],
  [6, 8, 4, 79],
  [6, 12, 4, 81],
  [7, 0, 12, 79],
  [7, 12, 4, 74],
  [8, 0, 6, 81],
  [8, 6, 2, 79],
  [8, 8, 8, 76],
  [9, 0, 4, 72],
  [9, 4, 4, 74],
  [9, 8, 8, 76],
  [10, 0, 4, 77],
  [10, 4, 4, 76],
  [10, 8, 8, 72],
  [11, 0, 8, 69],
  [11, 8, 8, 72],
  [12, 0, 6, 74],
  [12, 6, 2, 76],
  [12, 8, 4, 77],
  [12, 12, 4, 81],
  [13, 0, 8, 79],
  [13, 8, 8, 76],
  [14, 0, 4, 76],
  [14, 4, 4, 74],
  [14, 8, 8, 71],
  [15, 0, 16, 76],
];

function title(): Stereo {
  const g = grid(TITLE_BPM, TITLE_BARS);
  const bus = stereo(g.loop + 6);
  playPart(bus, padPart(g), padVoice, 0.17, -0.3, 61, 11);
  playPart(bus, padPart(g), padVoice, 0.17, 0.3, 62, -11);
  playPart(bus, subPart(g), subVoice, 0.4, 0, 63);
  const arp = stereo(g.loop + 6);
  playPart(arp, arpPart(g, 1, [0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 4, 2], 12), bellVoice, 0.075, 0, 64);
  pingPong(arp, g.step * 3, 0.45, 0.35, 3200);
  mixStereo(bus, arp, 0, 1);
  const lead = stereo(g.loop + 6);
  const melody: Note[] = TITLE_MELODY.map(([bar, step, length, midi]) => ({
    time: (bar * 16 + step) * g.step,
    length: length * g.step,
    midi,
    velocity: 0.9,
  }));
  playPart(lead, melody, leadVoice, 0.1, 0, 65);
  pingPong(lead, g.step * 6, 0.35, 0.25, 3000);
  mixStereo(bus, lead, 0, 1);
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => bar >= 8 && s === 0),
    (rng) => kick(rng, 1),
    0.45,
    0,
    66
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => bar >= 8 && s === 8),
    (rng) => snare(rng),
    0.3,
    0,
    67
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => bar >= 8 && s % 2 === 0),
    (rng) => hat(rng),
    (step) => (step % 4 === 2 ? 0.14 : 0.08),
    0.3,
    68
  );
  hits(
    bus,
    g.step,
    stepsWhere(g, (s, bar) => bar === 15 && s >= 12),
    (rng, step) => tom(rng, [170, 140, 120, 100][(step % 16) - 12] ?? 120),
    0.35,
    0,
    69
  );
  hits(bus, g.step, [0, 128], (rng) => crash(rng, 3), 0.16, 0, 70);
  mixStereo(bus, widen(riser(new Rng(71), g.bar * 2), 1, 72), g.bar * 6, 0.07);
  mixStereo(bus, widen(riser(new Rng(73), g.bar * 2), 1, 74), g.bar * 14, 0.07);
  hits(bus, g.step, [0, 128], (rng) => boom(rng), 0.35, 0, 75);
  const out = foldLoop(bus, g.loop);
  eq(out, 'highpass', 28, 0.7);
  reverb(out, {
    decay: 3.2,
    preDelay: 0.03,
    mix: 0.3,
    damping: 4800,
    lowCut: 200,
    seed: 76,
    wrap: true,
  });
  return setWidth(out, 1.15);
}

// ---------------------------------------------------------------------------
// Stingers
// ---------------------------------------------------------------------------

function chordStab(
  bus: Stereo,
  at: number,
  notes: readonly number[],
  gain: number,
  seed: number
): void {
  playPart(
    bus,
    notes.map((midi) => ({ time: at, length: 0.4, midi, velocity: 1 })),
    stabVoice,
    gain,
    0,
    seed
  );
}

function bellCascade(
  bus: Stereo,
  at: number,
  notes: readonly number[],
  spacing: number,
  gain: number,
  seed: number
): void {
  notes.forEach((midi, index) => {
    const rendered = bellVoice({ time: 0, length: 0.8, midi, velocity: 1 }, new Rng(seed + index));
    place(bus, rendered, at + index * spacing, gain, (index % 2 === 0 ? -1 : 1) * 0.5);
  });
}

function stingerDelivery(): Stereo {
  const bus = stereo(3.6);
  const rng = new Rng(81);
  const arp = [72, 76, 79, 84, 88].map((midi, index) => ({
    time: index * 0.065,
    length: 0.12,
    midi,
    velocity: 0.8,
  }));
  playPart(bus, arp, pluckVoice, 0.22, 0, 82);
  chordStab(bus, 0.33, [48, 60, 64, 67, 71, 74], 0.11, 83);
  bellCascade(bus, 0.33, [84, 91, 96], 0.08, 0.16, 84);
  place(bus, boom(rng, 2), 0.33, 0.45, 0);
  place(bus, crash(rng, 2.4), 0.33, 0.14, 0);
  pingPong(bus, 0.18, 0.3, 0.2);
  reverb(bus, { decay: 2.4, preDelay: 0.02, mix: 0.3, damping: 5000, lowCut: 200, seed: 85 });
  return fadeTail(setWidth(bus, 1.2), 0.4);
}

function stingerMilestone(): Stereo {
  const bus = stereo(6.5);
  const rng = new Rng(91);
  for (const [index, pitch] of [200, 170, 140, 110].entries()) {
    place(bus, tom(rng, pitch), index * 0.12, 0.5, (index - 1.5) * 0.3);
  }
  place(bus, crash(rng, 0.6), 0, 0.05, 0);
  chordStab(bus, 0.5, [41, 53, 57, 60, 64], 0.1, 92);
  chordStab(bus, 0.95, [43, 55, 59, 62, 67], 0.1, 93);
  const big = [36, 48, 55, 60, 64, 67, 74];
  playPart(
    bus,
    big.map((midi) => ({ time: 1.4, length: 3.2, midi, velocity: 0.9 })),
    padVoice,
    0.13,
    0,
    94
  );
  chordStab(bus, 1.4, big, 0.11, 95);
  bellCascade(bus, 1.4, [72, 76, 79, 84, 88, 91, 96], 0.07, 0.14, 96);
  place(bus, boom(rng, 2.6), 1.4, 0.55, 0);
  place(bus, crash(rng, 3.2), 1.4, 0.18, 0);
  const swell = riser(rng, 1.4);
  mixStereo(bus, widen(swell, 1, 97), 0, 0.08);
  reverb(bus, { decay: 3.2, preDelay: 0.03, mix: 0.32, damping: 4800, lowCut: 180, seed: 98 });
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

/** A find: a hushed shimmer opens onto a wide, curious chord (exploring, derelicts, signals). */
function stingerDiscovery(): Stereo {
  const bus = stereo(5.2);
  const rng = new Rng(111);
  const shimmer = noise(1.1, rng, 'pink');
  filter(shimmer, 'bandpass', (t) => 2000 * 4 ** (t / 1.1), 3);
  shape(shimmer, (t) => (t / 1.1) ** 2);
  mixStereo(bus, widen(shimmer, 1, 112), 0, 0.16);
  bellCascade(bus, 0.2, [81, 88, 86, 93], 0.16, 0.12, 113);
  const reveal = [45, 57, 64, 66, 71, 76];
  playPart(
    bus,
    reveal.map((midi) => ({ time: 0.85, length: 3, midi, velocity: 0.85 })),
    padVoice,
    0.15,
    0,
    114
  );
  playPart(bus, [{ time: 0.85, length: 2.4, midi: 33, velocity: 1 }], subVoice, 0.4, 0, 115);
  bellCascade(bus, 0.85, [88, 95, 100], 0.11, 0.14, 116);
  place(bus, boom(rng, 2.4), 0.85, 0.3, 0);
  pingPong(bus, 0.27, 0.35, 0.22);
  reverb(bus, { decay: 3.6, preDelay: 0.04, mix: 0.36, damping: 5200, lowCut: 180, seed: 117 });
  return fadeTail(setWidth(bus, 1.25), 0.8);
}

/** A build order done: machine clanks lock into place, then a bright rising cadence. */
function stingerBuild(): Stereo {
  const bus = stereo(5.6);
  const rng = new Rng(121);
  [0, 0.16, 0.32].forEach((at, index) => {
    place(bus, tom(rng, 150 + index * 30), at, 0.45, (index - 1) * 0.4);
    place(bus, boom(rng, 0.6), at, 0.18, 0);
  });
  chordStab(bus, 0.52, [41, 53, 60, 65, 69], 0.1, 122);
  chordStab(bus, 0.78, [43, 55, 62, 67, 71], 0.1, 123);
  const arrive = [36, 48, 55, 60, 64, 67, 72, 76];
  playPart(
    bus,
    arrive.map((midi) => ({ time: 1.04, length: 3, midi, velocity: 0.9 })),
    padVoice,
    0.12,
    0,
    124
  );
  chordStab(bus, 1.04, arrive, 0.11, 125);
  bellCascade(bus, 1.04, [72, 79, 84, 88, 91, 96], 0.06, 0.13, 126);
  place(bus, boom(rng, 2.6), 1.04, 0.5, 0);
  place(bus, crash(rng, 3), 1.04, 0.16, 0);
  reverb(bus, { decay: 3, preDelay: 0.03, mix: 0.3, damping: 5000, lowCut: 180, seed: 127 });
  return fadeTail(setWidth(bus, 1.2), 0.8);
}

/** The three in-game layers render together so they normalize as one mix. */
export function renderScoreLayers(): { cruise: Stereo; work: Stereo; threat: Stereo } {
  const layers = { cruise: scoreCruise(), work: scoreWork(), threat: scoreThreat() };
  if (Math.abs(layers.cruise.left.length / 48000 - SCORE_LOOP_SECONDS) > 0.001) {
    throw new Error('Score layer length drifted from SCORE_LOOP_SECONDS');
  }
  return layers;
}

export const TITLE_RECIPE = title;
export const STINGER_RECIPES = {
  'stinger-delivery': stingerDelivery,
  'stinger-milestone': stingerMilestone,
  'stinger-death': stingerDeath,
  'stinger-discovery': stingerDiscovery,
  'stinger-build': stingerBuild,
} as const;
