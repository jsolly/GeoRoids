/**
 * The event-to-sound table: what each game event sounds like and how it mixes.
 *
 * Gameplay never names a file. It plays a cue (`playCue('rock-break', { at,
 * material })`) and this table decides the asset, level, voice budget, pitch
 * and level variation, flam guard and how hard the music ducks. A new event
 * (a physics impact, a cable reaching tension) is one row here.
 */
import { ROID } from '../../shared/constants/gameplay';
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
  /** Level offset for this one play, dB (a repeat of a blow that has already landed sits back). */
  levelDb?: number;
}

type AssetChoice = SfxAssetId | ((options: CueOptions) => SfxAssetId);

/**
 * One layer of a composite cue. Layers start together (or `delayMs` after
 * the first), each picks its own take and its own random pitch, and the cue's
 * `intensity` (a rock's size) bends each one: a bigger rock drops its body's
 * pitch and stretches its debris, and only a big one adds the blast.
 */
export interface CueLayer {
  asset: AssetChoice;
  /** Level against the cue's own `gainDb`. */
  gainDb: number;
  delayMs?: number;
  /** Semitones at intensity 0 and at 1; slowing a tail also lengthens it. */
  sizePitch?: readonly [number, number];
  /** Extra dB at intensity 0 and at 1. */
  sizeGainDb?: readonly [number, number];
  /** The layer joins only at or above this intensity. */
  minIntensity?: number;
}

export type CueSpec = (
  | { asset: AssetChoice; layers?: never }
  | { layers: readonly CueLayer[]; asset?: never }
) & {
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
};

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
const LOUDNESS_LADDER = {
  damage: { gainDb: 8, duck: [7, 0.25], reach: 1, priority: 9 },
  smash: { gainDb: 6, duck: [8, 0.4], reach: 2.2, priority: 8 },
  break: { gainDb: 4, duck: [6, 0.2], reach: 1.8, priority: 6 },
  delivery: { gainDb: 2, duck: [6, 0.45], reach: 2, priority: 5 },
  attach: { gainDb: -6, reach: 1.2, priority: 4 },
  chip: { gainDb: -8, reach: 1, priority: 3 },
  shot: { gainDb: -10, reach: 1, priority: 2 },
} as const satisfies Record<string, Pick<CueSpec, 'gainDb' | 'duck' | 'reach' | 'priority'>>;
type Rung = keyof typeof LOUDNESS_LADDER;
const rung = (name: Rung) => LOUDNESS_LADDER[name];

const mineral =
  (prefix: 'hit' | 'body' | 'debris') =>
  (options: CueOptions): SfxAssetId =>
    `${prefix}-${options.material ?? 'rubble'}`;

/** Ice and crystal burst like glass; metal and rubble crumple. */
const shatterOf = (options: CueOptions): SfxAssetId =>
  options.material === 'ice' || options.material === 'crystal' ? 'shatter-glass' : 'shatter-metal';

/** Rocks at least this big (world units) also throw the blast when they break. */
const BIG_ROCK_SIZE = 80;
/** Break cues carry a rock's size as `intensity`: the square root of its share of a colossal rock. */
const BIG_BREAK_INTENSITY = Math.sqrt(BIG_ROCK_SIZE / ROID.COLOSSAL_MIN_SIZE);

/**
 * The layers every physical impact is built from: a crack transient, the
 * struck body's pitched voice, a sub drop and a debris tail. A shot-apart
 * rock also shatters (glass for ice and crystal, metal for gold and rubble),
 * so the break's bright transient rides well above any chip that led to it.
 */
const ROCK_BREAK_LAYERS: readonly CueLayer[] = [
  { asset: 'impact-crack', gainDb: 0 },
  { asset: shatterOf, gainDb: 0 },
  { asset: mineral('body'), gainDb: 4, sizePitch: [3, -5] },
  { asset: 'impact-sub', gainDb: -8, sizePitch: [2, -3], sizeGainDb: [-8, 2] },
  { asset: mineral('debris'), gainDb: -2, delayMs: 12, sizePitch: [3, -4], sizeGainDb: [-4, 1] },
  { asset: 'boom', gainDb: -7, minIntensity: BIG_BREAK_INTENSITY, sizeGainDb: [-6, 0] },
];

