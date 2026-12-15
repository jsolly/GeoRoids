// Browser launch, device profiles and in-page instrumentation (audio tap, frame timing,
// game event log). Everything here is game-agnostic; game-specific reads live in probe.mjs.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { GAUNTLET_DIR } from './util.mjs';

/**
 * Chromium flags. Headless Chromium here has no GPU: canvas, compositing and WebGL run on
 * SwiftShader / CPU raster. Frame numbers are therefore a CPU-bound proxy, not a phone GPU.
 */
export const CHROMIUM_ARGS = [
  // Keep rAF and timers at full rate for every pilot even when its window is not focused.
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  // The real Enter Universe click unlocks audio; this only stops a missed gesture from
  // silently muting a clip.
  '--autoplay-policy=no-user-gesture-required',
];

/**
 * Pick a Playwright whose Chromium build AND video ffmpeg are installed. The repository pins
 * Playwright 1.65 (chromium-1255, ffmpeg-1013); cloud images may only ship the builds of an
 * older Playwright (/opt/node-tools, 1.63: chromium-1243, ffmpeg-1011). Never runs
 * `playwright install`. Override with HARNESS_PLAYWRIGHT=<dir whose node_modules has playwright>.
 */
function browsersRoot() {
  return process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), '.cache', 'ms-playwright');
}

function playwrightCandidates() {
  return [
    process.env.HARNESS_PLAYWRIGHT,
    join(GAUNTLET_DIR, '..', '..'),
    '/opt/node-tools',
    '/opt/node22/lib',
  ].filter(Boolean);
}

function installedRevision(requireFrom, name) {
  const core = dirname(requireFrom.resolve('playwright-core'));
  const { browsers } = JSON.parse(readFileSync(join(core, 'browsers.json'), 'utf8'));
  const entry = browsers.find((browser) => browser.name === name);
  return entry ? join(browsersRoot(), `${name}-${entry.revision}`) : null;
}

let loaded = null;

export function loadPlaywright() {
  if (loaded) {
    return loaded;
  }
  const tried = [];
  for (const base of playwrightCandidates()) {
    try {
      const requireFrom = createRequire(join(base, 'package.json'));
      const playwright = requireFrom('playwright');
      const ffmpegDir = installedRevision(requireFrom, 'ffmpeg');
      const chromiumReady = existsSync(playwright.chromium.executablePath());
      const ffmpegReady = ffmpegDir !== null && existsSync(ffmpegDir);
      tried.push(`${base}: chromium ${chromiumReady}, ffmpeg ${ffmpegReady}`);
      if (chromiumReady && ffmpegReady) {
        loaded = {
          chromium: playwright.chromium,
          source: requireFrom.resolve('playwright'),
          version: requireFrom('playwright/package.json').version,
        };
        return loaded;
      }
    } catch (error) {
      tried.push(`${base}: ${error.message.split('\n')[0]}`);
    }
  }
  throw new Error(
    `No Playwright with installed Chromium + ffmpeg (do not run playwright install here):\n${tried.join('\n')}`
  );
}

export async function launchBrowser({ headed = false } = {}) {
  const { chromium, source, version } = loadPlaywright();
  const browser = await chromium.launch({ headless: !headed, args: CHROMIUM_ARGS });
  return {
    browser,
    executablePath: chromium.executablePath(),
    playwright: { source, version },
    browserVersion: browser.version(),
  };
}

const PHONE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

/** Observer and wingman device profiles. */
export const PROFILES = {
  desktop: {
    label: 'desktop',
    touch: false,
    context: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    video: { width: 1440, height: 900 },
    followDistance: 170,
    // How far from a rock's rim the observer stops to shoot (keeps it in frame).
    standoff: 170,
    // How far from a rock's centre a hauler stops to throw the tow cable.
    towStandoff: 150,
  },
  phone: {
    label: 'phone',
    touch: true,
    context: {
      viewport: { width: 390, height: 844 },
      screen: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent: PHONE_UA,
    },
    // 2x CSS pixels: crisp enough to judge, a third of native DPR-3 encode cost.
    video: { width: 780, height: 1688 },
    followDistance: 100,
    standoff: 90,
    // Rock and hauler both stay inside the 390 px-wide view.
    towStandoff: 130,
  },
  // Unrecorded crew. Desktop layout needs width > 500 and height > 430 (src/ui/viewportChrome.ts);
  // DPR 0.5 keeps the backing canvas at 480x270 so the crew costs little CPU.
  wingman: {
    label: 'wingman',
    touch: false,
    context: { viewport: { width: 960, height: 540 }, deviceScaleFactor: 0.5 },
    video: null,
    followDistance: 140,
    standoff: 140,
  },
};

