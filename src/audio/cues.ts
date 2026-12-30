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
  /** 0..1 how close the struck body is to breaking, or how far a run of breaks has climbed; cues with `rise` climb in pitch with it. */
  progress?: number;
  /** Semitones a `tuned` layer is moved by, exactly: the score's chord, and a step up it. */
  tune?: number;
  /** Level offset for this one play, dB (a repeat of a blow that has already landed sits back). */
  levelDb?: number;
  /**
   * Seconds to hold the sound (and its duck) back: a cue voiced from the frame
   * that draws its event waits until that frame reaches the screen
   * (`framePresentationDelay` in `worldSounds.ts`).
   */
  delaySeconds?: number;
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
  /** Extra dB when the struck body is this mineral. */
  mineralGainDb?: Partial<Record<AsteroidMaterial, number>>;
  /** The layer joins only at or above this intensity. */
  minIntensity?: number;
  /** Extra dB at `progress` 0 and at 1: a deposit's crack grows louder as it wears. */
  wearGainDb?: readonly [number, number];
  /** Semitones at `progress` 0 and at 1, on top of the cue's `rise`. */
  wearPitch?: readonly [number, number];
  /** The layer joins only once the struck body has worn at least this far (`progress`). */
  minWear?: number;
  /** A note, not a noise: it plays at `CueOptions.tune` and takes no random pitch. */
  tuned?: (options: CueOptions) => boolean;
}

