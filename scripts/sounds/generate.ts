/**
 * Render every GeoRoids sound and music file, from code and the recorded drum hits in `drums/`.
 *
 *   npm run sounds:generate                 render all assets into public/audio
 *   npm run sounds:generate -- --only laser-scout,title
 *   npm run sounds:generate -- --verify     re-render and fail on any byte change
 *   npm run sounds:generate -- --wav DIR    also write 32-bit float WAVs for listening
 *
 * Synthesis is plain arithmetic with seeded randomness and the encoder is LAME
 * compiled to WebAssembly, so the bytes are identical on every platform.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { createMp3Encoder } from 'wasm-media-encoders';
import {
  SCORE_LAYERS,
  SCORE_LEAD_SECONDS,
  SCORE_SECTIONS,
  type ScoreSection,
} from '../../src/audio/scoreSheet';
import {
  type AssetId,
  assetSpec,
  assetUrl,
  LOOP_PAD_SECONDS,
  MUSIC_ASSETS,
  phraseAsset,
  SFX_ASSETS,
  type SfxAssetId,
  variantCount,
} from '../../src/audio/soundBank';
import {
  type CompressorOptions,
  compress,
  dbToGain,
  filter,
  gainBus,
  limit,
  peakDb,
  SAMPLE_RATE,
  type Stereo,
  samples,
} from './dsp';
import { integratedLufs, momentaryMaxLufs } from './loudness';
import { STINGER_RECIPES, TITLE_RECIPE } from './music';
import { renderSection } from './score';
import { SFX_RECIPES } from './sfx';

/** One-shots are levelled by their loudest 400 ms; the engine mixes them from there. */
const ONE_SHOT_TARGET_LUFS = -15;
const LOOP_TARGET_LUFS = -18;
const SCORE_TARGET_LUFS = -15;
const STINGER_TARGET_LUFS = -13;
const CEILING_DB = -1.2;

const root = join(dirname(new URL(import.meta.url).pathname), '..', '..');

