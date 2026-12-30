/**
 * Synth voices and arrangement helpers for the score and stingers; the drums are in `drums.ts`.
 */
import {
  envelope,
  filter,
  fm,
  type Mono,
  midiHz,
  modes,
  noise,
  oscillator,
  place,
  Rng,
  SAMPLE_RATE,
  type Stereo,
  samples,
  saturate,
  shape,
  strike,
  sum,
  supersaw,
} from './dsp';

export interface Note {
  /** Start, seconds. */
  time: number;
  /** Held length, seconds. */
  length: number;
  midi: number;
  velocity: number;
}

type Voice = (note: Note, rng: Rng) => Mono;

/** Render a part of notes into a stereo bus; tails may run past the loop end for folding. */
export function playPart(
  bus: Stereo,
  notes: readonly Note[],
  voice: Voice,
  gain: number,
  pan: number,
  seed: number,
  haasMs = 0
): void {
  const rng = new Rng(seed);
  for (const note of notes) {
    const rendered = voice(note, rng);
    place(bus, rendered, note.time, gain * note.velocity, pan, haasMs);
  }
}

export const padVoice: Voice = (note, rng) => {
  const release = 1.6;
  const seconds = note.length + release;
  const hz = midiHz(note.midi);
  const body = supersaw(seconds, hz, 5, 14, rng);
  const air = oscillator(seconds, hz * 2.003, 'triangle', rng.next());
  const out = sum(seconds, [
    [body, 0.7],
    [air, 0.18],
  ]);
  filter(
    out,
    'lowpass',
    (t) => 900 + 1300 * Math.min(1, t / 1.2) * Math.exp(-Math.max(0, t - note.length) * 1.5),
    0.9
  );
  return shape(
    out,
    envelope(
      [
        [0, 0],
        [0.55, 1],
        [note.length, 0.85],
        [seconds, 0],
      ],
      1.6
    )
  );
};

export const bellVoice: Voice = (note, rng) => {
  const seconds = Math.max(0.8, note.length) + 1.4;
  const hz = midiHz(note.midi);
  const tone = fm(seconds, hz, 3.5, (t) => 2.6 * Math.exp(-t * 5) + 0.25);
  const shimmer = modes(seconds, [{ frequency: hz * 4.01, gain: 0.18, decay: 0.35 }], rng);
  const out = sum(seconds, [
    [tone, 0.8],
    [shimmer, 1],
  ]);
  return shape(out, strike(0.003, 0.55));
};

export const bassVoice: Voice = (note, rng) => {
  const seconds = note.length + 0.12;
  const hz = midiHz(note.midi);
  const saw = oscillator(seconds, hz, 'saw', rng.next());
  const sub = oscillator(seconds, hz / 2, 'sine', 0);
  // Its harmonics stay open to 400 Hz and over, so the line is still a line on a phone.
  filter(saw, 'lowpass', (t) => 430 + 1100 * Math.exp(-t / 0.09), 1.1);
  const out = sum(seconds, [
    [saw, 0.75],
    [sub, 0.55],
  ]);
  saturate(out, 1.6);
  return shape(
    out,
    envelope([
      [0, 0],
      [0.004, 1],
      [note.length, 0.75],
      [seconds, 0],
    ])
  );
};

export const subVoice: Voice = (note) => {
  const seconds = note.length + 0.6;
  const out = oscillator(seconds, midiHz(note.midi), 'sine', 0);
  return shape(
    out,
    envelope([
      [0, 0],
      [0.3, 1],
      [note.length, 0.9],
      [seconds, 0],
    ])
  );
};

/** The floor under a walking bass: one low sine that speaks at once and is held, driven just enough for a small speaker to hear its octave. */
export const floorVoice: Voice = (note) => {
  const seconds = note.length + 0.14;
  const hz = midiHz(note.midi);
  const out = oscillator(seconds, (t) => hz * (1 + 0.5 * Math.exp(-t / 0.012)), 'sine', 0);
  saturate(out, 1.5);
  return shape(
    out,
    envelope([
      [0, 0],
      [0.008, 1],
      [note.length, 0.8],
      [seconds, 0],
    ])
  );
};

export const stabVoice: Voice = (note, rng) => {
  const seconds = note.length + 0.9;
  const hz = midiHz(note.midi);
  const body = supersaw(seconds, hz, 7, 22, rng);
  filter(body, 'lowpass', (t) => 700 + 5200 * Math.exp(-t / 0.12), 0.9);
  saturate(body, 1.4);
  return shape(body, strike(0.004, 0.4));
};

