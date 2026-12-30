/**
 * Sound-effect recipes. Each one layers a transient (the click the ear locks
 * onto), a body (the pitch and material), sub weight and a tail, then places
 * the layers in a stereo field with a short generated room.
 */
import {
  LAUNCH_CLOUD_SECONDS,
  LAUNCH_HOLD_SECONDS,
  LAUNCH_HUSH_SECONDS,
  LAUNCH_SWELL_SECONDS,
  PAD_STOP_SECONDS,
  type SfxAssetId,
} from '../../src/audio/soundBank';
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
/** A shot leaves almost nothing behind it. */
const MUZZLE: Room = { decay: 0.22, preDelay: 0.004, mix: 0.1, damping: 9000, lowCut: 600 };
const HALL: Room = { decay: 1.4, preDelay: 0.02, mix: 0.22, damping: 5200, lowCut: 160 };
const SPACE: Room = { decay: 2.4, preDelay: 0.03, mix: 0.26, damping: 4200, lowCut: 140 };

/**
 * The contour of a blow, laid over a layer after its distortion: full for
 * `hold` seconds, then falling with time constant `fall`. Distortion squares
 * off whatever envelope went into it, and a third of a second pinned at the
 * ceiling is heard as a block of noise; a hit is a spike that gets out of the
 * way of its own rubble.
 */
function blow(layer: Mono, hold: number, fall: number): Mono {
  return shape(layer, (t) => Math.exp(-Math.max(0, t - hold) / fall));
}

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
 * A shot is energy let go and everything it hits is matter giving way, so the two are opposite
 * shapes: the shot is tight and bright and its pitch only ever climbs, while the falling sweep belongs to impacts.
 * A crushed noise burst carries the attack, a doubled square
 * bolt snaps up a fifth as it leaves the muzzle, an FM ring
 * gives it metal and a hard 3-8 kHz snap gives it a front edge. A dry knock at one pitch is its recoil.
 * It is over in a tenth of a second and never sings on its
 * own, so nineteen shots in a row read as gunfire, not a synth line.
 */
function laser(variant: number, heavy: boolean): Stereo {
  const seed = (heavy ? 7100 : 7000) + variant;
  const pitch = [1, 1.06, 0.95, 1.12][variant - 1] ?? 1;
  return oneShot(heavy ? 0.42 : 0.3, seed, MUZZLE, (bus, rng) => {
    const seconds = heavy ? 0.34 : 0.22;
    const from = (heavy ? 330 : 1150) * pitch;
    const climb = (t: number) => from * (1 + 0.5 * (1 - Math.exp(-t / (heavy ? 0.03 : 0.018))));
    const bolt = heavy
      ? supersaw(seconds, climb, 4, 22, rng)
      : sum(seconds, [
          [oscillator(seconds, climb, 'square', rng.next()), 0.7],
          [oscillator(seconds, (t) => climb(t) * 1.012, 'saw', rng.next()), 0.5],
        ]);
    // It opens as it goes, so the last thing heard of it is its brightest.
    filter(bolt, 'lowpass', (t) => (heavy ? 1800 : 3200) + 60_000 * t, 1.2);
    shape(bolt, strike(0.0008, heavy ? 0.045 : 0.026));
    const ring = fm(
      seconds,
      (t) => climb(t) * (heavy ? 3 : 1.5),
      1.41,
      (t) => 3.2 * Math.exp(-t / 0.025)
    );
    shape(ring, strike(0.0008, heavy ? 0.035 : 0.022));
    // The blast: broadband grit held in one bright band, bit-crushed for edge.
    const blast = noise(seconds, rng);
    filter(blast, 'bandpass', heavy ? 2600 : 4200, 0.8);
    crush(shape(blast, strike(0.0005, heavy ? 0.034 : 0.02)), heavy ? 5 : 6, heavy ? 3 : 2);
    const click = crack(rng, 0.04, 0.005, heavy ? 4200 : 5600);
    saturate(click, 3);
    // The recoil: a dry knock in the low mids, where a small speaker still moves.
    const kick = oscillator(seconds, heavy ? 128 : 205, 'triangle', 0.25);
    shape(kick, strike(0.0008, heavy ? 0.045 : 0.022));
    saturate(kick, 2.4);
    const core = sum(seconds, [
      [bolt, heavy ? 0.5 : 0.42],
      [ring, 0.26],
      [blast, heavy ? 0.55 : 0.45],
      [click, 0.95],
    ]);
    saturate(core, heavy ? 2 : 1.4);
    place(bus, core, 0, 1, 0);
    if (heavy) {
      // The Hauler's bolt shoves air: a short low body under it.
      const body = noise(0.2, rng, 'brown');
      filter(body, 'lowpass', 700, 1);
      shape(body, strike(0.002, 0.045));
      place(bus, body, 0, 0.6, 0);
    }
    place(bus, kick, 0, heavy ? 0.95 : 0.6, 0);
    // Its front: a spark of 2-6 kHz, the band the score leaves open, so every shot starts on an edge.
    const spark = noise(0.05, rng);
    filter(spark, 'bandpass', heavy ? 2800 : 3600, 0.7);
    saturate(shape(spark, strike(0.0003, heavy ? 0.012 : 0.008)), 5);
    place(bus, spark, 0, heavy ? 0.9 : 0.75, 0);
    const zip = oscillator(0.05, (t) => pitch * (2400 + 60_000 * t), 'square', rng.next());
    shape(zip, strike(0.0003, 0.007));
    place(bus, zip, 0, heavy ? 0.3 : 0.24, 0);
    eq(bus, 'highshelf', 6000, 0.7, 2);
  });
}

// ---------------------------------------------------------------------------
// Mining hits and rock breaks, one voice per mineral
// ---------------------------------------------------------------------------

type Mineral = 'ice' | 'metal' | 'rubble' | 'crystal';
const MINERALS: readonly Mineral[] = ['ice', 'metal', 'rubble', 'crystal'];

/** Each mineral's chip knock: its pitch, and the ratio and level of its modes. */
const CHIP_KNOCK_HZ: Record<Mineral, number> = { ice: 310, metal: 235, rubble: 165, crystal: 350 };
const CHIP_KNOCK: Record<Mineral, ReadonlyArray<readonly [number, number]>> = {
  ice: [
    [1, 0.6],
    [1.72, 0.3],
  ],
  metal: [
    [1, 0.6],
    [1.41, 0.35],
    [2.2, 0.2],
  ],
  rubble: [
    [1, 0.75],
    [1.33, 0.4],
  ],
  crystal: [
    [1, 0.5],
    [1.5, 0.35],
  ],
};

function hit(mineral: Mineral, variant: number): Stereo {
  const seed = 8000 + variant * 13 + MINERALS.indexOf(mineral) * 101;
  // Four takes a minor third apart in spread, so round-robin never repeats a shape.
  const detune = [1, 1.12, 0.9, 1.05][variant - 1] ?? 1;
  return oneShot(
    mineral === 'crystal' ? 1 : 0.75,
    seed,
    mineral === 'crystal' ? HALL : SMALL_ROOM,
    (bus, rng) => {
      const seconds = 0.6;
      // Every chip shares a light crunch and thump; the mineral's own voice
      // leads, so glassy ice, ringing metal, dull rubble and chiming crystal
      // tell themselves apart by ear.
      place(
        bus,
        crunch(rng, 0.12, 0.012 + variant * 0.002, 3600 * detune),
        0,
        0.45,
        rng.range(-0.2, 0.2)
      );
      place(bus, crack(rng, 0.04, 0.003, 7000), 0, 0.4, 0);
      place(bus, thump(0.16, 300 * detune, 165, 0.035), 0, mineral === 'rubble' ? 0.5 : 0.3, 0);
      mixStereo(bus, widen(rattle(rng, 0.35, 900, 1800, 9000), 1, seed + 7), 0.01, 0.15);
      // The knock in the rock's chest, 150-400 Hz, that gives a chip its size.
      const knock = modes(
        0.3,
        CHIP_KNOCK[mineral].map(([ratio, gain], k) => ({
          frequency: CHIP_KNOCK_HZ[mineral] * detune * ratio,
          gain,
          decay: 0.075 - k * 0.018,
        })),
        rng,
        (t) => 1 + 0.18 * Math.exp(-t / 0.012)
      );
      place(bus, saturate(shape(knock, strike(0.0008, 0.07)), 2.2), 0, 0.8, 0);
      if (mineral === 'ice') {
        // A tumbler flicked with a fingernail: two high, clear modes, then splinters.
        const glass = modes(
          seconds,
          [2350, 3890, 5720].map((frequency, k) => ({
            frequency: frequency * detune,
            gain: 0.6 - k * 0.13,
            decay: 0.13 - k * 0.03,
          })),
          rng
        );
        shape(glass, strike(0.0004, 0.16));
        mixStereo(bus, widen(glass, 0.6, seed), 0, 1.5);
        const splinters = shards(rng, seconds, 2900 * detune, 9, 2.4);
        shape(splinters, strike(0.0005, 0.07));
        mixStereo(bus, widen(splinters, 1, seed + 3), 0.004, 0.6);
        const fizz = debris(rng, 0.3, 1400, 5000, 14000, 0.06);
        mixStereo(bus, widen(fizz, 1, seed + 1), 0.004, 0.35);
      } else if (mineral === 'metal') {
        const f = 640 * detune;
        const clang = modes(
          seconds,
          [
            // An anvil: beating pairs, so it rings rough rather than pure.
            { frequency: f, gain: 0.3, decay: 0.2 },
            { frequency: f * 2.1, gain: 0.4, decay: 0.24 },
            { frequency: f * 2.13, gain: 0.35, decay: 0.24 },
            { frequency: f * 3.62, gain: 0.34, decay: 0.17 },
            { frequency: f * 5.4, gain: 0.22, decay: 0.1 },
            { frequency: f * 8.93, gain: 0.14, decay: 0.05 },
          ],
          rng
        );
        shape(clang, strike(0.0004, 0.26));
        saturate(clang, 2);
        mixStereo(bus, widen(clang, 0.5, seed), 0, 1.35);
        place(bus, debris(rng, 0.2, 700, 2500, 9000, 0.05), 0.003, 0.3, 0.2);
      } else if (mineral === 'rubble') {
        const thud = noise(0.3, rng, 'brown');
        filter(thud, 'lowpass', 1300 * detune, 1.2);
        shape(thud, strike(0.001, 0.05));
        place(bus, thud, 0, 0.9, 0);
        // Dry and dead: a clack of stone at 1-2 kHz with nothing ringing after it, then grit.
        for (const [at, hz, level] of [
          [0, 1150, 1.6],
          [0.021, 1720, 1],
          [0.05, 940, 0.7],
        ] as const) {
          const clack = noise(0.05, rng);
          filter(clack, 'bandpass', hz * detune, 2.2);
          saturate(shape(clack, strike(0.0004, 0.007)), 3);
          place(bus, clack, at, level, rng.range(-0.3, 0.3));
        }
        const gravel = debris(rng, 0.45, 900, 800, 6000, 0.12);
        mixStereo(bus, widen(gravel, 1, seed), 0.01, 0.8);
      } else {
        const notes = [81, 84, 88, 86];
        const hz = midiHz(notes[(variant - 1) % notes.length] ?? 84);
        const bell = fm(1, hz, 3.5, (t) => 3 * Math.exp(-t / 0.06) + 0.3);
        shape(bell, strike(0.0006, 0.22));
        const sparkle = shards(rng, 1, hz * 2, 6, 2.5);
        shape(sparkle, strike(0.0005, 0.14));
        mixStereo(bus, widen(bell, 0.6, seed), 0, 1.3);
        mixStereo(bus, widen(sparkle, 1, seed + 2), 0.003, 0.6);
      }
      eq(bus, 'highshelf', 5000, 0.7, 3);
    }
  );
}

/**
 * Impacts are assembled in the game from separate layers rather than baked
 * as one file, so a break, a towed-rock smash and a hull hit each pick their
 * own set (see `src/audio/cues.ts`) and a rock's size can lower the body's
 * pitch and stretch its debris without touching the crack:
 *
 *   impact-crack   the 2-6 kHz transient, attack under 5 ms
 *   body-<mineral> the pitched body, 150-600 Hz, the material's voice
 *   impact-sub     a short 45-110 Hz push of air
 *   debris-<mineral> 300-900 ms of gravel, clatter, tinkle or glitter
 *   break-boom     the 44-100 Hz drop only a break has
 *   collapse-<mineral> a second and a half of the broken rock coming down
 *   burst-<mineral> the rock tearing apart: a distorted 120-600 Hz roar, grit and rubble
 *   shatter-<mineral> what the ear names the mineral by as it goes: a pane, a chime, a crunch, a clang
 *   boom           a big blast's fireball and shockwave
 *   hull-plate     the pilot's own hull denting
 */

function impactCrack(variant: number): Stereo {
  const seed = 9000 + variant;
  const centre = [3200, 4100, 2700, 4800, 3600, 5400][variant - 1] ?? 3800;
  return oneShot(0.3, seed, SMALL_ROOM, (bus, rng) => {
    const click = noise(0.02, rng);
    filter(click, 'highpass', 2000, 0.7);
    shape(click, strike(0.0002, 0.0025));
    place(bus, click, 0, 0.9, 0);
    const snap = noise(0.16, rng);
    filter(snap, 'bandpass', centre, 1.3);
    filter(snap, 'highpass', 1800, 0.7);
    crush(saturate(shape(snap, strike(0.0006, 0.012 + variant * 0.002)), 3), 7, 2);
    place(bus, snap, 0, 1, rng.range(-0.15, 0.15));
    const spray = crackle(0.12, 3000, rng);
    filter(spray, 'bandpass', centre * 1.3, 0.8);
    shape(spray, (t) => Math.exp(-t / 0.025));
    mixStereo(bus, widen(spray, 1, seed + 1), 0.002, 0.55);
  });
}

/**
 * The first 25 ms of anything that matters: a square slap of the whole band, from a fist at 170 Hz to grit at 9 kHz,
 * pinned flat and then gone. It carries no tail and names no mineral; what it is laid over does. A blow that
 * stands on it is several dB taller than its own body, so it is heard as struck and not as switched on.
 */
function impactFront(variant: number): Stereo {
  const seed = 9050 + variant;
  const hold = [0.013, 0.015, 0.012, 0.016][variant - 1] ?? 0.014;
  const flat = (t: number) => Math.min(1, t / 0.0006) * Math.exp(-Math.max(0, t - hold) / 0.005);
  return oneShot(0.09, seed, null, (bus, rng) => {
    const slap = noise(0.09, rng);
    filter(slap, 'highpass', 500, 0.7);
    filter(slap, 'peak', 2600 + 300 * variant, 0.8, 7);
    shape(saturate(slap, 4), flat);
    mixStereo(bus, widen(slap, 0.25, seed), 0, 0.8);
    const fist = oscillator(0.09, (t) => 120 + 160 * Math.exp(-t / 0.008), 'sine', 0.25);
    shape(
      saturate(fist, 3),
      (t) => Math.min(1, t / 0.0008) * Math.exp(-Math.max(0, t - hold) / 0.012)
    );
    place(bus, fist, 0, 0.7, 0);
  });
}

/**
 * The push of air under a hit. Short on purpose: it is gone within a fifth of
 * a second, so it weights the burst rather than sounding as a low note.
 */
function impactSub(variant: number): Stereo {
  const seed = 9100 + variant;
  const from = [104, 96, 112, 100][variant - 1] ?? 100;
  const to = [52, 47, 57, 49][variant - 1] ?? 50;
  return oneShot(0.3, seed, null, (bus) => {
    const drop = oscillator(0.3, (t) => to + (from - to) * Math.exp(-t / 0.03), 'sine', 0.25);
    shape(drop, (t) => Math.min(1, t / 0.0015) * Math.exp(-t / (0.055 + variant * 0.004)));
    // Its second harmonic lets a small speaker hint at the weight.
    saturate(drop, 1.9);
    place(bus, drop, 0, 1, 0);
  });
}

/**
 * The drop under a towed rock's smash, and under nothing else: a sine falling
 * from 95 to 36 Hz within a tenth of a second, at its deepest there and gone over
 * the third after it, driven until its harmonics reach a small speaker.
 */
function smashDrop(variant: number): Stereo {
  const seed = 9130 + variant;
  const floor = [36, 39, 34][variant - 1] ?? 36;
  return oneShot(1.5, seed, null, (bus, rng) => {
    const fall = oscillator(1.4, (t) => floor + 62 * Math.exp(-t / 0.018), 'sine', 0.25);
    // It blooms over 6 ms: the burst has the first instant, and the deepest of it is spent within a tenth of a second.
    shape(
      fall,
      (t) =>
        (0.35 + 0.65 * Math.min(1, t / 0.006)) *
        Math.min(1, t / 0.0015) *
        Math.exp(-Math.max(0, t - 0.03) / 0.11)
    );
    saturate(fall, 2);
    place(bus, fall, 0, 1, 0);
    // Air shoved out of the way: a dark push that keeps the drop from reading as a note.
    const push = noise(0.9, rng, 'brown');
    filter(push, 'lowpass', (t) => 70 + 260 * Math.exp(-t / 0.09), 0.9);
    shape(push, (t) => Math.min(1, t / 0.002) * Math.exp(-t / 0.2));
    place(bus, saturate(push, 2), 0, 0.7, 0);
  });
}

/**
 * The weight a chip puts into a deposit: one dry knock in the rock's chest,
 * 150-420 Hz, where a phone still plays it.
 */
function chipKnock(variant: number): Stereo {
  const seed = 9160 + variant;
  const tune = [1, 1.09, 0.93, 1.04][variant - 1] ?? 1;
  return oneShot(0.4, seed, SMALL_ROOM, (bus, rng) => {
    const body = oscillator(
      0.3,
      (t) => 185 * tune * (1 + 0.9 * Math.exp(-t / 0.014)),
      'sine',
      0.25
    );
    shape(body, (t) => Math.min(1, t / 0.001) * Math.exp(-t / 0.045));
    place(bus, saturate(body, 2.8), 0, 1, 0);
    const chest = noise(0.3, rng, 'pink');
    filter(chest, 'bandpass', (t) => 330 * tune * (0.8 + 0.8 * Math.exp(-t / 0.02)), 1.5);
    saturate(shape(chest, strike(0.0008, 0.035)), 4);
    place(bus, chest, 0, 0.9, 0);
    for (let k = 0; k < 3; k++) {
      const slip = noise(0.12, rng, 'pink');
      filter(slip, 'bandpass', rng.range(320, 700), 2.4);
      saturate(shape(slip, strike(0.001, 0.016)), 3);
      place(bus, slip, 0.04 + 0.035 * k, 0.4 * 0.7 ** k, rng.range(-0.5, 0.5));
    }
  });
}

