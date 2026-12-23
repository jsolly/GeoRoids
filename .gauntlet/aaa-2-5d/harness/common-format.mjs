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

/** Frame rates this close count as whole multiples: 60 and 29.97 differ by 1 in 1000. */
const RATE_TOLERANCE = 0.005;
const MOTION_WIDTH = 320;
/** Mean brightness change (0-255) that proves a scene moves enough to tell new frames from repeats. */
const MOVING = 0.3;
/** A repeated frame changes this much less than a new one; compression keeps it above zero. */
const REPEAT = 0.1;

/** Shapes this close (16:10 against 1152x719) count as one. */
const SHAPE_TOLERANCE = 0.005;
/** A crop that takes more of the picture than this is another picture, HUD or not. */
const MAX_CROP = 0.2;
const DETAIL_WIDTH = 480;
const DETAIL_FRAMES = 24;
/** An edge that holds its place this many samples in a row, a quarter of the clip, stands still. */
const STANDING_RUN = 6;
/** Brightness step between neighbouring pixels that counts as a drawn edge. */
const EDGE = 16;
/**
 * Share of a cropped strip covered by edges that stand still: a HUD. Our clips and the references
 * measure 1.3% and up where a panel or an icon sits, and at most 0.8% where none does.
 */
const HUD_SHARE = 0.01;

/**
 * Sound above 15 kHz goes from every clip: the reference clips were compressed on a video site
 * that removes it from about 16 kHz up, ours were not, and a spectrogram shows the difference.
 */
const SOUND_LIMIT_HZ = 15_000;
/**
 * Picture bits every set gets at least, in kbit/s per 1000 pixels. One quiet reference has only 560
 * kbit/s; at that rate our clip beside it lost four times what the reference lost (SSIM 0.956
 * against 0.992), and from 1100 up at 1152x720 it keeps 0.977 or more.
 */
const LEAST_KBPS_PER_KPIXEL = 1.3;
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

function measureClip(entry, maxS) {
  const streams = probeStreams(entry.path);
  const video = streams.find((stream) => stream.codec_type === 'video');
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const rate = ratio(video.r_frame_rate);
  const steady = Math.abs(ratio(video.avg_frame_rate).value / rate.value - 1) < 4 * RATE_TOLERANCE;
  const wanted = Math.min(maxS, entry.end === undefined ? maxS : entry.end - (entry.start ?? 0));
  const picture = { width: video.width, height: video.height };
  const read = readClip(entry, wanted);
  const changes = frameChanges(read, picture);
  if (changes.length === 0) {
    throw new Error(`${entry.path} has no moving picture in the chosen seconds`);
  }
  return {
    ...entry,
    ...picture,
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

/** 1 where a drawn edge sits, per pixel of a gray frame. */
function edgeMask(frame, width, height) {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const at = y * width + x;
      if (
        Math.abs(frame[at] - frame[at + 1]) > EDGE ||
        Math.abs(frame[at] - frame[at + width]) > EDGE
      ) {
        mask[at] = 1;
      }
    }
  }
  return mask;
}

/**
 * Where an input's drawing stands still. The world of a moving game slides under its HUD, so an
 * edge that holds its place for a quarter of the clip is HUD, label or logo; an icon shown for only
 * part of a trailer still counts. A still has one frame, so there every edge counts.
 */
function standingDetail(read, picture, everyS) {
  const width = DETAIL_WIDTH;
  const height = even((width * picture.height) / picture.width);
  const pick = everyS ? `fps=1/${everyS.toFixed(5)},` : '';
  const masks = grayFrames(read, `${pick}scale=${width}:${height}:flags=area`, width, height).map(
    (frame) => edgeMask(frame, width, height)
  );
  const wanted = Math.min(STANDING_RUN, masks.length);
  const standing = new Uint8Array(width * height);
  for (let at = 0; at < standing.length; at++) {
    let held = 0;
    for (const mask of masks) {
      held = mask[at] ? held + 1 : 0;
      if (held >= wanted) {
        standing[at] = 1;
        break;
      }
    }
  }
  return { standing, width, height };
}

/** The centred crop of a picture to a shape, and how much standing detail each cut strip held. */
function cropTo(input, shape) {
  const { width, height } = input;
  const wide = width / height > shape * (1 + SHAPE_TOLERANCE);
  const tall = width / height < shape * (1 - SHAPE_TOLERANCE);
  const crop = {
    width: wide ? Math.min(width, Math.round(height * shape)) : width,
    height: tall ? Math.min(height, Math.round(width / shape)) : height,
  };
  // Even offsets: colour is stored at half resolution.
  crop.x = even((width - crop.width) / 2);
  crop.y = even((height - crop.height) / 2);
  const lost = 1 - (crop.width * crop.height) / (width * height);
  const { detail } = input;
  const depth = wide
    ? Math.round((crop.x / width) * detail.width)
    : Math.round((crop.y / height) * detail.height);
  const strips = {};
  if ((wide || tall) && depth > 0) {
    const [near, far] = wide ? ['left', 'right'] : ['top', 'bottom'];
    const share = (inside) => {
      let hits = 0;
      let size = 0;
      for (let at = 0; at < detail.standing.length; at++) {
        if (inside(wide ? at % detail.width : Math.floor(at / detail.width))) {
          hits += detail.standing[at];
          size++;
        }
      }
      return Number((hits / size).toFixed(4));
    };
    const end = wide ? detail.width : detail.height;
    strips[near] = share((position) => position < depth);
    strips[far] = share((position) => position >= end - depth);
  }
  return { ...crop, lost: Number(lost.toFixed(3)), strips };
}

