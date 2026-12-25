/**
 * Deterministic offline DSP for the GeoRoids sound pipeline.
 *
 * Everything here is plain arithmetic over Float32Arrays with a seeded PRNG, so
 * the same recipe renders the same samples on every platform Node runs on.
 */

export const SAMPLE_RATE = 48000;
const SR = SAMPLE_RATE;
const TAU = Math.PI * 2;

export type Mono = Float32Array;
export interface Stereo {
  left: Float32Array;
  right: Float32Array;
}
type Curve = number | ((t: number) => number);

export const samples = (seconds: number): number => Math.max(1, Math.round(seconds * SR));
export const dbToGain = (db: number): number => 10 ** (db / 20);
export const midiHz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

function at(curve: Curve, t: number): number {
  return typeof curve === 'number' ? curve : curve(t);
}

/** mulberry32: tiny, fast and identical everywhere. */
export class Rng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(low: number, high: number): number {
    return low + (high - low) * this.next();
  }
  bipolar(): number {
    return this.next() * 2 - 1;
  }
}

export function stereo(seconds: number): Stereo {
  const length = samples(seconds);
  return { left: new Float32Array(length), right: new Float32Array(length) };
}

/** Piecewise envelope: [time, level] points joined by curved segments. */
export function envelope(
  points: ReadonlyArray<readonly [number, number]>,
  curvature = 1
): (t: number) => number {
  return (t: number) => {
    if (points.length === 0) {
      return 0;
    }
    const first = points[0] as readonly [number, number];
    if (t <= first[0]) {
      return first[1];
    }
    for (let index = 1; index < points.length; index++) {
      const [t1, v1] = points[index] as readonly [number, number];
      const [t0, v0] = points[index - 1] as readonly [number, number];
      if (t <= t1) {
        const span = t1 - t0;
        const x = span > 0 ? (t - t0) / span : 1;
        return v0 + (v1 - v0) * x ** curvature;
      }
    }
    return (points[points.length - 1] as readonly [number, number])[1];
  };
}

/** Fast attack, exponential decay; the workhorse of percussive layers. */
export function strike(attack: number, decay: number): (t: number) => number {
  return (t: number) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));
}

type Wave = 'sine' | 'triangle' | 'saw' | 'square';

function polyBlep(phase: number, increment: number): number {
  if (phase < increment) {
    const x = phase / increment;
    return x + x - x * x - 1;
  }
  if (phase > 1 - increment) {
    const x = (phase - 1) / increment;
    return x * x + x + x + 1;
  }
  return 0;
}

/** Band-limited oscillator with a per-sample frequency curve in Hz. */
export function oscillator(
  seconds: number,
  frequency: Curve,
  wave: Wave = 'sine',
  phase = 0
): Mono {
  const out = new Float32Array(samples(seconds));
  let p = phase - Math.floor(phase);
  let triangleState = 0;
  for (let index = 0; index < out.length; index++) {
    const t = index / SR;
    const increment = Math.min(0.45, Math.max(0, at(frequency, t) / SR));
    let value: number;
    switch (wave) {
      case 'sine':
        value = Math.sin(TAU * p);
        break;
      case 'saw':
        value = 2 * p - 1 - polyBlep(p, increment);
        break;
      case 'square': {
        value = (p < 0.5 ? 1 : -1) + polyBlep(p, increment) - polyBlep((p + 0.5) % 1, increment);
        break;
      }
      case 'triangle': {
        const square =
          (p < 0.5 ? 1 : -1) + polyBlep(p, increment) - polyBlep((p + 0.5) % 1, increment);
        triangleState = increment * 4 * square + (1 - increment * 0.02) * triangleState;
        value = triangleState;
        break;
      }
      default:
        throw new Error(`Unknown oscillator wave: ${wave}`);
    }
    out[index] = value;
    p += increment;
    if (p >= 1) {
      p -= 1;
    }
  }
  return out;
}