/**
 * What the pilot's own blow does to a rock: a soft push at 60-100 Hz, over in a twentieth of a
 * second, felt in the seat rather than heard. `cues.ts` lets it grow as the rock
 * gives. The break falls further, longer and louder (`breakBoom`).
 */
function chipThump(variant: number): Stereo {
  const tune = [1, 1.08, 0.93, 1.04][variant - 1] ?? 1;
  return oneShot(0.16, 9210 + variant, null, (bus) => {
    const push = oscillator(0.14, (t) => tune * (62 + 40 * Math.exp(-t / 0.018)), 'sine', 0.25);
    shape(push, (t) => Math.min(1, t / 0.002) * Math.exp(-Math.max(0, t - 0.022) / 0.02));
    place(bus, saturate(push, 1.8), 0, 1, 0);
  });
}

/**
 * The deep half of a rock coming apart, and of nothing gentler: a sine
 * falling from 100 to 44 Hz over a quarter of a second, driven until its
 * harmonics fill 100-400 Hz for a small speaker, inside a push of dark air. A
 * smash falls further and longer (`smashDrop`).
 */
function breakBoom(variant: number): Stereo {
  const seed = 9110 + variant;
  const tune = [1, 0.92, 1.08, 0.97][variant - 1] ?? 1;
  return oneShot(1.1, seed, null, (bus, rng) => {
    const fall = oscillator(1, (t) => tune * (44 + 62 * Math.exp(-t / 0.035)), 'sine', 0.25);
    shape(fall, (t) => Math.min(1, t / 0.0015) * Math.exp(-Math.max(0, t - 0.06) / 0.17));
    saturate(fall, 3);
    place(bus, fall, 0, 1, 0);
    const chest = noise(0.5, rng, 'brown');
    filter(chest, 'bandpass', (t) => tune * (150 + 260 * Math.exp(-t / 0.05)), 0.9);
    shape(chest, (t) => Math.min(1, t / 0.001) * Math.exp(-t / 0.09));
    mixStereo(bus, widen(saturate(chest, 4), 0.4, seed), 0, 0.7);
  });
}

/**
 * What each mineral falls as once it is broken: how its rubble's pitch and
 * grit sit (Hz), and how much of it is stone against ringing or glass.
 */
const COLLAPSE: Record<
  Mineral,
  { chunk: readonly [number, number]; grit: number; stones: number; ring: number }
> = {
  rubble: { chunk: [170, 620], grit: 1500, stones: 1, ring: 0 },
  metal: { chunk: [200, 760], grit: 2300, stones: 0.75, ring: 0.6 },
  ice: { chunk: [380, 1100], grit: 5200, stones: 0.6, ring: 0.75 },
  crystal: { chunk: [300, 980], grit: 4300, stones: 0.6, ring: 0.8 },
};

/**
 * The rock coming down after it breaks: a second and a half of pieces thrown
 * wide and tumbling, falling away from the first of them, so the break is a blow
 * with a trail and never a block of noise. Stone falls as knocks and gravel, metal clatters on its own plate, ice
 * showers as splinters and crystal as chimes.
 */
function rockCollapse(mineral: Mineral, variant: number): Stereo {
  const seed = 9400 + variant * 13 + MINERALS.indexOf(mineral) * 67;
  const voice = COLLAPSE[mineral];
  const length = 1.55;
  return oneShot(length + 0.25, seed, { ...SMALL_ROOM, decay: 0.8, mix: 0.14 }, (bus, rng) => {
    const settle = (t: number) =>
      Math.min(1, t / 0.03) * Math.exp(-t / 0.34) * Math.max(0, 1 - (t / length) ** 6);
    const tumble = grain(length, 0.048, rng);
    const slide = noise(length, rng, 'pink');
    filter(
      slide,
      'bandpass',
      (t) => Math.sqrt(voice.chunk[0] * voice.chunk[1]) * (1.5 - 0.5 * t),
      0.8
    );
    shape(slide, (t) => settle(t) * (0.2 + 0.8 * tumble(t)));
    mixStereo(bus, widen(saturate(slide, 4), 1, seed), 0, 0.5 + 0.3 * voice.stones);
    const grit = crackle(length, 1300, rng);
    filter(grit, 'bandpass', voice.grit, 0.6);
    shape(grit, (t) => settle(t) * (0.35 + 0.65 * tumble(t + 0.02)));
    mixStereo(bus, widen(grit, 1, seed + 1), 0, 2.4);
    let at = 0.03;
    for (let k = 0; at < length - 0.2; k++) {
      const level = settle(at + 0.03) * rng.range(0.6, 1);
      const pan = rng.range(-0.95, 0.95);
      const piece = noise(0.16, rng, 'pink');
      filter(piece, 'bandpass', rng.range(...voice.chunk), 2.2);
      saturate(shape(piece, strike(0.0008, rng.range(0.014, 0.04))), 4);
      place(bus, piece, at, 1.1 * voice.stones * level, pan);
      if (mineral === 'metal') {
        const f = rng.range(700, 2300);
        const plate = modes(
          0.5,
          [1, 1.53, 2.71, 4.4].map((ratio, n) => ({
            frequency: f * ratio,
            gain: 0.5 - n * 0.1,
            decay: 0.16 - n * 0.03,
          })),
          rng
        );
        place(bus, saturate(plate, 1.8), at + 0.004, voice.ring * level * 0.7, pan);
      } else if (mineral === 'ice') {
        for (let n = 0; n < 2; n++) {
          const splinter = oscillator(0.1, rng.range(2400, 6800), 'sine', rng.next());
          shape(splinter, strike(0.0003, rng.range(0.015, 0.05)));
          place(bus, splinter, at + n * 0.017, voice.ring * level * 0.42, -pan * (n ? 1 : -1));
        }
      } else if (mineral === 'crystal') {
        const note = [81, 84, 88, 91, 93, 96][Math.floor(rng.range(0, 6))] ?? 88;
        const chime = fm(0.4, midiHz(note), 3.5, (t) => 1.6 * Math.exp(-t / 0.03) + 0.2);
        place(bus, shape(chime, strike(0.0005, 0.12)), at, voice.ring * level * 0.45, pan);
      }
      // Thick at first, then each piece further from the last.
      at += 0.034 + 0.013 * k + rng.range(0, 0.02);
    }
    setWidth(bus, 1.7);
  });
}

/**
 * The mineral's signature over a break's crack and boom, the one part of it no other rock has:
 * ice is a pane of glass letting go, crystal a strummed chime (an open C chord, which the game moves to the
 * score's), rubble a dry crunch of gravel and metal a plate ringing after a blow.
 */
function rockShatter(mineral: Mineral, variant: number): Stereo {
  const seed = 9600 + variant * 19 + MINERALS.indexOf(mineral) * 83;
  const tune = [1, 1.08, 0.93][variant - 1] ?? 1;
  if (mineral === 'crystal') {
    // Root, fifth and ninth, never a third, so it sits on any chord. Each take is strummed its own way.
    const chime = [
      [72, 79, 84, 86, 91],
      [84, 79, 86, 91, 96],
      [72, 84, 79, 91, 86],
    ][variant - 1] ?? [72, 79, 84, 86, 91];
    return oneShot(1.9, seed, { ...HALL, mix: 0.18 }, (bus, rng) => {
      chime.forEach((note, k) => {
        const hz = midiHz(note);
        const bell = fm(1.6, hz, 3.5, (t) => 1.9 * Math.exp(-t / 0.035) + 0.18);
        shape(bell, strike(0.0008, 0.42 - 0.05 * k));
        const shimmer = oscillator(1.2, hz * 2.004, 'sine', rng.next());
        shape(shimmer, strike(0.0008, 0.22));
        const pan = [0, -0.6, 0.6, -0.8, 0.8][k] ?? 0;
        place(bus, bell, 0.024 * k, 0.5 - 0.05 * k, pan);
        place(bus, shimmer, 0.024 * k, 0.16, -pan);
      });
      const dust = crackle(0.5, 2600, rng);
      filter(dust, 'highpass', 4600, 0.7);
      mixStereo(bus, widen(shape(dust, strike(0.001, 0.1)), 1, seed), 0, 0.9);
      const edge = noise(0.12, rng);
      filter(edge, 'bandpass', 6400, 0.6);
      mixStereo(bus, widen(saturate(shape(edge, strike(0.0005, 0.018)), 3), 0.8, seed + 8), 0, 0.8);
    });
  }
  return oneShot(mineral === 'rubble' ? 0.8 : 1.3, seed, SMALL_ROOM, (bus, rng) => {
    if (mineral === 'ice') {
      // The pane goes all at once, then again and again as its pieces strike each other.
      for (const [at, level, count] of [
        [0, 1, 13],
        [0.045, 0.6, 7],
        [0.11, 0.5, 7],
        [0.2, 0.35, 5],
      ] as const) {
        const pane = modes(
          0.8,
          Array.from({ length: count }, () => ({
            frequency: tune * rng.range(1700, 7600),
            gain: rng.range(0.12, 0.34),
            decay: rng.range(0.05, 0.24),
          })),
          rng
        );
        shape(pane, strike(0.0004, 0.2));
        mixStereo(bus, widen(pane, 1, seed + count), at + rng.range(0, 0.012), level);
      }
      // Shards falling away, each lower than the last.
      for (let k = 0; k < 11; k++) {
        const t = 0.1 + 0.062 * k + rng.range(0, 0.02);
        const hz = tune * (6200 - 360 * k) * rng.range(0.92, 1.08);
        const shard = oscillator(0.14, hz, 'sine', rng.next());
        shape(shard, strike(0.0004, rng.range(0.02, 0.05)));
        place(bus, shard, t, 0.34 * (1 - k / 15), rng.range(-0.95, 0.95));
      }
      // What rings on is the pane's own note: three glass partials that hold still while the shards fall past them.
      const ring = modes(
        1.2,
        [1, 1.62, 2.43].map((ratio, k) => ({
          frequency: 2310 * tune * ratio,
          gain: 0.5 - 0.12 * k,
          decay: 0.34 - 0.07 * k,
        })),
        rng
      );
      mixStereo(bus, widen(ring, 0.8, seed + 7), 0.004, 0.75);
      // And the first instant is all edge, 3-10 kHz.
      const edge = noise(0.12, rng);
      filter(edge, 'bandpass', 5600, 0.6);
      mixStereo(bus, widen(saturate(shape(edge, strike(0.0005, 0.02)), 3), 0.8, seed + 8), 0, 0.9);
      const spray = crackle(0.5, 4200, rng);
      filter(spray, 'highpass', 4200, 0.7);
      mixStereo(bus, widen(shape(spray, strike(0.0008, 0.06)), 1, seed), 0, 0.7);
    } else if (mineral === 'rubble') {
      let at = 0;
      for (let k = 0; k < 6; k++) {
        const bite = noise(0.16, rng);
        filter(bite, 'bandpass', tune * rng.range(850, 1900), 0.9);
        const teeth = grain(0.16, 0.0036, rng);
        shape(bite, (t) => strike(0.0008, 0.03 + 0.006 * k)(t) * (0.2 + 0.8 * teeth(t)));
        crush(saturate(bite, 5), 5, 3);
        place(bus, bite, at, 0.95 * 0.8 ** k, k === 0 ? 0 : rng.range(-0.7, 0.7));
        at += 0.034 + 0.017 * k + rng.range(0, 0.012);
      }
      const gravel = crackle(0.6, 1900, rng);
      filter(gravel, 'bandpass', 2300 * tune, 0.7);
      mixStereo(bus, widen(shape(gravel, strike(0.002, 0.14)), 1, seed), 0, 1.3);
    } else {
      const f = 392 * tune;
      const plate = modes(
        1.2,
        [1, 1.007, 1.48, 2.11, 2.125, 2.93, 4.18, 5.61].map((ratio, k) => ({
          frequency: f * ratio,
          gain: 0.42 - k * 0.035,
          decay: 0.5 - k * 0.045,
        })),
        rng,
        (t) => 1 + 0.012 * Math.exp(-t / 0.04)
      );
      saturate(shape(plate, strike(0.0006, 0.4)), 1.8);
      mixStereo(bus, widen(plate, 0.7, seed), 0, 0.8);
      place(bus, crack(rng, 0.08, 0.012, 3000), 0, 0.7, 0);
    }
  });
}

/** The struck rock's own voice: dull rubble, ringing metal, glassy ice, chiming crystal. */
function impactBody(mineral: Mineral, variant: number): Stereo {
  const seed = 9200 + variant * 7 + MINERALS.indexOf(mineral) * 53;
  const tune = [1, 1.09, 0.92, 1.18][variant - 1] ?? 1;
  return oneShot(0.9, seed, SMALL_ROOM, (bus, rng) => {
    if (mineral === 'rubble') {
      const thud = noise(0.6, rng, 'brown');
      filter(thud, 'bandpass', 220 * tune, 2.2);
      saturate(shape(thud, strike(0.002, 0.09)), 2.2);
      place(bus, thud, 0, 1.4, 0);
      const rocks = modes(
        0.5,
        [190, 310, 455, 590].map((f, k) => ({
          frequency: f * tune * rng.range(0.96, 1.04),
          gain: 0.5 - k * 0.09,
          decay: 0.09 - k * 0.015,
        })),
        rng
      );
      place(bus, saturate(rocks, 2.4), 0, 0.5, 0);
      const grind = noise(0.4, rng);
      filter(grind, 'bandpass', 900 * tune, 1.4);
      shape(grind, strike(0.003, 0.05));
      mixStereo(bus, widen(grind, 1, seed), 0.003, 0.4);
    } else if (mineral === 'metal') {
      const f = 250 * tune;
      const ring = modes(
        0.9,
        [1, 2.32, 3.86, 5.13, 7.4].map((ratio, k) => ({
          frequency: f * ratio,
          gain: 0.55 - k * 0.09,
          decay: 0.26 - k * 0.04,
        })),
        rng,
        (t) => 1 + 0.01 * Math.exp(-t / 0.05)
      );
      shape(ring, strike(0.0005, 0.16));
      saturate(ring, 1.7);
      mixStereo(bus, widen(ring, 0.5, seed), 0, 0.9);
      const clang = noise(0.2, rng);
      filter(clang, 'bandpass', 1300 * tune, 2);
      shape(clang, strike(0.0005, 0.025));
      place(bus, clang, 0, 0.5, 0);
    } else if (mineral === 'ice') {
      const f = 470 * tune;
      const glass = modes(
        0.7,
        [1, 2.03, 3.41, 4.93, 7.22].map((ratio, k) => ({
          frequency: f * ratio,
          gain: 0.5 - k * 0.07,
          decay: 0.2 - k * 0.03,
        })),
        rng
      );
      shape(glass, strike(0.0004, 0.18));
      mixStereo(bus, widen(glass, 0.7, seed), 0, 0.8);
      const crunchBody = noise(0.3, rng);
      filter(crunchBody, 'bandpass', 520 * tune, 1.8);
      saturate(shape(crunchBody, strike(0.001, 0.04)), 2);
      place(bus, crunchBody, 0, 0.8, 0);
    } else {
      const note = [69, 72, 64, 67][variant - 1] ?? 69;
      const hz = midiHz(note);
      const bell = fm(0.9, hz, 2.4, (t) => 2.2 * Math.exp(-t / 0.05) + 0.25);
      shape(bell, strike(0.0006, 0.16));
      mixStereo(bus, widen(bell, 0.6, seed), 0, 0.8);
      const fifth = fm(0.9, hz * 1.5, 3.5, (t) => 1.5 * Math.exp(-t / 0.04));
      shape(fifth, strike(0.0006, 0.1));
      mixStereo(bus, widen(fifth, 0.9, seed + 1), 0.004, 0.35);
      const knock = noise(0.2, rng, 'brown');
      filter(knock, 'bandpass', 210, 2);
      shape(knock, strike(0.001, 0.05));
      place(bus, knock, 0, 0.9, 0);
    }
  });
}

/** The tail after the hit: 300-900 ms of the rock coming apart across the stereo field. */
function impactDebris(mineral: Mineral, variant: number): Stereo {
  const seed = 9300 + variant * 11 + MINERALS.indexOf(mineral) * 59;
  return oneShot(1.4, seed, SMALL_ROOM, (bus, rng) => {
    const length = 0.75 + variant * 0.05;
    // Every noise bed is `span` long; its decay alone only reaches about -29 dB
    // by then, so a raised cosine over the last 40% carries it to silence
    // rather than cutting a wall across the spectrum.
    const span = length + 0.2;
    const fall = (t: number) =>
      Math.min(1, t / 0.015) *
      Math.exp(-t / (length * 0.38)) *
      (t < span * 0.6
        ? 1
        : 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (t - span * 0.6) / (span * 0.4))));
    if (mineral === 'rubble') {
      const gravel = crackle(span, 1500, rng);
      filter(gravel, 'bandpass', 1800, 0.55);
      mixStereo(bus, widen(shape(gravel, fall), 1, seed), 0, 1);
      const pebbles = crackle(span, 90, rng);
      filter(pebbles, 'bandpass', 1100, 1.5);
      mixStereo(bus, widen(shape(pebbles, fall), 1, seed + 1), 0.02, 1.2);
      for (let k = 0; k < 9; k++) {
        // Stones skipping to rest, each a dull knock of its own.
        const knock = noise(0.06, rng);
        filter(knock, 'bandpass', rng.range(500, 1500), 3);
        shape(knock, strike(0.0005, rng.range(0.008, 0.02)));
        const at = length * (k / 9) ** 1.4 + rng.range(0, 0.03);
        place(bus, knock, at, 1.5 * Math.exp(-at / (length * 0.6)), rng.range(-0.85, 0.85));
      }
      const dust = noise(span, rng, 'pink');
      filter(dust, 'lowpass', (t) => 300 + 2400 * Math.exp(-t * 3), 0.7);
      mixStereo(bus, widen(shape(dust, fall), 1, seed + 2), 0, 0.35);
    } else if (mineral === 'metal') {
      for (let k = 0; k < 8; k++) {
        const f = rng.range(900, 3200);
        const clink = modes(
          0.6,
          [
            { frequency: f, gain: 0.5, decay: 0.16 },
            { frequency: f * 2.71, gain: 0.3, decay: 0.08 },
          ],
          rng
        );
        // Pieces land thick at first and thin out, each quieter than the last.
        const at = length * (k / 8) ** 1.6 + rng.range(0, 0.02);
        place(bus, clink, at, 0.5 * Math.exp(-at / (length * 0.4)), rng.range(-0.85, 0.85));
      }
      const grit = crackle(span, 700, rng);
      filter(grit, 'bandpass', 3000, 0.7);
      mixStereo(bus, widen(shape(grit, fall), 1, seed + 3), 0, 0.6);
    } else if (mineral === 'ice') {
      for (let k = 0; k < 14; k++) {
        const tick = oscillator(0.08, rng.range(2400, 7200), 'sine', rng.next());
        shape(tick, strike(0.0003, rng.range(0.015, 0.06)));
        const at = length * (k / 14) ** 1.5 + rng.range(0, 0.015);
        place(bus, tick, at, 0.4 * Math.exp(-at / (length * 0.4)), rng.range(-0.9, 0.9));
      }
      const fizz = noise(span, rng);
      filter(fizz, 'highpass', 5000, 0.7);
      mixStereo(bus, widen(shape(fizz, fall), 1, seed + 4), 0, 0.3);
    } else {
      const scale = [93, 96, 98, 100, 103, 105];
      for (let k = 0; k < 10; k++) {
        const hz = midiHz(scale[Math.floor(rng.range(0, scale.length))] ?? 96);
        const chime = sum(0.3, [
          [shape(oscillator(0.3, hz, 'sine', 0), strike(0.0005, 0.08)), 0.7],
          [shape(oscillator(0.3, hz * 2.76, 'sine', 0), strike(0.0005, 0.03)), 0.25],
        ]);
        place(bus, chime, 0.02 + k * length * 0.085, 0.3 * (1 - k / 14), (k % 2 ? 1 : -1) * 0.6);
      }
      const shimmer = noise(span, rng);
      filter(shimmer, 'bandpass', 7000, 1.2);
      mixStereo(bus, widen(shape(shimmer, fall), 1, seed + 5), 0, 0.2);
    }
  });
}

