// Browser launch, device profiles and in-page instrumentation (audio tap, frame timing,
// game event log). Everything here is game-agnostic; game-specific reads live in probe.mjs.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { GAUNTLET_DIR } from './util.mjs';
import { markVideo } from './video-clock.mjs';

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

export async function launchBrowser({ headed = false, args = [] } = {}) {
  const { chromium, source, version } = loadPlaywright();
  const browser = await chromium.launch({ headless: !headed, args: [...CHROMIUM_ARGS, ...args] });
  return {
    browser,
    executablePath: chromium.executablePath(),
    playwright: { source, version },
    browserVersion: browser.version(),
  };
}

const PHONE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

const DESKTOP = {
  label: 'desktop',
  touch: false,
  context: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  video: { width: 1440, height: 900 },
  followDistance: 170,
  // How far from a rock's rim the observer stops to shoot (keeps it in frame).
  standoff: 170,
  // How far from a rock's centre a hauler stops to throw the tow cable.
  towStandoff: 150,
};

const PHONE = {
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
  // The CSS viewport size: Playwright records the page at CSS pixels and never scales up, so
  // a larger size only pads the picture (blank or top-left with grey around it).
  video: { width: 390, height: 844 },
  // Two Haulers abreast stay clear of each other (hull radius up to about 48).
  followDistance: 125,
  standoff: 90,
  // Rock and hauler both stay inside the 390 px-wide view.
  towStandoff: 130,
};

