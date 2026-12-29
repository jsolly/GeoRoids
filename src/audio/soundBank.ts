/**
 * Every shipped audio file, owned in one place.
 *
 * `scripts/sounds/generate.ts` renders exactly these assets (and fails when a
 * recipe is missing), the runtime loads them from these URLs, and the static
 * asset inventory follows this list. Loops are stored with a periodic pad on
 * both sides of the loop so any decoder delay stays inside seamless audio.
 */

/** Seconds of wrapped loop audio stored before and after every loop. */
export const LOOP_PAD_SECONDS = 0.3;

export const SCORE_BPM = 120;
const SCORE_BARS = 16;
export const TITLE_BPM = 100;
export const TITLE_BARS = 32;

/**
 * The score's harmony, one chord per two bars. Chord-aware stingers ship one
 * variant per entry of `SCORE_CHORD_SET` (in that order), and the runtime
 * picks the variant for the chord sounding when the stinger lands, so an
 * accent always sits inside the harmony under it.
 */
export const SCORE_CHORD_SET = ['Am', 'F', 'C', 'G', 'Dm'] as const;
export type ScoreChord = (typeof SCORE_CHORD_SET)[number];
export const SCORE_PROGRESSION: readonly ScoreChord[] = ['Am', 'F', 'C', 'G', 'Am', 'F', 'Dm', 'G'];
export const SCORE_BARS_PER_CHORD = 2;
/** Seconds of swell before the Enter Universe stinger lands on its downbeat. */
export const LAUNCH_SWELL_SECONDS = 0.9;
/** Seconds the pad holds the ship after the ignition while its engines swell, before it tears away. */
export const LAUNCH_HOLD_SECONDS = 0.45;
/** The breath held before it lands: the spool and the riser cut out, so the ignition hits silence. */
export const LAUNCH_HUSH_SECONDS = 0.14;

/** Seconds after a ship is picked that its pad swings in and stops: the stage's bump, the sound's thump. */
export const PAD_STOP_SECONDS = 0.48;

const barSeconds = (bpm: number): number => (4 * 60) / bpm;
export const SCORE_BAR_SECONDS = barSeconds(SCORE_BPM);
export const SCORE_LOOP_SECONDS = SCORE_BAR_SECONDS * SCORE_BARS;
const TITLE_LOOP_SECONDS = barSeconds(TITLE_BPM) * TITLE_BARS;

type AssetSpec =
  | { kind: 'oneShot'; variants: number }
  | { kind: 'loop'; seconds: number }
  | { kind: 'stinger'; variants: number };

export const SFX_ASSETS = {
  'laser-scout': { kind: 'oneShot', variants: 4 },
  'laser-hauler': { kind: 'oneShot', variants: 4 },
  'hit-ice': { kind: 'oneShot', variants: 4 },
  'hit-metal': { kind: 'oneShot', variants: 4 },
  'hit-rubble': { kind: 'oneShot', variants: 4 },
  'hit-crystal': { kind: 'oneShot', variants: 4 },
  // Impact layers, assembled per event by `cues.ts`.
  'impact-crack': { kind: 'oneShot', variants: 6 },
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
  boom: { kind: 'oneShot', variants: 3 },
  // Only a towed rock's smash plays the drop.
  'smash-drop': { kind: 'oneShot', variants: 3 },
  'chip-knock': { kind: 'oneShot', variants: 4 },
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
  'loot-pickup': { kind: 'oneShot', variants: 1 },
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
  'thrust-burst': { kind: 'oneShot', variants: 3 },
  boost: { kind: 'oneShot', variants: 2 },
  scan: { kind: 'oneShot', variants: 1 },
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
  // Five stems of one arrangement, played as the score's three sections (`scoreState.ts`).
  'score-cruise': { kind: 'loop', seconds: SCORE_LOOP_SECONDS },
  'score-pulse': { kind: 'loop', seconds: SCORE_LOOP_SECONDS },
  'score-flow': { kind: 'loop', seconds: SCORE_LOOP_SECONDS },
  'score-work': { kind: 'loop', seconds: SCORE_LOOP_SECONDS },
  'score-peak': { kind: 'loop', seconds: SCORE_LOOP_SECONDS },
  // The beat of drums that leads the band back in after it drops out.
  'score-fill': { kind: 'stinger', variants: 1 },
  // The crash and slam a peak comes in on when nothing led it.
  'score-slam': { kind: 'stinger', variants: 1 },
  'stinger-launch': { kind: 'stinger', variants: 1 },
  'stinger-break': { kind: 'stinger', variants: SCORE_CHORD_SET.length },
  'stinger-delivery': { kind: 'stinger', variants: SCORE_CHORD_SET.length },
  'stinger-smash': { kind: 'stinger', variants: SCORE_CHORD_SET.length },
  'stinger-milestone': { kind: 'stinger', variants: 1 },
  'stinger-hurt': { kind: 'stinger', variants: SCORE_CHORD_SET.length },
  'stinger-death': { kind: 'stinger', variants: 1 },
  'stinger-discovery': { kind: 'stinger', variants: SCORE_CHORD_SET.length },
  'stinger-build': { kind: 'stinger', variants: 1 },
} as const satisfies Record<string, AssetSpec>;

/** The score's stems, in the order they stack. */
export const SCORE_STEMS = [
  'score-cruise',
  'score-pulse',
  'score-flow',
  'score-work',
  'score-peak',
] as const;
export type ScoreStemId = (typeof SCORE_STEMS)[number];

export type SfxAssetId = keyof typeof SFX_ASSETS;
export type MusicAssetId = keyof typeof MUSIC_ASSETS;
export type AssetId = SfxAssetId | MusicAssetId;

const ALL_ASSETS: Record<AssetId, AssetSpec> = { ...SFX_ASSETS, ...MUSIC_ASSETS };

function groupOf(id: AssetId): 'sfx' | 'music' {
  return id in MUSIC_ASSETS ? 'music' : 'sfx';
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