/** Several detuned saws, the classic wide synth stack. */
export function supersaw(
  seconds: number,
  frequency: Curve,
  voices: number,
  detuneCents: number,
  rng: Rng
): Mono {
  const out = new Float32Array(samples(seconds));
  for (let voice = 0; voice < voices; voice++) {
    const spread = voices === 1 ? 0 : (voice / (voices - 1)) * 2 - 1;
    const ratio = 2 ** ((spread * detuneCents) / 1200);
    const layer = oscillator(seconds, (t) => at(frequency, t) * ratio, 'saw', rng.next());
    for (let index = 0; index < out.length; index++) {
      out[index] = (out[index] ?? 0) + (layer[index] ?? 0) / Math.sqrt(voices);
    }
  }
  return out;
}

export function noise(
  seconds: number,
  rng: Rng,
  color: 'white' | 'pink' | 'brown' = 'white'
): Mono {
  const out = new Float32Array(samples(seconds));
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let brown = 0;
  for (let index = 0; index < out.length; index++) {
    const white = rng.bipolar();
    if (color === 'white') {
      out[index] = white;
    } else if (color === 'pink') {
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      out[index] = (b0 + b1 + b2 + white * 0.1848) * 0.25;
    } else {
      brown = (brown + white * 0.02) / 1.02;
      out[index] = brown * 3.5;
    }
  }
  return out;
}

/** Sparse random clicks: gravel, crackle and debris texture. */
export function crackle(seconds: number, density: number, rng: Rng): Mono {
  const out = new Float32Array(samples(seconds));
  for (let index = 0; index < out.length; index++) {
    if (rng.next() < density / SR) {
      const amplitude = rng.range(0.3, 1) * (rng.next() < 0.5 ? -1 : 1);
      const length = Math.floor(rng.range(8, 90));
      for (let k = 0; k < length && index + k < out.length; k++) {
        out[index + k] =
          (out[index + k] ?? 0) + amplitude * Math.exp(-k / (length * 0.25)) * rng.bipolar();
      }
    }
  }
  return out;
}

type FilterType = 'lowpass' | 'highpass' | 'bandpass' | 'peak' | 'lowshelf' | 'highshelf' | 'notch';

