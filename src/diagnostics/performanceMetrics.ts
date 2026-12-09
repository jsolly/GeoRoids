import { readBitmapBudget } from '../rendering/bitmapBudget';
import type { GpuFrameStats } from '../rendering/gpuRearRenderer';
import { getClientReleaseId } from '../utils/buildInfo';
import { logger } from '../utils/Logger';

const SAMPLE_LIMIT = 4096;
const SLOW_FRAME_LIMIT = 16;
export const APPLIED_SNAPSHOT_SAMPLE_LIMIT = SAMPLE_LIMIT;
const encoder = new TextEncoder();
type Metric =
  | 'rttMs'
  | 'messageGapMs'
  | 'collectionGapMs'
  | 'frameIntervalMs'
  | 'updateMs'
  | 'renderMs'
  | 'frameCpuMs'
  | 'scanFrameIntervalMs'
  | 'flightFrameIntervalMs'
  | 'scanEnterFrameIntervalMs'
  | 'scanWideFrameIntervalMs'
  | 'scanReturnFrameIntervalMs'
  | 'unclassifiedFrameIntervalMs'
  | 'scanUpdateMs'
  | 'scanRenderMs'
  | 'scanFrameCpuMs'
  | 'scanParseMs'
  | 'scanKeyframeDecodeMs'
  | 'scanDeltaDecodeMs'
  | 'scanApplyMs'
  | 'scanSceneryBuildMs'
  | 'simpleScanTerrainBuildMs'
  | 'messageMs'
  | 'keyframeMessageMs'
  | 'deltaMessageMs'
  | 'hiddenDurationMs'
  | 'parseMs'
  | 'keyframeDecodeMs'
  | 'deltaDecodeMs'
  | 'applyMs'
  | 'inputToRenderMs'
  | 'joinMs'
  | 'recoveryMs';
type Phase = 'menu' | 'play' | 'respawn' | 'hidden';
type ScanStage = 'flight' | 'enter' | 'wide' | 'return';
type Presentation = {
  mode: 'flight' | 'simple-scan';
  cssWidth: number;
  cssHeight: number;
  backingWidth: number;
  backingHeight: number;
  dprX: number;
  dprY: number;
};
const PRESENTATION_STATE_LIMIT = 16;
export type SceneryFrame = Readonly<
  | { kind: 'native' }
  | { kind: 'cached' }
  | { kind: 'built'; cause: 'cold' | 'pan' }
  | {
      kind: 'fallback';
      reason:
        | 'source'
        | 'coverage'
        | 'pixel-limit'
        | 'dimension-limit'
        | 'allocation'
        | 'paint'
        | 'composite'
        | 'unsupported'
        | 'backend'
        | 'disabled';
    }
>;
type SlowFrame = {
  atMs: number;
  intervalMs: number;
  previousFrame: {
    stage: ScanStage;
    scenery: SceneryFrame;
    visibleSpiders: number;
    updateMs: number;
    renderMs: number;
    frameCpuMs: number;
  } | null;
};
const NATIVE_SCENERY: SceneryFrame = Object.freeze({ kind: 'native' });
const STAGE_INTERVAL: Record<ScanStage, Metric> = {
  flight: 'flightFrameIntervalMs',
  enter: 'scanEnterFrameIntervalMs',
  wide: 'scanWideFrameIntervalMs',
  return: 'scanReturnFrameIntervalMs',
};
const SCAN_ALIASES: Partial<Record<Metric, Metric>> = {
  updateMs: 'scanUpdateMs',
  renderMs: 'scanRenderMs',
  frameCpuMs: 'scanFrameCpuMs',
  parseMs: 'scanParseMs',
  keyframeDecodeMs: 'scanKeyframeDecodeMs',
  deltaDecodeMs: 'scanDeltaDecodeMs',
  applyMs: 'scanApplyMs',
};
type Samples = { values: number[]; count: number; sum: number; max: number; over33Ms: number };
type AppliedSnapshot = {
  appliedAt: number;
  ownerId: string | undefined;
  session: number;
  sequence: number;
  kind: 'keyframe' | 'delta';
  gameTime: number;
  serverTime: number | undefined;
};

