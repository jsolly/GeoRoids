/**
 * The mix graph every GeoRoids sound passes through.
 *
 *   world beds (loops) ─ beds ─ pump ─ thin ─ carve ─ note ──── width ─┐
 *   world effects ──────── sfx ────────────────────────────────┤
 *   air past the hull ──── air ──────────────────────────────── width ─┤
 *   score ─ layers ─ music ─ breath ─ lows ─ hole ─ settled ─ side-chain ─ carve ─ width ┤
 *   stingers ─────────────────────── accents ──────────────────── width ┴─ muffle ─┐
 *   the pilot's own hull hits ─ focus ────────────────────────────────────┤
 *   interface clicks ───────── ui ────────────────────────────────────────┴─ master ─ weight ─ limiter ─ trim ─ true-peak clip ─ guard ─ speakers
 *
 * On phones and tablets `weight` also feeds `limiter` through a bass
 * harmonics path (see `SPEAKER_SPLIT_HZ`) and `handsetVoice` lifts the
 * effects' presence and chest.
 *
 * The score owns a kick and a sub bass, so the low end has to be handed over
 * on purpose: `holdBreath` closes a steep high-pass on the score as a payoff
 * nears (a rock about to break, cargo about to strike or be swallowed) and
 * snaps it open on the hit. The bed has no lows left when the impact's
 * thump lands, and the bass returning under the debris is the drop.
 *
 * The score also rides under the one-shot effects all the time: an
 * audio-rate side-chain keyed by `sfx` and `focus` cuts it by up to 5 dB
 * while shots and chips sound, so the moment-to-moment layer is
 * always heard over the arrangement (see `SIDECHAIN_MAX_DB`), and its lows
 * by more, so the kick never beats the pilot's own hits. The whooshes of flying
 * go out on `air`, which plays like `sfx` but keys nothing: a pilot passes a
 * rock every second or two, and the groove has to run through that.
 *
 * The world's loops give way to the band as well: the engines hold one note, an A at 110 Hz, right where
 * the kick and the bass speak, so a fixed dip is cut there (`BEDS_NOTE_HZ`) and every kick, keyed by the
 * drums on `beat`, pushes the loops down for its own length (`PUMP_MAX_DB`).
 *
 * Big events side-chain every bed: `duckBeds` pulls the whole score and the
 * continuous world loops (engines, tow strain, furnace roar) down 9-14 dB
 * within about 10 ms of the hit and lets them back over about 400 ms, and
 * cuts the score's lows (`lows`, a shelf under 280 Hz) about twice as deep,
 * so an impact's sub drop and body own the low end for their moment instead
 * of fighting the score's bass for it. The beds and the score also pass a
 * fixed `carve`, a broad dip around 320 Hz, so their low-mid hum never sits
 * where an impact's body speaks, and the whole mix gets its `weight`, a shelf
 * under 90 Hz that puts back the sub-bass the references carry (their clips
 * hold 5-8 dB more energy under 120 Hz than ours did, and 4-5 dB less between
 * 120 and 500). Stingers ride their own `accents` bus, which no impact
 * ducks: a stinger is the musical tail under a hit, and ducked with the score
 * it bloomed only when the duck let go, a quarter second after the hit. They
 * duck only `layers`, the way a fanfare sits over its own band. A hull hit
 * closes the `muffle` low-pass over the world and the score for a moment while
 * the hit itself, on `focus`, stays crisp; it closes at most once a second
 * and never for longer than a breath, so a run of hits never buries the mix. The last stage is a soft clipper
 * whose curve never exceeds -3.8 dBFS, oversampled so inter-sample peaks stay
 * under it too: the limiter catches what it can, the clipper guarantees the
 * ceiling, so the biggest smash can never clip the output. The
 * margin under the usual -1 dBTP is for a sharp crack's overshoot, in the
 * oversampler's own filter and again in the lossy recording of a stream,
 * so effects keep their clicks at a millisecond or more of attack.
 *
 * There is no glue compressor: a Web Audio compressor adds automatic makeup
 * gain, which lifted the quiet bed of open space by several dB and squeezed the
 * distance between cruising and a smash. The limiter is a safety, not a
 * level: the cue ladder (`cues.ts`) is staged so only a smash's first
 * milliseconds reach it. When every break drove it 15 dB deep, it held each
 * event's tail at the same ceiling for a second, so breaks, smashes,
 * deliveries and hull hits all peaked alike and none of them decayed.
 * `trim` takes back exactly the makeup gain it adds.
 */