/** RBJ cookbook biquad with direct form I state. */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  set(type: FilterType, frequency: number, q: number, gainDb = 0): void {
    const f = Math.min(SR * 0.49, Math.max(10, frequency));
    const w = (TAU * f) / SR;
    const cos = Math.cos(w);
    const sin = Math.sin(w);
    const alpha = sin / (2 * Math.max(0.05, q));
    const a = 10 ** (gainDb / 40);
    let b0: number;
    let b1: number;
    let b2: number;
    let a0: number;
    let a1: number;
    let a2: number;
    switch (type) {
      case 'lowpass':
        b0 = (1 - cos) / 2;
        b1 = 1 - cos;
        b2 = b0;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'highpass':
        b0 = (1 + cos) / 2;
        b1 = -(1 + cos);
        b2 = b0;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'bandpass':
        b0 = alpha;
        b1 = 0;
        b2 = -alpha;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'notch':
        b0 = 1;
        b1 = -2 * cos;
        b2 = 1;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'peak':
        b0 = 1 + alpha * a;
        b1 = -2 * cos;
        b2 = 1 - alpha * a;
        a0 = 1 + alpha / a;
        a1 = -2 * cos;
        a2 = 1 - alpha / a;
        break;
      case 'lowshelf': {
        const s = 2 * Math.sqrt(a) * alpha;
        b0 = a * (a + 1 - (a - 1) * cos + s);
        b1 = 2 * a * (a - 1 - (a + 1) * cos);
        b2 = a * (a + 1 - (a - 1) * cos - s);
        a0 = a + 1 + (a - 1) * cos + s;
        a1 = -2 * (a - 1 + (a + 1) * cos);
        a2 = a + 1 + (a - 1) * cos - s;
        break;
      }
      case 'highshelf': {
        const s = 2 * Math.sqrt(a) * alpha;
        b0 = a * (a + 1 + (a - 1) * cos + s);
        b1 = -2 * a * (a - 1 + (a + 1) * cos);
        b2 = a * (a + 1 + (a - 1) * cos - s);
        a0 = a + 1 - (a - 1) * cos + s;
        a1 = 2 * (a - 1 - (a + 1) * cos);
        a2 = a + 1 - (a - 1) * cos - s;
        break;
      }
      default:
        throw new Error(`Unknown filter type: ${type}`);
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  /** Raw coefficients, for the fixed K-weighting stages of the loudness meter. */
  setRaw(b: readonly [number, number, number], a: readonly [number, number]): void {
    [this.b0, this.b1, this.b2] = b;
    [this.a1, this.a2] = a;
  }

  process(x: number): number {
    const y =
      this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Filter a signal in place; a curved cutoff is re-evaluated every 16 samples. */
export function filter(
  signal: Mono,
  type: FilterType,
  frequency: Curve,
  q = Math.SQRT1_2,
  gainDb = 0,
  stages = 1
): Mono {
  const filters = Array.from({ length: stages }, () => new Biquad());
  for (let index = 0; index < signal.length; index++) {
    if (index % 16 === 0) {
      const f = at(frequency, index / SR);
      for (const stage of filters) {
        stage.set(type, f, q, gainDb);
      }
    }
    let value = signal[index] ?? 0;
    for (const stage of filters) {
      value = stage.process(value);
    }
    signal[index] = value;
  }
  return signal;
}

/** Multiply by a time curve in place. */
export function shape(signal: Mono, curve: Curve): Mono {
  for (let index = 0; index < signal.length; index++) {
    signal[index] = (signal[index] ?? 0) * at(curve, index / SR);
  }
  return signal;
}

export function saturate(signal: Mono, drive: number): Mono {
  const norm = Math.tanh(drive);
  for (let index = 0; index < signal.length; index++) {
    signal[index] = Math.tanh((signal[index] ?? 0) * drive) / norm;
  }
  return signal;
}

/** Bit-and-rate crush for gritty digital edges. */
export function crush(signal: Mono, bits: number, hold: number): Mono {
  const steps = 2 ** bits;
  let held = 0;
  for (let index = 0; index < signal.length; index++) {
    if (index % hold === 0) {
      held = Math.round((signal[index] ?? 0) * steps) / steps;
    }
    signal[index] = held;
  }
  return signal;
}

/** Two-operator FM voice. */
export function fm(
  seconds: number,
  carrier: Curve,
  ratio: number,
  index: Curve,
  feedback = 0
): Mono {
  const out = new Float32Array(samples(seconds));
  let carrierPhase = 0;
  let modPhase = 0;
  let previous = 0;
  for (let n = 0; n < out.length; n++) {
    const t = n / SR;
    const f = at(carrier, t);
    const mod = Math.sin(TAU * modPhase + feedback * previous);
    previous = mod;
    const value = Math.sin(TAU * carrierPhase + at(index, t) * mod);
    out[n] = value;
    carrierPhase += f / SR;
    modPhase += (f * ratio) / SR;
    carrierPhase -= Math.floor(carrierPhase);
    modPhase -= Math.floor(modPhase);
  }
  return out;
}

interface Mode {
  frequency: number;
  gain: number;
  decay: number;
}

/** Modal synthesis: struck metal, glass and bells as decaying partials. */
export function modes(
  seconds: number,
  partials: readonly Mode[],
  rng: Rng,
  pitchDrift: Curve = 1
): Mono {
  const out = new Float32Array(samples(seconds));
  for (const mode of partials) {
    let phase = rng.next();
    for (let n = 0; n < out.length; n++) {
      const t = n / SR;
      out[n] = (out[n] ?? 0) + Math.sin(TAU * phase) * mode.gain * Math.exp(-t / mode.decay);
      phase += (mode.frequency * at(pitchDrift, t)) / SR;
      phase -= Math.floor(phase);
    }
  }
  return out;
}

/** Karplus-Strong plucked string: cables, harps and twangs. */
export function pluck(
  seconds: number,
  frequency: number,
  damping: number,
  rng: Rng,
  brightness = 0.5
): Mono {
  const out = new Float32Array(samples(seconds));
  const period = Math.max(2, Math.round(SR / frequency));
  const line = new Float32Array(period);
  for (let index = 0; index < period; index++) {
    line[index] = rng.bipolar();
  }
  let pointer = 0;
  let previous = 0;
  for (let n = 0; n < out.length; n++) {
    const current = line[pointer] ?? 0;
    const next = line[(pointer + 1) % period] ?? 0;
    const averaged = (current * (1 - brightness) + next * brightness) * damping;
    const smoothed = averaged * 0.7 + previous * 0.3;
    previous = smoothed;
    line[pointer] = smoothed;
    out[n] = current;
    pointer = (pointer + 1) % period;
  }
  return out;
}

function scale(signal: Mono, gain: number): Mono {
  for (let index = 0; index < signal.length; index++) {
    signal[index] = (signal[index] ?? 0) * gain;
  }
  return signal;
}

/** Sum several mono layers, each with its own gain, into a new buffer. */
export function sum(
  seconds: number,
  layers: ReadonlyArray<readonly [Mono, number, number?]>
): Mono {
  const out = new Float32Array(samples(seconds));
  for (const [layer, gain, offset = 0] of layers) {
    const start = Math.round(offset * SR);
    for (let index = 0; index < layer.length && start + index < out.length; index++) {
      out[start + index] = (out[start + index] ?? 0) + (layer[index] ?? 0) * gain;
    }
  }
  return out;
}

/** Every placed layer ends with a short fade, so a layer cut while ringing never clicks. */
function taperLength(length: number): number {
  return Math.min(480, Math.floor(length / 4));
}

function taper(index: number, from: number, length: number): number {
  return index < from ? 1 : (length - index) / (length - from);
}

/** Equal-power pan a mono layer into a stereo bus at an offset in seconds. */
export function place(
  bus: Stereo,
  layer: Mono,
  offset: number,
  gain: number,
  pan = 0,
  haasMs = 0
): void {
  const start = Math.round(offset * SR);
  const angle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  const leftGain = Math.cos(angle) * gain * Math.SQRT2;
  const rightGain = Math.sin(angle) * gain * Math.SQRT2;
  const delay = Math.round((Math.abs(haasMs) * SR) / 1000);
  const leftDelay = haasMs < 0 ? delay : 0;
  const rightDelay = haasMs > 0 ? delay : 0;
  const taperFrom = layer.length - taperLength(layer.length);
  for (let index = 0; index < layer.length; index++) {
    const value = (layer[index] ?? 0) * taper(index, taperFrom, layer.length);
    const l = start + index + leftDelay;
    const r = start + index + rightDelay;
    if (l >= 0 && l < bus.left.length) {
      bus.left[l] = (bus.left[l] ?? 0) + value * leftGain;
    }
    if (r >= 0 && r < bus.right.length) {
      bus.right[r] = (bus.right[r] ?? 0) + value * rightGain;
    }
  }
}

/** Mix a stereo source into a stereo bus. */
export function mixStereo(bus: Stereo, source: Stereo, offset: number, gain: number): void {
  const start = Math.round(offset * SR);
  const length = source.left.length;
  const taperFrom = length - taperLength(length);
  for (let index = 0; index < length; index++) {
    const target = start + index;
    if (target < 0 || target >= bus.left.length) {
      continue;
    }
    const g = gain * taper(index, taperFrom, length);
    bus.left[target] = (bus.left[target] ?? 0) + (source.left[index] ?? 0) * g;
    bus.right[target] = (bus.right[target] ?? 0) + (source.right[index] ?? 0) * g;
  }
}

/** Decorrelated stereo from one mono layer through short opposing all-pass chains. */
export function widen(layer: Mono, amount: number, seed: number): Stereo {
  const rng = new Rng(seed);
  const chain = (sign: number) => {
    const out = Float32Array.from(layer);
    for (let stage = 0; stage < 4; stage++) {
      const delay = Math.floor(rng.range(37, 211));
      const g = 0.55 * sign;
      const buffer = new Float32Array(delay);
      let pointer = 0;
      for (let index = 0; index < out.length; index++) {
        const delayed = buffer[pointer] ?? 0;
        const input = out[index] ?? 0;
        const v = input + g * delayed;
        out[index] = delayed - g * v;
        buffer[pointer] = v;
        pointer = (pointer + 1) % delay;
      }
    }
    return out;
  };
  const a = chain(1);
  const b = chain(-1);
  const left = new Float32Array(layer.length);
  const right = new Float32Array(layer.length);
  for (let index = 0; index < layer.length; index++) {
    const mid = layer[index] ?? 0;
    left[index] = mid * (1 - amount * 0.5) + (a[index] ?? 0) * amount * 0.5;
    right[index] = mid * (1 - amount * 0.5) + (b[index] ?? 0) * amount * 0.5;
  }
  return { left, right };
}

/** Mid/side width: 0 mono, 1 unchanged, above 1 wider. */
export function setWidth(bus: Stereo, width: number): Stereo {
  for (let index = 0; index < bus.left.length; index++) {
    const l = bus.left[index] ?? 0;
    const r = bus.right[index] ?? 0;
    const mid = (l + r) / 2;
    const side = ((l - r) / 2) * width;
    bus.left[index] = mid + side;
    bus.right[index] = mid - side;
  }
  return bus;
}

/**
 * Spread a bus across the field from `aboveHz` up: its mid is decorrelated
 * into the sides, so even a part written dead centre surrounds the player,
 * while the lows stay mono for small speakers and the sum loses nothing.
 */
export function surround(bus: Stereo, amount: number, seed: number, aboveHz = 220): Stereo {
  const mid = new Float32Array(bus.left.length);
  for (let index = 0; index < mid.length; index++) {
    mid[index] = ((bus.left[index] ?? 0) + (bus.right[index] ?? 0)) / 2;
  }
  filter(mid, 'highpass', aboveHz, 0.7);
  const around = widen(mid, 1, seed);
  for (let index = 0; index < mid.length; index++) {
    const side = (((around.left[index] ?? 0) - (around.right[index] ?? 0)) / 2) * amount;
    bus.left[index] = (bus.left[index] ?? 0) + side;
    bus.right[index] = (bus.right[index] ?? 0) - side;
  }
  return bus;
}

/** Tempo-synced ping-pong echo, mixed into the bus in place. */
export function pingPong(
  bus: Stereo,
  delaySeconds: number,
  feedback: number,
  mix: number,
  damp = 4000
): Stereo {
  const delay = samples(delaySeconds);
  const leftLine = new Float32Array(delay);
  const rightLine = new Float32Array(delay);
  const leftTone = new Biquad();
  const rightTone = new Biquad();
  leftTone.set('lowpass', damp, 0.7);
  rightTone.set('lowpass', damp, 0.7);
  let pointer = 0;
  for (let index = 0; index < bus.left.length; index++) {
    const dl = leftLine[pointer] ?? 0;
    const dr = rightLine[pointer] ?? 0;
    const inMono = ((bus.left[index] ?? 0) + (bus.right[index] ?? 0)) * 0.5;
    leftLine[pointer] = leftTone.process(inMono + dr * feedback);
    rightLine[pointer] = rightTone.process(dl * feedback);
    bus.left[index] = (bus.left[index] ?? 0) + dl * mix;
    bus.right[index] = (bus.right[index] ?? 0) + dr * mix;
    pointer = (pointer + 1) % delay;
  }
  return bus;
}

// ---------------------------------------------------------------------------
// FFT convolution reverb
// ---------------------------------------------------------------------------

function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] ?? 0, re[i] ?? 0];
      [im[i], im[j]] = [im[j] ?? 0, im[i] ?? 0];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / size;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    const half = size >> 1;
    for (let start = 0; start < n; start += size) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const br = (re[b] ?? 0) * cr - (im[b] ?? 0) * ci;
        const bi = (re[b] ?? 0) * ci + (im[b] ?? 0) * cr;
        re[b] = (re[a] ?? 0) - br;
        im[b] = (im[a] ?? 0) - bi;
        re[a] = (re[a] ?? 0) + br;
        im[a] = (im[a] ?? 0) + bi;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
  if (inverse) {
    for (let index = 0; index < n; index++) {
      re[index] = (re[index] ?? 0) / n;
      im[index] = (im[index] ?? 0) / n;
    }
  }
}