/**
 * Taps every AudioContext: each connection to a context's destination is mirrored into a
 * MediaStreamAudioDestinationNode that a MediaRecorder records once the context runs.
 * Also mirrors <audio>/<video> playback through captureStream when available.
 */
function installAudioTap() {
  const state = {
    recordings: [],
    errors: [],
    sounds: [],
  };
  Object.defineProperty(window, '__harnessAudio', { value: state, configurable: true });
  const proto = window.AudioNode?.prototype;
  if (!proto || !window.MediaRecorder) {
    state.errors.push('no AudioNode or MediaRecorder');
    return;
  }
  // Sound log: the file every buffer source plays and the wall-clock time it is scheduled
  // to sound, so a clip's events can be read against its picture without an onset
  // detector. Files are named by the URL they were fetched from; nothing game-specific.
  const fetchedFrom = new WeakMap();
  const decodedFrom = new WeakMap();
  Response.prototype.arrayBuffer = new Proxy(Response.prototype.arrayBuffer, {
    apply(original, response, args) {
      return Reflect.apply(original, response, args).then((buffer) => {
        fetchedFrom.set(buffer, response.url);
        return buffer;
      });
    },
  });
  const decodeProto = window.BaseAudioContext?.prototype ?? window.AudioContext.prototype;
  decodeProto.decodeAudioData = new Proxy(decodeProto.decodeAudioData, {
    apply(original, context, args) {
      const url = fetchedFrom.get(args[0]);
      return Reflect.apply(original, context, args).then((decoded) => {
        if (url !== undefined) {
          decodedFrom.set(decoded, url);
        }
        return decoded;
      });
    },
  });
  const sourceProto = window.AudioBufferSourceNode?.prototype;
  if (sourceProto) {
    sourceProto.start = new Proxy(sourceProto.start, {
      apply(original, source, args) {
        try {
          const url = source.buffer ? decodedFrom.get(source.buffer) : undefined;
          const base = url === undefined ? null : url.slice(url.lastIndexOf('/') + 1);
          const when = typeof args[0] === 'number' ? args[0] : 0;
          const ahead = Math.max(0, when - source.context.currentTime);
          state.sounds.push({
            file: base?.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base,
            epoch: performance.timeOrigin + performance.now() + ahead * 1000,
            rate: Math.round(source.playbackRate.value * 1000) / 1000,
            loop: source.loop,
          });
        } catch (error) {
          state.errors.push(error instanceof Error ? error.message : 'sound log failed');
        }
        return Reflect.apply(original, source, args);
      },
    });
  }
  const originalConnect = proto.connect;
  const originalDisconnect = proto.disconnect;
  const createTap = window.AudioContext.prototype.createMediaStreamDestination;
  const taps = new WeakMap();
  const startRecording = (context, tap) => {
    if (tap.recording) {
      return;
    }
    tap.recording = true;
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : '';
    const recorder = new MediaRecorder(tap.node.stream, {
      ...(mimeType ? { mimeType } : {}),
      audioBitsPerSecond: 160_000,
    });
    const entry = {
      recorder,
      chunks: [],
      startedEpoch: null,
      sampleRate: context.sampleRate,
      mimeType: mimeType || recorder.mimeType,
    };
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) {
        entry.chunks.push(event.data);
      }
    });
    recorder.addEventListener('start', () => {
      entry.startedEpoch = performance.timeOrigin + performance.now();
    });
    state.recordings.push(entry);
    recorder.start(1000);
  };
  const tapFor = (context) => {
    let tap = taps.get(context);
    if (tap === undefined) {
      tap = { node: createTap.call(context), recording: false };
      taps.set(context, tap);
      const maybeStart = () => {
        if (context.state === 'running') {
          startRecording(context, tap);
        }
      };
      context.addEventListener('statechange', maybeStart);
      maybeStart();
    }
    return tap;
  };
  // Proxies keep the original receiver without a `this` in harness code.
  proto.connect = new Proxy(originalConnect, {
    apply(original, node, args) {
      const result = Reflect.apply(original, node, args);
      const [target, output] = args;
      if (target instanceof AudioDestinationNode) {
        try {
          Reflect.apply(original, node, [tapFor(target.context).node, output ?? 0]);
        } catch (error) {
          state.errors.push(error instanceof Error ? error.message : 'tap connect failed');
        }
      }
      return result;
    },
  });
  proto.disconnect = new Proxy(originalDisconnect, {
    apply(original, node, args) {
      const result = Reflect.apply(original, node, args);
      if (args[0] instanceof AudioDestinationNode) {
        const tap = taps.get(args[0].context);
        if (tap !== undefined) {
          try {
            Reflect.apply(original, node, [tap.node]);
          } catch {
            // Not connected to the tap.
          }
        }
      }
      return result;
    },
  });
  state.stop = async () => {
    const results = [];
    for (const entry of state.recordings) {
      if (entry.recorder.state !== 'inactive') {
        await new Promise((resolveStop) => {
          entry.recorder.addEventListener('stop', resolveStop, { once: true });
          entry.recorder.stop();
        });
      }
      const blob = new Blob(entry.chunks, { type: entry.mimeType || 'audio/webm' });
      const base64 = await new Promise((resolveRead) => {
        const reader = new FileReader();
        reader.addEventListener('load', () =>
          resolveRead(String(reader.result).split(',')[1] ?? '')
        );
        reader.readAsDataURL(blob);
      });
      results.push({
        startedEpoch: entry.startedEpoch,
        sampleRate: entry.sampleRate,
        mimeType: entry.mimeType,
        bytes: blob.size,
        base64,
      });
    }
    return { results, errors: state.errors, sounds: state.sounds };
  };
}

