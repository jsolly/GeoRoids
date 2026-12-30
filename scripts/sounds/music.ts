/**
 * The title theme and the stingers.
 *
 * One tune runs through both: the theme (`theme` in `harmony.ts`), E-A-G-E-D-E in A minor. The title's hook
 * is the theme whole and a three-note answer, every section of the score (`score.ts`) sings it its own way, and a
 * delivery is paid with it.
 *
 * Chord-aware stingers (rock breaks, deliveries, discoveries) render once per
 * chord of `STINGER_CHORDS`; the runtime plays the one nearest the chord that
 * is sounding, shifted onto it, so an accent is always a payoff inside the music.
 */
import { CHORD_ROOTS, SCORE_BPM, STINGER_CHORDS } from '../../src/audio/scoreSheet';
import {
  LAUNCH_HUSH_SECONDS,
  LAUNCH_SWELL_SECONDS,
  TITLE_BARS,
  TITLE_BPM,
} from '../../src/audio/soundBank';
import { clap, crash, kick, snare, tom } from './drums';
import {
  eq,
  fadeTail,
  filter,
  fm,
  midiHz,
  mixStereo,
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
  supersaw,
  surround,
  widen,
} from './dsp';
import { CHORDS, type Chord, type Grid, grid, type Phrase, stepsWhere, theme } from './harmony';
import {
  bassVoice,
  bellVoice,
  boom,
  brassVoice,
  foldLoop,
  glassPluck,
  hits,
  hookVoice,
  type Note,
  padVoice,
  playPart,
  pump,
  riser,
  stabVoice,
  subVoice,
} from './instruments';

type StingerChord = (typeof STINGER_CHORDS)[number];

/** The title's harmony, a chord every two bars. */
const TITLE_PROGRESSION = ['Am', 'F', 'C', 'G', 'Am', 'F', 'Dm', 'G'] as const;
const TITLE_BARS_PER_CHORD = 2;

function chordAt(bar: number): Chord {
  const slot = Math.floor(bar / TITLE_BARS_PER_CHORD) % TITLE_PROGRESSION.length;
  return CHORDS[TITLE_PROGRESSION[slot] ?? 'Am'];
}

// ---------------------------------------------------------------------------
// The hook: [step within two bars, length in steps, MIDI], one phrase per chord slot
// ---------------------------------------------------------------------------

const RHYTHM = [0, 3, 6, 8, 12, 14, 16, 19, 22] as const;
const LENGTHS = [3, 3, 2, 4, 2, 2, 3, 3, 6] as const;

function phrase(pitches: readonly number[]): Phrase {
  return RHYTHM.map((step, index) => [step, LENGTHS[index] ?? 2, pitches[index] ?? 76] as const);
}

/** The theme on each chord in turn, each with an answer of its own; twice the band leaves it to climb over the top. */
const HOOK: readonly Phrase[] = [
  phrase([76, 81, 79, 76, 74, 76, 72, 74, 76]), // Am
  phrase([77, 81, 79, 77, 76, 77, 76, 72, 69]), // F
  phrase([79, 84, 83, 79, 77, 79, 76, 74, 76]), // C
  phrase([74, 79, 77, 74, 72, 74, 71, 74, 79]), // G
  phrase([76, 81, 79, 76, 74, 76, 81, 83, 84]), // Am, answered an octave up
  phrase([84, 81, 79, 77, 79, 81, 79, 77, 76]), // F
  phrase([81, 86, 84, 81, 79, 81, 77, 76, 77]), // Dm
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
  for (let bar = 0; bar < g.bars; bar += TITLE_BARS_PER_CHORD) {
    for (const midi of chordAt(bar).tones) {
      notes.push({
        time: bar * g.bar,
        length: TITLE_BARS_PER_CHORD * g.bar - 0.08,
        midi,
        velocity: 0.5,
      });
    }
  }
  return notes;
}

