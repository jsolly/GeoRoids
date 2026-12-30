/**
 * Which of the score's five sections the pilot is playing in.
 *
 *   explore  flying, exploring, waiting: open space and a slow tune
 *   home     a lit furnace in reach after time away from one
 *   work     the pilot mining: the whole kit and its riff
 *   haul     a rock on the line: half time and heavy, tightening all the way to the furnace
 *   danger   the hull struck, cargo spilled, a hunter: the whole band, in its own key
 *
 * It follows what this pilot does and what happens to them, never what the crew does
 * nearby: with three pilots in one field somebody is always mining, and a score that
 * answered all of them never came back to open space. Only a tow smash belongs to everyone.
 *
 * Danger comes before everything. Then blows on a rock (`noteCueActivity`, `noteRockBroken`), then the
 * haul, which goes on until the line is empty, then the hearth. Each
 * keeps its section for a number of bars after its last moment, so a section is long enough to
 * be heard as one, and danger lets go 4-6 s after the last threat.
 *
 * Finer readings move the levels inside a section:
 *   lift    how much the band adds to the section's own kit and tune: flight and a busy crew in open space,
 *           each break of a chain, how near the furnace a haul is, how near the hearth. A payoff (a smash, breaks in a row, a landing) fills it
 *   strain  how hard and how heavy the line is pulling; the band steps back so the cable is heard
 *   build   how near a collision the game can see coming is; the score lets its low
 *           end go as it climbs and gives it back on the hit
 *
 * A new event (a discovery, a trap, a world event) plays a cue and gives it a
 * row in `CUE_SECTION`.
 */
import type { CueId } from './cues';
import { isMusicThreatActive } from './musicThreat';
import { SCORE_BAR_SECONDS, type ScoreSection } from './scoreSheet';
import { LAUNCH_SWELL_SECONDS } from './soundBank';

interface ScoreReading {
  section: ScoreSection;
  lift: number;
  strain: number;
  build: number;
}

const barsToMs = (bars: number): number => bars * SCORE_BAR_SECONDS * 1000;

/** The section a cue asks for, and the bars it holds: the pilot's own cues, and a smash heard nearby. */
const CUE_SECTION: Partial<Record<CueId, readonly ['work' | 'danger', number]>> = {
  'mining-hit': ['work', 4],
  'tow-smash': ['work', 4],
  'hull-damage': ['danger', 2.5],
  'cargo-spill': ['danger', 2.5],
};
/** Bars the band works on after the pilot breaks a rock, and after a line lets its cargo go. */
const BREAK_BARS = 4;
const RELEASE_BARS = 2;
/** Bars danger plays on after a hunter gives up. */
const THREAT_TAIL_BARS = 2.5;
/** Bars the band plays full out after the launch sets the ship down, and after a smash. */
const LANDING_BARS = 2;
const SMASH_BARS = 3;
/** A smash farther off than this leaves the score alone. */
const NEARBY_VOLUME = 0.35;

/**
 * Breaks in a row bring the band in a layer at a time: each rock the pilot breaks counts one and a boulder
 * two; the count forgets a break after `CHAIN_MS`, and at `CHAIN_FULL` everything plays.
 */
const CHAIN_FULL = 3;
const CHAIN_MS = 8000;
const CHAIN_BARS = 3;
/** Rock size from which one break is worth a chain by itself. */
const BOULDER_SIZE = 80;

let workUntil = Number.NEGATIVE_INFINITY;
/** Until when a line that let its cargo go still counts as a haul. */
let haulUntil = Number.NEGATIVE_INFINITY;
let dangerUntil = Number.NEGATIVE_INFINITY;
/** Until when a payoff keeps the band full out, whatever its section. */
let fullUntil = Number.NEGATIVE_INFINITY;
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
/** A rock is on the pilot's line. */
let hauling = false;
/**
 * When the line took the cargo it holds. A haul starts on its half-time kit alone, builds a little over
 * its own length, and tightens with every length of the way to the furnace (`setHaulHome`).
 */