/** Bounded opt-in observations; retained values are a prefix, never an implied full run. */
export class ClientPerformanceMetrics {
  private readonly series = new Map<string, Samples>();
  private readonly counters: Record<string, number> = {};
  private scanStage: ScanStage = 'flight';
  private sceneryFrame: SceneryFrame = NATIVE_SCENERY;
  private visibleSpiders = 0;
  private previousFrameValid = false;
  private previousStage: ScanStage = 'flight';
  private previousScenery: SceneryFrame = NATIVE_SCENERY;
  private previousVisibleSpiders = 0;
  private previousUpdateMs = 0;
  private previousRenderMs = 0;
  private previousCpuMs = 0;
  private observedSlowFrames = 0;
  private readonly slowFrames: SlowFrame[] = [];
  private lastSnapshot:
    | {
        sequence: number;
        kind: 'keyframe' | 'delta';
        gameTime: number;
        serverTime: number | undefined;
      }
    | undefined;
  private lastKeyframeSequence = 0;
  private snapshotSession = 0;
  private appliedSnapshotCount = 0;
  private readonly appliedSnapshots: AppliedSnapshot[] = [];

  /** Snapshot sequence numbers belong to one transport/join session. */
  resetSnapshotWitness(): void {
    this.lastSnapshot = undefined;
    this.lastKeyframeSequence = 0;
    this.snapshotSession++;
  }

  snapshotApplied(snapshot: {
    ownerId: string | undefined;
    sequence: number;
    kind: 'keyframe' | 'delta';
    gameTime: number;
    serverTime: number | undefined;
  }): void {
    this.lastSnapshot = {
      sequence: snapshot.sequence,
      kind: snapshot.kind,
      gameTime: snapshot.gameTime,
      serverTime: snapshot.serverTime,
    };
    if (this.enabled) {
      this.appliedSnapshotCount++;
      if (this.appliedSnapshots.length < APPLIED_SNAPSHOT_SAMPLE_LIMIT) {
        this.appliedSnapshots.push({
          ...snapshot,
          session: this.snapshotSession,
          appliedAt: performance.now(),
        });
      }
    }
    if (snapshot.kind === 'keyframe') {
      this.lastKeyframeSequence = snapshot.sequence;
    }
  }

  private phase: Phase = 'menu';
  private phaseStartedAt = performance.now();
  private drainOwner: string | undefined;

  claimDrain(owner: string): void {
    if (this.drainOwner !== undefined && this.drainOwner !== owner) {
      throw new Error(`Performance drain owned by ${this.drainOwner}`);
    }
    this.drainOwner = owner;
  }

  releaseDrain(owner: string): void {
    if (this.drainOwner === owner) {
      this.drainOwner = undefined;
    }
  }
  private readonly phaseDurations: Record<Phase, number> = {
    menu: 0,
    play: 0,
    respawn: 0,
    hidden: 0,
  };
  private readonly messageBytes = new Map<string, number>();
  private readonly messageCounts = new Map<string, number>();
  private lastMessageAt: number | undefined;
  private probeSequence = 0;
  private readonly pendingProbes = new Map<number, number>();
  private readonly completedProbes = new Set<number>();
  private graphicsSettings: Record<string, string | number | boolean> = {};
  private graphicsPolicyChanges = 0;
  private presentation: Presentation | null = null;
  private presentationStateKey = '';
  private presentationDirty = true;
  private presentationStateCount = 0;
  private readonly presentationStates: Array<Presentation & { stage: ScanStage }> = [];

  setPresentation(presentation: Presentation | null): void {
    this.presentation = presentation ? { ...presentation } : null;
    this.presentationDirty = true;
    this.observePresentation();
  }