/** Linear convolution of a signal with an impulse response, truncated to outputLength. */
function convolve(signal: Float32Array, impulse: Float32Array, outputLength: number): Float32Array {
  let size = 1;
  while (size < signal.length + impulse.length) {
    size <<= 1;
  }
  const are = new Float64Array(size);
  const aim = new Float64Array(size);
  const bre = new Float64Array(size);
  const bim = new Float64Array(size);
  are.set(signal);
  bre.set(impulse);
  fft(are, aim, false);
  fft(bre, bim, false);
  for (let index = 0; index < size; index++) {
    const r = (are[index] ?? 0) * (bre[index] ?? 0) - (aim[index] ?? 0) * (bim[index] ?? 0);
    const i = (are[index] ?? 0) * (bim[index] ?? 0) + (aim[index] ?? 0) * (bre[index] ?? 0);
    are[index] = r;
    aim[index] = i;
  }
  fft(are, aim, true);
  const out = new Float32Array(outputLength);
  for (let index = 0; index < outputLength && index < size; index++) {
    out[index] = are[index] ?? 0;
  }
  return out;
}

/** Circular convolution by linear convolution then folding the tail onto the head. */
function circularConvolve(signal: Float32Array, impulse: Float32Array): Float32Array {
  const linear = convolve(signal, impulse, signal.length + impulse.length);
  const out = new Float32Array(signal.length);
  for (let index = 0; index < linear.length; index++) {
    const target = index % signal.length;
    out[target] = (out[target] ?? 0) + (linear[index] ?? 0);
  }
  return out;
}

