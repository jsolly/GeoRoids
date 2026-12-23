/**
 * One number for how intense play feels right now, 0 (drifting alone) to 1
 * (a towed rock just smashed, the hull just took a hit). The adaptive score
 * maps it onto its stems: the cruise groove always, then pulse, drums and lead.
 *
 * Two kinds of input feed it:
 *   - moments the pilot hears (`noteCueActivity`): firing or mining in the last
 *     two seconds, a rock breaking, a tow latching, damage. Each holds its
 *     level for a while, then falls away linearly;
 *   - states that last (`setTowLoad`, `setRailRide`, `setNearbyPilots`, a
 *     travel route, a hunting spider, the launch's flight) that keep a floor
 *     while they are true. A haul's floor follows how hard the line pulls.
 *
 * Beside it runs the build-up (`readBuildUp`): how close the pilot is to a
 * payoff the game can see coming. The score takes its low end away as it
 * climbs and gives it back on the hit.
 *
 * Future events (discoveries, traps, world events, a build finishing) play a
 * cue and give it a row in `CUE_ENERGY`: the level it lifts the score to and
 * how long it holds there.
 */
import type { CueId } from './cues';
import { isMusicThreatActive } from './musicThreat';
import { isRouteMusicActive } from './routeMusic';
import { LAUNCH_SWELL_SECONDS, SCORE_BAR_SECONDS } from './soundBank';

/** [level reached, seconds held at that level] when the pilot hears the cue nearby. */
const CUE_ENERGY: Partial<Record<CueId, readonly [number, number]>> = {
  /**
   * Holding the trigger keeps the pulse going and no more: the drums and the
   * lead answer outcomes (a break, a smash, a hit), so the score rises on what
   * happens rather than on firing.
   */
  shot: [0.36, 2],
  'wing-shot': [0.3, 2],
  'mining-hit': [0.4, 2],
  'wing-hit': [0.3, 2],
  'tap-eject': [0.45, 2],
  boost: [0.5, 2],
  // Flying itself moves the band: a hard bank, a near pass or the engine catching brings the pulse in.
  'bank-whoosh': [0.32, 1.6],
  'pass-by': [0.28, 1.4],
  'thrust-burst': [0.26, 1.2],
  'contour-lock': [0.4, 2],
  'contour-flick': [0.5, 2],
  'rock-break': [0.72, 2.5],
  'tow-launch': [0.5, 2.5],
  'tow-latch': [0.6, 3],
  'furnace-swallow': [0.62, 3],
  'tow-snap': [0.78, 2.5],
  'tow-smash': [1, 3.5],
  'threat-tone': [0.85, 2],
  'hull-damage': [0.95, 4],
  'cargo-spill': [0.9, 3],
  'ship-death': [1, 4],
};

/** Seconds a moment takes to fall from its level to nothing once its hold ends. */
const FALL_SECONDS = 3.5;
/** Only events near the listener move the score. */
export const NEARBY_VOLUME = 0.35;
/**
 * Pilots flying close by lift a cruise a little, but never into the pulse
 * (which opens at 0.14): flying in company is still the open groove, and the
 * crew's engines and shots are its movement.
 */
const NEARBY_PILOT_LEVEL = [0, 0.08, 0.12] as const;
/** Two things at once (towing while mining, fighting while hauling) push a little higher. */
const OVERLAP_BONUS = 0.1;

interface Moment {
  level: number;
  heldUntil: number;
}

const moments = new Map<string, Moment>();
/** How hard the rock on the tow line is pulling, 0..1, or null with nothing on it. */
let towLoad: number | null = null;
let towLoadSeenAt = 0;
let railRiding = false;
let nearbyPilots = 0;
/** The launch is in flight: from Enter Universe until it sets the ship down in play. */
let launchFlying = false;
let launchedAt = 0;
/**
 * A launch that lands on time flies on a thin pulse. One a slow machine or a late server holds in
 * the air past this long after the click (ms), half a bar past its landing, brings the drums and
 * lead in, so the wait still drives.
 */