  private observePresentation(): void {
    if (!this.presentationDirty) {
      return;
    }
    this.presentationDirty = false;
    const current = this.presentation ? { ...this.presentation, stage: this.scanStage } : null;
    const key = JSON.stringify(current);
    if (key === this.presentationStateKey) {
      return;
    }
    this.presentationStateKey = key;
    if (this.enabled && current) {
      this.presentationStateCount++;
      if (this.presentationStates.length < PRESENTATION_STATE_LIMIT) {
        this.presentationStates.push(current);
      }
    }
  }
  private rendererRequested: 'canvas' | 'webgl2' = 'canvas';
  private readonly rendererFrames = { canvas: 0, webgl2: 0 };
  private rendererObserver:
    | (() => { backend: 'canvas' | 'webgl2'; gpuStats: GpuFrameStats | null })
    | null = null;

  setRendererObservation(
    requested: 'canvas' | 'webgl2',
    observe: (() => { backend: 'canvas' | 'webgl2'; gpuStats: GpuFrameStats | null }) | null
  ): void {
    this.rendererRequested = requested;
    this.rendererObserver = observe;
  }

  /** After CPU timing closes, retain changed presentation stages without GPU queries. */
  recordRendererFrame(backend: 'canvas' | 'webgl2'): void {
    this.observePresentation();
    if (this.enabled) {
      this.rendererFrames[backend]++;
    }
  }

  setGraphicsSettings(settings: Record<string, string | number | boolean>): void {
    const keys = Object.keys(settings);
    if (
      this.enabled &&
      Object.keys(this.graphicsSettings).length > 0 &&
      (keys.length !== Object.keys(this.graphicsSettings).length ||
        keys.some((key) => settings[key] !== this.graphicsSettings[key]))
    ) {
      this.graphicsPolicyChanges++;
    }
    this.graphicsSettings = { ...settings };
  }

  message(kind: string, payload: string, now: number): void {
    if (!this.enabled) {
      return;
    }
    this.messageBytes.set(
      kind,
      (this.messageBytes.get(kind) ?? 0) + encoder.encode(payload).byteLength
    );
    this.messageCounts.set(kind, (this.messageCounts.get(kind) ?? 0) + 1);
    if (this.lastMessageAt !== undefined) {
      this.record('messageGapMs', now - this.lastMessageAt);
    }
    this.lastMessageAt = now;
  }

  probe(now: number): number {
    for (const _id of this.pendingProbes.keys()) {
      this.count('unansweredProbes');
    }
    this.pendingProbes.clear();
    const id = ++this.probeSequence;
    if (this.enabled) {
      this.pendingProbes.set(id, now);
    }
    return id;
  }

