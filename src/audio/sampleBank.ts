/**
 * Fetches and decodes the rendered audio files for the running context.
 *
 * Decoders differ in how much of an MP3's encoder delay they keep, and the
 * encoder smears a faint echo of a hard attack up to 20 ms ahead of it, so a
 * one-shot remembers where its attack really is and plays from there: a laser
 * speaks on the frame it is fired on every browser, and the layers of a break
 * land on one sample. Loops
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

/** The stretch of a decoded file the attack is looked for in: more than any decoder's delay. */
const ONSET_WINDOW_SECONDS = 0.08;
/** The attack is where the sound first reaches this share of that stretch's loudest sample: over any pre-echo. */
const ONSET_SHARE = 0.2;
/** Start this far ahead of it, so its own first edge is kept. */
const ONSET_LEAD_SECONDS = 0.001;

let owner: BaseAudioContext | undefined;
const pending = new Map<AssetId, Promise<DecodedAsset | null>>();
const ready = new Map<AssetId, DecodedAsset>();
/** Files asked for before there was a context to decode them in, by URL. Decoding one takes it. */
const downloads = new Map<string, Promise<ArrayBuffer>>();

function onsetSeconds(buffer: AudioBuffer): number {
  const window = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
    buffer.getChannelData(channel).subarray(0, buffer.sampleRate * ONSET_WINDOW_SECONDS)
  );
  const loudest = Math.max(
    ...window.map((data) => data.reduce((top, v) => Math.max(top, Math.abs(v)), 0))
  );
  const attack = Math.min(
    ...window
      .map((data) => data.findIndex((v) => Math.abs(v) >= loudest * ONSET_SHARE))
      .filter((at) => at >= 0)
  );
  return Math.max(0, attack / buffer.sampleRate - ONSET_LEAD_SECONDS);
}

async function download(url: string, init?: RequestInit): Promise<ArrayBuffer> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  return response.arrayBuffer();
}

/** Fetch an asset's files ahead of any context, at low priority, for `requestAsset` to decode. */
export function downloadAsset(id: AssetId): void {
  for (let variant = 1; variant <= variantCount(id); variant++) {
    const url = assetUrl(id, variant);
    const file = download(url, { priority: 'low' });
    downloads.set(url, file);
    // `decode` asks again for one that failed, and reports it if it fails twice.
    file.catch(() => undefined);
  }
}

async function decode(context: BaseAudioContext, url: string): Promise<AudioBuffer> {
  const file = downloads.get(url);
  downloads.delete(url);
  return context.decodeAudioData(await (file?.catch(() => download(url)) ?? download(url)));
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
    if (pending.has(id)) {
      ready.set(id, decoded);
    }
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

/** Let a large asset go once it is no longer near use; asking for it again loads it afresh. */
export function releaseAsset(id: AssetId): void {
  pending.delete(id);
  ready.delete(id);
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
