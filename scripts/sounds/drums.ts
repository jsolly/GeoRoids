/**
 * The band's drum kit: single recorded hits, each played by code.
 *
 * The hits are committed under `drums/` as 16-bit mono WAV at the synth's own rate, trimmed to their
 * first sample and levelled to one peak, so a build reads the same bytes on every machine; their
 * authors and licences are in `docs/sounds.md`. Nothing here is a loop: `score.ts` and
 * `music.ts` place every stroke, and a stroke's strength moves its tone as well as its level.
 */
import { readFileSync } from 'node:fs';
import { filter, type Mono, type Rng, SAMPLE_RATE, samples, saturate, shape, sum } from './dsp';

type Hit =
  | 'kick-punch'
  | 'kick-deep'
  | 'snare'
  | 'snare-tape'
  | 'clap'
  | 'hat-closed-1'
  | 'hat-closed-2'
  | 'hat-open'
  | 'shaker'
  | 'tom-low'
  | 'tom-mid'
  | 'tom-high'
  | 'crash'
  | 'rim';

const WAV_HEADER_BYTES = 44;
const loaded = new Map<Hit, Mono>();

function recording(name: Hit): Mono {
  const known = loaded.get(name);
  if (known) {
    return known;
  }
  const file = readFileSync(new URL(`./drums/${name}.wav`, import.meta.url));
  const [format, channels, rate, bits] = [
    file.readUInt16LE(20),
    file.readUInt16LE(22),
    file.readUInt32LE(24),
    file.readUInt16LE(34),
  ];
  if (
    format !== 1 ||
    channels !== 1 ||
    rate !== SAMPLE_RATE ||
    bits !== 16 ||
    file.toString('latin1', 36, 40) !== 'data'
  ) {
    throw new Error(`${name}.wav must be plain 16-bit mono PCM at ${SAMPLE_RATE} Hz`);
  }
  const out = new Float32Array((file.length - WAV_HEADER_BYTES) / 2);
  for (let index = 0; index < out.length; index++) {
    out[index] = file.readInt16LE(WAV_HEADER_BYTES + index * 2) / 32768;
  }
  loaded.set(name, out);
  return out;
}

/** A recorded hit `ratio` times faster (and that much higher), in a buffer of its own. */
function hit(name: Hit, ratio = 1): Mono {
  const from = recording(name);
  const out = new Float32Array(Math.floor((from.length - 3) / ratio));
  for (let index = 0; index < out.length; index++) {
    const at = index * ratio;
    const k = Math.floor(at);
    const t = at - k;
    // Four-point cubic: a hat keeps its top.
    const a = from[k - 1] ?? 0;
    const b = from[k] ?? 0;
    const c = from[k + 1] ?? 0;
    const d = from[k + 2] ?? 0;
    out[index] =
      b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }
  return out;
}

/** No two strokes of a player land quite alike: a few cents either way. */
const cents = (rng: Rng, spread: number): number => 2 ** ((rng.bipolar() * spread) / 1200);

/** Let a hit ring for only `decay` seconds or so. */
const damp = (signal: Mono, decay: number): Mono => shape(signal, (t) => Math.exp(-t / decay));

/**
 * The kick: a tight punch at 90-150 Hz with its beater at 3 kHz. `weight` over 1 lays the deep drum
 * under it, for the half-time and the big landings.
 */
export function kick(rng: Rng, weight = 1): Mono {
  const punch = hit('kick-punch', 1.12 * cents(rng, 12));
  filter(punch, 'peak', 120, 1, 4);
  filter(punch, 'peak', 3000, 0.8, 7);
  if (weight <= 1) {
    return saturate(damp(punch, 0.16 * weight), 1.4);
  }
  const deep = hit('kick-deep', 1.18 * cents(rng, 8));
  filter(deep, 'peak', 110, 1, 3);
  return saturate(
    sum(0.4, [
      [punch, 0.7],
      [damp(deep, 0.2 * weight), 0.6],
    ]),
    1.5
  );
}

/** The backbeat's drum, cracking and full; `tight` is the drier one for ghosts and rolls. */
export function snare(rng: Rng, tight = false): Mono {
  if (tight) {
    return damp(hit('snare-tape', cents(rng, 30)), 0.09);
  }
  const drum = hit('snare', 1.06 * cents(rng, 10));
  filter(drum, 'highshelf', 3500, 0.7, 4);
  return drum;
}

export function clap(rng: Rng): Mono {
  return damp(hit('clap', cents(rng, 20)), 0.16);
}

/** A closed or open hat; the two closed takes are dealt at random, as a player's stick never finds one spot. */
export function hat(rng: Rng, open = false): Mono {
  if (open) {
    return damp(hit('hat-open', cents(rng, 15)), 0.12);
  }
  return hit(rng.next() < 0.7 ? 'hat-closed-1' : 'hat-closed-2', cents(rng, 25));
}

export function shaker(rng: Rng): Mono {
  return hit('shaker', cents(rng, 60));
}

/** The kit's three toms and the notes they are tuned to, Hz. */
const TOMS = [
  ['tom-low', 85],
  ['tom-mid', 114],
  ['tom-high', 152],
] as const satisfies ReadonlyArray<readonly [Hit, number]>;

/** A tom at `pitch` Hz, played on the drum nearest to it. */
export function tom(rng: Rng, pitch: number): Mono {
  const [name, note] = TOMS.reduce((best, drum) =>
    Math.abs(Math.log(pitch / drum[1])) < Math.abs(Math.log(pitch / best[1])) ? drum : best
  );
  return hit(name, (pitch / note) * cents(rng, 10));
}

/** A crash that rings for `seconds`; past the recording's own length it is played lower. */
export function crash(rng: Rng, seconds = 2.4): Mono {
  const ring = hit('crash', Math.min(1, 1.9 / seconds) * cents(rng, 20));
  return damp(ring, seconds * 0.24);
}

/** A stick laid across the rim. */
export function rim(rng: Rng): Mono {
  return hit('rim', cents(rng, 20)).subarray(0, samples(0.16));
}
