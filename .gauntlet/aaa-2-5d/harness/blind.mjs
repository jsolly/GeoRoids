// Blind comparison sets for critics. Placement is randomized; the output carries only the
// labels A/B(/C/D) and an opaque id. The answer key goes to a separate lead-only file.
//
// Every input of a set is brought to one common format first (common-format.mjs).
//
// Images (2-4 inputs: ours + 1-3 references):
//   node blind.mjs images --ours ours.jpg --ref ref1.webp [--ref ref2.png] --out DIR
//     [--key-dir DIR] [--height 720] [--layout auto|row|grid|stack] [--shape W:H]
//     [--allow-cut]
// Clips (filmstrip + spectrogram/waveform + loudness/onset/sync summary per label):
//   node blind.mjs clips --ours ours.mp4 --ref ref.mp4[@start-end] [--ref ...] --out DIR
//     [--key-dir DIR] [--frames 12] [--max-s 20] [--shape W:H] [--allow-cut] [--fps N]
//     [--video-kbps N] [--match-loudness]
//
// The key defaults to <out>/../blind-keys/<id>.json: never hand that folder to a critic.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { clipSounds, encodeClip, planClips, planStills, stillFilter } from './common-format.mjs';
import {
  analyzeAudio,
  cleanup,
  filmstrip,
  fontFile,
  readCueLog,
  soundStarts,
  spectrogram,
  syncScore,
  visualFlashes,
} from './media.mjs';
import { ensureDir, intArg, log, numArg, opaqueId, run, shuffled } from './util.mjs';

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

