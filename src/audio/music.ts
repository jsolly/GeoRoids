/**
 * The score: a title theme on the start screen and, in flight, four stems of
 * one arrangement (cruise, pulse, drums, lead) that start on the same sample
 * and enter one by one as play heats up (`musicIntensity.ts`). A stem coming
 * in swells in from the next beat; one leaving fades over a couple of seconds.
 * As a payoff nears the score holds its breath: its low end and its kit fall
 * away, and both drop back in on the hit.
 *
 * Stingers are musical accents voiced in the chord that is sounding when they
 * land, while the stems dip or drop out under them. A break's sounds on the
 * frame of the event, as the tail of its impact, and a delivery's on the frame
 * its payout lands in the HUD; milestones, builds and discoveries wait for the
 * score's grid. Enter Universe plays a swell that lands as the title fades.
 * Music follows its own checkbox, independently of Sound Effects.
 */
import type { Position } from '../../shared-types';
import { LOCAL_STORAGE_KEYS, musicIsOn } from '../constants/user-preferences';
import { isPlayViewOn } from '../ui/uiUtils';
import { logger } from '../utils/Logger';
import { setStoredItem } from '../utils/safeStorage';
import {
  activateAudio,
  getRunningMixer,
  muteMusicKeepSession,
  registerMusicAvailability,
  registerMusicSession,
} from './audioRuntime';
import type { Mixer } from './mixer';
import {
  noteLanding,
  readBuildUp,
  readMusicIntensity,
  registerIntensityJumpListener,
  resetMusicIntensity,
} from './musicIntensity';
import { registerMusicThreatListener, resetMusicThreats } from './musicThreat';
import { registerRouteMusicListener, resetRouteMusic } from './routeMusic';
import { type DecodedAsset, readyAsset, requestAsset } from './sampleBank';
import {
  LAUNCH_SWELL_SECONDS,
  type MusicAssetId,
  SCORE_BAR_SECONDS,
  SCORE_BARS_PER_CHORD,
  SCORE_CHORD_SET,
  SCORE_LOOP_SECONDS,
  SCORE_PROGRESSION,
} from './soundBank';
import { planBoundPlayback } from './spatialAudio';

const STEMS = ['score-cruise', 'score-pulse', 'score-drums', 'score-lead'] as const;
type StemId = (typeof STEMS)[number];

/** Intensity at which each stem starts to enter and is fully in. */
const STEM_GATES: Record<StemId, readonly [number, number]> = {
  'score-cruise': [-1, 0],
  'score-pulse': [0.14, 0.3],
  'score-drums': [0.42, 0.55],
  'score-lead': [0.62, 0.8],
};

/**
 * The stems are written as one mix, so they all play at the same drive; each
 * extra stem in takes a little off every other (`CROWD_TRIM`), so the full
 * band lands about 3 dB over a cruise. Sections open and close with the
 * action, and a payoff still stands over them because the score holds its
 * breath first (`readBuildUp`).
 */
const SCORE_DRIVE = 0.56;
const CROWD_TRIM = 0.08;
/** How much of each stem a complete build takes away, on top of its lows: the kit and the lead go, the groove thins. */
const BUILD_CUT: Record<StemId, number> = {
  'score-cruise': 0.3,
  'score-pulse': 0.5,
  'score-drums': 0.9,
  'score-lead': 0.9,
};
/**
 * The title theme plays at about -14 LUFS, level with busy play and a little
 * over a quiet cruise, and leaves headroom for Enter Universe's launch hit to be
 * the loudest moment of the session's start.
 */
const TITLE_LEVEL = 0.55;

const BEAT_SECONDS = SCORE_BAR_SECONDS / 4;
type Grid = 'none' | 'eighth' | 'beat' | 'bar';
const GRID_SECONDS: Record<Grid, number> = {
  none: 0,
  eighth: BEAT_SECONDS / 2,
  beat: BEAT_SECONDS,
  bar: SCORE_BAR_SECONDS,
};

