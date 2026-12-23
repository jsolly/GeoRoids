// Ways to film a live page at 60 pictures a second. Each is { start(page, options), stop(page) };
// `stop` writes the film and returns { file, startEpoch } on the page's wall clock.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../util.mjs';
import { memoryRecorder } from './memory-film.mjs';
import { screenRecorder } from './screen-film.mjs';

/** Chromium flags the `tab` recorder needs: accept the page's request to film its own tab. */
export const RECORDER_ARGS = ['--auto-accept-this-tab-capture'];

/**
 * Runs in the page. Films the tab (canvas and page HUD alike) or only the game's canvas, with the
 * audio tap's own stream (browser.mjs `installAudioTap`) as the sound track, so one recorder puts
 * picture and sound on one clock. On a Mac the H.264 encoder is the graphics card's.
 */
async function startFilm({ source, width, height, bitrate }) {
  let picture;
  if (source === 'tab') {
    picture = await navigator.mediaDevices.getDisplayMedia({
      video: { width, height, frameRate: 60, cursor: 'never' },
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
    });
  } else {
    picture = document.querySelector('#gameCanvas').captureStream(60);
  }
  const [track] = picture.getVideoTracks();
  const sound = (window.__harnessAudio?.recordings ?? []).flatMap((recording) =>
    recording.recorder.stream.getAudioTracks()
  );
  const chunks = [];
  const recorder = new MediaRecorder(new MediaStream([track, ...sound.slice(-1)]), {
    mimeType: sound.length > 0 ? 'video/mp4;codecs=avc1.640033,opus' : 'video/mp4;codecs=avc1.640033',
    videoBitsPerSecond: bitrate,
    audioBitsPerSecond: 256_000,
  });
  recorder.addEventListener('dataavailable', (event) => chunks.push(event.data));
  window.__film = { recorder, chunks, track, errors: [] };
  recorder.addEventListener('error', (event) => window.__film.errors.push(String(event.error)));
  const startEpoch = performance.timeOrigin + performance.now();
  recorder.start(1000);
  return { startEpoch, settings: track.getSettings(), sound: sound.length };
}

/** Runs in the page: end the film and hold it as one blob. */
async function stopFilm() {
  const film = window.__film;
  await new Promise((resolve) => {
    film.recorder.addEventListener('stop', resolve, { once: true });
    film.recorder.stop();
  });
  film.track.stop();
  film.blob = new Blob(film.chunks);
  return { bytes: film.blob.size, errors: film.errors, stats: film.track.stats?.toJSON?.() ?? null };
}

/** Runs in the page: one slice of the film as base64. */
async function readFilm({ from, to }) {
  const bytes = new Uint8Array(await window.__film.blob.slice(from, to).arrayBuffer());
  return bytes.toBase64();
}

const SLICE = 8 * 1024 * 1024;

function filmRecorder(source) {
  let started = null;
  return {
    async start(page, { size, bitrate }) {
      started = await page.evaluate(startFilm, { source, ...size, bitrate });
      return started;
    },
    async stop(page, dir) {
      const { bytes, ...about } = await page.evaluate(stopFilm);
      const parts = [];
      for (let from = 0; from < bytes; from += SLICE) {
        const part = await page.evaluate(readFilm, { from, to: Math.min(bytes, from + SLICE) });
        parts.push(Buffer.from(part, 'base64'));
      }
      const file = join(dir, 'raw.mp4');
      writeFileSync(file, Buffer.concat(parts));
      return { ...about, file, startEpoch: started.startEpoch };
    },
  };
}

/** Playwright's own recorder: JPEG screencast frames into its VP9 ffmpeg, asked for 60 a second. */
function playwrightRecorder() {
  let file = null;
  let startEpoch = 0;
  return {
    async start(page, { size, dir }) {
      file = join(dir, 'raw.webm');
      startEpoch = Date.now();
      await page.screencast.start({ path: file, size, fps: 60, quality: 90 });
      return { startEpoch };
    },
    async stop(page) {
      await page.screencast.stop();
      return { file, startEpoch };
    },
  };
}

/** The DevTools screencast alone: every JPEG kept in memory, made into a film afterwards. */
function jpegRecorder() {
  const frames = [];
  return {
    async start(page, { size }) {
      await page.screencast.start({
        size,
        fps: 60,
        quality: 90,
        onFrame: ({ data, timestamp }) => {
          frames.push({ data, timestamp });
        },
      });
      return {};
    },
    async stop(page, dir) {
      await page.screencast.stop();
      const list = [];
      for (const [index, { data, timestamp }] of frames.entries()) {
        const name = `frame-${index}.jpg`;
        writeFileSync(join(dir, name), data);
        const next = frames[index + 1]?.timestamp ?? timestamp + 17;
        list.push(`file '${name}'\nduration ${(Math.max(1, next - timestamp) / 1000).toFixed(6)}`);
      }
      writeFileSync(join(dir, 'frames.txt'), `${list.join('\n')}\n`);
      const file = join(dir, 'raw.mp4');
      run('ffmpeg', [
        ...['-y', '-v', 'error', '-f', 'concat', '-i', join(dir, 'frames.txt')],
        ...['-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12'],
        ...['-video_track_timescale', '90000', '-pix_fmt', 'yuv420p', file],
      ]);
      return { file, startEpoch: frames[0]?.timestamp ?? 0 };
    },
  };
}

export const RECORDERS = {
  memory: memoryRecorder,
  screen: () => screenRecorder('stream'),
  'screen-old': () => screenRecorder('input'),
  tab: () => filmRecorder('tab'),
  canvas: () => filmRecorder('canvas'),
  playwright: playwrightRecorder,
  jpeg: jpegRecorder,
};
