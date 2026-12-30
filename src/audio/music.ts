/**
 * The score: a title theme on the start screen and, in flight, five written
 * sections (`scoreSheet.ts`) that `scoreState.ts` chooses between.
 *
 * A section plays as a deck: eight-bar phrases queued end to end on the audio clock, each ringing on
 * under the next, in the order and with the rests and fills its plan gives them. Another section
 * is another deck, started from the top of one of its ideas while the first is let go: danger on the
 * next beat with a slam of its own, work and a haul on the next beat too, anything else on the next bar line. A section that is not decoded yet
 * waits, and one that cannot be loaded never comes: the deck that plays keeps playing.
 *
 * As a collision nears the score holds its
 * breath: its low end and its kit fall away, and both drop back in on the hit.
 *
 * Stingers are musical accents voiced in the chord that is sounding when they
 * land, while the band dips or drops out under them. A break's sounds on the
 * frame of the event, as the tail of its impact, and a delivery's as its payout
 * has counted itself out at the furnace; milestones, builds and discoveries wait for the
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
import { connectOverheads } from './overheads';
import { type DecodedAsset, readyAsset, releaseAsset, requestAsset } from './sampleBank';
import {
  chordInPhrase,
  planPhrase,
  type Rest,
  SCORE_BAR_SECONDS,
  SCORE_LAYERS,
  SCORE_LEAD_SECONDS,
  SCORE_PHRASE_BARS,
  SCORE_PHRASE_SECONDS,
  SCORE_TAIL_SECONDS,
  type ScoreChord,
  type ScoreLayer,
  type ScoreSection,
  stingerVoicing,
} from './scoreSheet';
import {
  clearShelf,
  type PhraseBuffers,
  type PhraseRef,
  readShelfDiagnostics,
  readyPhrase,
  stockShelf,
} from './scoreShelf';
import {
  dropToCalm,
  holdFull,
  noteDeath,
  noteLanding,
  readScoreState,
  registerScoreStateListener,
  resetScoreState,
} from './scoreState';
import { assetUrl, LAUNCH_SWELL_SECONDS, type MusicAssetId, TITLE_BPM } from './soundBank';
import { planBoundPlayback } from './spatialAudio';

/**
 * How loud each section plays with its lift full. Every section is rendered to one loudness, so
 * these are what a player hears change: open space is the floor, work stands over it, and danger over both.
 */
const SECTION_LEVEL: Record<ScoreSection, number> = {
  explore: 0.4,
  home: 0.4,
  work: 0.32,
  haul: 0.43,
  danger: 0.6,
};
/**
 * How much of a section is its drums, over the balance it was rendered with. While the pilot fires and tows the world
 * fills the same highs the hats live in, so there the drums come up most and the band makes the room.
 */
const KIT_LEAN: Record<ScoreSection, number> = {
  explore: 1.3,
  home: 1.2,
  work: 2.6,
  haul: 1.5,
  danger: 1.5,
};
const BAND_LEAN: Record<ScoreSection, number> = {
  explore: 0.93,
  home: 0.95,
  work: 0.72,
  haul: 0.8,
  danger: 0.85,
};
/** Quieter sections let a louder one in at once, and wait for its bar line on the way down. */
const SECTION_ORDER: Record<ScoreSection, number> = {
  explore: 0,
  home: 0,
  work: 1,
  haul: 1,
  danger: 2,
};
/** The lift moves in steps this big, so a trembling line never re-schedules the band every look. */
const LIFT_STEP = 0.1;
/** How much of each layer a complete build takes away, on top of its lows: a step back, never a stop: the hole just before the hit is the engine's (`openHole`). */
const BUILD_CUT: Record<ScoreLayer, number> = { kit: 0.3, bed: 0.15, lift: 0.3 };
/** And how much a line at its limit on the heaviest rock takes: the pads and the tune lean back from the cable, and the drums pull on. */
const STRAIN_CUT: Record<ScoreLayer, number> = { kit: 0, bed: 0.3, lift: 0.2 };
/**
 * The title theme sits level with a working score and 4 dB under danger: the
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
  /** How far the band dips while it speaks, dB, and for how long, seconds. */
  duck: readonly [number, number];
  /** Rendered in the chords of `STINGER_CHORDS`, and voiced in the one that sounds. */
  perChord: boolean;
  /** A repeat sooner than this is dropped, so a chain of breaks stays musical. */
  minGapSeconds: number;
  /** Seconds the accent waits after the event it answers. */
  delaySeconds?: number;
  /**
   * A big outcome: the band drops out under the accent and comes back on
   * a later half bar (`dropAndReturn`): whole and led in by a fill, or swelling up from nothing
   * as the calm after it, so the accent's own chord is left to ring.
   */
  drop?: 'whole' | 'calm';
  /** The band stops with the accent and stays out until the ship respawns. */
  silence?: boolean;
}

