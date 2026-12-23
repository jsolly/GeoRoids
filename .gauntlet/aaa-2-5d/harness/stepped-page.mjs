// What a stepped recording (stepped.mjs) puts in each page before the game's own scripts: one
// clock behind everything the page can tell time by, which moves only when the recorder plays a
// frame, and the page's sound rendered in step with it. The game itself is untouched.
//
// One frame is one call of `__stepped.play({ frame, owed })`:
//   1. deliver every message the server sent the page since the last frame;
//   2. render the sound up to the frame's instant;
//   3. move the clock through the timers due, one task each, then run the animation frames;
//   4. put every CSS animation and transition at its time on the clock;
//   5. wait for what those started off the clock: loads, decodes, sockets opening.
// Between frames nothing moves, so input lands on the frame the recorder chose.

/**
 * Evaluated in the page (`addInitScript`), so it may use nothing from this file.
 * `epoch`: the wall time of frame 0; `fps`: frames a second; `seed`: this page's random draws;
 * `tag`: names the page's game sockets to the server; `audioSeconds`: the longest sound it can
 * render; `draws`: false for a page nobody looks at, whose WebGL draw calls then do nothing.
 */
export function installPageClock({ epoch, fps, seed, tag, audioSeconds, draws }) {
  const real = {
    raf: window.requestAnimationFrame.bind(window),
    setTimeout: window.setTimeout.bind(window),
    Date: window.Date,
    now: performance.now.bind(performance),
  };
  const errors = [];
  const report = (error) => {
    // As an uncaught error in a real callback: the page's own handlers and the console see it.
    if (errors.length < 50) {
      errors.push(String(error?.stack ?? error));
    }
    window.reportError(error);
  };

  // --- time ---------------------------------------------------------------------------------
  let frame = 0;
  let now = 0;
  const frameMs = (at) => (at * 1000) / fps;
  performance.now = () => now;
  Object.defineProperty(performance, 'timeOrigin', { value: epoch, configurable: true });
  const NativeDate = real.Date;
  const wall = () => Math.floor(epoch + now + 1e-6);
  function SteppedDate(...args) {
    if (new.target === undefined) {
      return new NativeDate(wall()).toString();
    }
    return Reflect.construct(NativeDate, args.length === 0 ? [wall()] : args, new.target);
  }
  Object.setPrototypeOf(SteppedDate, NativeDate);
  SteppedDate.prototype = NativeDate.prototype;
  NativeDate.prototype.constructor = SteppedDate;
  SteppedDate.now = wall;
  window.Date = SteppedDate;

  // Input is stamped with the frame it lands on. Chromium stamps it with the machine's clock.
  const stamps = new WeakMap();
  Object.defineProperty(Event.prototype, 'timeStamp', {
    configurable: true,
    enumerable: true,
    get() {
      if (!stamps.has(this)) {
        stamps.set(this, now);
      }
      return stamps.get(this);
    },
  });
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown']
    .concat(['mousemove', 'mouseup', 'click', 'touchstart', 'touchmove', 'touchend'])
    .concat(['touchcancel', 'wheel', 'keydown', 'keyup'])) {
    window.addEventListener(type, (event) => event.timeStamp, { capture: true, passive: true });
  }

  let nextId = 1;
  const timers = new Map();
  const schedule = (callback, delay, args, every) => {
    const wait = Math.max(1, Number(delay) || 0);
    const id = nextId++;
    timers.set(id, { id, at: now + wait, callback, args, every: every ? wait : null });
    return id;
  };
  window.setTimeout = (callback, delay, ...args) => schedule(callback, delay, args, false);
  window.setInterval = (callback, delay, ...args) => schedule(callback, delay, args, true);
  window.clearTimeout = (id) => {
    timers.delete(id);
  };
  window.clearInterval = window.clearTimeout;
  window.requestIdleCallback = (callback) =>
    schedule(() => callback({ didTimeout: false, timeRemaining: () => 8 }), 1, [], false);
  window.cancelIdleCallback = window.clearTimeout;
  let frames = new Map();
  window.requestAnimationFrame = (callback) => {
    const id = nextId++;
    frames.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };

  // Each callback runs as its own task, so the promises it settles run before the next one.
  const channel = new MessageChannel();
  const turns = [];
  channel.port1.onmessage = () => turns.shift()();
  const task = () =>
    new Promise((resolve) => {
      turns.push(resolve);
      channel.port2.postMessage(null);
    });
  const nextTimer = (until) => {
    let next = null;
    for (const timer of timers.values()) {
      if (
        timer.at <= until &&
        (next === null || timer.at < next.at || (timer.at === next.at && timer.id < next.id))
      ) {
        next = timer;
      }
    }
    return next;
  };
  const runTimers = async (until) => {
    for (let timer = nextTimer(until); timer !== null; timer = nextTimer(until)) {
      now = Math.max(now, timer.at);
      if (timer.every === null) {
        timers.delete(timer.id);
      } else {
        timer.at += timer.every;
      }
      try {
        if (typeof timer.callback === 'function') {
          timer.callback.apply(window, timer.args);
        }
      } catch (error) {
        report(error);
      }
      await task();
    }
    now = until;
  };
  const runFrames = async () => {
    const due = frames;
    frames = new Map();
    // A callback can cancel one that has not run yet this frame.
    const cancelLater = window.cancelAnimationFrame;
    window.cancelAnimationFrame = (id) => {
      due.delete(id);
      cancelLater(id);
    };
    for (const id of [...due.keys()]) {
      const callback = due.get(id);
      if (callback === undefined) {
        continue;
      }
      try {
        drew.clear();
        callback(now);
        markCanvases();
      } catch (error) {
        report(error);
      }
      await task();
    }
    window.cancelAnimationFrame = cancelLater;
  };

  // --- CSS animations and transitions, and the Web Animations API ---------------------------
  const animations = new Map();
  const runAnimations = () => {
    let ended = false;
    for (const animation of document.getAnimations()) {
      if (!animations.has(animation)) {
        if (animation.playState !== 'running') {
          continue;
        }
        // It started on this frame, so this frame shows its start.
        animation.pause();
        animations.set(animation, now);
      }
    }
    for (const [animation, started] of animations) {
      if (animation.playState !== 'paused') {
        // The page finished, cancelled or replayed it.
        animations.delete(animation);
        continue;
      }
      const at = (now - started) * animation.playbackRate;
      const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
      if (at >= end) {
        animations.delete(animation);
        animation.finish();
        ended = true;
      } else {
        animation.currentTime = at;
      }
    }
    return ended;
  };

  // --- random draws ---------------------------------------------------------------------------
  let state = seed >>> 0;
  Math.random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const fillRandom = (view) => {
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    for (let index = 0; index < bytes.length; index++) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
    return view;
  };
  crypto.getRandomValues = fillRandom;
  crypto.randomUUID = () => {
    const bytes = fillRandom(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20),
    ].join('-');
  };

  // --- what runs off the clock ------------------------------------------------------------------
  let busy = 0;
  const waiters = new Set();
  const changed = () => {
    for (const check of [...waiters]) {
      check();
    }
  };
  const until = (ready) =>
    new Promise((resolve) => {
      const check = () => {
        if (ready()) {
          waiters.delete(check);
          resolve();
        }
      };
      waiters.add(check);
      check();
    });
  const hold = (promise) => {
    busy++;
    const release = () => {
      busy--;
      changed();
    };
    promise.then(release, release);
    return promise;
  };
  const holdMethod = (owner, name) => {
    owner[name] = new Proxy(owner[name], {
      apply: (original, self, args) => hold(Reflect.apply(original, self, args)),
    });
  };
  holdMethod(window, 'fetch');
  for (const name of ['arrayBuffer', 'blob', 'json', 'text']) {
    holdMethod(Response.prototype, name);
  }
  holdMethod(BaseAudioContext.prototype, 'decodeAudioData');
  holdMethod(HTMLImageElement.prototype, 'decode');
  holdMethod(window, 'createImageBitmap');
  /** Until nothing is loading; a finished load often starts the next, so look twice. */
  const idle = () => busy === 0;
  const offClockWork = async () => {
    for (let quiet = 0; quiet < 2; quiet++) {
      if (!idle()) {
        quiet = -1;
        await until(idle);
      }
      await task();
    }
  };

  // --- the game socket ----------------------------------------------------------------------------
  // A message that arrives between frames waits for the next one, so it cannot change the page
  // while its picture is being taken.
  const wire = { sent: 0, received: 0 };
  const mail = [];
  const NativeSocket = window.WebSocket;
  window.WebSocket = class extends NativeSocket {
    #game;
    constructor(url, protocols) {
      const address = new URL(url, location.href);
      const game = address.pathname === '/ws';
      if (game) {
        address.searchParams.set('wire', tag);
      }
      super(address, protocols);
      this.#game = game;
      if (game) {
        hold(
          new Promise((resolve) => {
            for (const type of ['open', 'error', 'close']) {
              this.addEventListener(type, () => resolve(), { once: true });
            }
          })
        );
        this.addEventListener('message', (event) => {
          if (event.isTrusted) {
            event.stopImmediatePropagation();
            mail.push({ socket: this, data: event.data, origin: event.origin });
            wire.received++;
            changed();
          }
        });
      }
    }
    send(data) {
      super.send(data);
      if (this.#game) {
        wire.sent++;
      }
    }
  };

  const readMail = async () => {
    for (const { socket, data, origin } of mail.splice(0)) {
      socket.dispatchEvent(new MessageEvent('message', { data, origin }));
      await task();
    }
  };

  // --- sound ----------------------------------------------------------------------------------------
  // The page's AudioContext is an OfflineAudioContext that renders exactly as far as the clock has
  // moved (in blocks of 128 samples, so up to 2.7 ms past the frame). Nothing is played.
  const QUANTUM = 128;
  const RATE = 48_000;
  const offline = OfflineAudioContext.prototype;
  const native = {
    suspend: offline.suspend,
    resume: offline.resume,
    start: offline.startRendering,
  };
  const contexts = [];
  class SteppedAudioContext extends OfflineAudioContext {
    #state = 'suspended';
    /** Stretches of the page's clock this context was running for: `{ page, sound }`, in seconds. */
    runs = [];
    blocks = 0;
    rendered = null;
    constructor() {
      super({ numberOfChannels: 2, length: RATE * audioSeconds, sampleRate: RATE });
      // The offline context's own state follows every rendered block; the game hears ours.
      this.addEventListener('statechange', (event) => {
        if (event.isTrusted) {
          event.stopImmediatePropagation();
        }
      });
      contexts.push(this);
    }
    get state() {
      return this.#state;
    }
    get baseLatency() {
      return 0;
    }
    get outputLatency() {
      return 0;
    }
    #become(next) {
      if (this.#state !== next && this.#state !== 'closed') {
        this.#state = next;
        if (next === 'running') {
          this.runs.push({ page: now / 1000, sound: (this.blocks * QUANTUM) / RATE });
        }
        this.dispatchEvent(new Event('statechange'));
      }
      return Promise.resolve();
    }
    resume() {
      return this.#become('running');
    }
    suspend() {
      return this.#become('suspended');
    }
    close() {
      return this.#become('closed');
    }
    async renderTo(pageSeconds) {
      const run = this.runs.at(-1);
      if (this.#state !== 'running' || run === undefined) {
        return;
      }
      const wanted = run.sound + pageSeconds - run.page;
      const blocks = Math.ceil((wanted * RATE) / QUANTUM - 1e-6);
      if (blocks <= this.blocks) {
        return;
      }
      if (blocks * QUANTUM >= this.length) {
        throw new Error(`The recording is longer than its ${audioSeconds} s of sound`);
      }
      const reached = native.suspend.call(this, (blocks * QUANTUM) / RATE);
      if (this.rendered === null) {
        this.rendered = native.start.call(this);
      } else {
        native.resume.call(this);
      }
      await reached;
      this.blocks = blocks;
    }
  }
  window.AudioContext = SteppedAudioContext;

  /** The page's sound between two instants of its clock (seconds), as base64 16-bit stereo. */
  const takeSound = async (from, to) => {
    const length = Math.round((to - from) * RATE);
    const mix = [new Float32Array(length), new Float32Array(length)];
    for (const context of contexts) {
      if (context.rendered === null) {
        continue;
      }
      native.resume.call(context);
      const buffer = await context.rendered;
      for (const [index, run] of context.runs.entries()) {
        const end = context.runs[index + 1]?.sound ?? (context.blocks * QUANTUM) / RATE;
        const first = Math.round((run.page - from) * RATE);
        const source = Math.round(run.sound * RATE);
        const count = Math.round((end - run.sound) * RATE);
        for (const [channelIndex, out] of mix.entries()) {
          const samples = buffer.getChannelData(channelIndex);
          for (let at = Math.max(0, -first); at < count && first + at < length; at++) {
            out[first + at] += samples[source + at];
          }
        }
      }
    }
    const pcm = new Int16Array(length * 2);
    for (let at = 0; at < length; at++) {
      for (const [index, out] of mix.entries()) {
        pcm[at * 2 + index] = Math.round(Math.max(-1, Math.min(1, out[at])) * 32_767);
      }
    }
    const bytes = new Uint8Array(pcm.buffer);
    let text = '';
    for (let at = 0; at < bytes.length; at += 0x8000) {
      text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    }
    return { rate: RATE, base64: btoa(text) };
  };

  // --- drawing -----------------------------------------------------------------------------------------
  const gl = WebGL2RenderingContext.prototype;
  const drawCalls = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'];
  if (!draws) {
    for (const name of [...drawCalls, 'blitFramebuffer', 'clear', 'generateMipmap']) {
      gl[name] = () => undefined;
    }
  }

  // --- THROWAWAY: the frame's number, painted in the WebGL canvas and in the DOM ---
  const bound = new WeakMap();
  const drew = new Set();
  let glMark = 0;
  let glMarks = 0;
  const bitsOf = (n) => [1, 0].concat(Array.from({ length: 10 }, (_, b) => (n >> b) & 1));
  if (draws) {
    const bind = gl.bindFramebuffer;
    gl.bindFramebuffer = function (target, fb) {
      if (target !== this.READ_FRAMEBUFFER) bound.set(this, fb);
      return bind.call(this, target, fb);
    };
    for (const name of [...drawCalls, 'blitFramebuffer']) {
      const original = gl[name];
      gl[name] = function (...args) {
        if ((bound.get(this) ?? null) === null) drew.add(this);
        return original.apply(this, args);
      };
    }
  }
  const markCanvases = () => {
    for (const g of drew) {
      if (!g.canvas.isConnected || g.canvas.width < 800) continue;
      const on = g.isEnabled(g.SCISSOR_TEST);
      const box = g.getParameter(g.SCISSOR_BOX);
      const color = g.getParameter(g.COLOR_CLEAR_VALUE);
      const mask = g.getParameter(g.COLOR_WRITEMASK);
      g.enable(g.SCISSOR_TEST);
      g.colorMask(true, true, true, true);
      const scale = g.canvas.width / g.canvas.clientWidth;
      const cell = Math.round(12 * scale);
      for (const [i, bit] of bitsOf(frame).entries()) {
        g.scissor(Math.round(20 * scale) + i * cell, Math.round(20 * scale), cell, cell);
        g.clearColor(bit, bit, bit, 1);
        g.clear(g.COLOR_BUFFER_BIT);
      }
      g.scissor(...box);
      g.clearColor(...color);
      g.colorMask(...mask);
      if (!on) g.disable(g.SCISSOR_TEST);
      glMark = frame;
      glMarks++;
    }
    drew.clear();
  };
  let cells = null;
  const markPage = () => {
    if (!draws || document.body === null) return;
    if (cells === null || !cells[0].isConnected) {
      const bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;left:20px;bottom:60px;display:flex;z-index:2147483647;pointer-events:none';
      cells = Array.from({ length: 12 }, () => {
        const cell = document.createElement('div');
        cell.style.cssText = 'width:12px;height:12px';
        bar.append(cell);
        return cell;
      });
      document.documentElement.append(bar);
    }
    for (const [i, bit] of bitsOf(frame).entries()) cells[i].style.background = bit ? '#fff' : '#000';
  };

  // --- one frame ----------------------------------------------------------------------------------------
  const realFrame = () => new Promise((resolve) => real.raf(() => resolve()));
  const play = async ({ frame: target, owed }) => {
    const started = real.now();
    window.__steppedAt = 'waiting for server messages';
    await until(() => wire.received >= owed);
    await readMail();
    window.__steppedAt = 'sound';
    const at = frameMs(target);
    for (const context of contexts) {
      await context.renderTo(at / 1000);
    }
    const sounded = real.now();
    window.__steppedAt = 'timers';
    await runTimers(at);
    frame = target;
    window.__steppedAt = 'animation frames';
    await runFrames();
    window.__steppedAt = 'animations';
    if (runAnimations()) {
      // An ended animation's events are sent with the next real frame.
      window.__steppedAt = 'real frame after an animation ended';
      await realFrame();
    }
    window.__steppedAt = 'off-clock work';
    await offClockWork();
    markPage();
    window.__steppedAt = 'done';
    return {
      glMark,
      glMarks,
      sent: wire.sent,
      errors: errors.splice(0),
      soundMs: sounded - started,
      frameMs: real.now() - sounded,
    };
  };
  Object.defineProperty(window, '__stepped', {
    value: { play, takeSound, offClockWork, realFrame, frame: () => frame, sent: () => wire.sent },
  });
}
