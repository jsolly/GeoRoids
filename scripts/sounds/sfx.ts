/**
 * Sound-effect recipes. Each one layers a transient (the click the ear locks
 * onto), a body (the pitch and material), sub weight and a tail, then places
 * the layers in a stereo field with a short generated room.
 */
import type { SfxAssetId } from '../../src/audio/soundBank';
import {
  crackle,
  crush,
  envelope,
  eq,
  fadeTail,
  filter,
  fm,
  type Mono,
  midiHz,
  mixStereo,
  modes,
  noise,
  oscillator,
  place,
  pluck,
  type ReverbOptions,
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
  widen,
} from './dsp';
import { crossfadeLoop } from './instruments';

type Room = Omit<ReverbOptions, 'seed'>;

function oneShot(
  seconds: number,
  seed: number,
  room: Room | null,
  build: (bus: Stereo, rng: Rng) => void
): Stereo {
  const rng = new Rng(seed);
  const bus = stereo(seconds);
  build(bus, rng);
  if (room) {
    reverb(bus, { ...room, seed: seed ^ 0x5eed });
  }
  return fadeTail(bus, Math.min(0.12, seconds * 0.25));
}

const SMALL_ROOM: Room = { decay: 0.45, preDelay: 0.008, mix: 0.16, damping: 7000, lowCut: 250 };
const HALL: Room = { decay: 1.4, preDelay: 0.02, mix: 0.22, damping: 5200, lowCut: 160 };
const SPACE: Room = { decay: 2.4, preDelay: 0.03, mix: 0.26, damping: 4200, lowCut: 140 };

/** Broadband crack: the onset everything heavy starts with. */
function crack(rng: Rng, seconds: number, decay: number, brightness = 4000): Mono {
  const out = noise(seconds, rng);
  filter(out, 'highpass', brightness * 0.3, 0.7);
  filter(out, 'peak', brightness, 1, 6);
  return shape(out, strike(0.0004, decay));
}

/** Sine drop for weight under impacts. */
function subDrop(seconds: number, from: number, to: number, glide: number, decay: number): Mono {
  const out = oscillator(seconds, (t) => to + (from - to) * Math.exp(-t / glide), 'sine', 0.25);
  return shape(out, (t) => Math.min(1, t / 0.002) * Math.exp(-t / decay));
}

function rumble(rng: Rng, seconds: number, cutoff: number, decay: number): Mono {
  const out = noise(seconds, rng, 'brown');
  filter(out, 'lowpass', cutoff, 0.7, 0, 2);
  return shape(out, strike(0.006, decay));
}

function debris(
  rng: Rng,
  seconds: number,
  density: number,
  low: number,
  high: number,
  decay: number
): Mono {
  const out = crackle(seconds, density, rng);
  filter(out, 'bandpass', Math.sqrt(low * high), 0.6);
  return shape(out, (t) => Math.exp(-t / decay));
}

/** Glassy shard cluster for ice and crystal. */
function shards(rng: Rng, seconds: number, base: number, count: number, spread: number): Mono {
  const partials = Array.from({ length: count }, () => ({
    frequency: base * rng.range(1, spread),
    gain: rng.range(0.2, 0.6),
    decay: rng.range(0.04, 0.22),
  }));
  return modes(seconds, partials, rng);
}

/**
 * The bright half of an impact: a 2-8 kHz crunch of distorted noise plus a
 * spray of crackle, the layer the ear reads as "it broke" next to a top-down
 * shooter's crisp hits.
 */
function crunch(rng: Rng, seconds: number, decay: number, centre = 4200): Mono {
  const burst = noise(seconds, rng);
  filter(burst, 'bandpass', centre, 0.9);
  saturate(shape(burst, strike(0.0006, decay)), 2.6);
  const spray = crackle(seconds, 2600, rng);
  filter(spray, 'highpass', 2000, 0.7);
  shape(spray, (t) => Math.exp(-t / (decay * 2.2)));
  return sum(seconds, [
    [burst, 0.8],
    [spray, 0.55],
  ]);
}

/** Sub thump under 120 Hz: the weight a speaker moves air with. */
function thump(seconds: number, from: number, to: number, decay: number): Mono {
  const body = subDrop(seconds, from, to, 0.025, decay);
  return saturate(body, 1.5);
}

/** A falling band of air: the shockwave whoosh that tells a big break from a chip. */
function shockwave(rng: Rng, seconds: number, from: number, to: number): Mono {
  const air = noise(seconds, rng, 'pink');
  filter(air, 'bandpass', (t) => to + (from - to) * Math.exp(-t / (seconds * 0.3)), 1.1);
  return shape(air, (t) => Math.min(1, t / 0.012) * Math.exp(-t / (seconds * 0.32)));
}

/** Rattling debris tail, 300-800 ms of pebbles and grit across the stereo field. */
function rattle(rng: Rng, seconds: number, density: number, low: number, high: number): Mono {
  const out = crackle(seconds, density, rng);
  filter(out, 'highpass', low, 0.7);
  filter(out, 'lowpass', high, 0.7);
  return shape(out, (t) => Math.min(1, t / 0.02) * Math.exp(-t / (seconds * 0.35)));
}

// ---------------------------------------------------------------------------
// Weapons
// ---------------------------------------------------------------------------

/**
 * A shot is a blast of air and grit first and a pitch second: a crushed noise
 * burst carries the attack (the Sky Force crackle), a doubled square chirp
 * snaps down an octave and a half in a few tens of milliseconds, an FM ring
 * gives it metal and a sub kick gives it recoil. The pitch never sings on its
 * own, so nineteen chips in a row read as gunfire, not a synth line.
 */