/** A towed rock swung into another: every break layer heavier, plus a shatter and the blast. */
const SMASH_LAYERS: readonly CueLayer[] = [
  { asset: 'impact-crack', gainDb: 2 },
  { asset: mineral('body'), gainDb: 6, sizePitch: [-3, -7] },
  { asset: 'impact-sub', gainDb: -8, sizePitch: [-2, -5] },
  { asset: shatterOf, gainDb: 0, delayMs: 8 },
  { asset: mineral('debris'), gainDb: 0, delayMs: 15, sizePitch: [-1, -5] },
  { asset: 'boom', gainDb: -6 },
];

/** The pilot's own hull: a crack, the plate denting, the sub and a little metal scattering. */
const HULL_LAYERS: readonly CueLayer[] = [
  { asset: 'impact-crack', gainDb: -2 },
  { asset: 'hull-plate', gainDb: 3, sizePitch: [1, -2] },
  { asset: 'impact-sub', gainDb: -7, sizeGainDb: [-4, 0] },
  { asset: 'debris-metal', gainDb: -9, delayMs: 10 },
];

const SHIP_DEATH_LAYERS: readonly CueLayer[] = [
  { asset: 'impact-crack', gainDb: 1 },
  { asset: 'hull-plate', gainDb: 3, sizePitch: [-5, -5] },
  { asset: 'impact-sub', gainDb: -3, sizePitch: [-3, -3] },
  { asset: 'shatter-metal', gainDb: -2, delayMs: 10 },
  { asset: 'boom', gainDb: -3 },
  { asset: 'debris-metal', gainDb: -4, delayMs: 25 },
];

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
  /** `intensity` is the rock's size: a bigger rock rings lower, rattles longer and, past a size, blasts. */
  'rock-break': {
    ...base,
    ...rung('break'),
    layers: ROCK_BREAK_LAYERS,
    voices: 4,
    pitchJitter: 1.6,
    gainJitterDb: 1.5,
  },
  /** Both rocks of a smash break on one frame; the guard voices the pair as one blow. */
  'tow-smash': {
    ...base,
    ...rung('smash'),
    layers: SMASH_LAYERS,
    voices: 2,
    pitchJitter: 1.2,
    minIntervalMs: 150,
  },
  'ship-death': {
    ...base,
    ...rung('damage'),
    layers: SHIP_DEATH_LAYERS,
    voices: 3,
    duck: [9, 0.8],
    reach: 2.2,
  },
  'hull-damage': {
    ...base,
    ...rung('damage'),
    bus: 'focus',
    layers: HULL_LAYERS,
    voices: 2,
    pitchJitter: 1.2,
    muffle: [2400, 0.3],
    minIntervalMs: 60,
  },
  /** The hull crossing a warning line: a few soft pulses, a step higher at the last line. */
  'hull-alarm': {
    ...base,
    bus: 'focus',
    asset: 'hull-alarm',
    gainDb: -14,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    rise: 2,
    minIntervalMs: 1500,
    priority: 7,
  },
  respawn: { ...base, asset: 'respawn', gainDb: -4, voices: 2, pitchJitter: 0, priority: 6 },
  'tow-launch': { ...base, ...rung('attach'), asset: 'tow-launch', gainDb: -8, voices: 3 },
  'tow-latch': { ...base, ...rung('attach'), asset: 'tow-latch', voices: 3 },
  'tow-release': { ...base, ...rung('attach'), asset: 'tow-release', gainDb: -8, voices: 2 },
  /** A tow line parting as its cargo breaks: it rides on the break, a rung under it. */
  'tow-snap': { ...base, ...rung('delivery'), asset: 'tow-snap', voices: 2, duck: [6, 0.3] },
  /** The furnace taking cargo: a roaring flare on the frame the rock vanishes, the sub and a fireball under it. */
  'furnace-swallow': {
    ...base,
    ...rung('delivery'),
    layers: [
      { asset: 'furnace-swallow', gainDb: 0 },
      { asset: 'impact-sub', gainDb: -7 },
      { asset: 'boom', gainDb: -9 },
    ],
    voices: 2,
  },
  /** The bright payoff when the delivery is credited, about 0.7 s after the swallow: a chord and a glitter of coins. */
  'furnace-reward': {
    ...base,
    ...rung('delivery'),
    layers: [
      { asset: 'furnace-reward', gainDb: 0 },
      { asset: 'reward-glitter', gainDb: -2, delayMs: 30 },
    ],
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
  /** Ship picks: each hull answers in its own voice, a nimble chirp or a heavy servo and rev. */
  'select-scout': {
    ...base,
    bus: 'ui',
    asset: 'select-scout',
    gainDb: -5,
    voices: 2,
    pitchJitter: 0,
    priority: 2,
  },
  'select-hauler': {
    ...base,
    bus: 'ui',
    asset: 'select-hauler',
    gainDb: -4,
    voices: 2,
    pitchJitter: 0,
    priority: 2,
  },
  /** Enter Universe: spool, whoosh and the ignition hit that lands on the launch's flash. */
  'launch-ignition': {
    ...base,
    bus: 'focus',
    asset: 'launch-ignition',
    gainDb: -1,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 9,
  },
  /**
   * The HUD's credits counter taking a reward as its flying figure lands: a bright confirm over
   * a glitter of coins, on the interface bus so it cuts through a busy fight.
   */
  'hud-credit': {
    ...base,
    bus: 'ui',
    layers: [
      { asset: 'ui-confirm', gainDb: 0 },
      { asset: 'reward-glitter', gainDb: -4, delayMs: 20 },
    ],
    gainDb: 0,
    voices: 2,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 5,
  },
  /** The counter rolling up to its new balance: quick ticks climbing in pitch (`semitones`). */
  'hud-count': {
    ...base,
    bus: 'ui',
    asset: 'ui-tick',
    gainDb: -3,
    voices: 3,
    pitchJitter: 0,
    gainJitterDb: 0,
    minIntervalMs: 45,
    priority: 3,
  },
  /** A mote of ore landing in the hold bar. */
  'hud-ore': {
    ...base,
    bus: 'ui',
    asset: 'ui-tick',
    gainDb: -5,
    voices: 3,
    pitchJitter: 0.4,
    minIntervalMs: 50,
    priority: 3,
  },
  /** The hull alarm repeating while the hull stays critical, so the danger never goes quiet. */
  'hud-hull-critical': {
    ...base,
    bus: 'focus',
    asset: 'hull-alarm',
    gainDb: -3,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    minIntervalMs: 1500,
    priority: 7,
  },
  /** A partner went down and needs a rescue. */
  'hud-partner-down': {
    ...base,
    bus: 'ui',
    asset: 'warning',
    gainDb: -4,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    minIntervalMs: 800,
    priority: 7,
  },
  /**
   * A hull or towed cargo striking a body: a knock whose weight follows
   * `intensity`. Breaks, smashes and hull damage arrive as their own events
   * and layer over it; only those move the score.
   */
  impact: {
    ...base,
    layers: [
      { asset: mineral('body'), gainDb: 0, sizePitch: [2, -3] },
      { asset: 'impact-crack', gainDb: -8, minIntensity: 0.5 },
    ],
    gainDb: -6,
    voices: 4,
    pitchJitter: 1.5,
    minIntervalMs: 40,
    priority: 3,
  },
  /** Loose rocks clattering into each other near the pilot; it never moves the score. */
  'rock-knock': {
    ...base,
    asset: mineral('body'),
    gainDb: -13,
    voices: 3,
    pitchJitter: 2,
    gainJitterDb: 2.5,
    minIntervalMs: 60,
    priority: 1,
  },
} as const satisfies Record<string, CueSpec>;

export type CueId = keyof typeof CUES;