/**
 * Score accents. Discovery and build-complete wait for the exploring and outpost
 * pieces: they are rendered, graded and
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
    drop: 'whole',
    level: 0.26,
    delaySeconds: 0.12,
    grid: 'none',
    duck: [6, 0.9],
    perChord: true,
    minGapSeconds: 0.9,
  },
  delivery: {
    asset: 'stinger-delivery',
    drop: 'calm',
    level: 0.42,
    grid: 'none',
    duck: [8, 1.6],
    perChord: true,
    minGapSeconds: 1.5,
  },
  milestone: {
    asset: 'stinger-milestone',
    drop: 'whole',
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
    drop: 'whole',
    level: 1.1,
    grid: 'bar',
    duck: [6, 2.2],
    perChord: true,
    minGapSeconds: 3,
  },
  'build-complete': {
    asset: 'stinger-build',
    drop: 'whole',
    level: 1.35,
    grid: 'beat',
    duck: [9, 2.6],
    perChord: false,
    minGapSeconds: 3,
  },
} as const satisfies Record<string, StingerSpec>;
type StingerId = keyof typeof STINGERS;

/** Decoded behind the first phrases of a flight, so an outcome never waits for its accent. The rest are loaded when first asked for. */
const FLIGHT_ACCENTS: readonly MusicAssetId[] = [
  'score-fill',
  'score-slam',
  'stinger-break',
  'stinger-hurt',
  'stinger-smash',
  'stinger-delivery',
  'stinger-death',
  'stinger-milestone',
];
/** An accent asked for before it was decoded still sounds if it arrives within this long, ms. */
const LATE_ACCENT_MS = 1200;

/** The chord over the title's first bar and how hard the first tap lands on it. */
const TITLE_HIT_LEVEL = 0.55;
const TITLE_BAR_SECONDS = (4 * 60) / TITLE_BPM;

const TITLE_FADE_SECONDS = 1.2;
/** A section coming in: at once for a louder one, over a breath for a quieter. */
const ENTER_CONSTANT = 0.008;
const SETTLE_CONSTANT = 0.12;
/** The one it replaces: gone in a beat under a louder section, or rung out under a quieter, s. */
const CUT_CONSTANT = 0.05;
const RING_CONSTANT = 0.35;
/** A level that only follows flight, effort or a build glides, s. */
const FOLLOW_CONSTANT = 0.3;
/** The edges of a layer's rest, s. */
const REST_EDGE_SECONDS = 0.02;
/** A phrase is queued this long before the one playing ends, s: over several looks of the score's clock. */
const QUEUE_AHEAD_SECONDS = 3;
/** A phrase's follower is decoded this long after its own first beat, s, when the one before it is gone. */
const STOCK_NEXT_AFTER_SECONDS = 3;
/** The score's look at what the pilot is doing, between the moments that wake it. */
const SCORE_TICK_MS = 250;
/** Never schedule onto a grid line closer than this: the audio thread needs the notice. */
const SCHEDULE_LEAD_SECONDS = 0.03;
/** Only world events heard at this volume or more earn a musical answer. */
const STINGER_VOLUME = 0.5;
/** Share of its level the band keeps while a drop's accent speaks: the band all but stops. */
const DROP_FLOOR = 0.08;
/** The band comes back on the first half bar at least this long after the accent lands, s: about a bar in all. */
const DROP_MIN_SECONDS = 0.8;
/**
 * The level of the drum fill that leads the band in: up front when a launch lands, under the
 * hit it stopped for after a drop.
 */