/** Overall level into the limiter. */
const MASTER_GAIN = 5.1;
const SFX_GAIN = 1;
const UI_GAIN = 0.8;
/**
 * The score is a bed, not the lead: at full intensity it sits about 14 dB
 * under a smash's loudest moment, so every big event has room to rise out of
 * it. The title theme, which plays alone, sets its own level on this bus.
 */
const MUSIC_GAIN = 0.42;
/**
 * While a sheet covers the game (the hangar, ship tools, the map) the score plays from the next
 * room: this much quieter, dB, and closed to this, Hz, over this time constant, s.
 */
const SETTLE_DB = 9;
const SETTLE_HZ = 900;
const SETTLE_SECONDS = 0.35;
/** How fast a duck closes (time constant, s): the bed is down within 10 ms of the hit. */
const DUCK_ATTACK = 0.004;
/** How fast it opens again after its hold: about 95% back within 400 ms. */
const DUCK_RELEASE = 0.13;
/**
 * The breath before a great blow (`openHole`): the world's loops step down this far, dB, and the band this far
 * and behind a low-pass, Hz, closing and opening over these time constants, s. A filtered tail of the
 * score always stays under it: with nothing there it was heard as a dropout.
 */
const HOLE_BEDS_DB = 14;
const HOLE_DB = 5;
const HOLE_HZ = 1100;
const HOLE_CLOSE = 0.02;
const HOLE_OPEN = 0.03;
/** While a rock hangs on the line the world's loops give up this much, dB, under this, Hz, over this time constant, s. */
const TOW_THIN_HZ = 210;
const TOW_THIN_DB = 10;
const TOW_THIN_SECONDS = 0.25;
/** The score's low shelf: below this the side-chain cuts deeper than the rest. */
const LOWS_SHELF_HZ = 280;
/** How much deeper the lows duck than the whole score, and the most they ever dip, dB. */
const LOWS_DEPTH = 2;
const LOWS_MAX_DB = 24;
/**
 * The score's breath: a fourth-order high-pass that idles under the kick and
 * climbs to `BREATH_HELD_HZ` as a payoff nears, taking the kick, the bass and
 * the warmth out of the bed.
 */
const BREATH_OPEN_HZ = 20;
const BREATH_HELD_HZ = 240;
/** Time constants, s: the breath closing in, let go when a build comes to nothing, and snapping open on a hit. */
const BREATH_IN = 0.18;
const BREATH_OUT = 0.3;
const BREATH_SNAP = 0.012;
/** The fixed low-mid dip: centre, width (Q) and depth on the world's loops and on the score. */
const CARVE_HZ = 320;
const CARVE_Q = 0.7;
const BEDS_CARVE_DB = -8;
const SCORE_CARVE_DB = -4;
/** The dip in the world's loops at the engines' own note, 90-140 Hz: the kick and the bass live there. */
const BEDS_NOTE_HZ = 112;
const BEDS_NOTE_Q = 1.1;
const BEDS_NOTE_DB = -6;
/** The kick pushing the loops down: the most it takes, dB, and the drums it listens to, Hz. */
const PUMP_MAX_DB = 6;
const PUMP_KEY_HZ = 150;
const PUMP_SENSE = 12;
const PUMP_SMOOTH_HZ = 14;
/**
 * The score rides under the world's effects the way a mixer's side-chain
 * compressor does: the one-shots on `sfx` and `focus` (not the looping beds)
 * are rectified, smoothed over about a tenth of a second and turned into a
 * gain cut on the score of up to `SIDECHAIN_MAX_DB`, so every shot and
 * chip is heard over the arrangement and the score swells back between
 * them. The same key also pulls the lows shelf down (`SIDECHAIN_LOWS_DB`), so
 * a kick that lands on a mining hit steps out of its way. `SIDECHAIN_SENSE` sets how loud the effects must be to take the full
 * cut: a lone laser takes about 1 dB, a mining burst 3-4 dB, a break all of it.
 */