  pong(id: unknown, now: number): void {
    if (!this.enabled) {
      return;
    }
    if (id === undefined) {
      this.count('barePongs');
      return;
    }
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
      this.count('invalidPongs');
      return;
    }
    const started = this.pendingProbes.get(id);
    if (started === undefined) {
      this.count(this.completedProbes.has(id) ? 'duplicatePongs' : 'stalePongs');
      return;
    }
    this.pendingProbes.delete(id);
    this.completedProbes.add(id);
    if (this.completedProbes.size > 64) {
      this.completedProbes.delete(this.completedProbes.values().next().value ?? id);
    }
    this.record('rttMs', now - started);
  }

  clearProbes(): void {
    for (const _id of this.pendingProbes.keys()) {
      this.count('unansweredProbes');
    }
    this.pendingProbes.clear();
    this.lastMessageAt = undefined;
  }

  private pendingInputAt: number | undefined;
  private authoritativeStateReady = false;
  private joinStartedAt: number | undefined;
  private recoveryStartedAt: number | undefined;
  private startedAt = this.phaseStartedAt;
  private nextExportAt = this.startedAt + 15_000;
  private readServerReleaseId: (() => string | undefined) | undefined;

  constructor(public readonly enabled: boolean) {}

  observeServerRelease(observe: (() => string | undefined) | undefined): void {
    this.readServerReleaseId = observe;
  }

  setPhase(phase: Phase): void {
    const now = performance.now();
    if (this.enabled) {
      this.phaseDurations[this.phase] += now - this.phaseStartedAt;
    }
    this.phaseStartedAt = now;
    this.phase = phase;
    if (phase !== 'play' && phase !== 'respawn') {
      this.pendingInputAt = undefined;
      this.resetFrameScene();
    }
  }

  /** Camera stages include the ease-back tail after the ability timer ends. */
  setScanScene(stage: ScanStage): void {
    if (this.scanStage !== stage) {
      this.scanStage = stage;
      this.presentationDirty = true;
    }
    if (!this.enabled) {
      return;
    }
    this.sceneryFrame = NATIVE_SCENERY;
    this.visibleSpiders = 0;
  }

  setSceneryFrame(frame: SceneryFrame): void {
    if (this.enabled) {
      this.sceneryFrame = frame;
    }
  }

  recordVisibleSpiders(count: number): void {
    if (this.enabled) {
      this.visibleSpiders = count;
    }
  }

  /** A lifecycle break has no preceding presented scene to attribute. */
  resetFrameScene(): void {
    this.scanStage = 'flight';
    this.sceneryFrame = NATIVE_SCENERY;
    this.visibleSpiders = 0;
    this.previousFrameValid = false;
    this.previousScenery = NATIVE_SCENERY;
  }

  /** Called before update; this interval follows the last completed render. */
  recordFrameInterval(milliseconds: number, rafTime: number): void {
    this.record('frameIntervalMs', milliseconds);
    if (!this.enabled || !Number.isFinite(milliseconds) || milliseconds < 0) {
      return;
    }
    this.retainSample(
      this.previousFrameValid ? STAGE_INTERVAL[this.previousStage] : 'unclassifiedFrameIntervalMs',
      milliseconds
    );
    if (this.previousFrameValid && this.previousStage !== 'flight') {
      this.retainSample('scanFrameIntervalMs', milliseconds);
    }
    if (milliseconds <= 25) {
      return;
    }
    this.observedSlowFrames++;
    const smallest = this.slowFrames.at(-1);
    if (
      this.slowFrames.length === SLOW_FRAME_LIMIT &&
      smallest !== undefined &&
      milliseconds <= smallest.intervalMs
    ) {
      return;
    }
    this.slowFrames.push({
      atMs: rafTime,
      intervalMs: milliseconds,
      previousFrame: this.previousFrameValid
        ? {
            stage: this.previousStage,
            scenery: { ...this.previousScenery },
            visibleSpiders: this.previousVisibleSpiders,
            updateMs: this.previousUpdateMs,
            renderMs: this.previousRenderMs,
            frameCpuMs: this.previousCpuMs,
          }
        : null,
    });
    this.slowFrames.sort(
      (left, right) => right.intervalMs - left.intervalMs || left.atMs - right.atMs
    );
    this.slowFrames.length = Math.min(SLOW_FRAME_LIMIT, this.slowFrames.length);
  }

  /** Timings close before retaining context or allocating a slow-frame witness. */
  recordFrameWork(updateMs: number, renderMs: number, frameCpuMs: number): void {
    if (!this.enabled) {
      return;
    }
    this.record('updateMs', updateMs);
    this.record('renderMs', renderMs);
    this.record('frameCpuMs', frameCpuMs);
    this.previousFrameValid =
      Number.isFinite(updateMs) &&
      Number.isFinite(renderMs) &&
      Number.isFinite(frameCpuMs) &&
      updateMs >= 0 &&
      renderMs >= 0 &&
      frameCpuMs >= 0;
    this.previousStage = this.scanStage;
    this.previousScenery = this.sceneryFrame;
    this.previousVisibleSpiders = this.visibleSpiders;
    this.previousUpdateMs = updateMs;
    this.previousRenderMs = renderMs;
    this.previousCpuMs = frameCpuMs;
  }

  record(metric: Metric, milliseconds: number): void {
    if (!this.enabled) {
      return;
    }
    if (!Number.isFinite(milliseconds) || milliseconds < 0) {
      this.count('invalidSamples');
      return;
    }
    this.retainSample(metric, milliseconds);
    const scanAlias = SCAN_ALIASES[metric];
    if (this.scanStage !== 'flight' && scanAlias !== undefined) {
      this.retainSample(scanAlias, milliseconds);
    }
  }

  private retainSample(metric: Metric, milliseconds: number): void {
    const key = `${this.phase}.${metric}`;
    let samples = this.series.get(key);
    if (!samples) {
      samples = { values: [], count: 0, sum: 0, max: 0, over33Ms: 0 };
      this.series.set(key, samples);
    }
    samples.count++;
    samples.sum += milliseconds;
    samples.max = Math.max(samples.max, milliseconds);
    if (milliseconds > 1000 / 30) {
      samples.over33Ms++;
    }
    if (samples.values.length < SAMPLE_LIMIT) {
      samples.values.push(milliseconds);
    }
  }

  count(
    name:
      | 'inputEvents'
      | 'inputReleases'
      | 'inputCancellations'
      | 'unansweredProbes'
      | 'barePongs'
      | 'invalidPongs'
      | 'duplicatePongs'
      | 'stalePongs'
      | 'joinAttempts'
      | 'joinFailures'
      | 'joinRefusals'
      | 'messageFailures'
      | 'resyncs'
      | 'disconnects'
      | 'hiddenPeriods'
      | 'frameFailures'
      | 'invalidSamples'
      | 'recoveryAttempts'
      | 'recoveryFailures'
      | 'recoveryRefusals'
      | 'scanSceneryHits'
      | 'scanSceneryMisses'
      | 'scanSceneryBuilds'
      | 'scanSceneryFallbacks'
      | 'simpleScanFrames'
      | 'fullScanFrames'
      | 'simpleScanTerrainBuilds'
      | 'simpleScanDirectFrames'
  ): void {
    if (this.enabled) {
      this.counters[name] = (this.counters[name] ?? 0) + 1;
    }
  }

  input(now: number, kind: 'event' | 'release' | 'cancel' = 'event'): void {
    if (this.enabled && (this.phase === 'play' || this.phase === 'respawn')) {
      this.count('inputEvents');
      if (kind === 'release') {
        this.count('inputReleases');
      }
      if (kind === 'cancel') {
        this.count('inputCancellations');
        this.pendingInputAt = undefined;
        return;
      }
      this.pendingInputAt ??= now;
    }
  }

  rendered(now: number): void {
    if (this.authoritativeStateReady) {
      if (this.joinStartedAt !== undefined) {
        this.record('joinMs', now - this.joinStartedAt);
        this.joinStartedAt = undefined;
      }
      if (this.recoveryStartedAt !== undefined) {
        this.record('recoveryMs', now - this.recoveryStartedAt);
        this.recoveryStartedAt = undefined;
      }
      this.authoritativeStateReady = false;
    }
    if (this.pendingInputAt !== undefined) {
      this.record('inputToRenderMs', now - this.pendingInputAt);
      this.pendingInputAt = undefined;
    }
  }

  join(now: number): void {
    if (!this.enabled) {
      return;
    }
    this.count('joinAttempts');
    this.joinStartedAt = now;
    this.authoritativeStateReady = false;
  }

  recover(now: number): void {
    if (!this.enabled) {
      return;
    }
    if (this.recoveryStartedAt !== undefined) {
      return;
    }
    this.count('recoveryAttempts');
    this.pendingInputAt = undefined;
    this.recoveryStartedAt = now;
    this.authoritativeStateReady = false;
  }

  reconnect(attempt: number, now: number): void {
    if (attempt === 1) {
      this.count('disconnects');
    }
    this.recover(now);
  }

  joinFailed(): void {
    if (this.joinStartedAt === undefined) {
      return;
    }
    this.count('joinFailures');
    this.joinStartedAt = undefined;
  }

  /**
   * A retryable resume refusal ends the join attempt as its own outcome, so
   * attempts still equal successes plus failures plus refusals.
   */
  joinRefused(): void {
    if (this.joinStartedAt === undefined) {
      return;
    }
    this.count('joinRefusals');
    this.joinStartedAt = undefined;
  }

  recoveryFailed(): void {
    if (this.recoveryStartedAt === undefined) {
      return;
    }
    this.count('recoveryFailures');
    this.recoveryStartedAt = undefined;
  }

  /**
   * A reconnect run whose last attempt the server refused with the pilot's
   * credential kept ends the recovery as its own outcome, as `joinRefused`
   * does for a join.
   */
  recoveryRefused(): void {
    if (this.recoveryStartedAt === undefined) {
      return;
    }
    this.count('recoveryRefusals');
    this.recoveryStartedAt = undefined;
  }

  /** Clear recovery state when a session is intentionally torn down. */
  cancelRecovery(): void {
    if (!this.enabled) {
      return;
    }
    this.recoveryStartedAt = undefined;
    this.pendingInputAt = undefined;
    this.authoritativeStateReady = false;
  }

  stateApplied(): void {
    if (this.enabled) {
      this.authoritativeStateReady = true;
    }
  }

  read(reset = false, owner?: string) {
    if (reset && this.drainOwner !== undefined && owner !== this.drainOwner) {
      throw new Error(`Performance drain owned by ${this.drainOwner}`);
    }
    const now = performance.now();
    const renderer = this.rendererObserver?.();
    const result = {
      schemaVersion: 2,
      lastSnapshot: this.lastSnapshot ? { ...this.lastSnapshot } : undefined,
      appliedSnapshots: {
        count: this.appliedSnapshotCount,
        omittedSamples: this.appliedSnapshotCount - this.appliedSnapshots.length,
        values: this.appliedSnapshots.map((snapshot) => ({ ...snapshot })),
      },
      snapshotSession: this.snapshotSession,
      lastKeyframeSequence: this.lastKeyframeSequence,
      phaseDurationsMs: {
        ...this.phaseDurations,
        [this.phase]:
          this.phaseDurations[this.phase] + (this.enabled ? now - this.phaseStartedAt : 0),
      },
      messageBytes: Object.fromEntries(this.messageBytes),
      messageCounts: Object.fromEntries(this.messageCounts),
      graphicsSettings: { ...this.graphicsSettings },
      graphicsPolicyChanges: this.graphicsPolicyChanges,
      bitmapBudget: readBitmapBudget(),
      presentation: this.presentation ? { ...this.presentation, stage: this.scanStage } : null,
      presentationStates: {
        observedCount: this.presentationStateCount,
        omittedStates: this.presentationStateCount - this.presentationStates.length,
        limit: PRESENTATION_STATE_LIMIT,
        values: this.presentationStates.map((state) => ({ ...state })),
      },
      renderer: {
        requested: this.rendererRequested,
        backend: renderer?.backend ?? 'canvas',
        frames: { ...this.rendererFrames },
        gpuStats: renderer?.gpuStats ?? null,
      },
      clientReleaseId: getClientReleaseId(),
      serverReleaseId: this.readServerReleaseId?.() ?? 'unknown',
      durationMs: now - this.startedAt,
      phase: this.phase,
      pendingJoin: this.joinStartedAt !== undefined,
      pendingRecovery: this.recoveryStartedAt !== undefined,
      counters: { ...this.counters },
      slowFrames: {
        observedCount: this.observedSlowFrames,
        limit: SLOW_FRAME_LIMIT,
        selection: 'largest intervals over 25 ms; work belongs to preceding completed render',
        values: this.slowFrames.map((frame) => ({
          ...frame,
          previousFrame: frame.previousFrame
            ? { ...frame.previousFrame, scenery: { ...frame.previousFrame.scenery } }
            : null,
        })),
      },
      metrics: Object.fromEntries(
        [...this.series].map(([key, samples]) => [
          key,
          {
            ...samples,
            values: [...samples.values],
            omittedSamples: samples.count - samples.values.length,
          },
        ])
      ),
    };
    if (reset) {
      this.graphicsPolicyChanges = 0;
      this.presentationStates.length = 0;
      this.presentationStateCount = 0;
      this.presentationStateKey = '';
      this.presentationDirty = true;
      this.observePresentation();
      this.appliedSnapshots.length = 0;
      this.appliedSnapshotCount = 0;
      this.series.clear();
      this.slowFrames.length = 0;
      this.observedSlowFrames = 0;
      this.rendererFrames.canvas = 0;
      this.rendererFrames.webgl2 = 0;
      for (const phase of Object.keys(this.phaseDurations) as Phase[]) {
        this.phaseDurations[phase] = 0;
      }
      this.phaseStartedAt = now;
      this.messageBytes.clear();
      this.messageCounts.clear();
      for (const key of Object.keys(this.counters)) {
        delete this.counters[key];
      }
      this.startedAt = now;
    }
    return result;
  }

  exportIfDue(now: number): void {
    if (!this.enabled || now < this.nextExportAt) {
      return;
    }
    this.nextExportAt = now + 15_000;
    // Benchmark consumers drain raw values outside the frame callback.
    if (new URLSearchParams(window.location.search).get('performance') === 'collect') {
      return;
    }
    const report = this.read(true);
    logger.info('PERFORMANCE', 'client_interval', {
      ...report,
      metrics: Object.fromEntries(
        Object.entries(report.metrics).map(([name, samples]) => {
          const sorted = samples.values.toSorted((a, b) => a - b);
          return [
            name,
            {
              count: samples.count,
              max: samples.max,
              mean: samples.count ? samples.sum / samples.count : 0,
              p95OfRetainedSamples:
                sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? null,
              omittedSamples: samples.omittedSamples,
              over33Ms: samples.over33Ms,
            },
          ];
        })
      ),
    });
  }
}

