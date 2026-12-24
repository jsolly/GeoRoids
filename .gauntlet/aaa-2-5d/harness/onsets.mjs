// librosa onset cross-check for capture clips. For each clip it decodes the audio, finds onsets
// with librosa (onsets.py, run under the sound-analysis venv through scripts/asset-tools/run.sh)
// and, when capture.mjs wrote a cue log beside the clip, says how many of the page's sound starts
// librosa heard within 60 ms, net of the capture's audio lag. Writes <clip>.onsets.json; records
// measurements, never a verdict.
//
//   bash scripts/setup-asset-tools.sh --sound     # once, from the repository root
//   node onsets.mjs ../harness-out/run-1/desktop/clips/mine.mp4 [more.mp4 ...]
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { cleanup, readCueLog, soundStarts } from './media.mjs';
import { GAUNTLET_DIR, HARNESS_DIR, run } from './util.mjs';

const REPOSITORY = resolve(GAUNTLET_DIR, '..', '..');
const TOLERANCE_S = 0.06;

function librosaOnsets(clip) {
  const work = mkdtempSync(join(tmpdir(), 'onsets-'));
  try {
    const wav = join(work, 'audio.wav');
    const decode = ['-y', '-hide_banner', '-loglevel', 'error', '-i', clip, '-vn', '-ac', '1'];
    run('ffmpeg', [...decode, '-ar', '48000', '-c:a', 'pcm_f32le', wav]);
    const result = run('bash', [
      join(REPOSITORY, 'scripts/asset-tools/run.sh'),
      'sound',
      join(HARNESS_DIR, 'onsets.py'),
      wav,
    ]);
    return JSON.parse(result.stdout);
  } finally {
    cleanup(work);
  }
}

/** Where heard sound may sit relative to its cue: the capture pipeline places audio late. */
const SEARCH_S = [-0.1, 0.3];

function nearest(onsets, at) {
  return onsets.reduce(
    (best, onset) => (Math.abs(onset - at) < Math.abs(best - at) ? onset : best),
    Number.POSITIVE_INFINITY
  );
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
}

/** How many cue-log starts librosa heard within TOLERANCE_S, at `lagS` after each cue. */
function heardAt(starts, onsets, lagS) {
  const offsets = [];
  for (const start of starts) {
    const onset = nearest(onsets, start + lagS);
    if (Math.abs(onset - start - lagS) <= TOLERANCE_S) {
      offsets.push(Math.round((onset - start) * 1000));
    }
  }
  return {
    heard: offsets.length,
    recall: starts.length ? Number((offsets.length / starts.length).toFixed(3)) : null,
    medianOffsetMs: median(offsets),
  };
}

/**
 * How many cue-log sound starts librosa heard. The clip's audio trails the page's cues by the
 * capture pipeline's bias (av-calibrate.mjs, about 0.11-0.14 s here), so the comparison is made
 * twice: at zero lag, and at the median lag of the onsets found 0.1 s before to 0.3 s after each cue.
 */
function compare(starts, onsets) {
  const lags = starts
    .map(
      (start) =>
        nearest(
          onsets.filter((onset) => onset >= start + SEARCH_S[0]),
          start
        ) - start
    )
    .filter((lag) => lag >= SEARCH_S[0] && lag <= SEARCH_S[1]);
  const lagS = median(lags) ?? 0;
  const atLag = heardAt(starts, onsets, lagS);
  const near = (onset) => starts.some((start) => Math.abs(onset - start - lagS) <= TOLERANCE_S);
  return {
    toleranceMs: TOLERANCE_S * 1000,
    cueStarts: starts.length,
    atZeroLag: heardAt(starts, onsets, 0),
    measuredLagMs: Math.round(lagS * 1000),
    ...atLag,
    onsetsWithoutCue: onsets.filter((onset) => !near(onset)).length,
  };
}

const clips = process.argv.slice(2).map((clip) => resolve(clip));
if (clips.length === 0) {
  process.stderr.write('Usage: node onsets.mjs <clip.mp4> [more.mp4 ...]\n');
  process.exit(2);
}
for (const clip of clips) {
  const found = librosaOnsets(clip);
  const cueLog = readCueLog(clip);
  const report = {
    clip,
    ...found,
    cueComparison: cueLog === null ? null : compare(soundStarts(null, cueLog).times, found.onsets),
  };
  const out = clip.replace(/\.mp4$/u, '.onsets.json');
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  const comparison = report.cueComparison;
  process.stdout.write(
    `${clip}: ${found.onsets.length} librosa onsets${
      comparison
        ? `; heard ${comparison.heard} of ${comparison.cueStarts} cue-log starts within ${comparison.toleranceMs} ms of the measured ${comparison.measuredLagMs} ms capture lag (${comparison.atZeroLag.heard} at zero lag)`
        : '; no cue log beside this clip'
    } -> ${out}\n`
  );
}
