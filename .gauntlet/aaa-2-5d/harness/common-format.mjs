// One picture and sound format for every input of a blind set, so nothing about a file says which
// one is ours. Everything goes down to the poorest input: nothing is upsampled or interpolated.
// blind.mjs writes what was done into the key, never into the set.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeAudio, probeStreams } from './media.mjs';
import { run } from './util.mjs';

const QUIET = ['-y', '-hide_banner', '-loglevel', 'error'];
/** `16:9`, for --shape. */
const SHAPE = /^(\d+):(\d+)$/u;
const SSIM = /SSIM Mean Y:([\d.]+)/u;
const FRAME_TIME = /pts_time:\s*(-?[\d.]+)/u;

/** Frame rates this close count as whole multiples: 60 and 29.97 differ by 1 in 1000. */
const RATE_TOLERANCE = 0.005;
const MOTION_WIDTH = 320;
/** Mean brightness change (0-255) that proves a scene moves enough to tell new frames from repeats. */
const MOVING = 0.3;
/** A repeated frame changes this much less than a new one; compression keeps it above zero. */
const REPEAT = 0.1;

/** Shapes this close (16:10 against 1152x719) count as one. */
const SHAPE_TOLERANCE = 0.005;
/**
 * Sound above 15 kHz goes from every clip: the reference clips were compressed on a video site
 * that removes it from about 16 kHz up, ours were not, and a spectrogram shows the difference.
 */
const SOUND_LIMIT_HZ = 15_000;
/**
 * The share of its picture (SSIM) every clip of a set must keep, and the most picture bits a set
 * may take to get there, in kbit/s per 1000 pixels. References were compressed before, so they
 * survive a low bitrate; our detailed clips smear at it and a critic blames the art. At 1079 kbit/s
 * our title clip kept 0.934 beside a reference's 0.996; at 4000 it kept 0.983.
 */
const LEAST_SSIM = 0.98;
const MOST_KBPS_PER_KPIXEL = 16;
/** The first try. Each further one takes half as many bits again. */
const FIRST_KBPS_PER_KPIXEL = 1.3;
/** Scaling every still, the smallest too, leaves no panel with untouched pixels beside resampled ones. */
const STILL_SCALE = 0.9;

function even(value) {
  return 2 * Math.floor((value + 1e-6) / 2);
}

function ratio(text) {
  const [top, bottom = '1'] = String(text).split('/');
  return { top: Number(top), bottom: Number(bottom), value: Number(top) / Number(bottom) };
}

/** Raw 8-bit gray frames; `read` is the ffmpeg input part, `filter` ends at the wanted size. */
function grayFrames(read, filter, width, height) {
  const { stdout } = run(
    'ffmpeg',
    [...QUIET, ...read, '-an', '-vf', `${filter},format=gray`, '-f', 'rawvideo', '-'],
    { encoding: 'buffer', maxBuffer: 1024 * 1024 * 1024 }
  );
  const size = width * height;
  return Array.from({ length: Math.floor(stdout.length / size) }, (_, index) =>
    stdout.subarray(index * size, (index + 1) * size)
  );
}

function quantile(values, share) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length * share)] ?? 0;
}

/** Mean brightness change from each frame to the next. */
function frameChanges(read, picture) {
  const height = even((MOTION_WIDTH * picture.height) / picture.width);
  const frames = grayFrames(
    read,
    `scale=${MOTION_WIDTH}:${height}:flags=area`,
    MOTION_WIDTH,
    height
  );
  return frames.slice(1).map((frame, index) => {
    let sum = 0;
    for (let at = 0; at < frame.length; at++) {
      sum += Math.abs(frame[at] - frames[index][at]);
    }
    return sum / frame.length;
  });
}

/**
 * How often a file really shows a new picture. A 30 fps game in a 60 fps file repeats every second
 * frame; keeping such a file at 60 beside a real 60 fps clip would tell them apart. `first` is the
 * first frame of a repeated group, so that dropping frames keeps one of each.
 */
