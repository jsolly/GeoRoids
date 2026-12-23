// How far a clip's sound trails its cue log: the shift that best lines the log's sound starts up
// with the clip's sudden rises in treble, which effects have and the score mostly does not.
//
//   node sound-lag.mjs clip.mp4 [more.mp4 ...]     (each beside its .cues.json)
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { readCueLog } from '../media.mjs';

const RATE = 16_000;
const STEP_MS = 5;
const STEP = (RATE * STEP_MS) / 1000;
/** Shifts tried, in steps: 1.5 s either way. */
const REACH = 300;
const MIN_CUES = 8;
/** The best shift must stand out this far over the average one to be called a match. */
const MIN_CONTRAST = 2;

/** How much louder (in nepers) each 5 ms of treble is than the quietest of the 15 ms before. */
function trebleRises(file) {
  const { stdout } = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-af', 'highpass=f=2500', '-ac', '1', '-ar', String(RATE)].concat([
      '-f',
      'f32le',
      '-',
    ]),
    { maxBuffer: 256 * 1024 * 1024 }
  );
  const samples = new Float32Array(new Uint8Array(stdout).buffer, 0, Math.floor(stdout.length / 4));
  const levels = Array.from({ length: Math.floor(samples.length / STEP) }, (_, index) => {
    let sum = 0;
    for (let at = index * STEP; at < (index + 1) * STEP; at++) {
      sum += samples[at] * samples[at];
    }
    return Math.log(1e-7 + sum / STEP);
  });
  return levels.map((level, index) =>
    index < 3 ? 0 : Math.min(2, Math.max(0, level - Math.min(...levels.slice(index - 3, index))))
  );
}

/** The lag in ms (positive: sound after its cue), or null without enough cues or a clear match. */
export function soundLag(file) {
  const cues = (readCueLog(file)?.cues ?? []).filter(
    ({ kind, loop, bufferDuration }) =>
      kind !== 'buffer' || (loop !== true && bufferDuration > 0.03 && bufferDuration < 5)
  );
  const starts = [...new Set(cues.map(({ t }) => Math.round((t * 1000) / STEP_MS)))];
  if (starts.length < MIN_CUES) {
    return null;
  }
  const rises = trebleRises(file);
  const scores = Array.from({ length: 2 * REACH + 1 }, (_, index) =>
    starts.reduce((sum, start) => {
      const at = start + index - REACH;
      return sum + (rises[at] ?? 0) + ((rises[at - 1] ?? 0) + (rises[at + 1] ?? 0)) / 2;
    }, 0)
  );
  const best = Math.max(...scores);
  const mean = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  return best < MIN_CONTRAST * mean ? null : (scores.indexOf(best) - REACH) * STEP_MS;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const file of process.argv.slice(2)) {
    process.stdout.write(`${JSON.stringify({ file, soundLagMs: soundLag(file) })}\n`);
  }
}