/** Frame timing (rAF deltas), long tasks and local-ship motion samples on demand. */
function installFrameRecorder() {
  const state = {
    running: false,
    frames: [],
    longTasks: [],
    ship: [],
    sampleShip: null,
  };
  Object.defineProperty(window, '__harnessPerf', { value: state, configurable: true });
  try {
    new PerformanceObserver((list) => {
      if (!state.running) {
        return;
      }
      for (const entry of list.getEntries()) {
        state.longTasks.push({ start: entry.startTime, duration: entry.duration });
      }
    }).observe({ type: 'longtask', buffered: false });
  } catch {
    state.longTaskUnsupported = true;
  }
  const tick = (now) => {
    if (!state.running) {
      return;
    }
    state.frames.push(now);
    if (typeof state.sampleShip === 'function') {
      try {
        const pose = state.sampleShip();
        if (pose) {
          state.ship.push([now, pose.x, pose.y, pose.vx, pose.vy]);
        }
      } catch {
        // The game may not be running yet.
      }
    }
    requestAnimationFrame(tick);
  };
  // probe.mjs installs `sampleShip` separately, so this file stays game-agnostic.
  state.start = () => {
    state.frames = [];
    state.longTasks = [];
    state.ship = [];
    state.running = true;
    requestAnimationFrame(tick);
  };
  state.stop = () => {
    state.running = false;
    return { frames: state.frames, longTasks: state.longTasks, ship: state.ship };
  };
}

/** Timestamped log of game CustomEvents on window (delivery, pickups, ...). */
function installEventLog(names) {
  const events = [];
  Object.defineProperty(window, '__harnessEvents', { value: events, configurable: true });
  for (const name of names) {
    window.addEventListener(name, (event) => {
      let detail = null;
      try {
        detail = JSON.parse(JSON.stringify(event.detail ?? null));
      } catch {
        detail = String(event.detail);
      }
      events.push({ name, epoch: performance.timeOrigin + performance.now(), detail });
    });
  }
}

export const WATCHED_EVENTS = ['furnaceDelivery', 'satellitePickupCollected'];

/** Create a context + page with instrumentation. Returns timing anchors for A/V sync. */
export async function openPage(browser, profile, { videoDir, storageKey } = {}) {
  const options = { ...profile.context, colorScheme: 'dark', reducedMotion: 'no-preference' };
  if (videoDir && profile.video) {
    options.recordVideo = { dir: videoDir, size: profile.video };
  }
  const context = await browser.newContext(options);
  await context.addInitScript(installAudioTap);
  await context.addInitScript(installFrameRecorder);
  await context.addInitScript(installEventLog, WATCHED_EVENTS);
  const before = Date.now();
  const page = await context.newPage();
  const after = Date.now();
  return { context, page, videoStartEpoch: (before + after) / 2, storageKey };
}