/**
 * How each mineral bursts: where its body roars and for how long (time
 * constant, s), what its grit sounds like and how long its rubble falls. Ice
 * snaps high and is gone, rubble slumps low and goes on sliding, metal roars
 * lowest and rings, crystal bursts bright and shimmers.
 */
const BURST: Record<
  Mineral,
  {
    body: number;
    roar: number;
    drive: number;
    chunk: readonly [number, number];
    crunch: number;
    grit: number;
    fall: number;
  }
> = {
  rubble: {
    body: 215,
    roar: 0.12,
    drive: 6,
    chunk: [150, 420],
    crunch: 1500,
    grit: 1300,
    fall: 0.6,
  },
  metal: { body: 180, roar: 0.1, drive: 7, chunk: [170, 520], crunch: 2100, grit: 2600, fall: 0.3 },
  ice: { body: 480, roar: 0.05, drive: 4, chunk: [380, 980], crunch: 4600, grit: 6200, fall: 0.16 },
  crystal: {
    body: 340,
    roar: 0.075,
    drive: 4,
    chunk: [280, 760],
    crunch: 3300,
    grit: 5200,
    fall: 0.34,
  },
};

/** A 0..1 gate that jumps to a new random level every `period` seconds: rock grinding, not hiss. */
function grain(seconds: number, period: number, rng: Rng): (t: number) => number {
  const steps = Array.from({ length: Math.ceil(seconds / period) + 2 }, () => rng.next() ** 2);
  return (t) => {
    const x = t / period;
    const k = Math.floor(x);
    const mix = Math.min(1, (x - k) * 4);
    return (steps[k] ?? 0) * mix + (steps[k - 1] ?? steps[k] ?? 0) * (1 - mix);
  };
}

/**
 * A rock coming apart, the body of every break and smash. It is noise driven
 * into distortion, never a note: a 120-600 Hz roar and a run of chunks letting
 * go over the first fifth of a second, a gritty 1-6 kHz crunch that starts on
 * the same sample, and rubble thinning out across the field. How high, how
 * long and what is left ringing is the mineral's (`BURST`).
 */
function rockBurst(mineral: Mineral, variant: number): Stereo {
  const seed = 9500 + variant * 17 + MINERALS.indexOf(mineral) * 71;
  const voice = BURST[mineral];
  const tune = [1, 0.88, 1.12, 0.95][variant - 1] ?? 1;
  return oneShot(1.9, seed, { ...SMALL_ROOM, decay: 0.7, mix: 0.12 }, (bus, rng) => {
    const roar = noise(0.8, rng, 'pink');
    filter(roar, 'bandpass', (t) => voice.body * tune * (0.8 + 0.7 * Math.exp(-t / 0.05)), 0.8);
    filter(roar, 'highpass', 115, 0.7, 0, 2);
    shape(roar, (t) => Math.min(1, t / 0.0008) * Math.exp(-Math.max(0, t - 0.02) / voice.roar));
    // Driven after its envelope, so the hit is square with grit and the tail cleans up as it falls.
    blow(saturate(roar, voice.drive * 2.2), 0.035, 0.075);
    mixStereo(bus, widen(roar, 0.7, seed), 0, 1);
    let at = 0;
    for (let k = 0; k < 8; k++) {
      const chunk = noise(0.2, rng, 'pink');
      filter(chunk, 'bandpass', rng.range(...voice.chunk) * tune, 1.8);
      shape(chunk, strike(0.0008, rng.range(0.018, 0.045)));
      saturate(chunk, voice.drive * 1.6);
      place(bus, chunk, at, 0.75 * 0.74 ** k, k === 0 ? 0 : rng.range(-0.75, 0.75));
      at += 0.016 + 0.011 * k + rng.range(0, 0.012);
    }
    const crunchy = noise(0.6, rng);
    filter(
      crunchy,
      'bandpass',
      (t) => voice.crunch * tune * (0.75 + 0.5 * Math.exp(-t / 0.06)),
      0.6
    );
    const tear = grain(0.6, 0.0042, rng);
    shape(crunchy, (t) => Math.min(1, t / 0.0006) * Math.exp(-t / 0.075) * (0.35 + 0.65 * tear(t)));
    crush(saturate(crunchy, 5), 6, 2);
    mixStereo(bus, widen(crunchy, 0.9, seed + 1), 0, 1.15);
    // The rubble: grains thinning over a second, coarse first and finer as they go.
    const fall = (t: number) =>
      Math.min(1, t / 0.012) * Math.exp(-t / voice.fall) * Math.max(0, 1 - t / 1.6);
    const grit = crackle(1.6, 900, rng);
    filter(grit, 'bandpass', (t) => voice.grit * tune * (0.7 + 0.6 * Math.min(1, t)), 0.7);
    mixStereo(bus, widen(shape(grit, fall), 1, seed + 2), 0.012, 2.6);
    // Under it the pile sliding: coarse gravel in handfuls, the part a small speaker still plays.
    const slide = noise(1.6, rng, 'pink');
    filter(
      slide,
      'bandpass',
      (t) => Math.sqrt(voice.body * voice.grit) * tune * (1.1 - 0.3 * t),
      0.7
    );
    const handfuls = grain(1.6, 0.021, rng);
    shape(slide, (t) => fall(t) * (0.15 + 0.85 * handfuls(t)));
    mixStereo(bus, widen(saturate(slide, 4), 1, seed + 4), 0.03, 0.85);
    for (let k = 0; k < 9; k++) {
      const t = 0.12 + 1.05 * (k / 9) ** 1.25 + rng.range(0, 0.05);
      const stone = noise(0.14, rng, 'pink');
      filter(stone, 'bandpass', rng.range(voice.chunk[0] * 1.6, voice.chunk[1] * 2.6), 2.6);
      saturate(shape(stone, strike(0.0008, rng.range(0.01, 0.028))), 3);
      place(bus, stone, t, 0.95 * Math.exp(-t / (voice.fall * 1.7)), rng.range(-0.95, 0.95));
    }
    if (mineral === 'ice' || mineral === 'crystal') {
      // Splinters: a spray of glass, unpitched, over the crunch.
      const splinters = crackle(0.9, 3600, rng);
      filter(splinters, 'highpass', 3800, 0.7);
      shape(splinters, (t) => Math.exp(-t / 0.13));
      mixStereo(bus, widen(splinters, 1, seed + 3), 0, 0.4);
    } else if (mineral === 'metal') {
      // Plate tearing: crumpled bands, saturated until they rasp.
      for (let k = 0; k < 5; k++) {
        const crinkle = noise(0.22, rng);
        filter(crinkle, 'bandpass', rng.range(1300, 3600), 2.6);
        saturate(shape(crinkle, strike(0.001, rng.range(0.02, 0.05))), 4);
        place(bus, crinkle, k * rng.range(0.025, 0.05), 0.4, rng.range(-0.7, 0.7));
      }
      // The slab left ringing: low inharmonic modes swelling out from behind the tear.
      const slab = modes(
        1.5,
        [1, 1.47, 2.09, 2.56, 3.93].map((ratio, k) => ({
          frequency: 172 * tune * ratio,
          gain: 0.5 - k * 0.07,
          decay: 0.5 - k * 0.07,
        })),
        rng
      );
      shape(slab, (t) => Math.min(1, t / 0.03));
      mixStereo(bus, widen(saturate(slab, 2), 0.6, seed + 5), 0.01, 0.5);
    }
    if (mineral === 'crystal') {
      // Its lattice goes on singing: glass partials a second long, thrown wide.
      const lattice = modes(
        1.6,
        Array.from({ length: 9 }, () => ({
          frequency: rng.range(1900, 6800),
          gain: rng.range(0.12, 0.3),
          decay: rng.range(0.25, 0.6),
        })),
        rng
      );
      shape(lattice, (t) => Math.min(1, t / 0.02));
      mixStereo(bus, widen(lattice, 1, seed + 6), 0.015, 0.5);
    }
    setWidth(bus, 1.25);
  });
}

/**
 * The blast over a big rock's burst: a fireball of distorted noise falling
 * from bright to dark, a shockwave of air and a rolling rumble. Its weight is
 * its roar between 120 and 700 Hz; the sub layer beside it owns the rest.
 */
function boom(variant: number): Stereo {
  const seed = 9600 + variant;
  return oneShot(2.4, seed, { ...SPACE, mix: 0.16 }, (bus, rng) => {
    const fire = noise(1.4, rng, 'pink');
    filter(fire, 'lowpass', (t) => 5200 * Math.exp(-t / 0.14) + 420, 0.8);
    filter(fire, 'highpass', 110, 0.7, 0, 2);
    const churn = grain(1.4, 0.011, rng);
    shape(
      fire,
      (t) =>
        Math.min(1, t / 0.001) * Math.exp(-t / (0.17 + variant * 0.02)) * (0.55 + 0.45 * churn(t))
    );
    blow(saturate(fire, 9), 0.05, 0.14);
    mixStereo(bus, widen(fire, 0.9, seed), 0, 1);
    mixStereo(bus, widen(shockwave(rng, 0.7, 7500, 320), 1, seed + 1), 0, 0.8);
    const roll = noise(2, rng, 'brown');
    filter(roll, 'bandpass', (t) => 260 - 90 * Math.min(1, t / 1.4), 0.8);
    const tumble = grain(2, 0.07, rng);
    shape(roll, (t) => Math.min(1, t / 0.02) * Math.exp(-t / 0.5) * (0.4 + 0.6 * tumble(t)));
    mixStereo(bus, widen(saturate(roll, 2.5), 1, seed + 2), 0.02, 0.5);
    place(bus, thump(0.3, 110, 48, 0.06), 0, 0.35, 0);
    setWidth(bus, 1.35);
  });
}

/**
 * The rest of a smash: boulders tumbling away for two seconds. Knocks of
 * distorted rock slowing and spreading across the field, a grinding rumble
 * under them that reaches down to 45 Hz, and gravel raining after.
 */
function smashRoll(variant: number): Stereo {
  const seed = 9650 + variant;
  return oneShot(2.8, seed, { ...SPACE, mix: 0.14 }, (bus, rng) => {
    const grind = noise(2.4, rng, 'brown');
    filter(grind, 'bandpass', (t) => 230 - 70 * Math.min(1, t / 2), 0.9);
    const tumble = grain(2.4, 0.06, rng);
    shape(grind, (t) => Math.min(1, t / 0.03) * Math.exp(-t / 0.65) * (0.35 + 0.65 * tumble(t)));
    mixStereo(bus, widen(saturate(grind, 2.5), 1, seed), 0.02, 0.7);
    const deep = noise(2.4, rng, 'brown');
    filter(deep, 'bandpass', 58, 1.6);
    const roll = grain(2.4, 0.13, rng);
    shape(deep, (t) => Math.min(1, t / 0.08) * Math.exp(-t / 0.75) * (0.3 + 0.7 * roll(t)));
    place(bus, saturate(deep, 4), 0.02, 0.9, 0);
    let at = 0.1;
    for (let k = 0; k < 11; k++) {
      const f = rng.range(130, 300) * (1 - 0.025 * k);
      const boulder = noise(0.3, rng, 'pink');
      filter(boulder, 'bandpass', f, 2);
      saturate(shape(boulder, strike(0.0015, rng.range(0.03, 0.065))), 4);
      const knock = modes(
        0.3,
        [
          { frequency: f * 0.8, gain: 0.5, decay: 0.06 },
          { frequency: f * 1.37, gain: 0.25, decay: 0.035 },
        ],
        rng
      );
      const rock = sum(0.3, [
        [boulder, 1],
        [knock, 0.6],
      ]);
      const drift = (k / 11) * (variant % 2 === 0 ? -0.9 : 0.9);
      place(bus, rock, at, 0.8 * Math.exp(-at / 0.85), drift);
      at += 0.075 + 0.02 * k + rng.range(0, 0.05);
    }
    const gravel = rattle(rng, 2.3, 700, 600, 6000);
    mixStereo(bus, widen(gravel, 1, seed + 1), 0.04, 0.6);
  });
}

/**
 * The pilot's own hull denting: plate modes crushed into a metallic crunch, a
 * scrape sliding down, and a short electrical buzz of ship systems. No pitch
 * a player could mistake for a chime.
 */
function hullPlate(variant: number): Stereo {
  const seed = 9700 + variant;
  const tone = [1, 0.9, 1.12, 0.82][variant - 1] ?? 1;
  return oneShot(1, seed, SMALL_ROOM, (bus, rng) => {
    const plate = modes(
      0.8,
      [1, 1.62, 2.63, 4.1, 6.3, 9.2].map((ratio, k) => ({
        frequency: 165 * tone * ratio,
        gain: 0.55 - k * 0.07,
        decay: 0.11 - k * 0.012,
      })),
      rng
    );
    saturate(plate, 3.2);
    place(bus, plate, 0, 0.8, 0);
    place(bus, crunch(rng, 0.35, 0.035, 2200 * tone), 0, 0.8, 0);
    const scrape = noise(0.45, rng);
    filter(scrape, 'bandpass', (t) => 2600 - 1700 * Math.min(1, t / 0.35), 2.2);
    crush(shape(scrape, strike(0.003, 0.07)), 6, 3);
    mixStereo(bus, widen(scrape, 1, seed), 0.015, 0.45);
    const buzz = oscillator(0.4, 233 * tone, 'saw', rng.next());
    filter(buzz, 'lowpass', 2400, 1.4);
    crush(shape(buzz, strike(0.002, 0.07)), 5, 4);
    place(bus, buzz, 0.01, 0.22, 0);
  });
}

/**
 * The hold split open: a hollow crate gives way with a wooden crack, and its ore
 * tumbles out, each piece knocking lower and further apart than the last, so
 * the ear hears something leaving. Nothing in it rings upward like a pickup.
 */
function cargoSpill(variant: number): Stereo {
  const seed = 9900 + variant;
  const tone = [1, 0.91, 1.1][variant - 1] ?? 1;
  return oneShot(1.15, seed, SMALL_ROOM, (bus, rng) => {
    const crate = modes(
      0.4,
      [1, 1.48, 2.2, 3.7].map((ratio, k) => ({
        frequency: 210 * tone * ratio,
        gain: 0.6 - k * 0.12,
        decay: 0.085 - k * 0.015,
      })),
      rng
    );
    saturate(crate, 2.4);
    place(bus, crate, 0, 0.9, 0);
    place(bus, crunch(rng, 0.25, 0.028, 1700 * tone), 0, 0.75, 0);
    let at = 0.07;
    for (let piece = 0; piece < 9; piece++) {
      const fall = piece / 8;
      const knock = clampClank(rng, 1250 * tone * 2 ** (-1.5 * fall) * rng.range(0.94, 1.06));
      place(
        bus,
        knock,
        at,
        0.62 * (1 - 0.65 * fall),
        (piece % 2 === 0 ? -1 : 1) * (0.2 + 0.6 * fall)
      );
      at += 0.045 + 0.055 * fall;
    }
    const gravel = debris(rng, 0.8, 240, 900, 3600, 0.24);
    mixStereo(bus, widen(gravel, 1, seed), 0.05, 0.5);
  });
}

/**
 * The pilot's own hull struck, which must never be taken for a rock: a bell of
 * bent steel falling a fourth as it rings, a two-tone alarm smeared by the
 * blow and falling with it, and under both the flat thud of a plate, at one low pitch
 * from first to last: every rock's drop slides, and this never does.
 */
