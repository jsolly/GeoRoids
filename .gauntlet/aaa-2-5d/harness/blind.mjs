// Blind comparison sets for critics. Placement is randomized; the output carries only the
// labels A/B(/C/D) and an opaque id. The answer key goes to a separate lead-only file.
//
// Images (2-4 inputs: ours + 1-3 references):
//   node blind.mjs images --ours ours.jpg --ref ref1.webp [--ref ref2.png] --out DIR
//     [--key-dir DIR] [--height 720] [--layout auto|row|grid|stack]
// Clips (filmstrip + spectrogram/waveform + loudness/onset/sync summary per label):
//   node blind.mjs clips --ours ours.mp4 --ref ref.mp4[@start-end] [--ref ...] --out DIR
//     [--key-dir DIR] [--frames 12] [--max-s 20]
//
// The key defaults to <out>/../blind-keys/<id>.json: never hand that folder to a critic.
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import {
  analyzeAudio,
  cleanup,
  filmstrip,
  fontFile,
  probeStreams,
  readCueLog,
  soundStarts,
  spectrogram,
  syncScore,
  visualFlashes,
} from './media.mjs';
import { ensureDir, intArg, numArg, opaqueId, run, shuffled } from './util.mjs';

const LABELS = ['A', 'B', 'C', 'D'];
/** `clip.mp4@12.5-22` selects seconds 12.5 to 22. */
const RANGE = /^(.*)@([\d.]+)-([\d.]+)$/u;

/** argv may repeat --ref; collect every value. */
function collect(argv, flag) {
  const values = [];
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === flag && index + 1 < argv.length) {
      values.push(argv[index + 1]);
    } else if (argv[index].startsWith(`${flag}=`)) {
      values.push(argv[index].slice(flag.length + 1));
    }
  }
  return values;
}

function single(argv, flag, fallback) {
  return collect(argv, flag)[0] ?? fallback;
}

function entries(argv) {
  const ours = single(argv, '--ours');
  const refs = collect(argv, '--ref');
  if (!ours || refs.length === 0 || refs.length > 3) {
    throw new Error('Give --ours and 1-3 --ref inputs');
  }
  return [
    { role: 'ours', input: ours },
    ...refs.map((input, index) => ({ role: `reference-${index + 1}`, input })),
  ].map((entry) => {
    const match = RANGE.exec(entry.input);
    return match
      ? { ...entry, path: resolve(match[1]), start: Number(match[2]), end: Number(match[3]) }
      : { ...entry, path: resolve(entry.input) };
  });
}

function writeKey(keyDir, id, kind, assigned) {
  ensureDir(keyDir);
  const key = join(keyDir, `${id}.json`);
  writeFileSync(
    key,
    `${JSON.stringify(
      {
        id,
        kind,
        created: new Date().toISOString(),
        labels: Object.fromEntries(
          assigned.map((entry) => [
            entry.label,
            {
              role: entry.role,
              source: entry.path,
              ...(entry.start ? { start: entry.start, end: entry.end } : {}),
              ...(entry.cueSync ? { cueSync: entry.cueSync } : {}),
            },
          ])
        ),
      },
      null,
      2
    )}\n`
  );
  return key;
}

function imageSize(path) {
  const stream = probeStreams(path).find((candidate) => candidate.codec_type === 'video');
  return { width: stream.width, height: stream.height };
}

function blindImages(argv) {
  const out = ensureDir(resolve(single(argv, '--out', 'blind')));
  const keyDir = resolve(single(argv, '--key-dir', join(dirname(out), 'blind-keys')));
  const height = intArg(single(argv, '--height'), 720);
  const assigned = shuffled(entries(argv)).map((entry, index) => ({
    ...entry,
    label: LABELS[index],
  }));
  const count = assigned.length;
  const layout = single(argv, '--layout', 'auto');
  const mode = layout === 'auto' ? (count === 4 ? 'grid' : 'row') : layout;
  const font = fontFile();
  const bar = 72;
  // Equal display height for every panel; narrower panels are centred on a common width.
  const widths = assigned.map((entry) => {
    const size = imageSize(entry.path);
    return Math.round((size.width / size.height) * height);
  });
  const panelWidth = Math.max(...widths) + (Math.max(...widths) % 2);
  const stackWidth = Math.max(...widths);
  const filters = assigned.map((entry, index) => {
    const label = font
      ? `,drawtext=fontfile=${font}:text='${entry.label}':x=(w-tw)/2:y=14:fontsize=48:fontcolor=white`
      : '';
    if (mode === 'stack') {
      return `[${index}:v]scale=${stackWidth}:-2,setsar=1,pad=iw:ih+${bar}:0:${bar}:color=0x111111${label},pad=iw+16:ih+16:8:8:color=0x111111[p${index}]`;
    }
    return `[${index}:v]scale=-2:${height},setsar=1,pad=${panelWidth}:${height + bar}:(ow-iw)/2:${bar}:color=0x111111${label},pad=iw+16:ih+16:8:8:color=0x111111[p${index}]`;
  });
  const panels = assigned.map((_, index) => `[p${index}]`).join('');
  if (mode === 'grid') {
    const empty = count === 3 ? 1 : 0;
    if (empty) {
      filters.push(`[p0]drawbox=c=0x111111:t=fill[blank]`);
    }
    filters.push(
      `${panels}${empty ? '[blank]' : ''}xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0:fill=0x111111[out]`
    );
  } else if (mode === 'stack') {
    filters.push(`${panels}vstack=inputs=${count}[out]`);
  } else {
    filters.push(`${panels}hstack=inputs=${count}[out]`);
  }
  const id = opaqueId();
  const file = join(out, `${id}.png`);
  run('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    ...assigned.flatMap((entry) => ['-i', entry.path]),
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[out]',
    '-frames:v',
    '1',
    '-map_metadata',
    '-1',
    '-fflags',
    '+bitexact',
    file,
  ]);
  const key = writeKey(keyDir, id, 'images', assigned);
  return { id, file, key, labels: assigned.map((entry) => entry.label) };
}