function laser(variant: number, heavy: boolean): Stereo {
  const seed = (heavy ? 7100 : 7000) + variant;
  const pitch = [1, 1.06, 0.95, 1.12][variant - 1] ?? 1;
  return oneShot(heavy ? 0.6 : 0.42, seed, SMALL_ROOM, (bus, rng) => {
    const seconds = heavy ? 0.5 : 0.34;
    const top = (heavy ? 1300 : 2600) * pitch;
    const bottom = (heavy ? 140 : 420) * pitch;
    const glide = heavy ? 0.05 : 0.028;
    const chirp = (t: number) => bottom + (top - bottom) * Math.exp(-t / glide);
    const zap = heavy
      ? supersaw(seconds, chirp, 4, 22, rng)
      : sum(seconds, [
          [oscillator(seconds, chirp, 'square', rng.next()), 0.7],
          [oscillator(seconds, (t) => chirp(t) * 1.012, 'saw', rng.next()), 0.5],
        ]);
    filter(zap, 'lowpass', (t) => 1100 + 9500 * Math.exp(-t / 0.035), 1.4);
    shape(zap, strike(0.0008, heavy ? 0.07 : 0.04));
    const ring = fm(
      seconds,
      (t) => chirp(t) * 1.5,
      1.41,
      (t) => 3.2 * Math.exp(-t / 0.025)
    );
    shape(ring, strike(0.0008, heavy ? 0.05 : 0.03));
    // The blast: broadband grit that falls from 5 to 1.5 kHz, bit-crushed for edge.
    const blast = noise(seconds, rng);
    filter(blast, 'bandpass', (t) => 1500 + 3500 * Math.exp(-t / 0.03), 0.8);
    crush(shape(blast, strike(0.0005, heavy ? 0.045 : 0.03)), heavy ? 5 : 6, heavy ? 3 : 2);
    const click = crack(rng, 0.03, 0.003, 7000);
    const sub = subDrop(seconds, heavy ? 180 : 260, heavy ? 52 : 95, 0.022, heavy ? 0.08 : 0.04);
    const hiss = noise(seconds, rng);
    filter(hiss, 'bandpass', (t) => 7000 * Math.exp(-t / 0.06) + 2000, 0.9);
    shape(hiss, strike(0.0008, 0.05));
    const core = sum(seconds, [
      [zap, heavy ? 0.42 : 0.32],
      [ring, 0.24],
      [blast, heavy ? 0.6 : 0.5],
      [click, 0.55],
    ]);
    saturate(core, heavy ? 2 : 1.4);
    place(bus, core, 0, 1, 0);
    if (heavy) {
      // The Hauler's bolt shoves air: a short low body under the chirp.
      const body = noise(0.25, rng, 'brown');
      filter(body, 'lowpass', 700, 1);
      shape(body, strike(0.002, 0.06));
      place(bus, body, 0, 0.7, 0);
    }
    place(bus, sub, 0, heavy ? 0.8 : 0.3, 0);
    mixStereo(bus, widen(hiss, 1, seed), 0, 0.3);
    eq(bus, 'highshelf', 6000, 0.7, 2);
  });
}

// ---------------------------------------------------------------------------
// Mining hits and rock breaks, one voice per mineral
// ---------------------------------------------------------------------------

type Mineral = 'ice' | 'metal' | 'rubble' | 'crystal';

function hit(mineral: Mineral, variant: number): Stereo {
  const seed = 8000 + variant * 13 + ['ice', 'metal', 'rubble', 'crystal'].indexOf(mineral) * 101;
  // Four takes a minor third apart in spread, so round-robin never repeats a shape.
  const detune = [1, 1.12, 0.9, 1.05][variant - 1] ?? 1;
  return oneShot(
    mineral === 'crystal' ? 1 : 0.75,
    seed,
    mineral === 'crystal' ? HALL : SMALL_ROOM,
    (bus, rng) => {
      const seconds = 0.6;
      // Every chip: a bright crunch, a sub thump and a short grit tail.
      place(
        bus,
        crunch(rng, 0.12, 0.012 + variant * 0.002, 3600 * detune),
        0,
        0.85,
        rng.range(-0.2, 0.2)
      );
      place(bus, crack(rng, 0.04, 0.003, 7000), 0, 0.55, 0);
      place(bus, thump(0.22, 150 * detune, 55, 0.05), 0, mineral === 'rubble' ? 0.6 : 0.4, 0);
      mixStereo(bus, widen(rattle(rng, 0.35, 900, 1800, 9000), 1, seed + 7), 0.01, 0.22);
      if (mineral === 'ice') {
        const glass = shards(rng, seconds, 2600 * detune, 9, 3.2);
        shape(glass, strike(0.0005, 0.08));
        mixStereo(bus, widen(glass, 0.8, seed), 0.002, 0.3);
        const fizz = debris(rng, 0.3, 1400, 5000, 14000, 0.06);
        mixStereo(bus, widen(fizz, 1, seed + 1), 0.004, 0.35);
      } else if (mineral === 'metal') {
        const f = 640 * detune;
        const clang = modes(
          seconds,
          [
            { frequency: f, gain: 0.4, decay: 0.16 },
            { frequency: f * 2.76, gain: 0.32, decay: 0.11 },
            { frequency: f * 5.4, gain: 0.25, decay: 0.07 },
            { frequency: f * 8.93, gain: 0.18, decay: 0.05 },
          ],
          rng
        );
        shape(clang, strike(0.0004, 0.15));
        saturate(clang, 1.6);
        mixStereo(bus, widen(clang, 0.5, seed), 0, 0.32);
        place(bus, debris(rng, 0.2, 700, 2500, 9000, 0.05), 0.003, 0.3, 0.2);
      } else if (mineral === 'rubble') {
        const knock = noise(0.3, rng, 'brown');
        filter(knock, 'lowpass', 1300 * detune, 1.2);
        shape(knock, strike(0.001, 0.05));
        place(bus, knock, 0, 1, 0);
        const gravel = debris(rng, 0.45, 900, 800, 6000, 0.12);
        mixStereo(bus, widen(gravel, 1, seed), 0.01, 0.55);
      } else {
        const notes = [81, 84, 88, 86];
        const hz = midiHz(notes[(variant - 1) % notes.length] ?? 84);
        const bell = fm(1, hz, 3.5, (t) => 3 * Math.exp(-t / 0.06) + 0.3);
        shape(bell, strike(0.0006, 0.22));
        const sparkle = shards(rng, 1, hz * 2, 6, 2.5);
        shape(sparkle, strike(0.0005, 0.14));
        mixStereo(bus, widen(bell, 0.6, seed), 0, 0.28);
        mixStereo(bus, widen(sparkle, 1, seed + 2), 0.003, 0.25);
      }
      eq(bus, 'highshelf', 5000, 0.7, 3);
    }
  );
}

/**
 * A rock breaking is clearly bigger than any chip before it: a sub thump, a
 * bright crack and crunch, a falling shockwave whoosh, the mineral's own
 * shatter and a long rattling debris tail.
 */