const SIDECHAIN_MAX_DB = 5;
/** The most the same key takes off the score's lows on top, dB: the kick gives way to the pilot's hits. */
const SIDECHAIN_LOWS_DB = 9;
const SIDECHAIN_SENSE = 40;
const SIDECHAIN_SMOOTH_HZ = 3;
/** The sub-bass shelf on the whole mix. */
const WEIGHT_HZ = 90;
const WEIGHT_DB = 4;
/**
 * Stereo width: whatever differs between the two channels of the score, its accents, the world's loops and the air
 * of flying is raised by this share over `WIDTH_HZ`, so the pads, the engines, a tow line and the rooms spread round the pilot. The world's one-shots
 * never pass it: a hit belongs where it lands, and its attack and its sub in the middle of
 * their own place. Their tails carry the width they were rendered with.
 */
const WIDTH_HZ = 220;
const WIDTH = 0.9;
/**
 * Phone and tablet speakers roll off under about 150 Hz, so an impact's sub
 * drop and the score's kick would vanish on them. On a coarse-pointer device
 * the master's lows under `SPEAKER_SPLIT_HZ` also feed a saturator whose upper
 * harmonics (`SPEAKER_HARMONICS_HZ`) are mixed back in at
 * `SPEAKER_HARMONICS_GAIN`: the ear rebuilds the missing fundamental from
 * them. The lows themselves stay in, for headphones and larger speakers.
 */
const SPEAKER_SPLIT_HZ = 130;
const SPEAKER_HARMONICS_HZ = [150, 900] as const;
const SPEAKER_HARMONICS_GAIN = 0.32;
/** A handset speaker is loudest here, so the effects get a lift where a crack, a chip and a shot bite. */
const SPEAKER_BITE_HZ = 2500;
const SPEAKER_BITE_DB = 3;
/** And one in the low mids it can still move, so a hit, a dented hull and a smash keep a body there. */
const SPEAKER_CHEST_HZ = 260;
const SPEAKER_CHEST_DB = 3.5;
/** The longest the world stays muffled after a hit, s, and the shortest gap between muffles. */
const MUFFLE_MAX_SECONDS = 0.4;
const MUFFLE_COOLDOWN_SECONDS = 1;
/** Time constant of the muffle opening again, s: about 95% open within half a second. */
const MUFFLE_RELEASE = 0.16;
/** Output ceiling of the final clipper, linear (-3.8 dBFS). */
const TRUE_PEAK_CEILING = 10 ** (-3.8 / 20);
/** Below this the clipper is a straight wire (-6 dBFS). */
const CLIP_KNEE = 10 ** (-6 / 20);
/**
 * The clipper's own oversampling filter rings up to 1.5 dB over its ceiling on the first sample of a square
 * front. A second, plain clipper takes only that: straight to -3.8 dBFS, never over -3.5.
 */
const GUARD_CEILING = 10 ** (-3.5 / 20);
const GUARD_KNEE = 10 ** (-3.8 / 20);
const MUFFLE_OPEN_HZ = 20000;
/**
 * The limiter sits above the clipper's knee and lets go fast. A crack's first
 * milliseconds are left to the clipper, which has no memory: when a -4 dBFS
 * limiter caught every crack, its 120 ms release held the body and sub under
 * it, so each break swelled for a tenth of a second after its own hit instead
 * of starting on it.
 */
const LIMITER_THRESHOLD_DB = -1.5;
const LIMITER_RELEASE_SECONDS = 0.05;
const LIMITER_RATIO = 20;
/**
 * Web Audio's compressor raises its output by (1 / full-range gain)^0.6, where
 * the full-range gain is its hard-knee curve applied to a 0 dBFS input.
 */
const LIMITER_MAKEUP_DB = 0.6 * -LIMITER_THRESHOLD_DB * (1 - 1 / LIMITER_RATIO);

/** The world's sounds come back once the landing's hit has been heard: seconds after it, and the swell. */
const WORLD_RETURN = { after: 0.55, over: 0.35 } as const;

