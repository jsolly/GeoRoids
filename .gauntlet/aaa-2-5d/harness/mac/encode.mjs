// How fast each of this browser's video encoders takes moving 1440x900 pictures, alone.
//
//   node mac/encode.mjs
import process from 'node:process';
import { launchBrowser } from '../browser.mjs';

async function race({ codec, hardwareAcceleration, frames }) {
  const canvas = new OffscreenCanvas(1440, 900);
  const context = canvas.getContext('2d');
  let bytes = 0;
  let failed = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      bytes += chunk.byteLength;
    },
    error: (error) => {
      failed = String(error);
    },
  });
  encoder.configure({
    ...{ codec, hardwareAcceleration, width: 1440, height: 900, framerate: 60 },
    ...{ bitrate: 30_000_000, latencyMode: 'realtime' },
  });
  const begun = performance.now();
  for (let index = 0; index < frames && failed === null; index++) {
    for (let square = 0; square < 60; square++) {
      context.fillStyle = `hsl(${(square * 37 + index) % 360} 80% 50%)`;
      context.fillRect((square * 97 + index * 5) % 1440, (square * 61 + index * 3) % 900, 160, 90);
    }
    const frame = new VideoFrame(canvas, { timestamp: (index * 1e6) / 60 });
    encoder.encode(frame);
    frame.close();
    while (encoder.encodeQueueSize > 4) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  }
  await encoder.flush().catch(() => undefined);
  const seconds = (performance.now() - begun) / 1000;
  return failed ?? { fps: Math.round(frames / seconds), megabytes: Math.round(bytes / 1e5) / 10 };
}

const { browser } = await launchBrowser({ headed: true });
const page = await browser.newPage();
await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
await page.goto('http://localhost/');
for (const codec of ['avc1.640033', 'hvc1.1.6.L123.00', 'vp8', 'vp09.00.41.08']) {
  for (const hardwareAcceleration of ['prefer-hardware', 'prefer-software']) {
    const result = await page
      .evaluate(race, { codec, hardwareAcceleration, frames: 180 })
      .catch((error) => String(error).split('\n')[0]);
    process.stdout.write(`ENCODE ${codec} ${hardwareAcceleration} ${JSON.stringify(result)}\n`);
  }
}
await browser.close();