function rockBreak(mineral: Mineral, variant: number): Stereo {
  const seed = 9000 + variant * 17 + ['ice', 'metal', 'rubble', 'crystal'].indexOf(mineral) * 131;
  const detune = [1, 0.88, 1.1][variant - 1] ?? 1;
  return oneShot(2.2, seed, HALL, (bus, rng) => {
    place(bus, crack(rng, 0.12, 0.012, 5200), 0, 1, 0);
    place(bus, crunch(rng, 0.4, 0.04, 3200 * detune), 0, 1.1, 0);
    place(bus, thump(0.9, 150 * detune, 52, 0.2), 0, 1.25, 0);
    mixStereo(bus, widen(shockwave(rng, 0.9, 6000, 300), 1, seed + 1), 0, 0.5);
    mixStereo(bus, widen(rumble(rng, 1.6, 380, 0.35), 0.8, seed), 0.004, 0.6);
    mixStereo(bus, widen(rattle(rng, 0.8, 1600, 1200, 9000), 1, seed + 8), 0.03, 0.5);
    if (mineral === 'ice') {
      const glass = shards(rng, 1.4, 1900, 16, 4);
      shape(glass, (t) => Math.exp(-t / 0.3));
      mixStereo(bus, widen(glass, 1, seed + 3), 0.01, 0.28);
      mixStereo(bus, widen(debris(rng, 1, 1800, 4000, 14000, 0.3), 1, seed + 4), 0.02, 0.45);
    } else if (mineral === 'metal') {
      for (let k = 0; k < 5; k++) {
        const f = rng.range(380, 1300);
        const clank = modes(
          0.6,
          [
            { frequency: f, gain: 0.4, decay: 0.14 },
            { frequency: f * 2.76, gain: 0.25, decay: 0.08 },
            { frequency: f * 5.4, gain: 0.15, decay: 0.04 },
          ],
          rng
        );
        place(bus, clank, 0.04 + k * rng.range(0.05, 0.13), 0.26, rng.range(-0.8, 0.8));
      }
    } else if (mineral === 'rubble') {
      mixStereo(bus, widen(debris(rng, 1.6, 1300, 500, 6000, 0.4), 1, seed + 4), 0.01, 0.7);
      const dust = noise(1.6, rng, 'pink');
      filter(dust, 'lowpass', (t) => 3000 * Math.exp(-t * 2) + 300, 0.7);
      shape(dust, strike(0.02, 0.5));
      mixStereo(bus, widen(dust, 1, seed + 5), 0, 0.3);
    } else {
      const chord = [76, 81, 84, 88, 93];
      chord.forEach((midi, k) => {
        const bell = fm(1.6, midiHz(midi), 3.5, (t) => 2.4 * Math.exp(-t / 0.08) + 0.2);
        shape(bell, strike(0.001, 0.45));
        place(bus, bell, 0.02 + k * 0.045, 0.16, k % 2 === 0 ? -0.6 : 0.6);
      });
      mixStereo(bus, widen(shards(rng, 1.2, 3000, 12, 3), 1, seed + 6), 0.01, 0.2);
    }
    eq(bus, 'highshelf', 5000, 0.7, 4);
    setWidth(bus, 1.3);
  });
}

// ---------------------------------------------------------------------------
// Big impacts and deaths
// ---------------------------------------------------------------------------

function explosion(seed: number, size: number, metallic: boolean): Stereo {
  return oneShot(3.4, seed, SPACE, (bus, rng) => {
    place(bus, crack(rng, 0.2, 0.025, 4500), 0, 0.85, 0);
    place(bus, crunch(rng, 0.6, 0.07, 2800), 0, 0.85, 0);
    const whoomp = subDrop(2.2, 120, 46, 0.06, 0.45 * size);
    saturate(whoomp, 1.5);
    place(bus, whoomp, 0, 1.2, 0);
    mixStereo(bus, widen(shockwave(rng, 1.4, 7000, 220), 1, seed + 4), 0, 0.6);
    const body = noise(1.2, rng);
    filter(body, 'lowpass', (t) => 3200 * Math.exp(-t / 0.25) + 220, 0.8);
    saturate(shape(body, strike(0.002, 0.28 * size)), 2.6);
    mixStereo(bus, widen(body, 0.9, seed + 1), 0, 0.6);
    mixStereo(bus, widen(rumble(rng, 3.2, 260, 1.1 * size), 1, seed + 2), 0.01, 1);
    mixStereo(bus, widen(rattle(rng, 1.6, 1400, 900, 10000), 1, seed + 3), 0.04, 0.6);
    if (metallic) {
      for (let k = 0; k < 6; k++) {
        const f = rng.range(300, 1500);
        const shard = modes(
          0.7,
          [
            { frequency: f, gain: 0.5, decay: 0.2 },
            { frequency: f * 2.76, gain: 0.3, decay: 0.1 },
          ],
          rng
        );
        place(bus, shard, 0.05 + k * rng.range(0.04, 0.16), 0.22, rng.range(-0.9, 0.9));
      }
      const zap = oscillator(1, (t) => 60 + 1400 * Math.exp(-t / 0.12), 'saw', rng.next());
      filter(zap, 'lowpass', 3000, 1.2);
      shape(zap, strike(0.002, 0.18));
      crush(zap, 6, 3);
      place(bus, zap, 0, 0.25, 0);
    }
    eq(bus, 'highshelf', 5000, 0.7, 4);
    setWidth(bus, 1.35);
  });
}

/** A towed rock swung into another: the heaviest rock sound, crunch on crunch over a deep boom. */
function smash(variant: number): Stereo {
  const seed = 9500 + variant;
  return oneShot(3, seed, SPACE, (bus, rng) => {
    place(bus, crack(rng, 0.15, 0.02, 4800), 0, 0.85, 0);
    place(bus, crunch(rng, 0.7, 0.09, 2400), 0, 0.95, 0);
    place(bus, crunch(rng, 0.4, 0.05, 5200), 0.035, 0.6, 0.3);
    // A kick you feel on the frame of the hit, then a lower boom under the debris.
    place(bus, thump(1, 170, 56, 0.26), 0, 1.4, 0);
    place(bus, thump(1.8, 85, 44, 0.55), 0.012, 0.9, 0);
    mixStereo(bus, widen(shockwave(rng, 1.3, 6500, 200), 1, seed + 4), 0, 0.65);
    const grind = noise(1.4, rng, 'brown');
    filter(grind, 'bandpass', (t) => 300 + 500 * Math.exp(-t * 2), 1.4);
    shape(grind, (t) => Math.exp(-t / 0.5) * (1 + 0.5 * Math.sin(2 * Math.PI * 23 * t)));
    mixStereo(bus, widen(grind, 1, seed + 1), 0.05, 0.5);
    mixStereo(bus, widen(rattle(rng, 2, 1800, 600, 9000), 1, seed + 2), 0.02, 0.7);
    mixStereo(bus, widen(rumble(rng, 2.8, 240, 0.95), 1, seed + 3), 0, 0.9);
    eq(bus, 'highshelf', 5000, 0.7, 4);
    setWidth(bus, 1.35);
  });
}

/**
 * The pilot's own hull taking a hit: a metallic crunch with low weight, a
 * plate ringing inharmonically and a short scrape. No tone: the alarm is its
 * own cue that only sounds when health runs low.
 */
function hullHit(variant: number): Stereo {
  const seed = 9700 + variant;
  const tone = [1, 0.9, 1.1][variant - 1] ?? 1;
  return oneShot(0.9, seed, SMALL_ROOM, (bus, rng) => {
    place(bus, crack(rng, 0.08, 0.006, 5000), 0, 0.7, 0);
    place(bus, crunch(rng, 0.3, 0.03, 2600 * tone), 0, 0.85, 0);
    const plate = modes(
      0.7,
      [
        { frequency: 233 * tone, gain: 0.55, decay: 0.16 },
        { frequency: 377 * tone, gain: 0.45, decay: 0.12 },
        { frequency: 612 * tone, gain: 0.35, decay: 0.09 },
        { frequency: 1047 * tone, gain: 0.25, decay: 0.06 },
        { frequency: 1733 * tone, gain: 0.18, decay: 0.045 },
        { frequency: 2961 * tone, gain: 0.12, decay: 0.03 },
      ],
      rng
    );
    saturate(plate, 2.4);
    place(bus, plate, 0, 0.5, 0);
    place(bus, thump(0.45, 150, 50, 0.12), 0, 1.2, 0);
    const scrape = noise(0.3, rng);
    filter(scrape, 'bandpass', (t) => 3000 - 2000 * Math.min(1, t / 0.25), 2);
    crush(shape(scrape, strike(0.002, 0.07)), 6, 3);
    mixStereo(bus, widen(scrape, 1, seed), 0.01, 0.3);
    eq(bus, 'highshelf', 4500, 0.7, 3);
  });
}

