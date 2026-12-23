// A recorder's own sound/picture offset: a page flashes white and plays a click in the
// same animation frame, filmed and finished as record.mjs does it.
//
//   node mac/av-check.mjs --out DIR [--seconds 12] [--recorder screen|tab]
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { launchBrowser, openPage, PROFILES } from '../browser.mjs';
import { ensureDir, numArg, parseArgs, run, sleep } from '../util.mjs';
import { countPictures, finishClip, pictureTimes } from './film.mjs';
import { RECORDER_ARGS, RECORDERS } from './recorders.mjs';

const RATE = 48_000;
const YAVG = /pts_time:([\d.]+)|YAVG=([\d.]+)/gu;

/** Runs in the page once it has been clicked. */
function flashAndClick() {
  const context = new AudioContext();
  const hum = context.createOscillator();
  const level = context.createGain();
  level.gain.value = 0.002;
  hum.connect(level).connect(context.destination);
  hum.start();
  const click = context.createBuffer(1, 1440, context.sampleRate);
  click.getChannelData(0).forEach((_, index, data) => {
    data[index] = index % 24 < 12 ? 0.8 : -0.8;
  });
  let next = performance.now() + 1000;
  const mover = document.body.appendChild(document.createElement('i'));
  mover.style.cssText = 'position:fixed;top:50%;width:40px;height:40px;background:#555';
  const tick = (now) => {
    // Something always moves, as in the game, so the recorder gets every frame.
    mover.style.left = `${(now / 4) % 1000}px`;
    if (now >= next) {
      next = now + 700 + Math.random() * 300;
      document.body.style.background = '#fff';
      const source = context.createBufferSource();
      source.buffer = click;
      source.connect(context.destination);
      source.start();
      setTimeout(() => {
        document.body.style.background = '#000';
      }, 120);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function flashes(file) {
  const { stdout } = run('ffmpeg', [
    ...['-v', 'error', '-i', file, '-an', '-vf'],
    ...['signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'],
  ]);
  const found = [];
  let time = 0;
  let bright = false;
  for (const [, at, level] of stdout.matchAll(YAVG)) {
    time = at === undefined ? time : Number(at);
    if (level !== undefined) {
      if (Number(level) > 128 && !bright) {
        found.push(time);
      }
      bright = Number(level) > 128;
    }
  }
  return found;
}

function clicks(file) {
  const { stdout } = run(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'],
    { encoding: 'buffer' }
  );
  const samples = new Float32Array(Uint8Array.from(stdout).buffer);
  const found = [];
  for (let index = 0; index < samples.length; index++) {
    if (Math.abs(samples[index]) > 0.2) {
      found.push(index / RATE);
      index += RATE / 4;
    }
  }
  return found;
}

const options = parseArgs(process.argv.slice(2));
const out = ensureDir(resolve(options.out));
const work = ensureDir(join(out, '.work'));
const { browser } = await launchBrowser({ headed: true, args: RECORDER_ARGS });
const { page } = await openPage(browser, PROFILES.desktop);
await page.route('**/*', (route) =>
  route.fulfill({ contentType: 'text/html', body: '<body style="margin:0;background:#000">' })
);
await page.goto('http://localhost/');
await page.mouse.click(5, 5);
await page.evaluate(flashAndClick);
await sleep(1000);
const recorder = RECORDERS[options.recorder ?? 'screen']();
await recorder.start(page, {
  ...{ size: PROFILES.desktop.video, bitrate: 20e6, clipS: 10, dir: work },
});
await sleep(numArg(options.seconds, 12) * 1000);
await recorder.hold(page);
const film = await recorder.stop(page, work);
await browser.close();
const clip = join(out, 'av-check.mp4');
const times = pictureTimes(film.file);
const came = finishClip({ raw: film.file, out: clip, startS: 0.5, durationS: times.at(-1) - 0.5 });
rmSync(work, { recursive: true, force: true });
const { file: _file, slots: _slots, ...about } = film;
const report = { about };
const heard = clicks(clip);
const gaps = flashes(clip)
  .map((flash) => heard.find((at) => Math.abs(at - flash) < 0.3) - flash)
  .filter(Number.isFinite)
  .map((gap) => Math.round(gap * 1000))
  .sort((a, b) => a - b);
report.soundAfterPictureMs = gaps;
report.median = gaps[Math.floor(gaps.length / 2)];
report.pictures = countPictures(clip, came);
process.stdout.write(`AV ${options.recorder ?? 'screen'} ${JSON.stringify(report)}\n`);