function trueCadence(changes) {
  for (const every of [4, 3, 2]) {
    for (let phase = 0; phase < every; phase++) {
      const fresh = quantile(
        changes.filter((_, index) => index % every === phase),
        0.5
      );
      const others = Array.from({ length: every }, (_, other) => other)
        .filter((other) => other !== phase)
        .map((other) =>
          quantile(
            changes.filter((_, index) => index % every === other),
            0.9
          )
        );
      if (fresh > MOVING && Math.max(...others) < REPEAT * fresh) {
        return { every, first: (phase + 1) % every };
      }
    }
  }
  return { every: 1, first: 0 };
}

/** Share of frames that only repeat the one before, in a scene that otherwise moves. */
function repeatedShare(changes) {
  const typical = quantile(changes, 0.5);
  return typical > MOVING
    ? Number(
        (changes.filter((change) => change < REPEAT * typical).length / changes.length).toFixed(3)
      )
    : null;
}

function kbps(stream) {
  const bits = Number(stream?.bit_rate);
  return Number.isFinite(bits) && bits > 0 ? Math.round(bits / 1000) : null;
}

/** ffmpeg input arguments for the chosen seconds of one file. */
function readClip(entry, seconds) {
  return ['-ss', String(entry.start ?? 0), '-t', seconds.toFixed(4), '-i', entry.path];
}

/** The input with its streams and the size of its picture. */
function openInput(entry) {
  const streams = probeStreams(entry.path);
  const video = streams.find((stream) => stream.codec_type === 'video');
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  return { ...entry, video, audio, width: video.width, height: video.height };
}

function measureClip(input, maxS) {
  const { video, audio, ...entry } = input;
  const rate = ratio(video.r_frame_rate);
  const steady = Math.abs(ratio(video.avg_frame_rate).value / rate.value - 1) < 4 * RATE_TOLERANCE;
  const wanted = Math.min(maxS, entry.end === undefined ? maxS : entry.end - (entry.start ?? 0));
  const changes = frameChanges(readClip(entry, wanted), entry);
  if (changes.length === 0) {
    throw new Error(`${entry.path} has no moving picture in the chosen seconds`);
  }
  return {
    ...entry,
    rate,
    steady,
    frames: changes.length + 1,
    cadence: trueCadence(changes),
    videoKbps: kbps(video),
    // An untagged file is read by its maker's rule: ffmpeg's RGB default for our recorders, the HD
    // standard for a reference.
    matrix: ['bt709', 'bt470bg', 'smpte170m'].includes(video.color_space)
      ? video.color_space
      : entry.role === 'ours'
        ? 'smpte170m'
        : 'bt709',
    range: video.color_range === 'pc' ? 'pc' : 'tv',
    audio: audio && {
      kbps: kbps(audio),
      sampleRate: Number(audio.sample_rate),
      channels: Number(audio.channels),
    },
  };
}

/**
 * The common frame rate and, per clip, which frames stay. The lowest true rate wins and every other
 * clip keeps exactly every n-th frame, so no motion turns uneven. Rates that do not divide have no
 * such answer; `forced` (--fps) accepts the uneven motion knowingly.
 */
function chooseFrames(clips, forced) {
  const trueRate = (clip) => clip.rate.value / clip.cadence.every;
  const slowest = clips.reduce((low, clip) => (trueRate(clip) < trueRate(low) ? clip : low));
  const target = forced ?? trueRate(slowest);
  if (target > trueRate(slowest) * (1 + RATE_TOLERANCE)) {
    throw new Error(
      `--fps ${forced} would invent frames: ${slowest.path} shows ${trueRate(slowest).toFixed(2)} new frames a second`
    );
  }
  const plans = clips.map((clip) => {
    const step = clip.rate.value / target;
    const whole = Math.round(step);
    const even = clip.steady && Math.abs(step / whole - 1) <= RATE_TOLERANCE;
    const first = even ? clip.cadence.first : 0;
    return {
      clip,
      first,
      ...(even ? { keptEvery: whole } : { uneven: true }),
      available: even ? Math.floor((clip.frames - first) / whole) : Math.floor(clip.frames / step),
    };
  });
  const uneven = plans.filter((plan) => plan.uneven);
  if (uneven.length > 0 && forced === undefined) {
    throw new Error(
      [
        `The slowest clip shows ${target.toFixed(2)} new frames a second, and these cannot drop to that evenly, so their motion would judder:`,
        ...uneven.map(
          ({ clip }) =>
            `  ${clip.path}: ${trueRate(clip).toFixed(2)} fps${clip.steady ? '' : ', at varying intervals'}`
        ),
        'Record ours at 60 fps (stepped.mjs), pick references at 60 or 30, or accept the judder with --fps N.',
      ].join('\n')
    );
  }
  return {
    plans,
    fps: target,
    rateText:
      forced === undefined
        ? `${slowest.rate.top}/${slowest.rate.bottom * slowest.cadence.every}`
        : String(forced),
    frames: Math.min(...plans.map((plan) => plan.available)),
  };
}

