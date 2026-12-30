/**
 * Every shipped audio file, owned in one place.
 *
 * `scripts/sounds/generate.ts` renders exactly these assets (and fails when a
 * recipe is missing), the runtime loads them from these URLs, and the static
 * asset inventory follows this list. Loops are stored with a periodic pad on
 * both sides of the loop so any decoder delay stays inside seamless audio.
 */

import {
  SCORE_CHORDS,
  SCORE_FILLS,
  SCORE_LAYERS,
  SCORE_SECTIONS,
  type ScoreLayer,
  type ScoreSection,
  STINGER_CHORDS,
} from './scoreSheet';

/** Seconds of wrapped loop audio stored before and after every loop. */
export const LOOP_PAD_SECONDS = 0.3;

export const TITLE_BPM = 100;
export const TITLE_BARS = 32;

/** Seconds of swell before the Enter Universe stinger lands on its downbeat. */
export const LAUNCH_SWELL_SECONDS = 1.2;
/** Seconds the pad holds the ship after the ignition while its engines swell, before it tears away. */
export const LAUNCH_HOLD_SECONDS = 0.45;
/**
 * The dark before it lands: the spool and the riser cut out this long before the ignition, and only the
 * coals catching in the bells are heard until it hits.
 */
export const LAUNCH_HUSH_SECONDS = 0.38;
/** Seconds after the ignition that the ship is in the clouds: from the first bank to the landing. */
export const LAUNCH_CLOUD_SECONDS = [1.1, 3] as const;

/** Seconds after a ship is picked that its pad swings in and stops: the stage's bump, the sound's thump. */
export const PAD_STOP_SECONDS = 0.48;

const barSeconds = (bpm: number): number => (4 * 60) / bpm;
const TITLE_LOOP_SECONDS = barSeconds(TITLE_BPM) * TITLE_BARS;

type AssetSpec =
  | { kind: 'oneShot'; variants: number }
  | { kind: 'loop'; seconds: number }
  | { kind: 'stinger'; variants: number }
  /** One layer of a section of the score: a variant per phrase, decoded one by one (`scoreShelf.ts`). */
  | { kind: 'phrase'; variants: number };

