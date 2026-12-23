// The recorder that does not slow the game: the tab's pictures go uncompressed into a ring of
// memory while the scene plays, and are encoded only once it is over. A Mac runner's hardware
// H.264 encoder manages 47 pictures a second of 1440x900 with nothing else running, so any
// recorder that encodes live drops frames.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../util.mjs';
import { slotPictures } from './slots.mjs';

/**
 * Runs in a worker of the page. Copies each picture into the ring and every sound sample into a
 * list. On `stop` it puts the pictures in 1/60 s slots (a slot nobody drew for repeats the last
 * picture) and encodes them.
 */
function filmWorker() {
  const FPS = 60;
  let ring = [];
  let layout = null;
  let taken = 0;
  let copyMs = 0;
  let running = true;
  const sound = [];
  // A stream's own clock against the wall clock: the quickest delivery is the best estimate.
  let pictureLag = Number.POSITIVE_INFINITY;
  const wall = () => (performance.timeOrigin + performance.now()) * 1000;

  async function takePictures(stream, slots) {
    const reader = stream.getReader();
    while (running) {
      const { done, value: frame } = await reader.read();
      if (done) {
        break;
      }
      const size = frame.allocationSize();
      // A tab's first pictures can come at another size, before the recorder's own applies.
      if (layout?.size !== size) {
        taken = 0;
        layout = {
          size,
          format: frame.format,
          codedWidth: frame.visibleRect.width,
          codedHeight: frame.visibleRect.height,
          colorSpace: frame.colorSpace.toJSON(),
        };
        // Touched now, so the first pictures do not pay for the memory.
        ring = Array.from({ length: slots }, () => ({
          time: -1,
          bytes: new Uint8Array(size).fill(1),
        }));
      }
      pictureLag = Math.min(pictureLag, wall() - frame.timestamp);
      const begun = performance.now();
      const slot = ring[taken % ring.length];
      slot.planes = await frame.copyTo(slot.bytes);
      slot.time = frame.timestamp;
      copyMs += performance.now() - begun;
      taken++;
      frame.close();
    }
    reader.cancel().catch(() => undefined);
  }

  async function takeSound(stream) {
    const reader = stream.getReader();
    while (running) {
      const { done, value: data } = await reader.read();
      if (done) {
        break;
      }
      const arrived = wall() - data.duration;
      const { numberOfFrames, numberOfChannels, sampleRate, timestamp } = data;
      const samples = new Float32Array(numberOfFrames * 2);
      for (let channel = 0; channel < 2; channel++) {
        const plane = new Float32Array(numberOfFrames);
        data.copyTo(plane, {
          planeIndex: Math.min(channel, numberOfChannels - 1),
          format: 'f32-planar',
        });
        for (let index = 0; index < numberOfFrames; index++) {
          samples[index * 2 + channel] = plane[index];
        }
      }
      sound.push({ timestamp, sampleRate, samples, arrived });
      data.close();
    }
    reader.cancel().catch(() => undefined);
  }

  /**
   * Every sample at its own time. A new sound stream opens with a chunk or two on some older
   * clock, then delivers a second of backlog, so time counts from where the clock last jumped
   * back and the quickest delivery after that ties it to the wall clock.
   */
  function layOutSound() {
    const reset = sound.findLastIndex(
      ({ timestamp }, index) => index > 0 && timestamp < sound[index - 1].timestamp
    );
    const chunks = sound.slice(Math.max(0, reset));
    const { timestamp: from, sampleRate } = chunks[0];
    const place = ({ timestamp }) => Math.round(((timestamp - from) * sampleRate) / 1e6);
    const ends = chunks.map((chunk) => place(chunk) + chunk.samples.length / 2);
    const samples = new Float32Array((Math.max(...ends) + sampleRate) * 2);
    let missing = 0;
    let end = 0;
    for (const chunk of chunks) {
      // The stream's times wobble by a few ms; only a longer gap is one.
      const at = Math.abs(place(chunk) - end) < sampleRate * 0.01 ? end : place(chunk);
      missing += Math.max(0, at - end);
      samples.set(chunk.samples, at * 2);
      end = at + chunk.samples.length / 2;
    }
    const lag = Math.min(...chunks.map(({ timestamp, arrived }) => arrived - timestamp));
    return {
      samples: samples.subarray(0, end * 2),
      sampleRate,
      startEpoch: (from + lag) / 1000,
      dropped: sound.length - chunks.length,
      missingMs: Math.round((missing * 1000) / sampleRate),
    };
  }

  async function encode(clipS, bitrate) {
    const pictures = ring.filter(({ time }) => time >= 0).sort((a, b) => a.time - b.time);
    const last = pictures.at(-1).time;
    const kept = pictures.filter(({ time }) => time >= last - clipS * 1e6);
    const { slots, start } = slotPictures(
      kept.map(({ time }) => time),
      FPS
    );
    const chunks = [];
    let failed = null;
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        chunks.push(bytes);
      },
      error: (error) => {
        failed = error;
      },
    });
    const { codedWidth, codedHeight, format, colorSpace } = layout;
    encoder.configure({
      ...{ codec: 'avc1.640033', width: codedWidth, height: codedHeight, framerate: FPS },
      ...{ bitrate, hardwareAcceleration: 'prefer-software', avc: { format: 'annexb' } },
    });
    let current = kept[0];
    let repeated = 0;
    for (const [index, taken] of slots.entries()) {
      repeated += taken < 0 ? 1 : 0;
      current = kept[taken] ?? current;
      const frame = new VideoFrame(current.bytes, {
        ...{ format, codedWidth, codedHeight, colorSpace, layout: current.planes },
        ...{ timestamp: (index * 1e6) / FPS, duration: 1e6 / FPS },
      });
      encoder.encode(frame, { keyFrame: index % FPS === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 8 && failed === null) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      if (failed !== null) {
        throw failed;
      }
    }
    await encoder.flush();
    return {
      picture: new Blob(chunks),
      startEpoch: (start + pictureLag) / 1000,
      slots: slots.length,
      repeated,
      pictures: kept.length,
    };
  }

  self.addEventListener('message', async ({ data }) => {
    if (data.pictures || data.sound) {
      Promise.all([
        ...(data.pictures ? [takePictures(data.pictures, data.slots)] : []),
        ...(data.sound ? [takeSound(data.sound)] : []),
      ]).catch((error) => self.postMessage({ error: String(error) }));
      return;
    }
    running = false;
    if (data.hold) {
      return;
    }
    try {
      const film = layout ? await encode(data.clipS, data.bitrate) : { picture: new Blob([]) };
      const track = sound.length > 0 ? layOutSound() : null;
      self.postMessage({
        ...film,
        sound: new Blob(track ? [track.samples] : []),
        soundEpoch: track?.startEpoch ?? null,
        sampleRate: track?.sampleRate ?? null,
        soundGaps: { droppedChunks: track?.dropped, missingMs: track?.missingMs },
        copies: { taken, meanMs: copyMs / taken, format: layout?.format },
      });
    } catch (error) {
      self.postMessage({ error: String(error?.stack ?? error) });
    }
  });
}