/** Observer and wingman device profiles. */
export const PROFILES = {
  desktop: DESKTOP,
  // The desktop at 16:9, for blind clips against 16:9 games. Its name has no dash, because
  // `remote.mjs run --each desktop-mine` commands split profile from scenario at the first one.
  wide: {
    ...DESKTOP,
    label: 'wide',
    context: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 },
    video: { width: 1600, height: 900 },
  },
  phone: PHONE,
  // The phone on its side.
  landscape: {
    ...PHONE,
    label: 'landscape',
    context: {
      ...PHONE.context,
      viewport: { width: 844, height: 390 },
      screen: { width: 844, height: 390 },
      deviceScaleFactor: 2,
    },
    video: { width: 844, height: 390 },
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
      // When the page asked the recorder to start. The 'start' event below can
      // reach a busy main thread hundreds of milliseconds after the recorder
      // began taking samples, which used to slide a whole clip's sound late.
      requestedEpoch: null,
      // The context and its time at that call. The recorder holds what the context rendered
      // from there on, and on a machine starting its sound device for the first time the
      // context renders nothing until up to 0.8 s later; see `renderedFrom`.
      context,
      contextTime: null,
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
    entry.requestedEpoch = performance.timeOrigin + performance.now();
    entry.contextTime = context.currentTime;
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
  /** When the recording's first sample was rendered, by the context's own clock at the end. */
  const renderedFrom = ({ context, contextTime }) =>
    context.state === 'running'
      ? performance.timeOrigin + performance.now() - (context.currentTime - contextTime) * 1000
      : null;
  state.stop = async () => {
    const results = [];
    const anchors = state.recordings.map(renderedFrom);
    for (const [index, entry] of state.recordings.entries()) {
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
        requestedEpoch: entry.requestedEpoch,
        renderedEpoch: anchors[index],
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

/**
 * Cue log: when each sound actually starts, read from the page rather than detected in the mix.
 * Wraps `start` on AudioBufferSourceNode and AudioScheduledSourceNode (oscillators, constant
 * sources) and records the scheduled start on both clocks: `audioContextTime` (the context time
 * it starts at: `when`, or now when `when` is past) and `epoch` (the page's wall clock at that
 * moment, the clock `muxClip` places audio and video on). Buffers are named by the URL they
 * were fetched from (XHR, as Howler loads, or fetch), mapped through `decodeAudioData`. The game's
 * own code is untouched; the log is read once when the session closes.
 */
export function installCueLog() {
  const state = { cues: [], errors: [], dropped: 0, latency: null };
  Object.defineProperty(window, '__harnessCues', { value: state, configurable: true });
  const LIMIT = 50_000;
  const urlOfBytes = new WeakMap();
  const urlOfBuffer = new WeakMap();
  const note = (error) => {
    if (state.errors.length < 20) {
      state.errors.push(error instanceof Error ? error.message : String(error));
    }
  };
  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = new Proxy(xhrOpen, {
    apply(original, request, args) {
      const url = String(args[1] ?? '');
      request.addEventListener('load', () => {
        try {
          if (request.responseType === 'arraybuffer' && request.response instanceof ArrayBuffer) {
            urlOfBytes.set(request.response, url);
          }
        } catch (error) {
          note(error);
        }
      });
      return Reflect.apply(original, request, args);
    },
  });
  const bodyBytes = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = new Proxy(bodyBytes, {
    apply(original, response, args) {
      return Reflect.apply(original, response, args).then((bytes) => {
        urlOfBytes.set(bytes, response.url);
        return bytes;
      });
    },
  });
  // The score keeps its compressed phrases and decodes a copy each time one is due.
  const slice = ArrayBuffer.prototype.slice;
  ArrayBuffer.prototype.slice = function (...range) {
    const copy = slice.apply(this, range);
    if (urlOfBytes.has(this)) {
      urlOfBytes.set(copy, urlOfBytes.get(this));
    }
    return copy;
  };
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = new Proxy(decode, {
    apply(original, context, args) {
      const url = urlOfBytes.get(args[0]) ?? null;
      const remember = (buffer) => {
        if (url !== null && buffer) {
          urlOfBuffer.set(buffer, url);
        }
        return buffer;
      };
      const [bytes, success, failure] = args;
      const wrapped =
        typeof success === 'function'
          ? [bytes, (buffer) => success(remember(buffer)), failure]
          : args;
      const result = Reflect.apply(original, context, wrapped);
      return typeof result?.then === 'function' ? result.then(remember) : result;
    },
  });
  const nameOf = (url) => {
    if (url === null) {
      return null;
    }
    if (url.startsWith('data:')) {
      return 'data-url';
    }
    try {
      return new URL(url, location.href).pathname.split('/').pop() || url;
    } catch {
      return url;
    }
  };
  const record = (node, args, kind) => {
    try {
      const context = node.context;
      const now = context.currentTime;
      const performanceNow = performance.now();
      const when = typeof args[0] === 'number' && Number.isFinite(args[0]) ? args[0] : 0;
      const audioContextTime = Math.max(when, now);
      state.latency ??= {
        sampleRate: context.sampleRate,
        baseLatency: context.baseLatency ?? null,
        outputLatency: context.outputLatency ?? null,
      };
      if (state.cues.length >= LIMIT) {
        state.dropped += 1;
        return;
      }
      const cue = {
        kind,
        audioContextTime: Number(audioContextTime.toFixed(4)),
        calledAtAudioContextTime: Number(now.toFixed(4)),
        performanceNow: Number(performanceNow.toFixed(2)),
        epoch: Number(
          (performance.timeOrigin + performanceNow + (audioContextTime - now) * 1000).toFixed(1)
        ),
      };
      if (kind === 'buffer') {
        const buffer = node.buffer;
        cue.sound = buffer ? nameOf(urlOfBuffer.get(buffer) ?? null) : null;
        cue.bufferDuration = buffer ? Number(buffer.duration.toFixed(4)) : null;
        cue.offset = typeof args[1] === 'number' ? args[1] : 0;
        cue.duration = typeof args[2] === 'number' ? args[2] : null;
        cue.playbackRate = node.playbackRate.value;
        cue.loop = node.loop;
      } else if (node instanceof OscillatorNode) {
        cue.kind = 'oscillator';
        cue.wave = node.type;
        cue.frequency = node.frequency.value;
      }
      state.cues.push(cue);
    } catch (error) {
      note(error);
    }
  };
  const wrapStart = (proto, kind) => {
    proto.start = new Proxy(proto.start, {
      apply(original, node, args) {
        const result = Reflect.apply(original, node, args);
        record(node, args, kind);
        return result;
      },
    });
  };
  wrapStart(AudioBufferSourceNode.prototype, 'buffer');
  wrapStart(AudioScheduledSourceNode.prototype, 'scheduled');
}

/**
 * Runs in an extra pilot's page, before the game: nobody sees that page, so it draws nothing. Its
 * game, input, network and HUD run as always.
 */
export function skipDrawing() {
  const skip = (proto, names) => {
    for (const name of names) {
      proto[name] = () => undefined;
    }
  };
  skip(WebGL2RenderingContext.prototype, [
    'blitFramebuffer',
    'clear',
    'drawArrays',
    'drawArraysInstanced',
    'drawElements',
    'drawElementsInstanced',
    'drawRangeElements',
    'generateMipmap',
  ]);
  skip(CanvasRenderingContext2D.prototype, [
    'drawImage',
    'fill',
    'fillRect',
    'fillText',
    'putImageData',
    'stroke',
    'strokeRect',
    'strokeText',
  ]);
}

/** Runs in a page before the game, whose loop then sees one of every `count` display frames. */
export function runEveryNthFrame(count) {
  const request = window.requestAnimationFrame.bind(window);
  const waiting = new Map();
  let id = 0;
  let frame = 0;
  window.requestAnimationFrame = (callback) => {
    id++;
    waiting.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (cancelled) => {
    waiting.delete(cancelled);
  };
  const tick = (time) => {
    request(tick);
    frame++;
    if (frame % count === 0) {
      for (const [due, callback] of [...waiting]) {
        if (waiting.delete(due)) {
          callback(time);
        }
      }
    }
  };
  request(tick);
}

/** Timestamped log of game CustomEvents on window (delivery, pickups, ...). */
export function installEventLog(names) {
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
  await context.addInitScript(installCueLog);
  await context.addInitScript(installFrameRecorder);
  await context.addInitScript(installEventLog, WATCHED_EVENTS);
  const before = Date.now();
  const page = await context.newPage();
  const after = Date.now();
  if (options.recordVideo) {
    await markVideo(page);
  }
  return { context, page, videoStartEpoch: (before + after) / 2, storageKey };
}