function writeKey(keyDir, id, kind, assigned, format) {
  ensureDir(keyDir);
  const key = join(keyDir, `${id}.json`);
  writeFileSync(
    key,
    `${JSON.stringify(
      {
        id,
        kind,
        created: new Date().toISOString(),
        format,
        labels: Object.fromEntries(
          assigned.map((entry) => [
            entry.label,
            {
              role: entry.role,
              source: entry.path,
              ...(entry.start === undefined ? {} : { start: entry.start, end: entry.end }),
              changes: entry.changes,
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

const CROP_COLOURS = ['magenta', 'cyan', 'yellow', 'lime'];

/** Lead-only picture of what each shape would keep of each still: one coloured box per shape. */
function showCrops({ stills, options }, file) {
  const boxes = stills.map((_, index) =>
    options
      .map(({ crops }, option) => {
        const { x, y, width, height } = crops[index];
        return `drawbox=${x}:${y}:${width}:${height}:${CROP_COLOURS[option]}:3`;
      })
      .join(',')
  );
  const panels = boxes.map(
    (box, index) => `[${index}:v]${box},scale=960:-2,setsar=1,format=yuv420p[c${index}]`
  );
  run('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    ...stills.flatMap((still) => ['-i', still.path]),
    '-filter_complex',
    `${panels.join(';')};${stills.map((_, index) => `[c${index}]`).join('')}vstack=inputs=${stills.length}`,
    '-frames:v',
    '1',
    '-q:v',
    '4',
    file,
  ]);
  return options
    .map(({ shape }, option) => `${CROP_COLOURS[option]} ${shape.toFixed(2)}:1`)
    .join(', ');
}

const LAYOUTS = {
  row: ['0_0', 'w0_0', 'w0+w0_0', 'w0+w0+w0_0'],
  stack: ['0_0', '0_h0', '0_h0+h0', '0_h0+h0+h0'],
  grid: ['0_0', 'w0_0', '0_h0', 'w0_h0'],
};

function blindImages(argv) {
  const out = ensureDir(resolve(single(argv, '--out', 'blind')));
  const keyDir = resolve(single(argv, '--key-dir', join(dirname(out), 'blind-keys')));
  const layout = single(argv, '--layout', 'auto');
  const id = opaqueId();
  const plan = planStills(entries(argv), {
    maxHeight: intArg(single(argv, '--height'), 720),
    shape: single(argv, '--shape'),
  });
  const { format, stills } = plan;
  const { crops } = plan.options[0];
  if (crops.some((crop) => crop.lost > 0)) {
    const picture = join(ensureDir(keyDir), `${id}-crops.jpg`);
    const legend = `${picture} (lead only) shows what each shape keeps: ${showCrops(plan, picture)}`;
    if (plan.refusal && !argv.includes('--allow-cut')) {
      throw new Error(
        `${plan.refusal}\n${legend}\nLook at it, then name a shape that cuts no HUD: --shape W:H --allow-cut`
      );
    }
    log(`Cropped to ${format.shape}. ${legend}`);
  }
  const assigned = shuffled(
    stills.map(({ detail: _, width, height, ...entry }, index) => ({
      ...entry,
      changes: { was: { width, height }, crop: crops[index] },
    }))
  ).map((entry, index) => ({ ...entry, label: LABELS[index] }));
  const count = assigned.length;
  const places = LAYOUTS[layout === 'auto' ? (count === 4 ? 'grid' : 'row') : layout];
  if (!places) {
    throw new Error(`--layout wants auto, row, grid or stack, got ${layout}`);
  }
  const font = fontFile();
  const bar = 72;
  const filters = assigned.map((entry, index) => {
    const label = font
      ? `,drawtext=fontfile=${font}:text='${entry.label}':x=(w-tw)/2:y=14:fontsize=48:fontcolor=white`
      : '';
    return `[${index}:v]${stillFilter(entry.changes.crop, format)},pad=iw:ih+${bar}:0:${bar}:color=0x111111${label},pad=iw+16:ih+16:8:8:color=0x111111[p${index}]`;
  });
  const panels = assigned.map((_, index) => `[p${index}]`).join('');
  filters.push(
    `${panels}xstack=inputs=${count}:layout=${places.slice(0, count).join('|')}:fill=0x111111[out]`
  );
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
  const key = writeKey(keyDir, id, 'images', assigned, format);
  return { id, file, key, format, labels: assigned.map((entry) => entry.label) };
}

function blindClips(argv) {
  const out = ensureDir(resolve(single(argv, '--out', 'blind')));
  const keyDir = resolve(single(argv, '--key-dir', join(dirname(out), 'blind-keys')));
  const frames = intArg(single(argv, '--frames'), 12);
  const maxS = numArg(single(argv, '--max-s'), 20);
  const work = mkdtempSync(join(tmpdir(), 'blind-'));
  try {
    return clipSet(argv, { out, keyDir, frames, maxS, work });
  } finally {
    cleanup(work);
  }
}

function clipSet(argv, { out, keyDir, frames, maxS, work }) {
  const plan = planClips(entries(argv), {
    maxS,
    fps: numArg(single(argv, '--fps')),
    shape: single(argv, '--shape'),
    allowCut: argv.includes('--allow-cut'),
    videoKbps: intArg(single(argv, '--video-kbps')),
  });
  const { format } = plan;
  const sounds = clipSounds(plan, work, argv.includes('--match-loudness'));
  const assigned = shuffled(plan.clips.map((clip, index) => ({ clip, sound: sounds[index] }))).map(
    ({ clip, sound }, index) => {
      const { role, path, start, end } = clip.clip;
      return { role, path, start, end, clip, sound, label: LABELS[index] };
    }
  );
  const id = opaqueId();
  const rows = [];
  const strips = [];
  for (const entry of assigned) {
    const base = join(out, `${id}-${entry.label}`);
    const file = `${base}.mp4`;
    entry.changes = encodeClip(entry.clip, format, entry.sound, file, work);
    const strip = filmstrip(file, `${base}-filmstrip.jpg`, {
      count: frames,
      columns: frames > 8 ? 6 : 4,
      width: 320,
      label: entry.label,
    });
    strips.push(strip);
    const audio = format.audio ? analyzeAudio(file) : { hasAudio: false };
    if (format.audio) {
      spectrogram(file, `${base}-audio.png`, { label: entry.label });
    }
    const visual = visualFlashes(file);
    const sync = audio.hasAudio ? syncScore(audio.onsets, visual.flashes) : null;
    // A capture clip carries the page's cue log; a reference never does. Sync read from it would
    // tell a critic which label is ours, so it goes to the lead-only key, not the summary.
    const cueLog = readCueLog(entry.path);
    if (cueLog !== null) {
      const starts = soundStarts(audio, cueLog, entry.start ?? 0);
      const heard = starts.times.filter((time) => time <= format.seconds);
      entry.cueSync = syncScore(heard, visual.flashes, 0.12, starts.source);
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
  const key = writeKey(keyDir, id, 'clips', assigned, format);
  for (const note of plan.notes) {
    log(note);
  }
  return { id, out, key, format, labels: assigned.map((entry) => entry.label) };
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