const LANDING_FILL = 0.45;
const RETURN_FILL = 0.4;
/** The slam danger enters on. */
const SLAM_LEVEL = 0.6;
/** A phrase's own fill, at the level of the kit it belongs to. */
const PHRASE_FILL = 0.8;
/** Bars the whole band plays for after a big outcome brings it back. */
const PAYOFF_BARS = 2;
/** How long a payout's chord rings before the band starts to come up under it, s. */
const REST_SECONDS = 1.6;
/**
 * After a death the band stays out until the ship is whole again, but at least long enough for
 * its run-down to be heard out, s; with no respawn it comes back by itself.
 */
const DEATH_QUIET_SECONDS = 2.6;
const DEATH_HOLD_SECONDS = 20;
/**
 * A delivery's silence runs from the swallow's hit to the fanfare over its payout, about a quarter second
 * later. If no payout has come this long after the hit, the band comes back without it, s.
 */
const DELIVERY_HOLD_SECONDS = 2.5;

interface Loop {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/** One section on the air: a chain of phrases with one fader for each layer and one for all of them. */
interface Deck {
  section: ScoreSection;
  out: GainNode;
  layers: Record<ScoreLayer, GainNode>;
  levels: Record<ScoreLayer, number>;
  /** Context time of its first beat, and of the first beat after its last queued phrase. */
  startsAt: number;
  endsAt: number;
  phrases: PlayingPhrase[];
}
interface PlayingPhrase {
  phrase: number;
  buffers: PhraseBuffers;
  startsAt: number;
  sources: AudioBufferSourceNode[];
}

const newForm = (): Record<ScoreSection, number> => ({
  explore: 0,
  home: 0,
  work: 0,
  haul: 0,
  danger: 0,
});

let title: Loop | null = null;
/** The context the title's files were last asked for in. */
let titleAwaited: BaseAudioContext | undefined;
let titleHitPlayed = false;
/** Context time of the first tap's hit: the theme comes in on a bar of it. */
let titleHitAt: number | null = null;
/** The section playing, and the one it replaced while that rings out. */
let deck: Deck | null = null;
let leaving: Deck | null = null;
/** Every deck plays through this gate, which a drop closes. */
let gate: GainNode | null = null;
/** How many phrases each section has played this flight: where its form goes on when it returns. */
let turns = newForm();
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
/** Context time until which a drop owns the gate; the section waits. */
let dropUntil = 0;
/** Context time before which a death keeps the band out, even after the respawn. */
let quietUntil = 0;
/** Context time until which the band stays out under a delivery waiting for its payout, or a death waiting for the respawn. */
let heldUntil = 0;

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
  heldUntil = 0;
  fill?.stop();
  fill = null;
  getRunningMixer()?.holdBreath(0);
  if (tick !== undefined) {
    clearInterval(tick);
    tick = undefined;
  }
}

/** Let a deck go from context time `at`, over about four times `constant`. */
function endDeck(ending: Deck, at: number, constant: number, now: number): void {
  const { gain } = ending.out;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(ending.startsAt > now ? 0 : gain.value, now);
  gain.setTargetAtTime(0, at, constant);
  for (const { sources } of ending.phrases) {
    for (const source of sources) {
      source.stop(at + constant * 6);
    }
  }
}

function stopDeckNow(ending: Deck): void {
  for (const source of ending.phrases.flatMap(({ sources }) => sources)) {
    source.onended = null;
    source.stop();
    source.disconnect();
  }
  ending.out.disconnect();
}

function stopImmediate(): void {
  stopTick();
  if (title) {
    stopLoopNow(title);
    title = null;
  }
  for (const playing of [deck, leaving]) {
    if (playing) {
      stopDeckNow(playing);
    }
  }
  deck = null;
  leaving = null;
  titleAwaited = undefined;
  gate?.disconnect();
  gate = null;
  clearShelf();
}

function fadeOutScore(mixer: Mixer): void {
  const now = mixer.context.currentTime;
  if (deck) {
    endDeck(deck, now, TITLE_FADE_SECONDS / 4, now);
    clearShelf();
  }
  deck = null;
  leaving = null;
  // The last of it fades through the gate it was playing in; the next flight opens its own.
  gate = null;
  stopTick();
}