/** Low hull: a two-tone klaxon pulse, pitched by the cue as the hull weakens. */
function hullAlarm(): Stereo {
  return oneShot(0.8, 9800, SMALL_ROOM, (bus) => {
    [0, 0.18].forEach((at, k) => {
      const hz = k === 0 ? 880 : 659;
      const tone = sum(0.16, [
        [oscillator(0.16, hz, 'square', 0), 0.5],
        [oscillator(0.16, hz * 1.5, 'triangle', 0), 0.3],
      ]);
      filter(tone, 'lowpass', 4200, 0.9);
      shape(
        tone,
        envelope([
          [0, 0],
          [0.006, 1],
          [0.13, 0.8],
          [0.16, 0],
        ])
      );
      place(bus, tone, at, 0.45, 0);
    });
  });
}

// ---------------------------------------------------------------------------
// Towing
// ---------------------------------------------------------------------------

function towLaunch(variant: number): Stereo {
  const seed = 10000 + variant;
  return oneShot(0.8, seed, SMALL_ROOM, (bus, rng) => {
    const thunk = subDrop(0.3, 160, 58, 0.02, 0.06);
    place(bus, thunk, 0, 0.9, 0);
    const puff = noise(0.25, rng);
    filter(puff, 'lowpass', 1600, 0.8);
    shape(puff, strike(0.002, 0.04));
    place(bus, puff, 0, 0.6, 0);
    const whizz = noise(0.6, rng);
    filter(whizz, 'bandpass', (t) => 1400 + 5200 * Math.exp(-t / 0.15), 4);
    shape(
      whizz,
      envelope([
        [0, 0],
        [0.03, 1],
        [0.45, 0],
      ])
    );
    mixStereo(bus, widen(whizz, 1, seed), 0.01, 0.5);
    const reel = oscillator(0.5, (t) => 900 - 500 * t, 'saw', rng.next());
    filter(reel, 'bandpass', 1200, 3);
    shape(reel, (t) => Math.exp(-t / 0.12) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 60 * t)));
    place(bus, reel, 0.02, 0.18, variant === 1 ? 0.3 : -0.3);
  });
}

function clampClank(rng: Rng, f: number): Mono {
  const out = modes(
    0.5,
    [
      { frequency: f, gain: 0.5, decay: 0.09 },
      { frequency: f * 2.31, gain: 0.35, decay: 0.06 },
      { frequency: f * 4.7, gain: 0.2, decay: 0.03 },
    ],
    rng
  );
  return sum(0.5, [
    [out, 1],
    [crack(rng, 0.05, 0.003, 4500), 0.6],
  ]);
}

function towLatch(variant: number): Stereo {
  const seed = 10100 + variant;
  return oneShot(0.9, seed, SMALL_ROOM, (bus, rng) => {
    place(bus, clampClank(rng, 720 * (variant === 1 ? 1 : 0.9)), 0, 0.6, -0.2);
    place(bus, clampClank(rng, 540), 0.032, 0.7, 0.2);
    place(bus, subDrop(0.5, 120, 40, 0.03, 0.12), 0.03, 1.1, 0);
    const servo = oscillator(0.2, (t) => 300 + 900 * t, 'saw', rng.next());
    filter(servo, 'lowpass', 1400, 2);
    shape(
      servo,
      envelope([
        [0, 0],
        [0.02, 1],
        [0.15, 0],
      ])
    );
    place(bus, servo, 0.06, 0.14, 0);
    const strain = noise(0.6, rng, 'brown');
    filter(strain, 'bandpass', 260, 3);
    shape(strain, strike(0.03, 0.15));
    mixStereo(bus, widen(strain, 1, seed), 0.05, 0.5);
  });
}

function towRelease(): Stereo {
  return oneShot(0.9, 10200, SMALL_ROOM, (bus, rng) => {
    place(bus, clampClank(rng, 650), 0, 0.55, 0);
    const hiss = noise(0.6, rng);
    filter(hiss, 'highpass', 3500, 0.7);
    shape(hiss, strike(0.01, 0.16));
    mixStereo(bus, widen(hiss, 1, 10201), 0.02, 0.35);
    const servo = oscillator(0.3, (t) => 900 - 1500 * t, 'saw', rng.next());
    filter(servo, 'lowpass', 1300, 2);
    shape(
      servo,
      envelope([
        [0, 0],
        [0.02, 1],
        [0.25, 0],
      ])
    );
    place(bus, servo, 0.04, 0.14, 0);
  });
}

function towSnap(): Stereo {
  return oneShot(1.6, 10300, HALL, (bus, rng) => {
    place(bus, crack(rng, 0.1, 0.012, 5000), 0, 1, 0);
    const twang = pluck(1.2, 92, 0.996, rng, 0.6);
    filter(twang, 'lowpass', 2400, 0.8);
    shape(twang, (t) => Math.exp(-t / 0.35));
    saturate(twang, 1.8);
    mixStereo(bus, widen(twang, 0.7, 10301), 0, 0.6);
    const whip = noise(0.5, rng);
    filter(whip, 'bandpass', (t) => 6000 * Math.exp(-t / 0.08) + 600, 3);
    shape(whip, strike(0.005, 0.1));
    place(bus, whip, 0.01, 0.5, 0.5);
    place(bus, subDrop(0.6, 130, 40, 0.03, 0.12), 0, 0.8, 0);
  });
}

// ---------------------------------------------------------------------------
// Furnace, pickups and satellites
// ---------------------------------------------------------------------------

/**
 * A furnace taking a rock: an intake whoosh that sucks upward for a third of a
 * second, then the flame flares with a roaring, crackling body over a sub drop.
 */
function furnaceSwallow(variant: number): Stereo {
  const seed = 11000 + variant;
  const intake = 0.34;
  return oneShot(2.4, seed, HALL, (bus, rng) => {
    const suck = noise(intake + 0.05, rng, 'pink');
    filter(suck, 'bandpass', (t) => 250 * 24 ** Math.min(1, t / intake), 1.6);
    shape(
      suck,
      (t) => Math.min(1, t / intake) ** 2.4 * (t > intake ? Math.exp(-(t - intake) / 0.02) : 1)
    );
    mixStereo(bus, widen(suck, 1, seed + 2), 0, 0.75);
    const roar = noise(1.8, rng, 'brown');
    filter(roar, 'lowpass', (t) => 500 + 2600 * Math.exp(-t / 0.5), 0.9, 0, 2);
    shape(
      roar,
      envelope(
        [
          [0, 0],
          [0.04, 1],
          [0.5, 0.75],
          [1.7, 0],
        ],
        1.4
      )
    );
    mixStereo(bus, widen(saturate(roar, 1.8), 1, seed), intake, 1.1);
    const flare = crackle(1.5, 2200, rng);
    filter(flare, 'bandpass', 3500, 0.6);
    shape(flare, (t) => Math.min(1, t / 0.03) * Math.exp(-t / 0.45));
    mixStereo(bus, widen(flare, 1, seed + 1), intake, 0.5);
    place(bus, crunch(rng, 0.3, 0.04, 2400), intake, 0.45, 0);
    place(bus, thump(1, 120, 48, 0.3), intake, 1, 0);
  });
}