export const SFX_ASSETS = {
  'laser-scout': { kind: 'oneShot', variants: 4 },
  'laser-hauler': { kind: 'oneShot', variants: 4 },
  'hit-ice': { kind: 'oneShot', variants: 4 },
  'hit-metal': { kind: 'oneShot', variants: 4 },
  'hit-rubble': { kind: 'oneShot', variants: 4 },
  'hit-crystal': { kind: 'oneShot', variants: 4 },
  // Impact layers, assembled per event by `cues.ts`.
  'impact-crack': { kind: 'oneShot', variants: 6 },
  'impact-front': { kind: 'oneShot', variants: 4 },
  'impact-sub': { kind: 'oneShot', variants: 4 },
  'body-ice': { kind: 'oneShot', variants: 4 },
  'body-metal': { kind: 'oneShot', variants: 4 },
  'body-rubble': { kind: 'oneShot', variants: 4 },
  'body-crystal': { kind: 'oneShot', variants: 4 },
  'debris-ice': { kind: 'oneShot', variants: 4 },
  'debris-metal': { kind: 'oneShot', variants: 4 },
  'debris-rubble': { kind: 'oneShot', variants: 4 },
  'debris-crystal': { kind: 'oneShot', variants: 4 },
  'burst-ice': { kind: 'oneShot', variants: 4 },
  'burst-metal': { kind: 'oneShot', variants: 4 },
  'burst-rubble': { kind: 'oneShot', variants: 4 },
  'burst-crystal': { kind: 'oneShot', variants: 4 },
  // Only a rock coming apart plays these: its drop, and its pieces coming down.
  'break-boom': { kind: 'oneShot', variants: 4 },
  'collapse-ice': { kind: 'oneShot', variants: 3 },
  'collapse-metal': { kind: 'oneShot', variants: 3 },
  'collapse-rubble': { kind: 'oneShot', variants: 3 },
  'collapse-crystal': { kind: 'oneShot', variants: 3 },
  'shatter-ice': { kind: 'oneShot', variants: 3 },
  'shatter-metal': { kind: 'oneShot', variants: 3 },
  'shatter-rubble': { kind: 'oneShot', variants: 3 },
  'shatter-crystal': { kind: 'oneShot', variants: 3 },
  boom: { kind: 'oneShot', variants: 3 },
  // Only a towed rock's smash plays the drop.
  'smash-drop': { kind: 'oneShot', variants: 3 },
  'chip-knock': { kind: 'oneShot', variants: 4 },
  'chip-thump': { kind: 'oneShot', variants: 4 },
  'hull-shard': { kind: 'oneShot', variants: 3 },
  'hull-hit': { kind: 'oneShot', variants: 3 },
  'ship-collapse': { kind: 'oneShot', variants: 2 },
  'smash-roll': { kind: 'oneShot', variants: 3 },
  'hull-plate': { kind: 'oneShot', variants: 4 },
  'cargo-spill': { kind: 'oneShot', variants: 3 },
  'hull-groan': { kind: 'oneShot', variants: 3 },
  'hull-alarm': { kind: 'oneShot', variants: 1 },
  'rock-stress': { kind: 'oneShot', variants: 6 },
  respawn: { kind: 'oneShot', variants: 1 },
  'tow-launch': { kind: 'oneShot', variants: 2 },
  'tow-latch': { kind: 'oneShot', variants: 2 },
  'tow-release': { kind: 'oneShot', variants: 1 },
  'tow-creak': { kind: 'oneShot', variants: 8 },
  'tow-twang': { kind: 'oneShot', variants: 4 },
  'tow-snap': { kind: 'oneShot', variants: 3 },
  'furnace-swallow': { kind: 'oneShot', variants: 2 },
  'furnace-reward': { kind: 'oneShot', variants: 1 },
  'reward-glitter': { kind: 'oneShot', variants: 2 },
  'loot-pickup': { kind: 'oneShot', variants: 6 },
  'tap-eject': { kind: 'oneShot', variants: 1 },
  'loot-break': { kind: 'oneShot', variants: 4 },
  'satellite-collect': { kind: 'oneShot', variants: 1 },
  'satellite-equip': { kind: 'oneShot', variants: 1 },
  'satellite-break': { kind: 'oneShot', variants: 1 },
  'contour-lock': { kind: 'oneShot', variants: 1 },
  'contour-release': { kind: 'oneShot', variants: 1 },
  'contour-break': { kind: 'oneShot', variants: 1 },
  'contour-flick': { kind: 'oneShot', variants: 1 },
  'contour-blocked': { kind: 'oneShot', variants: 1 },
  'pass-by': { kind: 'oneShot', variants: 6 },
  'bank-whoosh': { kind: 'oneShot', variants: 4 },
  'thrust-scout': { kind: 'oneShot', variants: 3 },
  'thrust-hauler': { kind: 'oneShot', variants: 3 },
  'thrust-cut-scout': { kind: 'oneShot', variants: 2 },
  'thrust-cut-hauler': { kind: 'oneShot', variants: 2 },
  boost: { kind: 'oneShot', variants: 2 },
  scan: { kind: 'oneShot', variants: 1 },
  'count-tick': { kind: 'oneShot', variants: 2 },
  'payout-stamp': { kind: 'oneShot', variants: 2 },
  'payout-flight': { kind: 'oneShot', variants: 1 },
  'ui-tick': { kind: 'oneShot', variants: 2 },
  'ui-hover': { kind: 'oneShot', variants: 3 },
  'ui-confirm': { kind: 'oneShot', variants: 1 },
  'select-scout': { kind: 'oneShot', variants: 1 },
  'select-hauler': { kind: 'oneShot', variants: 1 },
  'launch-ignition': { kind: 'oneShot', variants: 1 },
  'launch-landing': { kind: 'oneShot', variants: 1 },
  warning: { kind: 'oneShot', variants: 1 },
  'threat-tone': { kind: 'oneShot', variants: 1 },
  'engine-scout': { kind: 'loop', seconds: 2 },
  'engine-hauler': { kind: 'loop', seconds: 2 },
  'engine-heft': { kind: 'loop', seconds: 2 },
  'tow-strain': { kind: 'loop', seconds: 4 },
  'tow-drag': { kind: 'loop', seconds: 4 },
  'rock-scrape': { kind: 'loop', seconds: 2 },
  'rock-groan': { kind: 'loop', seconds: 4 },
  'tow-riser': { kind: 'loop', seconds: 4 },
  'furnace-roar': { kind: 'loop', seconds: 2 },
  'flight-air': { kind: 'loop', seconds: 2 },
  'contour-hum': { kind: 'loop', seconds: 2 },
  // The hangar refit: explode, unlatch, reassemble, a module swapped in, a ship's weight on the
  // deck, what an inventory item is made of, and the bay's room tone.
  'hangar-whoosh': { kind: 'oneShot', variants: 2 },
  'hangar-unlatch': { kind: 'oneShot', variants: 3 },
  'hangar-seat': { kind: 'oneShot', variants: 2 },
  'hangar-swap': { kind: 'oneShot', variants: 1 },
  'hangar-mass': { kind: 'oneShot', variants: 2 },
  'item-foil': { kind: 'oneShot', variants: 3 },
  'item-metal': { kind: 'oneShot', variants: 3 },
  'item-ore': { kind: 'oneShot', variants: 3 },
  'hangar-hum': { kind: 'loop', seconds: 4 },
} as const satisfies Record<string, AssetSpec>;

