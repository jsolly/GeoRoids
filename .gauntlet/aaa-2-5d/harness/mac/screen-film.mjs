// The recorder that costs the browser nothing: macOS films the part of the screen the page is on
// (screen-film.swift), while the page only passes on its sound. Needs the runner's 1920x1080
// screen (with-stack.sh sets it) and a headed browser.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { run, sleep } from '../util.mjs';
import { slotPictures } from './slots.mjs';
import { holdWorker, muxFilm, startWorker, stopWorker } from './tab-film.mjs';

const SCREEN = { width: 1920, height: 1080 };

/** Paint the page one flat colour, photograph the screen, and see where that colour is. */
async function findPage(page, dir) {
  const cdp = await page.context().newCDPSession(page);
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  const { width, height } = page.viewportSize();
  // Taller and wider than the page: macOS rounds a window's corners.
  await cdp.send('Browser.setWindowBounds', {
    windowId,
    bounds: { left: 0, top: 0, width: Math.max(560, width + 40), height: height + 130 },
  });
  await cdp.detach();
  await page.evaluate(() => {
    const cover = document.createElement('div');
    cover.id = 'find-page';
    cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#f0f';
    document.documentElement.append(cover);
  });
  await sleep(1500);
  const photo = join(dir, 'screen.png');
  run('screencapture', ['-x', '-t', 'png', photo]);
  await page.evaluate(() => document.querySelector('#find-page').remove());
  const { stdout } = run(
    'ffmpeg',
    [
      ...['-v', 'error', '-i', photo, '-vf', `scale=${SCREEN.width}:${SCREEN.height}`],
      ...['-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
    ],
    { encoding: 'buffer' }
  );
  const found = { left: SCREEN.width, top: SCREEN.height, right: -1, bottom: -1 };
  for (let y = 0; y < SCREEN.height; y++) {
    for (let x = 0; x < SCREEN.width; x++) {
      const at = (y * SCREEN.width + x) * 3;
      if (stdout[at] > 200 && stdout[at + 1] < 80 && stdout[at + 2] > 200) {
        found.left = Math.min(found.left, x);
        found.top = Math.min(found.top, y);
        found.right = Math.max(found.right, x);
        found.bottom = Math.max(found.bottom, y);
      }
    }
  }
  const seen = { width: found.right - found.left + 1, height: found.bottom - found.top + 1 };
  if (seen.width !== width || seen.height !== height) {
    throw new Error(
      `The page is ${width}x${height} but shows as ${JSON.stringify({ found, seen })}`
    );
  }
  return { x: found.left, y: found.top, width, height };
}

export function screenRecorder() {
  let clipS = 8;
  let area = null;
  let camera = null;
  let lines = null;
  let frames = null;
  const nextLine = async () => {
    const { value, done } = await lines.next();
    if (done) {
      throw new Error('screen-film ended without an answer');
    }
    return value;
  };
  return {
    async start(page, options) {
      ({ clipS } = options);
      area = await findPage(page, options.dir);
      frames = join(options.dir, 'frames.nv12');
      camera = spawn(
        join(process.env.MAC_TOOLS, 'screen-film'),
        [
          ...[area.x, area.y, area.width, area.height].map(String),
          ...[String(Math.ceil((clipS + 0.5) * 62)), frames],
        ],
        { stdio: ['pipe', 'pipe', 'inherit'] }
      );
      lines = createInterface({ input: camera.stdout })[Symbol.asyncIterator]();
      await nextLine();
      return { area, ...(await startWorker(page, { tab: null, clipS })) };
    },
    async hold(page) {
      camera.stdin.write('stop\n');
      await holdWorker(page);
    },
    async stop(page, dir) {
      const { times, ...counts } = JSON.parse(await nextLine());
      const from = times.findIndex((time) => time >= times.at(-1) - clipS * 1000);
      const kept = times.slice(from);
      const { slots, start } = slotPictures(
        kept.map((time) => time * 1000),
        60
      );
      const { width, height } = area;
      const encoder = spawn(
        'ffmpeg',
        [
          ...[
            '-y',
            '-v',
            'error',
            '-f',
            'rawvideo',
            '-pix_fmt',
            'nv12',
            '-s',
            `${width}x${height}`,
          ],
          ...[
            '-r',
            '60',
            '-i',
            '-',
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '8',
            '-bf',
            '0',
          ],
          ...['-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709'],
          ...['-color_trc', 'bt709', '-color_range', 'tv', '-f', 'h264', join(dir, 'picture.h264')],
        ],
        { stdio: ['pipe', 'inherit', 'inherit'] }
      );
      const file = openSync(frames, 'r');
      const picture = Buffer.alloc((width * height * 3) / 2);
      for (const index of slots) {
        if (index >= 0) {
          readSync(file, picture, 0, picture.length, (from + index) * picture.length);
        }
        if (!encoder.stdin.write(Buffer.from(picture))) {
          await once(encoder.stdin, 'drain');
        }
      }
      closeSync(file);
      encoder.stdin.end();
      const [status] = await once(encoder, 'close');
      if (status !== 0) {
        throw new Error(`ffmpeg could not encode the screen's pictures: ${status}`);
      }
      const { picture: _picture, pictureBytes: _bytes, ...sound } = await stopWorker(page, {});
      const about = {
        ...sound,
        startEpoch: start / 1000,
        slots: slots.length,
        repeated: slots.filter((index) => index < 0).length,
        pictures: kept.length,
        copies: counts,
      };
      return { ...about, file: await muxFilm(page, dir, 'screen', about) };
    },
  };
}
