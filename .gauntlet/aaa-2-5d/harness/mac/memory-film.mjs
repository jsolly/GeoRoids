// The recorder that does not slow the game: the tab's pictures go uncompressed into a ring of
// memory while the scene plays, and are encoded only once it is over. A Mac runner's hardware
// H.264 encoder manages 47 pictures a second of 1440x900 with nothing else running, so any
// recorder that encodes live drops frames.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../util.mjs';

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
  // Each stream's own clock against the wall clock: the quickest delivery is the best estimate.
  const lag = { picture: Number.POSITIVE_INFINITY, sound: Number.POSITIVE_INFINITY };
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
        ring = Array.from({ length: slots }, () => ({ time: -1, bytes: new Uint8Array(size).fill(1) }));
      }
      lag.picture = Math.min(lag.picture, wall() - frame.timestamp);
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
      lag.sound = Math.min(lag.sound, wall() - data.timestamp - data.duration);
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
      sound.push({ timestamp, sampleRate, samples, arrived: wall() });
      data.close();
    }
    reader.cancel().catch(() => undefined);
  }

  /** The sub-slot shift (µs) that leaves the fewest pictures sharing a slot. */
  function choosePhase(times) {
    let best = { phase: 0, filled: 0 };
    for (let step = 0; step < 16; step++) {
      const phase = ((step / 16) * 1e6) / FPS;
      const filled = new Set(times.map((time) => Math.round(((time + phase) * FPS) / 1e6))).size;
      if (filled > best.filled) {
        best = { phase, filled };
      }
    }
    return best.phase;
  }

  /**
   * Every sample at its own time: the sound card's clock misses a beat when the machine is
   * starved, and chunks merely laid end to end would slide the rest of the sound early.
   */
  function layOutSound() {
    const { timestamp: from, sampleRate } = sound[0];
    const place = (chunk) => Math.round(((chunk.timestamp - from) * sampleRate) / 1e6);
    const last = sound.at(-1);
    const samples = new Float32Array((place(last) + last.samples.length / 2) * 2);
    let missing = 0;
    let end = 0;
    for (const chunk of sound) {
      // Under 2 ms is the clocks' rounding, not a gap.
      const at = Math.abs(place(chunk) - end) < sampleRate * 0.002 ? end : place(chunk);
      missing += Math.max(0, at - end);
      if (at * 2 + chunk.samples.length <= samples.length) {
        samples.set(chunk.samples, at * 2);
      }
      end = at + chunk.samples.length / 2;
    }
    return { samples, missingMs: Math.round((missing * 1000) / sampleRate) };
  }

  async function encode(clipS, bitrate) {
    const pictures = ring.filter(({ time }) => time >= 0).sort((a, b) => a.time - b.time);
    const last = pictures.at(-1).time;
    const kept = pictures.filter(({ time }) => time >= last - clipS * 1e6);
    const phase = choosePhase(kept.map(({ time }) => time));
    const slotOf = (time) => Math.round(((time + phase) * FPS) / 1e6);
    const first = slotOf(kept[0].time);
    const slots = Array.from({ length: slotOf(last) - first + 1 }, () => null);
    for (const picture of kept) {
      slots[slotOf(picture.time) - first] = picture;
    }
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
    let current = slots[0];
    let repeated = 0;
    for (const [index, picture] of slots.entries()) {
      repeated += picture === null ? 1 : 0;
      current = picture ?? current;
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
      startEpoch: ((first * 1e6) / FPS - phase + lag.picture) / 1000,
      slots: slots.length,
      repeated,
      pictures: kept.length,
    };
  }

  self.addEventListener('message', async ({ data }) => {
    if (data.pictures) {
      Promise.all([
        takePictures(data.pictures, data.slots),
        ...(data.sound ? [takeSound(data.sound)] : []),
      ]).catch((error) => self.postMessage({ error: String(error) }));
      return;
    }
    running = false;
    try {
      const film = await encode(data.clipS, data.bitrate);
      const soundTimes = sound.map(({ timestamp, samples, arrived }) => [
        timestamp,
        samples.length / 2,
        Math.round(arrived - sound[0].arrived),
      ]);
      const track =
        sound.length > 0
          ? { samples: new Blob(sound.map(({ samples }) => samples)), missingMs: null }
          : null;
      self.postMessage({
        ...film,
        sound: new Blob(track ? [track.samples] : []),
        soundEpoch: sound.length > 0 ? (sound[0].timestamp + lag.sound) / 1000 : null,
        sampleRate: sound[0]?.sampleRate ?? null,
        soundTimes,
        about: { soundMissingMs: track?.missingMs, format: layout.format, taken, copyMs: copyMs / taken, lagMs: { picture: lag.picture / 1000, sound: lag.sound / 1000 } },
      });
    } catch (error) {
      self.postMessage({ error: String(error?.stack ?? error) });
    }
  });
}

/** Runs in the page. */
async function start({ source, width, height, slots }) {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { width, height, frameRate: 60, cursor: 'never' },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
  });
  const [track] = stream.getVideoTracks();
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
  const pictures = new MediaStreamTrackProcessor({ track, maxBufferSize: 8 }).readable;
  const sound = soundTrack
    ? new MediaStreamTrackProcessor({ track: soundTrack, maxBufferSize: 100 }).readable
    : null;
  worker.postMessage({ pictures, sound, slots }, [pictures, sound].filter(Boolean));
  return { settings: track.getSettings(), sound: soundTrack !== undefined };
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
  about.delivered = film.track.stats?.toJSON?.() ?? null;
  film.track.stop();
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

export function memoryRecorder() {
  let clipS = 8;
  let bitrate = 0;
  return {
    async start(page, options) {
      ({ clipS, bitrate } = options);
      return await page.evaluate(start, {
        ...options.size,
        source: `(${filmWorker})()`,
        slots: Math.ceil((clipS + 0.5) * 62),
      });
    },
    async stop(page, dir) {
      const { pictureBytes, soundBytes, soundTimes, ...about } = await page.evaluate(stop, {
        clipS,
        bitrate,
      });
      writeFileSync(join(dir, '..', 'sound-times.json'), JSON.stringify(soundTimes));
      const picture = join(dir, 'picture.h264');
      writeFileSync(picture, await pull(page, 'picture', pictureBytes));
      const file = join(dir, 'raw.mov');
      const sound = join(dir, 'sound.f32');
      const input = ['-y', '-v', 'error', '-r', '60', '-f', 'h264', '-i', picture];
      if (soundBytes > 0) {
        writeFileSync(sound, await pull(page, 'sound', soundBytes));
        input.push(
          ...['-ss', Math.max(0, (about.startEpoch - about.soundEpoch) / 1000).toFixed(4)],
          ...['-f', 'f32le', '-ar', String(about.sampleRate), '-ac', '2', '-i', sound]
        );
      }
      run('ffmpeg', [
        ...[...input, '-c:v', 'copy', '-c:a', 'pcm_s16le', '-shortest'],
        // The raw stream carries no times of its own: one picture every 1/60 s.
        ...['-bsf:v', 'setts=ts=N/(60*TB):duration=1/(60*TB)', file],
      ]);
      return { ...about, file };
    },
  };
}