// ---------------------------------------------------------------------------
// The band: the voices the title, the score and the stingers share
// ---------------------------------------------------------------------------

/** Bright singing lead: detuned saws, a square an octave down, a breath on the attack. */
export function hookVoice(note: Note, rng: Rng): Mono {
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
export function glassPluck(note: Note, rng: Rng): Mono {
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

/** The cruise's lead: a round, breathy horn, dark enough to sit behind a laser and warm enough to sing. */
export function hornVoice(note: Note, rng: Rng): Mono {
  const seconds = note.length + 0.5;
  const hz = midiHz(note.midi - 12);
  const settle = (t: number) => Math.min(1, Math.max(0, (t - 0.25) / 0.3));
  const pitch = (t: number) =>
    hz * (1 - 0.018 * Math.exp(-t / 0.03) + 0.005 * Math.sin(2 * Math.PI * 4.8 * t) * settle(t));
  const out = sum(seconds, [
    [supersaw(seconds, pitch, 3, 8, rng), 0.5],
    [oscillator(seconds, pitch, 'triangle', rng.next()), 0.5],
    [oscillator(seconds, (t) => 2 * pitch(t), 'triangle', rng.next()), 0.3],
  ]);
  filter(out, 'lowpass', (t) => 900 + 2600 * Math.min(1, t / 0.07) * Math.exp(-t / 0.9), 1);
  return shape(out, (t) =>
    t < note.length
      ? Math.min(1, t / 0.03) * (1 - 0.25 * Math.min(1, t / 0.9))
      : Math.max(0, 0.75 * (1 - (t - note.length) / 0.5))
  );
}

/** A round fretless bass: a sine over its own sub octave, with a felt pluck and no buzz. */
export function feltBass(note: Note, rng: Rng): Mono {
  const seconds = note.length + 0.2;
  const hz = midiHz(note.midi);
  const glide = (t: number) => hz * (1 - 0.03 * Math.exp(-t / 0.025));
  const reed = oscillator(seconds, glide, 'saw', rng.next());
  filter(reed, 'lowpass', (t) => 460 + 900 * note.velocity * Math.exp(-t / 0.07), 1.2);
  const out = sum(seconds, [
    [oscillator(seconds, glide, 'sine', 0), 0.65],
    [oscillator(seconds, (t) => glide(t) / 2, 'sine', 0), 0.52],
    [reed, 0.8],
  ]);
  saturate(out, 1.7);
  return shape(out, (t) =>
    t < note.length
      ? Math.min(1, t / 0.006) * (0.55 + 0.45 * Math.exp(-t / 0.25))
      : Math.max(0, 0.55 * (1 - (t - note.length) / 0.2))
  );
}

/** The flight run's pluck: a saw and a hollow square whose filter snaps shut, wider open the harder it is struck. */
export function runVoice(note: Note, rng: Rng): Mono {
  const seconds = 0.3;
  const hz = midiHz(note.midi);
  const out = sum(seconds, [
    [supersaw(seconds, hz, 3, 7, rng), 0.6],
    [oscillator(seconds, hz * 0.999, 'square', rng.next()), 0.25],
    [fm(seconds, hz, 3, (t) => 1.6 * Math.exp(-t / 0.02)), 0.3],
  ]);
  filter(out, 'lowpass', (t) => 700 + 6800 * note.velocity ** 2 * Math.exp(-t / 0.045), 1.7);
  filter(out, 'highpass', 260, 0.7);
  return shape(out, strike(0.001, 0.075));
}

/** The driving ostinato: a saw whose filter snaps shut on every eighth, with nothing under 120 Hz. */
export function driveVoice(note: Note, rng: Rng): Mono {
  const seconds = note.length + 0.1;
  const hz = midiHz(note.midi);
  const saw = supersaw(seconds, hz, 3, 9, rng);
  filter(saw, 'lowpass', (t) => 420 + 2600 * note.velocity * Math.exp(-t / 0.06), 1.8);
  filter(saw, 'highpass', 120, 0.7);
  saturate(saw, 1.8);
  return shape(saw, (t) => Math.min(1, t / 0.003) * Math.exp(-t / 0.16));
}

/**
 * A brass section voice for the payoff: a detuned saw stack whose filter
 * blooms open over the first 80 ms (the "bwah" of a horn section), with a
 * square an octave down for chest and a breathy attack.
 */
export function brassVoice(note: Note, rng: Rng): Mono {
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

// ---------------------------------------------------------------------------
// Swells and drops
// ---------------------------------------------------------------------------

/** Noise swell rising into a downbeat. */
export function riser(rng: Rng, seconds: number): Mono {
  const out = noise(seconds, rng, 'pink');
  filter(out, 'bandpass', (t) => 400 * (12000 / 400) ** (t / seconds), 2.2);
  return shape(out, (t) => (t / seconds) ** 2.2);
}

/** Low cinematic hit: sub drop plus a body thump. */
export function boom(rng: Rng, seconds = 2.2): Mono {
  const sub = oscillator(seconds, (t) => 32 + 50 * Math.exp(-t / 0.12), 'sine', 0.25);
  shape(sub, (t) => Math.exp(-t / 0.7));
  const thump = noise(seconds, rng, 'brown');
  filter(thump, 'lowpass', 220, 0.8);
  shape(thump, strike(0.002, 0.4));
  return saturate(
    sum(seconds, [
      [sub, 1],
      [thump, 0.8],
    ]),
    1.4
  );
}

// ---------------------------------------------------------------------------
// Arrangement helpers
// ---------------------------------------------------------------------------

/** One drum or one-shot hit per step: steps count sixteenth notes from zero. */
export function hits(
  bus: Stereo,
  stepSeconds: number,
  steps: readonly number[],
  make: (rng: Rng, step: number) => Mono,
  gain: number | ((step: number) => number),
  pan: number,
  seed: number
): void {
  const rng = new Rng(seed);
  for (const step of steps) {
    const sound = make(rng, step);
    place(bus, sound, step * stepSeconds, typeof gain === 'number' ? gain : gain(step), pan);
  }
}

/** Ducking envelope that pumps the bus on every beat like a side-chained kick. */
export function pump(bus: Stereo, beatSeconds: number, depth: number, loopSeconds: number): Stereo {
  for (let index = 0; index < bus.left.length; index++) {
    const t = (index / SAMPLE_RATE) % loopSeconds;
    const phase = (t % beatSeconds) / beatSeconds;
    const gain = 1 - depth * Math.exp(-phase * 9);
    bus.left[index] = (bus.left[index] ?? 0) * gain;
    bus.right[index] = (bus.right[index] ?? 0) * gain;
  }
  return bus;
}

/**
 * Duck the bus at each of `times` (s, within the loop) and let it swell back
 * with time constant `release`, so it breathes round a written kick pattern
 * rather than a metronome.
 */
export function pumpAt(
  bus: Stereo,
  times: readonly number[],
  depth: number,
  release: number,
  loopSeconds: number
): Stereo {
  const sorted = [...times].sort((a, b) => a - b);
  const last = sorted.at(-1);
  if (last === undefined) {
    return bus;
  }
  for (let index = 0; index < bus.left.length; index++) {
    const t = (index / SAMPLE_RATE) % loopSeconds;
    const hit = sorted.findLast((time) => time <= t) ?? last - loopSeconds;
    const gain = 1 - depth * Math.exp(-(t - hit) / release);
    bus.left[index] = (bus.left[index] ?? 0) * gain;
    bus.right[index] = (bus.right[index] ?? 0) * gain;
  }
  return bus;
}

/** Wrap everything past the loop end back onto its start, then trim. */
export function foldLoop(bus: Stereo, loopSeconds: number): Stereo {
  const length = samples(loopSeconds);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  for (let index = 0; index < bus.left.length; index++) {
    const target = index % length;
    left[target] = (left[target] ?? 0) + (bus.left[index] ?? 0);
    right[target] = (right[target] ?? 0) + (bus.right[index] ?? 0);
  }
  return { left, right };
}

/** Crossfade a rendered tail into the head so noisy textures loop without a seam. */
export function crossfadeLoop(bus: Stereo, loopSeconds: number): Stereo {
  const length = samples(loopSeconds);
  const fade = bus.left.length - length;
  const left = bus.left.slice(0, length);
  const right = bus.right.slice(0, length);
  for (let k = 0; k < fade && k < length; k++) {
    const x = k / fade;
    const fadeIn = Math.sin((x * Math.PI) / 2);
    const fadeOut = Math.cos((x * Math.PI) / 2);
    left[k] = (left[k] ?? 0) * fadeIn + (bus.left[length + k] ?? 0) * fadeOut;
    right[k] = (right[k] ?? 0) * fadeIn + (bus.right[length + k] ?? 0) * fadeOut;
  }
  return { left, right };
}
