/**
 * A recording Web Audio double: every node remembers what it is connected to,
 * every parameter remembers what was scheduled on it, and every buffer knows
 * the URL it was decoded from. Tests act through the game's audio API and read
 * back which sources reach the speakers, at what level, pitch and pan.
 */
import { vi } from 'vitest';

type Scheduled =
  | { kind: 'set'; value: number; at: number }
  | { kind: 'target'; value: number; at: number; constant: number }
  | { kind: 'ramp'; value: number; at: number }
  | { kind: 'cancel'; at: number };

class FakeParam {
  readonly scheduled: Scheduled[] = [];
  /** The value before anything was scheduled, where the timeline starts. */
  private start: number;
  constructor(public value: number) {
    this.start = value;
  }
  private schedule(event: Scheduled) {
    if (this.scheduled.length === 0) {
      this.start = this.value;
    }
    this.scheduled.push(event);
  }
  setValueAtTime(value: number, at: number) {
    this.schedule({ kind: 'set', value, at });
    this.value = value;
    return this;
  }
  setTargetAtTime(value: number, at: number, constant: number) {
    this.schedule({ kind: 'target', value, at, constant });
    return this;
  }
  linearRampToValueAtTime(value: number, at: number) {
    this.schedule({ kind: 'ramp', value, at });
    return this;
  }
  exponentialRampToValueAtTime(value: number, at: number) {
    this.schedule({ kind: 'ramp', value, at });
    return this;
  }
  cancelScheduledValues(at: number) {
    this.schedule({ kind: 'cancel', at });
    return this;
  }
  /**
   * What the parameter sounds like at context time `time`, evaluating the
   * schedule the way Web Audio does: a cancel drops everything scheduled at or
   * after it, a target approaches exponentially from where the value is when it
   * starts, and a ramp runs linearly from the previous event.
   */
  valueAt(time: number): number {
    let timeline: Exclude<Scheduled, { kind: 'cancel' }>[] = [];
    for (const event of this.scheduled) {
      if (event.kind === 'cancel') {
        timeline = timeline.filter((kept) => kept.at < event.at);
      } else {
        timeline.push(event);
      }
    }
    if (timeline.length === 0) {
      return this.value;
    }
    timeline.sort((a, b) => a.at - b.at);
    let value = this.start;
    let since = 0;
    let target: { value: number; constant: number } | null = null;
    const advance = (to: number) => {
      if (target && to > since) {
        value = target.value + (value - target.value) * Math.exp(-(to - since) / target.constant);
      }
      since = Math.max(since, to);
    };
    for (const event of timeline) {
      if (event.kind === 'ramp') {
        if (time < event.at) {
          advance(since);
          const share = (time - since) / Math.max(1e-9, event.at - since);
          return value + (event.value - value) * Math.max(0, share);
        }
        value = event.value;
        since = event.at;
        target = null;
        continue;
      }
      if (event.at > time) {
        break;
      }
      advance(event.at);
      if (event.kind === 'set') {
        value = event.value;
        target = null;
      } else {
        target = { value: event.value, constant: event.constant };
      }
    }
    advance(time);
    return value;
  }
  /** The value the parameter is heading to after everything scheduled so far. */
  get settled(): number {
    let value = this.value;
    for (const event of this.scheduled) {
      if (event.kind !== 'cancel') {
        value = event.value;
      }
    }
    return value;
  }
  /** Lowest value any scheduled event aims at. */
  get lowest(): number {
    return Math.min(
      this.value,
      ...this.scheduled.flatMap((event) => (event.kind === 'cancel' ? [] : [event.value]))
    );
  }
}

class FakeNode {
  readonly outputs = new Set<FakeNode>();
  constructor(readonly context: FakeAudioContext) {}
  connect<T extends FakeNode>(target: T): T {
    this.outputs.add(target);
    return target;
  }
  disconnect(): void {
    this.outputs.clear();
  }
}

class FakeBuffer {
  readonly numberOfChannels = 2;
  readonly sampleRate = 48000;
  private readonly data: Float32Array;
  constructor(
    readonly url: string,
    readonly duration: number,
    silentLeadSeconds = 0
  ) {
    this.data = new Float32Array(Math.round(duration * this.sampleRate)).fill(0.2);
    this.data.fill(0, 0, Math.round(silentLeadSeconds * this.sampleRate));
  }
  get length(): number {
    return this.data.length;
  }
  getChannelData(): Float32Array {
    return this.data;
  }
}

export class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  readonly playbackRate = new FakeParam(1);
  started: { when: number; offset: number } | null = null;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;
  start(when = 0, offset = 0): void {
    this.started = { when, offset };
    this.context.sources.push(this);
  }
  stop(when = 0): void {
    this.stoppedAt = when;
  }
  /** The platform reports the end of playback. */
  end(): void {
    this.onended?.();
  }
}

export class FakeGain extends FakeNode {
  readonly gain = new FakeParam(1);
}

export class FakeFilter extends FakeNode {
  type = 'lowpass';
  readonly frequency = new FakeParam(350);
  readonly Q = new FakeParam(1);
  readonly gain = new FakeParam(0);
}

export class FakePanner extends FakeNode {
  readonly pan = new FakeParam(0);
}

class FakeShaper extends FakeNode {
  curve: Float32Array | null = null;
  oversample = 'none';
}