let haulSince = 0;
const HAUL_BUILD_MS = 12_000;
const HAUL_BUILD = 0.35;
/** 0..1 how near the furnace the cargo is, from the first the score hears of it to the intake. */
let haulHome = 0;
/** How worn the last chip left the rock being mined, or full for the one just broken, and until when that counts. */
let wear = { level: 0, heldUntil: Number.NEGATIVE_INFINITY };
/** 0..1 how the ship is flown, eased so the plucks swell and settle instead of twitching. */
let flow = 0;
let flowSeenAt = 0;
/** 0..1 how much crewmates near by have lately been heard at work, as of `crewSeenAt`. */
let crew = 0;
let crewSeenAt = 0;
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
/**
 * 0..1 how near the lit furnace in reach is, or null with none. A pilot who has not been away from it is not
 * coming home: every launch and respawn is at one, and the road out belongs to the open.
 */
let hearth: number | null = null;
let beenAway = false;
/** 0..1 how hard the line pulls on how heavy a rock. */
let strain = 0;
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
  if (isMusicThreatActive()) {
    dangerUntil = Math.max(dangerUntil, now + barsToMs(THREAT_TAIL_BARS));
  }
  if (now < dangerUntil) {
    return 'danger';
  }
  if (now < workUntil) {
    return 'work';
  }
  if (hauling || now < haulUntil) {
    return 'haul';
  }
  return hearth !== null && beenAway ? 'home' : 'explore';
}

function holdSection(section: 'work' | 'danger', bars: number, now: number, heardIn: number): void {
  const before = readSection(now);
  const until = now + heardIn * 1000 + barsToMs(bars);
  if (section === 'danger') {
    dangerUntil = Math.max(dangerUntil, until);
  } else {
    workUntil = Math.max(workUntil, until);
  }
  if (readSection(now) !== before) {
    onChange?.(heardIn);
  }
}

/** A payoff: the band plays its section full out for `bars`. */
export function holdFull(bars: number, now = performance.now()): void {
  fullUntil = Math.max(fullUntil, now + barsToMs(bars));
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
  const stir = CREW_STIR[cue];
  if (stir !== undefined) {
    crew = Math.min(1, crewHeard(now) + stir);
    crewSeenAt = now;
    return;
  }
  if (cue === 'mining-hit') {
    wear = { level: progress, heldUntil: now + WEAR_HOLD_MS };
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
      holdFull(SMASH_BARS, now);
    }
    holdSection(row[0], row[1], now, heardIn);
  }
}

/** Bars the band plays full out on a break it built up to, before it eases back. */
const BREAK_GLORY_BARS = 2;

/** 0..1 how far into a chain of breaks the pilot is. */
function chainShare(now: number): number {
  const breaks = chain.filter(({ at }) => now - at < CHAIN_MS);
  return Math.min(1, breaks.reduce((sum, { worth }) => sum + worth, 0) / CHAIN_FULL);
}

/** The pilot broke a rock of `size`, heard `heardIn` seconds from now; enough of them in a row bring the whole band in. */
export function noteRockBroken(size: number, heardIn = 0, now = performance.now()): void {
  wear = { level: 1, heldUntil: now + barsToMs(BREAK_GLORY_BARS) };
  chain = chain.filter(({ at }) => now - at < CHAIN_MS);
  chain.push({ at: now, worth: size >= BOULDER_SIZE ? 2 : 1 });
  if (chainShare(now) >= 1) {
    holdFull(CHAIN_BARS, now);
  }
  holdSection('work', BREAK_BARS, now, heardIn);
}

/** Whatever the band was playing for is over: the pilot died, or a delivery has been paid. */
export function dropToCalm(): void {
  workUntil = Number.NEGATIVE_INFINITY;
  haulUntil = Number.NEGATIVE_INFINITY;
  dangerUntil = Number.NEGATIVE_INFINITY;
  fullUntil = Number.NEGATIVE_INFINITY;
  chain = [];
  hauling = false;
  haulHome = 0;
  strain = 0;
}

/** The pilot died: whatever comes back does so from its hearth, on the way out. */
export function noteDeath(): void {
  dropToCalm();
  beenAway = false;
}

