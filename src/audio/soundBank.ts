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

export const SCORE_BPM = 100;
const SCORE_BARS = 16;
export const TITLE_BPM = 84;
export const TITLE_BARS = 16;

const barSeconds = (bpm: number): number => (4 * 60) / bpm;
export const SCORE_LOOP_SECONDS = barSeconds(SCORE_BPM) * SCORE_BARS;
const TITLE_LOOP_SECONDS = barSeconds(TITLE_BPM) * TITLE_BARS;

type AssetSpec =
  | { kind: 'oneShot'; variants: number }
  | { kind: 'loop'; seconds: number }
  | { kind: 'stinger' };

export const SFX_ASSETS = {
  'laser-scout': { kind: 'oneShot', variants: 4 },
  'laser-hauler': { kind: 'oneShot', variants: 4 },
  'hit-ice': { kind: 'oneShot', variants: 3 },
  'hit-metal': { kind: 'oneShot', variants: 3 },
  'hit-rubble': { kind: 'oneShot', variants: 3 },
  'hit-crystal': { kind: 'oneShot', variants: 3 },
  'break-ice': { kind: 'oneShot', variants: 2 },
  'break-metal': { kind: 'oneShot', variants: 2 },
  'break-rubble': { kind: 'oneShot', variants: 2 },
  'break-crystal': { kind: 'oneShot', variants: 2 },
  'explosion-big': { kind: 'oneShot', variants: 3 },
  smash: { kind: 'oneShot', variants: 2 },
  'ship-explode': { kind: 'oneShot', variants: 2 },
  'hull-hit': { kind: 'oneShot', variants: 3 },
  respawn: { kind: 'oneShot', variants: 1 },
  'tow-launch': { kind: 'oneShot', variants: 2 },
  'tow-latch': { kind: 'oneShot', variants: 2 },
  'tow-release': { kind: 'oneShot', variants: 1 },
  'tow-snap': { kind: 'oneShot', variants: 1 },
  'furnace-swallow': { kind: 'oneShot', variants: 2 },
  'furnace-reward': { kind: 'oneShot', variants: 1 },
  'loot-pickup': { kind: 'oneShot', variants: 1 },
  'tap-eject': { kind: 'oneShot', variants: 1 },
  'loot-break': { kind: 'oneShot', variants: 2 },
  'satellite-collect': { kind: 'oneShot', variants: 1 },
  'satellite-equip': { kind: 'oneShot', variants: 1 },
  'satellite-break': { kind: 'oneShot', variants: 1 },
  'contour-lock': { kind: 'oneShot', variants: 1 },
  'contour-release': { kind: 'oneShot', variants: 1 },
  'contour-flick': { kind: 'oneShot', variants: 1 },
  'contour-blocked': { kind: 'oneShot', variants: 1 },
  boost: { kind: 'oneShot', variants: 2 },
  scan: { kind: 'oneShot', variants: 1 },
  'ui-tick': { kind: 'oneShot', variants: 2 },
  'ui-select': { kind: 'oneShot', variants: 1 },
  'ui-confirm': { kind: 'oneShot', variants: 1 },
  warning: { kind: 'oneShot', variants: 1 },
  'trap-warning': { kind: 'oneShot', variants: 1 },
  'engine-scout': { kind: 'loop', seconds: 2 },
  'engine-hauler': { kind: 'loop', seconds: 2 },
  'tow-strain': { kind: 'loop', seconds: 2 },
} as const satisfies Record<string, AssetSpec>;

export const MUSIC_ASSETS = {
  title: { kind: 'loop', seconds: TITLE_LOOP_SECONDS },
  'score-cruise': { kind: 'loop', seconds: SCORE_LOOP_SECONDS },
  'score-work': { kind: 'loop', seconds: SCORE_LOOP_SECONDS },
  'score-threat': { kind: 'loop', seconds: SCORE_LOOP_SECONDS },
  'stinger-delivery': { kind: 'stinger' },
  'stinger-milestone': { kind: 'stinger' },
  'stinger-death': { kind: 'stinger' },
  'stinger-discovery': { kind: 'stinger' },
  'stinger-build': { kind: 'stinger' },
} as const satisfies Record<string, AssetSpec>;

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
  return spec.kind === 'oneShot' ? spec.variants : 1;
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