export interface ReverbOptions {
  /** RT60-ish decay in seconds. */
  decay: number;
  /** Pre-delay before the diffuse tail, seconds. */
  preDelay?: number;
  /** Wet level relative to dry. */
  mix: number;
  /** High-frequency damping cutoff of the tail, Hz. */
  damping?: number;
  /** Low cut on the tail so reverb never muddies the sub. */
  lowCut?: number;
  seed: number;
  /** Loops wrap their tail onto their head so the seam stays seamless. */
  wrap?: boolean;
}

/** Generated stereo room: early reflections plus a decorrelated exponential tail. */
function impulseResponse(options: ReverbOptions): Stereo {
  const rng = new Rng(options.seed);
  const length = options.decay * 1.1 + (options.preDelay ?? 0.01);
  const ir = stereo(length);
  const pre = samples(options.preDelay ?? 0.01);
  for (const channel of [ir.left, ir.right]) {
    for (let reflection = 0; reflection < 9; reflection++) {
      const position = pre + Math.floor(rng.range(0.002, 0.045) * SR);
      if (position < channel.length) {
        channel[position] =
          (channel[position] ?? 0) + rng.range(0.15, 0.45) * (rng.next() < 0.5 ? -1 : 1);
      }
    }
    for (let index = pre; index < channel.length; index++) {
      const t = (index - pre) / SR;
      const fadeIn = Math.min(1, t / 0.012);
      channel[index] =
        (channel[index] ?? 0) + rng.bipolar() * fadeIn * Math.exp((-6.9 * t) / options.decay) * 0.5;
    }
    filter(channel, 'lowpass', (t) => (options.damping ?? 6000) * Math.exp(-t * 1.2), 0.5);
    filter(channel, 'highpass', options.lowCut ?? 180, 0.6);
  }
  // Unit energy so `mix` means roughly the same thing for every room.
  let energy = 0;
  for (let index = 0; index < ir.left.length; index++) {
    energy += (ir.left[index] ?? 0) ** 2 + (ir.right[index] ?? 0) ** 2;
  }
  const norm = 1 / Math.sqrt(energy / 2);
  scale(ir.left, norm);
  scale(ir.right, norm);
  return ir;
}