/**
 * The reward is the one sound that resolves rather than breaks: a register
 * "cha-ching" (a latch clack, then a bright coin chord), a warm brass stab of
 * a C major chord whose filter blooms open and closes like a horn section,
 * the music-box chime rising through the chord and a sparkle on top. Nothing
 * in it is noise-led, so a delivery can never be mistaken for a smash.
 */
function furnaceReward(): Stereo {
  return oneShot(2.2, 11100, HALL, (bus, rng) => {
    // Cha: the register's latch, a short inharmonic clack.
    const clack = modes(
      0.2,
      [
        { frequency: 2350, gain: 0.5, decay: 0.03 },
        { frequency: 3720, gain: 0.35, decay: 0.02 },
        { frequency: 5890, gain: 0.25, decay: 0.015 },
      ],
      rng
    );
    shape(clack, strike(0.0004, 0.035));
    place(bus, clack, 0, 0.55, -0.15);
    place(bus, crack(rng, 0.03, 0.002, 7500), 0, 0.35, -0.15);
    // Ching: a bright coin chord that rings, 90 ms later.
    const ching = modes(
      1.2,
      [2637, 3136, 3951, 5274, 6272].map((frequency, k) => ({
        frequency,
        gain: 0.42 - k * 0.05,
        decay: 0.45 - k * 0.06,
      })),
      rng
    );
    shape(ching, strike(0.0006, 0.5));
    mixStereo(bus, widen(ching, 1, 11104), 0.09, 0.5);
    // The brass: C3-E3-G3-C4 saw stacks through a blooming low-pass, with a little vibrato.
    for (const [k, midi] of [48, 52, 55, 60].entries()) {
      const hz = midiHz(midi);
      const horn = supersaw(
        1.4,
        (t) => hz * (1 + 0.004 * Math.sin(t * 2 * Math.PI * 5.5)),
        3,
        9,
        rng
      );
      filter(horn, 'lowpass', (t) => 600 + 3400 * Math.min(1, t / 0.06) * Math.exp(-t / 0.35), 1.2);
      shape(
        horn,
        envelope(
          [
            [0, 0],
            [0.03, 1],
            [0.35, 0.7],
            [1.3, 0],
          ],
          1.6
        )
      );
      saturate(horn, 1.4);
      place(bus, horn, 0.08 + k * 0.008, 0.1, (k - 1.5) * 0.4);
    }
    const chime = (midi: number) => {
      const hz = midiHz(midi);
      return sum(1.2, [
        [shape(oscillator(1.2, hz, 'sine', 0), strike(0.001, 0.5)), 0.6],
        [shape(oscillator(1.2, hz * 3, 'sine', 0), strike(0.001, 0.12)), 0.25],
        [shape(oscillator(1.2, hz * 4.2, 'sine', 0), strike(0.0008, 0.05)), 0.18],
      ]);
    };
    [84, 88, 91, 96].forEach((midi, k) => {
      place(bus, chime(midi), 0.12 + k * 0.06, 0.4, (k - 1.5) * 0.35);
    });
    const sparkle = noise(0.5, rng);
    filter(sparkle, 'bandpass', (t) => 3000 * 4 ** Math.min(1, t / 0.4), 4);
    shape(sparkle, (t) => Math.sin(Math.min(1, t / 0.45) * Math.PI));
    mixStereo(bus, widen(sparkle, 1, 11101), 0.1, 0.22);
    place(bus, thump(0.4, 140, 60, 0.08), 0.08, 0.45, 0);
  });
}

function lootPickup(): Stereo {
  // Tuned to C5: the resource phrase transposes this by exact semitones.
  return oneShot(0.9, 11200, SMALL_ROOM, (bus, rng) => {
    const hz = midiHz(72);
    const bell = fm(0.8, hz, 3, (t) => 2.5 * Math.exp(-t / 0.05) + 0.3);
    shape(bell, strike(0.0008, 0.22));
    mixStereo(bus, widen(bell, 0.4, 11201), 0, 0.6);
    const plink = oscillator(0.1, hz * 4, 'sine', 0);
    shape(plink, strike(0.0005, 0.02));
    place(bus, plink, 0, 0.3, 0);
    const sparkle = shards(rng, 0.5, hz * 3, 5, 2);
    shape(sparkle, strike(0.0005, 0.1));
    mixStereo(bus, widen(sparkle, 1, 11202), 0.005, 0.2);
  });
}

function tapEject(): Stereo {
  // Tuned to C4 like the extraction ostinato it plays.
  return oneShot(0.7, 11300, SMALL_ROOM, (bus, rng) => {
    const pop = oscillator(0.12, (t) => 140 + 500 * Math.exp(-t / 0.012), 'sine', 0.25);
    shape(pop, strike(0.001, 0.03));
    place(bus, pop, 0, 0.8, 0);
    const string = pluck(0.6, midiHz(60), 0.994, rng, 0.5);
    shape(string, (t) => Math.exp(-t / 0.18));
    place(bus, string, 0.004, 0.45, 0);
  });
}

function lootBreak(variant: number): Stereo {
  const seed = 11400 + variant;
  return oneShot(0.9, seed, SMALL_ROOM, (bus, rng) => {
    place(bus, crack(rng, 0.06, 0.008, 4000), 0, 0.7, 0);
    place(bus, subDrop(0.35, 180, 60, 0.02, 0.07), 0, 0.7, 0);
    mixStereo(
      bus,
      widen(shards(rng, 0.6, 1600 * (variant === 1 ? 1 : 1.2), 8, 3), 1, seed),
      0.004,
      0.35
    );
  });
}

function satelliteCollect(): Stereo {
  return oneShot(1.2, 11500, HALL, (bus, rng) => {
    const swoop = noise(0.4, rng);
    filter(swoop, 'bandpass', (t) => 800 * 8 ** (t / 0.3), 3);
    shape(
      swoop,
      envelope([
        [0, 0],
        [0.25, 1],
        [0.35, 0],
      ])
    );
    mixStereo(bus, widen(swoop, 1, 11501), 0, 0.35);
    [67, 72, 79].forEach((midi, k) => {
      const bell = fm(0.8, midiHz(midi), 2, (t) => 1.6 * Math.exp(-t / 0.08) + 0.2);
      shape(bell, strike(0.001, 0.3));
      place(bus, bell, 0.22 + k * 0.07, 0.35, (k - 1) * 0.4);
    });
    const blip = oscillator(0.05, 2400, 'square', 0);
    filter(blip, 'lowpass', 5000, 0.7);
    shape(blip, strike(0.001, 0.015));
    place(bus, blip, 0.2, 0.15, 0);
  });
}

