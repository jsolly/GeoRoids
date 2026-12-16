/**
 * The score: a title theme on the start screen and, in flight, four stems of
 * one arrangement (pad, pulse, drums, lead) that start on the same sample and
 * enter one by one as play heats up (`musicIntensity.ts`). A stem coming in
 * lands on the next beat; one leaving fades over a couple of seconds.
 *
 * Stingers are musical accents. Breaks, deliveries, milestones and discoveries
 * are quantized to the score's grid and voiced in the chord that is sounding
 * when they land, while the stems dip under them. Enter Universe plays a swell
 * that lands as the title fades. Music follows its own checkbox, independently
 * of Sound Effects.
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
  TITLE_ENTRY_SECONDS,
} from './soundBank';
import { planBoundPlayback } from './spatialAudio';

const STEMS = ['score-pad', 'score-pulse', 'score-drums', 'score-lead'] as const;
type StemId = (typeof STEMS)[number];

/** Intensity at which each stem starts to enter and is fully in. */
const STEM_GATES: Record<StemId, readonly [number, number]> = {
  'score-pad': [-1, 0],
  'score-pulse': [0.14, 0.3],
  'score-drums': [0.42, 0.55],
  'score-lead': [0.62, 0.8],
};

/**
 * Each stem's level against the composed balance. The pad carries a cruise on
 * its own, so it sits forward; the rest enter at the level they were written.
 */
const STEM_TRIM: Record<StemId, number> = {
  'score-pad': 2,
  'score-pulse': 1,
  'score-drums': 1,
  'score-lead': 1,
};

/**
 * The whole score leans in as play heats up: a calm cruise sits this far
 * under the full arrangement (linear gain), so the distance from drifting to
 * a smash is carried by the music's level as well as its layers.
 */
const CRUISE_DRIVE = 0.55;
/** The title theme and the score's accents play over the bus's bed level, which sits under the effects. */
const TITLE_LEVEL = 2.27;
const STINGER_LEVEL = 2.13;
/** Intensity at which the score reaches its full level. */
const FULL_DRIVE_AT = 0.8;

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
  /** Grid the accent lands on while the score plays. */
  grid: Grid;
  /** How far the stems dip while it speaks, dB, and for how long, seconds. */
  duck: readonly [number, number];
  /** One rendered variant per chord of the score. */
  perChord: boolean;
  /** A repeat sooner than this is dropped, so a chain of breaks stays musical. */
  minGapSeconds: number;
}

/**
 * Score accents. Discovery, build-complete and the reserved slots wait for
 * the exploring, outpost and world-event pieces: they are rendered, graded and
 * quantized, ready for their owning events to call `playStinger`.
 */