/**
 * The crop of a picture to a shape: centred, or with its left edge at the input's own `@x`. A shape
 * within the tolerance is left whole.
 */
function cropTo({ path, width, height, cropX }, shape) {
  const wide = width / height > shape * (1 + SHAPE_TOLERANCE);
  const tall = width / height < shape * (1 - SHAPE_TOLERANCE);
  const crop = {
    width: wide ? Math.min(width, Math.round(height * shape)) : width,
    height: tall ? Math.min(height, Math.round(width / shape)) : height,
  };
  const room = width - crop.width;
  if (cropX > room) {
    throw new Error(
      `${path}@x${cropX}: the kept window is ${crop.width} wide, so x goes to ${room}`
    );
  }
  // Even offsets: colour is stored at half resolution.
  crop.x = even(cropX ?? room / 2);
  crop.y = even((height - crop.height) / 2);
  crop.lost = Number((1 - (crop.width * crop.height) / (width * height)).toFixed(3));
  return crop;
}

function shapeName(shape) {
  const known = [
    [16, 9],
    [16, 10],
    [4, 3],
    [1, 1],
    [9, 16],
  ].find(([w, h]) => Math.abs(shape / (w / h) - 1) < SHAPE_TOLERANCE);
  return known ? known.join(':') : `${shape.toFixed(3)}:1`;
}

/**
 * The shared shape and each input's crop to it. Inputs of one shape stay whole. Otherwise only a
 * person can say what a crop would cost, so it takes their --shape. It never pads: bars would keep
 * the source's shape on show.
 */
function chooseShape(inputs, forced) {
  const match = forced === undefined ? null : SHAPE.exec(forced);
  if (forced !== undefined && !match) {
    throw new Error(`--shape wants W:H such as 16:9, got ${forced}`);
  }
  const shapes = inputs.map(({ width, height }) => width / height);
  if (!match && Math.max(...shapes) > Math.min(...shapes) * (1 + SHAPE_TOLERANCE)) {
    throw new Error(
      [
        'The inputs have different shapes:',
        ...inputs.map(
          ({ path, width, height }) => `  ${path}: ${width}x${height}, ${shapeName(width / height)}`
        ),
        "Record ours at the references' shape (profile wide for 16:9 games), or crop with --shape W:H and look at what that cuts.",
      ].join('\n')
    );
  }
  const shape = match ? Number(match[1]) / Number(match[2]) : shapes[0];
  return { shape, crops: inputs.map((input) => cropTo(input, shape)) };
}

/** The largest even size of a shape that no crop has to grow to reach. */
function sizeWithin(shape, crops, scale = 1, maxHeight = Number.POSITIVE_INFINITY) {
  const height = even(
    Math.min(
      maxHeight,
      ...crops.map((crop) => crop.height * scale),
      ...crops.map((crop) => (crop.width * scale) / shape)
    )
  );
  return {
    width: Math.min(even(height * shape + 1), ...crops.map((crop) => even(crop.width))),
    height,
  };
}

/** Seconds from the chosen start to the first kept frame: a start seldom falls on a frame. */
function firstKeptS({ clip, first }) {
  const { stderr } = run('ffmpeg', [
    '-hide_banner',
    '-nostats',
    ...readClip(clip, (first + 2) / clip.rate.value),
    '-an',
    '-vf',
    `select='eq(n,${first})',showinfo`,
    '-frames:v',
    '1',
    '-f',
    'null',
    '-',
  ]);
  return Number(FRAME_TIME.exec(stderr)[1]);
}

/**
 * Plans the common format of a clip set. Throws, naming the files, when shapes differ without a
 * --shape or frames cannot drop evenly; `notes` says what a lead should know otherwise.
 */