export type CueSpec = (
  | { asset: AssetChoice; layers?: never }
  | { layers: readonly CueLayer[]; asset?: never }
) & {
  gainDb: number;
  /**
   * `focus` skips the world muffle: the pilot's own hull hit stays crisp while the world dulls.
   * `air` is heard like `sfx` but never pulls the score down.
   */
  bus: 'sfx' | 'air' | 'ui' | 'focus';
  /** Simultaneous voices of this cue; the oldest is faded out to make room. */
  voices: number;
  /** Random transposition, +- semitones, so repeats never sound identical. */
  pitchJitter: number;
  gainJitterDb: number;
  /** A second trigger closer than this to the last (same cue) is dropped. */
  minIntervalMs: number;
  /** Duck the score under this event: dB and hold seconds. */
  duck?: readonly [number, number];
  /** Dip every other effect still sounding by this many dB for this many seconds; none of the crew's starts inside them. */
  clears?: readonly [number, number];
  /** Take this many dB off the score's low end alone, for this many seconds: a small step back that never stops the band. */
  dipLows?: readonly [number, number];
  /**
   * A play this soon (s) after the cue's last one takes only `REPEAT_DUCK` of its duck, so a run of
   * them rides on the band instead of switching it off.
   */
  duckRestSeconds?: number;
  /** Close a low-pass over the world and score: cutoff Hz and seconds. */
  muffle?: readonly [number, number];
  /** The most a play is held back at random, ms, so a machine's steady rhythm never reads as a clock. */
  swayMs?: number;
  /** Play at least this far to the side the event is on, 0..1, so company stays out of the pilot's own centre. */
  side?: number;
  /** Close a low-pass over this cue itself, Hz: a sound that is always further off than it is loud. */
  toneHz?: number;
  /** Extra dB lost by the edge of its hearing: company fades with distance faster than an event does. */
  farDb?: number;
  /** Share of plays left out at random, so somebody else's steady trigger is not a metronome. */
  skips?: number;
  /** Semitones added at `progress` 1, so repeated hits climb toward the break. */
  rise?: number;
  /** Cues of the pilot's own whose sounding voices are cut short as this one plays, so it lands in a gap. */
  chokes?: readonly ('shot' | 'mining-hit' | 'rock-stress' | 'tow-launch')[];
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
 * is written once: a towed rock's smash, then a delivery, the pilot's own hull
 * taking damage, a rock the pilot broke, a tow line latching, a mining
 * chip, a laser shot. A rock someone else broke is not on it: it has its own
 * quiet cue (`wing-break`).
 *
 * The order is judged the way a phone or a laptop plays it, with everything
 * under 250 Hz filtered out: there a smash peaks at least 8 dB over a laser
 * shot, a break at least 6 dB over one, a chip about 2 dB over one, and no
 * interface sound reaches a break. The top 6 dB of the mix belong to the smash, the break, the hull's own blow and
 * the delivery: played alone, at the most the game ever asks of it, every other cue in play peaks at least
 * that far under the smash (its loudest tenth of a second, K-weighted). Read a layer's own level that way too:
 * the sub layers add nothing to it. A smash fills the output ceiling, so
 * raising it further only flattens it: it stands out because the break is
 * held under it.
 */
const LOUDNESS_LADDER = {
  smash: { gainDb: -6.5, duck: [14, 0.6], reach: 3, priority: 9 },
  delivery: { gainDb: -13, duck: [14, 0.4], reach: 3, priority: 8 },
  damage: { gainDb: -15.5, duck: [12, 0.16], reach: 1, priority: 7 },
  break: { gainDb: -18, duck: [12, 0.18], reach: 1.8, priority: 7 },
  attach: { gainDb: -17, reach: 1.2, priority: 4 },
  chip: { gainDb: -22, reach: 1, priority: 3 },
  shot: { gainDb: -22.5, reach: 1, priority: 2 },
} as const satisfies Record<string, Pick<CueSpec, 'gainDb' | 'duck' | 'reach' | 'priority'>>;
type Rung = keyof typeof LOUDNESS_LADDER;
const rung = (name: Rung) => LOUDNESS_LADDER[name];

const mineral =
  (prefix: 'hit' | 'body' | 'burst' | 'debris' | 'collapse' | 'shatter') =>
  (options: CueOptions): SfxAssetId =>
    `${prefix}-${options.material ?? 'rubble'}`;

/** Rocks at least this big (world units) also throw the blast when they break. */
const BIG_ROCK_SIZE = 80;
/** Break cues carry a rock's size as `intensity`: the square root of its share of a colossal rock. */
const BIG_BREAK_INTENSITY = Math.sqrt(BIG_ROCK_SIZE / ROID.COLOSSAL_MIN_SIZE);

/**
 * Every rock the pilot breaks is the same three-part blow, whether it took one shot or ten: a crack
 * above 3 kHz in the first 30 ms, a boom under it, and the mineral's own `shatter` over both (a pane of
 * ice, a crystal chime on the score's chord, a crunch of rubble, a plate of metal). The distorted
 * burst binds them and starts on the same sample, so a break is one event at any frame rate. The boom is
 * the only drop in mining: a chip only pushes (`chip-thump`), at least 5 dB under it. Then the rock
 * comes down: `collapse` is over a second of falling pieces, wide, deeper and longer the bigger the rock.
 * Breaks in a row (`progress`) climb: burst, crack and boom a little, the chime up its chord.
 */
const ROCK_BREAK_LAYERS: readonly CueLayer[] = [
  { asset: 'impact-front', gainDb: 3, sizePitch: [2, -2], sizeGainDb: [0, 3] },
  { asset: 'impact-crack', gainDb: 4, wearPitch: [0, 3] },
  { asset: mineral('burst'), gainDb: 0, sizePitch: [2, -4], wearPitch: [0, 4] },
  {
    asset: 'break-boom',
    gainDb: 1,
    sizePitch: [4, -3],
    sizeGainDb: [-1, 0],
    wearPitch: [0, 2],
    // Glass brings no body of its own, so the boom under it is the bigger one.
    mineralGainDb: { ice: 2.5, crystal: 2.5 },
  },
  {
    asset: mineral('shatter'),
    gainDb: 6,
    delayMs: 14,
    sizePitch: [2, -4],
    wearPitch: [0, 4],
    wearGainDb: [0, 2],
    // Glass has no roar to be heard by, so what it does have stands as far over the band as a plate does.
    mineralGainDb: { ice: 7, crystal: 7 },
    tuned: ({ material }) => material === 'crystal',
  },
  { asset: mineral('collapse'), gainDb: 0, delayMs: 60, sizePitch: [4, -4], sizeGainDb: [-3, 2] },
  { asset: 'boom', gainDb: -6, minIntensity: BIG_BREAK_INTENSITY, sizeGainDb: [-5, 2] },
];

/** A smash is drawn as a crack that runs through both rocks, and as the burst this long (ms) after it. */
const SMASH_BURST_MS = 80;

/**
 * A towed rock swung into another: a dry crack on the frame they touch, and on the frame they burst a drop to 36 Hz that nothing else in the
 * game has, the burst a third lower over a second one torn brighter, the blast,
 * and boulders rolling away under it for two seconds, so the biggest event in
 * the game is the deepest, the loudest and the longest.
 */
const SMASH_LAYERS: readonly CueLayer[] = [
  { asset: 'impact-crack', gainDb: 5 },
  { asset: 'hull-shard', gainDb: -7, sizePitch: [5, 3] },
  { asset: 'impact-front', gainDb: 6, delayMs: SMASH_BURST_MS, sizePitch: [-2, -2] },
  { asset: 'impact-sub', gainDb: 3, delayMs: SMASH_BURST_MS, sizePitch: [-2, -2] },
  { asset: 'smash-drop', gainDb: -3.5, delayMs: SMASH_BURST_MS },
  { asset: mineral('burst'), gainDb: 1, delayMs: SMASH_BURST_MS, sizePitch: [-1, -4] },
  { asset: 'burst-metal', gainDb: -2, delayMs: SMASH_BURST_MS, sizePitch: [2, 2] },
  { asset: 'boom', gainDb: -5, delayMs: SMASH_BURST_MS },
  { asset: mineral('body'), gainDb: -13, delayMs: SMASH_BURST_MS, sizePitch: [-3, -7] },
  { asset: 'smash-roll', gainDb: -5, delayMs: 220, sizePitch: [0, -2] },
  // It goes on breaking: the wreck splits again and a slab comes down after it, each a blow of its own.
  { asset: 'impact-front', gainDb: -4, delayMs: 330, sizePitch: [-5, -5] },
  { asset: 'burst-rubble', gainDb: -8, delayMs: 330, sizePitch: [-3, -6] },
  { asset: 'boom', gainDb: -7, delayMs: 700, sizePitch: [-2, -5] },
  { asset: mineral('collapse'), gainDb: -2, delayMs: 420, sizePitch: [-2, -5] },
];

/** The rail's catch: a bright snap on the first instant, the coupling's weight, and the light running off. */
const CONTOUR_LOCK_LAYERS: readonly CueLayer[] = [
  { asset: 'contour-lock', gainDb: 0 },
  { asset: 'impact-crack', gainDb: -2, sizePitch: [6, 6] },
  { asset: 'contour-flick', gainDb: -5 },
];

/**
 * The pilot's own hull: plate torn and glass thrown in the first 50 ms, bent steel and a tripped
 * alarm falling over a low thump, the plate denting, then the frame groaning and sparking for a second
 * after the blow. No rock breaks with any of these.
 */
const HULL_LAYERS: readonly CueLayer[] = [
  { asset: 'impact-sub', gainDb: 5 },
  { asset: 'impact-front', gainDb: 6, sizePitch: [1, -2] },
  { asset: 'hull-shard', gainDb: 6, sizePitch: [2, -2] },
  { asset: 'hull-hit', gainDb: 2, sizePitch: [2, -2] },
  { asset: 'hull-plate', gainDb: -5, sizePitch: [1, -2] },
  { asset: 'hull-groan', gainDb: 1, delayMs: 90, sizePitch: [2, -2], sizeGainDb: [-4, 1] },
];

/** A ship lost: its reactor running down and its bulkheads going one by one, over the plate. */
const SHIP_DEATH_LAYERS: readonly CueLayer[] = [
  { asset: 'ship-collapse', gainDb: 6 },
  { asset: 'hull-plate', gainDb: 0, sizePitch: [-5, -5] },
  { asset: 'hull-groan', gainDb: -1, delayMs: 500, sizePitch: [-6, -6] },
];

/**
 * A chip on a deposit: the mineral's own voice (ice glassy, metal ringing,
 * crystal chiming, rubble dry) over a short dry knock in the rock's chest.
 * It keeps one level from the first blow to the last: a worn deposit is heard
 * in pitch and brightness, a crack that starts once it has lost a quarter and a
 * trickle of grit a beat later. Under it the pilot feels a push at 60-100 Hz that grows as the rock
 * gives; the last one stays at least 5 dB under the break it leads to. Between the shots a worn deposit goes on
 * cracking by itself (`rock-stress` and the `rock-groan` loop).
 */
const CHIP_LAYERS: readonly CueLayer[] = [
  { asset: mineral('hit'), gainDb: 0 },
  { asset: 'chip-knock', gainDb: -4, wearPitch: [-2, 3] },
  { asset: 'chip-thump', gainDb: -3, wearGainDb: [-5, 1.5], wearPitch: [4, -1] },
  { asset: 'impact-crack', gainDb: -8, minWear: 0.25, wearGainDb: [-8, 2] },
  { asset: mineral('debris'), gainDb: -13, delayMs: 130, wearGainDb: [-4, 3] },
];

const kitLaser = (options: CueOptions): SfxAssetId =>
  options.kit === 'hauler' ? 'laser-hauler' : 'laser-scout';

const kitThrust = (options: CueOptions): SfxAssetId =>
  options.kit === 'hauler' ? 'thrust-hauler' : 'thrust-scout';
const kitThrustCut = (options: CueOptions): SfxAssetId =>
  options.kit === 'hauler' ? 'thrust-cut-hauler' : 'thrust-cut-scout';

const base = {
  bus: 'sfx',
  pitchJitter: 0.35,
  gainJitterDb: 1.2,
  minIntervalMs: 0,
  priority: 2,
} as const;

const itemCue = {
  ...base,
  bus: 'ui',
  gainDb: -15,
  voices: 2,
  pitchJitter: 0.5,
  gainJitterDb: 1,
  minIntervalMs: 30,
  priority: 1,
} as const;

export const CUES = {
  /** The local pilot's own laser: the loudest gun in the mix. */
  shot: {
    ...base,
    ...rung('shot'),
    asset: kitLaser,
    voices: 6,
    pitchJitter: 1,
    gainJitterDb: 1,
    minIntervalMs: 20,
  },
  /**
   * Another pilot's laser: the same gun two layers back, dulled, and never quite on the
   * beat its trigger keeps, so a wingman's firing reads as company and not as a clock.
   */
  'wing-shot': {
    ...base,
    asset: kitLaser,
    gainDb: -33,
    voices: 4,
    pitchJitter: 3,
    gainJitterDb: 5,
    swayMs: 170,
    skips: 0.4,
    farDb: 12,
    toneHz: 3200,
    side: 0.4,
    minIntervalMs: 90,
    priority: 1,
  },
  'mining-hit': {
    ...base,
    ...rung('chip'),
    layers: CHIP_LAYERS,
    voices: 6,
    pitchJitter: 1,
    gainJitterDb: 1,
    rise: 5,
    minIntervalMs: 25,
  },
  /** A worn deposit cracking by itself between shots, louder and closer together as it nears its break. */
  'rock-stress': {
    ...base,
    asset: 'rock-stress',
    gainDb: -22,
    voices: 2,
    pitchJitter: 2.5,
    gainJitterDb: 2.5,
    minIntervalMs: 140,
    priority: 1,
  },
  /** A wingman's chip on a deposit: the same mineral voice a layer back, still climbing with wear. */
  'wing-hit': {
    ...base,
    asset: mineral('hit'),
    gainDb: -27,
    voices: 4,
    pitchJitter: 3,
    gainJitterDb: 4,
    rise: 3,
    swayMs: 150,
    skips: 0.35,
    farDb: 12,
    toneHz: 2600,
    side: 0.4,
    minIntervalMs: 90,
    priority: 2,
  },
  /** `intensity` is the rock's size: a bigger rock rings lower, rattles longer and, past a size, blasts. */
  'rock-break': {
    ...base,
    ...rung('break'),
    layers: ROCK_BREAK_LAYERS,
    duckRestSeconds: 1.1,
    clears: [6, 0.15],
    chokes: ['shot', 'mining-hit', 'rock-stress'],
    voices: 2,
    pitchJitter: 1.6,
    gainJitterDb: 0.5,
  },
  /** A tumbling piece of a broken rock shot to dust: a snap and its grit, at a chip's level. It is not a break. */
  'fragment-pop': {
    ...base,
    ...rung('chip'),
    layers: [
      { asset: 'impact-crack', gainDb: -2 },
      { asset: mineral('hit'), gainDb: -3, sizePitch: [5, 3] },
      { asset: mineral('debris'), gainDb: -3, sizePitch: [5, 3] },
    ],
    voices: 3,
    pitchJitter: 2.5,
    minIntervalMs: 60,
  },
  /**
   * A rock somebody else broke: its burst, its fall and, for a rock worth hearing about, the weight of its drop, all
   * dulled, thrown to the side it is on and never more than two at once, with no duck and no answer
   * from the band. In a dense field a crew of three breaks a rock a second, and only the pilot's own may
   * stop the mix: a crewmate's stands at least 8 dB under it.
   */
  'wing-break': {
    ...base,
    layers: [
      { asset: mineral('burst'), gainDb: 0, sizePitch: [2, -4] },
      { asset: 'break-boom', gainDb: 1, sizePitch: [2, -4], sizeGainDb: [-7, -3] },
      { asset: mineral('collapse'), gainDb: -4, delayMs: 60, sizePitch: [3, -4] },
    ],
    gainDb: -26,
    voices: 1,
    pitchJitter: 2,
    gainJitterDb: 2,
    side: 0.45,
    toneHz: 2100,
    farDb: 12,
    minIntervalMs: 160,
    reach: 1.4,
    priority: 2,
  },
  /** Both rocks of a smash break on one frame; the guard voices the pair as one blow. */
  'tow-smash': {
    ...base,
    ...rung('smash'),
    layers: SMASH_LAYERS,
    chokes: ['shot', 'mining-hit', 'rock-stress'],
    voices: 2,
    pitchJitter: 1.2,
    gainJitterDb: 0,
    minIntervalMs: 150,
  },
  'ship-death': {
    ...base,
    ...rung('damage'),
    layers: SHIP_DEATH_LAYERS,
    voices: 3,
    duck: [12, 1.2],
    reach: 2.2,
  },
  'hull-damage': {
    ...base,
    ...rung('damage'),
    bus: 'focus',
    layers: HULL_LAYERS,
    voices: 2,
    pitchJitter: 1.2,
    muffle: [1400, 0.14],
    minIntervalMs: 60,
  },
  /**
   * A blow spilled ore from the hold: as loud as a hull hit, since it can cost as much, and its
   * own shape, a crate splitting and pieces tumbling away. `intensity` is the size of the spill.
   */
  'cargo-spill': {
    ...base,
    ...rung('damage'),
    bus: 'focus',
    layers: [
      { asset: 'cargo-spill', gainDb: 0 },
      { asset: 'impact-crack', gainDb: -7 },
      { asset: 'impact-sub', gainDb: -4 },
    ],
    gainDb: -18.1,
    voices: 2,
    pitchJitter: 0.8,
    minIntervalMs: 60,
  },
  /** The hull still grinding after a blow: the plate crunching a layer back, with no alarm, no muffle and no news for the score. */
  'hull-scuff': {
    ...base,
    bus: 'focus',
    asset: 'hull-plate',
    gainDb: -22,
    duck: [9, 0.12],
    voices: 1,
    pitchJitter: 2.5,
    gainJitterDb: 2,
    minIntervalMs: 180,
    priority: 4,
  },
  /** The hull crossing a warning line: a few soft pulses, a step higher at the last line. */
  'hull-alarm': {
    ...base,
    bus: 'focus',
    asset: 'hull-alarm',
    gainDb: -24,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    rise: 2,
    minIntervalMs: 1500,
    priority: 7,
  },
  respawn: { ...base, asset: 'respawn', gainDb: -16, voices: 2, pitchJitter: 0, priority: 6 },
  'tow-launch': {
    ...base,
    ...rung('attach'),
    asset: 'tow-launch',
    gainDb: -23.5,
    voices: 3,
    duck: [8, 0.1],
  },
  /** The clamp closing on its rock: the band steps back as the line is thrown, and the rock's weight lands under the lock. */
  'tow-latch': {
    ...base,
    ...rung('attach'),
    layers: [
      { asset: 'tow-latch', gainDb: 0 },
      { asset: 'impact-sub', gainDb: 0, delayMs: 110 },
    ],
    gainDb: -18.8,
    voices: 1,
    duck: [12, 0.18],
    chokes: ['tow-launch'],
  },
  'tow-release': { ...base, ...rung('attach'), asset: 'tow-release', gainDb: -22, voices: 2 },
  /**
   * The tow line giving a little as pull builds or the cargo swings, over the groan it keeps up (`tow-strain`): a tighter line (`progress`)
   * cries higher and louder, a heavier cargo (`intensity`) drags it down and leans a dull stone shoulder on it.
   * It is the sound of the cable's strain and of nothing else: under a straight, steady tow it is a murmur in the band, and
   * at its limit it is still a chip's level. The band never ducks for it, and it never touches the limiter.
   */
  'tow-creak': {
    ...base,
    ...rung('attach'),
    layers: [
      { asset: 'tow-creak', gainDb: 0, sizePitch: [4, -5] },
      { asset: 'body-rubble', gainDb: -9, delayMs: 60, sizePitch: [2, -3], sizeGainDb: [-12, 0] },
    ],
    gainDb: -18.5,
    rise: 9,
    voices: 2,
    pitchJitter: 1.5,
    gainJitterDb: 1,
    minIntervalMs: 600,
  },
  /** The line going taut with a jerk: the crack of the slack running out, a steel string struck and the cargo's weight arriving (`intensity`). */
  'tow-twang': {
    ...base,
    ...rung('attach'),
    layers: [
      { asset: 'tow-twang', gainDb: 0 },
      { asset: 'impact-crack', gainDb: -1, sizePitch: [3, -2] },
      { asset: 'body-metal', gainDb: -5, sizePitch: [2, -5] },
      { asset: 'impact-sub', gainDb: -3, sizeGainDb: [-10, 0] },
    ],
    gainDb: -21.5,
    duck: [4, 0.12],
    voices: 2,
    pitchJitter: 1.5,
    minIntervalMs: 900,
  },
  /** A tow line parting as its cargo breaks: it rides on the break, a rung under it. */
  'tow-snap': { ...base, ...rung('attach'), asset: 'tow-snap', gainDb: -17, voices: 2 },
  /** The furnace taking cargo: a roaring flare on the frame the rock vanishes, and a gulp that climbs where every impact falls. */
  'furnace-swallow': {
    ...base,
    ...rung('delivery'),
    layers: [
      { asset: 'impact-crack', gainDb: -2 },
      { asset: 'furnace-swallow', gainDb: 5.5 },
    ],
    voices: 2,
  },
  /** Loose ore banked from the hold at the hearth: a scoop landing in the tray, well short of a delivery's fanfare. */
  'ore-drop': {
    ...base,
    layers: [
      { asset: 'debris-metal', gainDb: 0 },
      { asset: 'loot-pickup', gainDb: -4, delayMs: 60 },
    ],
    gainDb: -20,
    voices: 1,
    pitchJitter: 1,
    minIntervalMs: 400,
    priority: 3,
  },
  /**
   * The bright payoff of a delivery: a chord and a glitter of coins on the frame
   * the HUD's flying figure lands in the credits counter, about a second after
   * the swallow's hit has fallen away, so the hit and the reward are two beats.
   */
  'furnace-reward': {
    ...base,
    ...rung('delivery'),
    gainDb: -20,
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
    gainDb: -19,
    voices: 3,
    pitchJitter: 0,
    gainJitterDb: 0.6,
    priority: 3,
  },
  'tap-eject': {
    ...base,
    asset: 'tap-eject',
    gainDb: -17,
    voices: 4,
    pitchJitter: 0,
    gainJitterDb: 0.6,
    priority: 3,
  },
  'loot-break': { ...base, asset: 'loot-break', gainDb: -17, voices: 3, priority: 3 },
  'satellite-collect': {
    ...base,
    asset: 'satellite-collect',
    gainDb: -14.3,
    voices: 3,
    pitchJitter: 0,
    priority: 5,
  },
  'satellite-equip': {
    ...base,
    asset: 'satellite-equip',
    gainDb: -14.5,
    voices: 2,
    pitchJitter: 0,
    priority: 5,
  },
  'satellite-break': { ...base, asset: 'satellite-break', gainDb: -17.5, voices: 2, priority: 5 },
  /** The rail catching the hull: a clunk with weight, and the score steps back for it. */
  'contour-lock': {
    ...base,
    layers: CONTOUR_LOCK_LAYERS,
    gainDb: -20.6,
    duck: [4, 0.14],
    voices: 2,
    pitchJitter: 0,
    priority: 4,
  },
  /** The rail let go: the ride's payoff, as big as the ride was long (`playContourRelease`). */
  'contour-release': {
    ...base,
    asset: 'contour-release',
    gainDb: -13.7,
    duck: [6, 0.3],
    voices: 2,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 4,
  },
  /** The rail lost, not let go: a snapped cable over the held chord falling away. */
  'contour-break': {
    ...base,
    asset: 'contour-break',
    gainDb: -17,
    duck: [3, 0.16],
    voices: 1,
    pitchJitter: 0,
    priority: 4,
  },
  'contour-flick': { ...base, asset: 'contour-flick', gainDb: -16.5, voices: 2, priority: 4 },
  'contour-blocked': {
    ...base,
    asset: 'contour-blocked',
    gainDb: -18.5,
    voices: 2,
    pitchJitter: 0,
    priority: 3,
  },
  /** The hull thrown into a new hard bank at speed: air folding over it, panned toward the turn, and always under the pilot's own hits. */
  'bank-whoosh': {
    ...base,
    bus: 'air',
    asset: 'bank-whoosh',
    gainDb: -18.5,
    voices: 1,
    pitchJitter: 4,
    gainJitterDb: 2,
    minIntervalMs: 5000,
    priority: 1,
  },
  /** The engine catching as the brake lets go, in the hull's own voice; the score's low end makes a moment's room for it. */
  'thrust-on': {
    ...base,
    bus: 'air',
    asset: kitThrust,
    gainDb: -18,
    dipLows: [3, 0.2],
    voices: 2,
    pitchJitter: 0.8,
    gainJitterDb: 1,
    minIntervalMs: 160,
    priority: 2,
  },
  /** The throttle shut, a step under its catching. */
  'thrust-off': {
    ...base,
    bus: 'air',
    asset: kitThrustCut,
    gainDb: -21,
    voices: 2,
    pitchJitter: 0.8,
    gainJitterDb: 1,
    minIntervalMs: 160,
    priority: 1,
  },
  /** A rock skimming past the hull at speed: air, panned toward the rock, a little louder the faster the pass, and under the pilot's own hits. */
  'pass-by': {
    ...base,
    bus: 'air',
    layers: [{ asset: 'pass-by', gainDb: 0, sizePitch: [6, -7] }],
    gainDb: -18,
    voices: 2,
    pitchJitter: 2.5,
    gainJitterDb: 2,
    minIntervalMs: 1800,
    priority: 1,
  },
  boost: { ...base, asset: 'boost', gainDb: -15, voices: 3, priority: 5 },
  scan: { ...base, asset: 'scan', gainDb: -14, voices: 2, pitchJitter: 0, priority: 4 },
  /**
   * One pip of the collision warning, from the side the danger comes from. The HUD plays it
   * again and again as the blow nears, each sooner and higher than the last
   * (`ThreatWarning`), so a pilot hears how long is left without looking.
   */
  'threat-tone': {
    ...base,
    bus: 'focus',
    asset: 'threat-tone',
    gainDb: -17.5,
    voices: 2,
    pitchJitter: 0,
    gainJitterDb: 0,
    minIntervalMs: 60,
    reach: 2,
    priority: 8,
  },
  /** A meteor called on the pilot went by: the held breath let go. */
  'threat-clear': {
    ...base,
    bus: 'ui',
    layers: [
      { asset: 'contour-flick', gainDb: 0 },
      { asset: 'ui-confirm', gainDb: -6, delayMs: 40 },
    ],
    gainDb: -15,
    voices: 1,
    pitchJitter: 0.2,
    gainJitterDb: 0,
    minIntervalMs: 300,
    priority: 5,
  },
  /** A meteor bursting on a hull: the blast over a cracked plate, heard across the screen. */
  'meteor-burst': {
    ...base,
    ...rung('break'),
    layers: [
      { asset: 'boom', gainDb: 3 },
      { asset: 'impact-crack', gainDb: 4 },
      { asset: 'body-rubble', gainDb: 2, sizePitch: [-4, -4] },
      { asset: 'debris-rubble', gainDb: -4, delayMs: 60 },
    ],
    gainDb: -24.5,
    voices: 2,
    pitchJitter: 1,
    minIntervalMs: 60,
  },
  'connection-lost': {
    ...base,
    asset: 'warning',
    gainDb: -13,
    voices: 1,
    pitchJitter: 0,
    priority: 9,
  },
  /** Pointer or focus arriving on a menu control. */
  'ui-hover': {
    ...base,
    bus: 'ui',
    asset: 'ui-hover',
    gainDb: -19,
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
    gainDb: -13,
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
    gainDb: -17,
    voices: 2,
    pitchJitter: 0,
    priority: 2,
  },
  'select-hauler': {
    ...base,
    bus: 'ui',
    asset: 'select-hauler',
    gainDb: -16,
    voices: 2,
    pitchJitter: 0,
    priority: 2,
  },
  /**
   * Enter Universe: spool, a held breath, the ignition hit on the launch's flash, and the ship
   * tearing away.
   */
  'launch-ignition': {
    ...base,
    bus: 'focus',
    asset: 'launch-ignition',
    gainDb: -8,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 9,
  },
  /** The launch sets the ship down in play as the HUD arrives, and the whole band comes in. */
  'launch-landing': {
    ...base,
    bus: 'focus',
    asset: 'launch-landing',
    gainDb: -4,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 9,
  },
  /**
   * The HUD's credits counter taking a furnace's payout as its flying figure lands: a small confirm
   * under the reward chord and the delivery stinger, which own the moment. Interface sounds never
   * reach a break's level.
   */
  'hud-credit': {
    ...base,
    bus: 'ui',
    layers: [
      { asset: 'ui-confirm', gainDb: 0 },
      { asset: 'reward-glitter', gainDb: -4, delayMs: 20 },
    ],
    gainDb: -12.5,
    voices: 2,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 5,
  },
  /** The payout's figure counting itself out at the furnace: a coin for every step, climbing the score's chord with the number. */
  'payout-count': {
    ...base,
    bus: 'ui',
    asset: 'count-tick',
    gainDb: -12,
    voices: 4,
    pitchJitter: 0,
    gainJitterDb: 0.5,
    priority: 5,
  },
  /** The figure standing at its full amount: struck like a coin, heavier for a richer haul (`intensity`). */
  'payout-stamp': {
    ...base,
    bus: 'ui',
    layers: [
      { asset: 'payout-stamp', gainDb: 0 },
      { asset: 'impact-sub', gainDb: -10, minIntensity: 0.8 },
    ],
    gainDb: -13.5,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 7,
  },
  /** The figure on its way to the counter: a climb that ends as it lands. */
  'payout-flight': {
    ...base,
    bus: 'ui',
    asset: 'payout-flight',
    gainDb: -12.5,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 5,
  },
  /** The counter rolling up to its new balance: quick ticks climbing in pitch (`semitones`). */
  'hud-count': {
    ...base,
    bus: 'ui',
    asset: 'ui-tick',
    gainDb: -12,
    voices: 3,
    pitchJitter: 0,
    gainJitterDb: 0,
    minIntervalMs: 45,
    priority: 3,
  },
  /** A mote of ore landing in the hold bar, or points earned in the field landing in the counter. */
  'hud-ore': {
    ...base,
    bus: 'ui',
    asset: 'ui-tick',
    gainDb: -14,
    voices: 2,
    pitchJitter: 0.4,
    minIntervalMs: 110,
    priority: 3,
  },
  /** Another rock broken before the last one went cold: the same bell, a step higher each time. */
  'hud-chain': {
    ...base,
    bus: 'ui',
    asset: 'ui-confirm',
    gainDb: -13,
    voices: 2,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 4,
  },
  /** The build order filling because a crewmate delivered. */
  'hud-crew-credit': {
    ...base,
    bus: 'ui',
    layers: [
      { asset: 'ui-confirm', gainDb: -4 },
      { asset: 'reward-glitter', gainDb: -8, delayMs: 20 },
    ],
    gainDb: -13,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    minIntervalMs: 400,
    priority: 4,
  },
  /** The hull alarm repeating while the hull stays critical, so the danger never goes quiet. */
  'hud-hull-critical': {
    ...base,
    bus: 'focus',
    asset: 'hull-alarm',
    gainDb: -18,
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
    gainDb: -10,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    minIntervalMs: 800,
    priority: 7,
  },
  /** A hangar module slot chosen, from its list row or by clicking the part on the stage. */
  'hangar-select': {
    ...base,
    bus: 'ui',
    asset: 'ui-confirm',
    gainDb: -12,
    voices: 2,
    pitchJitter: 0.1,
    gainJitterDb: 0,
    minIntervalMs: 60,
    priority: 2,
  },
  /** The hangar opening the hull: modules fly out on a rush of air. */
  'hangar-explode': {
    ...base,
    bus: 'ui',
    asset: 'hangar-whoosh',
    gainDb: -11,
    voices: 1,
    pitchJitter: 0.4,
    priority: 2,
    duck: [6, 0.45],
  },
  /** One mount letting go, staggered with the explode. */
  'hangar-unlatch': {
    ...base,
    bus: 'ui',
    asset: 'hangar-unlatch',
    gainDb: -14,
    voices: 4,
    pitchJitter: 0.8,
    gainJitterDb: 1.5,
    minIntervalMs: 20,
    priority: 2,
    duck: [4, 0.15],
  },
  /**
   * Reassembly: the servo pulls the modules home. It starts before they touch, so the room is
   * already hushed when `hangar-lock` lands.
   */
  'hangar-seat': {
    ...base,
    bus: 'ui',
    asset: 'hangar-seat',
    gainDb: -12.5,
    voices: 1,
    pitchJitter: 0.3,
    priority: 4,
    duck: [20, 0.95],
  },
  /** The last module home: one heavy blow of metal with a long tail, the loudest beat in the hangar. */
  'hangar-lock': {
    ...base,
    bus: 'ui',
    layers: [
      { asset: 'hangar-mass', gainDb: 3 },
      { asset: 'body-metal', gainDb: -1, sizePitch: [-9, -9] },
      { asset: 'hull-plate', gainDb: -3, sizePitch: [-7, -7] },
      { asset: 'impact-sub', gainDb: 0 },
      { asset: 'smash-roll', gainDb: -7, delayMs: 15, sizePitch: [-3, -3] },
      { asset: 'debris-metal', gainDb: -13, delayMs: 70, sizePitch: [-4, -4] },
    ],
    gainDb: -20.6,
    voices: 1,
    pitchJitter: 0,
    gainJitterDb: 0,
    priority: 8,
    duck: [14, 0.5],
  },
  /** One module pulled home on its mount: the same metal, a step down from the whole ship closing. */
  'hangar-dock': {
    ...base,
    bus: 'ui',
    layers: [
      { asset: 'body-metal', gainDb: 0, sizePitch: [-3, -3] },
      { asset: 'hull-plate', gainDb: -3, sizePitch: [-1, -1] },
      { asset: 'impact-sub', gainDb: -5, sizePitch: [4, 4] },
      { asset: 'debris-metal', gainDb: -12, delayMs: 70 },
    ],
    gainDb: -18,
    voices: 1,
    pitchJitter: 0.4,
    gainJitterDb: 0,
    priority: 6,
    duck: [8, 0.3],
  },
  /** The bay doors parting as the hangar opens. */
  'hangar-door': {
    ...base,
    bus: 'ui',
    layers: [
      { asset: 'hangar-whoosh', gainDb: 0, sizePitch: [-6, -6] },
      { asset: 'hangar-unlatch', gainDb: -4, sizePitch: [-5, -5] },
    ],
    gainDb: -12.5,
    voices: 1,
    pitchJitter: 0,
    priority: 3,
  },
  /** The refitted engines lighting as the blow rings off. */
  'hangar-ignite': {
    ...base,
    bus: 'ui',
    asset: 'thrust-hauler',
    gainDb: -14,
    voices: 1,
    pitchJitter: 0.5,
    priority: 3,
  },
  /** An inventory item chosen: what it is made of, no louder than a tick. */
  'item-foil': { ...itemCue, asset: 'item-foil' },
  'item-metal': { ...itemCue, asset: 'item-metal' },
  'item-ore': { ...itemCue, asset: 'item-ore' },
  /** A module swapped in on the mount. */
  'hangar-swap': {
    ...base,
    bus: 'ui',
    asset: 'hangar-swap',
    gainDb: -10.5,
    voices: 1,
    pitchJitter: 0,
    priority: 5,
    duck: [7, 0.4],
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
    gainDb: -19,
    voices: 3,
    pitchJitter: 1.5,
    minIntervalMs: 90,
    priority: 3,
  },
  /** Loose rocks clattering into each other near the pilot; it never moves the score. */
  'rock-knock': {
    ...base,
    layers: [
      { asset: mineral('body'), gainDb: 0, sizePitch: [2, -4] },
      { asset: 'impact-crack', gainDb: -7, minIntensity: 0.3 },
    ],
    gainDb: -21,
    voices: 2,
    pitchJitter: 2,
    gainJitterDb: 2.5,
    minIntervalMs: 1200,
    priority: 1,
  },
} as const satisfies Record<string, CueSpec>;

export type CueId = keyof typeof CUES;