const LAUNCH_LATE_MS = (LAUNCH_SWELL_SECONDS + 2 * SCORE_BAR_SECONDS) * 1000;
const LAUNCH_LEVEL = { onTime: 0.36, late: 0.8 } as const;
const launchLate = (now: number): boolean => now - launchedAt >= LAUNCH_LATE_MS;
/** 0..1 how near a contact the pilot can see coming is: cargo about to strike or be swallowed, the hull about to ram, a bolt about to break a rock. */
let approach = 0;
/** The bolt or the cargo is gone from the drawn world up to this long (ms) before the break it caused arrives. */
const APPROACH_HOLD_MS = 600;
let approachHeldUntil = 0;
/** The rock the pilot, or failing that a wingman close by, is wearing down: how worn its last chip left it, and until when that holds. */
let wear = { own: false, level: 0, heldUntil: 0 };
/** A moment this much above the current intensity re-reads the score at once. */
const JUMP = 0.15;
let onJump: ((heardIn: number) => void) | undefined;

/**
 * The score asks to hear about a sudden rise (a break, a hit) as it happens
 * rather than at its next quarter-second look, so the band answers the event
 * on the next eighth note instead of up to a beat and a tick later. It is told
 * how many seconds from now the event is heard.
 */
export function registerIntensityJumpListener(listener: (heardIn: number) => void): void {
  onJump = listener;
}

function momentLevel(moment: Moment, now: number): number {
  if (now <= moment.heldUntil) {
    return moment.level;
  }
  return Math.max(0, moment.level * (1 - (now - moment.heldUntil) / 1000 / FALL_SECONDS));
}

/** A short-lived burst of intensity: `level` held for `holdSeconds`, then falling away. */
function noteMoment(
  key: string,
  level: number,
  holdSeconds: number,
  heardIn: number,
  now: number
): void {
  const previous = moments.get(key);
  const current = previous ? momentLevel(previous, now) : 0;
  const jumped = level >= readMusicIntensity(now) + JUMP;
  moments.set(key, {
    level: Math.max(level, current),
    heldUntil: Math.max(now + holdSeconds * 1000, previous?.heldUntil ?? 0),
  });
  if (jumped) {
    onJump?.(heardIn);
  }
}

/** Share of a deposit's health spent at which its break starts to build, and where the build is complete. */
const WEAR_BUILD = [0.3, 0.8] as const;
/** Seconds a worn rock keeps the build up after its last chip, and then takes to let it go. */
const WEAR_HOLD_SECONDS = 3;
const WEAR_FALL_SECONDS = 1;
/** A wingman's rock builds a little less, and never over the pilot's own. */
const WING_WEAR = 0.8;
/** Cues that resolve a build: the breath is let go on their frame. */
const PAYOFFS: ReadonlySet<CueId> = new Set<CueId>([
  'rock-break',
  'tow-smash',
  'furnace-swallow',
  'hull-damage',
  'cargo-spill',
  'ship-death',
]);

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
  if (volumeScale >= NEARBY_VOLUME) {
    const own = cue === 'mining-hit';
    if (own || (cue === 'wing-hit' && (!wear.own || now > wear.heldUntil))) {
      wear = {
        own,
        level: own ? progress : progress * WING_WEAR,
        heldUntil: now + WEAR_HOLD_SECONDS * 1000,
      };
    } else if (PAYOFFS.has(cue)) {
      wear = { own: false, level: 0, heldUntil: 0 };
      approach = 0;
      onJump?.(heardIn);
    }
  }
  const energy = CUE_ENERGY[cue];
  if (!energy || volumeScale < NEARBY_VOLUME) {
    return;
  }
  const [level, hold] = energy;
  noteMoment(cue, level * Math.min(1, 0.4 + volumeScale * 0.6), hold, heardIn, now);
}

/** Score level of a haul whose line is slack, and what a full load adds to it. */
const TOW_FLOOR = 0.32;
const TOW_RANGE = 0.42;
/** Time constant of a remembered load easing off, ms: the band thins over a bar or two, never on a wobble. */
const TOW_LOAD_FALL_MS = 1800;
/** The load moves the score in steps this big, so a trembling line never re-schedules the stems every look. */
const TOW_LOAD_STEP = 0.25;

/**
 * How hard the line is working, 0..1 (its pull or the cargo's swing), or null
 * with nothing on it: a slack haul is the pulse alone, a loaded one brings
 * the drums and a hard swing the lead, so the band heaves with the cargo.
 */
export function setTowLoad(load: number | null, now = performance.now()): void {
  if (load === null) {
    towLoad = null;
    return;
  }
  const eased = (towLoad ?? 0) * Math.exp(-Math.max(0, now - towLoadSeenAt) / TOW_LOAD_FALL_MS);
  towLoad = Math.max(Math.min(1, Math.max(0, load)), eased);
  towLoadSeenAt = now;
}

