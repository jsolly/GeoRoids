/**
 * Synth voices, drums and arrangement helpers for the score and stingers.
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

export const pluckVoice: Voice = (note, rng) => {
  const seconds = 0.7;
  const hz = midiHz(note.midi);
  const saw = oscillator(seconds, hz, 'saw', rng.next());
  const square = oscillator(seconds, hz * 1.002, 'square', rng.next());
  const out = sum(seconds, [
    [saw, 0.55],
    [square, 0.3],
  ]);
  filter(out, 'lowpass', (t) => 500 + 5200 * Math.exp(-t / 0.07), 1.4);
  return shape(out, strike(0.002, 0.18));
};

export const bassVoice: Voice = (note, rng) => {
  const seconds = note.length + 0.12;
  const hz = midiHz(note.midi);
  const saw = oscillator(seconds, hz, 'saw', rng.next());
  const sub = oscillator(seconds, hz / 2, 'sine', 0);
  filter(saw, 'lowpass', (t) => 240 + 900 * Math.exp(-t / 0.09), 1.1);
  const out = sum(seconds, [
    [saw, 0.6],
    [sub, 0.75],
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

export const growlBassVoice: Voice = (note, rng) => {
  const seconds = note.length + 0.08;
  const hz = midiHz(note.midi);
  const saw = supersaw(seconds, hz, 3, 9, rng);
  const sub = oscillator(seconds, hz / 2, 'sine', 0);
  filter(saw, 'lowpass', (t) => 300 + 1800 * Math.exp(-t / 0.06), 2.2);
  saturate(saw, 3);
  const out = sum(seconds, [
    [saw, 0.5],
    [sub, 0.8],
  ]);
  return shape(
    out,
    envelope([
      [0, 0],
      [0.003, 1],
      [note.length, 0.6],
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

export const leadVoice: Voice = (note, rng) => {
  const seconds = note.length + 0.5;
  const hz = midiHz(note.midi);
  const vibrato = (t: number) =>
    hz * (1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, Math.max(0, (t - 0.25) / 0.3)));
  const body = supersaw(seconds, vibrato, 3, 8, rng);
  const square = oscillator(seconds, vibrato, 'square', rng.next());
  const out = sum(seconds, [
    [body, 0.6],
    [square, 0.22],
  ]);
  filter(out, 'lowpass', (t) => 1400 + 2600 * Math.exp(-t / 0.4), 1);
  return shape(
    out,
    envelope(
      [
        [0, 0],
        [0.03, 1],
        [note.length, 0.8],
        [seconds, 0],
      ],
      1.3
    )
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
// Drums
// ---------------------------------------------------------------------------

export function kick(rng: Rng, weight = 1): Mono {
  const seconds = 0.55;
  const body = oscillator(seconds, (t) => 46 + 130 * Math.exp(-t / 0.035), 'sine', 0.25);
  shape(body, (t) => Math.exp(-t / (0.22 * weight)));
  saturate(body, 1.8);
  const click = noise(seconds, rng);
  filter(click, 'bandpass', 3500, 0.8);
  shape(click, strike(0.0005, 0.006));
  return sum(seconds, [
    [body, 0.95],
    [click, 0.35],
  ]);
}

export function snare(rng: Rng, tight = false): Mono {
  const seconds = 0.45;
  const rattle = noise(seconds, rng);
  filter(rattle, 'highpass', 900, 0.7);
  filter(rattle, 'peak', 4200, 1, 5);
  shape(rattle, strike(0.001, tight ? 0.07 : 0.13));
  const tone = oscillator(seconds, (t) => 175 + 70 * Math.exp(-t / 0.02), 'triangle', 0);
  shape(tone, strike(0.001, 0.06));
  return sum(seconds, [
    [rattle, 0.6],
    [tone, 0.55],
  ]);
}

export function clap(rng: Rng): Mono {
  const seconds = 0.35;
  const out = new Float32Array(samples(seconds));
  for (const offset of [0, 0.011, 0.022, 0.034]) {
    const burst = noise(seconds - offset, rng);
    filter(burst, 'bandpass', 1300, 1.2);
    shape(burst, strike(0.0006, offset === 0.034 ? 0.11 : 0.008));
    const start = samples(offset);
    for (let index = 0; index < burst.length && start + index < out.length; index++) {
      out[start + index] = (out[start + index] ?? 0) + (burst[index] ?? 0);
    }
  }
  return out;
}

export function hat(rng: Rng, open = false): Mono {
  const seconds = open ? 0.4 : 0.09;
  const metal = sum(
    seconds,
    [2.0, 3.0, 4.16, 5.43, 6.79, 8.21].map(
      (ratio) => [oscillator(seconds, 330 * ratio, 'square', rng.next()), 0.25] as const
    )
  );
  const hiss = noise(seconds, rng);
  const out = sum(seconds, [
    [metal, 0.5],
    [hiss, 0.6],
  ]);
  filter(out, 'highpass', 7200, 0.8, 0, 2);
  return shape(out, strike(0.0008, open ? 0.14 : 0.022));
}

export function shaker(rng: Rng): Mono {
  const seconds = 0.12;
  const out = noise(seconds, rng);
  filter(out, 'bandpass', 6500, 1.5);
  return shape(out, (t) => Math.sin(Math.min(1, t / 0.12) * Math.PI) ** 2);
}

export function tom(rng: Rng, pitch: number): Mono {
  const seconds = 0.6;
  const body = oscillator(seconds, (t) => pitch * (1 + 0.6 * Math.exp(-t / 0.03)), 'sine', 0);
  shape(body, (t) => Math.exp(-t / 0.22));
  const skin = noise(seconds, rng);
  filter(skin, 'bandpass', pitch * 3, 1.5);
  shape(skin, strike(0.001, 0.04));
  return saturate(
    sum(seconds, [
      [body, 0.9],
      [skin, 0.3],
    ]),
    1.3
  );
}

export function crash(rng: Rng, seconds = 2.4): Mono {
  const out = noise(seconds, rng);
  filter(out, 'highpass', 3800, 0.6);
  filter(out, 'peak', 9000, 0.8, 4);
  return shape(out, strike(0.002, seconds * 0.3));
}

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
