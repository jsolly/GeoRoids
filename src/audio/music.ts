/**
 * The score: a title theme on the start screen and, in flight, five stems of
 * one arrangement that start on the same sample and are played as three
 * sections (`scoreState.ts`): a quiet cruise, the drums and bass of work, and
 * the whole band for danger and big outcomes. A louder section comes in on the
 * next beat, a peak on a slam of its own; a quieter one waits for the bar and
 * takes over two bars to settle. As a collision nears the score holds its
 * breath: its low end and its kit fall away, and both drop back in on the hit.
 *
 * Stingers are musical accents voiced in the chord that is sounding when they
 * land, while the stems dip or drop out under them. A break's sounds on the
 * frame of the event, as the tail of its impact, and a delivery's on the frame
 * its payout lands in the HUD; milestones, builds and discoveries wait for the
 * score's grid. Enter Universe plays a swell that lands as the title fades, and
 * the pilot's death runs the band down and stops it until the ship is whole again.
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
import { registerMusicThreatListener, resetMusicThreats } from './musicThreat';
import { type DecodedAsset, readyAsset, requestAsset } from './sampleBank';
import {
  dropToCruise,
  holdPeak,
  noteLanding,
  readScoreState,
  registerScoreStateListener,
  resetScoreState,
  type ScoreSection,
} from './scoreState';
import {
  LAUNCH_SWELL_SECONDS,
  type MusicAssetId,
  SCORE_BAR_SECONDS,
  SCORE_BARS_PER_CHORD,
  SCORE_CHORD_SET,
  SCORE_LOOP_SECONDS,
  SCORE_PROGRESSION,
  SCORE_STEMS,
  type ScoreStemId,
} from './soundBank';
import { planBoundPlayback } from './spatialAudio';

/**
 * How loud each stem plays in each section. The three sections are heard about
 * 4 dB apart, near -16, -14 and -10.5 LUFS with a ship's own sounds over them,
 * so a player hears which one they are in: a cruise is a soft groove under a slow
 * tune, work brings the hard drums and their bass, and a peak is everything.
 */
const SECTION_MIX: Record<ScoreSection, Record<ScoreStemId, number>> = {
  cruise: {
    'score-cruise': 0.42,
    'score-pulse': 0.44,
    'score-flow': 0.08,
    'score-work': 0,
    'score-peak': 0,
  },
  work: {
    'score-cruise': 0.3,
    'score-pulse': 0,
    'score-flow': 0.16,
    'score-work': 0.48,
    'score-peak': 0,
  },
  peak: {
    'score-cruise': 0.2,
    'score-pulse': 0,
    'score-flow': 0.2,
    'score-work': 0.8,
    'score-peak': 1,
  },
};
const SECTION_ORDER: Record<ScoreSection, number> = { cruise: 0, work: 1, peak: 2 };
/** Fast, turning flight opens the run and its hats by this much in a cruise. */
const FLOW_RANGE = 0.85;
/** A line under full load, or a rock about to break, lifts the working band by this share. */
const EFFORT_RANGE = 1.15;
/** The effort moves the band in steps this big, so a trembling line never re-schedules it every look. */
const EFFORT_STEP = 0.25;
/** How much of each stem a complete build takes away, on top of its lows: the kit and the lead go. */
const BUILD_CUT: Record<ScoreStemId, number> = {
  'score-cruise': 0.2,
  'score-pulse': 0.8,
  'score-flow': 0.3,
  'score-work': 0.8,
  'score-peak': 0.9,
};
/**
 * The title theme sits level with a working score and 4 dB under a peak: the
 * loudest thing in a session is something the player does in it.
 */
const TITLE_LEVEL = 0.36;

const BEAT_SECONDS = SCORE_BAR_SECONDS / 4;
type Grid = 'none' | 'beat' | 'bar';
const GRID_SECONDS: Record<Grid, number> = {
  none: 0,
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
   * A big outcome: the band drops out under the accent and comes back in this section on
   * a later half bar (`dropAndReturn`): whole and led in by a fill, or swelling up from nothing
   * as a cruise, so the accent's own chord is left to ring.
   */
  drop?: 'peak' | 'cruise';
  /** The band stops with the accent and stays out until the ship respawns. */
  silence?: boolean;
}

/**
 * Score accents. Discovery, build-complete and the reserved slots wait for
 * the exploring, outpost and world-event pieces: they are rendered, graded and
 * quantized, ready for their owning events to call `playStinger`.
 */