/** Runs in the page: film its own tab, or only listen to the harness's audio tap. */
async function start({ source, tab, slots }) {
  let track = null;
  if (tab) {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { ...tab, frameRate: 60, cursor: 'never' },
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
    });
    track = stream.getVideoTracks()[0];
  }
  const soundTrack = (window.__harnessAudio?.recordings ?? [])
    .flatMap((recording) => recording.recorder.stream.getAudioTracks())
    .at(-1)
    ?.clone();
  const worker = new Worker(URL.createObjectURL(new Blob([source])));
  const film = { track, soundTrack, worker, error: null };
  worker.addEventListener('error', (event) => {
    film.error = event.message;
  });
  worker.addEventListener('message', ({ data }) => {
    film.error = data.error ?? film.error;
  });
  window.__film = film;
  const pictures = track
    ? new MediaStreamTrackProcessor({ track, maxBufferSize: 8 }).readable
    : null;
  const sound = soundTrack
    ? new MediaStreamTrackProcessor({ track: soundTrack, maxBufferSize: 100 }).readable
    : null;
  worker.postMessage({ pictures, sound, slots }, [pictures, sound].filter(Boolean));
  return { settings: track?.getSettings() ?? null, sound: soundTrack !== undefined };
}

/** Runs in the page: stop taking pictures, encode what the ring holds. */
async function stop({ clipS, bitrate }) {
  const film = window.__film;
  if (film.error !== null) {
    throw new Error(film.error);
  }
  const answer = new Promise((resolve, reject) => {
    film.worker.addEventListener('message', ({ data }) =>
      data.error ? reject(new Error(data.error)) : resolve(data)
    );
  });
  film.worker.postMessage({ clipS, bitrate });
  film.done = await answer;
  const { picture, sound, ...about } = film.done;
  about.delivered = film.track?.stats?.toJSON?.() ?? null;
  film.track?.stop();
  return { ...about, pictureBytes: picture.size, soundBytes: sound.size };
}

