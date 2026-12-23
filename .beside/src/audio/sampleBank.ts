/**
 * Fetches and decodes the rendered audio files for the running context.
 *
 * Decoders differ in how much of an MP3's encoder delay they keep, so a
 * one-shot remembers where its first audible sample really starts and plays
 * from there: a laser speaks on the frame it is fired on every browser. Loops
 * need no such care: they are stored with wrapped padding on both sides.
 */
import { logger } from '../utils/Logger';
import { type AssetId, assetSpec, assetUrl, LOOP_PAD_SECONDS, variantCount } from './soundBank';

export interface DecodedAsset {
  readonly buffers: readonly AudioBuffer[];
  /** Per variant: offset of the first audible sample, seconds. */
  readonly starts: readonly number[];
  /** Loops only: the seamless window inside the padded file. */
  readonly loop?: { start: number; end: number };
}

/** Anything quieter than this before the onset is decoder delay, not sound. */
const ONSET_THRESHOLD = 0.0015;
/** Never skip more than a few MP3 frames, whatever the decoder did. */
const MAX_ONSET_SKIP_SECONDS = 0.08;

let owner: BaseAudioContext | undefined;
const pending = new Map<AssetId, Promise<DecodedAsset | null>>();
const ready = new Map<AssetId, DecodedAsset>();

function onsetSeconds(buffer: AudioBuffer): number {
  const limit = Math.min(buffer.length, Math.ceil(buffer.sampleRate * MAX_ONSET_SKIP_SECONDS));
  let first = limit;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < first; index++) {
      if (Math.abs(data[index] ?? 0) > ONSET_THRESHOLD) {
        first = index;
        break;
      }
    }
  }
  return first >= limit ? 0 : first / buffer.sampleRate;
}

async function decode(context: BaseAudioContext, url: string): Promise<AudioBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  return context.decodeAudioData(await response.arrayBuffer());
}

async function load(context: BaseAudioContext, id: AssetId): Promise<DecodedAsset | null> {
  const spec = assetSpec(id);
  try {
    const buffers = await Promise.all(
      Array.from({ length: variantCount(id) }, (_, index) =>
        decode(context, assetUrl(id, index + 1))
      )
    );
    if (owner !== context) {
      return null;
    }
    const decoded: DecodedAsset =
      spec.kind === 'loop'
        ? {
            buffers,
            starts: buffers.map(() => LOOP_PAD_SECONDS),
            loop: { start: LOOP_PAD_SECONDS, end: LOOP_PAD_SECONDS + spec.seconds },
          }
        : { buffers, starts: buffers.map(onsetSeconds) };
    ready.set(id, decoded);
    return decoded;
  } catch (error: unknown) {
    if (owner === context) {
      logger.error(
        'SOUND',
        'Failed to load sound',
        error instanceof Error ? error : new Error(String(error)),
        {
          asset: id,
        }
      );
    }
    return null;
  }
}

/** Start (or join) loading an asset for this context. Failures are logged once and stay failed. */
export function requestAsset(context: BaseAudioContext, id: AssetId): Promise<DecodedAsset | null> {
  if (owner !== context) {
    resetSampleBank();
    owner = context;
  }
  let request = pending.get(id);
  if (!request) {
    request = load(context, id);
    pending.set(id, request);
  }
  return request;
}

/** A decoded asset, only if it already belongs to this context. Never starts a load. */
export function readyAsset(context: BaseAudioContext, id: AssetId): DecodedAsset | undefined {
  return owner === context ? ready.get(id) : undefined;
}

/** Forget every buffer of a retired context; late decodes are discarded. */
export function resetSampleBank(): void {
  owner = undefined;
  pending.clear();
  ready.clear();
}

export function readSampleBankDiagnostics() {
  return { requested: pending.size, decoded: ready.size };
}