const STINGERS = {
  launch: {
    asset: 'stinger-launch',
    level: 0.5,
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
    drop: 'peak',
    level: 0.26,
    delaySeconds: 0.12,
    grid: 'none',
    duck: [6, 0.9],
    perChord: true,
    minGapSeconds: 0.9,
  },
  delivery: {
    asset: 'stinger-delivery',
    drop: 'cruise',
    level: 0.42,
    grid: 'none',
    duck: [8, 1.6],
    perChord: true,
    minGapSeconds: 1.5,
  },
  milestone: {
    asset: 'stinger-milestone',
    drop: 'peak',
    level: 1.35,
    grid: 'beat',
    duck: [10, 3],
    perChord: false,
    minGapSeconds: 3,
  },
  /** The hull took a blow: brass out of key, under the hit, before the danger section comes in. */
  hurt: {
    asset: 'stinger-hurt',
    level: 0.4,
    delaySeconds: 0.1,
    grid: 'none',
    duck: [0, 0],
    perChord: true,
    minGapSeconds: 4,
  },
  death: {
    asset: 'stinger-death',
    level: 0.75,
    silence: true,
    delaySeconds: 0.12,
    grid: 'none',
    duck: [0, 0],
    perChord: false,
    minGapSeconds: 2,
  },
  discovery: {
    asset: 'stinger-discovery',
    drop: 'peak',
    level: 1.1,
    grid: 'bar',
    duck: [6, 2.2],
    perChord: true,
    minGapSeconds: 3,
  },
  'build-complete': {
    asset: 'stinger-build',
    drop: 'peak',
    level: 1.35,
    grid: 'beat',
    duck: [9, 2.6],
    perChord: false,
    minGapSeconds: 3,
  },
} as const satisfies Record<string, StingerSpec>;
type StingerId = keyof typeof STINGERS;

/**
 * The bar the score comes in on: the first of the two that build to the cruise's downbeat, so a
 * launch arrives in the world on the way up and the open bar is still 14 s off.
 */
const SCORE_ENTRY_SECONDS = 6 * SCORE_BAR_SECONDS;

/** Everything flight needs, fetched while the title plays so Enter Universe never waits. */
const FLIGHT_MUSIC: readonly MusicAssetId[] = [
  ...SCORE_STEMS,
  ...Object.values(STINGERS).map((spec) => spec.asset),
  'score-fill',
  'score-slam',
];

const TITLE_FADE_SECONDS = 1.2;
/** A stem entering is up within a tenth of a second of its grid line; one leaving takes about two bars. */
const STEM_RISE_CONSTANT = 0.03;
const STEM_FALL_CONSTANT = 1.1;
/** A level that only follows flight, effort or a build glides instead. */
const STEM_FOLLOW_CONSTANT = 0.35;
/** The score's look at what the pilot is doing, between the moments that wake it. */
const SCORE_TICK_MS = 250;
/** Never schedule onto a grid line closer than this: the audio thread needs the notice. */
const SCHEDULE_LEAD_SECONDS = 0.03;
/** Only world events heard at this volume or more earn a musical answer. */
const STINGER_VOLUME = 0.5;
/** Share of its level each stem keeps while a drop's accent speaks: the band all but stops. */
const DROP_FLOOR = 0.08;
/** The band comes back on the first half bar at least this long after the accent lands, s: about a bar in all. */
const DROP_MIN_SECONDS = 0.8;
/**
 * The level of the drum fill that leads the band in: up front when a launch lands, under the
 * hit it stopped for after a drop.
 */
const LANDING_FILL = 0.45;
const RETURN_FILL = 0.4;
/** The slam a peak enters on by itself. */
const SLAM_LEVEL = 0.5;
/** Bars the whole band plays for after a big outcome brings it back. */
const PAYOFF_BARS = 2;
/** How long a payout's chord rings before the cruise starts to come up under it, s. */
const REST_SECONDS = 1.6;
/**
 * After a death the band stays out until the ship is whole again, but at least long enough for
 * its run-down to be heard out, s; with no respawn it comes back by itself.
 */
const DEATH_QUIET_SECONDS = 2.6;
const DEATH_HOLD_SECONDS = 20;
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
let stems: Map<ScoreStemId, Loop> | null = null;
/** Context time at which the score's loop position zero sounds. */
let scoreOrigin = 0;
const SILENT_STEMS: Record<ScoreStemId, number> = {
  'score-cruise': 0,
  'score-pulse': 0,
  'score-flow': 0,
  'score-work': 0,
  'score-peak': 0,
};
let stemTargets = { ...SILENT_STEMS };
let section: ScoreSection = 'cruise';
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
/** Context time until which a drop owns the stems' faders; the section waits. */
let dropUntil = 0;
/** Context time until which a quieter section is still fading in; only a louder one interrupts it. */
let settlingUntil = 0;
/** Context time before which a death keeps the band out, even after the respawn. */
let quietUntil = 0;
/** Context time until which the band stays out under a delivery waiting for its payout, or a death waiting for the respawn. */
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
  fade: number,
  /** Seconds into the loop it comes in at. */
  entry = 0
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
  source.start(when, asset.loop.start + entry);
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
  settlingUntil = 0;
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