/** Runs in the page: one slice of a finished part as base64. */
async function read({ part, from, to }) {
  return new Uint8Array(await window.__film.done[part].slice(from, to).arrayBuffer()).toBase64();
}

const SLICE = 8 * 1024 * 1024;

async function pull(page, part, bytes) {
  const parts = [];
  for (let from = 0; from < bytes; from += SLICE) {
    parts.push(Buffer.from(await page.evaluate(read, { part, from, to: from + SLICE }), 'base64'));
  }
  return Buffer.concat(parts);
}

/**
 * How much sooner the audio tap hears a click than each recorder sees the flash drawn with it,
 * from av-check.mjs on macos-15. The sound is moved later by this much.
 */
const SOUND_LEAD_MS = { tab: 44, screen: 45, jpeg: 45 };

/** One constant 60 fps film: the encoded pictures, and the sound from the moment they start. */
export async function muxFilm(
  page,
  dir,
  recorder,
  { startEpoch, soundEpoch, sampleRate, soundBytes }
) {
  const file = join(dir, 'raw.mov');
  const sound = join(dir, 'sound.f32');
  const input = ['-y', '-v', 'error', '-r', '60', '-f', 'h264', '-i', join(dir, 'picture.h264')];
  if (soundBytes > 0) {
    writeFileSync(sound, await pull(page, 'sound', soundBytes));
    const from = (startEpoch - soundEpoch - SOUND_LEAD_MS[recorder]) / 1000;
    input.push(
      ...['-ss', Math.max(0, from).toFixed(4)],
      ...['-f', 'f32le', '-ar', String(sampleRate), '-ac', '2', '-i', sound]
    );
  }
  run('ffmpeg', [
    ...[...input, '-c:v', 'copy', '-c:a', 'pcm_s16le', '-shortest'],
    // The raw stream carries no times of its own: one picture every 1/60 s.
    ...['-bsf:v', 'setts=ts=N/(60*TB):duration=1/(60*TB)', file],
  ]);
  return file;
}

/** The worker's side of a film: `tab` is the picture size, or null to take the sound alone. */
export function startWorker(page, { tab, clipS }) {
  return page.evaluate(start, {
    tab,
    source: `${slotPictures}(${filmWorker})()`,
    slots: Math.ceil((clipS + 0.5) * 62),
  });
}

export const holdWorker = (page) =>
  page.evaluate(() => window.__film.worker.postMessage({ hold: true }));

export const stopWorker = (page, options) => page.evaluate(stop, options);

export function tabRecorder() {
  let clipS = 8;
  let bitrate = 0;
  return {
    start(page, options) {
      ({ clipS, bitrate } = options);
      return startWorker(page, { tab: options.size, clipS });
    },
    hold: holdWorker,
    async stop(page, dir) {
      const { pictureBytes, ...about } = await stopWorker(page, { clipS, bitrate });
      writeFileSync(join(dir, 'picture.h264'), await pull(page, 'picture', pictureBytes));
      return { ...about, file: await muxFilm(page, dir, 'tab', about) };
    },
  };
}
