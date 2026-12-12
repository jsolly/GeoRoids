/**
 * The event-to-sound table: what each game event sounds like and how it mixes.
 *
 * Gameplay never names a file. It plays a cue (`playCue('rock-break', { at,
 * material })`) and this table decides the asset, level, voice budget, pitch
 * and level variation, flam guard and how hard the music ducks. A new event
 * (a physics impact, a cable reaching tension) is one row here.
 */
import type { AsteroidMaterial, Position, ShipKitId } from '../../shared-types';
import type { SfxAssetId } from './soundBank';

export interface CueOptions {
  /** World position; omitted for the local pilot's own cues and the interface. */
  at?: Position;
  material?: AsteroidMaterial;
  kit?: ShipKitId;
  /** 0..1 strength of the event; scales level and picks heavier variants. */
  intensity?: number;
  /** Exact transposition for tuned phrases (no random pitch is added). */
  semitones?: number;
  /** 0..1 how close the struck body is to breaking; cues with `rise` climb in pitch with it. */
  progress?: number;
}

export interface CueSpec {
  asset: SfxAssetId | ((options: CueOptions) => SfxAssetId);
  gainDb: number;
  /** `focus` skips the world muffle: the pilot's own hull hit stays crisp while the world dulls. */
  bus: 'sfx' | 'ui' | 'focus';
  /** Simultaneous voices of this cue; the oldest is faded out to make room. */
  voices: number;
  /** Random transposition, +- semitones, so repeats never sound identical. */
  pitchJitter: number;
  gainJitterDb: number;
  /** A second trigger closer than this to the last (same cue) is dropped. */
  minIntervalMs: number;
  /** Duck the score under this event: dB and hold seconds. */
  duck?: readonly [number, number];
  /** Close a low-pass over the world and score: cutoff Hz and seconds. */
  muffle?: readonly [number, number];
  /** Semitones added at `progress` 1, so repeated hits climb toward the break. */
  rise?: number;
  /** Higher survives the global voice cap. */
  priority: number;
  /**
   * How far the event carries, as a multiple of the usual hearing distance:
   * a smash across the screen still lands nearly full, a chip there is faint.
   */
  reach?: number;
}

/**
 * The mix's loudness ladder, loudest first. Every event on it takes its
 * level, how hard it side-chains the score, how far it carries and how it
 * survives a full voice budget from its rung, so the order a player hears
 * is written once: the pilot's own hull taking damage, then a towed rock's
 * smash, a rock breaking, a delivery, a tow line latching, a mining chip, a
 * laser shot. One-shots are rendered to the same loudness, so a rung's
 * `gainDb` is the level it plays at. Events off the ladder never sit above
 * the delivery rung.
 */
export const LOUDNESS_LADDER = {
  damage: { gainDb: 5, duck: [10, 0.3], reach: 1, priority: 9 },
  smash: { gainDb: 3, duck: [12, 0.45], reach: 2.2, priority: 8 },
  break: { gainDb: 0, duck: [8, 0.25], reach: 1.8, priority: 6 },
  delivery: { gainDb: -2, duck: [8, 0.5], reach: 1.6, priority: 5 },
  attach: { gainDb: -6, reach: 1.2, priority: 4 },
  chip: { gainDb: -8, reach: 1, priority: 3 },
  shot: { gainDb: -10, reach: 1, priority: 2 },
} as const satisfies Record<string, Pick<CueSpec, 'gainDb' | 'duck' | 'reach' | 'priority'>>;
type Rung = keyof typeof LOUDNESS_LADDER;
const rung = (name: Rung) => LOUDNESS_LADDER[name];

const mineral =
  (prefix: 'hit' | 'break') =>
  (options: CueOptions): SfxAssetId =>
    `${prefix}-${options.material ?? 'rubble'}`;

const kitLaser = (options: CueOptions): SfxAssetId =>
  options.kit === 'hauler' ? 'laser-hauler' : 'laser-scout';