/** Convolution reverb mixed into the bus. One-shots extend into their own silence. */
export function reverb(bus: Stereo, options: ReverbOptions): Stereo {
  const ir = impulseResponse(options);
  const wrap = options.wrap === true;
  const length = bus.left.length;
  const wetLeft = wrap ? circularConvolve(bus.left, ir.left) : convolve(bus.left, ir.left, length);
  const wetRight = wrap
    ? circularConvolve(bus.right, ir.right)
    : convolve(bus.right, ir.right, length);
  for (let index = 0; index < length; index++) {
    bus.left[index] = (bus.left[index] ?? 0) + (wetLeft[index] ?? 0) * options.mix;
    bus.right[index] = (bus.right[index] ?? 0) + (wetRight[index] ?? 0) * options.mix;
  }
  return bus;
}

/** Fade the last seconds of a one-shot so the encoder never sees a cut tail. */
export function fadeTail(bus: Stereo, seconds: number): Stereo {
  const count = Math.min(bus.left.length, samples(seconds));
  for (let k = 0; k < count; k++) {
    const index = bus.left.length - count + k;
    const gain = Math.cos(((k / count) * Math.PI) / 2) ** 2;
    bus.left[index] = (bus.left[index] ?? 0) * gain;
    bus.right[index] = (bus.right[index] ?? 0) * gain;
  }
  return bus;
}

