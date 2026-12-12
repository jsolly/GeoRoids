// ffmpeg helpers: A/V mux, filmstrips, spectrograms and audio/visual summaries.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDir, run } from './util.mjs';

const PTS_TIME = /pts_time:([\d.]+)/u;
const RMS_LEVEL = /RMS_level=(-?[\d.]+|-inf)/u;
const LUFS = /I:\s+(-?[\d.]+) LUFS/u;
const LRA = /LRA:\s+(-?[\d.]+) LU/u;
const TRUE_PEAK = /Peak:\s+(-?[\d.]+) dBFS/u;
const YAVG = /YAVG=([\d.]+)/u;
const SILENCE = /silence_duration: ([\d.]+)/gu;

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

export function fontFile() {
  return existsSync(FONT) ? FONT : null;
}

export function probeDuration(file) {
  const result = run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=nw=1:nk=1',
    file,
  ]);
  return Number(result.stdout.trim());
}

export function probeStreams(file) {
  const result = run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]);
  return JSON.parse(result.stdout).streams ?? [];
}

/**
 * Cut [startEpoch, endEpoch] out of the observer's recorded video and mux the page audio
 * aligned on wall-clock epochs into an H.264/AAC mp4. Returns details including offsets.
 */
export function muxClip({ video, videoStartEpoch, audio, startEpoch, endEpoch, out, workDir }) {
  ensureDir(workDir);
  const clipStart = Math.max(0, (startEpoch - videoStartEpoch) / 1000);
  const duration = Math.max(0.5, (endEpoch - startEpoch) / 1000);
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-ss', clipStart.toFixed(3), '-t'];
  args.push(duration.toFixed(3), '-i', video);
  const audioInputs = [];
  for (const [index, recording] of (audio?.results ?? []).entries()) {
    if (!(recording.base64 && recording.startedEpoch)) {
      continue;
    }
    const file = join(workDir, `audio-${index}.webm`);
    writeFileSync(file, Buffer.from(recording.base64, 'base64'));
    // Where this recording sits relative to the clip start, in seconds.
    const offset = (recording.startedEpoch - startEpoch) / 1000;
    if (offset >= 0) {
      args.push('-i', file);
      audioInputs.push({ input: audioInputs.length + 1, delayMs: Math.round(offset * 1000) });
    } else {
      args.push('-ss', (-offset).toFixed(3), '-i', file);
      audioInputs.push({ input: audioInputs.length + 1, delayMs: 0 });
    }
  }
  const filters = [];
  if (audioInputs.length > 0) {
    const labels = audioInputs.map(({ input, delayMs }, index) => {
      filters.push(`[${input}:a]aresample=48000,adelay=${delayMs}|${delayMs},apad[a${index}]`);
      return `[a${index}]`;
    });
    filters.push(
      labels.length > 1
        ? `${labels.join('')}amix=inputs=${labels.length}:normalize=0,atrim=0:${duration.toFixed(3)}[aout]`
        : `${labels[0]}atrim=0:${duration.toFixed(3)}[aout]`
    );
  } else {
    args.push('-f', 'lavfi', '-t', duration.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo');
    filters.push('[1:a]anull[aout]');
  }
  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    '0:v',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '27',
    '-pix_fmt',
    'yuv420p',
    '-r',
    '25',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    '-map_metadata',
    '-1',
    '-shortest',
    out
  );
  run('ffmpeg', args);
  return { clipStart, duration, audioInputs: audioInputs.length };
}

/** Integrated loudness, peaks, silence share and onset times for one media file's audio. */
export function analyzeAudio(file) {
  const streams = probeStreams(file);
  if (!streams.some((stream) => stream.codec_type === 'audio')) {
    return { hasAudio: false };
  }
  const duration = probeDuration(file);
  const loud = run(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { allowFailure: true }
  ).stderr;
  const summary = loud.slice(loud.lastIndexOf('Summary:'));
  const pick = (pattern) => {
    const match = pattern.exec(summary);
    return match ? Number(match[1]) : null;
  };
  const silence = run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      file,
      '-vn',
      '-af',
      'silencedetect=noise=-50dB:d=0.25',
      '-f',
      'null',
      '-',
    ],
    { allowFailure: true }
  ).stderr;
  let silent = 0;
  for (const match of silence.matchAll(SILENCE)) {
    silent += Number(match[1]);
  }
  // 50 ms RMS envelope -> onsets where energy jumps well above the recent floor.
  const envelope = run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      file,
      '-vn',
      '-af',
      'aresample=48000,asetnsamples=n=2400:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-',
      '-f',
      'null',
      '-',
    ],
    { allowFailure: true }
  ).stdout;
  const levels = [];
  let time = 0;
  for (const line of envelope.split('\n')) {
    const timeMatch = PTS_TIME.exec(line);
    if (timeMatch) {
      time = Number(timeMatch[1]);
    }
    const levelMatch = RMS_LEVEL.exec(line);
    if (levelMatch) {
      levels.push([time, levelMatch[1] === '-inf' ? -120 : Number(levelMatch[1])]);
    }
  }
  const onsets = [];
  let floor = -90;
  for (const [at, level] of levels) {
    if (level > floor + 9 && level > -55 && (onsets.length === 0 || at - onsets.at(-1) > 0.12)) {
      onsets.push(Number(at.toFixed(2)));
    }
    floor = floor * 0.8 + level * 0.2;
  }
  const active = levels.filter(([, level]) => level > -50).length;
  return {
    hasAudio: true,
    durationS: Number(duration.toFixed(2)),
    integratedLufs: pick(LUFS),
    loudnessRangeLu: pick(LRA),
    truePeakDbfs: pick(TRUE_PEAK),
    silentShare: duration > 0 ? Number(Math.min(1, silent / duration).toFixed(3)) : null,
    activeShare: levels.length > 0 ? Number((active / levels.length).toFixed(3)) : null,
    onsetCount: onsets.length,
    onsetsPerSecond: duration > 0 ? Number((onsets.length / duration).toFixed(2)) : null,
    onsets,
    envelope50ms: levels.map(([at, level]) => [Number(at.toFixed(2)), Number(level.toFixed(1))]),
  };
}