function satelliteEquip(): Stereo {
  return oneShot(1, 11600, SMALL_ROOM, (bus, rng) => {
    const servo = oscillator(0.25, (t) => 420 + 600 * t, 'saw', rng.next());
    filter(servo, 'lowpass', 1600, 2);
    shape(
      servo,
      envelope([
        [0, 0],
        [0.03, 1],
        [0.2, 0],
      ])
    );
    place(bus, servo, 0, 0.18, 0);
    place(bus, clampClank(rng, 900), 0.2, 0.4, 0);
    [60, 67].forEach((midi, k) => {
      const bell = fm(0.7, midiHz(midi + 12), 2, (t) => 1.4 * Math.exp(-t / 0.06) + 0.2);
      shape(bell, strike(0.001, 0.25));
      place(bus, bell, 0.22 + k * 0.09, 0.35, k === 0 ? -0.3 : 0.3);
    });
  });
}

function satelliteBreak(): Stereo {
  return oneShot(1.4, 11700, HALL, (bus, rng) => {
    place(bus, crack(rng, 0.08, 0.01, 4500), 0, 0.8, 0);
    const spark = crackle(0.8, 2200, rng);
    filter(spark, 'highpass', 2500, 0.7);
    shape(spark, (t) => Math.exp(-t / 0.18));
    mixStereo(bus, widen(spark, 1, 11701), 0, 0.4);
    const zap = oscillator(0.6, (t) => 80 + 2200 * Math.exp(-t / 0.08), 'saw', rng.next());
    crush(shape(zap, strike(0.001, 0.12)), 5, 3);
    filter(zap, 'lowpass', 4000, 0.8);
    place(bus, zap, 0, 0.22, 0);
    mixStereo(bus, widen(shards(rng, 0.8, 1800, 10, 3), 1, 11702), 0.01, 0.3);
    place(bus, subDrop(0.6, 120, 40, 0.04, 0.15), 0, 0.8, 0);
  });
}

// ---------------------------------------------------------------------------
// Flight feedback
// ---------------------------------------------------------------------------

function contourLock(): Stereo {
  return oneShot(0.9, 12000, HALL, (bus, rng) => {
    const sweep = supersaw(0.35, (t) => 220 + 440 * Math.min(1, t / 0.12), 3, 10, rng);
    filter(sweep, 'lowpass', (t) => 400 + 4800 * Math.min(1, t / 0.12), 2.5);
    shape(
      sweep,
      envelope([
        [0, 0],
        [0.1, 1],
        [0.3, 0],
      ])
    );
    mixStereo(bus, widen(sweep, 0.8, 12001), 0, 0.3);
    [76, 83].forEach((midi, k) => {
      const blip = oscillator(0.12, midiHz(midi), 'square', 0);
      filter(blip, 'lowpass', 4000, 0.8);
      shape(blip, strike(0.002, 0.04));
      place(bus, blip, 0.1 + k * 0.06, 0.22, k === 0 ? -0.25 : 0.25);
    });
    place(bus, crack(rng, 0.03, 0.003, 6000), 0.1, 0.3, 0);
    place(bus, subDrop(0.3, 120, 55, 0.02, 0.07), 0.1, 0.5, 0);
  });
}

function contourRelease(): Stereo {
  return oneShot(0.6, 12100, SMALL_ROOM, (bus, rng) => {
    const sweep = supersaw(0.3, (t) => 520 - 300 * Math.min(1, t / 0.2), 3, 10, rng);
    filter(sweep, 'lowpass', (t) => 3200 - 2600 * Math.min(1, t / 0.2), 1.5);
    shape(
      sweep,
      envelope([
        [0, 0],
        [0.02, 1],
        [0.25, 0],
      ])
    );
    mixStereo(bus, widen(sweep, 0.8, 12101), 0, 0.25);
  });
}

function contourFlick(): Stereo {
  return oneShot(0.7, 12200, SMALL_ROOM, (bus, rng) => {
    const whoosh = noise(0.35, rng);
    filter(whoosh, 'bandpass', (t) => 600 * 10 ** (t / 0.25), 2);
    shape(
      whoosh,
      envelope([
        [0, 0],
        [0.18, 1],
        [0.3, 0],
      ])
    );
    mixStereo(bus, widen(whoosh, 1, 12201), 0, 0.5);
    const blip = oscillator(
      0.15,
      (t) => midiHz(79) * (1 + 0.5 * Math.min(1, t / 0.05)),
      'triangle',
      0
    );
    shape(blip, strike(0.002, 0.06));
    place(bus, blip, 0.16, 0.3, 0);
  });
}

function contourBlocked(): Stereo {
  return oneShot(0.5, 12300, SMALL_ROOM, (bus, rng) => {
    const buzz = oscillator(0.18, 110, 'square', 0);
    filter(buzz, 'lowpass', 900, 1);
    shape(
      buzz,
      envelope([
        [0, 0],
        [0.005, 1],
        [0.14, 0.6],
        [0.18, 0],
      ])
    );
    place(bus, buzz, 0, 0.35, 0);
    place(bus, subDrop(0.25, 90, 45, 0.02, 0.06), 0, 0.6, 0);
    place(bus, crack(rng, 0.03, 0.004, 2000), 0, 0.3, 0);
  });
}

function boost(variant: number): Stereo {
  const seed = 12400 + variant;
  return oneShot(2, seed, HALL, (bus, rng) => {
    place(bus, subDrop(1, 90, 34, 0.08, 0.35), 0, 1.1, 0);
    const flame = noise(1.4, rng, 'pink');
    filter(flame, 'lowpass', (t) => 600 + 3800 * Math.exp(-t / 0.2), 0.9);
    shape(flame, strike(0.01, 0.4));
    mixStereo(bus, widen(saturate(flame, 2), 1, seed), 0, 0.8);
    const rise = supersaw(1, (t) => midiHz(variant === 1 ? 60 : 62) * (1 + t * 0.5), 5, 14, rng);
    filter(rise, 'lowpass', (t) => 800 + 3000 * t, 1);
    shape(
      rise,
      envelope([
        [0, 0],
        [0.1, 1],
        [0.9, 0],
      ])
    );
    mixStereo(bus, widen(rise, 1, seed + 1), 0.05, 0.12);
    place(bus, crack(rng, 0.06, 0.008, 3500), 0, 0.5, 0);
  });
}

function scan(): Stereo {
  return oneShot(2.6, 12500, SPACE, (bus, rng) => {
    const ping = oscillator(1.2, (t) => 1250 * (1 + 0.04 * Math.exp(-t / 0.02)), 'sine', 0);
    shape(ping, strike(0.002, 0.3));
    place(bus, ping, 0, 0.45, 0);
    const sweep = noise(1.6, rng, 'pink');
    filter(sweep, 'bandpass', (t) => 300 * 20 ** Math.min(1, t / 1.2), 6);
    shape(
      sweep,
      envelope([
        [0, 0],
        [0.2, 1],
        [1.5, 0],
      ])
    );
    mixStereo(bus, widen(sweep, 1, 12501), 0, 0.4);
    [60, 67, 74].forEach((midi, k) => {
      const bell = fm(1, midiHz(midi + 12), 2, (t) => 1.2 * Math.exp(-t / 0.1) + 0.1);
      shape(bell, strike(0.002, 0.45));
      place(bus, bell, 0.12 + k * 0.13, 0.2, (k - 1) * 0.5);
    });
  });
}

