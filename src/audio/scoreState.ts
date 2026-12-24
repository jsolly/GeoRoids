/**
 * Which of the score's three sections the pilot is playing in.
 *
 *   cruise  flying, exploring, waiting: a pad, a soft pulse and a slow tune
 *   work    the pilot mining or towing: the drums and the bass come in
 *   peak    danger and outcomes (a hull hit, a smash, breaks in a row, a hunter):
 *           the whole band, with the driving bass and the lead
 *
 * It follows what this pilot does and what happens to them, never what the crew does
 * nearby: with three pilots in one field somebody is always mining, and a score that
 * answered all of them never reached its cruise. Only a tow smash belongs to everyone.
 *
 * Moments (`noteCueActivity`, `noteRockBroken`) and states that last
 * (`setTowLoad`, a hunting spider, the launch's flight) ask for a section and
 * keep it for a number of bars, so a section is long enough to be heard as
 * one. A peak that ends steps down through `work` before the cruise returns.
 *
 * Three finer readings move the levels inside a section:
 *   effort  how hard the work is: the line's pull and how long it has hauled, or how
 *           worn the rock under the laser is, so the band grows toward a payoff
 *   flow    how the ship is being flown: its speed and how hard it turns
 *   build   how near a collision the game can see coming is; the score lets its low
 *           end go as it climbs and gives it back on the hit
 *
 * A new event (a discovery, a trap, a world event) plays a cue and gives it a
 * row in `CUE_SECTION`.
 */
import type { CueId } from './cues';
import { isMusicThreatActive } from './musicThreat';
import { LAUNCH_SWELL_SECONDS, SCORE_BAR_SECONDS } from './soundBank';

export type ScoreSection = 'cruise' | 'work' | 'peak';

interface ScoreReading {
  section: ScoreSection;
  effort: number;
  flow: number;
  build: number;
}

const barsToMs = (bars: number): number => bars * SCORE_BAR_SECONDS * 1000;

/** The section a cue asks for, and the bars it holds: the pilot's own cues, and a smash heard nearby. */
const CUE_SECTION: Partial<Record<CueId, readonly [Exclude<ScoreSection, 'cruise'>, number]>> = {
  shot: ['work', 2],
  'mining-hit': ['work', 3],
  'tow-smash': ['peak', 3],
  'hull-damage': ['peak', 1.5],
  'cargo-spill': ['peak', 1.5],
  'threat-tone': ['work', 1],
};
/** Bars the band works on after the pilot breaks a rock, and after a line lets its cargo go. */
const BREAK_BARS = 3;
const RELEASE_BARS = 2;
/** Bars the drums and bass play on after a peak, so it steps down rather than stopping. */
const PEAK_TAIL_BARS = 1;
/**
 * A peak is news, and stops being news: moments in a row carry one for at most this many bars,
 * and then none starts another until the band has rested this many. A big outcome (a smash, a
 * milestone) always starts one.
 */
const PEAK_LIMIT_BARS = 6;
const PEAK_REST_BARS = 3;
/** Bars the band plays on after the launch sets the ship down. */
const LANDING_BARS = 2;
/** A smash farther off than this leaves the score alone. */
const NEARBY_VOLUME = 0.35;

/**
 * Breaks in a row are a peak: each rock the pilot breaks counts one and a boulder
 * two; the count forgets a break after `CHAIN_MS`.
 */
const CHAIN_PEAK = 2;
const CHAIN_MS = 8000;
const CHAIN_BARS = 3;
/** Rock size from which one break is worth a chain by itself. */
const BOULDER_SIZE = 80;

let workUntil = Number.NEGATIVE_INFINITY;
let peakUntil = Number.NEGATIVE_INFINITY;
let peakStartedAt = Number.NEGATIVE_INFINITY;
let chain: Array<{ at: number; worth: number }> = [];
/** The launch is in flight: from Enter Universe until it sets the ship down in play. */
let launchFlying = false;
let launchedAt = 0;
/**
 * The score holds its breath from the click to the landing, so the spool-up, the ignition and
 * the ship's pass stand in open space and the band has somewhere to land. A launch that a slow
 * machine or a late server holds in the air past this long after the click (ms), half a bar past
 * its landing, lets the breath go and the band carries the wait.
 */
const LAUNCH_BUILD = 0.85;
const LAUNCH_LATE_MS = (LAUNCH_SWELL_SECONDS + 2 * SCORE_BAR_SECONDS) * 1000;
/** How hard the rock on the tow line is pulling, 0..1, or null with nothing on it. */
let towLoad: number | null = null;
let towLoadSeenAt = 0;
/**
 * When the line took the cargo it holds. A haul has no blows of its own to carry it, so the band
 * starts it well up; it then builds over the haul's length, with the line's own pull a smaller
 * share, so a long tow goes somewhere instead of starting full.
 */