/** Frames whose mean luma jumps sharply: flashes, explosions, cuts. */
export function visualFlashes(file) {
  const output = run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      file,
      '-an',
      '-vf',
      'scale=320:-2,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-',
      '-f',
      'null',
      '-',
    ],
    { allowFailure: true }
  ).stdout;
  const series = [];
  let time = 0;
  for (const line of output.split('\n')) {
    const timeMatch = PTS_TIME.exec(line);
    if (timeMatch) {
      time = Number(timeMatch[1]);
    }
    const valueMatch = YAVG.exec(line);
    if (valueMatch) {
      series.push([time, Number(valueMatch[1])]);
    }
  }
  const deltas = series.slice(1).map(([at, value], index) => [at, value - series[index][1]]);
  const magnitudes = deltas.map(([, delta]) => Math.abs(delta)).sort((a, b) => a - b);
  const threshold = Math.max(1.5, (magnitudes[Math.floor(magnitudes.length * 0.9)] ?? 0) * 1.5);
  const flashes = [];
  for (const [at, delta] of deltas) {
    if (delta > threshold && (flashes.length === 0 || at - flashes.at(-1) > 0.15)) {
      flashes.push(Number(at.toFixed(2)));
    }
  }
  const lumas = series.map(([, value]) => value);
  return {
    frames: series.length,
    meanLuma: lumas.length
      ? Number((lumas.reduce((a, b) => a + b, 0) / lumas.length).toFixed(2))
      : null,
    lumaRange: lumas.length ? [Math.min(...lumas), Math.max(...lumas)] : null,
    flashThreshold: Number(threshold.toFixed(2)),
    flashes,
  };
}

/** Share of audio onsets that land within +-windowS of a visual flash (sound/picture sync). */
export function syncScore(onsets, flashes, windowS = 0.12) {
  if (!(onsets.length && flashes.length)) {
    return { matchedOnsets: 0, onsetCount: onsets.length, flashCount: flashes.length, share: null };
  }
  const matched = onsets.filter((onset) =>
    flashes.some((flash) => Math.abs(flash - onset) <= windowS)
  ).length;
  return {
    matchedOnsets: matched,
    onsetCount: onsets.length,
    flashCount: flashes.length,
    share: Number((matched / onsets.length).toFixed(3)),
  };
}

export function filmstrip(file, out, { count = 12, columns = 4, width = 480, label = null } = {}) {
  const duration = probeDuration(file);
  const rows = Math.ceil(count / columns);
  const font = fontFile();
  const stamp = font
    ? `,drawtext=fontfile=${font}:text='%{pts\\:hms}':x=8:y=h-th-8:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=4`
    : '';
  const heading =
    label && font
      ? `,pad=iw:ih+56:0:56:color=0x111111,drawtext=fontfile=${font}:text='${label}':x=16:y=12:fontsize=36:fontcolor=white`
      : '';
  run('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-an',
    '-vf',
    `fps=${count}/${Math.max(0.5, duration).toFixed(3)},scale=${width}:-2${stamp},tile=${columns}x${rows}:padding=4:margin=4:color=0x111111${heading}`,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    '-map_metadata',
    '-1',
    out,
  ]);
  return out;
}

export function spectrogram(file, out, { label = null } = {}) {
  const font = fontFile();
  const heading =
    label && font
      ? `,pad=iw:ih+56:0:56:color=0x111111,drawtext=fontfile=${font}:text='${label}':x=16:y=12:fontsize=36:fontcolor=white`
      : '';
  run('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-filter_complex',
    [
      '[0:a]aresample=48000,asplit=2[s][w]',
      '[s]showspectrumpic=s=1200x320:legend=1:scale=log:color=intensity,scale=1200:-2,setsar=1[spec]',
      '[w]showwavespic=s=1200x140:colors=0x66ccff:scale=sqrt,setsar=1[wave]',
      `[spec][wave]vstack=inputs=2${heading}`,
    ].join(';'),
    '-frames:v',
    '1',
    '-map_metadata',
    '-1',
    out,
  ]);
  return out;
}

export function cleanup(path) {
  rmSync(path, { recursive: true, force: true });
}