export interface Mixer {
  readonly context: AudioContext;
  readonly sfx: GainNode;
  /** World effects that never key the score's side-chain: the air of flying. */
  readonly air: GainNode;
  readonly focus: GainNode;
  readonly ui: GainNode;
  readonly music: GainNode;
  readonly layers: GainNode;
  /** Score accents (stingers): over the score, never ducked by an impact. */
  readonly accents: GainNode;
  /** The world's continuous loops (engines, tow strain, furnace roar), ducked with the score. */
  readonly beds: GainNode;
  /** The score's drums, heard by nobody: they only push the loops down on every kick. */
  readonly beat: GainNode;
  /** Stand the score back, quieter and behind a low-pass, for as long as a sheet covers the game. */
  settleScore(settled: boolean): void;
  /** Pull the whole score and the world's loops down under a big moment, then let them breathe back. */
  duckBeds(depthDb: number, holdSeconds: number, at?: number): void;
  /**
   * The breath before a great blow: for `seconds` the world's loops drop away and the band is heard from behind a
   * wall, turned down and closed over but never gone. Its hit opens it again.
   */
  openHole(seconds: number): void;
  /** Dip the score's low end alone, a little and for a moment, so an engine or a rail has somewhere to speak. */
  dipLows(depthDb: number, holdSeconds: number): void;
  /** Thin the world's loops under `TOW_THIN_HZ` for as long as a haul lasts, so the score's kick and bass lead it. */
  thinBeds(thin: boolean): void;
  /** Pull only the band down while a stinger speaks, from `at` (context time). */
  duckLayers(depthDb: number, holdSeconds: number, at?: number): void;
  /**
   * Take the score's low end away as a payoff nears: 0 breathes freely, 1
   * holds only the top. With `hitIn` it is given back at once, that many
   * seconds from now, on the hit it was held for.
   */
  holdBreath(amount: number, hitIn?: number): void;
  /** Close a low-pass over the world and score for `seconds` (at most 0.4 s, once a second), then open it. */
  muffle(cutoffHz: number, seconds: number): void;
  /**
   * Hold back everything the world makes (its effects and its beds, and what they would duck) while
   * the title's launch flies in: only the launch, the interface and the score are heard. Let go, it
   * swells in behind the landing's own hit.
   */
  holdWorld(held: boolean): void;
  /** Close the effect and interface buses at once when Sound Effects turn off. */
  setEffectsOpen(open: boolean): void;
  dispose(): void;
}

function duck(
  param: AudioParam,
  context: AudioContext,
  depthDb: number,
  holdSeconds: number,
  state: { until: number; depth: number },
  at = context.currentTime
): void {
  const start = Math.max(context.currentTime, at);
  // Overlapping ducks keep the deepest one and extend to the latest release.
  const depth = start < state.until ? Math.max(state.depth, depthDb) : depthDb;
  state.depth = depth;
  state.until = Math.max(state.until, start + holdSeconds);
  const floor = 10 ** (-depth / 20);
  param.cancelScheduledValues(context.currentTime);
  param.setValueAtTime(param.value, context.currentTime);
  param.setTargetAtTime(floor, start, DUCK_ATTACK);
  param.setTargetAtTime(1, state.until, DUCK_RELEASE);
}

/** Cut the score's lows by `cutDb` under a hit, on the same timing as the broadband duck. */
function duckLows(
  param: AudioParam,
  context: AudioContext,
  cutDb: number,
  holdSeconds: number,
  state: { until: number; depth: number },
  at = context.currentTime
): void {
  const now = context.currentTime;
  const start = Math.max(now, at);
  const depth = Math.min(LOWS_MAX_DB, cutDb);
  const deepest = start < state.until ? Math.max(state.depth, depth) : depth;
  state.depth = deepest;
  state.until = Math.max(state.until, start + holdSeconds);
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.setTargetAtTime(-deepest, start, DUCK_ATTACK);
  param.setTargetAtTime(0, state.until, DUCK_RELEASE);
}

/** Linear below the knee, then a smooth curve that only approaches the ceiling. */
function clipCurve(knee: number, ceiling: number, points = 4097): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  const room = ceiling - knee;
  for (let index = 0; index < points; index++) {
    const x = (index / (points - 1)) * 2 - 1;
    const magnitude = Math.abs(x);
    const y = magnitude <= knee ? magnitude : knee + room * Math.tanh((magnitude - knee) / room);
    curve[index] = Math.sign(x) * y;
  }
  return curve;
}

/** Full-wave rectifier: the key's level, whichever way it swings. */
function rectifierCurve(points = 2049): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  for (let index = 0; index < points; index++) {
    curve[index] = Math.abs((index / (points - 1)) * 2 - 1);
  }
  return curve;
}

/** Smoothed key level to the gain the ducked bus loses: 0 at rest, approaching the full cut. */
function sidechainCurve(maxDb: number, points = 2049): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  const most = 1 - 10 ** (-maxDb / 20);
  for (let index = 0; index < points; index++) {
    const x = (index / (points - 1)) * 2 - 1;
    curve[index] = x <= 0 ? 0 : -most * (1 - Math.exp(-2.5 * x));
  }
  return curve;
}

