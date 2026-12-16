/**
 * Render every GeoRoids sound and music file from code.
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
  type AssetId,
  assetSpec,
  assetUrl,
  LOOP_PAD_SECONDS,
  MUSIC_ASSETS,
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
import { renderScoreStems, STINGER_RECIPES, TITLE_RECIPE } from './music';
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
 * Clear everything under 40 Hz from a one-shot before it is measured. Sub
 * drops and brown-noise rumbles pile most of their energy down there, where
 * phone and laptop speakers play nothing, K-weighted loudness barely counts
 * it and the master limiter in the game still has to hold it back.
 */
function clearSubsonic(bus: Stereo, floorHz = 40): Stereo {
  filter(bus.left, 'highpass', floorHz, 0.7, 0, 2);
  filter(bus.right, 'highpass', floorHz, 0.7, 0, 2);
  return bus;
}

/**
 * Who may speak below 100 Hz. The sub is the weight a player feels, so it is
 * kept for the layers that should feel heavy: the impact sub drop under every
 * break, smash and hull hit, a big blast, the hull plate, the furnace
 * swallowing cargo and a tow line parting. Mining chips and the material
 * bodies keep a little punch above 70 Hz; everything else (crack, debris,
 * shatter, shots, tow launch and latch, pickups, contour, the interface) is cut at
 * 110 Hz, so nineteen chips or a cable latch never pile up a sub block that
 * a smash then has to climb over.
 */
const IMPACT_FLOOR_HZ = 40;
const CHIP_FLOOR_HZ = 70;
const LIGHT_FLOOR_HZ = 110;

function lowEndFloor(
  id: SfxAssetId
): typeof IMPACT_FLOOR_HZ | typeof CHIP_FLOOR_HZ | typeof LIGHT_FLOOR_HZ {
  if (id.startsWith('hit-') || id.startsWith('body-')) {
    return CHIP_FLOOR_HZ;
  }
  const impacts: readonly SfxAssetId[] = [
    'impact-sub',
    'boom',
    'hull-plate',
    'furnace-swallow',
    'tow-snap',
  ];
  return impacts.includes(id) ? IMPACT_FLOOR_HZ : LIGHT_FLOOR_HZ;
}

/**
 * Weight layers are compressed before they are levelled: 4 ms of attack lets
 * the hit's front through, then the body, blast and debris are held up for
 * the next tenth of a second, which is what the reference games' explosions
 * sound like next to a plain decay. The crack is the transient itself and the
 * light one-shots are already short, so they are left alone.
 */
const WEIGHT_GLUE: CompressorOptions = {
  belowPeakDb: 16,
  ratio: 4,
  attack: 0.004,
  release: 0.12,
  kneeDb: 6,
};
/** Stingers get a gentler glue that keeps their swell but thickens the chord. */
const STINGER_GLUE: CompressorOptions = {
  belowPeakDb: 10,
  ratio: 3,
  attack: 0.01,
  release: 0.2,
  kneeDb: 6,
};

function glued(id: SfxAssetId): boolean {
  const families = ['body-', 'debris-', 'shatter-'];
  const weights: readonly SfxAssetId[] = [
    'boom',
    'impact-sub',
    'hull-plate',
    'furnace-swallow',
    'furnace-reward',
    'tow-snap',
    'tow-latch',
  ];
  return weights.includes(id) || families.some((family) => id.startsWith(family));
}

/** The score leaves the low end to impacts: below this it rolls off at 24 dB per octave. */
const SCORE_FLOOR_HZ = 100;

/**
 * Carve the score's sub out of a loop: a 40-100 Hz drone under every bar is
 * what made a smash's thump vanish into the bed. The loop is filtered as its
 * second of two tiled copies, so the filter enters it already settled and
 * the seam stays seamless.
 */
function carveScoreLoop(bus: Stereo): Stereo {
  const length = bus.left.length;
  const out: Stereo = { left: new Float32Array(length), right: new Float32Array(length) };
  for (const side of ['left', 'right'] as const) {
    const tiled = new Float32Array(length * 2);
    tiled.set(bus[side], 0);
    tiled.set(bus[side], length);
    filter(tiled, 'highpass', SCORE_FLOOR_HZ, 0.7, 0, 2);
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

async function encode(bus: Stereo, music: boolean): Promise<Uint8Array> {
  const encoder = await createMp3Encoder();
  encoder.configure({ sampleRate: SAMPLE_RATE, channels: 2, vbrQuality: music ? 4 : 2 });
  const chunks: Uint8Array[] = [];
  const block = 1152 * 16;
  for (let start = 0; start < bus.left.length; start += block) {
    chunks.push(
      encoder
        .encode([bus.left.subarray(start, start + block), bus.right.subarray(start, start + block)])
        .slice()
    );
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
      const raw = loop
        ? SFX_RECIPES[id](variant)
        : clearSubsonic(SFX_RECIPES[id](variant), lowEndFloor(id));
      if (!loop && glued(id)) {
        compress(raw, WEIGHT_GLUE);
      }
      const level = loop ? integratedLufs(raw) : momentaryMaxLufs(raw);
      const mastered = master(raw, level, loop ? LOOP_TARGET_LUFS : ONE_SHOT_TARGET_LUFS, loop);
      yield { id, variant, bus: loop ? padLoop(mastered) : mastered };
    }
  }
  if (wanted('title')) {
    const raw = TITLE_RECIPE();
    yield {
      id: 'title',
      variant: 1,
      bus: padLoop(master(raw, integratedLufs(raw), SCORE_TARGET_LUFS - 1, true)),
    };
  }
  const stemIds = ['score-pad', 'score-pulse', 'score-drums', 'score-lead'] as const;
  if (stemIds.some(wanted)) {
    const rendered = renderScoreStems();
    const pad = carveScoreLoop(rendered.pad);
    const stems = [pad, ...[rendered.pulse, rendered.drums, rendered.lead].map(carveScoreLoop)];
    // One gain for all four keeps the composed balance between stems.
    const together: Stereo = {
      left: pad.left.map((_, i) => stems.reduce((sum, stem) => sum + (stem.left[i] ?? 0), 0)),
      right: pad.right.map((_, i) => stems.reduce((sum, stem) => sum + (stem.right[i] ?? 0), 0)),
    };
    const level = integratedLufs(together);
    for (const [index, id] of stemIds.entries()) {
      const stem = stems[index];
      if (stem && wanted(id)) {
        yield { id, variant: 1, bus: padLoop(master(stem, level, SCORE_TARGET_LUFS, true)) };
      }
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
  const known = new Set<string>([...Object.keys(SFX_ASSETS), ...Object.keys(MUSIC_ASSETS)]);
  for (const id of options.only ?? []) {
    if (!known.has(id)) {
      throw new Error(`Unknown asset: ${id}`);
    }
  }
  const changed: string[] = [];
  for (const { id, variant, bus } of renderAll(options)) {
    const url = assetUrl(id, variant);
    const file = join(root, 'public', url);
    const bytes = await encode(bus, id in MUSIC_ASSETS);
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