export const MUSIC_ASSETS = {
  title: { kind: 'loop', seconds: TITLE_LOOP_SECONDS },
  // The hit the first tap on the title plays, under the theme's own first bar.
  'title-hit': { kind: 'stinger', variants: 1 },
  // A beat of drums that ends on a crash: between phrases, and to lead the band back in after it drops out.
  'score-fill': { kind: 'stinger', variants: SCORE_FILLS },
  // The crash and slam danger comes in on.
  'score-slam': { kind: 'stinger', variants: 1 },
  'stinger-launch': { kind: 'stinger', variants: 1 },
  'stinger-break': { kind: 'stinger', variants: STINGER_CHORDS.length },
  'stinger-delivery': { kind: 'stinger', variants: STINGER_CHORDS.length },
  'stinger-smash': { kind: 'stinger', variants: STINGER_CHORDS.length },
  'stinger-milestone': { kind: 'stinger', variants: 1 },
  'stinger-hurt': { kind: 'stinger', variants: STINGER_CHORDS.length },
  'stinger-death': { kind: 'stinger', variants: 1 },
  'stinger-discovery': { kind: 'stinger', variants: STINGER_CHORDS.length },
  'stinger-build': { kind: 'stinger', variants: 1 },
} as const satisfies Record<string, AssetSpec>;

export type SfxAssetId = keyof typeof SFX_ASSETS;
export type MusicAssetId = keyof typeof MUSIC_ASSETS;
export type PhraseAssetId = `score-${ScoreSection}-${ScoreLayer}`;
export type AssetId = SfxAssetId | MusicAssetId | PhraseAssetId;

export function phraseAsset(section: ScoreSection, layer: ScoreLayer): PhraseAssetId {
  return `score-${section}-${layer}`;
}

const PHRASE_ASSETS = Object.fromEntries(
  SCORE_SECTIONS.flatMap((section) =>
    SCORE_LAYERS.map((layer) => [
      phraseAsset(section, layer),
      { kind: 'phrase', variants: SCORE_CHORDS[section].length },
    ])
  )
) as Record<PhraseAssetId, AssetSpec>;

const ALL_ASSETS: Record<AssetId, AssetSpec> = { ...SFX_ASSETS, ...MUSIC_ASSETS, ...PHRASE_ASSETS };

function groupOf(id: AssetId): 'sfx' | 'music' {
  return id in SFX_ASSETS ? 'sfx' : 'music';
}

export function assetSpec(id: AssetId): AssetSpec {
  return ALL_ASSETS[id];
}

export function variantCount(id: AssetId): number {
  const spec = ALL_ASSETS[id];
  return spec.kind === 'loop' ? 1 : spec.variants;
}

/** Root-relative URL of one rendered variant (1-based). */
export function assetUrl(id: AssetId, variant: number): string {
  return `/audio/${groupOf(id)}/${id}-${variant}.mp3`;
}

/** Every shipped file, in a stable order. */
export function allAssetUrls(): string[] {
  return (Object.keys(ALL_ASSETS) as AssetId[]).flatMap((id) =>
    Array.from({ length: variantCount(id) }, (_, index) => assetUrl(id, index + 1))
  );
}