function hullHit(variant: number): Stereo {
  const seed = 9720 + variant;
  const tone = [1, 0.92, 1.07][variant - 1] ?? 1;
  return oneShot(1.2, seed, SMALL_ROOM, (bus, rng) => {
    const sag = (t: number) => 2 ** ((-5 * Math.min(1, t / 0.32)) / 12);
    const steel = sum(
      0.9,
      [1, 1.49, 2.13, 2.92, 4.27].map(
        (ratio, k) =>
          [
            shape(
              oscillator(0.9, (t) => 233 * tone * ratio * sag(t), 'triangle', rng.next()),
              strike(0.0006, 0.24 - k * 0.035)
            ),
            0.5 - k * 0.07,
          ] as const
      )
    );
    place(bus, saturate(steel, 3), 0, 0.9, 0);
    const alarm = sum(0.6, [
      [oscillator(0.6, (t) => 740 * tone * sag(t * 1.3), 'saw', 0), 0.5],
      [oscillator(0.6, (t) => 784 * tone * sag(t * 1.3), 'square', 0.3), 0.35],
    ]);
    filter(alarm, 'lowpass', (t) => 900 + 4200 * Math.exp(-t / 0.12), 1.6);
    // Eight flutters a second: systems tripping.
    shape(
      alarm,
      (t) =>
        Math.min(1, t / 0.002) *
        Math.exp(-t / 0.19) *
        (0.45 + 0.55 * Math.cos(2 * Math.PI * 8 * t) ** 2)
    );
    mixStereo(bus, widen(alarm, 0.5, seed), 0, 0.42);
    const slap = crunch(rng, 0.2, 0.014, 2900 * tone);
    place(bus, slap, 0, 1.3, 0);
    // A plate has one note and does not bend: the thud holds its pitch, and stops.
    const thud = sum(
      0.4,
      [
        [94, 1, 0.075],
        [149, 0.6, 0.05],
        [226, 0.45, 0.035],
      ].map(
        ([hz = 0, gain = 0, decay = 0]) =>
          [
            shape(
              oscillator(0.4, hz * tone, 'sine', 0.25),
              (t) => Math.min(1, t / 0.0015) * Math.exp(-Math.max(0, t - 0.055) / decay)
            ),
            gain,
          ] as const
      )
    );
    place(bus, saturate(thud, 2.6), 0, 1.25, 0);
  });
}

/**
 * What a blow does to the skin of the hull in its first twentieth of a second: plate torn at 1-3 kHz under a
 * burst of canopy glass at 3-5. It is the bite of the hit; the bent steel after it is the bruise.
 */
function hullShard(variant: number): Stereo {
  const seed = 9760 + variant;
  const tone = [1, 0.9, 1.12][variant - 1] ?? 1;
  return oneShot(0.6, seed, SMALL_ROOM, (bus, rng) => {
    const tear = noise(0.12, rng);
    filter(tear, 'bandpass', (t) => tone * (1500 + 1500 * Math.exp(-t / 0.02)), 0.8);
    crush(
      shape(tear, (t) => Math.exp(-Math.max(0, t - 0.018) / 0.016)),
      5,
      3
    );
    place(bus, saturate(tear, 3.5), 0, 1, 0);
    place(bus, saturate(crunch(rng, 0.14, 0.02, 3200 * tone), 2), 0, 0.9, 0);
    const glass = shards(rng, 0.4, 3000 * tone, 11, 1.7);
    shape(glass, strike(0.0005, 0.06));
    place(bus, glass, 0, 0.7, 0);
    // The pieces that fall away afterwards are the only part of it that spreads.
    const pieces = debris(rng, 0.45, 240, 2600, 9000, 0.12);
    mixStereo(bus, widen(pieces, 1, seed), 0.045, 0.5);
  });
}

/**
 * The pilot's ship lost: not a blast but a machine coming down. A slam, the
 * reactor's whine running down three octaves, bulkheads going one after the
 * other, each lower and later than the last, and the hull sagging into a groan.
 */
function shipCollapse(variant: number): Stereo {
  const seed = 9780 + variant;
  return oneShot(3, seed, { ...SPACE, mix: 0.2 }, (bus, rng) => {
    const slam = oscillator(1.2, (t) => 40 + 75 * Math.exp(-t / 0.08), 'sine', 0.25);
    shape(slam, (t) => Math.min(1, t / 0.002) * Math.exp(-Math.max(0, t - 0.1) / 0.28));
    place(bus, saturate(slam, 2.4), 0, 1.1, 0);
    place(bus, crunch(rng, 0.3, 0.03, 1500), 0, 0.8, 0);
    const down = (t: number) => 2 ** (-3 * Math.min(1, t / 1.5) ** 0.7);
    const reactor = sum(1.8, [
      [oscillator(1.8, (t) => 880 * down(t), 'saw', 0), 0.45],
      [oscillator(1.8, (t) => 1325 * down(t), 'saw', 0.4), 0.3],
      [oscillator(1.8, (t) => 442 * down(t), 'square', 0.2), 0.3],
    ]);
    filter(reactor, 'lowpass', (t) => 300 + 5200 * Math.exp(-t / 0.45), 1.5);
    const stutter = grain(1.8, 0.045, rng);
    shape(reactor, (t) => Math.min(1, t / 0.004) * Math.exp(-t / 0.62) * (0.5 + 0.5 * stutter(t)));
    mixStereo(bus, widen(saturate(reactor, 2), 0.7, seed), 0, 0.62);
    let at = 0.16;
    for (let k = 0; k < 6; k++) {
      const f = 330 * 0.84 ** k * rng.range(0.95, 1.05);
      const bulkhead = modes(
        0.6,
        [1, 1.62, 2.71, 4.3].map((ratio, m) => ({
          frequency: f * ratio,
          gain: 0.5 - m * 0.1,
          decay: 0.16 - m * 0.03,
        })),
        rng,
        (t) => 1 - 0.18 * Math.min(1, t / 0.3)
      );
      place(bus, saturate(bulkhead, 3.5), at, 0.85 * 0.88 ** k, (k % 2 ? 1 : -1) * 0.12 * (k + 1));
      place(bus, thump(0.3, 120, 52, 0.07), at, 0.6 * 0.88 ** k, 0);
      at += 0.13 + 0.055 * k;
    }
    const sag = noise(2.4, rng, 'brown');
    filter(sag, 'bandpass', (t) => 260 - 120 * Math.min(1, t / 2), 1.6);
    const heave = grain(2.4, 0.09, rng);
    shape(sag, (t) => Math.min(1, t / 0.2) * Math.exp(-t / 0.8) * (0.3 + 0.7 * heave(t)));
    mixStereo(bus, widen(saturate(sag, 3), 1, seed + 1), 0.1, 0.7);
  });
}

/**
 * What a hull hit costs, heard after it: the frame groaning as it takes the
 * load (a stick-slip buzz bending down through the plate's own resonances)
 * while torn systems spit sparks across the field.
 */
function hullGroan(variant: number): Stereo {
  const seed = 9750 + variant;
  const pitch = [92, 78, 104][variant - 1] ?? 90;
  return oneShot(1.6, seed, SMALL_ROOM, (bus, rng) => {
    const slip = grain(1.3, 0.026, rng);
    const strain = oscillator(
      1.3,
      (t) => pitch * (1.25 - 0.5 * Math.min(1, t / 0.9) + 0.06 * Math.sin(2 * Math.PI * 3.1 * t)),
      'saw',
      rng.next()
    );
    shape(strain, (t) => 0.35 + 0.65 * slip(t));
    const swell = envelope(
      [
        [0, 0],
        [0.09, 1],
        [0.5, 0.65],
        [1.3, 0],
      ],
      1.3
    );
    for (const [ratio, q, gain, pan] of [
      [3.1, 7, 1, -0.35],
      [5.3, 9, 0.8, 0.35],
      [9.2, 10, 0.45, 0],
    ] as const) {
      const band = Float32Array.from(strain);
      filter(band, 'bandpass', (t) => pitch * ratio * (1.08 - 0.2 * Math.min(1, t)), q);
      saturate(shape(band, swell), 4);
      place(bus, band, 0, gain, pan);
    }
    for (let k = 0; k < 6; k++) {
      const at = 0.03 + 0.17 * k + rng.range(0, 0.09);
      const length = rng.range(0.03, 0.09);
      const zap = crackle(length + 0.05, 5200, rng);
      filter(zap, 'highpass', 2600, 0.8);
      shape(zap, (t) => Math.exp(-t / (length * 0.6)));
      place(bus, zap, at, 0.95 * Math.exp(-at / 0.8), rng.range(-0.85, 0.85));
    }
  });
}

/**
 * A worn rock settling between shots: one to three dry cracks running through
 * it and a trickle of pebbles let go, so damage goes on after the chip that did it.
 */
function rockStress(variant: number): Stereo {
  const seed = 9850 + variant * 7;
  return oneShot(1.1, seed, SMALL_ROOM, (bus, rng) => {
    let at = 0;
    for (let k = 0; k < 1 + (variant % 3); k++) {
      const pan = rng.range(-0.6, 0.6);
      const split = noise(0.09, rng);
      filter(split, 'bandpass', rng.range(1500, 3400), 1.2);
      saturate(shape(split, strike(0.0004, rng.range(0.004, 0.011))), 4);
      place(bus, split, at, 0.9 * 0.8 ** k, pan);
      const body = noise(0.14, rng, 'pink');
      filter(body, 'bandpass', rng.range(260, 560), 2.4);
      saturate(shape(body, strike(0.0008, 0.028)), 4);
      place(bus, body, at, 0.9 * 0.85 ** k, pan);
      at += rng.range(0.05, 0.15);
    }
    for (let k = 0; k < 9; k++) {
      const pebble = noise(0.05, rng, 'pink');
      filter(pebble, 'bandpass', rng.range(900, 3200), 5);
      shape(pebble, strike(0.0005, rng.range(0.004, 0.012)));
      const t = at * 0.6 + 0.62 * (k / 9) ** 0.8 + rng.range(0, 0.03);
      place(bus, pebble, t, 1.5 * Math.exp(-t / 0.5), rng.range(-0.9, 0.9));
    }
  });
}

/**
 * Low hull: three soft, filtered pulses that fall away, low in the mix. It
 * sounds once as the hull crosses each warning line, never as a held tone.
 */