function desired(): 'title' | 'score' | null {
  if (!musicIsOn() || document.hidden) {
    return null;
  }
  return isPlayViewOn() || launching ? 'score' : 'title';
}

type ScoreState = ReturnType<typeof readScoreState>;

function layerLevels(state: ScoreState, section: ScoreSection): Record<ScoreLayer, number> {
  const lift = Math.round(state.lift / LIFT_STEP) * LIFT_STEP;
  const level = (layer: ScoreLayer): number =>
    SECTION_LEVEL[section] *
    (layer === 'kit' ? KIT_LEAN : BAND_LEAN)[section] *
    (layer === 'lift' ? lift : 1) *
    (1 - BUILD_CUT[layer] * state.build) *
    (1 - STRAIN_CUT[layer] * Math.round(state.strain * 4) * 0.25);
  return { kit: level('kit'), bed: level('bed'), lift: level('lift') };
}

/** The deck whose beats a listener hears at context time `at`. */
function deckAt(at: number): Deck | null {
  return deck && (deck.startsAt <= at || !leaving) ? deck : (leaving ?? deck);
}

/** The next line of `grid` at least the scheduling lead, or `delay` seconds, from now, on the clock of the section playing. */
function nextGridTime(mixer: Mixer, grid: Grid, delay = 0): number {
  const now = mixer.context.currentTime + Math.max(SCHEDULE_LEAD_SECONDS, delay);
  return gridLine(now, GRID_SECONDS[grid]);
}

/** The first line `unit` seconds apart at or after `at`. */
function gridLine(at: number, unit: number): number {
  const playing = deckAt(at);
  if (!playing || unit === 0) {
    return at;
  }
  return playing.startsAt + Math.ceil((at - playing.startsAt) / unit - 1e-6) * unit;
}

/** The chord the score plays `delay` seconds from now, or null when it is not playing. */
export function readScoreChord(delay = 0): ScoreChord | null {
  const mixer = getRunningMixer();
  return mixer ? chordAt(mixer.context.currentTime + delay) : null;
}

function chordAt(at: number): ScoreChord | null {
  const playing = deckAt(at);
  const phrase = playing?.phrases.findLast(({ startsAt }) => startsAt <= at) ?? playing?.phrases[0];
  return playing && phrase
    ? chordInPhrase(playing.section, phrase.phrase, at - phrase.startsAt)
    : null;
}

/** Glide a fader to `target` from context time `at`. */
function glide(gain: AudioParam, target: number, at: number, constant: number, now: number): void {
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(gain.value, now);
  gain.setTargetAtTime(target, at, constant);
}

/** Mute `gain` for the bars of each rest of a phrase that starts at `startsAt`. */
function writeRests(gain: AudioParam, rests: readonly Rest[], startsAt: number): void {
  gain.setValueAtTime(1, startsAt);
  for (const { from, to } of rests) {
    const off = startsAt + from * SCORE_BAR_SECONDS;
    const on = startsAt + to * SCORE_BAR_SECONDS;
    if (from > 0) {
      gain.setValueAtTime(1, off - REST_EDGE_SECONDS);
      gain.linearRampToValueAtTime(0, off);
    } else {
      gain.setValueAtTime(0, off);
    }
    if (to < SCORE_PHRASE_BARS) {
      gain.setValueAtTime(0, on - REST_EDGE_SECONDS / 4);
      gain.linearRampToValueAtTime(1, on);
    }
  }
}

/** The phrase a section starts from when it comes in: the head of its A or its B idea, whichever is next. */
function openingTurn(section: ScoreSection): number {
  return turns[section] + (turns[section] % 2);
}

function phraseAt(section: ScoreSection, turn: number): PhraseRef {
  return { section, phrase: planPhrase(section, turn).phrase };
}