/** 0..1 how near the lit furnace in reach is, or null with none (`shipLoops.ts` keeps its edges apart). */
export function setHearth(near: number | null): void {
  hearth = near;
  if (near === null) {
    beenAway = true;
  }
}

/** 0..1 how near the furnace a haul has come. */
export function setHaulHome(near: number): void {
  haulHome = near;
}

/** The band's share of its step back for having cargo on the line at all; the pull and the swing ask for the rest. */
const HAUL_SHARE = 0.6;

/**
 * How hard the pilot's line is working, 0..1 (its pull or the cargo's swing), or null with
 * nothing on it, and how heavy (0..1) the cargo is. The band comes in as the line takes its cargo
 * and plays on a little after.
 */
export function setTowLoad(load: number | null, heft = 0, now = performance.now()): void {
  strain = load === null ? 0 : (HAUL_SHARE + (1 - HAUL_SHARE) * load) * (0.6 + 0.4 * heft);
  if ((load !== null) === hauling) {
    return;
  }
  const before = readSection(now);
  hauling = load !== null;
  if (hauling) {
    haulSince = now;
  } else {
    haulUntil = now + barsToMs(RELEASE_BARS);
  }
  if (readSection(now) !== before) {
    onChange?.(0);
  }
}

/** How fast the plucks answer a harder turn or more speed, and how they settle again, ms. */
const FLOW_RISE_MS = 250;
const FLOW_FALL_MS = 1600;

/** What each thing heard from a crewmate at work adds to `crew`, and how long (ms) the crew is remembered. */
const CREW_STIR: Partial<Record<CueId, number>> = {
  'wing-shot': 0.06,
  'wing-hit': 0.12,
  'wing-break': 0.4,
};
const CREW_FALL_MS = 5000;
/** The share of open space's lift a busy crew brings by itself. */
const CREW_LIFT = 0.45;

function crewHeard(now: number): number {
  return crew * Math.exp(-Math.max(0, now - crewSeenAt) / CREW_FALL_MS);
}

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

/** Enter Universe: the band comes in on the ignition and holds its breath until the ship is down. */
export function noteLaunch(now = performance.now()): void {
  launchFlying = true;
  launchedAt = now;
  onChange?.(0);
}

/** The launch has set the ship down in play: the band carries the landing and settles into open space. */
export function noteLanding(now = performance.now()): void {
  launchFlying = false;
  holdFull(LANDING_BARS, now);
  onChange?.(0);
}

/** What the band adds to a section at rest; the reading that section follows moves the rest of the way. */
const LIFT_FROM: Record<ScoreSection, number> = {
  explore: 0.12,
  home: 0.35,
  work: 0.3,
  haul: 0,
  danger: 0.85,
};

function readLift(section: ScoreSection, now: number): number {
  if (now < fullUntil) {
    return 1;
  }
  const hauled = Math.max(HAUL_BUILD * Math.min(1, (now - haulSince) / HAUL_BUILD_MS), haulHome);
  const worn = now < wear.heldUntil ? wear.level : 0;
  const follows: Record<ScoreSection, number> = {
    explore: Math.min(1, flow + CREW_LIFT * crewHeard(now)),
    home: hearth ?? 0,
    work: Math.max(0.6 * worn, chainShare(now)),
    haul: hauled,
    danger: 1,
  };
  return LIFT_FROM[section] + (1 - LIFT_FROM[section]) * follows[section];
}

export function readScoreState(now = performance.now()): ScoreReading {
  const section = readSection(now);
  return {
    section,
    lift: readLift(section, now),
    strain,
    build: launchFlying && now - launchedAt < LAUNCH_LATE_MS ? LAUNCH_BUILD : approach,
  };
}

/** A new flight or a reconnect starts calm. */
export function resetScoreState(): void {
  noteDeath();
  hearth = null;
  crew = 0;
  launchFlying = false;
  wear = { level: 0, heldUntil: Number.NEGATIVE_INFINITY };
  flow = 0;
  approach = 0;
  approachSpent = false;
}