let haulSince = 0;
const HAUL_BUILD_MS = 12_000;
const HAUL_START = 0.35;
const HAUL_BUILD = 0.45;
/** How worn the last chip left the rock being mined, or full for the one just broken, and until when that counts. */
let wear = { level: 0, heldUntil: Number.NEGATIVE_INFINITY };
/**
 * A rock this worn under the pilot's laser is about to go: from that chip the score holds its breath,
 * so no kick lands under the last blow and the break arrives in open space. A pilot who stops
 * shooting for this long (ms) lets it go.
 */
const BRINK_WEAR = 0.6;
const BRINK_BUILD = 0.85;
const BRINK_HOLD_MS = 800;
let brinkUntil = Number.NEGATIVE_INFINITY;
/** 0..1 how the ship is flown, eased so the plucks swell and settle instead of twitching. */
let flow = 0;
let flowSeenAt = 0;
/** 0..1 how near a contact is: cargo about to strike or be swallowed, or the hull about to ram. */
let approach = 0;
/** The cargo is gone from the drawn world up to this long (ms) before the smash or delivery it caused arrives. */
const APPROACH_HOLD_MS = 600;
let approachHeldUntil = 0;
/**
 * A breath is held once per approach: the hit it was held for, or this long (ms) with none,
 * lets it go until the way ahead has been clear for `APPROACH_CLEAR_MS`. A hull pressed along a rock is on
 * course for it on every frame, and would keep the band's low end out for as long as it rubs.
 */
const APPROACH_LIMIT_MS = 2600;
const APPROACH_CLEAR_MS = 1000;
let approachStartedAt = 0;
let approachSeenAt = Number.NEGATIVE_INFINITY;
let approachSpent = false;
let onChange: ((heardIn: number) => void) | undefined;

/**
 * The score asks to hear at once when a section starts or a build resolves,
 * instead of at its next quarter-second look. It is told how many seconds from
 * now the event is heard.
 */
export function registerScoreStateListener(listener: (heardIn: number) => void): void {
  onChange = listener;
}

function readSection(now: number): ScoreSection {
  if (isMusicThreatActive() || now < peakUntil) {
    return 'peak';
  }
  return launchFlying || towLoad !== null || now < workUntil ? 'work' : 'cruise';
}

function holdSection(
  section: Exclude<ScoreSection, 'cruise'>,
  bars: number,
  now: number,
  heardIn: number
): void {
  const before = readSection(now);
  const until = now + heardIn * 1000 + barsToMs(bars);
  if (section === 'peak') {
    if (now > peakUntil + barsToMs(PEAK_REST_BARS)) {
      peakStartedAt = now;
    }
    peakUntil = Math.max(peakUntil, Math.min(until, peakStartedAt + barsToMs(PEAK_LIMIT_BARS)));
    workUntil = Math.max(workUntil, peakUntil + barsToMs(PEAK_TAIL_BARS));
  } else {
    workUntil = Math.max(workUntil, until);
  }
  if (readSection(now) !== before) {
    onChange?.(heardIn);
  }
}

/** Cues that a build leads to: the breath is let go on their frame. */
const PAYOFFS: ReadonlySet<CueId> = new Set<CueId>([
  'tow-smash',
  'furnace-swallow',
  'hull-damage',
  'cargo-spill',
  'ship-death',
]);
/** How long (ms) a worn rock keeps the band's effort up after its last chip. */
const WEAR_HOLD_MS = 3000;

/**
 * A cue sounds at `volumeScale` near the pilot, `heardIn` seconds from now;
 * `progress` is how worn a chipped rock is.
 */
export function noteCueActivity(
  cue: CueId,
  volumeScale: number,
  progress = 0,
  heardIn = 0,
  now = performance.now()
): void {
  if (volumeScale < NEARBY_VOLUME) {
    return;
  }
  if (cue === 'mining-hit') {
    wear = { level: progress, heldUntil: now + WEAR_HOLD_MS };
    brinkUntil = progress >= BRINK_WEAR ? now + BRINK_HOLD_MS : Number.NEGATIVE_INFINITY;
    if (progress >= BRINK_WEAR) {
      onChange?.(heardIn);
    }
  } else if (PAYOFFS.has(cue)) {
    wear = { level: 0, heldUntil: Number.NEGATIVE_INFINITY };
    if (approach > 0) {
      approach = 0;
      approachSpent = true;
      onChange?.(heardIn);
    }
  }
  const row = CUE_SECTION[cue];
  if (row) {
    if (cue === 'tow-smash') {
      peakStartedAt = now;
    }
    holdSection(row[0], row[1], now, heardIn);
  }
}

/** Bars the band plays full out on a break it built up to, before it eases back. */
const BREAK_GLORY_BARS = 2;

/** The pilot broke a rock of `size`, heard `heardIn` seconds from now; enough of them in a row bring the whole band in. */
export function noteRockBroken(size: number, heardIn = 0, now = performance.now()): void {
  wear = { level: 1, heldUntil: now + barsToMs(BREAK_GLORY_BARS) };
  if (now < brinkUntil) {
    brinkUntil = Number.NEGATIVE_INFINITY;
    onChange?.(heardIn);
  }
  chain = chain.filter(({ at }) => now - at < CHAIN_MS);
  chain.push({ at: now, worth: size >= BOULDER_SIZE ? 2 : 1 });
  if (chain.reduce((sum, { worth }) => sum + worth, 0) >= CHAIN_PEAK) {
    holdSection('peak', CHAIN_BARS, now, heardIn);
  } else {
    holdSection('work', BREAK_BARS, now, heardIn);
  }
}