/**
 * The audio-rate side-chain: `key` in, a gain offset on `target` out. The
 * target's own gain stays 1 and the shaped key is added to it, so the target
 * sits at full level whenever the key is quiet. Returns its nodes, the shaped key last.
 */
function follow(
  context: AudioContext,
  key: readonly AudioNode[],
  target: GainNode,
  { sense: drive, smoothHz, maxDb }: { sense: number; smoothHz: number; maxDb: number }
): AudioNode[] {
  const sense = context.createGain();
  sense.gain.value = drive;
  const rectify = context.createWaveShaper();
  rectify.curve = rectifierCurve();
  const smooth = (): BiquadFilterNode => {
    const node = context.createBiquadFilter();
    node.type = 'lowpass';
    node.frequency.value = smoothHz;
    node.Q.value = 0.5;
    return node;
  };
  const first = smooth();
  const second = smooth();
  const amount = context.createWaveShaper();
  amount.curve = sidechainCurve(maxDb);
  for (const node of key) {
    node.connect(sense);
  }
  sense.connect(rectify);
  rectify.connect(first);
  first.connect(second);
  second.connect(amount);
  amount.connect(target.gain);
  return [sense, rectify, first, second, amount];
}

/** The score giving way to the effects: its whole level and, in decibels, its `lows` shelf. */
function sidechain(
  context: AudioContext,
  key: readonly AudioNode[],
  target: GainNode,
  lows: BiquadFilterNode
): AudioNode[] {
  const nodes = follow(context, key, target, {
    sense: SIDECHAIN_SENSE,
    smoothHz: SIDECHAIN_SMOOTH_HZ,
    maxDb: SIDECHAIN_MAX_DB,
  });
  // The shaped key runs from 0 to -(1 - the full cut); scale it to the shelf's decibels.
  const shelf = context.createGain();
  shelf.gain.value = SIDECHAIN_LOWS_DB / (1 - 10 ** (-SIDECHAIN_MAX_DB / 20));
  nodes.at(-1)?.connect(shelf);
  shelf.connect(lows.gain);
  return [...nodes, shelf];
}

/** Asymmetric soft saturation: odd and even harmonics of whatever bass it is fed. */
function harmonicsCurve(points = 2049): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  for (let index = 0; index < points; index++) {
    const x = (index / (points - 1)) * 2 - 1;
    const driven = Math.tanh(4 * x);
    curve[index] = driven + 0.6 * driven * driven;
  }
  return curve;
}