/** Put the section's next phrase on the end of its deck, or once more the one it is on if that has not arrived. */
function queuePhrase(mixer: Mixer, target: Deck): void {
  const turn = turns[target.section];
  const plan = planPhrase(target.section, turn);
  const next = readyPhrase({ section: target.section, phrase: plan.phrase });
  const last = target.phrases.at(-1);
  const buffers = next ?? last?.buffers;
  if (!buffers) {
    return;
  }
  const { context } = mixer;
  const startsAt = target.endsAt;
  const rests = next ? [...plan.rests] : [];
  if (plan.fill !== null) {
    rests.push({ layer: 'kit', from: SCORE_PHRASE_BARS - 0.25, to: SCORE_PHRASE_BARS });
    playFill(mixer, plan.fill, startsAt + SCORE_PHRASE_SECONDS, PHRASE_FILL, target.layers.kit);
  }
  const sources = SCORE_LAYERS.map((layer) => {
    const source = context.createBufferSource();
    source.buffer = buffers[layer];
    const own = rests.filter((gap) => gap.layer === layer);
    const rest = context.createGain();
    writeRests(rest.gain, own, startsAt);
    source.connect(rest);
    rest.connect(target.layers[layer]);
    source.onended = () => {
      source.disconnect();
      rest.disconnect();
    };
    source.start(startsAt, SCORE_LEAD_SECONDS);
    return source;
  });
  target.phrases.push({
    phrase: next ? plan.phrase : (last?.phrase ?? plan.phrase),
    buffers,
    startsAt,
    sources,
  });
  target.endsAt = startsAt + SCORE_PHRASE_SECONDS;
  turns[target.section] = next ? turn + 1 : turn;
}

/**
 * Bring `section` in on context time `at` from the head of an idea, and let the deck before it go.
 * Returns false, and changes nothing, while its phrase has not been decoded.
 */
function enterSection(
  mixer: Mixer,
  section: ScoreSection,
  at: number,
  { rise, fall }: { rise: number; fall: number }
): boolean {
  if (!gate || !readyPhrase(phraseAt(section, openingTurn(section)))) {
    return false;
  }
  const { context } = mixer;
  const now = context.currentTime;
  if (deck) {
    if (deck.startsAt >= at) {
      // It was on its way in and never sounded: its phrase is still to come.
      turns[deck.section] -= deck.phrases.length;
    }
    if (leaving && deck.startsAt > now) {
      endDeck(leaving, Math.min(at, deck.startsAt), fall, now);
    }
    endDeck(deck, at, fall, now);
    leaving = leaving && deck.startsAt > now ? leaving : deck;
  }
  turns[section] = openingTurn(section);
  const out = context.createGain();
  out.gain.setValueAtTime(0, now);
  out.gain.setValueAtTime(0, at);
  out.gain.setTargetAtTime(1, at, rise);
  out.connect(gate);
  const levels = layerLevels(readScoreState(), section);
  const fader = (layer: ScoreLayer): GainNode => {
    const gain = context.createGain();
    gain.gain.value = levels[layer];
    if (layer === 'kit') {
      connectOverheads(context, gain, out);
      gain.connect(mixer.beat);
    } else {
      gain.connect(out);
    }
    return gain;
  };
  deck = {
    section,
    out,
    layers: { kit: fader('kit'), bed: fader('bed'), lift: fader('lift') },
    levels,
    startsAt: at,
    endsAt: at,
    phrases: [],
  };
  queuePhrase(mixer, deck);
  return true;
}

/**
 * Ask the shelf for what may be needed next: the phrases sounding, the section wanted, the one danger would open with
 * and, once the last one queued is well under way, the phrase after it.
 */
function stock(mixer: Mixer, target: ScoreSection): void {
  const now = mixer.context.currentTime;
  const refs: PhraseRef[] = [];
  if (!deck || target !== deck.section) {
    refs.push(phraseAt(target, openingTurn(target)));
  }
  if (deck) {
    const { section, phrases } = deck;
    refs.push(...phrases.map(({ phrase }) => ({ section, phrase })));
    if (target === section && now > (phrases.at(-1)?.startsAt ?? now) + STOCK_NEXT_AFTER_SECONDS) {
      refs.push(phraseAt(section, turns[section]));
    }
  }
  if (deck?.section !== 'danger') {
    refs.push(phraseAt('danger', openingTurn('danger')));
  }
  stockShelf(mixer.context, refs, deck !== null, () => {
    followGame();
  });
}

/**
 * Play the section and the levels the game asks for. `hitIn` is set when an
 * event just started a section or resolved a build: the seconds until it is heard.
 */
