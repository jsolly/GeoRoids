// How many different pictures a clip really holds. Playwright writes a constant 25 frames a
// second and repeats the last picture while the page draws nothing new, so the container's frame
// rate says nothing about how often the game drew.
//
//   node picture.mjs clip.mp4 [more.mp4 ...]
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const WIDTH = 360;
const BLOCK = 8;
/**
 * A picture is new when some 8x8 block (of the clip scaled to 360 wide) moved by more than this
 * many grey levels on average. The codecs keep sharpening a repeated picture, which moves its
 * blocks by a few levels, up to about 8 in phone clips.
 */
const NEW_PICTURE = 10;

function decode(file) {
  const probe = spawnSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height'].concat([
      '-of',
      'csv=p=0',
      file,
    ]),
    { encoding: 'utf8' }
  );
  const [width, height] = (probe.stdout ?? '').trim().split(',').map(Number);
  if (!(width > 0 && height > 0)) {
    throw new Error(`No video in ${file}: ${probe.stderr}`);
  }
  const scaled = 2 * Math.round((WIDTH * height) / width / 2);
  const raw = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-i',
      file,
      '-vf',
      `scale=${WIDTH}:${scaled},fps=25`,
      '-pix_fmt',
      'gray',
    ].concat(['-f', 'rawvideo', '-']),
    { maxBuffer: 1024 * 1024 * 1024 }
  );
  if (raw.status !== 0) {
    throw new Error(`ffmpeg could not read ${file}: ${raw.stderr}`);
  }
  return { pixels: raw.stdout, height: scaled };
}

/** The largest mean change of any block between two frames. */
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

export function pictureRate(file) {
  const { pixels, height } = decode(file);
  const size = WIDTH * height;
  const frames = Math.floor(pixels.length / size);
  const changes = [];
  for (let index = 1; index < frames; index++) {
    changes.push(blockChange(pixels, (index - 1) * size, index * size, height));
  }
  let distinct = frames > 0 ? 1 : 0;
  let held = 1;
  let longest = 1;
  for (const change of changes) {
    if (change > NEW_PICTURE) {
      distinct++;
      held = 0;
    }
    held++;
    longest = Math.max(longest, held);
  }
  return {
    distinctFrames: distinct,
    distinctFps: Math.round((distinct * 250) / Math.max(frames, 1)) / 10,
    longestHoldS: Math.round((longest / 25) * 100) / 100,
    changes,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const file of process.argv.slice(2)) {
    const { changes, ...rate } = pictureRate(file);
    process.stdout.write(`${JSON.stringify({ file, ...rate })}\n`);
    if (process.env.PICTURE_HISTOGRAM) {
      const bins = [0, 0.25, 0.5, 1, 2, 3, 4, 6, 10, 20, 256];
      const row = bins
        .slice(1)
        .map((top, at) => `<${top}: ${changes.filter((c) => c >= bins[at] && c < top).length}`);
      process.stdout.write(`${row.join('  ')}\n`);
    }
  }
}
