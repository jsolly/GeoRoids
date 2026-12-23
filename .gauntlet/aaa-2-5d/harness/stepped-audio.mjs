// Records a page's own Web Audio graph in step with a frame-by-frame clock.
//
// `installSteppedAudio` runs in the page before its scripts and replaces `AudioContext` with an
// OfflineAudioContext that renders exactly as far as the page's clock has moved. The page keeps
// its graph, samples, automation and music; only the thing that pulls the samples changes, so no
// real delay between frames can reach the sound.
//
//   await context.addInitScript(installSteppedAudio, { maxSeconds: 240 });  // after the clock's
//   per frame, once performance.now() reads the frame's time:  await __steppedAudio.advance()
//   at the end:  const sound = await readSteppedAudio(page);  sliceSound(sound, from, to)
//
// The caller owns the clock. `performance.now()` must already be the stepped one, and the clock
// should call `advance()` before every timer and animation-frame batch, so code that runs at a
// page time reads a `currentTime` that matches it. It must also hold a frame until fetches and
// `decodeAudioData` have settled (stepped-page.mjs does both).
import { writeFileSync } from 'node:fs';

/**
 * Runs inside the page: it may use nothing from this file.
 * `maxSeconds`: the longest sound a context can hold (384 kB a second once written); passing it
 * throws. `outputLatency`: what the page is told, in seconds. One video frame models a screen
 * that shows a frame one period after it is built and a sound card just as late, so a page that
 * delays a sound to meet its picture and one that does not both land on the captured frame.
 * `replaceContext: false` leaves the page a live context and only fixes the order sounds are added
 * in, for comparing a live run with a stepped one sample by sample.
 */