function respawn(): Stereo {
  return oneShot(3, 12600, SPACE, (bus, rng) => {
    const swell = noise(0.8, rng, 'pink');
    filter(swell, 'lowpass', (t) => 200 * 40 ** (t / 0.7), 1.5);
    shape(swell, (t) => (t / 0.8) ** 2.5);
    mixStereo(bus, widen(swell, 1, 12601), 0, 0.5);
    for (const midi of [48, 55, 60, 64, 67, 74]) {
      const stab = supersaw(1.8, midiHz(midi), 5, 14, rng);
      filter(stab, 'lowpass', (t) => 1200 + 3800 * Math.exp(-t / 0.3), 0.9);
      shape(stab, strike(0.006, 0.6));
      mixStereo(bus, widen(stab, 1, 12602 + midi), 0.78, 0.09);
    }
    const bell = fm(1.6, midiHz(84), 3.5, (t) => 2 * Math.exp(-t / 0.1) + 0.2);
    shape(bell, strike(0.002, 0.6));
    place(bus, bell, 0.78, 0.25, 0);
    place(bus, subDrop(1.4, 110, 32, 0.06, 0.5), 0.78, 1.1, 0);
    place(bus, crack(rng, 0.05, 0.006, 5000), 0.78, 0.4, 0);
  });
}

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

function uiTick(variant: number): Stereo {
  return oneShot(0.3, 13000 + variant, SMALL_ROOM, (bus, rng) => {
    const tick = oscillator(0.05, variant === 1 ? 2400 : 2000, 'sine', 0);
    shape(tick, strike(0.0005, 0.012));
    place(bus, tick, 0, 0.6, 0);
    place(bus, crack(rng, 0.02, 0.0015, 7000), 0, 0.35, 0);
    const body = oscillator(0.08, variant === 1 ? 600 : 520, 'triangle', 0);
    shape(body, strike(0.001, 0.02));
    place(bus, body, 0, 0.3, 0);
  });
}

function uiSelect(): Stereo {
  return oneShot(0.9, 13100, SMALL_ROOM, (bus, rng) => {
    const servo = oscillator(0.28, (t) => 260 + 700 * Math.min(1, t / 0.2), 'saw', rng.next());
    filter(servo, 'lowpass', 1800, 2);
    shape(
      servo,
      envelope([
        [0, 0],
        [0.03, 1],
        [0.22, 0.5],
        [0.27, 0],
      ])
    );
    place(bus, servo, 0, 0.15, 0);
    place(bus, clampClank(rng, 820), 0.22, 0.45, 0);
    place(bus, subDrop(0.4, 120, 45, 0.02, 0.09), 0.22, 0.75, 0);
    const shine = fm(0.6, midiHz(79), 2, (t) => 1.3 * Math.exp(-t / 0.05) + 0.1);
    shape(shine, strike(0.001, 0.2));
    place(bus, shine, 0.24, 0.18, 0.3);
  });
}

/** Enter Universe: a hard click and a rising whoosh; the score lands the swell. */
function uiConfirm(): Stereo {
  return oneShot(1.4, 13200, HALL, (bus, rng) => {
    place(bus, crack(rng, 0.04, 0.004, 6000), 0, 0.5, 0);
    place(bus, thump(0.5, 140, 50, 0.1), 0, 0.9, 0);
    const whoosh = noise(0.8, rng, 'pink');
    filter(whoosh, 'bandpass', (t) => 300 * 25 ** Math.min(1, t / 0.7), 1.4);
    shape(whoosh, (t) => Math.min(1, t / 0.7) ** 2 * (t > 0.7 ? Math.exp(-(t - 0.7) / 0.04) : 1));
    mixStereo(bus, widen(whoosh, 1, 13201), 0, 0.45);
    [81, 88].forEach((midi, k) => {
      const bell = fm(0.8, midiHz(midi), 2, (t) => 1.4 * Math.exp(-t / 0.05) + 0.15);
      shape(bell, strike(0.001, 0.25));
      place(bus, bell, k * 0.05, 0.25, k === 0 ? -0.3 : 0.3);
    });
  });
}

/** A pointer or focus arriving on a menu control: a soft, airy glass tick. */
function uiHover(variant: number): Stereo {
  return oneShot(0.3, 13050 + variant, SMALL_ROOM, (bus, rng) => {
    const hz = midiHz([88, 91, 93][variant - 1] ?? 88);
    const tick = fm(0.12, hz, 2, (t) => 1.2 * Math.exp(-t / 0.01));
    shape(tick, strike(0.0008, 0.03));
    place(bus, tick, 0, 0.5, 0);
    const air = noise(0.06, rng);
    filter(air, 'highpass', 6000, 0.7);
    shape(air, strike(0.001, 0.012));
    place(bus, air, 0, 0.3, 0);
  });
}

function warning(): Stereo {
  return oneShot(1.4, 13300, HALL, (bus) => {
    [74, 67].forEach((midi, k) => {
      const tone = oscillator(0.28, midiHz(midi), 'triangle', 0);
      shape(
        tone,
        envelope([
          [0, 0],
          [0.01, 1],
          [0.22, 0.7],
          [0.28, 0],
        ])
      );
      place(bus, tone, k * 0.26, 0.5, 0);
    });
  });
}

/** A trap arming nearby: a fast, rising two-tone pulse with a hard edge, readable under combat. */
function trapWarning(): Stereo {
  return oneShot(1.3, 13400, SMALL_ROOM, (bus, rng) => {
    for (let pulse = 0; pulse < 4; pulse++) {
      const midi = pulse % 2 === 0 ? 76 : 83;
      const tone = oscillator(0.12, (t) => midiHz(midi) * (1 + (0.04 * t) / 0.12), 'square', 0);
      filter(tone, 'lowpass', 3200, 1.2);
      shape(
        tone,
        envelope([
          [0, 0],
          [0.004, 1],
          [0.09, 0.8],
          [0.12, 0],
        ])
      );
      place(bus, tone, pulse * 0.15, 0.32, pulse % 2 === 0 ? -0.25 : 0.25);
      place(bus, crack(rng, 0.02, 0.002, 5000), pulse * 0.15, 0.2, 0);
    }
    place(bus, subDrop(0.5, 160, 60, 0.02, 0.1), 0, 0.6, 0);
  });
}

// ---------------------------------------------------------------------------
// Loops: rendered past their length, then crossfaded so the seam is silent.
// ---------------------------------------------------------------------------