type ScoreState = ReturnType<typeof readScoreState>;

function stemLevels(state: ScoreState): Record<ScoreStemId, number> {
  const mix = { ...SECTION_MIX[state.section] };
  if (state.section === 'cruise') {
    mix['score-flow'] += FLOW_RANGE * state.flow;
  } else {
    const effort = Math.round(state.effort / EFFORT_STEP) * EFFORT_STEP;
    if (state.section === 'work') {
      mix['score-work'] *= 1 + EFFORT_RANGE * effort;
      mix['score-flow'] *= 1 + EFFORT_RANGE * effort;
    }
  }
  for (const id of SCORE_STEMS) {
    mix[id] = Math.round(mix[id] * (1 - BUILD_CUT[id] * state.build) * 100) / 100;
  }
  return mix;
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

/** Glide one stem to `target` from context time `at`. */
function fadeStem(loop: Loop, target: number, at: number, constant: number, now: number): void {
  const { gain } = loop.gain;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(gain.value, now);
  gain.setTargetAtTime(target, at, constant);
}

/**
 * Play the section and the levels the game asks for. `hitIn` is set when an
 * event just started a section or resolved a build: the seconds until it is heard.
 */
function followGame(hitIn?: number): void {
  const mixer = getRunningMixer();
  if (!mixer || !stems) {
    return;
  }
  const state = readScoreState();
  const now = mixer.context.currentTime;
  mixer.holdBreath(state.build, hitIn);
  if (now < dropUntil) {
    return;
  }
  const next = stemLevels(state);
  const step = SECTION_ORDER[state.section] - SECTION_ORDER[section];
  if (step <= 0 && now < settlingUntil) {
    return;
  }
  section = state.section;
  const beat = nextGridTime(mixer, 'beat', hitIn);
  if (step > 0 && section === 'peak') {
    fill?.stop();
    fill = playDrums(mixer, 'score-slam', beat, SLAM_LEVEL);
  }
  // A quieter section waits for the bar line; a louder one takes the next beat.
  const from = step > 0 ? beat : step < 0 ? nextGridTime(mixer, 'bar') : now;
  const constant =
    step > 0 ? STEM_RISE_CONSTANT : step < 0 ? STEM_FALL_CONSTANT : STEM_FOLLOW_CONSTANT;
  for (const [id, loop] of stems) {
    if (Math.abs(next[id] - stemTargets[id]) >= 0.02 || (next[id] === 0 && stemTargets[id] !== 0)) {
      fadeStem(loop, next[id], from, constant, now);
      stemTargets[id] = next[id];
    }
  }
  settlingUntil = step < 0 ? from + SCORE_BAR_SECONDS : 0;
}

function startScore(mixer: Mixer): void {
  const assets = SCORE_STEMS.map((id) => readyAsset(mixer.context, id));
  for (const id of FLIGHT_MUSIC) {
    void requestAsset(mixer.context, id);
  }
  if (assets.some((asset) => asset === undefined)) {
    whenDecoded(SCORE_STEMS);
    return;
  }
  // One start time for every stem keeps them locked to the same grid forever. A launch in
  // flight holds the band for its downbeat, so the score enters on the ignition's hit.
  const when = Math.max(mixer.context.currentTime + 0.05, launchDownbeat);
  scoreOrigin = when - SCORE_ENTRY_SECONDS;
  const state = readScoreState();
  section = state.section;
  stemTargets = stemLevels(state);
  stems = new Map(
    SCORE_STEMS.map((id, index) => [
      id,
      startLoop(
        mixer,
        assets[index] as DecodedAsset,
        mixer.layers,
        when,
        stemTargets[id],
        0.3,
        SCORE_ENTRY_SECONDS
      ),
    ])
  );
  tick = setInterval(() => followGame(), SCORE_TICK_MS);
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
      followGame();
    }
    return;
  }
  fadeOutScore(mixer);
  if (!title) {
    startTitle(mixer);
  }
}

/**
 * Stop the band on `hit`, or leave it out if something already holds it there,
 * and bring it back in `next` on the first half bar at or after `back`, led in
 * by a drum fill at level `fillLevel`; a cruise swells back instead. Returns when
 * the band lands.
 */