class FakeCompressor extends FakeNode {
  readonly threshold = new FakeParam(-24);
  readonly knee = new FakeParam(30);
  readonly ratio = new FakeParam(12);
  readonly attack = new FakeParam(0.003);
  readonly release = new FakeParam(0.25);
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  readonly frequency = new FakeParam(440);
  readonly detune = new FakeParam(0);
  start = vi.fn();
  stop = vi.fn();
}

class FakeSpatialPanner extends FakeNode {
  readonly positionX = new FakeParam(0);
  readonly positionY = new FakeParam(0);
  readonly positionZ = new FakeParam(0);
  panningModel = 'equalpower';
}

/** Decoded length of every fetched asset, unless a test overrides it. */
const DEFAULT_DURATION_SECONDS = 1.5;

export class FakeAudioContext extends EventTarget {
  static instances: FakeAudioContext[] = [];
  state: string = 'suspended';
  currentTime = 0;
  readonly sampleRate = 48000;
  readonly destination: FakeNode;
  readonly sources: FakeSource[] = [];
  readonly oscillators: FakeOscillator[] = [];
  resume = vi.fn((): Promise<void> => {
    this.changeState('running');
    return Promise.resolve();
  });
  suspend = vi.fn((): Promise<void> => {
    this.changeState('suspended');
    return Promise.resolve();
  });
  close = vi.fn((): Promise<void> => {
    this.changeState('closed');
    return Promise.resolve();
  });

  constructor() {
    super();
    this.destination = new FakeNode(this);
    FakeAudioContext.instances.push(this);
  }

  changeState(state: string): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }

  createGain() {
    return new FakeGain(this);
  }
  createBufferSource() {
    return new FakeSource(this);
  }
  createBiquadFilter() {
    return new FakeFilter(this);
  }
  createStereoPanner() {
    return new FakePanner(this);
  }
  createDynamicsCompressor() {
    return new FakeCompressor(this);
  }
  createWaveShaper() {
    return new FakeShaper(this);
  }
  createOscillator() {
    const oscillator = new FakeOscillator(this);
    this.oscillators.push(oscillator);
    return oscillator;
  }
  createPanner() {
    return new FakeSpatialPanner(this);
  }
  createBuffer() {
    return new FakeBuffer('unlock', 1 / 48000);
  }
  async decodeAudioData(data: ArrayBuffer): Promise<FakeBuffer> {
    const url = new TextDecoder().decode(data);
    await fakeAudioFiles.held.get(url);
    return new FakeBuffer(url, fakeAudioFiles.durations.get(url) ?? DEFAULT_DURATION_SECONDS);
  }

  /** Buffer sources that started, have not been stopped and still reach the speakers. */
  playing(): FakeSource[] {
    return this.sources.filter(
      (source) =>
        source.buffer?.url.startsWith('/') === true &&
        source.stoppedAt === null &&
        reaches(source, this.destination)
    );
  }

  /** Playing sources decoded from URLs containing `fragment`. */
  playingFrom(fragment: string): FakeSource[] {
    return this.playing().filter((source) => source.buffer?.url.includes(fragment));
  }
}

function reaches(node: FakeNode, target: FakeNode, seen = new Set<FakeNode>()): boolean {
  if (node === target) {
    return true;
  }
  if (seen.has(node)) {
    return false;
  }
  seen.add(node);
  return [...node.outputs].some((next) => reaches(next, target, seen));
}

/** Every node between `source` and the speakers, in order (first path found). */
export function chainOf(source: FakeNode): FakeNode[] {
  const path: FakeNode[] = [];
  let node: FakeNode | undefined = source;
  while (node) {
    path.push(node);
    node = [...node.outputs][0];
  }
  return path;
}

export const fakeAudioFiles = {
  durations: new Map<string, number>(),
  failing: new Set<string>(),
  /** Decodes that wait until the test resolves their promise. */
  held: new Map<string, Promise<void>>(),
  requested: [] as string[],
};

/** Hold one file's decode until the returned function is called. */
export function holdDecode(url: string): () => void {
  const { promise, resolve } = Promise.withResolvers<void>();
  fakeAudioFiles.held.set(url, promise);
  return () => {
    fakeAudioFiles.held.delete(url);
    resolve();
  };
}

/** Install the double as the page's AudioContext and fetch; returns the fetch mock. */
export function installFakeWebAudio() {
  FakeAudioContext.instances = [];
  fakeAudioFiles.durations.clear();
  fakeAudioFiles.failing.clear();
  fakeAudioFiles.held.clear();
  fakeAudioFiles.requested = [];
  vi.stubGlobal('AudioContext', FakeAudioContext);
  const fetchMock = vi.fn((url: string) => {
    fakeAudioFiles.requested.push(url);
    if (fakeAudioFiles.failing.has(url)) {
      return Promise.resolve({
        ok: false,
        status: 404,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      });
    }
    const bytes = new TextEncoder().encode(url);
    return Promise.resolve({
      ok: true,
      status: 200,
      arrayBuffer: () => Promise.resolve(bytes.buffer),
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export function onlyContext(): FakeAudioContext {
  const context = FakeAudioContext.instances.at(-1);
  if (!context) {
    throw new Error('Expected the game to create an AudioContext');
  }
  return context;
}

/** Let fetch and decode promises (and anything chained on them) finish. */
export async function settleAudio(): Promise<void> {
  for (let index = 0; index < 60; index++) {
    await Promise.resolve();
  }
}