function followGame(hitIn?: number): void {
  const mixer = getRunningMixer();
  if (!mixer || !deck) {
    if (wanted === 'score') {
      sync();
    }
    return;
  }
  const state = readScoreState();
  const now = mixer.context.currentTime;
  mixer.holdBreath(Math.max(0, 2 * state.build - 1), hitIn);
  if (deck.endsAt - now < QUEUE_AHEAD_SECONDS) {
    queuePhrase(mixer, deck);
  }
  if (leaving && now > deck.startsAt + RING_CONSTANT * 6) {
    leaving = null;
  }
  deck.phrases = deck.phrases.filter(
    ({ startsAt }) => now < startsAt + SCORE_PHRASE_SECONDS + SCORE_TAIL_SECONDS
  );
  stock(mixer, state.section);
  if (now < dropUntil) {
    if (state.section !== deck.section) {
      // The band is out: what comes back is what the game has turned to meanwhile.
      enterSection(mixer, state.section, dropUntil, { rise: ENTER_CONSTANT, fall: CUT_CONSTANT });
    }
    return;
  }
  if (state.section !== deck.section) {
    const danger = state.section === 'danger';
    // A section on its way in is heard before another replaces it, unless that is danger.
    if (danger || now >= deck.startsAt) {
      const louder = SECTION_ORDER[state.section] > SECTION_ORDER[deck.section];
      const at = nextGridTime(mixer, louder ? 'beat' : 'bar', hitIn);
      const entered = enterSection(mixer, state.section, at, {
        rise: louder ? ENTER_CONSTANT : SETTLE_CONSTANT,
        fall: louder ? CUT_CONSTANT : RING_CONSTANT,
      });
      if (entered && danger) {
        fill?.stop();
        fill = playDrums(mixer, 'score-slam', 0, at, SLAM_LEVEL, mixer.music);
      }
    }
    return;
  }
  const next = layerLevels(state, deck.section);
  for (const layer of SCORE_LAYERS) {
    if (Math.abs(next[layer] - deck.levels[layer]) >= 0.01) {
      glide(deck.layers[layer].gain, next[layer], now, FOLLOW_CONSTANT, now);
      deck.levels[layer] = next[layer];
    }
  }
}

function startScore(mixer: Mixer): void {
  tick ??= setInterval(() => followGame(), SCORE_TICK_MS);
  const { section } = readScoreState();
  stock(mixer, section);
  if (!gate) {
    gate = mixer.context.createGain();
    gate.connect(mixer.layers);
  }
  // A launch in flight holds the band for its downbeat, so the score enters on the ignition's hit.
  const when = Math.max(mixer.context.currentTime + 0.05, launchDownbeat);
  if (!enterSection(mixer, section, when, { rise: SETTLE_CONSTANT, fall: CUT_CONSTANT })) {
    return;
  }
  releaseAsset('title');
  releaseAsset('title-hit');
  titleAwaited = undefined;
  for (const id of FLIGHT_ACCENTS) {
    void requestAsset(mixer.context, id);
  }
}

/** Come back to `startTitle` as the hit and the theme arrive: once each, however often it is asked for. */
function awaitTitle(context: BaseAudioContext): void {
  if (titleAwaited === context) {
    return;
  }
  titleAwaited = context;
  const retry = (): void => {
    if (wanted === 'title' && !title && titleAwaited === context) {
      sync();
    }
  };
  void requestAsset(context, 'title-hit').then((loaded) => {
    // A theme with no hit to open on opens by itself.
    titleHitPlayed ||= loaded === null;
    retry();
  });
  void requestAsset(context, 'title').then(retry);
}

/**
 * The first tap lands on a hit of its own, decoded ahead of the theme since it is a
 * fiftieth of the size; the theme answers it on the first of its bars it is ready for.
 */