function hullAlarm(): Stereo {
  return oneShot(0.8, 9800, SMALL_ROOM, (bus) => {
    [0, 0.15, 0.3].forEach((at, k) => {
      const hz = 587 * (1 - k * 0.03);
      const pulse = sum(0.1, [
        [oscillator(0.1, hz, 'saw', 0), 0.4],
        [oscillator(0.1, hz * 0.5, 'triangle', 0), 0.6],
      ]);
      filter(pulse, 'lowpass', 1800, 0.8);
      shape(
        pulse,
        envelope([
          [0, 0],
          [0.008, 1],
          [0.06, 0.5],
          [0.1, 0],
        ])
      );
      place(bus, pulse, at, 0.45 * (1 - k * 0.3), 0);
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

/**
 * The clamp closing on the cargo: two steel jaws a breath apart round a dry knock at one low pitch
 * that stops dead, and the ratchet's click as it locks. Nothing in it slides, so it is never a small impact.
 */
function towLatch(variant: number): Stereo {
  const seed = 10100 + variant;
  const tone = variant === 1 ? 1 : 0.92;
  return oneShot(0.42, seed, null, (bus, rng) => {
    place(bus, clampClank(rng, 760 * tone), 0, 0.5, -0.2);
    place(bus, clampClank(rng, 505 * tone), 0.03, 0.75, 0.2);
    const jaw = sum(0.12, [
      [oscillator(0.12, 238 * tone, 'triangle', 0.25), 0.8],
      [oscillator(0.12, 391 * tone, 'triangle', 0.25), 0.5],
    ]);
    shape(jaw, (t) => Math.min(1, t / 0.0015) * Math.exp(-Math.max(0, t - 0.028) / 0.009));
    place(bus, saturate(jaw, 3), 0.03, 1.1, 0);
    const pad = noise(0.1, rng, 'pink');
    filter(pad, 'bandpass', 620, 1.2);
    shape(pad, (t) => Math.min(1, t / 0.001) * Math.exp(-Math.max(0, t - 0.02) / 0.008));
    place(bus, saturate(pad, 3), 0.03, 0.7, 0);
    place(bus, clampClank(rng, 1480 * tone), 0.115, 0.22, 0.1);
  });
}

/** How long a creak takes to let go, s (time constant): it is never cut off. */
const CREAK_RELEASE = 0.075;

/**
 * The line giving a little. Eight gestures rather than one groan at eight
 * pitches: a groan down, a groan up, a low one that barely moves, a long heave there and
 * back, a cry, two sighs, a slow climb and a shudder. The game picks among
 * them and bends their pitch and level with the line's tension and its cargo's mass. Every one is bowed, never clicked:
 * under about 60 slips a second a groan falls apart into a ratchet, so none goes that low, each swells in and
 * lets go over a fifth of a second, and nothing of it reaches the low end, which the score's kick and bass own.
 */
const CREAKS: ReadonlyArray<{
  length: number;
  /** Pitch of the stick-slip over the gesture, Hz. */
  pitch: (x: number) => number;
  /** Level over the gesture, 0..1. */
  level: (x: number) => number;
  /** Where the wood-and-steel body of it speaks, Hz. */
  body: (x: number) => number;
  /** How much of the wire sings with it. */
  sing: number;
}> = [
  {
    length: 0.42,
    pitch: (x) => 112 - 26 * x,
    level: (x) => 1 - 0.7 * x,
    body: (x) => 660 - 260 * x,
    sing: 0.3,
  },
  {
    length: 0.5,
    pitch: (x) => 84 + 52 * x ** 1.6,
    level: (x) => 0.4 + 0.6 * x,
    body: (x) => 420 + 580 * x,
    sing: 0.5,
  },
  { length: 0.55, pitch: (x) => 71 + 8 * x, level: (x) => 1 - 0.6 * x, body: () => 740, sing: 0.2 },
  {
    length: 0.95,
    pitch: (x) => 78 + 34 * Math.sin(Math.PI * x),
    level: (x) => 0.25 + 0.75 * Math.sin(Math.PI * x),
    body: (x) => 360 + 320 * Math.sin(Math.PI * x),
    sing: 0.4,
  },
  {
    length: 0.38,
    pitch: (x) => 206 + 80 * x - 130 * x * x,
    level: (x) => 1 - 0.7 * x * x,
    body: (x) => 1150 - 200 * x,
    sing: 1,
  },
  {
    length: 0.6,
    pitch: (x) => (x < 0.5 ? 126 : 101),
    level: (x) => Math.sin(2 * Math.PI * x) ** 2,
    body: (x) => (x < 0.5 ? 720 : 520),
    sing: 0.2,
  },
  {
    length: 0.8,
    pitch: (x) => 68 + 46 * x ** 2,
    level: (x) => 0.5 + 0.5 * x,
    body: (x) => 520 + 560 * x * x,
    sing: 0.3,
  },
  {
    length: 0.6,
    pitch: (x) => 92 + 10 * Math.sin(2 * Math.PI * 3 * x),
    level: (x) => (0.65 + 0.35 * Math.cos(2 * Math.PI * 3 * x)) * (1 - 0.5 * x),
    body: () => 480,
    sing: 0.6,
  },
];

function towCreak(variant: number): Stereo {
  const seed = 10150 + variant;
  const gesture = CREAKS[variant - 1];
  if (!gesture) {
    throw new Error(`tow-creak has no gesture ${variant}`);
  }
  const { length } = gesture;
  const seconds = length + 5 * CREAK_RELEASE;
  const over = (t: number) => Math.min(1, t / length);
  return oneShot(seconds + 0.2, seed, SMALL_ROOM, (bus, rng) => {
    // Stick and slip: each cycle grips a little longer or shorter than the last.
    const catching = grain(seconds, 0.034, rng);
    const bow = (t: number) => gesture.pitch(over(t)) * (0.95 + 0.1 * catching(t));
    const groan = oscillator(seconds, bow, 'saw', rng.next());
    const swell = (t: number) =>
      Math.min(1, t / 0.045) ** 1.5 * Math.exp(-Math.max(0, t - length) / CREAK_RELEASE);
    const level = (t: number) => gesture.level(over(t)) * swell(t);
    const body = Float32Array.from(groan);
    filter(body, 'bandpass', (t) => gesture.body(over(t)), 2.2);
    shape(body, level);
    place(bus, saturate(body, 1.3), 0, 1, variant % 2 === 0 ? -0.2 : 0.2);
    filter(groan, 'bandpass', (t) => 2.5 * gesture.body(over(t)), 3.5);
    shape(groan, level);
    mixStereo(bus, widen(saturate(groan, 1.3), 0.8, seed + 2), 0, 0.55);
    // The rub of strand on strand: a breath of noise that swells with the slip, no click in it.
    const rub = noise(seconds, rng, 'pink');
    filter(rub, 'bandpass', 1700, 1.1);
    shape(rub, (t) => level(t) * (0.35 + 0.65 * catching(t)));
    mixStereo(bus, widen(rub, 1, seed + 1), 0, 0.5);
    const wire = modes(
      0.7,
      [1, 1.61, 2.67].map((ratio, k) => ({
        frequency: 790 * ratio * rng.range(0.94, 1.06),
        gain: 0.5 - k * 0.15,
        decay: 0.22 - k * 0.05,
      })),
      rng
    );
    shape(wire, strike(0.03, 0.25));
    place(bus, wire, 0.35 * length, 0.3 * gesture.sing, 0);
    for (const side of [bus.left, bus.right]) {
      filter(side, 'highpass', 230, 0.7, 0, 2);
      filter(side, 'lowpass', 3600, 0.7);
    }
  });
}

/**
 * The line snatching at its cargo: a thick steel string struck hard and
 * bending as it settles, with the clamp slapping at the start.
 */
function towTwang(variant: number): Stereo {
  const seed = 10170 + variant;
  const hz = [110, 98, 131, 87][variant - 1] ?? 110;
  return oneShot(1.2, seed, SMALL_ROOM, (bus, rng) => {
    const slap = noise(0.05, rng);
    filter(slap, 'bandpass', 2600, 1);
    saturate(shape(slap, strike(0.0005, 0.007)), 4);
    place(bus, slap, 0, 0.9, 0);
    const string = pluck(1, hz, 0.995, rng, 0.75);
    shape(string, (t) => Math.exp(-t / 0.26));
    saturate(string, 3.5);
    filter(string, 'lowpass', (t) => 900 + 4200 * Math.exp(-t / 0.09), 0.9);
    mixStereo(bus, widen(string, 0.7, seed), 0, 0.95);
    // The bend: a second voice that starts sharp and falls onto the note.
    const bend = oscillator(
      0.6,
      (t) => hz * 2 * (1 + 0.35 * Math.exp(-t / 0.07)),
      'saw',
      rng.next()
    );
    filter(bend, 'bandpass', (t) => 700 + 1600 * Math.exp(-t / 0.08), 2);
    shape(bend, strike(0.001, 0.12));
    place(bus, saturate(bend, 2), 0, 0.5, variant % 2 === 0 ? 0.25 : -0.25);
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

function towSnap(variant: number): Stereo {
  const seed = 10300 + 10 * (variant - 1);
  return oneShot(1.6, seed, HALL, (bus, rng) => {
    place(bus, crack(rng, 0.1, 0.012, 5000), 0, 1, 0);
    // Each take's line sings a different note as it parts.
    const twang = pluck(1.2, [92, 104, 82][variant - 1] ?? 92, 0.996, rng, 0.6);
    filter(twang, 'lowpass', 2400, 0.8);
    shape(twang, (t) => Math.exp(-t / 0.35));
    saturate(twang, 1.8);
    mixStereo(bus, widen(twang, 0.7, seed + 1), 0, 0.6);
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

/** Seconds a furnace takes to get a rock down. */
const SWALLOW_SECONDS = 0.3;

/**
 * A furnace taking a rock: the flame flares on the first sample with a
 * roaring, crackling body, the rock goes down in one rising gulp, then an updraft sweeps up the stack.
 */
function furnaceSwallow(variant: number): Stereo {
  const seed = 11000 + variant;
  return oneShot(2.4, seed, HALL, (bus, rng) => {
    // The gulp lands on the frame the rock vanishes: crunch, thump and roar at once.
    const roar = noise(1.8, rng, 'brown');
    filter(roar, 'lowpass', (t) => 500 + 2600 * Math.exp(-t / 0.5), 0.9, 0, 2);
    shape(
      roar,
      envelope(
        [
          [0, 0],
          [0.006, 1],
          [0.12, 0.45],
          [0.6, 0.18],
          [1.7, 0],
        ],
        1.4
      )
    );
    mixStereo(bus, widen(saturate(roar, 1.8), 1, seed), 0, 0.7);
    // The gulp's body: flame slamming shut round the rock, 150-700 Hz and driven hard.
    const gulp = noise(0.9, rng, 'pink');
    filter(gulp, 'bandpass', (t) => 260 + 420 * Math.exp(-t / 0.07), 0.8);
    filter(gulp, 'highpass', 120, 0.7, 0, 2);
    shape(gulp, strike(0.001, 0.13));
    mixStereo(bus, widen(blow(saturate(gulp, 10), 0.05, 0.1), 0.8, seed + 3), 0, 0.9);
    const flare = crackle(1.5, 2200, rng);
    filter(flare, 'bandpass', 3500, 0.6);
    shape(flare, (t) => Math.min(1, t / 0.004) * Math.exp(-t / 0.2));
    mixStereo(bus, widen(flare, 1, seed + 1), 0, 0.5);
    place(bus, crunch(rng, 0.3, 0.04, 2400), 0, 0.7, 0);
    // The swallow: every other great blow falls, and this one climbs, up the throat from 44 Hz to 150 as the
    // rock goes down, and shuts with a gulp at the top.
    const climb = (t: number) => Math.min(1, t / SWALLOW_SECONDS);
    const throat = oscillator(
      SWALLOW_SECONDS + 0.12,
      (t) => 44 * 3.4 ** (climb(t) ** 1.7),
      'sine',
      0.25
    );
    shape(
      throat,
      (t) =>
        Math.min(1, t / 0.004) *
        (0.75 + 0.25 * climb(t)) *
        Math.exp(-Math.max(0, t - SWALLOW_SECONDS) / 0.02)
    );
    place(bus, saturate(throat, 2.6), 0, 1.5, 0);
    const wet = noise(SWALLOW_SECONDS + 0.12, rng, 'pink');
    filter(wet, 'bandpass', (t) => 180 * 4.5 ** (climb(t) ** 1.7), 3.5);
    shape(wet, (t) => climb(t) ** 1.2 * Math.exp(-Math.max(0, t - SWALLOW_SECONDS) / 0.018));
    mixStereo(bus, widen(saturate(wet, 4), 0.4, seed + 4), 0, 0.5);
    // Then the updraft: flame sucked up the stack, sweeping from a low rush to a bright hiss.
    const updraft = noise(0.6, rng, 'pink');
    filter(updraft, 'bandpass', (t) => 400 * 15 ** Math.min(1, t / 0.45), 1.4);
    shape(
      updraft,
      envelope([
        [0, 0],
        [0.3, 1],
        [0.6, 0],
      ])
    );
    mixStereo(bus, widen(updraft, 1, seed + 2), 0.03, 0.3);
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
    // A 1.5 ms attack: a sharper click overshot an Opus recording of the game by 3 dB.
    shape(clack, strike(0.0015, 0.035));
    place(bus, clack, 0, 0.55, -0.15);
    place(bus, crack(rng, 0.03, 0.002, 7500), 0, 0.2, -0.15);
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

/**
 * The payoff's shine, layered on the reward: a fast upward cascade of coin
 * glints in C major over a bright shaker swish, so the credited delivery has
 * an onset of its own above the chord.
 */
function rewardGlitter(variant: number): Stereo {
  const seed = 11150 + variant;
  return oneShot(1.6, seed, HALL, (bus, rng) => {
    const scale = [96, 98, 100, 103, 105, 108, 110, 112];
    for (let k = 0; k < 12; k++) {
      const midi = (scale[k % scale.length] ?? 96) + (k >= scale.length ? 12 : 0);
      const hz = midiHz(Math.min(115, midi));
      const glint = sum(0.4, [
        [shape(oscillator(0.4, hz, 'sine', rng.next()), strike(0.0004, 0.12)), 0.6],
        [shape(oscillator(0.4, hz * 2.4, 'sine', rng.next()), strike(0.0004, 0.04)), 0.25],
      ]);
      place(bus, glint, k * (0.028 + variant * 0.004), 0.32 * (1 - k / 20), k % 2 ? 0.55 : -0.55);
    }
    const swish = noise(0.6, rng);
    filter(swish, 'bandpass', (t) => 5000 + 5000 * Math.min(1, t / 0.3), 1.6);
    shape(swish, (t) => Math.sin(Math.min(1, t / 0.5) * Math.PI));
    mixStereo(bus, widen(swish, 1, seed), 0, 0.28);
    place(bus, crack(rng, 0.03, 0.002, 8000), 0, 0.3, 0);
  });
}

/**
 * One piece of ore after another, each struck a little differently: how glassy its bell is (the FM ratio and
 * how hard it is driven), how long it rings, which harmonic its edge is, and how much grit falls off it.
 */
const LOOT_STRIKES = [
  { ratio: 3, drive: 2.5, ring: 0.22, edge: 4, grit: 0.2 },
  { ratio: 2, drive: 1.7, ring: 0.27, edge: 6, grit: 0.11 },
  { ratio: 4, drive: 1.9, ring: 0.16, edge: 3, grit: 0.28 },
  { ratio: 1, drive: 2.9, ring: 0.24, edge: 5, grit: 0.15 },
  { ratio: 5, drive: 1.2, ring: 0.13, edge: 4, grit: 0.34 },
  { ratio: 3, drive: 1, ring: 0.31, edge: 8, grit: 0.08 },
] as const;

function lootPickup(variant: number): Stereo {
  const { ratio, drive, ring, edge, grit } = LOOT_STRIKES[variant - 1] ?? LOOT_STRIKES[0];
  const seed = 11200 + (variant - 1) * 10;
  // Tuned to C5: the resource phrase transposes this by exact semitones.
  return oneShot(0.9, seed, SMALL_ROOM, (bus, rng) => {
    const hz = midiHz(72);
    const bell = fm(0.8, hz, ratio, (t) => drive * Math.exp(-t / 0.05) + 0.3);
    shape(bell, strike(0.0008, ring));
    mixStereo(bus, widen(bell, 0.4, seed + 1), 0, 0.6);
    const plink = oscillator(0.1, hz * edge, 'sine', 0);
    shape(plink, strike(0.0005, 0.02));
    place(bus, plink, 0, 0.3, 0);
    const sparkle = shards(rng, 0.5, hz * 3, 5, 2);
    shape(sparkle, strike(0.0005, 0.1));
    mixStereo(bus, widen(sparkle, 1, seed + 2), 0.005, grit);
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
      widen(shards(rng, 0.6, 1600 * ([1, 1.2, 0.88, 1.38][variant - 1] ?? 1), 8, 3), 1, seed),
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

/**
 * The hull catching a rail: a heavy coupling slams home (a sub drop, a low
 * steel body and a hard bite on the same instant), then the rail it caught
 * rings away in a fifth as the light runs down it both ways.
 */
function contourLock(): Stereo {
  return oneShot(1.1, 12000, { ...HALL, mix: 0.12 }, (bus, rng) => {
    place(bus, saturate(subDrop(0.4, 150, 52, 0.028, 0.1), 1.8), 0, 1.25, 0);
    const coupling = modes(
      0.5,
      [
        { frequency: 118, gain: 0.8, decay: 0.09 },
        { frequency: 187, gain: 0.5, decay: 0.07 },
        { frequency: 331, gain: 0.3, decay: 0.05 },
        { frequency: 742, gain: 0.16, decay: 0.03 },
      ],
      rng,
      (t) => 1 + 0.2 * Math.exp(-t / 0.01)
    );
    place(bus, saturate(coupling, 2.4), 0, 0.95, 0);
    place(bus, crack(rng, 0.05, 0.006, 3200), 0, 1.1, 0);
    // The second jaw closes a moment after the first.
    place(bus, clampClank(rng, 410), 0.055, 0.6, 0.2);
    [71, 78].forEach((midi, k) => {
      const ring = fm(0.9, midiHz(midi), 2.01, (t) => 0.9 * Math.exp(-t / 0.09) + 0.12);
      shape(ring, strike(0.012, 0.2 - k * 0.04));
      place(bus, ring, 0.03, 0.3, k === 0 ? -0.55 : 0.55);
    });
  });
}

/**
 * The rail let go, and the ride's stored light with it: a hard crack on the frame it parts, a slingshot's
 * twang whipping down the line, the held speed bursting out past the hull and its sparks raining off into a long, wide tail.
 * `worldSounds.ts` plays it at next to nothing for a touch of a rail and in full after a long ride.
 */
function contourRelease(): Stereo {
  return oneShot(2.1, 12100, { ...HALL, decay: 1.8, mix: 0.3 }, (bus, rng) => {
    place(bus, crack(rng, 0.07, 0.008, 5200), 0, 0.9, 0);
    place(bus, crunch(rng, 0.22, 0.03, 4600), 0, 0.7, 0);
    // The line itself, let go from its full pull: the ride's two notes an octave up, running away down the rail.
    [83, 90].forEach((midi, k) => {
      const whip = fm(
        1.1,
        (t) => midiHz(midi) * (0.5 + 0.5 * Math.exp(-t / 0.11)),
        2.76,
        (t) => 3.2 * Math.exp(-t / 0.09) + 0.35
      );
      shape(whip, strike(0.0008, 0.32 - k * 0.07));
      place(bus, whip, 0.004 * k, 0.42 - 0.1 * k, k === 0 ? -0.6 : 0.6);
    });
    const push = oscillator(0.4, (t) => 178 + 120 * Math.exp(-t / 0.03), 'triangle', 0.25);
    shape(push, strike(0.001, 0.07));
    place(bus, saturate(push, 2), 0, 0.35, 0);
    // The wave it leaves: air torn open and closing behind the ship.
    const wave = noise(1.4, rng, 'pink');
    filter(wave, 'bandpass', (t) => 900 + 4200 * Math.exp(-t / 0.34), 0.8);
    shape(wave, (t) => Math.min(1, t / 0.012) * Math.exp(-Math.max(0, t - 0.2) / 0.4));
    mixStereo(bus, widen(wave, 1, 12101), 0.004, 2.8);
    const sparks = crackle(1.5, 620, rng);
    filter(sparks, 'highpass', 3200, 0.7);
    shape(sparks, (t) => Math.min(1, t / 0.02) * Math.exp(-t / 0.42));
    mixStereo(bus, widen(sparks, 1, 12102), 0.02, 1.1);
  });
}

/**
 * The rail parts under the hull: the coupling cracks open, the chord the ride hummed on
 * unwinds in a falling twang and loose sparks scatter, so a lost rail never sounds like one let go.
 */
function contourBreak(): Stereo {
  return oneShot(1.1, 12050, { ...HALL, mix: 0.12 }, (bus, rng) => {
    place(bus, crack(rng, 0.08, 0.01, 2600), 0, 1.1, 0);
    place(bus, clampClank(rng, 300), 0.01, 0.8, -0.15);
    [71, 78].forEach((midi, k) => {
      const twang = fm(
        0.8,
        (t) => midiHz(midi) * (0.32 + 0.68 * Math.exp(-t / 0.16)) * (1 + 0.03 * Math.sin(t * 90)),
        1.51,
        (t) => 2.6 * Math.exp(-t / 0.14) + 0.3
      );
      shape(twang, strike(0.002, 0.2 - k * 0.05));
      place(bus, twang, 0, 0.42, k === 0 ? -0.5 : 0.5);
    });
    const sparks = crackle(0.6, 900, rng);
    filter(sparks, 'highpass', 2200, 0.7);
    shape(sparks, (t) => Math.exp(-t / 0.16));
    mixStereo(bus, widen(sparks, 1, 12051), 0.02, 0.35);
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
    // The hull locking together: a short burst of inharmonic glints that
    // thin out fast, never a held pure tone ringing on after the flash.
    [2.1, 2.9, 3.7, 4.6, 5.8].forEach((ratio, k) => {
      const glint = fm(0.4, midiHz(60) * ratio, 1.4, (t) => 1.6 * Math.exp(-t / 0.03) + 0.4);
      shape(glint, strike(0.001, 0.07 + 0.02 * k));
      place(bus, glint, 0.78 + k * 0.018, 0.08, (k % 2 === 0 ? -1 : 1) * 0.5);
    });
    place(bus, subDrop(1.4, 110, 32, 0.06, 0.5), 0.78, 1.1, 0);
    place(bus, crack(rng, 0.05, 0.006, 5000), 0.78, 0.4, 0);
  });
}

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

/** One coin counted out at a furnace: a dry clink on a C, which the game moves up the chord as the figure climbs. */
function countTick(variant: number): Stereo {
  return oneShot(0.3, 13050 + variant, SMALL_ROOM, (bus, rng) => {
    const hz = midiHz(84);
    const clink = sum(0.2, [
      [shape(oscillator(0.2, hz, 'sine', 0), strike(0.0006, 0.045)), 0.7],
      [shape(oscillator(0.2, hz * 2, 'sine', 0), strike(0.0004, 0.03)), 0.35],
      [
        shape(
          oscillator(0.2, hz * (variant === 1 ? 4.21 : 3.97), 'sine', 0),
          strike(0.0003, 0.012)
        ),
        0.4,
      ],
    ]);
    place(bus, clink, 0, 0.8, variant === 1 ? -0.2 : 0.2);
    place(bus, crack(rng, 0.02, 0.0025, 6500), 0, 0.6, 0);
  });
}

/** The payout's figure standing: a die struck into metal, and a C chord ringing off it. */
function payoutStamp(variant: number): Stereo {
  const seed = 13060 + variant;
  return oneShot(1.3, seed, HALL, (bus, rng) => {
    place(bus, crack(rng, 0.08, 0.01, 3200), 0, 1, 0);
    const press = noise(0.2, rng);
    filter(press, 'bandpass', 900, 0.9);
    saturate(shape(press, strike(0.0008, 0.035)), 4);
    place(bus, press, 0, 0.8, 0);
    place(bus, thump(0.5, 170, 62, 0.11), 0, 1.1, 0);
    [72, 79, 84, 88].forEach((midi, k) => {
      const bell = fm(1, midiHz(midi), 2, (t) => 1.8 * Math.exp(-t / 0.04) + 0.2);
      shape(bell, strike(0.0008, 0.3 - 0.03 * k));
      place(bus, bell, 0.004 * k, 0.3 - 0.03 * k, (k - 1.5) * 0.35);
    });
    const coins = crackle(0.5, 420, rng);
    filter(coins, 'bandpass', 5200, 1.2);
    mixStereo(bus, widen(shape(coins, strike(0.01, 0.12)), 1, seed), 0.02, 0.7);
  });
}

/** The figure's flight to the counter: a shimmer that climbs for as long as the figure is in the air. */
function payoutFlight(): Stereo {
  const length = 0.44;
  return oneShot(length + 0.2, 13070, SMALL_ROOM, (bus, rng) => {
    const over = (t: number) => Math.min(1, t / length);
    const swell = (t: number) => (t < length ? over(t) ** 1.4 : Math.exp(-(t - length) / 0.02));
    const air = noise(length + 0.1, rng);
    filter(air, 'bandpass', (t) => 900 * 7 ** over(t), 1.8);
    mixStereo(bus, widen(shape(air, swell), 1, 13071), 0, 0.7);
    [72, 74, 76, 79, 81, 84, 86, 88, 91, 93].forEach((midi, k) => {
      const spark = oscillator(0.12, midiHz(midi), 'triangle', 0);
      shape(spark, strike(0.001, 0.035));
      place(bus, spark, (length * k) / 10, 0.14 + 0.025 * k, k % 2 ? 0.5 : -0.5);
    });
  });
}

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

/** Picking the Scout: a light latch and a bright two-note chirp as its turbine flicks up. */
function selectScout(): Stereo {
  return oneShot(0.9, 13110, SMALL_ROOM, (bus, rng) => {
    place(bus, clampClank(rng, 1500), 0, 0.28, 0);
    place(bus, thump(0.4, 120, 48, 0.09), PAD_STOP_SECONDS, 0.5, 0);
    [76, 83].forEach((midi, k) => {
      const chirp = fm(
        0.25,
        (t) => midiHz(midi) * (1 + 0.06 * Math.min(1, t / 0.03)),
        1.5,
        (t) => 1.4 * Math.exp(-t / 0.04) + 0.2
      );
      shape(chirp, strike(0.002, 0.09));
      place(bus, chirp, 0.03 + k * 0.07, 0.3, k === 0 ? -0.25 : 0.25);
    });
    const rev = supersaw(0.36, (t) => 220 * (1 + 0.9 * Math.min(1, t / 0.12)), 3, 9, rng);
    filter(rev, 'lowpass', (t) => 1200 + 2600 * Math.min(1, t / 0.12), 1.4);
    shape(
      rev,
      envelope([
        [0, 0],
        [0.03, 1],
        [0.18, 0.4],
        [0.34, 0],
      ])
    );
    mixStereo(bus, widen(rev, 0.6, 13111), 0.03, 0.14);
    const air = noise(0.26, rng);
    filter(air, 'bandpass', (t) => 2000 + 6000 * Math.min(1, t / 0.15), 1.2);
    shape(
      air,
      envelope([
        [0, 0],
        [0.1, 1],
        [0.25, 0],
      ])
    );
    mixStereo(bus, widen(air, 1, 13112), 0.02, 0.2);
  });
}

/** Picking the Hauler: heavy servos drive the clamps home, then its engines rev once, deep. */
function selectHauler(): Stereo {
  return oneShot(1.5, 13120, HALL, (bus, rng) => {
    const servo = oscillator(0.34, (t) => 110 + 260 * Math.min(1, t / 0.26), 'saw', rng.next());
    filter(servo, 'lowpass', 900, 2.2);
    shape(
      servo,
      envelope([
        [0, 0],
        [0.03, 1],
        [0.28, 0.6],
        [0.33, 0],
      ])
    );
    place(bus, servo, 0, 0.22, -0.2);
    place(bus, clampClank(rng, 520), PAD_STOP_SECONDS, 0.55, 0);
    place(bus, thump(0.6, 120, 40, 0.16), PAD_STOP_SECONDS, 1, 0);
    const rev = supersaw(
      1,
      (t) => 55 * (1 + 0.7 * Math.sin(Math.PI * Math.min(1, t / 0.9))),
      5,
      12,
      rng
    );
    filter(rev, 'lowpass', (t) => 300 + 1500 * Math.sin(Math.PI * Math.min(1, t / 0.9)), 1.2);
    shape(
      rev,
      envelope([
        [0, 0],
        [0.12, 1],
        [0.6, 0.6],
        [0.95, 0],
      ])
    );
    mixStereo(bus, widen(saturate(rev, 1.8), 0.8, 13121), 0.36, 0.4);
    const roar = noise(1, rng, 'brown');
    filter(roar, 'lowpass', (t) => 250 + 700 * Math.sin(Math.PI * Math.min(1, t / 0.9)), 0.8);
    shape(roar, strike(0.08, 0.35));
    mixStereo(bus, widen(roar, 1, 13122), 0.36, 0.5);
  });
}

/**
 * A bright confirm: a hard click, a thump, a rising whoosh and a bell dyad. The HUD's credits
 * counter takes a delivery reward on it (`hud-credit`).
 */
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

/**
 * Enter Universe: the engines spool up under a rising whoosh of air and ignite with a
 * full-band impact (crack, crunch, sub, shockwave, roaring burn) exactly at
 * `LAUNCH_SWELL_SECONDS`, the instant the title's launch flashes white and the score lands.
 */
function launchIgnition(): Stereo {
  const hitAt = LAUNCH_SWELL_SECONDS;
  /** Everything that climbs stops here, in the dark before the hit. */
  const hushAt = hitAt - LAUNCH_HUSH_SECONDS;
  const releaseAt = hitAt + LAUNCH_HOLD_SECONDS;
  return oneShot(hitAt + 4.4, 13200, HALL, (bus, rng) => {
    // The press itself: a breaker thrown and the reactor catching, felt before anything climbs.
    place(bus, crack(rng, 0.06, 0.007, 4200), 0, 1, 0);
    place(bus, thump(0.5, 210, 46, 0.13), 0, 1.5, 0);
    mixStereo(bus, widen(crunch(rng, 0.25, 0.03, 2600), 1, 13210), 0, 0.6);
    const chuff = noise(0.45, rng, 'pink');
    filter(chuff, 'bandpass', (t) => 340 + 1500 * Math.exp(-t / 0.06), 0.9);
    shape(chuff, strike(0.002, 0.1));
    mixStereo(bus, widen(saturate(chuff, 4), 0.8, 13211), 0, 0.8);
    const rising = (t: number) => Math.min(1, t / hushAt);
    const spool = supersaw(hitAt, (t) => 58 * 3.2 ** rising(t), 5, 12, rng);
    filter(spool, 'lowpass', (t) => 260 + 4200 * rising(t) ** 2, 1.8);
    shape(spool, (t) =>
      t < hushAt
        ? Math.min(1, t / 0.12) * (0.3 + 0.7 * rising(t) ** 2)
        : Math.exp(-(t - hushAt) / 0.012)
    );
    mixStereo(bus, widen(spool, 0.7, 13201), 0, 0.46);
    const whine = oscillator(hitAt, (t) => 620 * 4 ** rising(t), 'sine', 0);
    shape(whine, (t) => (t < hushAt ? rising(t) ** 3 : Math.exp(-(t - hushAt) / 0.01)));
    place(bus, whine, 0, 0.08, 0);
    const whoosh = noise(hitAt, rng, 'pink');
    filter(whoosh, 'bandpass', (t) => 250 * 30 ** rising(t), 1.2);
    shape(whoosh, (t) => (t < hushAt ? rising(t) ** 2.5 : Math.exp(-(t - hushAt) / 0.01)));
    mixStereo(bus, widen(whoosh, 1, 13202), 0, 0.55);
    // In the dark the fire catches: coals ticking alight in the bells and a low breath drawn in under them.
    const catchAt = hitAt - 0.24;
    const coals = crackle(0.24, 260, rng);
    filter(coals, 'bandpass', 2100, 0.8);
    shape(coals, (t) => (t / 0.24) ** 1.4);
    mixStereo(bus, widen(coals, 0.8, 13212), catchAt, 0.5);
    const draw = noise(0.24, rng, 'brown');
    filter(draw, 'bandpass', (t) => 130 + 420 * (t / 0.24) ** 2, 1.4);
    shape(draw, (t) => (t / 0.24) ** 2);
    place(bus, saturate(draw, 3), catchAt, 0.45, 0);
    // The ignition: low and wide, over in under half a second so the pass is heard after it.
    place(bus, crack(rng, 0.08, 0.01, 5200), hitAt, 0.85, 0);
    mixStereo(bus, widen(crunch(rng, 0.6, 0.09, 3600), 1, 13203), hitAt, 0.45);
    place(bus, thump(1.4, 170, 34, 0.5), hitAt, 1.45, 0);
    mixStereo(bus, widen(shockwave(rng, 1.6, 4200, 180), 1, 13204), hitAt, 0.6);
    const burn = noise(2.4, rng, 'pink');
    filter(burn, 'lowpass', (t) => 700 + 5400 * Math.exp(-t / 0.22), 0.8);
    shape(burn, strike(0.004, 0.42));
    mixStereo(bus, widen(saturate(burn, 2.2), 1, 13205), hitAt, 0.55);
    const air = noise(0.9, rng);
    filter(air, 'highpass', 7000, 0.7);
    shape(air, strike(0.002, 0.16));
    mixStereo(bus, widen(air, 1, 13206), hitAt, 0.28);
    // The pad holds the ship while its engines swell: a roar that climbs until it lets go.
    const strain = supersaw(
      LAUNCH_HOLD_SECONDS + 0.12,
      (t) => 73 * 1.6 ** Math.min(1, t / LAUNCH_HOLD_SECONDS),
      5,
      14,
      rng
    );
    filter(strain, 'lowpass', (t) => 500 + 3600 * Math.min(1, t / LAUNCH_HOLD_SECONDS) ** 2, 1.3);
    shape(strain, (t) =>
      t < LAUNCH_HOLD_SECONDS
        ? 0.25 + 0.75 * (t / LAUNCH_HOLD_SECONDS) ** 1.6
        : Math.exp(-(t - LAUNCH_HOLD_SECONDS) / 0.04)
    );
    mixStereo(bus, widen(saturate(strain, 2.2), 0.8, 13208), hitAt, 0.42);
    place(bus, thump(0.7, 140, 40, 0.2), releaseAt, 0.8, 0);
    // The ship tears past the camera, right to left, and its roar falls in pitch behind it.
    const nearest = 0.42;
    const pass = noise(1.5, rng, 'pink');
    filter(
      pass,
      'bandpass',
      (t) => (t < nearest ? 500 + 2700 * (t / nearest) ** 2 : 3200 * 0.42 ** ((t - nearest) / 0.4)),
      1.1
    );
    shape(pass, (t) => (t < nearest ? (t / nearest) ** 2.4 : Math.exp(-(t - nearest) / 0.24)));
    const across = (t: number) => Math.min(1, Math.max(0, 0.5 + (t - nearest) * 2.4));
    const left = Float32Array.from(pass);
    const right = Float32Array.from(pass);
    shape(left, (t) => 0.25 + 0.75 * across(t));
    shape(right, (t) => 1 - 0.75 * across(t));
    mixStereo(bus, { left, right }, releaseAt, 2.4);
    const roar = supersaw(
      1.5,
      (t) => (t < nearest ? 104 : 104 - 34 * Math.min(1, (t - nearest) / 0.3)),
      5,
      16,
      rng
    );
    filter(roar, 'lowpass', 900, 1.1);
    shape(roar, (t) => (t < nearest ? (t / nearest) ** 2 : Math.exp(-(t - nearest) / 0.3)));
    mixStereo(bus, widen(saturate(roar, 2), 0.6, 13207), releaseAt, 0.4);
    launchCloud(bus, rng, hitAt);
  });
}

/**
 * The flight through the clouds, the fastest part of the launch: wind that climbs from a rush to a scream, the
 * engines burning inside it and one line rising through both by an octave and a half, all of it swelling until
 * the landing cuts it off. The end rings on, so a landing the server holds up has the wind to wait in.
 */
function launchCloud(bus: Stereo, rng: Rng, hitAt: number): void {
  const [from, landing] = LAUNCH_CLOUD_SECONDS;
  const flight = landing - from;
  const seconds = flight + 1;
  const near = (t: number) => Math.min(1, t / flight);
  const swell = (t: number) =>
    Math.min(1, t / 0.35) *
    (0.36 + 0.26 * near(t) ** 1.5) *
    Math.exp(-Math.max(0, t - flight) / 0.2);
  // Banks of cloud torn past, faster and faster.
  const banks = (t: number) => 0.72 + 0.28 * Math.sin(2 * Math.PI * (3 * t + 1.6 * t * t));
  const wind = noise(seconds, rng, 'pink');
  filter(wind, 'bandpass', (t) => 520 * 6 ** near(t), 0.9);
  shape(wind, (t) => swell(t) * banks(t));
  mixStereo(bus, widen(saturate(wind, 1.6), 1, 13214), hitAt + from, 1.15);
  const burn = supersaw(seconds, (t) => 82.4 * 1.5 ** near(t), 5, 15, rng);
  filter(burn, 'lowpass', (t) => 500 + 1500 * near(t) ** 2, 1.1);
  shape(burn, swell);
  mixStereo(bus, widen(saturate(burn, 2), 0.7, 13215), hitAt + from, 0.42);
  const line = supersaw(seconds, (t) => 220 * 2 ** (1.5 * near(t) ** 1.2), 3, 9, rng);
  filter(line, 'lowpass', (t) => 900 + 4200 * near(t) ** 2, 1.6);
  shape(line, swell);
  mixStereo(bus, widen(line, 0.8, 13216), hitAt + from, 0.33);
}

/**
 * The launch puts the ship down in play: a deep braking hit, the hull's plates taking it and a
 * bright spray of thruster air, over inside a second so the band it brings in is heard.
 */
function launchLanding(): Stereo {
  return oneShot(1.8, 13300, HALL, (bus, rng) => {
    place(bus, crack(rng, 0.06, 0.006, 5600), 0, 0.8, 0);
    place(bus, thump(1.1, 190, 40, 0.3), 0, 1.4, 0);
    mixStereo(bus, widen(crunch(rng, 0.4, 0.06, 3000), 1, 13301), 0, 0.4);
    const plate = modes(
      0.9,
      [196, 311, 523, 831].map((frequency, k) => ({
        frequency,
        gain: 0.4 - k * 0.08,
        decay: 0.2 - k * 0.035,
      })),
      rng
    );
    mixStereo(bus, widen(saturate(plate, 2), 0.7, 13302), 0, 0.4);
    mixStereo(bus, widen(shockwave(rng, 1, 5200, 260), 1, 13303), 0, 0.5);
    const jets = noise(0.7, rng);
    filter(jets, 'highpass', 5200, 0.7);
    shape(jets, strike(0.003, 0.14));
    mixStereo(bus, widen(jets, 1, 13304), 0.01, 0.35);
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

// ---------------------------------------------------------------------------
// Hangar refit (feel.md, "Hangar exploded view")
// ---------------------------------------------------------------------------

/** The hull opening: pneumatic release, then a wide rush of air as the modules fly out. */
function hangarWhoosh(variant: number): Stereo {
  const seed = 15000 + variant;
  return oneShot(1.1, seed, HALL, (bus, rng) => {
    const hiss = noise(0.35, rng);
    filter(hiss, 'highpass', 2800, 0.7);
    shape(hiss, strike(0.002, 0.07));
    mixStereo(bus, widen(hiss, 1, seed), 0, 0.4);
    const rush = noise(0.9, rng, 'pink');
    filter(rush, 'bandpass', (t) => 260 + 2600 * Math.sin(Math.PI * Math.min(1, t / 0.75)), 1.6);
    shape(
      rush,
      envelope([
        [0, 0],
        [0.12, 1],
        [0.38, 0.7],
        [0.8, 0],
      ])
    );
    mixStereo(bus, widen(rush, 1, seed + 1), 0.02, 0.85);
    const servo = oscillator(0.45, (t) => 420 + 520 * Math.min(1, t / 0.3), 'saw', rng.next());
    filter(servo, 'lowpass', 1500, 2);
    shape(
      servo,
      envelope([
        [0, 0],
        [0.03, 1],
        [0.34, 0.4],
        [0.42, 0],
      ])
    );
    place(bus, servo, 0.01, 0.1, variant === 1 ? -0.2 : 0.2);
  });
}

/** One mount letting go: a bright latch clank and a puff of venting gas. */
function hangarUnlatch(variant: number): Stereo {
  const seed = 15100 + variant;
  return oneShot(0.6, seed, SMALL_ROOM, (bus, rng) => {
    const pitch = [880, 760, 660][variant - 1] ?? 760;
    place(bus, clampClank(rng, pitch), 0, 0.7, variant === 2 ? 0 : variant === 1 ? -0.35 : 0.35);
    place(bus, crack(rng, 0.03, 0.002, 6500), 0, 0.35, 0);
    const vent = noise(0.3, rng);
    filter(vent, 'bandpass', 4200, 1.2);
    shape(vent, strike(0.004, 0.06));
    mixStereo(bus, widen(vent, 0.8, seed), 0.012, 0.28);
  });
}

/** Reassembly: a servo whine pulling the modules home into one weighty, ringing thunk. */
function hangarSeat(variant: number): Stereo {
  const seed = 15200 + variant;
  return oneShot(1.3, seed, HALL, (bus, rng) => {
    const whine = oscillator(0.32, (t) => 380 + 1300 * (t / 0.3) ** 2, 'saw', rng.next());
    filter(whine, 'bandpass', (t) => 900 + 2400 * (t / 0.3), 2.5);
    shape(
      whine,
      envelope([
        [0, 0],
        [0.05, 0.6],
        [0.2, 1],
        [0.225, 0],
      ])
    );
    // The whine stops short: a breath of nothing, and then the weight.
    place(bus, whine, 0, 0.14, 0);
    const at = 0.29;
    place(bus, thump(0.6, 150, 46, 0.14), at, 1.1, 0);
    place(bus, clampClank(rng, variant === 1 ? 470 : 430), at, 0.8, -0.15);
    place(bus, clampClank(rng, 610), at + 0.018, 0.5, 0.15);
    place(bus, crack(rng, 0.05, 0.004, 5200), at, 0.55, 0);
    const ring = modes(
      0.9,
      [
        { frequency: 233, gain: 0.4, decay: 0.32 },
        { frequency: 349, gain: 0.25, decay: 0.24 },
        { frequency: 1046, gain: 0.08, decay: 0.12 },
      ],
      rng
    );
    mixStereo(bus, widen(ring, 0.6, seed), at, 0.35);
  });
}

/** Tonnes landing on a deck: a long low push under the lock, with enough above 120 Hz for a phone. */
function hangarMass(variant: number): Stereo {
  const seed = 15250 + variant;
  return oneShot(1.6, seed, HALL, (bus, rng) => {
    place(bus, subDrop(1.4, variant === 1 ? 104 : 96, 37, 0.05, 0.42), 0, 1.1, 0);
    place(bus, saturate(thump(0.7, 210, 74, 0.2), 2.2), 0, 0.55, 0);
    const deck = modes(
      1.4,
      [
        { frequency: 61, gain: 0.5, decay: 0.5 },
        { frequency: 97, gain: 0.34, decay: 0.38 },
        { frequency: 143, gain: 0.24, decay: 0.26 },
        { frequency: 212, gain: 0.12, decay: 0.17 },
      ],
      rng
    );
    mixStereo(bus, widen(deck, 0.4, seed), 0.004, 0.6);
    const dust = noise(0.5, rng, 'pink');
    filter(dust, 'bandpass', 340, 0.8);
    shape(dust, strike(0.01, 0.13));
    mixStereo(bus, widen(dust, 0.9, seed + 1), 0.02, 0.2);
  });
}

/** A satellite taken in hand: its foil creaking under a glove. */
function itemFoil(variant: number): Stereo {
  const seed = 15400 + variant;
  return oneShot(0.42, seed, SMALL_ROOM, (bus, rng) => {
    let at = 0;
    for (let k = 0; at < 0.26; k++) {
      const creak = crack(rng, 0.018, 0.0012 + rng.next() * 0.004, 4200 + rng.next() * 5200);
      const swell = Math.sin(Math.PI * Math.min(1, (at + 0.05) / 0.31));
      place(bus, creak, at, (0.18 + rng.next() * 0.5) * swell, rng.next() * 1.2 - 0.6);
      at += 0.004 + rng.next() * (k % 5 === 4 ? 0.034 : 0.014);
    }
    const rustle = noise(0.3, rng);
    filter(rustle, 'bandpass', 6800, 1.1);
    shape(rustle, (t) => 0.5 * Math.sin(Math.PI * Math.min(1, t / 0.28)) ** 2);
    mixStereo(bus, widen(rustle, 0.8, seed), 0, 0.12);
  });
}

/** A tool set down on a steel bench: one bright knock and its small second bounce. */
function itemMetal(variant: number): Stereo {
  const seed = 15420 + variant;
  return oneShot(0.5, seed, SMALL_ROOM, (bus, rng) => {
    const f = [1480, 1320, 1610][variant - 1] ?? 1480;
    [0, 0.074].forEach((at, k) => {
      const knock = modes(
        0.36,
        [
          { frequency: f, gain: 0.5, decay: 0.07 },
          { frequency: f * 1.52, gain: 0.34, decay: 0.05 },
          { frequency: f * 2.76, gain: 0.2, decay: 0.028 },
          { frequency: f * 0.31, gain: 0.4, decay: 0.024 },
        ],
        rng
      );
      place(bus, knock, at, k === 0 ? 0.6 : 0.24, k === 0 ? -0.1 : 0.14);
      place(bus, crack(rng, 0.02, 0.0012, 5600), at, k === 0 ? 0.4 : 0.15, 0);
    });
  });
}

/** Ore turned over in its pod: a few dry stones knocking and the grit between them. */
function itemOre(variant: number): Stereo {
  const seed = 15440 + variant;
  return oneShot(0.55, seed, SMALL_ROOM, (bus, rng) => {
    let at = 0;
    for (let k = 0; k < 5; k++) {
      const f = 430 + rng.next() * 520;
      const stone = modes(
        0.14,
        [
          { frequency: f, gain: 0.6, decay: 0.017 },
          { frequency: f * 1.83, gain: 0.35, decay: 0.011 },
          { frequency: f * 3.1, gain: 0.18, decay: 0.006 },
        ],
        rng
      );
      place(bus, stone, at, 0.75 * 0.74 ** k, rng.next() - 0.5);
      place(bus, crack(rng, 0.02, 0.0018, 2600), at, 0.32 * 0.74 ** k, 0);
      at += 0.035 + rng.next() * 0.05;
    }
    const grit = noise(0.34, rng);
    filter(grit, 'bandpass', 2300, 0.9);
    shape(grit, (t) => strike(0.02, 0.09)(t) * (0.6 + 0.4 * Math.sin(t * 190)));
    mixStereo(bus, widen(grit, 0.7, seed), 0.02, 0.13);
  });
}

/** A new module locking into its mount: a clank under a rising two-note chime. */
function hangarSwap(): Stereo {
  return oneShot(1.2, 15300, HALL, (bus, rng) => {
    place(bus, clampClank(rng, 700), 0, 0.6, 0);
    place(bus, thump(0.4, 130, 55, 0.08), 0, 0.6, 0);
    [76, 83].forEach((midi, k) => {
      const bell = fm(0.9, midiHz(midi), 2, (t) => 1.3 * Math.exp(-t / 0.06) + 0.12);
      shape(bell, strike(0.001, 0.3));
      place(bus, bell, 0.05 + k * 0.08, 0.26, k === 0 ? -0.25 : 0.25);
    });
    const shine = noise(0.4, rng);
    filter(shine, 'highpass', 7000, 0.7);
    shape(shine, strike(0.01, 0.12));
    mixStereo(bus, widen(shine, 1, 15301), 0.06, 0.12);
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
function threatTone(): Stereo {
  return oneShot(0.26, 13400, SMALL_ROOM, (bus, rng) => {
    // Two stacked notes a fourth apart, hard-edged and dry: it has to cut through a fight on a
    // phone speaker, and leave room for the next one sixty milliseconds later.
    const seconds = 0.1;
    const pip = sum(seconds, [
      [oscillator(seconds, (t) => midiHz(76) * (1 + (0.05 * t) / seconds), 'square', 0), 0.55],
      [oscillator(seconds, (t) => midiHz(81) * (1 + (0.05 * t) / seconds), 'saw', 0), 0.35],
      [oscillator(seconds, midiHz(64), 'triangle', 0), 0.5],
    ]);
    filter(pip, 'lowpass', 4200, 1.1);
    shape(
      pip,
      envelope([
        [0, 0],
        [0.003, 1],
        [0.05, 0.75],
        [seconds, 0],
      ])
    );
    place(bus, pip, 0, 0.5, 0);
    place(bus, crack(rng, 0.015, 0.0015, 5200), 0, 0.22, 0);
  });
}

// ---------------------------------------------------------------------------
// Loops: rendered past their length, then crossfaded so the seam is silent.
// ---------------------------------------------------------------------------

/**
 * A hull's engine: a plasma thrum on the hull's note, pulsing a few times a second
 * under a faint turbine on its harmonics, over a trace of air and roar. The
 * game glides its rate, level and low-pass with thrust, speed and turning. It
 * plays for as long as a ship flies, so it is a purr that moves and not a
 * note held through the score's tune.
 */
function engineLoop(heavy: boolean): Stereo {
  const seconds = 2;
  const render = seconds + 0.4;
  const seed = heavy ? 14100 : 14000;
  const rng = new Rng(seed);
  const bus = stereo(render);
  // Every pitched layer and every modulation completes whole cycles in two seconds.
  const base = heavy ? 55 : 110;
  const wobble = (t: number) => 1 + 0.003 * Math.sin(2 * Math.PI * 3 * t);
  const partials = heavy
    ? [
        [2, 0.26],
        [3, 0.2],
        [4, 0.1],
        [6, 0.04],
      ]
    : [
        [2, 0.2],
        [4, 0.1],
        [6, 0.05],
        [9, 0.03],
        // The turbine's whistle, over the score's tune.
        [23, 0.022],
        [23.5, 0.022],
      ];
  partials.forEach(([multiple, gain], index) => {
    const partial = oscillator(
      render,
      (t) => base * (multiple ?? 1) * wobble(t),
      'sine',
      index * 0.17
    );
    place(bus, partial, 0, (gain ?? 0) * 0.32, index % 2 === 0 ? -0.15 : 0.15);
  });
  const thrum = oscillator(render, base, 'saw', 0);
  // Open to 800 Hz, so a phone still plays an engine and not only its air; the score's tune sits over that.
  filter(thrum, 'lowpass', heavy ? 760 : 820, 0.8);
  saturate(thrum, 1.6);
  // The Hauler chugs, seven strokes a second; the Scout's turbine only flutters.
  const stroke = (t: number) => Math.exp(-((t * 7) % 1) * 3.2);
  shape(
    thrum,
    heavy ? (t) => 0.12 + 0.88 * stroke(t) : (t) => 0.4 + 0.6 * Math.sin(2 * Math.PI * 9 * t) ** 2
  );
  mixStereo(bus, widen(thrum, 0.5, seed + 3), 0, heavy ? 0.42 : 0.16);
  const air = noise(render, rng, 'pink');
  filter(air, 'bandpass', heavy ? 700 : 2400, 1.3);
  shape(
    air,
    heavy ? (t) => 0.3 + 0.7 * stroke(t) : (t) => 0.85 + 0.15 * Math.sin(2 * Math.PI * 1.5 * t)
  );
  mixStereo(bus, widen(air, 1, seed + 1), 0, heavy ? 0.1 : 0.08);
  const roar = noise(render, rng, 'brown');
  filter(roar, 'lowpass', heavy ? 320 : 220, 0.8, 0, 2);
  filter(roar, 'highpass', 70, 0.7, 0, 2);
  mixStereo(bus, widen(roar, 1, seed + 2), 0, heavy ? 0.25 : 0.07);
  if (heavy) {
    const growl = fm(render, 55, 0.5, 1.6);
    filter(growl, 'lowpass', 400, 1);
    place(
      bus,
      shape(saturate(growl, 2), (t) => 0.4 + 0.6 * stroke(t)),
      0,
      0.16,
      0
    );
  }
  // This loop is heard, not felt: it plays for as long as the pilot thrusts, so it keeps out of
  // the sub, which belongs to impacts. The Hauler's own weight is `engine-heft`, under thrust only.
  filter(bus.left, 'highpass', heavy ? 75 : 95, 0.7, 0, 2);
  filter(bus.right, 'highpass', heavy ? 75 : 95, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * The Hauler's weight, under its engine while it pushes: big pistons, seven strokes a second, each
 * a thump falling from 160 to 85 Hz, a knock at 200-500 Hz that a phone can play and a loose plate rattling
 * after it. It plays for as long as the ship flies, so it stays out of the sub: held at 45 Hz it was
 * 40% of all the sound in a cruise, and the score's kick and every impact had to be heard over it.
 */
function engineHeftLoop(): Stereo {
  const seconds = 2;
  const render = seconds + 0.4;
  const rng = new Rng(14120);
  const bus = stereo(render);
  const stroke = (fall: number) => (t: number) => {
    const at = (t * 7) % 1;
    return Math.min(1, at / 0.05) * Math.exp(-at * fall);
  };
  // Every other stroke is the heavier one, over fourteen strokes: a gait, not a buzz.
  const gait = (t: number) => (Math.floor(t * 7) % 2 === 0 ? 1 : 0.7);
  const pistonHz = (t: number) => 85 + 75 * Math.exp(-((t * 7) % 1) * 7);
  const piston = sum(render, [
    [oscillator(render, pistonHz, 'sine', 0), 0.8],
    [oscillator(render, pistonHz, 'saw', 0.1), 0.3],
  ]);
  filter(piston, 'lowpass', 320, 0.8);
  shape(piston, (t) => stroke(2)(t) * gait(t));
  place(bus, saturate(piston, 2.4), 0, 1, 0);
  const knock = noise(render, rng, 'pink');
  filter(knock, 'bandpass', 310, 1.6);
  shape(knock, (t) => stroke(7)(t) * gait(t));
  place(bus, saturate(knock, 4), 0, 0.8, 0);
  const plate = noise(render, rng);
  filter(plate, 'bandpass', 1450, 3);
  shape(plate, (t) => stroke(11)(t + 0.05) * (0.4 + 0.6 * gait(t)));
  mixStereo(bus, widen(plate, 0.9, 14121), 0, 0.16);
  filter(bus.left, 'highpass', 70, 0.7, 0, 2);
  filter(bus.right, 'highpass', 70, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * A rock skimming past the hull: air torn by the pass, its band rising as the
 * rock closes and falling as it recedes (a small Doppler), a faint whistle
 * gliding down with it and a low push of air, swelling for 0.3 s to the
 * nearest point and fading as the rock recedes. It travels from one side to
 * the other; the game pans the whole pass toward the rock.
 */
function passBy(variant: number): Stereo {
  // Six gestures: how long the wake is, how high the air tears, how narrow the band is,
  // how much body moves with it and how many times the wake flutters.
  const [length, peak, narrow, heft, flutter] = (
    [
      [0.5, 3300, 1.2, 0.3, 0],
      [0.95, 1500, 1.8, 0.9, 5],
      [0.7, 2300, 2.8, 0.4, 0],
      [1.25, 950, 1.1, 1.3, 3],
      [0.58, 4300, 1.6, 0.15, 11],
      [0.85, 1900, 1, 0.7, 8],
    ] as const
  )[variant - 1] ?? [0.7, 2200, 1.6, 0.5, 0];
  return oneShot(length + 0.35, 14500 + variant, SMALL_ROOM, (bus, rng) => {
    // The game starts a pass 0.3 s ahead of the nearest point, so every take peaks there.
    const closest = 0.3;
    const band = (t: number) => {
      const x = Math.min(1, t / closest);
      return t < closest ? 450 + (peak - 450) * x * x : peak * 0.72 ** ((t - closest) / 0.12);
    };
    const swell = envelope(
      [
        [0, 0],
        [closest, 1],
        [length, 0],
      ],
      2
    );
    const rush = noise(length, rng, 'pink');
    filter(rush, 'bandpass', band, narrow);
    shape(
      rush,
      (t) => swell(t) * (1 - (flutter > 0 ? 0.55 : 0) * Math.sin(Math.PI * flutter * t) ** 2)
    );
    const sweep = (sign: number) => (t: number) => {
      const x = Math.min(1, t / length);
      return 0.5 + 0.5 * sign * (x * 2 - 1);
    };
    const left = Float32Array.from(rush);
    const right = Float32Array.from(rush);
    shape(left, sweep(-1));
    shape(right, sweep(1));
    mixStereo(bus, { left, right }, 0, 0.9);
    const whistle = oscillator(length, (t) => band(t) * 0.55, 'sine', 0);
    shape(whistle, swell);
    place(bus, whistle, 0, 0.05, 0);
    const push = noise(length, rng, 'brown');
    filter(push, 'lowpass', 300, 0.8);
    filter(push, 'highpass', 110, 0.7);
    shape(push, swell);
    mixStereo(bus, widen(push, 0.6, 14590 + variant), 0, heft);
  });
}

/**
 * The cable under load. Its lay grips and slips (a ratchet of short dry
 * grains), the wire hums on its own inharmonic modes and a low growl leans on
 * both. The game climbs its pitch, brightness and level with the stretch and
 * the cargo's swing, so the hand on the line is always heard.
 */
function towStrainLoop(): Stereo {
  const seconds = 4;
  const render = seconds + 0.4;
  const rng = new Rng(14200);
  const bus = stereo(render);
  // The line is bowed by its own load: one long note that never lets go, its grip slipping now and then.
  // Most of it cries between 600 Hz and 3 kHz, over the band's bass and kick, where a phone plays it too.
  const slip = grain(render, 0.047, rng);
  const mouth = (t: number) =>
    300 +
    110 * Math.sin((2 * Math.PI * t) / seconds) +
    50 * Math.sin((2 * Math.PI * 3 * t) / seconds);
  const cries = [
    { over: 1, q: 3, drive: 3, spread: 0.5, gain: 0.42 },
    { over: 2.9, q: 6, drive: 4, spread: 0.9, gain: 0.62 },
    { over: 5.6, q: 7, drive: 3, spread: 1, gain: 0.4 },
  ];
  for (const [k, hz] of [73.5, 98, 146.75].entries()) {
    const bow = oscillator(
      render,
      (t) =>
        hz * (1 + 0.012 * Math.sin(2 * Math.PI * (0.5 + 0.25 * k) * t) - 0.05 * slip(t + 0.1 * k)),
      'saw',
      rng.next()
    );
    for (const [n, { over, q, drive, spread, gain }] of cries.entries()) {
      const cry = Float32Array.from(bow);
      filter(cry, 'bandpass', (t) => over * mouth(t), q);
      shape(cry, (t) => 0.7 - 0.2 * n + (0.3 + 0.2 * n) * slip(t + 0.05 * k));
      mixStereo(
        bus,
        widen(saturate(cry, drive), spread, 14204 + 4 * n + k),
        0,
        gain * (1 - 0.15 * k)
      );
    }
  }
  // Dry strands letting go one at a time: the grit that says steel.
  const strands = crackle(render, 24, rng);
  filter(strands, 'bandpass', 2700, 0.9);
  shape(strands, (t) => 0.25 + 0.75 * slip(t + 0.02));
  mixStereo(bus, widen(strands, 1, 14218), 0, 0.45);
  // The wire over it: beating pairs of modes, off any chord the score plays.
  for (const [k, hz] of [687, 1129].entries()) {
    const wire = sum(render, [
      [oscillator(render, hz, 'triangle', rng.next()), 0.5],
      [oscillator(render, hz + 1.5 + k, 'triangle', rng.next()), 0.5],
    ]);
    shape(wire, (t) => 0.55 + 0.45 * slip(t + 0.013 * k));
    place(bus, wire, 0, 0.14 / (1 + k * 0.6), k === 0 ? -0.5 : 0.5);
  }
  // The strain sits over 200 Hz: under it a haul belongs to the score's kick and bass, and then to the smash.
  filter(bus.left, 'highpass', 230, 0.7, 0, 2);
  filter(bus.right, 'highpass', 230, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * The mass at the end of the line: stone shouldering through dust at 200-600 Hz and loose pieces knocking on it.
 * The game plays it lower and louder the heavier the cargo and leans on it with the line's pull. It has no
 * bottom of its own: it plays for the whole of a haul, and a rumble that never stops takes the
 * kick away from the score and the drop away from the smash.
 */
function towDragLoop(): Stereo {
  const seconds = 4;
  const render = seconds + 0.4;
  const rng = new Rng(14220);
  const bus = stereo(render);
  const heave = grain(render, 0.19, rng);
  const mass = noise(render, rng, 'brown');
  filter(mass, 'bandpass', (t) => 290 + 50 * Math.sin((2 * Math.PI * t) / 2), 1.1);
  shape(mass, (t) => 0.3 + 0.7 * heave(t));
  mixStereo(bus, widen(saturate(mass, 3), 1, 14221), 0, 0.9);
  for (let k = 0; k < 9; k++) {
    const knock = noise(0.16, rng, 'pink');
    filter(knock, 'bandpass', rng.range(260, 520), 3);
    saturate(shape(knock, strike(0.004, rng.range(0.02, 0.05))), 2);
    place(
      bus,
      knock,
      (k / 9) * seconds + rng.range(0, 0.35),
      rng.range(0.15, 0.4),
      rng.range(-0.8, 0.8)
    );
  }
  const dust = noise(render, rng, 'pink');
  filter(dust, 'bandpass', 1400, 0.8);
  shape(dust, (t) => 0.3 + 0.7 * heave(t + 0.1));
  mixStereo(bus, widen(dust, 1, 14222), 0, 0.16);
  filter(bus.left, 'highpass', 200, 0.7, 0, 2);
  filter(bus.right, 'highpass', 200, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * Stone held against stone or plate: a coarse, uneven rasp with grit in it.
 * It plays for as long as a contact near the pilot keeps rubbing.
 */
function scrapeLoop(): Stereo {
  const seconds = 2;
  const render = seconds + 0.4;
  const rng = new Rng(14240);
  const bus = stereo(render);
  const rasp = grain(render, 0.0075, rng);
  const heave = grain(render, 0.11, rng);
  const stone = noise(render, rng, 'pink');
  filter(stone, 'bandpass', (t) => 520 + 160 * Math.sin(2 * Math.PI * 1 * t), 0.9);
  shape(stone, (t) => rasp(t) * (0.4 + 0.6 * heave(t)));
  mixStereo(bus, widen(saturate(stone, 4), 0.9, 14241), 0, 1);
  const grit = crackle(render, 420, rng);
  filter(grit, 'bandpass', 2600, 0.8);
  shape(grit, (t) => 0.3 + 0.7 * heave(t));
  mixStereo(bus, widen(grit, 1, 14242), 0, 0.8);
  filter(bus.left, 'highpass', 140, 0.7, 0, 2);
  filter(bus.right, 'highpass', 140, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * A deposit close to failing: a low stone groan that grips and slips, with
 * hairline cracks ticking through it. The game swells it as the rock wears.
 */
function rockGroanLoop(): Stereo {
  const seconds = 4;
  const render = seconds + 0.4;
  const rng = new Rng(14270);
  const bus = stereo(render);
  const slip = grain(render, 0.045, rng);
  for (const [hz, q, gain, pan] of [
    [190, 6, 1, -0.3],
    [285, 7, 0.75, 0.35],
    [455, 8, 0.4, 0],
  ] as const) {
    const groan = noise(render, rng, 'brown');
    filter(groan, 'bandpass', (t) => hz * (1 + 0.16 * Math.sin(2 * Math.PI * 0.25 * t + pan)), q);
    shape(groan, (t) => 0.2 + 0.8 * slip(t + 0.02 * pan));
    place(bus, saturate(groan, 6), 0, gain, pan);
  }
  const hairline = crackle(render, 26, rng);
  filter(hairline, 'bandpass', 2300, 1.4);
  mixStereo(bus, widen(hairline, 1, 14271), 0, 1.6);
  filter(bus.left, 'highpass', 110, 0.7, 0, 2);
  filter(bus.right, 'highpass', 110, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * A towed rock picking up speed: an endlessly rising Shepard glissando over a
 * sixteenth-note rush of air. The game raises its level and rate with the
 * rock's speed, so a swing builds tension toward the smash. It has no key,
 * so it never fights the score's harmony.
 */
function towRiserLoop(): Stereo {
  const seconds = 4;
  const render = seconds + 0.4;
  const rng = new Rng(14250);
  const bus = stereo(render);
  const octaves = 6;
  const centre = Math.log2(700 / 110);
  for (let k = 0; k < octaves; k++) {
    const tone = oscillator(render, (t) => 110 * 2 ** (k + t / seconds), 'triangle', rng.next());
    shape(tone, (t) => {
      const octave = (k + t / seconds) % octaves;
      return Math.exp(-((octave - centre) ** 2) / 2.2);
    });
    mixStereo(bus, widen(tone, 0.5, 14251 + k), 0, 0.16);
  }
  const rush = noise(render, rng, 'pink');
  filter(rush, 'bandpass', 2600, 0.8);
  shape(rush, (t) => 0.55 + 0.45 * Math.max(0, Math.sin(2 * Math.PI * 8 * t)));
  mixStereo(bus, widen(rush, 1, 14260), 0, 0.22);
  filter(bus.left, 'highpass', 110, 0.7, 0, 2);
  filter(bus.right, 'highpass', 110, 0.7, 0, 2);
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

/**
 * The air a hull tears through: a wide pink-noise rush in two bands that
 * breathe against each other, and a thin top hiss. The game opens its
 * low-pass, raises its rate and swells it with speed, so flying fast sounds
 * fast whatever the engine is doing.
 */
function flightAirLoop(): Stereo {
  const seconds = 2;
  const render = seconds + 0.4;
  const rng = new Rng(14400);
  const bus = stereo(render);
  const low = noise(render, rng, 'pink');
  filter(low, 'bandpass', (t) => 700 + 160 * Math.sin(2 * Math.PI * 0.5 * t), 0.9);
  shape(low, (t) => 0.8 + 0.2 * Math.sin(2 * Math.PI * 1 * t));
  mixStereo(bus, widen(low, 1, 14401), 0, 0.9);
  const high = noise(render, rng, 'pink');
  filter(high, 'bandpass', (t) => 2600 + 500 * Math.sin(2 * Math.PI * 0.5 * t + 2), 1.1);
  shape(high, (t) => 0.75 + 0.25 * Math.sin(2 * Math.PI * 1.5 * t + 1));
  mixStereo(bus, widen(high, 1, 14402), 0, 0.55);
  const hiss = noise(render, rng, 'white');
  filter(hiss, 'highpass', 6500, 0.7);
  mixStereo(bus, widen(hiss, 1, 14403), 0, 0.05);
  filter(bus.left, 'highpass', 180, 0.7, 0, 2);
  filter(bus.right, 'highpass', 180, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * A hard bank: air folding over the hull, a band of noise that swells and
 * sweeps up and back down with a low push under it,
 * sweeping across the stereo field (the game pans it toward the turn).
 */
function bankWhoosh(variant: number): Stereo {
  // Four gestures, not four copies: a flick, a long lean, a low heave and a bright slice.
  const [length, top, peakAt] = (
    [
      [0.38, 2600, 0.1],
      [0.9, 1900, 0.34],
      [0.62, 1100, 0.2],
      [0.5, 4200, 0.26],
    ] as const
  )[variant - 1] ?? [0.5, 2400, 0.16];
  return oneShot(length + 0.25, 14600 + variant, SMALL_ROOM, (bus, rng) => {
    const band = (t: number) =>
      t < peakAt ? 600 + (top - 600) * (t / peakAt) ** 1.5 : top * 0.6 ** ((t - peakAt) / 0.12);
    const swell = envelope(
      [
        [0, 0],
        [peakAt, 1],
        [length, 0],
      ],
      2
    );
    const rush = noise(length, rng, 'pink');
    filter(rush, 'bandpass', band, 1.8);
    shape(rush, swell);
    const left = Float32Array.from(rush);
    const right = Float32Array.from(rush);
    shape(left, (t) => 0.9 - 0.6 * Math.min(1, t / length));
    shape(right, (t) => 0.3 + 0.6 * Math.min(1, t / length));
    mixStereo(bus, { left, right }, 0, 1);
    const push = noise(length, rng, 'brown');
    filter(push, 'bandpass', 260, 1.1);
    shape(push, swell);
    mixStereo(bus, widen(push, 0.5, 14650 + variant), 0, 0.7);
  });
}

/**
 * The engine catching, a voice for each hull. The Scout's turbine lights with a tick and shoots up a fifth
 * on a bright jet; the Hauler's coughs twice in the chest, then its big burner opens behind the second.
 */
function thrustOn(heavy: boolean, variant: number): Stereo {
  const seed = 14700 + (heavy ? 40 : 0) + variant;
  const tone = [1, 1.07, 0.94][variant - 1] ?? 1;
  if (heavy) {
    return oneShot(0.7, seed, SMALL_ROOM, (bus, rng) => {
      for (const [at, gain] of [
        [0, 0.8],
        [0.085, 1],
      ] as const) {
        const cough = noise(0.2, rng, 'pink');
        filter(cough, 'bandpass', (t) => tone * (330 + 700 * Math.exp(-t / 0.025)), 1.1);
        shape(cough, strike(0.0015, 0.045));
        place(bus, saturate(cough, 5), at, gain, at === 0 ? -0.15 : 0.15);
        const chest = oscillator(0.18, 146 * tone, 'triangle', 0.25);
        shape(chest, strike(0.002, 0.04));
        place(bus, saturate(chest, 2.5), at, 0.7 * gain, 0);
      }
      const burner = noise(0.6, rng, 'pink');
      filter(
        burner,
        'bandpass',
        (t) => 500 + 1500 * Math.min(1, t / 0.12) * Math.exp(-t / 0.4),
        0.8
      );
      shape(burner, (t) => Math.min(1, t / 0.05) * Math.exp(-t / 0.16));
      mixStereo(bus, widen(saturate(burner, 2.5), 1, seed), 0.085, 0.75);
      const growl = supersaw(0.55, (t) => tone * (73 + 37 * Math.min(1, t / 0.2)), 3, 14, rng);
      filter(growl, 'bandpass', 620, 0.8);
      shape(growl, (t) => Math.min(1, t / 0.03) * Math.exp(-t / 0.16));
      mixStereo(bus, widen(saturate(growl, 2), 0.5, seed + 9), 0.085, 0.5);
    });
  }
  return oneShot(0.55, seed, SMALL_ROOM, (bus, rng) => {
    place(bus, crack(rng, 0.03, 0.003, 5200), 0, 0.55, 0);
    const jet = noise(0.45, rng);
    filter(jet, 'bandpass', (t) => tone * (1100 + 3600 * Math.min(1, t / 0.07)), 1.1);
    shape(jet, (t) => Math.min(1, t / 0.006) * Math.exp(-t / 0.1));
    mixStereo(bus, widen(saturate(jet, 2), 1, seed), 0, 0.8);
    const spin = (t: number) => 440 * tone * (1.5 - 0.5 * Math.exp(-t / 0.05));
    const turbine = sum(0.45, [
      [oscillator(0.45, spin, 'saw', rng.next()), 0.5],
      [oscillator(0.45, (t) => 2.01 * spin(t), 'triangle', rng.next()), 0.4],
    ]);
    filter(turbine, 'lowpass', (t) => 1400 + 3800 * Math.exp(-t / 0.08), 1.4);
    shape(turbine, strike(0.004, 0.1));
    mixStereo(bus, widen(turbine, 0.6, seed + 9), 0, 0.42);
    const kick = oscillator(0.15, 220 * tone, 'triangle', 0.25);
    shape(kick, strike(0.001, 0.03));
    place(bus, saturate(kick, 2), 0, 0.5, 0);
  });
}

/** The throttle shut: the Scout's turbine runs down a sixth with a sigh, the Hauler's burner chokes and its valves clap to. */
function thrustOff(heavy: boolean, variant: number): Stereo {
  const seed = 14780 + (heavy ? 10 : 0) + variant;
  const tone = variant === 1 ? 1 : 0.93;
  return oneShot(0.55, seed, SMALL_ROOM, (bus, rng) => {
    const from = (heavy ? 220 : 660) * tone;
    const down = (t: number) => from * (0.58 + 0.42 * Math.exp(-t / 0.11));
    const spool = sum(0.45, [
      [oscillator(0.45, down, 'saw', rng.next()), 0.6],
      [oscillator(0.45, (t) => 1.505 * down(t), 'triangle', rng.next()), 0.4],
    ]);
    filter(spool, 'lowpass', (t) => (heavy ? 500 : 900) + 1800 * Math.exp(-t / 0.07), 1.2);
    shape(spool, (t) => Math.min(1, t / 0.008) * Math.exp(-t / 0.11));
    mixStereo(bus, widen(spool, 0.6, seed), 0, 0.6);
    const sigh = noise(0.4, rng, 'pink');
    filter(sigh, 'bandpass', (t) => (heavy ? 300 : 800) + 2000 * Math.exp(-t / 0.06), 1);
    shape(sigh, strike(0.004, 0.08));
    mixStereo(bus, widen(sigh, 1, seed + 5), 0, 0.7);
    if (heavy) {
      place(bus, clampClank(rng, 340 * tone), 0.06, 0.45, -0.2);
      place(bus, clampClank(rng, 290 * tone), 0.13, 0.35, 0.2);
    }
  });
}

/**
 * A hull riding a contour rail: a magnetic hum on the rail's chord (whole
 * cycles of its slow beat in two seconds), shimmering eight times a second,
 * with sparse electric ticks over it. It plays while the lock holds; the game
 * raises its pitch with speed.
 */
function contourHumLoop(): Stereo {
  const seconds = 2;
  const render = seconds + 0.4;
  const rng = new Rng(14800);
  const bus = stereo(render);
  const shimmer = (t: number) => 0.7 + 0.3 * Math.sin(2 * Math.PI * 8 * t) ** 2;
  (
    [
      [220, 0.4, -0.2],
      [220.5, 0.4, 0.2],
      [330, 0.22, 0],
      [440, 0.12, -0.3],
      [661, 0.05, 0.3],
    ] as const
  ).forEach(([hz, gain, pan], index) => {
    const tone = oscillator(render, hz, index < 2 ? 'triangle' : 'sine', index * 0.31);
    shape(tone, shimmer);
    place(bus, tone, 0, gain * 0.35, pan);
  });
  const field = noise(render, rng, 'pink');
  filter(field, 'bandpass', 1500, 3);
  shape(field, shimmer);
  mixStereo(bus, widen(field, 1, 14801), 0, 0.25);
  const ticks = crackle(render, 14, rng);
  filter(ticks, 'bandpass', 5200, 1.5);
  mixStereo(bus, widen(ticks, 1, 14802), 0, 0.25);
  filter(bus.left, 'highpass', 150, 0.7, 0, 2);
  filter(bus.right, 'highpass', 150, 0.7, 0, 2);
  return crossfadeLoop(bus, seconds);
}

/**
 * The hangar bay at rest: a low room tone, slow ventilation and the far-off
 * tick and clank of other bays, so the refit screen sits in a place.
 */
function hangarHumLoop(): Stereo {
  const seconds = 4;
  const render = seconds + 0.4;
  const rng = new Rng(15400);
  const bus = stereo(render);
  const room = noise(render, rng, 'brown');
  filter(room, 'lowpass', 260, 0.7, 0, 2);
  mixStereo(bus, widen(room, 1, 15401), 0, 1.2);
  const vent = noise(render, rng, 'pink');
  filter(vent, 'bandpass', (t) => 700 + 160 * Math.sin((2 * Math.PI * t) / 4), 0.9);
  shape(vent, (t) => 0.75 + 0.25 * Math.sin((2 * Math.PI * t) / 2));
  mixStereo(bus, widen(vent, 1, 15402), 0, 0.22);
  // Mains hum: whole cycles in four seconds.
  const hum = oscillator(render, 120, 'triangle', 0);
  filter(hum, 'lowpass', 500, 0.8);
  place(bus, hum, 0, 0.04, 0);
  for (const [at, f, pan] of [
    [0.6, 520, -0.6],
    [2.3, 410, 0.5],
    [3.4, 690, -0.2],
  ] as const) {
    const far = clampClank(rng, f);
    filter(far, 'lowpass', 1800, 0.7);
    place(bus, far, at, 0.08, pan);
  }
  filter(bus.left, 'highpass', 60, 0.7, 0, 2);
  filter(bus.right, 'highpass', 60, 0.7, 0, 2);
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
  'impact-crack': (v) => impactCrack(v),
  'impact-front': (v) => impactFront(v),
  'impact-sub': (v) => impactSub(v),
  'body-ice': (v) => impactBody('ice', v),
  'body-metal': (v) => impactBody('metal', v),
  'body-rubble': (v) => impactBody('rubble', v),
  'body-crystal': (v) => impactBody('crystal', v),
  'debris-ice': (v) => impactDebris('ice', v),
  'debris-metal': (v) => impactDebris('metal', v),
  'debris-rubble': (v) => impactDebris('rubble', v),
  'debris-crystal': (v) => impactDebris('crystal', v),
  'chip-thump': (v) => chipThump(v),
  'hull-shard': (v) => hullShard(v),
  'break-boom': (v) => breakBoom(v),
  'collapse-ice': (v) => rockCollapse('ice', v),
  'collapse-metal': (v) => rockCollapse('metal', v),
  'collapse-rubble': (v) => rockCollapse('rubble', v),
  'collapse-crystal': (v) => rockCollapse('crystal', v),
  'shatter-ice': (v) => rockShatter('ice', v),
  'shatter-metal': (v) => rockShatter('metal', v),
  'shatter-rubble': (v) => rockShatter('rubble', v),
  'shatter-crystal': (v) => rockShatter('crystal', v),
  'burst-ice': (v) => rockBurst('ice', v),
  'burst-metal': (v) => rockBurst('metal', v),
  'burst-rubble': (v) => rockBurst('rubble', v),
  'burst-crystal': (v) => rockBurst('crystal', v),
  boom: (v) => boom(v),
  'smash-drop': (v) => smashDrop(v),
  'chip-knock': (v) => chipKnock(v),
  'hull-hit': (v) => hullHit(v),
  'ship-collapse': (v) => shipCollapse(v),
  'smash-roll': (v) => smashRoll(v),
  'hull-plate': (v) => hullPlate(v),
  'cargo-spill': (v) => cargoSpill(v),
  'hull-groan': (v) => hullGroan(v),
  'hull-alarm': () => hullAlarm(),
  'rock-stress': (v) => rockStress(v),
  respawn: () => respawn(),
  'tow-launch': (v) => towLaunch(v),
  'tow-latch': (v) => towLatch(v),
  'tow-release': () => towRelease(),
  'tow-creak': (v) => towCreak(v),
  'tow-twang': (v) => towTwang(v),
  'tow-snap': (v) => towSnap(v),
  'furnace-swallow': (v) => furnaceSwallow(v),
  'furnace-reward': () => furnaceReward(),
  'reward-glitter': (v) => rewardGlitter(v),
  'loot-pickup': (v) => lootPickup(v),
  'tap-eject': () => tapEject(),
  'loot-break': (v) => lootBreak(v),
  'satellite-collect': () => satelliteCollect(),
  'satellite-equip': () => satelliteEquip(),
  'satellite-break': () => satelliteBreak(),
  'contour-lock': () => contourLock(),
  'contour-release': () => contourRelease(),
  'contour-break': () => contourBreak(),
  'contour-flick': () => contourFlick(),
  'contour-blocked': () => contourBlocked(),
  boost: (v) => boost(v),
  scan: () => scan(),
  'count-tick': (v) => countTick(v),
  'payout-stamp': (v) => payoutStamp(v),
  'payout-flight': () => payoutFlight(),
  'ui-tick': (v) => uiTick(v),
  'ui-hover': (v) => uiHover(v),
  'ui-confirm': () => uiConfirm(),
  'select-scout': () => selectScout(),
  'select-hauler': () => selectHauler(),
  'launch-ignition': () => launchIgnition(),
  'launch-landing': () => launchLanding(),
  warning: () => warning(),
  'threat-tone': () => threatTone(),
  'engine-scout': () => engineLoop(false),
  'engine-hauler': () => engineLoop(true),
  'engine-heft': () => engineHeftLoop(),
  'pass-by': (v) => passBy(v),
  'tow-strain': () => towStrainLoop(),
  'tow-drag': () => towDragLoop(),
  'rock-scrape': () => scrapeLoop(),
  'rock-groan': () => rockGroanLoop(),
  'tow-riser': () => towRiserLoop(),
  'furnace-roar': () => furnaceRoarLoop(),
  'flight-air': () => flightAirLoop(),
  'contour-hum': () => contourHumLoop(),
  'bank-whoosh': (v) => bankWhoosh(v),
  'thrust-scout': (v) => thrustOn(false, v),
  'thrust-hauler': (v) => thrustOn(true, v),
  'thrust-cut-scout': (v) => thrustOff(false, v),
  'thrust-cut-hauler': (v) => thrustOff(true, v),
  'hangar-whoosh': (v) => hangarWhoosh(v),
  'hangar-unlatch': (v) => hangarUnlatch(v),
  'hangar-seat': (v) => hangarSeat(v),
  'hangar-swap': () => hangarSwap(),
  'hangar-mass': (v) => hangarMass(v),
  'item-foil': (v) => itemFoil(v),
  'item-metal': (v) => itemMetal(v),
  'item-ore': (v) => itemOre(v),
  'hangar-hum': () => hangarHumLoop(),
};