export function planClips(entries, { maxS, fps, shape: forcedShape, videoKbps }) {
  const inputs = entries.map(openInput);
  const { shape, crops } = chooseShape(inputs, forcedShape);
  const clips = inputs.map((input) => measureClip(input, maxS));
  const timing = chooseFrames(clips, fps);
  const seconds = timing.frames / timing.fps;
  const silent = clips.filter((clip) => !clip.audio);
  const lowest = (values) => {
    const known = values.filter((value) => value !== null);
    return known.length > 0 ? Math.min(...known) : null;
  };
  const size = sizeWithin(shape, crops);
  const kpixels = (size.width * size.height) / 1000;
  const firstKbps = Math.ceil(FIRST_KBPS_PER_KPIXEL * kpixels);
  const format = {
    ...size,
    shape: shapeName(shape),
    fps: Number(timing.fps.toFixed(3)),
    rateText: timing.rateText,
    frames: timing.frames,
    seconds: Number(seconds.toFixed(3)),
    videoKbps: videoKbps ?? Math.max(firstKbps, lowest(clips.map((clip) => clip.videoKbps)) ?? 0),
    audio:
      silent.length > 0
        ? null
        : {
            kbps: Math.min(160, lowest(clips.map((clip) => clip.audio.kbps)) ?? 96),
            sampleRate: Math.min(...clips.map((clip) => clip.audio.sampleRate)),
            channels: Math.min(2, ...clips.map((clip) => clip.audio.channels)),
            limitHz: SOUND_LIMIT_HZ,
          },
  };
  const notes = [
    ...(silent.length > 0
      ? [
          `Every clip is silent, because these have no sound: ${silent.map((clip) => clip.path).join(', ')}`,
        ]
      : []),
    ...timing.plans
      .filter((plan) => plan.uneven)
      .map((plan) => `--fps ${fps}: uneven motion in ${plan.clip.path}`),
    `Every clip keeps its first ${format.seconds} s; pick the moment with file.mp4@start-end`,
  ];
  return {
    format,
    notes,
    clips: timing.plans.map((plan, index) => ({
      ...plan,
      crop: crops[index],
      leadS: firstKeptS(plan),
    })),
  };
}

function soundFile(plan, format, file) {
  const { sampleRate, channels, limitHz } = format.audio;
  const seconds = (format.frames / format.fps).toFixed(5);
  run('ffmpeg', [
    ...QUIET,
    ...readClip(plan.clip, format.frames / format.fps + 1),
    '-vn',
    '-af',
    [
      'aresample=async=1:first_pts=0',
      `atrim=start=${plan.leadS}`,
      'asetpts=PTS-STARTPTS',
      // Through a rate of twice the limit and back: a steep cut at the limit.
      `aresample=${limitHz * 2}`,
      `aresample=${sampleRate}`,
      `aformat=channel_layouts=${channels === 1 ? 'mono' : 'stereo'}`,
      'apad',
      `atrim=end=${seconds}`,
    ].join(','),
    '-c:a',
    'pcm_f32le',
    file,
  ]);
  return file;
}

/** Sound of every clip, and the gain that brings each down to the quietest when asked to. */
export function clipSounds(plan, workDir, matchLoudness) {
  if (!plan.format.audio) {
    return plan.clips.map(() => null);
  }
  const sounds = plan.clips.map((clip, index) => ({
    file: soundFile(clip, plan.format, join(workDir, `sound-${index}.wav`)),
    gainDb: 0,
  }));
  if (matchLoudness) {
    // ebur128 reads -70 LUFS for silence, which no gain should chase.
    const levels = sounds.map(({ file }) => analyzeAudio(file).integratedLufs ?? -70);
    const quietest = Math.min(...levels.filter((level) => level > -70));
    for (const [index, sound] of sounds.entries()) {
      sound.gainDb = levels[index] > -70 ? Number((quietest - levels[index]).toFixed(2)) : 0;
    }
  }
  return sounds;
}