interface StingerSpec {
  asset: MusicAssetId;
  /** Level on the accent bus, linear: a break's answer sits well under its hit. */
  level: number;
  /** Grid the accent lands on while the score plays. */
  grid: Grid;
  /** How far the stems dip while it speaks, dB, and for how long, seconds. */
  duck: readonly [number, number];
  /** One rendered variant per chord of the score. */
  perChord: boolean;
  /** A repeat sooner than this is dropped, so a chain of breaks stays musical. */
  minGapSeconds: number;
  /** Seconds the accent waits after the event it answers. */
  delaySeconds?: number;
  /**
   * A big outcome: the band drops out under the accent and comes back whole on
   * a later half bar, led in by a fill and still under the hit (`dropAndReturn`).
   */
  drop?: boolean;
}

/**
 * Score accents. Discovery, build-complete and the reserved slots wait for
 * the exploring, outpost and world-event pieces: they are rendered, graded and
 * quantized, ready for their owning events to call `playStinger`.
 */
const STINGERS = {
  launch: {
    asset: 'stinger-launch',
    level: 0.8,
    grid: 'none',
    duck: [0, 0],
    perChord: false,
    minGapSeconds: 2,
  },
  break: {
    asset: 'stinger-break',
    level: 0.17,
    // The burst speaks first, as noise; the band's chord rises out of it.
    delaySeconds: 0.09,
    grid: 'none',
    duck: [4, 0.5],
    perChord: true,
    minGapSeconds: 0.9,
  },
  /** A towed rock's smash: its own brass-and-toms family, a size above a break's. */
  smash: {
    asset: 'stinger-smash',
    drop: true,
    level: 0.26,
    delaySeconds: 0.12,
    grid: 'none',
    duck: [6, 0.9],
    perChord: true,
    minGapSeconds: 0.9,
  },
  delivery: {
    asset: 'stinger-delivery',
    drop: true,
    level: 0.42,
    grid: 'none',
    duck: [8, 1.6],
    perChord: true,
    minGapSeconds: 1.5,
  },
  milestone: {
    asset: 'stinger-milestone',
    drop: true,
    level: 1.35,
    grid: 'beat',
    duck: [10, 3],
    perChord: false,
    minGapSeconds: 3,
  },
  death: {
    asset: 'stinger-death',
    level: 0.7,
    // After the explosion's hit has fallen away, alongside the respawn swell.
    delaySeconds: 0.7,
    grid: 'none',
    duck: [12, 2.5],
    perChord: false,
    minGapSeconds: 2,
  },
  discovery: {
    asset: 'stinger-discovery',
    drop: true,
    level: 1.1,
    grid: 'bar',
    duck: [6, 2.2],
    perChord: true,
    minGapSeconds: 3,
  },
  'build-complete': {
    asset: 'stinger-build',
    drop: true,
    level: 1.35,
    grid: 'beat',
    duck: [9, 2.6],
    perChord: false,
    minGapSeconds: 3,
  },
} as const satisfies Record<string, StingerSpec>;
type StingerId = keyof typeof STINGERS;

/** Everything flight needs, fetched while the title plays so Enter Universe never waits. */
const FLIGHT_MUSIC: readonly MusicAssetId[] = [
  ...STEMS,
  ...Object.values(STINGERS).map((spec) => spec.asset),
  'score-fill',
];

const TITLE_FADE_SECONDS = 1.2;
/** A stem swells in over about a beat from its grid line rather than stepping in. */
const STEM_RISE_CONSTANT = 0.18;
const STEM_FALL_CONSTANT = 0.7;
const INTENSITY_TICK_MS = 250;
/** A rise in intensity at least this big between two looks is a surge. */
const SURGE = 0.25;
/** Never schedule onto a grid line closer than this: the audio thread needs the notice. */
const SCHEDULE_LEAD_SECONDS = 0.03;
/** Only world events heard at this volume or more earn a musical answer. */
const STINGER_VOLUME = 0.5;
/** Share of its level each stem keeps while a drop's accent speaks: the band all but stops. */
const DROP_FLOOR = 0.08;
/** The band comes back on the first half bar at least this long after the accent lands, s: about a bar in all. */
const DROP_MIN_SECONDS = 0.8;
/**
 * How the band comes in, against its full-intensity level, with the level of the drum fill that
 * leads it. Launched into play it lands a little hot (about +2 dB). Back from a drop it lands under
 * the hit it stopped for: the return is an answer, and its kick must never outweigh a smash.
 */