/** A payoff brought the band back whole (`dropAndReturn` in `music.ts`): it plays on for `bars`. */
export function holdPeak(bars: number, now = performance.now()): void {
  peakStartedAt = now;
  holdSection('peak', bars, now, 0);
}

/** Whatever the band was playing for is over: the pilot died, or a delivery has been paid. */
export function dropToCruise(): void {
  workUntil = Number.NEGATIVE_INFINITY;
  peakUntil = Number.NEGATIVE_INFINITY;
  peakStartedAt = Number.NEGATIVE_INFINITY;
  chain = [];
  towLoad = null;
}

/** Time constant of a remembered load easing off, ms: the band thins over a bar or two, never on a wobble. */
const TOW_LOAD_FALL_MS = 1800;

/**
 * How hard the pilot's line is working, 0..1 (its pull or the cargo's swing), or null with
 * nothing on it. The band comes in as the line takes its cargo and plays on a little after.
 */
export function setTowLoad(load: number | null, now = performance.now()): void {
  if (load === null) {
    if (towLoad !== null) {
      holdSection('work', RELEASE_BARS, now, 0);
      towLoad = null;
    }
    return;
  }
  const before = readSection(now);
  if (towLoad === null) {
    haulSince = now;
  }
  const eased = (towLoad ?? 0) * Math.exp(-Math.max(0, now - towLoadSeenAt) / TOW_LOAD_FALL_MS);
  towLoad = Math.max(Math.min(1, Math.max(0, load)), eased);
  towLoadSeenAt = now;
  if (readSection(now) !== before) {
    onChange?.(0);
  }
}

/** How fast the plucks answer a harder turn or more speed, and how they settle again, ms. */
const FLOW_RISE_MS = 250;
const FLOW_FALL_MS = 1600;

/** How the ship is flown: `speed` and `turn` as shares of its top speed and of a full-rate turn. */
export function setFlight(speed: number, turn: number, now = performance.now()): void {
  const target = Math.min(1, 0.55 * speed + 0.6 * turn * speed);
  const dt = Math.min(250, Math.max(0, now - flowSeenAt));
  flow += (target - flow) * (1 - Math.exp(-dt / (target > flow ? FLOW_RISE_MS : FLOW_FALL_MS)));
  flowSeenAt = now;
}

/**
 * 0..1 how close the next contact is: cargo or hull on its course. Read from
 * the drawn world each frame; one that ends is held a moment, until its hit
 * arrives from the server.
 */
export function setApproach(closeness: number, now = performance.now()): void {
  const next = Math.min(1, Math.max(0, closeness));
  if (next > 0) {
    if (now - approachSeenAt > APPROACH_CLEAR_MS) {
      approachSpent = false;
      approachStartedAt = now;
    } else if (now - approachStartedAt > APPROACH_LIMIT_MS) {
      approachSpent = true;
      approach = 0;
    }
    approachSeenAt = now;
  }
  if (approachSpent || (next < approach && now < approachHeldUntil)) {
    return;
  }
  approach = next;
  approachHeldUntil = next > 0 ? now + APPROACH_HOLD_MS : 0;
}

/** Enter Universe: the band plays the dive, from the ignition until the ship is down. */
export function noteLaunch(now = performance.now()): void {
  launchFlying = true;
  launchedAt = now;
  onChange?.(0);
}

/** The launch has set the ship down in play: the band carries the landing and settles to a cruise. */
export function noteLanding(now = performance.now()): void {
  launchFlying = false;
  holdSection('work', LANDING_BARS, now, 0);
}

export function readScoreState(now = performance.now()): ScoreReading {
  const worn = now < wear.heldUntil ? wear.level : 0;
  const hauled =
    towLoad === null
      ? 0
      : HAUL_START +
        HAUL_BUILD * Math.min(1, (now - haulSince) / HAUL_BUILD_MS) +
        (1 - HAUL_START - HAUL_BUILD) * towLoad;
  return {
    section: readSection(now),
    effort: Math.max(hauled, worn),
    flow,
    build:
      launchFlying && now - launchedAt < LAUNCH_LATE_MS
        ? LAUNCH_BUILD
        : Math.max(approach, now < brinkUntil ? BRINK_BUILD : 0),
  };
}

/** A new flight or a reconnect starts calm. */
export function resetScoreState(): void {
  dropToCruise();
  launchFlying = false;
  wear = { level: 0, heldUntil: Number.NEGATIVE_INFINITY };
  brinkUntil = Number.NEGATIVE_INFINITY;
  flow = 0;
  approach = 0;
  approachSpent = false;
}