/** Writes one clip in the set's format; returns what that did to it, for the key. */
function encodeClip(plan, format, sound, file, workDir) {
  const { clip, crop, first } = plan;
  const passLog = join(workDir, 'pass');
  const pick = plan.uneven
    ? `fps=${format.rateText}`
    : `select='gte(n,${first})*not(mod(n-${first},${plan.keptEvery}))'`;
  const filter = [
    pick,
    `setpts=N/(${format.rateText})/TB`,
    `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`,
    `scale=${format.width}:${format.height}:flags=lanczos:in_color_matrix=${clip.matrix}:in_range=${clip.range}:out_color_matrix=bt709:out_range=tv`,
    'setsar=1',
    'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    'format=yuv420p',
  ].join(',');
  const encode = (pass) =>
    run('ffmpeg', [
      '-y',
      '-hide_banner',
      '-nostats',
      ...readClip(clip, clip.frames / clip.rate.value + 1),
      ...(sound && pass === 2 ? ['-i', sound.file] : []),
      '-map',
      '0:v:0',
      '-vf',
      filter,
      '-r',
      format.rateText,
      '-frames:v',
      String(format.frames),
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-threads',
      '2',
      '-b:v',
      `${format.videoKbps}k`,
      '-ssim',
      '1',
      '-pass',
      String(pass),
      '-passlogfile',
      passLog,
      ...(sound && pass === 2
        ? [
            '-map',
            '1:a:0',
            '-af',
            `volume=${sound.gainDb}dB`,
            '-c:a',
            'aac',
            '-b:a',
            `${format.audio.kbps}k`,
          ]
        : []),
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      '-movflags',
      '+faststart',
      ...(pass === 1 ? ['-f', 'null', '-'] : [file]),
    ]).stderr;
  encode(1);
  const report = encode(2);
  rmSync(`${passLog}-0.log`, { force: true });
  rmSync(`${passLog}-0.log.mbtree`, { force: true });
  return {
    was: {
      width: clip.width,
      height: clip.height,
      fileFps: Number(clip.rate.value.toFixed(3)),
      newFramesPerSecond: Number((clip.rate.value / clip.cadence.every).toFixed(3)),
      videoKbps: clip.videoKbps,
      colour: `${clip.matrix} ${clip.range}`,
      audio: clip.audio ?? null,
    },
    crop,
    frames: plan.uneven ? 'uneven' : `every ${plan.keptEvery} from ${first}`,
    gainDb: sound?.gainDb ?? null,
    repeatedFrames: repeatedShare(frameChanges(['-i', file], format)),
    ssim: Number(SSIM.exec(report)?.[1] ?? Number.NaN),
  };
}

/**
 * Encode every clip of a set at one common bitrate, raised until each keeps LEAST_SSIM of its
 * picture. `videoKbps` fixes the rate instead; a clip that then falls short stops the run. Returns
 * each entry's changes and writes the rate used into `format`.
 */
export function encodeClips(entries, format, workDir, videoKbps) {
  const most = videoKbps ?? Math.ceil((MOST_KBPS_PER_KPIXEL * format.width * format.height) / 1000);
  for (;;) {
    const changes = entries.map(({ clip, sound, file }) =>
      encodeClip(clip, format, sound, file, workDir)
    );
    const worst = Math.min(...changes.map(({ ssim }) => ssim));
    if (worst >= LEAST_SSIM) {
      return changes;
    }
    if (!(format.videoKbps < most)) {
      const kept = entries.map(({ clip }, index) => `${clip.clip.path} ${changes[index].ssim}`);
      throw new Error(
        `At ${format.videoKbps} kbit/s a clip keeps less than ${LEAST_SSIM} of its picture, so the set would judge the compression: ${kept.join(', ')}`
      );
    }
    format.videoKbps = Math.min(most, Math.ceil(format.videoKbps * 1.5));
  }
}

/** The shared shape and size of a still set, and each still with its crop. */
export function planStills(entries, { maxHeight, shape: forcedShape }) {
  const stills = entries.map(openInput);
  const { shape, crops } = chooseShape(stills, forcedShape);
  const same = crops.every(
    (crop) => crop.width === crops[0].width && crop.height === crops[0].height
  );
  return {
    format: {
      ...sizeWithin(shape, crops, same ? 1 : STILL_SCALE, maxHeight),
      shape: shapeName(shape),
    },
    stills: stills.map((still, index) => ({ ...still, crop: crops[index] })),
  };
}

/** Filter that brings one still to the set's shape, size and colour detail. */
export function stillFilter(crop, format) {
  return `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y},scale=${format.width}:${format.height}:flags=lanczos:out_range=tv,setsar=1,format=yuv420p`;
}