const LANDING = { lift: 1.25, fill: 0.62 } as const;
const RETURN = { lift: 0.8, fill: 0.4 } as const;
/** How long the whole band holds before the intensity model takes the stems back, in bars. */
const DROP_HOLD_BARS = 2;
/**
 * A delivery's silence runs from the swallow's hit to the HUD's payout landing, about a second
 * later. If no payout has landed this long after the hit, the band comes back without it, s.
 */
const DELIVERY_HOLD_SECONDS = 2.5;

interface Loop {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

let title: Loop | null = null;
let stems: Map<StemId, Loop> | null = null;
/** Context time at which the score's loop position zero sounds. */
let scoreOrigin = 0;
let stemTargets: Record<StemId, number> = {
  'score-cruise': 1,
  'score-pulse': 0,
  'score-drums': 0,
  'score-lead': 0,
};
let intensity = 0;
let tick: ReturnType<typeof setInterval> | undefined;
let wanted: 'title' | 'score' | null = null;
const lastStinger = new Map<StingerId, number>();
/** Context time the last launch stinger's downbeat lands: the score comes in on it, never before. */
let launchDownbeat = 0;
/**
 * Enter Universe has launched and the join is not settled: the score is already scheduled on the
 * launch's downbeat, so it lands on the ignition however long the server takes to answer.
 */
let launching = false;
/** Context time until which a drop owns the stems' faders; the intensity model waits. */
let dropUntil = 0;
/** Context time until which the band stays out under a delivery, waiting for its payout to land. */
let heldUntil = 0;

/** Assets this module is already waiting on, for the context that requested them. */
let awaiting: { context: BaseAudioContext; ids: Set<MusicAssetId> } | null = null;

/**
 * Re-run `sync` once every listed asset has decoded. A wait is registered only
 * once per asset and context, and a failed decode (already logged) never
 * retries, so a slow or broken file cannot spin the main thread in a
 * microtask loop.
 */
function whenDecoded(ids: readonly MusicAssetId[]): void {
  const mixer = getRunningMixer();
  if (!mixer) {
    return;
  }
  const { context } = mixer;
  if (awaiting?.context !== context) {
    awaiting = { context, ids: new Set() };
  }
  const waits = awaiting;
  const missing = ids.filter((id) => !waits.ids.has(id));
  if (missing.length === 0) {
    return;
  }
  for (const id of missing) {
    waits.ids.add(id);
  }
  void Promise.all(ids.map((id) => requestAsset(context, id))).then((decoded) => {
    for (const id of missing) {
      waits.ids.delete(id);
    }
    if (awaiting === waits && decoded.every((asset) => asset !== null)) {
      sync();
    }
  });
}

function startLoop(
  mixer: Mixer,
  asset: DecodedAsset,
  output: AudioNode,
  when: number,
  level: number,
  fade: number
): Loop {
  const { context } = mixer;
  const buffer = asset.buffers[0];
  if (!buffer || !asset.loop) {
    throw new Error('Music loop is missing its decoded loop window');
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.loopStart = asset.loop.start;
  source.loopEnd = asset.loop.end;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, when);
  gain.gain.setTargetAtTime(level, when, fade / 3);
  source.connect(gain);
  gain.connect(output);
  source.start(when, asset.loop.start);
  return { source, gain };
}

function fadeOutLoop(loop: Loop, mixer: Mixer, seconds: number): void {
  const now = mixer.context.currentTime;
  loop.gain.gain.cancelScheduledValues(now);
  loop.gain.gain.setValueAtTime(loop.gain.gain.value, now);
  loop.gain.gain.setTargetAtTime(0, now, seconds / 4);
  loop.source.stop(now + seconds);
  loop.source.onended = () => {
    loop.source.disconnect();
    loop.gain.disconnect();
  };
}

function stopLoopNow(loop: Loop): void {
  loop.source.onended = null;
  try {
    loop.source.stop();
  } catch (error: unknown) {
    logger.error(
      'SOUND',
      'Music loop failed to stop',
      error instanceof Error ? error : new Error(String(error))
    );
  }
  loop.source.disconnect();
  loop.gain.disconnect();
}

function stopTick(): void {
  dropUntil = 0;
  heldUntil = 0;
  fill?.stop();
  fill = null;
  getRunningMixer()?.holdBreath(0);
  if (tick !== undefined) {
    clearInterval(tick);
    tick = undefined;
  }
}

function stopImmediate(): void {
  stopTick();
  if (title) {
    stopLoopNow(title);
    title = null;
  }
  for (const loop of stems?.values() ?? []) {
    stopLoopNow(loop);
  }
  stems = null;
}

function fadeOutScore(mixer: Mixer): void {
  for (const loop of stems?.values() ?? []) {
    fadeOutLoop(loop, mixer, TITLE_FADE_SECONDS);
  }
  stems = null;
  stopTick();
}

function desired(): 'title' | 'score' | null {
  if (!musicIsOn() || document.hidden) {
    return null;
  }
  return isPlayViewOn() || launching ? 'score' : 'title';
}

const smoothstep = (x: number) => x * x * (3 - 2 * x);

function stemLevels(level: number, build = 0): Record<StemId, number> {
  const eased = {} as Record<StemId, number>;
  for (const id of STEMS) {
    const [from, to] = STEM_GATES[id];
    const x = smoothstep(Math.min(1, Math.max(0, (level - from) / (to - from))));
    // Settle a barely-open stem to silence instead of letting it creep at -40 dB.
    eased[id] = x < 0.08 ? 0 : x;
  }
  const crowd = STEMS.reduce((sum, id) => sum + (id === 'score-cruise' ? 0 : eased[id]), 0);
  const drive = SCORE_DRIVE / (1 + CROWD_TRIM * crowd);
  const out = {} as Record<StemId, number>;
  for (const id of STEMS) {
    const thinned = 1 - BUILD_CUT[id] * build;
    out[id] = Math.round(eased[id] * drive * thinned * 100) / 100;
  }
  return out;
}

/** The next line of `grid` at least the scheduling lead, or `delay` seconds, from now, on the score's clock. */
function nextGridTime(mixer: Mixer, grid: Grid, delay = 0): number {
  const now = mixer.context.currentTime + Math.max(SCHEDULE_LEAD_SECONDS, delay);
  const unit = GRID_SECONDS[grid];
  if (!stems || unit === 0) {
    return now;
  }
  return scoreOrigin + Math.ceil((now - scoreOrigin) / unit - 1e-6) * unit;
}

/** Index into `SCORE_CHORD_SET` of the chord the score plays at context time `at`. */
function chordVariantAt(at: number): number {
  if (!stems) {
    return 0;
  }
  const position =
    (((at - scoreOrigin) % SCORE_LOOP_SECONDS) + SCORE_LOOP_SECONDS) % SCORE_LOOP_SECONDS;
  const slot = Math.floor(position / (SCORE_BAR_SECONDS * SCORE_BARS_PER_CHORD) + 1e-6);
  const chord = SCORE_PROGRESSION[slot % SCORE_PROGRESSION.length] ?? 'Am';
  return Math.max(0, SCORE_CHORD_SET.indexOf(chord));
}

/**
 * Follow the intensity and the build-up. `hitIn` is set when a cue just
 * resolved or lifted them: the seconds until that cue is heard.
 */
function applyIntensity(hitIn?: number): void {
  const mixer = getRunningMixer();
  if (!mixer || !stems) {
    return;
  }
  const previous = intensity;
  intensity = readMusicIntensity();
  const now = mixer.context.currentTime;
  const build = readBuildUp();
  mixer.holdBreath(build, hitIn);
  if (now < dropUntil) {
    return;
  }
  const next = stemLevels(intensity, build);
  // A sudden surge (a break, a smash, a hit) brings the band in on the next
  // eighth note; a gentle rise still waits for the beat.
  const entry = nextGridTime(mixer, intensity - previous >= SURGE ? 'eighth' : 'beat', hitIn);
  for (const id of STEMS) {
    const loop = stems.get(id);
    const target = next[id];
    if (loop === undefined || Math.abs(target - stemTargets[id]) < 0.01) {
      continue;
    }
    const rising = target > stemTargets[id];
    const param = loop.gain.gain;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    // A stem comes in on the beat, like a player entering; it leaves by fading.
    param.setTargetAtTime(
      target,
      rising ? entry : now,
      rising ? STEM_RISE_CONSTANT : STEM_FALL_CONSTANT
    );
    stemTargets[id] = target;
  }
}

function startScore(mixer: Mixer): void {
  const assets = STEMS.map((id) => readyAsset(mixer.context, id));
  for (const id of FLIGHT_MUSIC) {
    void requestAsset(mixer.context, id);
  }
  if (assets.some((asset) => asset === undefined)) {
    whenDecoded(STEMS);
    return;
  }
  // One start time for every stem keeps them locked to the same grid forever. A launch in
  // flight holds the band for its downbeat, so the score enters on the ignition's hit.
  const when = Math.max(mixer.context.currentTime + 0.05, launchDownbeat);
  scoreOrigin = when;
  intensity = readMusicIntensity();
  stemTargets = stemLevels(intensity, readBuildUp());
  stems = new Map(
    STEMS.map((id, index) => [
      id,
      startLoop(mixer, assets[index] as DecodedAsset, mixer.layers, when, stemTargets[id], 0.9),
    ])
  );
  tick = setInterval(() => applyIntensity(), INTENSITY_TICK_MS);
}

function startTitle(mixer: Mixer): void {
  const asset = readyAsset(mixer.context, 'title');
  if (!asset) {
    whenDecoded(['title']);
    return;
  }
  title = startLoop(mixer, asset, mixer.music, mixer.context.currentTime + 0.02, TITLE_LEVEL, 0.25);
  for (const id of FLIGHT_MUSIC) {
    void requestAsset(mixer.context, id);
  }
}

function sync(): void {
  const want = desired();
  const mixer = getRunningMixer();
  if (want === null) {
    wanted = null;
    if (mixer) {
      if (title) {
        fadeOutLoop(title, mixer, TITLE_FADE_SECONDS);
        title = null;
      }
      fadeOutScore(mixer);
    } else {
      stopImmediate();
    }
    return;
  }
  wanted = want;
  if (!mixer) {
    // The music session's start hook calls back once the context runs.
    activateAudio();
    return;
  }
  if (want === 'score') {
    if (title) {
      fadeOutLoop(title, mixer, TITLE_FADE_SECONDS);
      title = null;
    }
    if (!stems) {
      startScore(mixer);
    } else {
      applyIntensity();
    }
    return;
  }
  fadeOutScore(mixer);
  if (!title) {
    startTitle(mixer);
  }
}

/**
 * The whole band (drums and lead included) comes in on the first half bar at or
 * after `back`, led in by a drum fill (`LANDING`, or `RETURN` after a `hit`), and settles to the
 * intensity model's level over the next bars. With `hit`, every stem first
 * falls nearly silent from that context time, or stays out if a delivery
 * already holds it there. Returns when the band lands.
 */
function bringBandIn(
  mixer: Mixer,
  playing: Map<StemId, Loop>,
  back: number,
  hit: number | null
): number {
  const now = mixer.context.currentTime;
  const half = SCORE_BAR_SECONDS / 2;
  const landing = scoreOrigin + Math.ceil((back - scoreOrigin) / half - 1e-6) * half;
  const full = stemLevels(1);
  const entry = hit === null ? LANDING : RETURN;
  for (const [id, loop] of playing) {
    const param = loop.gain.gain;
    const lifted = full[id] * entry.lift;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    if (hit !== null && now >= heldUntil) {
      param.setTargetAtTime(param.value * DROP_FLOOR, Math.max(now, hit), 0.03);
    }
    param.setTargetAtTime(lifted, landing - 0.01, 0.006);
    stemTargets[id] = lifted;
  }
  dropUntil = landing + DROP_HOLD_BARS * SCORE_BAR_SECONDS;
  playFill(mixer, landing, entry.fill);
  return landing;
}

/** The fill now waiting to lead the band in; a return that moves takes its fill with it. */
let fill: AudioBufferSourceNode | null = null;

/** A beat of toms and snare, at level `strength`, that ends in a crash on `landing`. */
function playFill(mixer: Mixer, landing: number, strength: number): void {
  fill?.stop();
  fill = null;
  const asset = readyAsset(mixer.context, 'score-fill');
  const buffer = asset?.buffers[0];
  const start = landing - BEAT_SECONDS;
  if (!buffer || start < mixer.context.currentTime + SCHEDULE_LEAD_SECONDS) {
    return;
  }
  const source = mixer.context.createBufferSource();
  source.buffer = buffer;
  const level = mixer.context.createGain();
  level.gain.value = strength;
  source.connect(level);
  level.connect(mixer.music);
  source.onended = () => {
    source.disconnect();
    level.disconnect();
    if (fill === source) {
      fill = null;
    }
  };
  source.start(start, asset?.starts[0] ?? 0);
  fill = source;
}

/**
 * The launch has set the ship down in play: the full band lands with the HUD
 * on the next half bar, led in by its fill, and eases back to a cruise over
 * the bars after it.
 */
export function landScore(): void {
  noteLanding();
  const mixer = getRunningMixer();
  if (mixer && stems) {
    bringBandIn(mixer, stems, mixer.context.currentTime + SCHEDULE_LEAD_SECONDS, null);
  }
}

/**
 * A big outcome punctuates the score instead of only thickening it: the band
 * stops on the accent's hit, so the stinger speaks alone, and a fill leads it
 * back in about a bar later.
 */
function dropAndReturn(mixer: Mixer, accent: number): void {
  if (stems) {
    bringBandIn(mixer, stems, accent + DROP_MIN_SECONDS, accent);
    heldUntil = 0;
  }
}

/**
 * A furnace took a delivery the pilot is paid for at `at`: the band stops on
 * the swallow's hit and waits for the payout to land, whose `delivery` stinger
 * brings it back. A delivery out of earshot has no hit to stop on, so its
 * stinger does both.
 */
export function holdBandForDelivery(at: Position, delaySeconds: number): void {
  const mixer = getRunningMixer();
  if (!mixer || !stems || !heardUpClose(at)) {
    return;
  }
  const hit = mixer.context.currentTime + Math.max(SCHEDULE_LEAD_SECONDS, delaySeconds);
  heldUntil = bringBandIn(mixer, stems, hit + DELIVERY_HOLD_SECONDS, hit);
}

/** Near enough to the pilot for the score to answer it. */
function heardUpClose(at: Position): boolean {
  const plan = planBoundPlayback(at);
  return plan.shouldPlay && plan.volumeScale >= STINGER_VOLUME;
}

/**
 * Play a score accent, on the music grid when the score is running. `at` places
 * a world event: a break only earns its stinger near the pilot. Returns whether
 * it was scheduled.
 */
export function playStinger(
  kind: StingerId,
  options: { at?: Position; delaySeconds?: number } = {}
): boolean {
  const mixer = getRunningMixer();
  const want = desired();
  if (!mixer || want === null || (want === 'title' && kind !== 'launch')) {
    return false;
  }
  if (kind === 'launch' && want !== 'title') {
    return false;
  }
  const spec: StingerSpec = STINGERS[kind];
  if (options.at !== undefined && !heardUpClose(options.at)) {
    return false;
  }
  const now = mixer.context.currentTime;
  const last = lastStinger.get(kind);
  if (last !== undefined && now - last < spec.minGapSeconds) {
    return false;
  }
  const asset = readyAsset(mixer.context, spec.asset);
  if (!asset) {
    void requestAsset(mixer.context, spec.asset);
    return false;
  }
  const when =
    nextGridTime(mixer, spec.grid) + (spec.delaySeconds ?? 0) + (options.delaySeconds ?? 0);
  const variant = spec.perChord ? chordVariantAt(when) : 0;
  const buffer = asset.buffers[variant];
  if (!buffer) {
    return false;
  }
  lastStinger.set(kind, now);
  const source = mixer.context.createBufferSource();
  source.buffer = buffer;
  const level = mixer.context.createGain();
  level.gain.value = spec.level;
  source.connect(level);
  level.connect(mixer.accents);
  source.onended = () => {
    source.disconnect();
    level.disconnect();
  };
  source.start(when, asset.starts[variant] ?? 0);
  if (spec.drop === true) {
    dropAndReturn(mixer, when);
  } else if (spec.duck[0] > 0) {
    mixer.duckLayers(spec.duck[0], spec.duck[1], when);
  }
  if (kind === 'launch') {
    launchDownbeat = when + LAUNCH_SWELL_SECONDS - (asset.starts[variant] ?? 0);
  }
  if (kind === 'launch' && title) {
    // The title swells away into the launch hit.
    fadeOutLoop(title, mixer, LAUNCH_SWELL_SECONDS + 0.3);
    title = null;
  }
  if (kind === 'launch') {
    launching = true;
    sync();
  }
  return true;
}

/** The join after a launch failed: the title theme comes back in place of the score. */
export function cancelLaunchMusic(): void {
  resetMusicIntensity();
  if (launching) {
    launching = false;
    sync();
  }
}

function onGesture(): void {
  if (musicIsOn()) {
    activateAudio();
    sync();
  }
}

/**
 * Whether to open the audio session with the page rather than the first touch.
 * A browser that reports its autoplay policy is taken at its word. Chromium
 * cannot say, but a context it creates now starts at once where autoplay is
 * allowed and otherwise waits, suspended, for the first gesture to resume it,
 * so the theme opens as early as the browser permits. WebKit needs the
 * context born inside a gesture to unlock it, so there the theme waits.
 */
function startsWithPage(): boolean {
  const reported = (
    navigator as Navigator & { getAutoplayPolicy?: (type: 'audiocontext') => string }
  ).getAutoplayPolicy?.('audiocontext');
  if (reported !== undefined) {
    return reported === 'allowed';
  }
  return !('webkitAudioContext' in window);
}

function onPlayViewOff(): void {
  launching = false;
  resetRouteMusic();
  resetMusicThreats();
  resetMusicIntensity();
  sync();
}

export function setMusic(pref: boolean): void {
  setStoredItem(LOCAL_STORAGE_KEYS.musicOn, String(pref));
  if (pref) {
    activateAudio();
    sync();
    return;
  }
  muteMusicKeepSession();
}

registerMusicAvailability(true);
registerMusicSession({
  start: () => sync(),
  stop: stopImmediate,
  reset: stopImmediate,
});
registerMusicThreatListener(() => {
  applyIntensity();
});
registerRouteMusicListener(() => {
  applyIntensity();
});
registerIntensityJumpListener(applyIntensity);

let listenerScope: AbortController | null = null;

export function mountMusic(): void {
  if (listenerScope) {
    return;
  }
  listenerScope = new AbortController();
  const { signal } = listenerScope;
  window.addEventListener('playViewOn', sync, { signal });
  window.addEventListener('playViewOff', onPlayViewOff, { signal });
  document.addEventListener('pointerdown', onGesture, { capture: true, signal });
  document.addEventListener('touchend', onGesture, { capture: true, signal });
  document.addEventListener('keydown', onGesture, { capture: true, signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        resetRouteMusic();
      }
    },
    { signal }
  );
  // The title theme opens with the page wherever the browser lets it.
  if (startsWithPage()) {
    onGesture();
  }
}

export function disposeMusic(): void {
  resetRouteMusic();
  listenerScope?.abort();
  listenerScope = null;
  stopImmediate();
  resetMusicThreats();
  resetMusicIntensity();
  lastStinger.clear();
}

export function readMusicDiagnostics() {
  return {
    desiredMusic: wanted,
    titlePlaying: title !== null,
    intensity: Math.round(intensity * 100) / 100,
    stemLevels: stems ? { ...stemTargets } : null,
  };
}