const STINGERS = {
  launch: {
    asset: 'stinger-launch',
    grid: 'none',
    duck: [0, 0],
    perChord: false,
    minGapSeconds: 2,
  },
  break: {
    asset: 'stinger-break',
    grid: 'eighth',
    duck: [4, 0.5],
    perChord: true,
    minGapSeconds: 0.9,
  },
  delivery: {
    asset: 'stinger-delivery',
    grid: 'beat',
    duck: [8, 1.6],
    perChord: true,
    minGapSeconds: 1.5,
  },
  milestone: {
    asset: 'stinger-milestone',
    grid: 'beat',
    duck: [10, 3],
    perChord: false,
    minGapSeconds: 3,
  },
  death: {
    asset: 'stinger-death',
    grid: 'none',
    duck: [12, 2.5],
    perChord: false,
    minGapSeconds: 2,
  },
  discovery: {
    asset: 'stinger-discovery',
    grid: 'bar',
    duck: [6, 2.2],
    perChord: true,
    minGapSeconds: 3,
  },
  'build-complete': {
    asset: 'stinger-build',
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
];

const TITLE_FADE_SECONDS = 1.2;
const STEM_RISE_CONSTANT = 0.05;
const STEM_FALL_CONSTANT = 0.7;
const INTENSITY_TICK_MS = 250;
/** A rise in intensity at least this big between two looks is a surge. */
const SURGE = 0.25;
/** Never schedule onto a grid line closer than this: the audio thread needs the notice. */
const SCHEDULE_LEAD_SECONDS = 0.03;
/** Only breaks this close to the pilot earn a musical answer. */
const BREAK_STINGER_VOLUME = 0.5;

interface Loop {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

let title: Loop | null = null;
let stems: Map<StemId, Loop> | null = null;
/** Context time at which the score's loop position zero sounds. */
let scoreOrigin = 0;
let stemTargets: Record<StemId, number> = {
  'score-pad': 1,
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
  fade: number,
  entrySeconds = 0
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
  source.start(when, asset.loop.start + entrySeconds);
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

function stemLevels(level: number): Record<StemId, number> {
  const out = {} as Record<StemId, number>;
  const drive =
    CRUISE_DRIVE + (1 - CRUISE_DRIVE) * smoothstep(Math.min(1, Math.max(0, level / FULL_DRIVE_AT)));
  for (const id of STEMS) {
    const [from, to] = STEM_GATES[id];
    const x = Math.min(1, Math.max(0, (level - from) / (to - from)));
    // Settle a barely-open stem to silence instead of letting it creep at -40 dB.
    const eased = smoothstep(x);
    out[id] = eased < 0.08 ? 0 : Math.round(eased * drive * STEM_TRIM[id] * 100) / 100;
  }
  return out;
}

/** The next line of `grid` at least the scheduling lead from now, on the score's clock. */
function nextGridTime(mixer: Mixer, grid: Grid): number {
  const now = mixer.context.currentTime + SCHEDULE_LEAD_SECONDS;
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

function applyIntensity(): void {
  const mixer = getRunningMixer();
  if (!mixer || !stems) {
    return;
  }
  const previous = intensity;
  intensity = readMusicIntensity();
  const now = mixer.context.currentTime;
  const next = stemLevels(intensity);
  // A sudden surge (a break, a smash, a hit) brings the band in on the next
  // eighth note; a gentle rise still waits for the beat.
  const entry = nextGridTime(mixer, intensity - previous >= SURGE ? 'eighth' : 'beat');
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
  stemTargets = stemLevels(intensity);
  stems = new Map(
    STEMS.map((id, index) => [
      id,
      startLoop(mixer, assets[index] as DecodedAsset, mixer.layers, when, stemTargets[id], 2.4),
    ])
  );
  tick = setInterval(applyIntensity, INTENSITY_TICK_MS);
}

function startTitle(mixer: Mixer): void {
  const asset = readyAsset(mixer.context, 'title');
  if (!asset) {
    whenDecoded(['title']);
    return;
  }
  title = startLoop(
    mixer,
    asset,
    mixer.music,
    mixer.context.currentTime + 0.02,
    TITLE_LEVEL,
    0.25,
    TITLE_ENTRY_SECONDS
  );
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
 * Play a score accent, on the music grid when the score is running. `at` places
 * a world event: a break only earns its stinger near the pilot. Returns whether
 * it was scheduled.
 */
export function playStinger(kind: StingerId, options: { at?: Position } = {}): boolean {
  const mixer = getRunningMixer();
  const want = desired();
  if (!mixer || want === null || (want === 'title' && kind !== 'launch')) {
    return false;
  }
  if (kind === 'launch' && want !== 'title') {
    return false;
  }
  const spec: StingerSpec = STINGERS[kind];
  if (options.at !== undefined) {
    const plan = planBoundPlayback(options.at);
    if (!plan.shouldPlay || plan.volumeScale < BREAK_STINGER_VOLUME) {
      return false;
    }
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
  const when = nextGridTime(mixer, spec.grid);
  const variant = spec.perChord ? chordVariantAt(when) : 0;
  const buffer = asset.buffers[variant];
  if (!buffer) {
    return false;
  }
  lastStinger.set(kind, now);
  const source = mixer.context.createBufferSource();
  source.buffer = buffer;
  const level = mixer.context.createGain();
  level.gain.value = STINGER_LEVEL;
  source.connect(level);
  level.connect(mixer.music);
  source.onended = () => {
    source.disconnect();
    level.disconnect();
  };
  source.start(when, asset.starts[variant] ?? 0);
  if (spec.duck[0] > 0) {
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
registerIntensityJumpListener(() => {
  applyIntensity();
});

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