function dropAndReturn(
  mixer: Mixer,
  playing: Map<ScoreStemId, Loop>,
  hit: number,
  back: number,
  next: ScoreSection,
  fillLevel: number
): number {
  const now = mixer.context.currentTime;
  const half = SCORE_BAR_SECONDS / 2;
  const landing = scoreOrigin + Math.ceil((back - scoreOrigin) / half - 1e-6) * half;
  const levels = stemLevels({ section: next, effort: 0, flow: 0, build: 0 });
  for (const [id, loop] of playing) {
    const { gain } = loop.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    if (now >= heldUntil) {
      gain.setTargetAtTime(gain.value * DROP_FLOOR, Math.max(now, hit), 0.03);
    }
    gain.setTargetAtTime(levels[id], landing - 0.01, next === 'cruise' ? 0.6 : 0.006);
    stemTargets[id] = levels[id];
  }
  section = next;
  dropUntil = landing;
  settlingUntil = 0;
  playFill(mixer, landing, fillLevel);
  return landing;
}

/** The fill or slam now waiting to bring the band in; a return that moves takes it along. */
let fill: AudioBufferSourceNode | null = null;

/** A beat of toms and snare that ends in a crash on `landing`. */
function playFill(mixer: Mixer, landing: number, level: number): void {
  fill?.stop();
  fill = null;
  const start = landing - BEAT_SECONDS;
  if (level > 0 && start >= mixer.context.currentTime + SCHEDULE_LEAD_SECONDS) {
    fill = playDrums(mixer, 'score-fill', start, level);
  }
}

/** One hit of the kit outside the stems, from context time `at`. */
function playDrums(
  mixer: Mixer,
  id: 'score-fill' | 'score-slam',
  at: number,
  strength: number
): AudioBufferSourceNode | null {
  const asset = readyAsset(mixer.context, id);
  const buffer = asset?.buffers[0];
  if (!asset || !buffer) {
    return null;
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
  // From the file's own first sample, as the stems play: the decoder's delay is then the same
  // for both, and the fill's last hit and the band's first land together.
  source.start(at);
  return source;
}

/**
 * The launch has set the ship down in play: the band carries the landing for a
 * couple of bars, led in by its fill, and settles to a cruise.
 */
export function landScore(): void {
  noteLanding();
  const mixer = getRunningMixer();
  if (mixer && stems) {
    playFill(mixer, nextGridTime(mixer, 'bar', BEAT_SECONDS + SCHEDULE_LEAD_SECONDS), LANDING_FILL);
  }
}

/**
 * The pilot's ship is whole again: the band that stopped with it
 * (`playStinger('death')`) comes back in, quietly, once it has run down.
 */
export function resumeScoreAfterDeath(): void {
  const mixer = getRunningMixer();
  if (!mixer || !stems || mixer.context.currentTime >= heldUntil) {
    return;
  }
  const now = mixer.context.currentTime;
  dropAndReturn(mixer, stems, now, Math.max(now + DROP_MIN_SECONDS, quietUntil), 'cruise', 0);
  heldUntil = 0;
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
  heldUntil = dropAndReturn(mixer, stems, hit, hit + DELIVERY_HOLD_SECONDS, 'work', RETURN_FILL);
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
  if (stems && spec.drop === 'peak') {
    // A big outcome punctuates the score: the band stops under its accent and comes back whole.
    dropAndReturn(mixer, stems, when, when + DROP_MIN_SECONDS, 'peak', RETURN_FILL);
    holdPeak(PAYOFF_BARS);
    heldUntil = 0;
  } else if (stems && spec.drop === 'cruise') {
    // The work is done and paid: its chord rings alone, and the cruise comes up under the last of it.
    dropToCruise();
    dropAndReturn(mixer, stems, when, when + REST_SECONDS, 'cruise', 0);
    heldUntil = 0;
  } else if (stems && spec.silence === true) {
    dropToCruise();
    quietUntil = when + DEATH_QUIET_SECONDS;
    heldUntil = dropAndReturn(mixer, stems, when, when + DEATH_HOLD_SECONDS, 'cruise', 0);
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
  resetScoreState();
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
  resetMusicThreats();
  resetScoreState();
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
registerMusicThreatListener(() => followGame());
registerScoreStateListener(followGame);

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
  // The title theme opens with the page wherever the browser lets it.
  if (startsWithPage()) {
    onGesture();
  }
}

export function disposeMusic(): void {
  listenerScope?.abort();
  listenerScope = null;
  stopImmediate();
  resetMusicThreats();
  resetScoreState();
  lastStinger.clear();
}

export function readMusicDiagnostics() {
  return {
    desiredMusic: wanted,
    titlePlaying: title !== null,
    section: stems ? section : null,
    stemLevels: stems ? { ...stemTargets } : null,
  };
}
