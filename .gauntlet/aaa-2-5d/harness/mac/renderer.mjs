// Which browser and flags give a real graphics card here, how fast its page clock runs, and what
// it can record with. Prints one JSON line per browser setup; writes them all to --out.
//
//   node mac/renderer.mjs [--out FILE.json]
import { existsSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { CHROMIUM_ARGS, loadPlaywright } from '../browser.mjs';
import { parseArgs } from '../util.mjs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const METAL = ['--use-angle=metal'];
const FORCE = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'];
const SETUPS = [
  { name: 'shell (harness default)', headless: true, args: [] },
  { name: 'shell + metal', headless: true, args: METAL },
  { name: 'shell + metal + enable-gpu', headless: true, args: FORCE },
  { name: 'chromium new headless', headless: true, channel: 'chromium', args: [] },
  { name: 'chromium new headless + metal', headless: true, channel: 'chromium', args: FORCE },
  { name: 'chromium headed', headless: false, args: [] },
  { name: 'chromium headed + metal', headless: false, args: FORCE },
  ...(existsSync(CHROME)
    ? [
        { name: 'chrome new headless', headless: true, channel: 'chrome', args: [] },
        { name: 'chrome headed', headless: false, channel: 'chrome', args: [] },
      ]
    : []),
];

/** Runs in the page: the renderer, the page clock over a moving picture, and shader speed. */
async function inspect() {
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 900;
  document.body.append(canvas);
  const gl = canvas.getContext('webgl2', { powerPreference: 'high-performance' });
  if (!gl) {
    return { webgl2: null };
  }
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const shader = (type, source) => {
    const made = gl.createShader(type);
    gl.shaderSource(made, source);
    gl.compileShader(made);
    return made;
  };
  const program = gl.createProgram();
  gl.attachShader(
    program,
    shader(
      gl.VERTEX_SHADER,
      '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}'
    )
  );
  gl.attachShader(
    program,
    shader(
      gl.FRAGMENT_SHADER,
      '#version 300 es\nprecision highp float;uniform float t;out vec4 c;void main(){vec2 p=gl_FragCoord.xy*.01;float v=t;for(int i=0;i<60;i++){v+=sin(p.x+v)*cos(p.y-v);}c=vec4(fract(v),fract(v*.5),t,1);}'
    )
  );
  gl.linkProgram(program);
  gl.useProgram(program);
  const time = gl.getUniformLocation(program, 't');
  const draw = (value) => {
    gl.uniform1f(time, value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const pixel = new Uint8Array(4);
  const settle = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  draw(0);
  settle();
  const begun = performance.now();
  for (let index = 0; index < 20; index++) {
    draw(index / 20);
  }
  settle();
  const shaderMs = (performance.now() - begun) / 20;
  const times = [];
  await new Promise((resolve) => {
    const tick = (now) => {
      times.push(now);
      gl.clearColor((times.length % 60) / 60, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (times.length < 300) {
        requestAnimationFrame(tick);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });
  const gaps = times
    .slice(1)
    .map((value, index) => value - times[index])
    .sort((a, b) => a - b);
  const at = (share) => Number(gaps[Math.floor(share * (gaps.length - 1))].toFixed(2));
  const encoders = {};
  for (const [label, codec] of [
    ['h264', 'avc1.640033'],
    ['hevc', 'hvc1.1.6.L123.00'],
    ['vp8', 'vp8'],
    ['vp9', 'vp09.00.41.08'],
  ]) {
    for (const hardwareAcceleration of ['prefer-hardware', 'prefer-software']) {
      const answer = await window.VideoEncoder?.isConfigSupported({
        codec,
        width: 1440,
        height: 900,
        framerate: 60,
        bitrate: 30_000_000,
        latencyMode: 'realtime',
        hardwareAcceleration,
      }).catch(() => null);
      encoders[`${label} ${hardwareAcceleration}`] = answer?.supported ?? null;
    }
  }
  return {
    webgl2: gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
    timerQuery: gl.getExtension('EXT_disjoint_timer_query_webgl2') !== null,
    shaderMs: Number(shaderMs.toFixed(2)),
    rafMs: { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) },
    encoders,
    recorder: ['video/mp4;codecs=avc1.640033,opus', 'video/webm;codecs=vp9,opus'].filter((type) =>
      MediaRecorder.isTypeSupported(type)
    ),
    displayMedia: typeof navigator.mediaDevices?.getDisplayMedia,
  };
}

const options = parseArgs(process.argv.slice(2));
const { chromium } = loadPlaywright();
const results = [];
for (const { name, args, ...launch } of SETUPS) {
  const result = { name, args };
  let browser = null;
  try {
    browser = await chromium.launch({ ...launch, args: [...CHROMIUM_ARGS, ...args] });
    result.version = browser.version();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    // A secure context: WebCodecs and tab capture exist only on localhost or https.
    await page.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<body style="margin:0"></body>' })
    );
    await page.goto('http://localhost/');
    Object.assign(result, await page.evaluate(inspect));
    const cdp = await browser.newBrowserCDPSession();
    const { gpu } = await cdp.send('SystemInfo.getInfo');
    result.device = gpu.devices.map((device) => `${device.vendorString} ${device.deviceString}`);
    result.features = Object.fromEntries(
      ['gpu_compositing', 'rasterization', 'webgl', 'video_encode'].map((key) => [
        key,
        gpu.featureStatus?.[key],
      ])
    );
  } catch (error) {
    result.error = String(error).slice(0, 600);
  }
  await browser?.close().catch(() => undefined);
  results.push(result);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
if (typeof options.out === 'string') {
  writeFileSync(options.out, `${JSON.stringify(results, null, 2)}\n`);
}
