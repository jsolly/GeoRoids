/**
 * One number for how intense play feels right now, 0 (drifting alone) to 1
 * (a towed rock just smashed, the hull just took a hit). The adaptive score
 * maps it onto its stems: pad always, then pulse, drums and lead.
 *
 * Two kinds of input feed it:
 *   - moments the pilot hears (`noteCueActivity`): firing or mining in the last
 *     two seconds, a rock breaking, a tow latching, damage. Each holds its
 *     level for a while, then falls away linearly;
 *   - states that last (`setTowMotion`, `setNearbyPilots`, a travel route, a
 *     hunting spider, the launch's flight) that keep a floor while they are true.
 *
 * Future events (discoveries, traps, world events, a build finishing) play a
 * cue and give it a row in `CUE_ENERGY`: the level it lifts the score to and
 * how long it holds there.
 */
import type { CueId } from './cues';
import { isMusicThreatActive } from './musicThreat';
import { isRouteMusicActive } from './routeMusic';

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
  'rock-break': [0.72, 2.5],
  'tow-launch': [0.5, 2.5],
  'tow-latch': [0.6, 3],
  'furnace-swallow': [0.62, 3],
  'tow-snap': [0.78, 2.5],
  'tow-smash': [1, 3.5],
  'trap-warning': [0.85, 3],
  'hull-damage': [0.95, 4],
  'ship-death': [1, 4],
};

/** Seconds a moment takes to fall from its level to nothing once its hold ends. */
const FALL_SECONDS = 2.5;
/** Only events near the listener move the score. */
const NEARBY_VOLUME = 0.35;
/** Pilots flying close by keep the pulse ticking under a cruise. */
const NEARBY_PILOT_LEVEL = [0, 0.22, 0.28] as const;
/** Two things at once (towing while mining, fighting while hauling) push a little higher. */
const OVERLAP_BONUS = 0.1;

interface Moment {
  level: number;
  heldUntil: number;
}

const moments = new Map<string, Moment>();
let towMotion: number | null = null;
let nearbyPilots = 0;
/** The launch is in flight: from Enter Universe until it sets the ship down in play. */
let launchFlying = false;
/** A moment this much above the current intensity re-reads the score at once. */
const JUMP = 0.15;
let onJump: (() => void) | undefined;

/**
 * The score asks to hear about a sudden rise (a break, a hit) as it happens
 * rather than at its next quarter-second look, so the band answers the event
 * on the next eighth note instead of up to a beat and a tick later.
 */
export function registerIntensityJumpListener(listener: () => void): void {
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
  now = performance.now()
): void {
  const previous = moments.get(key);
  const current = previous ? momentLevel(previous, now) : 0;
  const jumped = level >= readMusicIntensity(now) + JUMP;
  moments.set(key, {
    level: Math.max(level, current),
    heldUntil: Math.max(now + holdSeconds * 1000, previous?.heldUntil ?? 0),
  });
  if (jumped) {
    onJump?.();
  }
}

export function noteCueActivity(cue: CueId, volumeScale: number, now = performance.now()): void {
  const energy = CUE_ENERGY[cue];
  if (!energy || volumeScale < NEARBY_VOLUME) {
    return;
  }
  const [level, hold] = energy;
  noteMoment(cue, level * Math.min(1, 0.4 + volumeScale * 0.6), hold, now);
}

/**
 * The local pilot's towed rock: `speed` is its share of a hull's top speed, or
 * null without a tow. Hauling keeps the pulse and the drums in; a fast swing
 * is a build (`readBuildUp`), not a louder band.
 */
export function setTowMotion(speed: number | null): void {
  towMotion = speed === null ? null : Math.min(1, Math.max(0, speed));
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
  if (towMotion !== null) {
    levels.push(0.5);
  }
  if (isRouteMusicActive() || launchFlying) {
    levels.push(0.36);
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
 * Enter Universe: the pulse comes in under the launch swell and carries the dive, so the score
 * the ignition starts is already moving rather than a lone pad. It lasts until the landing,
 * however long a slow machine or a late server answer keeps the ship in the air.
 */
export function noteLaunch(): void {
  launchFlying = true;
  onJump?.();
}

/**
 * The launch has set the ship down in play: the drums and the lead come in with the HUD, on
 * the score's grid, and fall away to a cruise over the next few bars.
 */
export function noteLanding(now = performance.now()): void {
  launchFlying = false;
  noteMoment('landing', 0.76, LANDING_HOLD_SECONDS, now);
}

/** Two bars of the full band after the landing before it eases back to a cruise. */
const LANDING_HOLD_SECONDS = 4;

/** Share of a hull's top speed at which a towed rock's swing starts to build, and where the build is complete. */
const BUILD_FROM = 0.2;
const BUILD_FULL = 0.9;

/**
 * 0..1 how far a towed rock's swing has built toward its smash. The score
 * thins out under a build (the drums and the lead step back, the tow riser
 * climbs), so the smash lands as a drop into silence and the band comes back
 * in on the hit, the way a riser leads into a drop.
 */
export function readBuildUp(): number {
  if (towMotion === null) {
    return 0;
  }
  return Math.min(1, Math.max(0, (towMotion - BUILD_FROM) / (BUILD_FULL - BUILD_FROM)));
}

/** A new flight or a reconnect starts calm. */
export function resetMusicIntensity(): void {
  moments.clear();
  towMotion = null;
  nearbyPilots = 0;
  launchFlying = false;
}