export function installSteppedAudio({
  maxSeconds = 240,
  sampleRate = 48_000,
  outputLatency = 1 / 60,
  replaceContext = true,
} = {}) {
  const QUANTUM = 128;
  const offline = OfflineAudioContext.prototype;
  const native = {
    suspend: offline.suspend,
    resume: offline.resume,
    render: offline.startRendering,
    start: AudioScheduledSourceNode.prototype.start,
    connect: AudioNode.prototype.connect,
    disconnect: AudioNode.prototype.disconnect,
  };
  const contexts = [];
  const pageSeconds = () => performance.now() / 1000;
  const refuse = (name) => () => {
    throw new DOMException(`The stepped recorder does not support ${name}`, 'NotSupportedError');
  };

  // Chromium adds a node's inputs in the order of their memory addresses, so three or more sounds
  // on one bus round differently on every run (-77 to -91 dBFS apart after the game's mixer).
  // Adding them two at a time, in the order the page connected them, gives one fixed result:
  // target = first + (second + (third + ...)). Each connect and disconnect the page makes is one
  // change to the running graph, because the render thread may be at work between any two.
  /** For each node fed on a stepped context: its unity adders in order. `source` is null once cut. */
  const inputs = new WeakMap();
  /** The nodes each source feeds through an adder. */
  const outputs = new WeakMap();
  /** Chains holding an adder whose source has gone, by context. */
  const loose = new WeakMap();
  const chains = (node) =>
    node instanceof AudioNode && (!replaceContext || node.context instanceof SteppedContext);
  const plain = (args) => !args[1] && !args[2];
  const attach = (source, target) => {
    const chain = inputs.get(target) ?? [];
    inputs.set(target, chain);
    if (chain.some((link) => link.source === source)) {
      return;
    }
    const adder = source.context.createGain();
    native.connect.call(source, adder);
    native.connect.call(adder, chain.at(-1)?.adder ?? target);
    chain.push({ source, adder });
    outputs.set(source, (outputs.get(source) ?? new Set()).add(target));
  };
  const detach = (source, target) => {
    const link = inputs.get(target).find((candidate) => candidate.source === source);
    native.disconnect.call(source, link.adder);
    link.source = null;
    outputs.get(source).delete(target);
    const { context } = target;
    loose.set(context, (loose.get(context) ?? new Set()).add(target));
  };
  /** Take out the adders nothing feeds. Only safe while the context is not rendering. */
  const tidy = (context) => {
    for (const target of loose.get(context) ?? []) {
      const chain = inputs.get(target);
      const kept = chain.filter((link) => link.source !== null);
      for (const { adder } of chain) {
        native.disconnect.call(adder);
      }
      for (const [index, { adder }] of kept.entries()) {
        native.connect.call(adder, kept[index - 1]?.adder ?? target);
      }
      inputs.set(target, kept);
    }
    loose.delete(context);
  };
  AudioNode.prototype.connect = new Proxy(native.connect, {
    apply(connect, node, args) {
      if (!(chains(args[0]) && plain(args)) || args[0].context !== node.context) {
        return Reflect.apply(connect, node, args);
      }
      attach(node, args[0]);
      return args[0];
    },
  });
  AudioNode.prototype.disconnect = new Proxy(native.disconnect, {
    apply(disconnect, node, args) {
      const fed = outputs.get(node);
      if (fed?.has(args[0]) && plain(args)) {
        detach(node, args[0]);
        return undefined;
      }
      if (args.length === 0) {
        for (const target of [...(fed ?? [])]) {
          detach(node, target);
        }
      }
      return Reflect.apply(disconnect, node, args);
    },
  });

  // A source that ends mid-step reports it while the render thread is still working, so whatever
  // the page does about it would land on a random block. Hold the news until the step is over.
  const held = new Map();
  let sources = 0;
  const holdEnded = (node) => {
    if (node.context instanceof SteppedContext) {
      const id = sources++;
      node.addEventListener('ended', (event) => {
        if (event.isTrusted && node.context.stepping) {
          event.stopImmediatePropagation();
          held.set(id, node);
        }
      });
    }
    return node;
  };
  const releaseEnded = (context) => {
    const ready = [...held].filter(([, node]) => node.context === context);
    for (const [id, node] of ready.sort(([a], [b]) => a - b)) {
      held.delete(id);
      node.dispatchEvent(new Event('ended'));
    }
  };

  // An HRTF panner reads a database Chromium loads on another thread (about 0.25 s here). An
  // offline context blocks its render thread until that thread is done, and never wakes up if it
  // begins to wait as the thread starts (11 of 12 pages here; none once 10 ms had passed). So the
  // load runs before the first frame, and a scratch context does the waiting: once it has rendered,
  // the loader thread is gone and no later panner waits for it.
  let database = null;
  const loadDatabase = async (rate) => {
    const hrtf = (context) => {
      const panner = context.createPanner();
      panner.panningModel = 'HRTF';
      return panner;
    };
    // Signals rather than timers: the page's clock has taken those over.
    const wait = (ms) =>
      new Promise((resolve) => {
        AbortSignal.timeout(ms).addEventListener('abort', resolve, { once: true });
      });
    const scratch = new OfflineAudioContext(2, 128, rate);
    const source = scratch.createConstantSource();
    const panner = hrtf(scratch);
    native.connect.call(source, panner);
    native.connect.call(panner, scratch.destination);
    // The native one: a cue log on the page's `start` must not hear this source.
    native.start.call(source);
    await wait(250);
    const rendered = await Promise.race([native.render.call(scratch), wait(20_000)]);
    if (rendered === undefined) {
      throw new Error("Chromium's HRTF loader hung (see loadDatabase); reload the page");
    }
    return panner; // Held for the page's life: the database goes with its last panner.
  };

  class SteppedContext extends OfflineAudioContext {
    #state = 'suspended';
    #rate;
    /** Blocks rendered so far. */
    blocks = 0;
    /** The native promise for the whole buffer, once rendering has begun. */
    rendering = null;
    /** Whether the render thread is at work on a step. */
    stepping = false;
    /** Stretches it was running for: the page time each began and the context time it had then. */
    runs = [];

    constructor(options = {}) {
      const rate = options.sampleRate ?? sampleRate;
      super({ numberOfChannels: 2, length: Math.ceil(rate * maxSeconds), sampleRate: rate });
      this.#rate = rate;
      // The offline context changes state on every step; the page hears only its own changes.
      this.addEventListener('statechange', (event) => {
        if (event.isTrusted) {
          event.stopImmediatePropagation();
        }
      });
      contexts.push(this);
      database ??= loadDatabase(rate);
      // Chromium starts a new context by itself where autoplay is allowed.
      void this.#become('running');
    }
    get state() {
      return this.#state;
    }
    get baseLatency() {
      return 0;
    }
    get outputLatency() {
      return outputLatency;
    }
    get sinkId() {
      return '';
    }
    getOutputTimestamp() {
      return {
        contextTime: Math.max(0, this.currentTime - outputLatency),
        performanceTime: performance.now(),
      };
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
    /** As a live context does: the change lands after the call, then the promise, then the event. */
    async #become(next) {
      await undefined;
      if (this.#state === 'closed') {
        throw new DOMException('The context is closed', 'InvalidStateError');
      }
      if (this.#state === next) {
        return;
      }
      this.#state = next;
      if (next === 'running') {
        this.runs.push({ page: pageSeconds(), sound: (this.blocks * QUANTUM) / this.#rate });
      }
      afterAwaiters(() => this.dispatchEvent(new Event('statechange')));
    }
    /** Render until `currentTime` is the first block boundary at or after `seconds`. */
    async renderUntil(seconds) {
      const blocks = Math.ceil((seconds * this.#rate) / QUANTUM - 1e-6);
      if (blocks <= this.blocks) {
        return;
      }
      if (blocks * QUANTUM >= this.length) {
        throw new Error(`The recording is longer than its ${maxSeconds} s of sound`);
      }
      tidy(this);
      const reached = native.suspend.call(this, (blocks * QUANTUM) / this.#rate);
      if (this.rendering === null) {
        await database;
        this.stepping = true;
        this.rendering = native.render.call(this);
      } else {
        this.stepping = true;
        // Rejects only when `reached` does too, which is the error worth reporting.
        native.resume.call(this).catch(() => undefined);
      }
      await reached;
      this.blocks = blocks;
      this.stepping = false;
      releaseEnded(this);
    }
    /** Render up to the page's clock. A suspended context's time stands still, as a live one's. */
    async follow() {
      const run = this.runs.at(-1);
      if (this.#state === 'running' && run !== undefined) {
        await this.renderUntil(run.sound + pageSeconds() - run.page);
      }
    }
  }
  /** Two microtasks on, so whoever awaited the change runs before its event. */
  const afterAwaiters = (work) => {
    void Promise.resolve().then(() => queueMicrotask(work));
  };
  for (const name of [
    'createMediaElementSource',
    'createMediaStreamDestination',
    'createMediaStreamSource',
    'setSinkId',
  ]) {
    SteppedContext.prototype[name] = refuse(name);
  }
  Object.defineProperty(SteppedContext, 'name', { value: 'AudioContext' });
  if (!replaceContext) {
    return;
  }
  window.AudioContext = SteppedContext;
  for (const name of ['createBufferSource', 'createConstantSource', 'createOscillator']) {
    const create = BaseAudioContext.prototype[name];
    SteppedContext.prototype[name] = function createSource() {
      return holdEnded(create.call(this));
    };
  }
  for (const name of ['AudioBufferSourceNode', 'ConstantSourceNode', 'OscillatorNode']) {
    window[name] = new Proxy(window[name], {
      construct: (...args) => holdEnded(Reflect.construct(...args)),
    });
  }
  // Only where the browser has it: pages tell WebKit apart by this name.
  if ('webkitAudioContext' in window) {
    window.webkitAudioContext = SteppedContext;
  }

  let mix = null;
  /** End the recording: every context's samples, laid on the page's clock from page time 0. */
  const finish = async () => {
    const parts = [];
    let length = 0;
    for (const context of contexts) {
      if (context.rendering === null) {
        continue;
      }
      // Cut the graph off, or it would render everything still to come before handing over.
      const first = inputs.get(context.destination)?.at(0);
      if (first !== undefined) {
        native.disconnect.call(first.adder);
      }
      native.resume.call(context).catch(() => undefined);
      const buffer = await context.rendering;
      const rate = context.sampleRate;
      if (rate !== sampleRate) {
        throw new Error(`A context ran at ${rate} Hz in a ${sampleRate} Hz recording`);
      }
      for (const [index, run] of context.runs.entries()) {
        const from = Math.round(run.sound * rate);
        const next = context.runs[index + 1];
        const to = next ? Math.round(next.sound * rate) : context.blocks * QUANTUM;
        const at = Math.round(run.page * rate);
        parts.push({ buffer, from, to, at });
        length = Math.max(length, at + to - from);
      }
    }
    mix = new Float32Array(length * 2);
    for (const { buffer, from, to, at } of parts) {
      for (let channel = 0; channel < 2; channel++) {
        const samples = buffer.getChannelData(channel);
        for (let index = from; index < to; index++) {
          mix[(at + index - from) * 2 + channel] += samples[index];
        }
      }
    }
    return { sampleRate, frames: length };
  };
  const read = (fromFrame, count) => {
    const bytes = new Uint8Array(mix.buffer, fromFrame * 8, count * 8);
    let text = '';
    for (let at = 0; at < bytes.length; at += 0x8000) {
      text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    }
    return btoa(text);
  };
  Object.defineProperty(window, '__steppedAudio', {
    value: {
      contexts,
      advance: async () => {
        for (const context of contexts) {
          await context.follow();
        }
      },
      finish,
      read,
    },
  });
}

/** End a page's recording. Returns interleaved 32-bit float stereo from page time 0. */
export async function readSteppedAudio(page) {
  const { sampleRate, frames } = await page.evaluate(() => window.__steppedAudio.finish());
  const samples = new Float32Array(frames * 2);
  const CHUNK = 480_000;
  for (let at = 0; at < frames; at += CHUNK) {
    const count = Math.min(CHUNK, frames - at);
    const text = await page.evaluate(([a, b]) => window.__steppedAudio.read(a, b), [at, count]);
    const bytes = Buffer.from(text, 'base64');
    new Uint8Array(samples.buffer).set(bytes, at * 8);
  }
  return { sampleRate, samples };
}

/** The stereo samples between two page times, seconds; silence where nothing was rendered. */
export function sliceSound({ sampleRate, samples }, from, to) {
  const start = Math.round(from * sampleRate) * 2;
  const out = new Float32Array(Math.round((to - from) * sampleRate) * 2);
  out.set(samples.subarray(start, start + out.length));
  return { sampleRate, samples: out };
}

/** A 32-bit float stereo WAV: exactly the samples the graph rendered. */
export function writeWav(file, { sampleRate, samples }) {
  const header = Buffer.alloc(44);
  const bytes = samples.length * 4;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + bytes, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20); // IEEE float
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 8, 28);
  header.writeUInt16LE(8, 32);
  header.writeUInt16LE(32, 34);
  header.write('data', 36);
  header.writeUInt32LE(bytes, 40);
  writeFileSync(
    file,
    Buffer.concat([header, Buffer.from(samples.buffer, samples.byteOffset, bytes)])
  );
}
