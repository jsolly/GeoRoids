// Playwright's own page.screencast, for comparison: Chromium sends every picture as a JPEG.
// `jpeg` keeps them in memory and encodes once the scene is over; `playwright` lets Playwright
// encode them to VP9 as they come.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { run } from '../util.mjs';
import { slotPictures } from './slots.mjs';
import { holdWorker, muxFilm, startWorker, stopWorker } from './tab-film.mjs';

const H264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', '-bf', '0'];

export function jpegRecorder() {
  const pictures = [];
  let clipS = 8;
  return {
    async start(page, options) {
      ({ clipS } = options);
      const about = await startWorker(page, { tab: null, clipS });
      await page.screencast.start({
        ...{ size: options.size, fps: 60, quality: 95 },
        onFrame: ({ data, timestamp }) => {
          pictures.push({ data, time: timestamp });
        },
      });
      return about;
    },
    async hold(page) {
      await page.screencast.stop();
      await holdWorker(page);
    },
    async stop(page, dir) {
      const sorted = pictures.toSorted((a, b) => a.time - b.time);
      const kept = sorted.filter(({ time }) => time >= sorted.at(-1).time - clipS * 1000);
      const { slots, start } = slotPictures(
        kept.map(({ time }) => time * 1000),
        60
      );
      const encoder = spawn(
        'ffmpeg',
        [
          ...['-y', '-v', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', '60', '-i', '-'],
          ...[...H264, '-vf', 'scale=out_range=tv', '-pix_fmt', 'yuv420p', '-f', 'h264'],
          join(dir, 'picture.h264'),
        ],
        { stdio: ['pipe', 'inherit', 'inherit'] }
      );
      let current = kept[0];
      for (const index of slots) {
        current = kept[index] ?? current;
        if (!encoder.stdin.write(current.data)) {
          await once(encoder.stdin, 'drain');
        }
      }
      encoder.stdin.end();
      await once(encoder, 'close');
      const { picture: _picture, pictureBytes: _bytes, ...sound } = await stopWorker(page, {});
      const about = {
        ...sound,
        startEpoch: start / 1000,
        slots: slots.length,
        repeated: slots.filter((index) => index < 0).length,
        pictures: kept.length,
      };
      return { ...about, file: await muxFilm(page, dir, 'jpeg', about) };
    },
  };
}

export function playwrightRecorder() {
  let file = null;
  let startEpoch = 0;
  return {
    async start(page, { size, dir }) {
      file = join(dir, 'raw.webm');
      startEpoch = Date.now();
      await page.screencast.start({ path: file, size, fps: 60 });
      return {};
    },
    hold: (page) => page.screencast.stop(),
    stop(_page, dir) {
      const silent = join(dir, 'raw.mov');
      run('ffmpeg', [
        ...['-y', '-v', 'error', '-i', file, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'],
        ...[...H264, '-c:a', 'pcm_s16le', '-shortest', silent],
      ]);
      return Promise.resolve({ startEpoch, file: silent });
    },
  };
}