/** True on phones and tablets, whose small speakers cannot move air at the impact sub's pitch. */
function hasSmallSpeakers(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

/**
 * The phone-speaker path: lows under `SPEAKER_SPLIT_HZ` in, their upper
 * harmonics out. The edges are fourth-order, so the fundamental itself never
 * doubles and a louder sub, driven further into the curve, adds more.
 */
function speakerHarmonics(context: AudioContext, from: AudioNode, to: AudioNode): AudioNode[] {
  const biquad = (type: BiquadFilterType, frequency: number): BiquadFilterNode => {
    const node = context.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = 0.7;
    return node;
  };
  const shaper = context.createWaveShaper();
  shaper.curve = harmonicsCurve();
  shaper.oversample = '2x';
  const level = context.createGain();
  level.gain.value = SPEAKER_HARMONICS_GAIN;
  const chain: AudioNode[] = [
    biquad('lowpass', SPEAKER_SPLIT_HZ),
    biquad('lowpass', SPEAKER_SPLIT_HZ),
    shaper,
    biquad('highpass', SPEAKER_HARMONICS_HZ[0]),
    biquad('highpass', SPEAKER_HARMONICS_HZ[0]),
    biquad('lowpass', SPEAKER_HARMONICS_HZ[1]),
    level,
  ];
  let previous = from;
  for (const node of chain) {
    previous.connect(node);
    previous = node;
  }
  level.connect(to);
  return chain;
}

/** What a handset adds to the effects: `from` arrives at `to` with its bite and its chest lifted. */
function handsetVoice(context: AudioContext, from: AudioNode, to: AudioNode): AudioNode[] {
  const lifts = [
    [SPEAKER_BITE_HZ, SPEAKER_BITE_DB],
    [SPEAKER_CHEST_HZ, SPEAKER_CHEST_DB],
  ].map(([frequency = 0, gain = 0]) => {
    const node = context.createBiquadFilter();
    node.type = 'peaking';
    node.frequency.value = frequency;
    node.Q.value = 0.8;
    node.gain.value = gain;
    return node;
  });
  let previous = from;
  for (const node of lifts) {
    previous.connect(node);
    previous = node;
  }
  previous.connect(to);
  return lifts;
}

/** The width stage (see `WIDTH`): `from` arrives at `to` with its side signal lifted above `WIDTH_HZ`. */
function widen(context: AudioContext, from: AudioNode, to: AudioNode): AudioNode[] {
  const split = context.createChannelSplitter(2);
  const right = context.createGain();
  right.gain.value = -1;
  const side = context.createBiquadFilter();
  side.type = 'highpass';
  side.frequency.value = WIDTH_HZ;
  // Mono (left minus right), so its one channel feeds both sides of the merger.
  side.channelCount = 1;
  side.channelCountMode = 'explicit';
  const left = context.createGain();
  left.gain.value = WIDTH / 2;
  const opposite = context.createGain();
  opposite.gain.value = -WIDTH / 2;
  const merge = context.createChannelMerger(2);
  from.connect(to);
  from.connect(split);
  split.connect(side, 0);
  split.connect(right, 1);
  right.connect(side);
  side.connect(left);
  side.connect(opposite);
  left.connect(merge, 0, 0);
  opposite.connect(merge, 0, 1);
  merge.connect(to);
  return [split, right, side, left, opposite, merge];
}

function carve(
  context: AudioContext,
  depthDb: number,
  hz: number = CARVE_HZ,
  q: number = CARVE_Q
): BiquadFilterNode {
  const filter = context.createBiquadFilter();
  filter.type = 'peaking';
  filter.frequency.value = hz;
  filter.Q.value = q;
  filter.gain.value = depthDb;
  return filter;
}

export function createMixer(context: AudioContext): Mixer {
  const master = context.createGain();
  master.gain.value = MASTER_GAIN;
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = LIMITER_THRESHOLD_DB;
  limiter.knee.value = 0;
  limiter.ratio.value = LIMITER_RATIO;
  limiter.attack.value = 0.002;
  limiter.release.value = LIMITER_RELEASE_SECONDS;
  const trim = context.createGain();
  trim.gain.value = 10 ** (-LIMITER_MAKEUP_DB / 20);
  const clip = context.createWaveShaper();
  clip.curve = clipCurve(CLIP_KNEE, TRUE_PEAK_CEILING);
  clip.oversample = '4x';
  const guard = context.createWaveShaper();
  guard.curve = clipCurve(GUARD_KNEE, GUARD_CEILING);
  const weight = context.createBiquadFilter();
  weight.type = 'lowshelf';
  weight.frequency.value = WEIGHT_HZ;
  weight.gain.value = WEIGHT_DB;
  master.connect(weight);
  weight.connect(limiter);
  const speaker = hasSmallSpeakers() ? speakerHarmonics(context, weight, limiter) : [];
  limiter.connect(trim);
  trim.connect(clip);
  clip.connect(guard);
  guard.connect(context.destination);

  const muffleFilter = context.createBiquadFilter();
  muffleFilter.type = 'lowpass';
  muffleFilter.frequency.value = MUFFLE_OPEN_HZ;
  muffleFilter.Q.value = 0.7;
  muffleFilter.connect(master);

  const spread = context.createGain();
  const width = widen(context, spread, muffleFilter);

  const sfx = context.createGain();
  sfx.gain.value = SFX_GAIN;
  const air = context.createGain();
  air.gain.value = SFX_GAIN;
  const focus = context.createGain();
  focus.gain.value = SFX_GAIN;
  const ui = context.createGain();
  ui.gain.value = UI_GAIN;
  const music = context.createGain();
  music.gain.value = MUSIC_GAIN;
  const musicDuck = context.createGain();
  const settled = context.createGain();
  const settledTone = context.createBiquadFilter();
  settledTone.type = 'lowpass';
  settledTone.frequency.value = MUFFLE_OPEN_HZ;
  const lows = context.createBiquadFilter();
  lows.type = 'lowshelf';
  lows.frequency.value = LOWS_SHELF_HZ;
  lows.gain.value = 0;
  const wall = context.createBiquadFilter();
  wall.type = 'lowpass';
  wall.frequency.value = MUFFLE_OPEN_HZ;
  const behind = context.createGain();
  const layers = context.createGain();
  const accents = context.createGain();
  accents.gain.value = MUSIC_GAIN;
  accents.connect(spread);
  const beds = context.createGain();
  const bedsDuck = context.createGain();
  const bedsLows = context.createBiquadFilter();
  bedsLows.type = 'lowshelf';
  bedsLows.frequency.value = TOW_THIN_HZ;
  const bedsPump = context.createGain();
  const bedsCarve = carve(context, BEDS_CARVE_DB);
  const bedsNote = carve(context, BEDS_NOTE_DB, BEDS_NOTE_HZ, BEDS_NOTE_Q);
  const beat = context.createGain();
  const kick = context.createBiquadFilter();
  kick.type = 'lowpass';
  kick.frequency.value = PUMP_KEY_HZ;
  const bedsOpen = context.createGain();
  const heldSfx = context.createGain();
  const heldAir = context.createGain();
  const heldBeds = context.createGain();
  const musicCarve = carve(context, SCORE_CARVE_DB);
  const musicSide = context.createGain();
  beds.connect(bedsDuck);
  bedsDuck.connect(bedsPump);
  bedsPump.connect(bedsLows);
  bedsLows.connect(bedsCarve);
  bedsCarve.connect(bedsNote);
  bedsNote.connect(bedsOpen);
  beat.connect(kick);
  const pumped = follow(context, [kick], bedsPump, {
    sense: PUMP_SENSE,
    smoothHz: PUMP_SMOOTH_HZ,
    maxDb: PUMP_MAX_DB,
  });
  bedsOpen.connect(heldBeds);
  heldBeds.connect(spread);
  const small = hasSmallSpeakers();
  const voiced = small
    ? [
        ...handsetVoice(context, heldSfx, muffleFilter),
        ...handsetVoice(context, heldAir, spread),
        ...handsetVoice(context, focus, master),
      ]
    : [];
  sfx.connect(heldSfx);
  air.connect(heldAir);
  if (!small) {
    heldSfx.connect(muffleFilter);
    heldAir.connect(spread);
    focus.connect(master);
  }
  ui.connect(master);
  layers.connect(music);
  const breath = [0.54, 1.31].map((q) => {
    const stage = context.createBiquadFilter();
    stage.type = 'highpass';
    stage.frequency.value = BREATH_OPEN_HZ;
    // Butterworth pair: flat above the corner, 24 dB per octave under it.
    stage.Q.value = 20 * Math.log10(q);
    return stage;
  });
  let scoreTail: AudioNode = music;
  for (const stage of breath) {
    scoreTail.connect(stage);
    scoreTail = stage;
  }
  scoreTail.connect(lows);
  lows.connect(musicDuck);
  musicDuck.connect(wall);
  wall.connect(behind);
  behind.connect(settled);
  settled.connect(settledTone);
  settledTone.connect(musicSide);
  musicSide.connect(musicCarve);
  musicCarve.connect(spread);
  const keyed = sidechain(context, [heldSfx, focus], musicSide, lows);

  const musicState = { until: 0, depth: 0 };
  const bedsState = { until: 0, depth: 0 };
  const layerState = { until: 0, depth: 0 };
  const lowsState = { until: 0, depth: 0 };
  let lastMuffle = Number.NEGATIVE_INFINITY;
  let breathHeld = 0;
  const nodes: AudioNode[] = [
    master,
    weight,
    limiter,
    trim,
    clip,
    guard,
    muffleFilter,
    spread,
    sfx,
    air,
    focus,
    ui,
    music,
    musicDuck,
    settled,
    settledTone,
    lows,
    wall,
    behind,
    layers,
    accents,
    beds,
    bedsDuck,
    bedsLows,
    bedsPump,
    bedsCarve,
    bedsNote,
    beat,
    kick,
    bedsOpen,
    heldSfx,
    heldAir,
    heldBeds,
    musicCarve,
    musicSide,
    ...voiced,
    ...breath,
    ...keyed,
    ...pumped,
    ...width,
    ...speaker,
  ];
  return {
    context,
    sfx,
    air,
    focus,
    ui,
    music,
    layers,
    accents,
    beds,
    beat,
    settleScore: (standsBack) => {
      const now = context.currentTime;
      for (const [param, target] of [
        [settled.gain, standsBack ? 10 ** (-SETTLE_DB / 20) : 1],
        [settledTone.frequency, standsBack ? SETTLE_HZ : MUFFLE_OPEN_HZ],
      ] as const) {
        param.cancelScheduledValues(now);
        param.setTargetAtTime(target, now, SETTLE_SECONDS);
      }
    },
    duckBeds: (depthDb, holdSeconds, at) => {
      duck(musicDuck.gain, context, depthDb, holdSeconds, musicState, at);
      duck(bedsDuck.gain, context, depthDb, holdSeconds, bedsState, at);
      duckLows(lows.gain, context, depthDb * LOWS_DEPTH, holdSeconds, lowsState, at);
    },
    openHole: (seconds) => {
      const now = context.currentTime;
      duck(bedsDuck.gain, context, HOLE_BEDS_DB, seconds, bedsState);
      for (const [param, held, open] of [
        [wall.frequency, HOLE_HZ, MUFFLE_OPEN_HZ],
        [behind.gain, 10 ** (-HOLE_DB / 20), 1],
      ] as const) {
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.setTargetAtTime(held, now, HOLE_CLOSE);
        param.setTargetAtTime(open, now + seconds, HOLE_OPEN);
      }
    },
    dipLows: (depthDb, holdSeconds) =>
      duckLows(lows.gain, context, depthDb, holdSeconds, lowsState),
    thinBeds: (thin) => {
      const now = context.currentTime;
      bedsLows.gain.cancelScheduledValues(now);
      bedsLows.gain.setTargetAtTime(thin ? -TOW_THIN_DB : 0, now, TOW_THIN_SECONDS);
    },
    duckLayers: (depthDb, holdSeconds, at) =>
      duck(layers.gain, context, depthDb, holdSeconds, layerState, at),
    holdBreath: (amount, hitIn) => {
      const held = Math.min(1, Math.max(0, amount));
      if (Math.abs(held - breathHeld) < 0.02) {
        return;
      }
      const cutoff = (share: number) => BREATH_OPEN_HZ * (BREATH_HELD_HZ / BREATH_OPEN_HZ) ** share;
      const release = hitIn === undefined ? BREATH_OUT : BREATH_SNAP;
      for (const { frequency } of breath) {
        const now = context.currentTime;
        frequency.cancelScheduledValues(now);
        frequency.setValueAtTime(frequency.value, now);
        if (held > breathHeld) {
          frequency.setTargetAtTime(cutoff(held), now, BREATH_IN);
          continue;
        }
        // Until the hit is heard the breath goes on closing.
        frequency.setTargetAtTime(cutoff(breathHeld), now, BREATH_IN);
        frequency.setTargetAtTime(cutoff(held), now + (hitIn ?? 0), release);
      }
      breathHeld = held;
    },
    muffle: (cutoffHz, seconds) => {
      const now = context.currentTime;
      if (now - lastMuffle < MUFFLE_COOLDOWN_SECONDS) {
        return;
      }
      lastMuffle = now;
      const closed = Math.min(MUFFLE_MAX_SECONDS, seconds);
      const param = muffleFilter.frequency;
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.setTargetAtTime(cutoffHz, now, 0.012);
      // It opens over about half a second, so the world swells back rather than switching on.
      param.setTargetAtTime(MUFFLE_OPEN_HZ, now + closed, MUFFLE_RELEASE);
    },
    holdWorld: (held) => {
      const now = context.currentTime;
      for (const { gain } of [heldSfx, heldAir, heldBeds]) {
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(gain.value, now);
        gain.setTargetAtTime(
          held ? 0 : 1,
          held ? now : now + WORLD_RETURN.after,
          held ? 0.03 : WORLD_RETURN.over
        );
      }
    },
    setEffectsOpen: (open) => {
      sfx.gain.value = open ? SFX_GAIN : 0;
      air.gain.value = open ? SFX_GAIN : 0;
      bedsOpen.gain.value = open ? 1 : 0;
      focus.gain.value = open ? SFX_GAIN : 0;
      ui.gain.value = open ? UI_GAIN : 0;
    },
    dispose: () => {
      for (const node of nodes) {
        node.disconnect();
      }
    },
  };
}
