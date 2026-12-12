/**
 * How busy and how dangerous play feels right now, for the adaptive score.
 *
 * Cues the pilot hears feed short-lived activity (mining hits and breaks keep
 * the work layer up; damage and big blasts raise the threat layer), and held
 * states (an attached tow, a travel route, a hunting spider) keep a floor while
 * they last. Levels decay on their own, so the score settles back to cruise.
 */
import type { CueId } from './cues';
import { isMusicThreatActive } from './musicThreat';
import { isRouteMusicActive } from './routeMusic';

type Activity = 'mining' | 'towing' | 'combat' | 'danger';

const CUE_ACTIVITY: Partial<Record<CueId, readonly [Activity, number]>> = {
  shot: ['mining', 0.1],
  'mining-hit': ['mining', 0.22],
  'rock-break': ['mining', 0.45],
  impact: ['mining', 0.15],
  'tap-eject': ['mining', 0.15],
  'tow-launch': ['towing', 0.35],
  'tow-latch': ['towing', 0.7],
  'furnace-swallow': ['towing', 0.4],
  'tow-smash': ['combat', 0.8],
  'big-explosion': ['combat', 0.55],
  'tow-snap': ['combat', 0.4],
  'hull-damage': ['danger', 0.75],
  'ship-death': ['danger', 1],
};

/** Seconds for each activity to fall to about a third once it stops. */
const DECAY_SECONDS: Record<Activity, number> = { mining: 6, towing: 7, combat: 5, danger: 7 };
/** Only events near the listener move the score. */
const NEARBY_VOLUME = 0.35;

const levels: Record<Activity, number> = { mining: 0, towing: 0, combat: 0, danger: 0 };
let updatedAt = 0;
let towHeld = false;

function decayTo(now: number): void {
  const elapsed = Math.max(0, (now - updatedAt) / 1000);
  updatedAt = now;
  for (const activity of Object.keys(levels) as Activity[]) {
    levels[activity] *= Math.exp(-elapsed / DECAY_SECONDS[activity]);
  }
}

export function noteCueActivity(cue: CueId, volumeScale: number, now = performance.now()): void {
  const entry = CUE_ACTIVITY[cue];
  if (!entry || volumeScale < NEARBY_VOLUME) {
    return;
  }
  decayTo(now);
  const [activity, amount] = entry;
  levels[activity] = Math.min(1, levels[activity] + amount * volumeScale);
}

/** The local pilot is holding a tow: hauling keeps the work layer up. */
export function setTowMusicHeld(held: boolean): void {
  towHeld = held;
}

interface MusicIntensity {
  /** 0..1 level of the mining and towing layer. */
  work: number;
  /** 0..1 level of the combat and danger layer. */
  threat: number;
}

export function readMusicIntensity(now = performance.now()): MusicIntensity {
  decayTo(now);
  const work = Math.max(
    levels.mining * 1.4,
    levels.towing * 1.2,
    towHeld ? 0.85 : 0,
    isRouteMusicActive() ? 0.6 : 0
  );
  const threat = Math.max(levels.combat, levels.danger * 1.2, isMusicThreatActive() ? 1 : 0);
  return { work: Math.min(1, work), threat: Math.min(1, threat) };
}

/** A new flight or a reconnect starts calm. */
export function resetMusicIntensity(): void {
  for (const activity of Object.keys(levels) as Activity[]) {
    levels[activity] = 0;
  }
  towHeld = false;
}