function trimmed(entry, maxS, workDir) {
  const start = entry.start ?? 0;
  const end = entry.end ?? start + maxS;
  const file = join(workDir, `${entry.label}.mp4`);
  const hasAudio = probeStreams(entry.path).some((stream) => stream.codec_type === 'audio');
  run('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    String(start),
    '-t',
    String(Math.min(maxS, end - start)),
    '-i',
    entry.path,
    '-map',
    '0:v:0',
    ...(hasAudio ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '160k', '-ac', '2'] : []),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '26',
    '-pix_fmt',
    'yuv420p',
    '-vf',
    'scale=-2:min(ih\\,1080)',
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    '-movflags',
    '+faststart',
    file,
  ]);
  return { file, hasAudio };
}

function blindClips(argv) {
  const out = ensureDir(resolve(single(argv, '--out', 'blind')));
  const keyDir = resolve(single(argv, '--key-dir', join(dirname(out), 'blind-keys')));
  const frames = intArg(single(argv, '--frames'), 12);
  const maxS = numArg(single(argv, '--max-s'), 20);
  const assigned = shuffled(entries(argv)).map((entry, index) => ({
    ...entry,
    label: LABELS[index],
  }));
  const id = opaqueId();
  const work = mkdtempSync(join(tmpdir(), 'blind-'));
  const rows = [];
  const strips = [];
  for (const entry of assigned) {
    const clip = trimmed(entry, maxS, work);
    const base = join(out, `${id}-${entry.label}`);
    copyFileSync(clip.file, `${base}.mp4`);
    const strip = filmstrip(clip.file, `${base}-filmstrip.jpg`, {
      count: frames,
      columns: frames > 8 ? 6 : 4,
      width: 320,
      label: entry.label,
    });
    strips.push(strip);
    const audio = clip.hasAudio ? analyzeAudio(clip.file) : { hasAudio: false };
    if (clip.hasAudio) {
      spectrogram(clip.file, `${base}-audio.png`, { label: entry.label });
    }
    const visual = visualFlashes(clip.file);
    const sync = audio.hasAudio ? syncScore(audio.onsets, visual.flashes) : null;
    // A capture clip carries the page's cue log; a reference never does. Sync read from it would
    // tell a critic which label is ours, so it goes to the lead-only key, not the summary.
    const cueLog = readCueLog(entry.path);
    if (cueLog !== null) {
      const starts = soundStarts(audio, cueLog, entry.start ?? 0);
      entry.cueSync = syncScore(starts.times, visual.flashes, 0.12, starts.source);
    }
    delete audio.envelope50ms;
    rows.push({ label: entry.label, audio, visual, sync });
  }
  // One combined contact sheet, labelled only A/B/...
  run('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    ...strips.flatMap((strip) => ['-i', strip]),
    '-filter_complex',
    `${strips.map((_, index) => `[${index}:v]scale=1960:-2,setsar=1[s${index}]`).join(';')};${strips.map((_, index) => `[s${index}]`).join('')}vstack=inputs=${strips.length}`,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    '-map_metadata',
    '-1',
    join(out, `${id}-filmstrips.jpg`),
  ]);
  cleanup(work);
  const table = [
    '| Label | Length s | Audio | LUFS | LRA LU | True peak dBFS | Silent share | Active share | Onsets/s | Visual flashes | Onsets within 120 ms of a flash |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      ({ label, audio, visual, sync }) =>
        `| ${label} | ${audio.durationS ?? '-'} | ${audio.hasAudio ? 'yes' : 'none'} | ${audio.integratedLufs ?? '-'} | ${audio.loudnessRangeLu ?? '-'} | ${audio.truePeakDbfs ?? '-'} | ${audio.silentShare ?? '-'} | ${audio.activeShare ?? '-'} | ${audio.onsetsPerSecond ?? '-'} | ${visual.flashes.length} | ${sync?.share ?? '-'} |`
    ),
  ];
  const summary = [
    `# Clip set ${id}`,
    '',
    'Each label has a clip (`-<L>.mp4`), a filmstrip of evenly spaced frames (`-<L>-filmstrip.jpg`) and, when it has sound, a spectrogram over a waveform (`-<L>-audio.png`). `-filmstrips.jpg` stacks all strips.',
    '',
    ...table,
    '',
    'LUFS is integrated loudness (EBU R128); LRA is loudness range (dynamics); silent share counts audio below -50 dB for at least 250 ms; onsets are 50 ms energy jumps, which miss most impacts once the score plays, so the last column is a rough signal only; visual flashes are sharp rises in mean brightness. Onset timestamps per label are in the JSON beside this file.',
    '',
  ].join('\n');
  writeFileSync(join(out, `${id}-summary.md`), summary);
  writeFileSync(
    join(out, `${id}-summary.json`),
    `${JSON.stringify({ id, labels: rows }, null, 2)}\n`
  );
  const key = writeKey(keyDir, id, 'clips', assigned);
  return { id, out, key, labels: assigned.map((entry) => entry.label) };
}

function main() {
  const [mode, ...argv] = process.argv.slice(2);
  let result;
  if (mode === 'images') {
    result = blindImages(argv);
  } else if (mode === 'clips') {
    result = blindClips(argv);
  } else {
    throw new Error(
      'Usage: node blind.mjs images|clips --ours FILE --ref FILE [--ref FILE] --out DIR'
    );
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main();