function describeCrop(input, crop) {
  const strips = Object.entries(crop.strips).map(
    ([side, share]) => `${side} strip ${(share * 100).toFixed(1)}% fixed drawing`
  );
  return `  ${input.path}: loses ${(crop.lost * 100).toFixed(0)}% of the picture (${strips.join(', ')})`;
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

function describeShape({ shape, harmful }) {
  return [
    ` at ${shapeName(shape)}`,
    ...harmful.map(({ input, crop }) => describeCrop(input, crop)),
  ];
}

/**
 * The shared shape: one the inputs already have (or --shape), reached by cropping only. Padding
 * would keep the source's shape on show. The shape that cuts the least fixed drawing wins, then the
 * one that cuts the least picture. `harmful` lists crops that lose a HUD or too much picture.
 * Returns every shape, best first.
 */
function chooseShape(inputs, forced) {
  const match = forced === undefined ? null : SHAPE.exec(forced);
  if (forced !== undefined && !match) {
    throw new Error(`--shape wants W:H such as 16:9, got ${forced}`);
  }
  const shapes = match
    ? [Number(match[1]) / Number(match[2])]
    : inputs
        .map(({ width, height }) => width / height)
        .filter(
          (shape, index, all) =>
            all.findIndex((other) => Math.abs(other / shape - 1) <= SHAPE_TOLERANCE) === index
        );
  const options = shapes.map((shape) => {
    const crops = inputs.map((input) => cropTo(input, shape));
    const harmful = inputs
      .map((input, index) => ({ input, crop: crops[index] }))
      .filter(
        ({ crop }) =>
          crop.lost > MAX_CROP || Object.values(crop.strips).some((share) => share > HUD_SHARE)
      );
    const detail = crops.flatMap((crop) => Object.values(crop.strips)).reduce((a, b) => a + b, 0);
    const lost = crops.reduce((sum, crop) => sum + crop.lost, 0);
    return { shape, crops, harmful, detail, lost };
  });
  options.sort(
    (a, b) => a.harmful.length - b.harmful.length || a.detail - b.detail || a.lost - b.lost
  );
  return options;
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

/**
 * Plans the common format of a clip set. Throws, naming the files, when frames cannot drop evenly
 * or when every shared shape would cut a HUD; `notes` says what a lead should know otherwise.
 */
export function planClips(entries, { maxS, fps, shape, allowCut, videoKbps }) {
  const clips = entries.map((entry) => measureClip(entry, maxS));
  const timing = chooseFrames(clips, fps);
  const seconds = timing.frames / timing.fps;
  for (const clip of clips) {
    clip.detail = standingDetail(readClip(clip, seconds), clip, seconds / DETAIL_FRAMES);
  }
  const options = chooseShape(clips, shape);
  const [best] = options;
  if (best.harmful.length > 0 && !allowCut) {
    throw new Error(
      [
        'No shared shape leaves every HUD whole:',
        ...options.flatMap(describeShape),
        "Record ours in the references' shape, pick references in ours, or accept the cut with --allow-cut.",
      ].join('\n')
    );
  }
  const silent = clips.filter((clip) => !clip.audio);
  const lowest = (values) => {
    const known = values.filter((value) => value !== null);
    return known.length > 0 ? Math.min(...known) : null;
  };
  const size = sizeWithin(best.shape, best.crops);
  const leastKbps = Math.ceil((LEAST_KBPS_PER_KPIXEL * size.width * size.height) / 1000);
  const format = {
    ...size,
    shape: shapeName(best.shape),
    fps: Number(timing.fps.toFixed(3)),
    rateText: timing.rateText,
    frames: timing.frames,
    seconds: Number(seconds.toFixed(3)),
    videoKbps: videoKbps ?? Math.max(leastKbps, lowest(clips.map((clip) => clip.videoKbps)) ?? 0),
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
    ...(best.harmful.length > 0
      ? ['--allow-cut: these lose fixed drawing or much picture', ...describeShape(best)]
      : []),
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
    clips: timing.plans.map((plan, index) => ({ ...plan, crop: best.crops[index] })),
  };
}

function soundFile(plan, format, file) {
  const { sampleRate, channels, limitHz } = format.audio;
  const start = (plan.first / plan.clip.rate.value).toFixed(5);
  const seconds = (format.frames / format.fps).toFixed(5);
  run('ffmpeg', [
    ...QUIET,
    ...readClip(plan.clip, format.frames / format.fps + 1),
    '-vn',
    '-af',
    [
      'aresample=async=1:first_pts=0',
      `atrim=start=${start}`,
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
export function encodeClip(plan, format, sound, file, workDir) {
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
 * The shared shape and size of a still set. One frame cannot tell a HUD from the world, so
 * `refusal` (or null) can be a false alarm: a person looks at the cut and decides.
 */
export function planStills(entries, { maxHeight, shape }) {
  const stills = entries.map((entry) => {
    const stream = probeStreams(entry.path).find((candidate) => candidate.codec_type === 'video');
    const picture = { width: stream.width, height: stream.height };
    return { ...entry, ...picture, detail: standingDetail(['-i', entry.path], picture) };
  });
  const options = chooseShape(stills, shape);
  const [best] = options;
  const same = best.crops.every(
    (crop) => crop.width === best.crops[0].width && crop.height === best.crops[0].height
  );
  return {
    format: {
      ...sizeWithin(best.shape, best.crops, same ? 1 : STILL_SCALE, maxHeight),
      shape: shapeName(best.shape),
    },
    stills,
    options,
    refusal:
      best.harmful.length > 0
        ? ['Every shared shape cuts something drawn:', ...options.flatMap(describeShape)].join('\n')
        : null,
  };
}

/** Filter that brings one still to the set's shape, size and colour detail. */
export function stillFilter(crop, format) {
  return `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y},scale=${format.width}:${format.height}:flags=lanczos:out_range=tv,setsar=1,format=yuv420p`;
}