function startTitle(mixer: Mixer): void {
  const { context } = mixer;
  const hit = readyAsset(context, 'title-hit');
  if (!titleHitPlayed && hit) {
    titleHitPlayed = true;
    titleHitAt = context.currentTime + SCHEDULE_LEAD_SECONDS;
    playAccent(mixer, hit, 0, titleHitAt, TITLE_HIT_LEVEL);
  }
  const asset = readyAsset(context, 'title');
  if (!asset || !titleHitPlayed) {
    awaitTitle(context);
    return;
  }
  const soon = context.currentTime + 0.02;
  const when =
    titleHitAt === null
      ? soon
      : titleHitAt +
        Math.max(0, Math.ceil((soon - titleHitAt) / TITLE_BAR_SECONDS - 0.05)) * TITLE_BAR_SECONDS;
  titleHitAt = null;
  title = startLoop(mixer, asset, mixer.music, Math.max(soon, when), TITLE_LEVEL, 0.02);
  // What Enter Universe lands on, so it never waits.
  void requestAsset(context, 'stinger-launch');
  stockShelf(context, [phraseAt('explore', openingTurn('explore'))], false, () => undefined);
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
    if (!deck) {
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
 * and bring it back whole, in the section the game is then in, on the first half bar at or after `back`, led in
 * by a drum fill at level `fillLevel`; with no fill it swells back instead. Returns when
 * the band lands.
 */
function dropAndReturn(mixer: Mixer, hit: number, back: number, fillLevel: number): number {
  const now = mixer.context.currentTime;
  const landing = gridLine(back, SCORE_BAR_SECONDS / 2);
  if (gate) {
    const { gain } = gate;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    if (now >= heldUntil) {
      gain.setTargetAtTime(DROP_FLOOR, Math.max(now, hit), 0.03);
    }
    gain.setTargetAtTime(1, landing - 0.01, fillLevel > 0 ? 0.006 : 0.6);
  }
  dropUntil = landing;
  // Nothing of the old phrase shows through the drop: the next one starts from its head on the landing.
  enterSection(mixer, readScoreState().section, landing, {
    rise: ENTER_CONSTANT,
    fall: CUT_CONSTANT,
  });
  fill?.stop();
  fill = null;
  if (fillLevel > 0) {
    fill = playFill(mixer, 0, landing, fillLevel, mixer.music);
  }
  return landing;
}

/** The fill or slam now waiting to bring the band in; a return that moves takes it along. */
let fill: AudioBufferSourceNode | null = null;

/** A beat of drums that ends in a crash on `landing`. */
function playFill(
  mixer: Mixer,
  variant: number,
  landing: number,
  level: number,
  output: AudioNode
): AudioBufferSourceNode | null {
  const start = landing - BEAT_SECONDS;
  return start >= mixer.context.currentTime + SCHEDULE_LEAD_SECONDS
    ? playDrums(mixer, 'score-fill', variant, start, level, output)
    : null;
}

/** One hit of the kit outside the phrases, from context time `at`. */
function playDrums(
  mixer: Mixer,
  id: 'score-fill' | 'score-slam',
  variant: number,
  at: number,
  strength: number,
  output: AudioNode
): AudioBufferSourceNode | null {
  const buffer = readyAsset(mixer.context, id)?.buffers[variant];
  // From the file's own first sample, as the phrases play from theirs: the decoder's delay is then the same
  // for both, and the fill's last hit and the band's first land together.
  return buffer ? playOnce(mixer, buffer, at, 0, 1, strength, output) : null;
}

function playOnce(
  mixer: Mixer,
  buffer: AudioBuffer,
  at: number,
  offset: number,
  rate: number,
  strength: number,
  output: AudioNode
): AudioBufferSourceNode {
  const source = mixer.context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const level = mixer.context.createGain();
  level.gain.value = strength;
  source.connect(level);
  level.connect(output);
  source.onended = () => {
    source.disconnect();
    level.disconnect();
    if (fill === source) {
      fill = null;
    }
  };
  source.start(at, offset);
  return source;
}

/** A stinger from its attack on `at`, `semitones` from where it was rendered. */
function playAccent(
  mixer: Mixer,
  asset: DecodedAsset,
  variant: number,
  at: number,
  level: number,
  semitones = 0
): boolean {
  const buffer = asset.buffers[variant];
  if (!buffer) {
    return false;
  }
  const rate = 2 ** (semitones / 12);
  playOnce(mixer, buffer, at, asset.starts[variant] ?? 0, rate, level, mixer.accents);
  return true;
}

/**
 * The launch has set the ship down in play: the band carries the landing for a
 * couple of bars, led in by its fill, and settles into open space.
 */
export function landScore(): void {
  noteLanding();
  releaseAsset('stinger-launch');
  const mixer = getRunningMixer();
  if (mixer && deck) {
    const landing = nextGridTime(mixer, 'bar', BEAT_SECONDS + SCHEDULE_LEAD_SECONDS);
    playFill(mixer, 1, landing, LANDING_FILL, mixer.music);
  }
}

/**
 * The pilot's ship is whole again: the band that stopped with it
 * (`playStinger('death')`) comes back in, quietly, once it has run down.
 */
export function resumeScoreAfterDeath(): void {
  const mixer = getRunningMixer();
  if (!mixer || !deck || mixer.context.currentTime >= heldUntil) {
    return;
  }
  const now = mixer.context.currentTime;
  dropAndReturn(mixer, now, Math.max(now + DROP_MIN_SECONDS, quietUntil), 0);
  heldUntil = 0;
}

/**
 * A furnace took a delivery the pilot is paid for at `at`: the band stops on
 * the swallow's hit and waits for the payout to be counted out, whose `delivery` stinger
 * brings it back. A delivery out of earshot has no hit to stop on, so its
 * stinger does both.
 */
export function holdBandForDelivery(at: Position, delaySeconds: number): void {
  const mixer = getRunningMixer();
  if (!mixer || !deck || !heardUpClose(at)) {
    return;
  }
  const hit = mixer.context.currentTime + Math.max(SCHEDULE_LEAD_SECONDS, delaySeconds);
  heldUntil = dropAndReturn(mixer, hit, hit + DELIVERY_HOLD_SECONDS, RETURN_FILL);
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
  if (!mixer || want === null || (want === 'title') !== (kind === 'launch')) {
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
    const askedAt = performance.now();
    void requestAsset(mixer.context, spec.asset).then((loaded) => {
      if (loaded && kind !== 'launch' && performance.now() - askedAt < LATE_ACCENT_MS) {
        playStinger(kind);
      }
    });
    return false;
  }
  const when =
    nextGridTime(mixer, spec.grid) + (spec.delaySeconds ?? 0) + (options.delaySeconds ?? 0);
  const voicing = spec.perChord
    ? stingerVoicing(chordAt(when) ?? 'Am')
    : { variant: 0, semitones: 0 };
  if (!playAccent(mixer, asset, voicing.variant, when, spec.level, voicing.semitones)) {
    return false;
  }
  lastStinger.set(kind, now);
  if (deck && spec.drop === 'whole') {
    // A big outcome punctuates the score: the band stops under its accent and comes back whole.
    holdFull(PAYOFF_BARS);
    dropAndReturn(mixer, when, when + DROP_MIN_SECONDS, RETURN_FILL);
    heldUntil = 0;
  } else if (deck && spec.drop === 'calm') {
    // The work is done and paid: its chord rings alone, and the calm comes up under the last of it.
    dropToCalm();
    dropAndReturn(mixer, when, when + REST_SECONDS, 0);
    heldUntil = 0;
  } else if (deck && spec.silence === true) {
    noteDeath();
    quietUntil = when + DEATH_QUIET_SECONDS;
    heldUntil = dropAndReturn(mixer, when, when + DEATH_HOLD_SECONDS, 0);
  } else if (spec.duck[0] > 0) {
    mixer.duckLayers(spec.duck[0], spec.duck[1], when);
  }
  if (kind === 'launch') {
    launchDownbeat = when + LAUNCH_SWELL_SECONDS - (asset.starts[0] ?? 0);
    if (title) {
      // The title swells away into the launch hit.
      fadeOutLoop(title, mixer, LAUNCH_SWELL_SECONDS + 0.3);
      title = null;
    }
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
  turns = newForm();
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
  if (musicIsOn()) {
    // In the browser's cache before the first tap, so the tap is heard. A failure is reported when it is played.
    for (const id of ['title-hit', 'title'] as const) {
      fetch(assetUrl(id, 1), { priority: 'low' }).catch(() => undefined);
    }
  }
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
    section: deck?.section ?? null,
    phrase: deck?.phrases.at(-1)?.phrase ?? null,
    layerLevels: deck ? { ...deck.levels } : null,
    shelf: readShelfDiagnostics(),
  };
}