/** Whether a contour rail is carrying the hull: the pulse runs for as long as the ride does. */
export function setRailRide(active: boolean): void {
  railRiding = active;
}

/**
 * 0..1 how close the next contact is: cargo or hull on its course, or a bolt
 * about to break a rock. Read from the drawn world each frame; a sudden one is
 * acted on at once, since a bolt lands within two of the score's looks, and
 * one that ends is held a moment, until its hit arrives from the server.
 */
export function setApproach(closeness: number, now = performance.now()): void {
  const next = Math.min(1, Math.max(0, closeness));
  if (next < approach && now < approachHeldUntil) {
    return;
  }
  const previous = approach;
  approach = next;
  approachHeldUntil = next > 0 ? now + APPROACH_HOLD_MS : 0;
  if (approach >= previous + JUMP) {
    onJump?.(0);
  }
}

/** Other pilots flying within sight of the local ship. */
export function setNearbyPilots(count: number): void {
  nearbyPilots = Math.max(0, Math.floor(count));
}

export function readMusicIntensity(now = performance.now()): number {
  const levels: number[] = [];
  for (const [key, moment] of moments) {
    const level = momentLevel(moment, now);
    if (level <= 0) {
      moments.delete(key);
    } else {
      levels.push(level);
    }
  }
  if (towLoad !== null) {
    const step = Math.round(towLoad / TOW_LOAD_STEP) * TOW_LOAD_STEP;
    levels.push(TOW_FLOOR + TOW_RANGE * step);
  }
  if (isRouteMusicActive() || railRiding) {
    levels.push(0.36);
  }
  if (launchFlying) {
    levels.push(launchLate(now) ? LAUNCH_LEVEL.late : LAUNCH_LEVEL.onTime);
  }
  if (isMusicThreatActive()) {
    levels.push(1);
  }
  levels.push(NEARBY_PILOT_LEVEL[Math.min(2, nearbyPilots)] ?? 0);
  levels.sort((a, b) => b - a);
  const [top = 0, second = 0] = levels;
  return Math.min(1, top + (second > 0.3 ? OVERLAP_BONUS : 0));
}

/**
 * Enter Universe: the score holds its breath from the click to the landing, so the spool-up,
 * the ignition and the ship's pass stand in open space over a thin pulse, and the band has
 * somewhere to land. A launch that a slow machine or a late server holds past its landing lets
 * the breath go and drives until it lands (`launchLate`).
 */
export function noteLaunch(now = performance.now()): void {
  launchFlying = true;
  launchedAt = now;
  onJump?.(0);
}

/**
 * The launch has set the ship down in play: the breath lets go and the drums and the lead come
 * in with the HUD, on the score's grid, and fall away to a cruise over the next few bars.
 */
export function noteLanding(now = performance.now()): void {
  launchFlying = false;
  noteMoment('landing', 0.76, LANDING_HOLD_SECONDS, 0, now);
}

/** How far the launch closes the score's breath: the bed stays, thin and without its lows. */
const LAUNCH_BUILD = 0.85;
/** Four bars of the full band after the landing before it eases back to a cruise. */
const LANDING_HOLD_SECONDS = 8;

/**
 * 0..1 how near the pilot is to a payoff: the rock under the laser worn close
 * to breaking, a bolt in flight that will break one, cargo about to strike a
 * rock or enter a furnace, the hull about to ram. The score holds its breath as it climbs (its lows and its kit fall
 * away), so the hit lands in open space and the band drops back in on it.
 */
export function readBuildUp(now = performance.now()): number {
  if (launchFlying && !launchLate(now)) {
    return LAUNCH_BUILD;
  }
  const since = (now - wear.heldUntil) / 1000 / WEAR_FALL_SECONDS;
  const held = Math.min(1, Math.max(0, 1 - since));
  const [from, full] = WEAR_BUILD;
  const worn = Math.min(1, Math.max(0, (wear.level - from) / (full - from)));
  return Math.max(approach, worn * held);
}

/** A new flight or a reconnect starts calm. */
export function resetMusicIntensity(): void {
  moments.clear();
  towLoad = null;
  railRiding = false;
  approach = 0;
  wear = { own: false, level: 0, heldUntil: 0 };
  nearbyPilots = 0;
  launchFlying = false;
}
