/**
 * The score's phrases on their way from the server to the speakers.
 *
 * A decoded phrase is about 17 MB, so all twenty would cost a phone 340 MB. The shelf holds only what
 * `music.ts` asks for: the phrase that plays, the one after it and the one danger would open with.
 * What it no longer asks for is dropped at once. The compressed files are kept once fetched (about 12 MB in all),
 * so a section already heard comes back without the network, and with nothing else to do the
 * shelf fetches the rest of them one at a time.
 *
 * With the stingers of flight (about 25 MB) decoded music stays under 80 MB, which review of a
 * change to `music.ts` must keep true: no test counts it.
 */
import { logger } from '../utils/Logger';
import {
  SCORE_CHORDS,
  SCORE_LAYERS,
  SCORE_PHRASE_SECONDS,
  SCORE_SECTIONS,
  type ScoreLayer,
  type ScoreSection,
} from './scoreSheet';
import { assetUrl, phraseAsset } from './soundBank';

export interface PhraseRef {
  section: ScoreSection;
  /** 0-based. */
  phrase: number;
}
export type PhraseBuffers = Record<ScoreLayer, AudioBuffer>;

/** A phrase that failed to load is asked for again no sooner than this, ms. */
const RETRY_MS = SCORE_PHRASE_SECONDS * 1000;

const keyOf = ({ section, phrase }: PhraseRef): string => `${section}-${phrase}`;
const EVERY_PHRASE: readonly PhraseRef[] = SCORE_SECTIONS.flatMap((section) =>
  SCORE_CHORDS[section].map((_, phrase) => ({ section, phrase }))
);

const files = new Map<string, ArrayBuffer[]>();
const failedAt = new Map<string, number>();
let owner: BaseAudioContext | undefined;
let wanted: readonly PhraseRef[] = [];
let quietly = false;
let working = false;
const decoded = new Map<string, PhraseBuffers>();

async function fetchPhrase(ref: PhraseRef): Promise<ArrayBuffer[]> {
  const known = files.get(keyOf(ref));
  if (known) {
    return known;
  }
  const loaded = await Promise.all(
    SCORE_LAYERS.map(async (layer) => {
      const url = assetUrl(phraseAsset(ref.section, layer), ref.phrase + 1);
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      return response.arrayBuffer();
    })
  );
  files.set(keyOf(ref), loaded);
  return loaded;
}

async function decodePhrase(context: BaseAudioContext, ref: PhraseRef): Promise<void> {
  const loaded = await fetchPhrase(ref);
  // One layer after another: the browser hands each back by copying it on the page's own thread, and three
  // at once held a frame of play for 65 to 135 ms.
  const layers: AudioBuffer[] = [];
  for (const bytes of loaded) {
    // Decoding takes its bytes away, so it is given a copy and the file stays on the shelf.
    layers.push(await context.decodeAudioData(bytes.slice(0)));
  }
  const [kit, bed, lift] = layers;
  const stillWanted = wanted.some((other) => keyOf(other) === keyOf(ref));
  if (owner === context && stillWanted && kit && bed && lift) {
    decoded.set(keyOf(ref), { kit, bed, lift });
  }
}

/** The next thing worth doing: a phrase to decode, else a file to have at hand. */
function nextJob(): { ref: PhraseRef; decode: boolean } | null {
  const now = performance.now();
  const open = (ref: PhraseRef): boolean =>
    now - (failedAt.get(keyOf(ref)) ?? Number.NEGATIVE_INFINITY) > RETRY_MS;
  const missing = wanted.find((ref) => !decoded.has(keyOf(ref)) && open(ref));
  if (missing) {
    return { ref: missing, decode: true };
  }
  const later = quietly
    ? EVERY_PHRASE.find((ref) => !files.has(keyOf(ref)) && open(ref))
    : undefined;
  return later ? { ref: later, decode: false } : null;
}

async function work(onDecoded: () => void): Promise<void> {
  if (working) {
    return;
  }
  working = true;
  for (let job = nextJob(); job; job = nextJob()) {
    const context = owner;
    if (!context) {
      break;
    }
    try {
      if (job.decode) {
        await decodePhrase(context, job.ref);
        onDecoded();
      } else {
        await fetchPhrase(job.ref);
      }
      failedAt.delete(keyOf(job.ref));
    } catch (error: unknown) {
      failedAt.set(keyOf(job.ref), performance.now());
      logger.error(
        'SOUND',
        'Failed to load a phrase of the score; the section playing carries on',
        error instanceof Error ? error : new Error(String(error)),
        { phrase: keyOf(job.ref) }
      );
    }
  }
  working = false;
}

/**
 * Hold exactly these phrases, most urgent first, and call `onDecoded` as each arrives. `fetchRest`
 * also has the other files brought in behind them.
 */
export function stockShelf(
  context: BaseAudioContext,
  refs: readonly PhraseRef[],
  fetchRest: boolean,
  onDecoded: () => void
): void {
  if (owner !== context) {
    clearShelf();
    owner = context;
  }
  wanted = refs;
  quietly = fetchRest;
  const keep = new Set(refs.map(keyOf));
  for (const key of decoded.keys()) {
    if (!keep.has(key)) {
      decoded.delete(key);
    }
  }
  void work(onDecoded);
}

export function readyPhrase(ref: PhraseRef): PhraseBuffers | undefined {
  return decoded.get(keyOf(ref));
}

/** Forget every decoded phrase; the files stay. */
export function clearShelf(): void {
  owner = undefined;
  wanted = [];
  quietly = false;
  decoded.clear();
}

/** Decoded phrases, and the megabytes they take. */
export function readShelfDiagnostics(): { phrases: string[]; megabytes: number } {
  const bytes = [...decoded.values()]
    .flatMap((phrase) => Object.values(phrase))
    .reduce((sum, buffer) => sum + buffer.length * buffer.numberOfChannels * 4, 0);
  return { phrases: [...decoded.keys()], megabytes: Math.round(bytes / 1e6) };
}