function subPart(g: Grid): Note[] {
  const notes: Note[] = [];
  for (let bar = 0; bar < g.bars; bar += TITLE_BARS_PER_CHORD) {
    notes.push({
      time: bar * g.bar,
      length: TITLE_BARS_PER_CHORD * g.bar - 0.15,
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
const titleFull = (bar: number) => bar < 2 || (bar >= 4 && bar < 14) || (bar >= 20 && bar < 30);
/** Bars in which only a half-time kick keeps time under the bells or the second tune. */
const titleHalfTime = (bar: number) => (bar >= 2 && bar < 4) || (bar >= 17 && bar < 20);
/** Bars whose last beat is a tom fill into the next section. */
const titleFill = (bar: number) => bar === 3 || bar === 13 || bar === 19 || bar === 29;

function title(): Stereo {
  const g = grid(TITLE_BPM, TITLE_BARS);
  const bus = stereo(g.loop + 6);
  // Bars 0-1 open on the hook itself, sung in octaves by the lead over the kit, the
  // bass and brass stabs, so the first two seconds are the game's name in music;
  // bars 2-3 pull back to the bells and climb to the full band at bar 4.
  // The title has no hat grid: its time is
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
  playPart(groove, bassPart(g, 0, 14), bassVoice, 0.4, 0, 66);
  playPart(groove, bassPart(g, 20, 30), bassVoice, 0.4, 0, 94);
  const arp = arpPart(g, 2, [0, 2, 4, 2, 1, 3, 4, 3], 12).filter(({ time }) => {
    const bar = Math.floor(time / g.bar + 1e-6);
    return bar < 30 && bar !== 14 && bar !== 15;
  });
  playPart(groove, arp, glassPluck, 0.1, 0.2, 67);
  pump(groove, g.beat, 0.4, g.loop + 6);
  mixStereo(bus, groove, 0, 1);
  // Bars 4-13: the lead sings the hook over the full kit; 14-15 break down.
  // Bars 16-19: the second tune over a half-time kick. Bars 20-29: the hook
  // returns from its middle, doubled in octaves with off-beat stabs; 30-31
  // break down to bells and lead back into the opening.
  const lead = stereo(g.loop + 6);
  playPart(lead, hookNotes(g, 0, 0, 1, 0, 1), hookVoice, 0.56, 0, 99);
  playPart(lead, hookNotes(g, 0, 0, 1, -12, 0.8), hookVoice, 0.3, -0.2, 100);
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
  for (const bar of [0, 1, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29]) {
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
  hits(bus, g.step, [0], (rng) => crash(rng, 3), 0.26, 0, 90);
  hits(bus, g.step, [0], (rng) => boom(rng, 2.4), 0.5, 0, 91);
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

/** The kit's three ways over a phrase's last beat: [step in it, how hard], in halves of a step for the rolls. */
const FILL_TOMS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // Four toms falling.
  [
    [0, 215],
    [1, 180],
    [2, 150],
    [3, 122],
  ],
  // The motif's three-three-two, on two drums.
  [
    [0, 122],
    [1.5, 122],
    [3, 180],
  ],
  // One late double hit under a longer snare roll.
  [
    [2, 98],
    [3, 98],
  ],
];
const FILL_SNARES: ReadonlyArray<readonly number[]> = [
  [2, 3, 3.5],
  [0.75, 2.25, 3.5],
  [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
];

/** A beat of drums between two phrases, or the band's way back in after it drops out, with a crash and a kick on the downbeat it lands on. */
function scoreFill(variant: number): Stereo {
  const g = SCORE_GRID;
  const seed = 181 + variant * 10;
  const bus = stereo(g.beat + 2.2);
  const rng = new Rng(seed);
  for (const [at, pitch] of FILL_TOMS[variant - 1] ?? []) {
    place(bus, tom(rng, pitch), at * g.step, 0.5 + 0.1 * at, 0);
  }
  for (const at of FILL_SNARES[variant - 1] ?? []) {
    place(bus, snare(rng, true), at * g.step, 0.18 + 0.07 * at, 0);
  }
  mixStereo(bus, widen(riser(rng, g.beat), 1, seed + 1), 0, 0.3);
  place(bus, kick(rng, 1), g.beat, 0.5, 0);
  mixStereo(bus, widen(crash(rng, 2), 1, seed + 2), g.beat, 0.4);
  reverb(bus, {
    decay: 1.4,
    preDelay: 0.01,
    mix: 0.16,
    damping: 6000,
    lowCut: 220,
    seed: seed + 3,
  });
  return fadeTail(bus, 0.4);
}

/** What danger comes in on: a kick and two low toms under a wide crash. */
function scoreSlam(): Stereo {
  const bus = stereo(2.2);
  const rng = new Rng(190);
  place(bus, kick(rng, 1.3), 0, 0.7, 0);
  place(bus, tom(rng, 98), 0, 0.6, 0);
  place(bus, tom(rng, 131), 0.012, 0.4, 0);
  mixStereo(bus, widen(crash(rng, 2), 1, 191), 0, 0.42);
  reverb(bus, { decay: 1.6, preDelay: 0.01, mix: 0.18, damping: 6000, lowCut: 220, seed: 192 });
  return fadeTail(setWidth(bus, 1.2), 0.5);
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

/**
 * The first tap on the title: the whole band lands on the theme's first chord, brass over a
 * boom, and the ring of it lies under the hook the theme opens with.
 */
function titleHit(): Stereo {
  const bus = stereo(4.2);
  const rng = new Rng(231);
  const chord = [33, 45, 52, 57, 64, 69].map((midi) => ({
    time: 0,
    length: 1.4,
    midi,
    velocity: 1,
  }));
  playPart(bus, chord, brassVoice, 0.15, 0, 232);
  playPart(bus, chord.slice(2), padVoice, 0.12, 0, 233);
  playPart(bus, [{ time: 0, length: 1.8, midi: 33, velocity: 1 }], subVoice, 0.5, 0, 234);
  place(bus, boom(rng, 2.8), 0, 0.8, 0);
  place(bus, kick(rng, 1.3), 0, 0.6, 0);
  mixStereo(bus, widen(crash(rng, 3.2), 1, 235), 0, 0.4);
  bellRun(bus, 0, [93, 88, 81], 0.06, 0.12, 236);
  reverb(bus, { decay: 3.2, preDelay: 0.03, mix: 0.34, damping: 5200, lowCut: 180, seed: 238 });
  return fadeTail(bus, 1);
}

/** A rock break answered by the band: low stab, timpani boom, crash and a bell flick, in key. */
function stingerBreak(chordName: StingerChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 300 + STINGER_CHORDS.indexOf(chordName) * 10;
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
 * A delivery is the payoff, so it plays like a fanfare rather than a ping: a
 * full brass chord across three octaves on the beat with a boom, a crash and
 * the root in the bass, the game's motif sung over it with stabs on its
 * off-beats, a run up the chord and a high bell and shimmer on beat four.
 */
function stingerDelivery(chordName: StingerChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 400 + STINGER_CHORDS.indexOf(chordName) * 10;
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
  // The theme over it, in the chord that is sounding, its landing thrown up to the top instead.
  const tonic = 67 + CHORD_ROOTS[chordName].root;
  const opening = theme(chordName, tonic, { notes: [0, 4] });
  const motif = [...opening, [12, 8, tonic + 12] as const].map(([step, length, midi]) => ({
    time: step * g.step,
    length: length * g.step * 0.95,
    midi,
    velocity: 1,
  }));
  playPart(bus, motif, hookVoice, 0.26, 0, seed + 11);
  playPart(
    bus,
    motif.map((note) => ({ ...note, midi: note.midi + 12 })),
    bellVoice,
    0.14,
    0.2,
    seed + 12
  );
  for (const at of [g.step * 3, g.step * 6]) {
    chordStab(
      bus,
      at,
      chord.bright.slice(2).map((m) => m + 12),
      0.07,
      seed + 6
    );
    place(bus, tom(rng, midiHz(chord.bass + 31)), at, 0.3, 0.25);
  }
  const run = chord.bright.slice(1).map((midi, k) => ({
    time: g.beat * 2 + k * g.step,
    length: g.step * 0.9,
    midi: midi < 72 ? midi + 12 : midi,
    velocity: 0.9,
  }));
  playPart(bus, run, glassPluck, 0.1, 0.1, seed + 7);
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
function stingerSmash(chordName: StingerChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 700 + STINGER_CHORDS.indexOf(chordName) * 10;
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

/**
 * The hull is hit: low brass bark the root with a tritone over it and bend a
 * whole tone down, and a tom falls under them. It is the one accent in the
 * score that leaves the key, so it never reads as a reward.
 */
function stingerHurt(chordName: StingerChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 800 + STINGER_CHORDS.indexOf(chordName) * 10;
  const bus = stereo(2.2);
  const rng = new Rng(seed);
  const root = chord.bass + 24;
  for (const [k, interval] of [0, 6, 13].entries()) {
    const hz = midiHz(root + interval);
    const bend = (t: number) => hz * 2 ** ((-2 * Math.min(1, Math.max(0, t - 0.12) / 0.5)) / 12);
    const brass = supersaw(1.1, bend, 5, 16, rng);
    filter(brass, 'lowpass', (t) => 500 + 3600 * Math.min(1, t / 0.05) * Math.exp(-t / 0.3), 1.6);
    saturate(brass, 2.4);
    shape(brass, (t) => Math.min(1, t / 0.008) * Math.exp(-t / 0.34));
    place(bus, brass, 0, 0.42 - 0.08 * k, (k - 1) * 0.4);
  }
  for (const [k, pitch] of [128, 96].entries()) {
    place(bus, tom(rng, pitch), k * SCORE_GRID.step * 2, 0.6, 0.2 - 0.4 * k);
  }
  reverb(bus, {
    decay: 1.6,
    preDelay: 0.015,
    mix: 0.22,
    damping: 4200,
    lowCut: 200,
    seed: seed + 3,
  });
  return fadeTail(setWidth(bus, 1.15), 0.4);
}

/**
 * The ship is gone and so is the band: its last chord runs down like a tape
 * losing power, an octave and a half in two seconds, into one low toll and air.
 */
function stingerDeath(): Stereo {
  const bus = stereo(5);
  const rng = new Rng(101);
  const run = (hz: number) => (t: number) => hz * 2 ** ((-18 * Math.min(1, t / 2.1) ** 1.7) / 12);
  for (const [k, midi] of [45, 52, 57, 60, 64].entries()) {
    const chord = supersaw(2.5, run(midiHz(midi)), 5, 14, rng);
    filter(chord, 'lowpass', (t) => 3400 * Math.exp(-t / 0.7) + 180, 1.1);
    shape(chord, (t) => Math.min(1, t / 0.01) * Math.max(0, 1 - t / 2.4) ** 1.2);
    mixStereo(bus, widen(chord, 0.6, 102 + midi), 0, 0.3 - 0.035 * k);
  }
  const toll = fm(3, 55, 1.41, (t) => 2.4 * Math.exp(-t / 0.5));
  shape(toll, strike(0.004, 0.9));
  place(bus, toll, 1.9, 0.17, 0);
  const wash = noise(3.4, rng, 'pink');
  filter(wash, 'lowpass', (t) => 3000 * Math.exp(-t / 0.6) + 150, 0.7);
  shape(wash, strike(0.05, 0.9));
  mixStereo(bus, widen(wash, 1, 103), 0, 0.12);
  reverb(bus, { decay: 2.8, preDelay: 0.03, mix: 0.3, damping: 3800, lowCut: 160, seed: 104 });
  return fadeTail(setWidth(bus, 1.15), 0.6);
}

/** A find (derelicts, signals, new ground): a hushed shimmer opening onto the chord in play. */
function stingerDiscovery(chordName: StingerChord): Stereo {
  const chord = CHORDS[chordName];
  const seed = 500 + STINGER_CHORDS.indexOf(chordName) * 10;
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

/** Chord-aware stingers render one variant per chord, in `STINGER_CHORDS` order. */
const perChord =
  (render: (chord: StingerChord) => Stereo) =>
  (variant: number): Stereo => {
    const chord = STINGER_CHORDS[variant - 1];
    if (!chord) {
      throw new Error(`No score chord for stinger variant ${variant}`);
    }
    return render(chord);
  };

export const TITLE_RECIPE = title;
export const STINGER_RECIPES = {
  'title-hit': () => titleHit(),
  'score-fill': scoreFill,
  'score-slam': () => scoreSlam(),
  'stinger-launch': () => stingerLaunch(),
  'stinger-break': perChord(stingerBreak),
  'stinger-delivery': perChord(stingerDelivery),
  'stinger-smash': perChord(stingerSmash),
  'stinger-milestone': () => stingerMilestone(),
  'stinger-hurt': perChord(stingerHurt),
  'stinger-death': () => stingerDeath(),
  'stinger-discovery': perChord(stingerDiscovery),
  'stinger-build': () => stingerBuild(),
} as const satisfies Record<string, (variant: number) => Stereo>;