const base = {
  bus: 'sfx',
  pitchJitter: 0.35,
  gainJitterDb: 1.2,
  minIntervalMs: 0,
  priority: 2,
} as const;

export const CUES = {
  /** The local pilot's own laser: the loudest gun in the mix. */
  shot: {
    ...base,
    ...rung('shot'),
    asset: kitLaser,
    voices: 6,
    pitchJitter: 1,
    gainJitterDb: 1.5,
    minIntervalMs: 20,
  },
  /**
   * Another pilot's laser: the same gun a layer back, so a wingman's
   * firing reads as company and the pilot's own trigger stays in front.
   */
  'wing-shot': {
    ...base,
    asset: kitLaser,
    gainDb: -17,
    voices: 4,
    pitchJitter: 1.5,
    gainJitterDb: 2,
    minIntervalMs: 35,
    priority: 1,
  },
  'mining-hit': {
    ...base,
    ...rung('chip'),
    asset: mineral('hit'),
    voices: 6,
    pitchJitter: 1.5,
    gainJitterDb: 2,
    rise: 5,
    minIntervalMs: 25,
  },
  /** A wingman's chip on a deposit: the same mineral voice a layer back, still climbing with wear. */
  'wing-hit': {
    ...base,
    asset: mineral('hit'),
    gainDb: -15,
    voices: 4,
    pitchJitter: 1.5,
    gainJitterDb: 2,
    rise: 5,
    minIntervalMs: 40,
    priority: 2,
  },
  'rock-break': {
    ...base,
    ...rung('break'),
    asset: mineral('break'),
    voices: 4,
    pitchJitter: 1,
  },
  /** A big rock's blast: the smash's weight without a tow line behind it. */
  'big-explosion': {
    ...base,
    ...rung('smash'),
    asset: 'explosion-big',
    voices: 3,
  },
  'tow-smash': { ...base, ...rung('smash'), asset: 'smash', voices: 2 },
  'ship-death': {
    ...base,
    ...rung('damage'),
    asset: 'ship-explode',
    voices: 3,
    duck: [12, 1],
    reach: 2.2,
  },
  'hull-damage': {
    ...base,
    ...rung('damage'),
    bus: 'focus',
    asset: 'hull-hit',
    voices: 2,
    pitchJitter: 0.8,
    muffle: [700, 0.25],
    minIntervalMs: 60,
  },
  /** Health running low: an alarm that climbs as the hull weakens (`progress` = damage taken). */
  'hull-alarm': {
    ...base,
    bus: 'focus',
    asset: 'hull-alarm',
    gainDb: -7,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    rise: 4,
    minIntervalMs: 900,
    priority: 8,
  },
  respawn: { ...base, asset: 'respawn', gainDb: -4, voices: 2, pitchJitter: 0, priority: 6 },
  'tow-launch': { ...base, ...rung('attach'), asset: 'tow-launch', gainDb: -8, voices: 3 },
  'tow-latch': { ...base, ...rung('attach'), asset: 'tow-latch', voices: 3 },
  'tow-release': { ...base, ...rung('attach'), asset: 'tow-release', gainDb: -8, voices: 2 },
  /** A tow line parting as its cargo breaks: it rides on the break, a rung under it. */
  'tow-snap': { ...base, ...rung('delivery'), asset: 'tow-snap', voices: 2, duck: [6, 0.3] },
  /** The furnace's intake: a whoosh sucked upward into a roaring flare. */
  'furnace-swallow': {
    ...base,
    ...rung('delivery'),
    asset: 'furnace-swallow',
    voices: 2,
  },
  /** The bright payoff chime when the delivery is credited, about 0.7 s after the swallow. */
  'furnace-reward': {
    ...base,
    ...rung('delivery'),
    asset: 'furnace-reward',
    voices: 2,
    pitchJitter: 0,
  },
  'loot-pickup': {
    ...base,
    asset: 'loot-pickup',
    gainDb: -6,
    voices: 8,
    pitchJitter: 0,
    gainJitterDb: 0.6,
    priority: 3,
  },
  'tap-eject': {
    ...base,
    asset: 'tap-eject',
    gainDb: -6,
    voices: 4,
    pitchJitter: 0,
    gainJitterDb: 0.6,
    priority: 3,
  },
  'loot-break': { ...base, asset: 'loot-break', gainDb: -7, voices: 3, priority: 3 },
  'satellite-collect': {
    ...base,
    asset: 'satellite-collect',
    gainDb: -5,
    voices: 3,
    pitchJitter: 0,
    priority: 5,
  },
  'satellite-equip': {
    ...base,
    asset: 'satellite-equip',
    gainDb: -5,
    voices: 2,
    pitchJitter: 0,
    priority: 5,
  },
  'satellite-break': { ...base, asset: 'satellite-break', gainDb: -5, voices: 2, priority: 5 },
  'contour-lock': {
    ...base,
    asset: 'contour-lock',
    gainDb: -8,
    voices: 2,
    pitchJitter: 0,
    priority: 4,
  },
  'contour-release': {
    ...base,
    asset: 'contour-release',
    gainDb: -11,
    voices: 2,
    pitchJitter: 0,
    priority: 3,
  },
  'contour-flick': { ...base, asset: 'contour-flick', gainDb: -7, voices: 2, priority: 4 },
  'contour-blocked': {
    ...base,
    asset: 'contour-blocked',
    gainDb: -9,
    voices: 2,
    pitchJitter: 0,
    priority: 3,
  },
  boost: { ...base, asset: 'boost', gainDb: -7, voices: 3, duck: [3, 0.3], priority: 5 },
  scan: { ...base, asset: 'scan', gainDb: -6, voices: 2, pitchJitter: 0, priority: 4 },
  /** A telegraphed trap arming near the pilot; loud and directional so it reads as fair. */
  'trap-warning': {
    ...base,
    asset: 'trap-warning',
    gainDb: -3,
    voices: 2,
    pitchJitter: 0,
    minIntervalMs: 200,
    priority: 8,
  },
  'connection-lost': {
    ...base,
    asset: 'warning',
    gainDb: -6,
    voices: 1,
    pitchJitter: 0,
    priority: 9,
  },
  /** Pointer or focus arriving on a menu control. */
  'ui-hover': {
    ...base,
    bus: 'ui',
    asset: 'ui-hover',
    gainDb: -10,
    voices: 2,
    pitchJitter: 0.6,
    gainJitterDb: 1,
    minIntervalMs: 45,
    priority: 1,
  },
  'ui-tick': {
    ...base,
    bus: 'ui',
    asset: 'ui-tick',
    gainDb: -10,
    voices: 2,
    pitchJitter: 0.2,
    minIntervalMs: 30,
    priority: 1,
  },
  'ui-select': {
    ...base,
    bus: 'ui',
    asset: 'ui-select',
    gainDb: -6,
    voices: 2,
    pitchJitter: 0.15,
    priority: 1,
  },
  'ui-confirm': {
    ...base,
    bus: 'ui',
    asset: 'ui-confirm',
    gainDb: -5,
    voices: 1,
    pitchJitter: 0,
    duck: [5, 0.5],
    priority: 6,
  },
  /**
   * A hull or towed cargo striking a body: a knock whose weight follows
   * `intensity`. Breaks, smashes and hull damage arrive as their own events
   * and layer over it; only those move the score.
   */
  impact: {
    ...base,
    asset: (options) => mineral('hit')(options),
    gainDb: -6,
    voices: 4,
    pitchJitter: 1.5,
    minIntervalMs: 40,
    priority: 3,
  },
  /** Loose rocks clattering into each other near the pilot; it never moves the score. */
  'rock-knock': {
    ...base,
    asset: (options) => mineral('hit')(options),
    gainDb: -13,
    voices: 3,
    pitchJitter: 2,
    gainJitterDb: 2.5,
    minIntervalMs: 60,
    priority: 1,
  },
} as const satisfies Record<string, CueSpec>;

export type CueId = keyof typeof CUES;