interface Options {
  only: Set<string> | null;
  verify: boolean;
  wavDir: string | null;
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = { only: null, verify: false, wavDir: null };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--verify') {
      options.verify = true;
    } else if (arg === '--only') {
      options.only = new Set((argv[++index] ?? '').split(',').filter(Boolean));
    } else if (arg === '--wav') {
      options.wavDir = argv[++index] ?? null;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

let lastReduction = 0;

/**
 * Clear everything under `floorHz` from a one-shot before it is measured. Sub
 * drops and brown-noise rumbles pile most of their energy down there, where
 * phone and laptop speakers play nothing, K-weighted loudness barely counts
 * it and the master limiter in the game still has to hold it back.
 */
function clearSubsonic(bus: Stereo, floorHz = IMPACT_FLOOR_HZ): Stereo {
  filter(bus.left, 'highpass', floorHz, 0.7, 0, 2);
  filter(bus.right, 'highpass', floorHz, 0.7, 0, 2);
  return bus;
}

/**
 * Who may speak below 100 Hz. The sub is the weight a player feels, so it is
 * kept for the layers that should feel heavy: the boom under every break, a
 * smash's own drop, the push of the pilot's own blow on a rock, a big blast, the hull struck or lost, the furnace
 * swallowing cargo, a tow line taking its load or parting, and a contour rail
 * catching the hull. The material bodies keep their punch above 70 Hz;
 * everything else (a chip's voice and its knock, crack, burst, debris, shots, tow launch,
 * pickups, the interface) is cut at 110 Hz, so a crew's nineteen chips never pile up a
 * sub block that the break then has to climb over.
 */
const IMPACT_FLOOR_HZ = 34;
const BODY_FLOOR_HZ = 70;
const LIGHT_FLOOR_HZ = 110;

function lowEndFloor(
  id: SfxAssetId
): typeof IMPACT_FLOOR_HZ | typeof BODY_FLOOR_HZ | typeof LIGHT_FLOOR_HZ {
  if (id.startsWith('body-')) {
    return BODY_FLOOR_HZ;
  }
  const impacts: readonly SfxAssetId[] = [
    'impact-front',
    'impact-sub',
    'chip-thump',
    'break-boom',
    'boom',
    'smash-drop',
    'smash-roll',
    'hull-hit',
    'hull-plate',
    'cargo-spill',
    'ship-collapse',
    'furnace-swallow',
    'tow-latch',
    'tow-snap',
    'contour-lock',
    'hangar-mass',
  ];
  return impacts.includes(id) ? IMPACT_FLOOR_HZ : LIGHT_FLOOR_HZ;
}

/** Stingers get a gentler glue that keeps their swell but thickens the chord. */
const STINGER_GLUE: CompressorOptions = {
  belowPeakDb: 10,
  ratio: 3,
  attack: 0.01,
  release: 0.2,
  kneeDb: 6,
};

/** Under this a loop only eats headroom: no speaker the game is heard on plays it. */
const LOOP_FLOOR_HZ = 32;

/**
 * Clear a music loop's subsonics. The loop is filtered as the second of two
 * tiled copies, so the filter enters it already settled and the seam stays
 * seamless.
 */
function clearLoopSubsonic(bus: Stereo): Stereo {
  const length = bus.left.length;
  const out: Stereo = { left: new Float32Array(length), right: new Float32Array(length) };
  for (const side of ['left', 'right'] as const) {
    const tiled = new Float32Array(length * 2);
    tiled.set(bus[side], 0);
    tiled.set(bus[side], length);
    filter(tiled, 'highpass', LOOP_FLOOR_HZ, 0.7, 0, 2);
    out[side] = tiled.slice(length);
  }
  return out;
}

/** Normalize, then limit; loops limit three tiled copies so the seam stays periodic. */
function master(bus: Stereo, loudness: number, target: number, loop: boolean): Stereo {
  gainBus(bus, dbToGain(target - loudness));
  lastReduction = Math.max(0, peakDb(bus) - CEILING_DB);
  if (!loop) {
    return limit(bus, CEILING_DB);
  }
  const length = bus.left.length;
  const tiled: Stereo = { left: new Float32Array(length * 3), right: new Float32Array(length * 3) };
  for (let copy = 0; copy < 3; copy++) {
    tiled.left.set(bus.left, copy * length);
    tiled.right.set(bus.right, copy * length);
  }
  limit(tiled, CEILING_DB);
  return {
    left: tiled.left.slice(length, 2 * length),
    right: tiled.right.slice(length, 2 * length),
  };
}

/** [end of loop | loop | start of loop]: any window of the loop's length inside it is seamless. */
function padLoop(bus: Stereo): Stereo {
  const pad = samples(LOOP_PAD_SECONDS);
  const length = bus.left.length;
  const out: Stereo = {
    left: new Float32Array(length + pad * 2),
    right: new Float32Array(length + pad * 2),
  };
  for (let index = 0; index < out.left.length; index++) {
    const source = (index - pad + length) % length;
    out.left[index] = bus.left[source] ?? 0;
    out.right[index] = bus.right[source] ?? 0;
  }
  return out;
}

type Encoding = { channels: 1 | 2; vbrQuality: number };

/** The score's drums are mono, and its pads and rooms forgive a coarser coder than a hit does. */
function encodingOf(id: AssetId): Encoding {
  if (id in SFX_ASSETS) {
    return { channels: 2, vbrQuality: 2 };
  }
  if (assetSpec(id).kind === 'phrase') {
    return { channels: id.endsWith('-kit') ? 1 : 2, vbrQuality: 7 };
  }
  return { channels: 2, vbrQuality: 4 };
}

async function encode(bus: Stereo, { channels, vbrQuality }: Encoding): Promise<Uint8Array> {
  const encoder = await createMp3Encoder();
  encoder.configure({ sampleRate: SAMPLE_RATE, channels, vbrQuality });
  const chunks: Uint8Array[] = [];
  const block = 1152 * 16;
  for (let start = 0; start < bus.left.length; start += block) {
    const left = bus.left.subarray(start, start + block);
    const right = bus.right.subarray(start, start + block);
    chunks.push(encoder.encode(channels === 1 ? [left] : [left, right]).slice());
  }
  chunks.push(encoder.finalize().slice());
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function wav(bus: Stereo): Buffer {
  const frames = bus.left.length;
  const data = Buffer.alloc(frames * 8);
  for (let index = 0; index < frames; index++) {
    data.writeFloatLE(bus.left[index] ?? 0, index * 8);
    data.writeFloatLE(bus.right[index] ?? 0, index * 8 + 4);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 8, 28);
  header.writeUInt16LE(8, 32);
  header.writeUInt16LE(32, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

interface Rendered {
  id: AssetId;
  variant: number;
  bus: Stereo;
}

/**
 * A section's phrases, all with one gain so the composed balance between its phrases
 * and layers survives, each behind its short lead of silence.
 */
function* renderScoreSection(section: ScoreSection): Generator<Rendered> {
  const phrases = renderSection(section);
  const joined = (side: keyof Stereo): Float32Array => {
    const layers = phrases.flatMap((phrase) => SCORE_LAYERS.map((layer) => phrase[layer][side]));
    const length = layers[0]?.length ?? 0;
    const out = new Float32Array(length * phrases.length);
    for (const [index, layer] of layers.entries()) {
      const start = Math.floor(index / SCORE_LAYERS.length) * length;
      for (let k = 0; k < length; k++) {
        out[start + k] = (out[start + k] ?? 0) + (layer[k] ?? 0);
      }
    }
    return out;
  };
  const level = integratedLufs({ left: joined('left'), right: joined('right') });
  const lead = samples(SCORE_LEAD_SECONDS);
  for (const [index, phrase] of phrases.entries()) {
    for (const layer of SCORE_LAYERS) {
      const mastered = master(clearSubsonic(phrase[layer]), level, SCORE_TARGET_LUFS, false);
      const padded: Stereo = {
        left: new Float32Array(mastered.left.length + lead),
        right: new Float32Array(mastered.right.length + lead),
      };
      padded.left.set(mastered.left, lead);
      padded.right.set(mastered.right, lead);
      yield { id: phraseAsset(section, layer), variant: index + 1, bus: padded };
    }
  }
}

function* renderAll(options: Options): Generator<Rendered> {
  const wanted = (id: string) => options.only === null || options.only.has(id);
  for (const id of Object.keys(SFX_ASSETS) as Array<keyof typeof SFX_ASSETS>) {
    if (!wanted(id)) {
      continue;
    }
    const spec = assetSpec(id);
    for (let variant = 1; variant <= variantCount(id); variant++) {
      const loop = spec.kind === 'loop';
      // Loops clear their own lows before the seam is crossfaded.
      // Effects are never compressed: a held-up body or blast turned every break
      // into a one-second plateau. Each keeps the decay it was built with, so the
      // mix hears a spike that is about 10 dB down 200 ms after the hit.
      const raw = loop
        ? SFX_RECIPES[id](variant)
        : clearSubsonic(SFX_RECIPES[id](variant), lowEndFloor(id));
      const level = loop ? integratedLufs(raw) : momentaryMaxLufs(raw);
      const mastered = master(raw, level, loop ? LOOP_TARGET_LUFS : ONE_SHOT_TARGET_LUFS, loop);
      yield { id, variant, bus: loop ? padLoop(mastered) : mastered };
    }
  }
  if (wanted('title')) {
    const raw = clearLoopSubsonic(TITLE_RECIPE());
    yield {
      id: 'title',
      variant: 1,
      bus: padLoop(master(raw, integratedLufs(raw), SCORE_TARGET_LUFS - 1, true)),
    };
  }
  for (const section of SCORE_SECTIONS) {
    if (SCORE_LAYERS.some((layer) => wanted(phraseAsset(section, layer)))) {
      yield* renderScoreSection(section);
    }
  }
  for (const id of Object.keys(STINGER_RECIPES) as Array<keyof typeof STINGER_RECIPES>) {
    if (!wanted(id)) {
      continue;
    }
    for (let variant = 1; variant <= variantCount(id); variant++) {
      const raw = compress(clearSubsonic(STINGER_RECIPES[id](variant)), STINGER_GLUE);
      yield {
        id,
        variant,
        bus: master(raw, momentaryMaxLufs(raw), STINGER_TARGET_LUFS, false),
      };
    }
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const known = new Set<string>([
    ...Object.keys(SFX_ASSETS),
    ...Object.keys(MUSIC_ASSETS),
    ...SCORE_SECTIONS.flatMap((section) =>
      SCORE_LAYERS.map((layer) => phraseAsset(section, layer))
    ),
  ]);
  for (const id of options.only ?? []) {
    if (!known.has(id)) {
      throw new Error(`Unknown asset: ${id}`);
    }
  }
  const changed: string[] = [];
  for (const { id, variant, bus } of renderAll(options)) {
    const url = assetUrl(id, variant);
    const file = join(root, 'public', url);
    const bytes = await encode(bus, encodingOf(id));
    const summary = `${url}  ${(bus.left.length / SAMPLE_RATE).toFixed(2)} s  limited ${lastReduction.toFixed(1)} dB  ${(bytes.length / 1024).toFixed(0)} KiB`;
    if (options.verify) {
      let existing: Buffer | null = null;
      try {
        existing = readFileSync(file);
      } catch {
        existing = null;
      }
      if (!existing?.equals(bytes)) {
        changed.push(url);
      }
      continue;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    if (options.wavDir !== null) {
      mkdirSync(options.wavDir, { recursive: true });
      writeFileSync(join(options.wavDir, `${id}-${variant}.wav`), wav(bus));
    }
    process.stdout.write(`${summary}\n`);
  }
  if (options.verify) {
    if (changed.length > 0) {
      throw new Error(`Rendered audio differs from the committed files:\n${changed.join('\n')}`);
    }
    process.stdout.write('Every rendered asset matches its committed bytes.\n');
  }
}

await main();
