// Turn a recorder's raw film into a constant 60 fps clip, and count the pictures it really holds.
//
//   node mac/film.mjs clip.mp4 [more.mp4 ...]     distinct pictures per second of each
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { run } from '../util.mjs';

const FPS = 60;
const WIDTH = 480;
const BLOCK = 8;
/**
 * Two pictures differ when some 8x8 block (of the film scaled to 480 wide) moved by more than
 * this many grey levels on average. A repeated picture re-encodes to within a fraction of one.
 */
const NEW_PICTURE = 1.5;
/** `--stamp` cells: this many bits, each this many CSS pixels square, in the bottom left corner. */
export const STAMP = { bits: 14, cell: 8 };

export function pictureTimes(file) {
  const probe = run('ffprobe', [
    ...['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time'],
    ...['-of', 'csv=p=0', file],
  ]);
  return probe.stdout
    .split('\n')
    .map((line) => Number.parseFloat(line))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
}

/** The sub-frame shift that puts the most pictures in a 1/60 s slot of their own. */
function bestPhase(times) {
  let best = { phase: 0, slots: 0 };
  for (let step = 0; step < 16; step++) {
    const phase = step / 16 / FPS;
    const slots = new Set(times.map((time) => Math.round((time + phase) * FPS))).size;
    if (slots > best.slots) {
      best = { phase, slots };
    }
  }
  return best.phase;
}

/**
 * Cut `[startS, startS + durationS]` of the raw film into a 60 fps H.264/AAC clip. Returns the
 * numbers of the clip's frames for which a new picture came; the others repeat the one before.
 */
export function finishClip({ raw, out, startS, durationS }) {
  const times = pictureTimes(raw)
    .map((time) => time - startS)
    .filter((time) => time >= 0 && time <= durationS);
  const phase = bestPhase(times);
  run('ffmpeg', [
    ...['-y', '-v', 'error', '-ss', startS.toFixed(4), '-i', raw, '-t', durationS.toFixed(4)],
    ...['-vf', `setpts=PTS+${phase.toFixed(6)}/TB,fps=${FPS}`],
    ...['-af', `adelay=${(phase * 1000).toFixed(2)}:all=1,aresample=48000`],
    ...['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p'],
    ...['-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-map_metadata', '-1', out],
  ]);
  return new Set(times.map((time) => Math.round((time + phase) * FPS)));
}

function decode(file, filter, size) {
  const raw = spawnSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-i', file, '-an', '-vf', filter, '-fps_mode', 'passthrough'],
      ...['-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
    ],
    { maxBuffer: 2 ** 31 - 1 }
  );
  if (raw.status !== 0) {
    throw new Error(`ffmpeg could not read ${file}: ${raw.stderr}`);
  }
  return { pixels: raw.stdout, frames: Math.floor(raw.stdout.length / size) };
}

function shape(file) {
  const { stdout } = run('ffprobe', [
    ...['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height'],
    ...['-of', 'csv=p=0', file],
  ]);
  const [width, height] = stdout.trim().split(',').map(Number);
  return { width, height };
}

/** The largest mean change of any block between two pictures. */
function blockChange(pixels, before, after, height) {
  let most = 0;
  for (let top = 0; top + BLOCK <= height; top += BLOCK) {
    for (let left = 0; left + BLOCK <= WIDTH; left += BLOCK) {
      let sum = 0;
      for (let y = top; y < top + BLOCK; y++) {
        const row = y * WIDTH;
        for (let x = left; x < left + BLOCK; x++) {
          sum += Math.abs(pixels[before + row + x] - pixels[after + row + x]);
        }
      }
      most = Math.max(most, sum);
    }
  }
  return most / (BLOCK * BLOCK);
}

/**
 * How many different pictures a film shows a second, and the longest it holds one. With `came`
 * (from finishClip) a repeated picture never counts, however its encoding wavers.
 */
export function countPictures(file, came = null) {
  const { width, height } = shape(file);
  const scaled = 2 * Math.round((WIDTH * height) / width / 2);
  const size = WIDTH * scaled;
  const { pixels, frames } = decode(file, `scale=${WIDTH}:${scaled}:flags=area`, size);
  const times = pictureTimes(file);
  const seconds = times.at(-1) - times[0] + 1 / FPS;
  const changes = [];
  for (let index = 1; index < frames; index++) {
    const repeat = came !== null && !came.has(Math.round((times[index] - times[0]) * FPS));
    changes.push(repeat ? 0 : blockChange(pixels, (index - 1) * size, index * size, scaled));
  }
  let last = times[0];
  let longest = 0;
  for (const [index, change] of changes.entries()) {
    if (change > NEW_PICTURE) {
      longest = Math.max(longest, times[index + 1] - last);
      last = times[index + 1];
    }
  }
  const distinct = 1 + changes.filter((change) => change > NEW_PICTURE).length;
  // Whole seconds only: the worst one says whether a hitch hides in a good average.
  const perSecond = Array.from({ length: Math.floor(seconds) }, () => 0);
  for (const [index, change] of changes.entries()) {
    const second = Math.floor(times[index + 1] - times[0]);
    if (change > NEW_PICTURE && second < perSecond.length) {
      perSecond[second]++;
    }
  }
  const round = (value) => Math.round(value * 10) / 10;
  return {
    size: `${width}x${height}`,
    seconds: round(seconds),
    frames,
    framesPerSecond: round(frames / seconds),
    distinct,
    distinctPerSecond: round(distinct / seconds),
    worstSecond: Math.min(...perSecond),
    longestHoldMs: Math.round(longest * 1000),
    // How far the threshold sits from both kinds of change.
    nearThreshold: changes.filter((change) => change > 0.5 && change < 3).length,
  };
}

/** Read the page's frame counter off each picture: the true count, to check `countPictures`. */
export function readStamps(file, cssWidth) {
  const { width, height } = shape(file);
  const scale = width / cssWidth;
  const cell = Math.round(STAMP.cell * scale);
  const strip = STAMP.bits * cell;
  const { pixels, frames } = decode(file, `crop=${strip}:${cell}:0:${height - cell}`, strip * cell);
  const middle = Math.floor(cell / 2);
  const values = Array.from({ length: frames }, (_, frame) => {
    let value = 0;
    for (let bit = 0; bit < STAMP.bits; bit++) {
      const at = frame * strip * cell + middle * strip + bit * cell + middle;
      value |= pixels[at] > 128 ? 1 << bit : 0;
    }
    return value;
  });
  const times = pictureTimes(file);
  const seconds = times.at(-1) - times[0] + 1 / FPS;
  return {
    distinct: new Set(values).size,
    distinctPerSecond: Math.round((new Set(values).size / seconds) * 10) / 10,
    // Frames the page drew while this film ran.
    drawn: Math.max(...values) - Math.min(...values) + 1,
    backwards: values.filter((value, index) => index > 0 && value < values[index - 1]).length,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const file of process.argv.slice(2)) {
    process.stdout.write(`${JSON.stringify({ file, ...countPictures(file) })}\n`);
  }
}