/** Stereo bus EQ in place. */
export function eq(
  bus: Stereo,
  type: FilterType,
  frequency: number,
  q: number,
  gainDb = 0
): Stereo {
  filter(bus.left, type, frequency, q, gainDb);
  filter(bus.right, type, frequency, q, gainDb);
  return bus;
}

/**
 * Look-ahead peak limiter with a soft-knee release: transparent on transients,
 * guarantees the ceiling so nothing clips after encoding.
 */
export function limit(
  bus: Stereo,
  ceilingDb: number,
  releaseSeconds = 0.08,
  lookaheadSeconds = 0.003
): Stereo {
  const ceiling = dbToGain(ceilingDb);
  const length = bus.left.length;
  const look = samples(lookaheadSeconds);
  const required = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    const peak = Math.max(Math.abs(bus.left[index] ?? 0), Math.abs(bus.right[index] ?? 0));
    required[index] = peak > ceiling ? ceiling / peak : 1;
  }
  // Running minimum over the look-ahead window, then attack ramp + release.
  const gains = new Float32Array(length);
  const release = Math.exp(-1 / (releaseSeconds * SR));
  let gain = 1;
  for (let index = 0; index < length; index++) {
    let target = 1;
    for (let k = 0; k <= look && index + k < length; k++) {
      const value = required[index + k] ?? 1;
      if (value < target) {
        target = value;
      }
    }
    gain = target < gain ? target : target - (target - gain) * release;
    gains[index] = gain;
  }
  for (let index = 0; index < length; index++) {
    const g = gains[index] ?? 1;
    bus.left[index] = Math.max(-ceiling, Math.min(ceiling, (bus.left[index] ?? 0) * g));
    bus.right[index] = Math.max(-ceiling, Math.min(ceiling, (bus.right[index] ?? 0) * g));
  }
  return bus;
}

export interface CompressorOptions {
  /** Threshold below the bus's own peak, in dB (so the setting suits any level). */
  belowPeakDb: number;
  ratio: number;
  attack: number;
  release: number;
  kneeDb: number;
}

/**
 * Stereo-linked feed-forward compressor, threshold set relative to the bus's
 * peak. A few milliseconds of attack let the transient through untouched,
 * then the body and tail are held up against it, so a hit keeps its crack
 * and gains the sustained weight a mix hears as density. Levelling runs
 * afterwards, so no makeup gain is applied here.
 */
export function compress(bus: Stereo, options: CompressorOptions): Stereo {
  const threshold = peakDb(bus) - options.belowPeakDb;
  const knee = options.kneeDb;
  const slope = 1 - 1 / options.ratio;
  const attack = Math.exp(-1 / (options.attack * SR));
  const release = Math.exp(-1 / (options.release * SR));
  let reduction = 0;
  for (let index = 0; index < bus.left.length; index++) {
    const left = bus.left[index] ?? 0;
    const right = bus.right[index] ?? 0;
    const over = 20 * Math.log10(Math.max(1e-9, Math.abs(left), Math.abs(right))) - threshold;
    const target =
      over <= -knee / 2
        ? 0
        : over >= knee / 2
          ? over * slope
          : (slope * (over + knee / 2) ** 2) / (2 * knee);
    const coefficient = target > reduction ? attack : release;
    reduction = target + (reduction - target) * coefficient;
    const gain = dbToGain(-reduction);
    bus.left[index] = left * gain;
    bus.right[index] = right * gain;
  }
  return bus;
}

export function peakDb(bus: Stereo): number {
  let peak = 0;
  for (let index = 0; index < bus.left.length; index++) {
    peak = Math.max(peak, Math.abs(bus.left[index] ?? 0), Math.abs(bus.right[index] ?? 0));
  }
  return 20 * Math.log10(Math.max(1e-9, peak));
}

export function gainBus(bus: Stereo, gain: number): Stereo {
  scale(bus.left, gain);
  scale(bus.right, gain);
  return bus;
}