export const clientPerformance = new ClientPerformanceMetrics(
  typeof window !== 'undefined' &&
    ['1', 'collect'].includes(new URLSearchParams(window.location.search).get('performance') ?? '')
);

/** Opt-in diagnostics have the same lifetime as the mounted game. */
export function mountPerformanceMetrics(): () => void {
  if (!clientPerformance.enabled) {
    return () => {};
  }
  const scope = new AbortController();
  const { signal } = scope;

  window.georoidsPerformance = clientPerformance;
  for (const event of [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
    'keydown',
    'keyup',
  ]) {
    window.addEventListener(
      event,
      () =>
        clientPerformance.input(
          performance.now(),
          event === 'pointercancel'
            ? 'cancel'
            : event === 'pointerup' || event === 'keyup'
              ? 'release'
              : 'event'
        ),
      {
        capture: true,
        passive: true,
        signal,
      }
    );
  }
  window.addEventListener(
    'networkReconnecting',
    (event) => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : undefined;
      if (
        typeof detail === 'object' &&
        detail !== null &&
        'attempt' in detail &&
        typeof detail.attempt === 'number'
      ) {
        clientPerformance.reconnect(detail.attempt, performance.now());
      }
    },
    { signal }
  );
  window.addEventListener(
    'networkPermanentlyDisconnected',
    (event) => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : undefined;
      // A retryable refusal keeps the credential: the pilot retries, nothing failed.
      if (typeof detail === 'object' && detail !== null && 'refusal' in detail) {
        return;
      }
      clientPerformance.joinFailed();
      clientPerformance.recoveryFailed();
    },
    { signal }
  );
  return () => {
    scope.abort();
    if (window.georoidsPerformance === clientPerformance) {
      delete window.georoidsPerformance;
    }
  };
}
