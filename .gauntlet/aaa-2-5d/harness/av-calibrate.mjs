// Measure the capture pipeline's own sound/picture offset: a blank page flashes white and
// plays a noise burst in the same animation frame once a second, recorded exactly the way
// capture.mjs records the game (audio tap, Playwright video, muxClip). The median gap
// between each flash and its burst is the bias every clip carries; subtract it before
// reading a game clip's sync. It grows with machine load (about 0.1 s idle, 0.2 s with
// every core busy on this image), so run it beside a capture, under the same lock.
//
//   node av-calibrate.mjs [--out DIR] [--seconds 9] [--busy N]
//
// `--busy N` keeps N extra cores spinning while it records, to estimate the bias of a
// loaded capture. Prints JSON: flashes, onsets, per-pair gaps and the median bias.
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import process from 'node:process';
import { launchBrowser, openPage, PROFILES } from './browser.mjs';
import { muxClip } from './media.mjs';
import { DEFAULT_OUT_ROOT, ensureDir, intArg, parseArgs } from './util.mjs';

const PAGE = `<html><body style="margin:0;background:#000;width:100vw;height:100vh">
<button id="go" style="position:fixed;left:0;top:0;width:20px;height:20px;opacity:0.01">go</button>
<script>
document.getElementById('go').onclick = () => {
  const context = new AudioContext();
  // A quiet tone keeps the recorded stream continuous between bursts.
  const hum = context.createOscillator();
  const level = context.createGain();
  level.gain.value = 0.003;
  hum.connect(level);
  level.connect(context.destination);
  hum.start();
  let next = performance.now() + 800;
  const burst = () => {
    const length = Math.round(context.sampleRate * 0.03);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
  };
  const tick = (now) => {
    if (now >= next) {
      next += 1000;
      document.body.style.background = '#fff';
      burst();
      setTimeout(() => { document.body.style.background = '#000'; }, 120);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
</script></body></html>`;

function decode(file, ffmpegArgs) {
  return spawnSync('ffmpeg', ['-v', 'error', '-i', file, ...ffmpegArgs, '-'], {
    maxBuffer: 1 << 28,
  }).stdout;
}

/** Times (s) where the 5 ms RMS first crosses a burst-sized level. */
function audioOnsets(file) {
  const raw = decode(file, ['-ac', '1', '-ar', '8000', '-f', 'f32le']);
  const samples = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  const window = 40;
  const onsets = [];
  let above = false;
  for (let start = 0; start + window <= samples.length; start += window) {
    let sum = 0;
    for (let i = start; i < start + window; i++) {
      sum += samples[i] * samples[i];
    }
    const loud = Math.sqrt(sum / window) > 0.05;
    if (loud && !above && (onsets.length === 0 || start / 8000 - onsets.at(-1) > 0.5)) {
      onsets.push(start / 8000);
    }
    above = loud;
  }
  return onsets;
}

/** Times (s) of the frames where the page turns white. */
function whiteFrames(file) {
  const raw = decode(file, ['-vf', 'scale=16:9,format=gray', '-f', 'rawvideo']);
  const size = 16 * 9;
  const flashes = [];
  let previous = 0;
  for (let frame = 0; frame * size < raw.length; frame++) {
    let sum = 0;
    for (let i = frame * size; i < (frame + 1) * size; i++) {
      sum += raw[i];
    }
    const mean = sum / size;
    if (mean > 128 && previous <= 128) {
      flashes.push(frame / 25);
    }
    previous = mean;
  }
  return flashes;
}

const args = parseArgs(process.argv.slice(2));
const out = ensureDir(
  String(args.out ?? join(DEFAULT_OUT_ROOT, `av-calibrate-${Date.now().toString(36)}`))
);
const seconds = intArg(args.seconds, 9);
const busy = intArg(args.busy, 0);
const spinners = Array.from({ length: busy }, () =>
  spawn(process.execPath, ['-e', 'for (;;) Math.sqrt(Math.random());'], { stdio: 'ignore' })
);
try {
  const { browser } = await launchBrowser();
  const opened = await openPage(browser, PROFILES.desktop, { videoDir: join(out, 'raw') });
  await opened.page.setContent(PAGE);
  await opened.page.click('#go');
  const startEpoch = Date.now();
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000)); // records a fixed real-time span
  const endEpoch = Date.now();
  const audio = await opened.page.evaluate(() => window.__harnessAudio.stop());
  const video = opened.page.video();
  await opened.context.close();
  const videoPath = await video.path();
  await browser.close();
  const clip = join(out, 'calibration.mp4');
  muxClip({
    video: videoPath,
    videoStartEpoch: opened.videoStartEpoch,
    audio,
    startEpoch,
    endEpoch,
    out: clip,
    workDir: join(out, 'work'),
  });
  const flashes = whiteFrames(clip);
  const onsets = audioOnsets(clip);
  const gaps = flashes
    .map((flash) => onsets.find((onset) => onset >= flash - 0.4 && onset <= flash + 0.6))
    .map((onset, index) => (onset === undefined ? null : onset - flashes[index]))
    .filter((gap) => gap !== null)
    .sort((a, b) => a - b);
  const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : null;
  const result = {
    clip,
    busyCores: busy,
    flashes,
    onsets,
    gapsS: gaps.map((gap) => Number(gap.toFixed(3))),
    audioLagS: median === null ? null : Number(median.toFixed(3)),
    note: 'audioLagS > 0: the pipeline places sound this much after its picture; video frames are 40 ms apart',
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} finally {
  for (const spinner of spinners) {
    spinner.kill('SIGKILL');
  }
}