function engineLoop(heavy: boolean): Stereo {
  const seconds = 2;
  const render = seconds + 0.4;
  const seed = heavy ? 14100 : 14000;
  const rng = new Rng(seed);
  const bus = stereo(render);
  // Every pitched layer completes whole cycles in two seconds.
  const base = heavy ? 55 : 110;
  const whine = supersaw(
    render,
    (t) => base * (1 + 0.004 * Math.sin(2 * Math.PI * 3 * t)),
    3,
    7,
    rng
  );
  filter(whine, 'lowpass', heavy ? 700 : 1700, 1.2);
  mixStereo(bus, widen(whine, 0.6, seed), 0, heavy ? 0.35 : 0.22);
  const harmonic = oscillator(render, base * (heavy ? 1.5 : 4), heavy ? 'saw' : 'triangle', 0);
  filter(harmonic, 'lowpass', heavy ? 600 : 3000, 1);
  place(bus, harmonic, 0, heavy ? 0.12 : 0.06, 0);
  const hiss = noise(render, rng, 'pink');
  filter(hiss, 'bandpass', heavy ? 1400 : 3200, 0.6);
  shape(hiss, (t) => 0.85 + 0.15 * Math.sin(2 * Math.PI * 1.5 * t));
  mixStereo(bus, widen(hiss, 1, seed + 1), 0, heavy ? 0.22 : 0.32);
  const roar = noise(render, rng, 'brown');
  filter(roar, 'lowpass', heavy ? 320 : 220, 0.8, 0, 2);
  filter(roar, 'highpass', 70, 0.7, 0, 2);
  mixStereo(bus, widen(roar, 1, seed + 2), 0, heavy ? 1 : 0.6);
  if (heavy) {
    const growl = fm(render, 55, 0.5, 1.6);
    filter(growl, 'lowpass', 400, 1);
    place(bus, saturate(growl, 2), 0, 0.12, 0);
  }
  // An engine is heard, not felt: it plays for as long as the pilot thrusts, so
  // it keeps out of the sub, which belongs to impacts (the Hauler reads deeper
  // through its harmonics rather than a 55 Hz drone under every flight).
  filter(bus.left, 'highpass', heavy ? 75 : 95, 0.7, 0, 2);
  filter(bus.right, 'highpass', heavy ? 75 : 95, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

function towStrainLoop(): Stereo {
  const seconds = 2;
  const render = seconds + 0.4;
  const rng = new Rng(14200);
  const bus = stereo(render);
  const hum = oscillator(render, 82.5, 'saw', 0);
  filter(hum, 'lowpass', 380, 2);
  shape(hum, (t) => 0.7 + 0.3 * Math.sin(2 * Math.PI * 2.5 * t));
  place(bus, hum, 0, 0.35, 0);
  const groan = noise(render, rng, 'brown');
  filter(groan, 'bandpass', (t) => 240 + 140 * Math.sin(2 * Math.PI * 0.5 * t), 5);
  mixStereo(bus, widen(groan, 1, 14201), 0, 1.4);
  const creak = crackle(render, 30, rng);
  filter(creak, 'bandpass', 900, 2);
  mixStereo(bus, widen(creak, 1, 14202), 0, 0.5);
  const sing = oscillator(render, 660, 'sine', 0);
  shape(sing, (t) => 0.5 + 0.5 * Math.sin(2 * Math.PI * 1 * t));
  place(bus, sing, 0, 0.04, 0);
  // The strain sits over the sub, so a towed rock's smash owns the low end.
  filter(bus.left, 'highpass', 90, 0.7, 0, 2);
  filter(bus.right, 'highpass', 90, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * A lit furnace heard from its approach: a breathing burn, the draught through
 * its grate and spitting embers. It stays above 70 Hz: the pilot spawns beside
 * Town Square, so any sub-bass here would sit under the whole game.
 */
function furnaceRoarLoop(): Stereo {
  const seconds = 2;
  const render = seconds + 0.4;
  const rng = new Rng(14300);
  const bus = stereo(render);
  const draught = noise(render, rng, 'brown');
  filter(draught, 'bandpass', 210, 0.8);
  shape(draught, (t) => 0.8 + 0.2 * Math.sin(2 * Math.PI * 1.5 * t));
  mixStereo(bus, widen(draught, 1, 14301), 0, 1);
  // The burn breathes: a band of pink noise whose centre swells once a second.
  const burn = noise(render, rng, 'pink');
  filter(burn, 'bandpass', (t) => 560 + 280 * Math.sin(2 * Math.PI * 1 * t), 0.9);
  shape(burn, (t) => 0.65 + 0.35 * Math.sin(2 * Math.PI * 1 * t + 0.6));
  mixStereo(bus, widen(burn, 1, 14302), 0, 0.8);
  const hiss = noise(render, rng, 'white');
  filter(hiss, 'highpass', 3800, 0.7);
  mixStereo(bus, widen(hiss, 1, 14303), 0, 0.06);
  const embers = crackle(render, 18, rng);
  filter(embers, 'bandpass', 2600, 1.2);
  mixStereo(bus, widen(embers, 1, 14304), 0, 0.5);
  filter(bus.left, 'highpass', 70, 0.7);
  filter(bus.right, 'highpass', 70, 0.7);
  return crossfadeLoop(bus, seconds);
}

/** Every effect asset, by id. `variant` is 1-based. */
export const SFX_RECIPES: Record<SfxAssetId, (variant: number) => Stereo> = {
  'laser-scout': (v) => laser(v, false),
  'laser-hauler': (v) => laser(v, true),
  'hit-ice': (v) => hit('ice', v),
  'hit-metal': (v) => hit('metal', v),
  'hit-rubble': (v) => hit('rubble', v),
  'hit-crystal': (v) => hit('crystal', v),
  'break-ice': (v) => rockBreak('ice', v),
  'break-metal': (v) => rockBreak('metal', v),
  'break-rubble': (v) => rockBreak('rubble', v),
  'break-crystal': (v) => rockBreak('crystal', v),
  'explosion-big': (v) => explosion(9300 + v, 1 + v * 0.1, false),
  smash: (v) => smash(v),
  'ship-explode': (v) => explosion(9400 + v, 1.3, true),
  'hull-hit': (v) => hullHit(v),
  'hull-alarm': () => hullAlarm(),
  respawn: () => respawn(),
  'tow-launch': (v) => towLaunch(v),
  'tow-latch': (v) => towLatch(v),
  'tow-release': () => towRelease(),
  'tow-snap': () => towSnap(),
  'furnace-swallow': (v) => furnaceSwallow(v),
  'furnace-reward': () => furnaceReward(),
  'loot-pickup': () => lootPickup(),
  'tap-eject': () => tapEject(),
  'loot-break': (v) => lootBreak(v),
  'satellite-collect': () => satelliteCollect(),
  'satellite-equip': () => satelliteEquip(),
  'satellite-break': () => satelliteBreak(),
  'contour-lock': () => contourLock(),
  'contour-release': () => contourRelease(),
  'contour-flick': () => contourFlick(),
  'contour-blocked': () => contourBlocked(),
  boost: (v) => boost(v),
  scan: () => scan(),
  'ui-tick': (v) => uiTick(v),
  'ui-hover': (v) => uiHover(v),
  'ui-select': () => uiSelect(),
  'ui-confirm': () => uiConfirm(),
  warning: () => warning(),
  'trap-warning': () => trapWarning(),
  'engine-scout': () => engineLoop(false),
  'engine-hauler': () => engineLoop(true),
  'tow-strain': () => towStrainLoop(),
  'furnace-roar': () => furnaceRoarLoop(),
};
