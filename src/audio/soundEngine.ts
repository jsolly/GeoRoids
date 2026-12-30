/**
 * Plays cues through the mix: starts each of a cue's layers on the same
 * frame, each with its own take (never the same one twice in a row) and its
 * own pitch, bends them by the event's size, jitters the level, places world
 * sounds by the local ship with pan, distance gain and distance muffle,
 * enforces per-cue and global voice budgets by fading out the oldest voice,
 * guards against flams and ducks the score under big moments.
 */
import { soundIsOn } from '../constants/user-preferences';
import { logger } from '../utils/Logger';
import { getRunningMixer, registerSfxSession } from './audioRuntime';
import { CUES, type CueId, type CueLayer, type CueOptions, type CueSpec } from './cues';
import type { Mixer } from './mixer';
import { type DecodedAsset, readyAsset, requestAsset, resetSampleBank } from './sampleBank';
import { noteCueActivity } from './scoreState';
import { SFX_ASSETS, type SfxAssetId } from './soundBank';
import { planBoundPlayback } from './spatialAudio';

/** Total simultaneous one-shot voices; past this the least important oldest yields. */
const MAX_VOICES = 32;
const STEAL_FADE_SECONDS = 0.03;
/** Time constants of the other effects dipping under a cue that `clears`, and of coming back, s. */
const CLEAR_ATTACK = 0.004;
const CLEAR_RELEASE = 0.06;
/** The shots too young to cut when a break lands on them, s. */
const CHOKE_SPARES_SECONDS = 0.12;
/** The share of a cue's duck that a quick repeat takes (`duckRestSeconds`). */
const REPEAT_DUCK = 0.5;
/** Whatever is still sounding of these when it opens is cut: the pilot's own small noises and all of the crew's. */
const HOLE_CHOKES = [
  'shot',
  'mining-hit',
  'rock-stress',
  'tow-latch',
  'tow-creak',
  'tow-twang',
  'pass-by',
  'bank-whoosh',
  'wing-shot',
  'wing-hit',
  'wing-break',
] as const;
/** And these do not start inside it, nor inside the moment a cue `clears` for itself. */
const HOLE_SILENCES: ReadonlySet<CueId> = new Set<CueId>(['wing-shot', 'wing-hit', 'wing-break']);

/** One cue as heard: every layer's source behind one level, muffle and pan. */
interface Voice {
  cue: CueId;
  priority: number;
  startedAt: number;
  sources: AudioBufferSourceNode[];
  playing: number;
  /** Its own level, linear, that a dip lets it back to. */
  level: number;
  gain: GainNode;
  nodes: AudioNode[];
}

const dbToGain = (db: number): number => 10 ** (db / 20);
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const lerp = (range: readonly [number, number] | undefined, at: number): number =>
  range ? range[0] + (range[1] - range[0]) * at : 0;

function layersOf(spec: CueSpec): readonly CueLayer[] {
  return spec.layers ?? [{ asset: spec.asset, gainDb: 0 }];
}

function resolveAsset(layer: CueLayer, options: CueOptions): SfxAssetId {
  return typeof layer.asset === 'function' ? layer.asset(options) : layer.asset;
}

function busFor(mixer: Mixer, spec: CueSpec): AudioNode {
  return mixer[spec.bus];
}

/** A looping layer (engine, cable strain) whose level, pitch and tone follow the game. */
export class LoopVoice {
  private readonly source: AudioBufferSourceNode;
  private readonly tone: BiquadFilterNode;
  private readonly level: GainNode;
  private readonly panner: StereoPannerNode;
  private stopped = false;

  constructor(
    private readonly context: AudioContext,
    decoded: DecodedAsset,
    output: AudioNode,
    private readonly onStop: (voice: LoopVoice) => void
  ) {
    this.source = context.createBufferSource();
    const buffer = decoded.buffers[0];
    if (!buffer || !decoded.loop) {
      throw new Error('Loop voice needs a decoded loop asset');
    }
    this.source.buffer = buffer;
    this.source.loop = true;
    this.source.loopStart = decoded.loop.start;
    this.source.loopEnd = decoded.loop.end;
    this.tone = context.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 2000;
    this.level = context.createGain();
    this.level.gain.value = 0;
    this.panner = context.createStereoPanner();
    this.source.connect(this.tone);
    this.tone.connect(this.level);
    this.level.connect(this.panner);
    this.panner.connect(output);
    this.source.start(context.currentTime, decoded.loop.start);
  }

  get alive(): boolean {
    return !this.stopped;
  }

  /** Glide toward new targets; repeated identical calls schedule nothing new. */
  set(level: number, rate: number, cutoff: number, glideSeconds = 0.08, pan = 0): void {
    if (this.stopped) {
      return;
    }
    const now = this.context.currentTime;
    this.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), now, glideSeconds);
    this.level.gain.setTargetAtTime(Math.max(0, level), now, glideSeconds);
    this.source.playbackRate.setTargetAtTime(Math.max(0.25, rate), now, glideSeconds);
    this.tone.frequency.setTargetAtTime(Math.max(60, cutoff), now, glideSeconds);
  }

  stop(fadeSeconds = 0.12): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    const now = this.context.currentTime;
    this.level.gain.cancelScheduledValues(now);
    this.level.gain.setTargetAtTime(0, now, fadeSeconds / 3);
    this.source.stop(now + fadeSeconds);
    this.source.onended = () => {
      for (const node of [this.source, this.tone, this.level, this.panner]) {
        node.disconnect();
      }
    };
    this.onStop(this);
  }
}

function stopSources(voice: Voice, when?: number): void {
  for (const source of voice.sources) {
    try {
      source.stop(when);
    } catch (error: unknown) {
      logger.error(
        'SOUND',
        'Sound voice failed to stop',
        error instanceof Error ? error : new Error('Non-Error thrown by stop()', { cause: error })
      );
    }
  }
}

/** Longest a cue may be held back for its frame to reach the screen, s. */
const MAX_DELAY_SECONDS = 0.5;

class SoundEngine {
  private readonly voices: Voice[] = [];
  private readonly loops = new Set<LoopVoice>();
  private readonly lastPlay = new Map<CueId, number>();
  /** The take each asset played last, so no layer repeats its previous take. */
  private readonly lastVariant = new Map<SfxAssetId, number>();
  private scoreSettled = false;
  private worldHeld = false;
  private bedsThin = false;
  /** Context time until which a hole is held open for a great blow. */
  private holeUntil = 0;

  /** Session start: begin decoding every effect so the first shot is ready. */
  preload(mixer: Mixer): void {
    mixer.settleScore(this.scoreSettled);
    if (this.worldHeld) {
      mixer.holdWorld(true);
    }
    if (this.bedsThin) {
      mixer.thinBeds(true);
    }
    for (const id of Object.keys(SFX_ASSETS) as SfxAssetId[]) {
      void requestAsset(mixer.context, id);
    }
  }

  play(cue: CueId, options: CueOptions = {}): boolean {
    const spec: CueSpec = CUES[cue];
    const plan = planBoundPlayback(options.at, spec.reach);
    if (!plan.shouldPlay) {
      return false;
    }
    // The score follows what the pilot is doing even with Sound Effects off.
    noteCueActivity(cue, plan.volumeScale, options.progress, options.delaySeconds);
    const mixer = getRunningMixer();
    if (!soundIsOn() || !mixer) {
      return false;
    }
    const context = mixer.context;
    if (HOLE_SILENCES.has(cue) && context.currentTime < this.holeUntil) {
      return false;
    }
    if (spec.skips !== undefined && Math.random() < spec.skips) {
      return false;
    }
    const size = clamp01(options.intensity ?? 1);
    const wear = clamp01(options.progress ?? 0);
    const layers = layersOf(spec)
      .filter((layer) => layer.minIntensity === undefined || size >= layer.minIntensity)
      .filter((layer) => layer.minWear === undefined || wear >= layer.minWear)
      .map((layer) => {
        const id = resolveAsset(layer, options);
        return { layer, id, asset: readyAsset(context, id) };
      });
    const missing = layers.filter((entry) => !entry.asset);
    if (missing.length > 0) {
      for (const entry of missing) {
        void requestAsset(context, entry.id);
      }
      return false;
    }
    const now = context.currentTime;
    const last = this.lastPlay.get(cue);
    if (last !== undefined && (now - last) * 1000 < spec.minIntervalMs) {
      return false;
    }
    if (!this.makeRoom(cue, spec)) {
      return false;
    }
    const duckShare = this.duckShare(cue, spec, now);
    this.lastPlay.set(cue, now);
    this.choke(spec.chokes ?? []);
    if (spec.duckRestSeconds !== undefined) {
      // One of a run cuts the tail of the one before it, so each stands clear; two at once both sound.
      this.choke([cue], now - CHOKE_SPARES_SECONDS);
    }
    const sway = (Math.random() * (spec.swayMs ?? 0)) / 1000;
    const startAt =
      now + Math.min(MAX_DELAY_SECONDS, Math.max(0, options.delaySeconds ?? 0) + sway);

    const intensity = options.intensity === undefined ? 1 : 0.55 + 0.45 * size;
    const jitter = (Math.random() * 2 - 1) * spec.gainJitterDb;
    const level =
      dbToGain(spec.gainDb + (options.levelDb ?? 0) + jitter - (spec.farDb ?? 0) * plan.distance) *
      plan.volumeScale *
      intensity;
    const gain = context.createGain();
    gain.gain.value = level;
    const nodes: AudioNode[] = [gain];
    let tail: AudioNode = gain;
    const cutoff = Math.min(
      spec.toneHz ?? Number.POSITIVE_INFINITY,
      plan.distance > 0.3 ? 1200 + 16000 * (1 - plan.distance) ** 2 : Number.POSITIVE_INFINITY
    );
    if (Number.isFinite(cutoff)) {
      const muffle = context.createBiquadFilter();
      muffle.type = 'lowpass';
      muffle.frequency.value = cutoff;
      tail.connect(muffle);
      tail = muffle;
      nodes.push(muffle);
    }
    if (plan.pan !== 0) {
      const panner = context.createStereoPanner();
      panner.pan.value = Math.sign(plan.pan) * Math.max(Math.abs(plan.pan), spec.side ?? 0);
      tail.connect(panner);
      tail = panner;
      nodes.push(panner);
    }
    tail.connect(busFor(mixer, spec));

    const voice: Voice = {
      cue,
      priority: spec.priority,
      startedAt: now,
      sources: [],
      playing: 0,
      level,
      gain,
      nodes,
    };
    const rise = (spec.rise ?? 0) * wear;
    for (const { layer, id, asset } of layers) {
      if (!asset) {
        continue;
      }
      const variant = this.pickVariant(id, asset.buffers.length);
      const buffer = asset.buffers[variant];
      if (!buffer) {
        continue;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      // Each layer draws its own pitch, so a crack, a body and a tail never repeat as one shape.
      const semitones = layer.tuned?.(options)
        ? (options.tune ?? 0)
        : (options.semitones ??
          (Math.random() * 2 - 1) * spec.pitchJitter +
            rise +
            lerp(layer.sizePitch, size) +
            lerp(layer.wearPitch, wear));
      source.playbackRate.value = 2 ** (semitones / 12);
      const layerDb =
        layer.gainDb +
        lerp(layer.sizeGainDb, size) +
        lerp(layer.wearGainDb, wear) +
        (layer.mineralGainDb?.[options.material ?? 'rubble'] ?? 0);
      if (layerDb === 0) {
        source.connect(gain);
      } else {
        const layerGain = context.createGain();
        layerGain.gain.value = dbToGain(layerDb);
        source.connect(layerGain);
        layerGain.connect(gain);
        nodes.push(layerGain);
      }
      nodes.push(source);
      voice.sources.push(source);
      voice.playing++;
      source.onended = () => {
        voice.playing--;
        if (voice.playing <= 0) {
          this.release(voice);
        }
      };
      source.start(startAt + (layer.delayMs ?? 0) / 1000, asset.starts[variant] ?? 0);
    }
    if (spec.clears) {
      this.clear(spec.clears[0] * plan.volumeScale, startAt, spec.clears[1]);
    }
    this.voices.push(voice);
    if (spec.duck && plan.volumeScale > 0.4) {
      mixer.duckBeds(spec.duck[0] * plan.volumeScale * duckShare, spec.duck[1], startAt);
    }
    if (spec.dipLows) {
      mixer.dipLows(spec.dipLows[0], spec.dipLows[1]);
    }
    if (spec.muffle) {
      mixer.muffle(spec.muffle[0], spec.muffle[1]);
    }
    return true;
  }

  /** Stand the score back, quieter and darker, while a sheet covers the game; false lets it back up. */
  settleScore(settled: boolean): void {
    this.scoreSettled = settled;
    getRunningMixer()?.settleScore(settled);
  }

  /**
   * A great blow is about to land (a towed rock's smash, a colossal rock's break, a ram that crushes the
   * hull): for `seconds` the loops and the crew are gone and the score is behind a wall, so it is a door opening
   * rather than one more thing on the pile.
   */
  openHole(seconds: number): void {
    const mixer = getRunningMixer();
    if (!mixer) {
      return;
    }
    this.choke(HOLE_CHOKES);
    this.holeUntil = mixer.context.currentTime + seconds;
    mixer.openHole(seconds);
  }

  /** A rock hangs on the pilot's line, or no longer does: the world's loops thin out under the score's low end. */
  thinBeds(thin: boolean): void {
    if (thin !== this.bedsThin) {
      this.bedsThin = thin;
      getRunningMixer()?.thinBeds(thin);
    }
  }

  /** Keep the world's sounds back while the title's launch flies in; they return behind its landing. */
  holdWorld(held: boolean): void {
    if (held !== this.worldHeld) {
      this.worldHeld = held;
      getRunningMixer()?.holdWorld(held);
    }
  }

  /** A looping voice on the world's bed bus (ducked under big events), or null while effects are off or loading. */
  startLoop(assetId: SfxAssetId): LoopVoice | null {
    const mixer = getRunningMixer();
    if (!soundIsOn() || !mixer) {
      return null;
    }
    const asset = readyAsset(mixer.context, assetId);
    if (!asset) {
      void requestAsset(mixer.context, assetId);
      return null;
    }
    const loop = new LoopVoice(mixer.context, asset, mixer.beds, (stopped) =>
      this.loops.delete(stopped)
    );
    this.loops.add(loop);
    return loop;
  }

  /** Stop every voice at once (mute, hidden tab, interrupted context). */
  stopAll(): void {
    for (const voice of [...this.voices]) {
      stopSources(voice);
      this.release(voice);
    }
    for (const loop of [...this.loops]) {
      loop.stop(0.01);
    }
    this.holeUntil = 0;
    this.lastPlay.clear();
    this.lastVariant.clear();
  }

  /** How much of its duck a cue takes now: all of it, or `REPEAT_DUCK` on the heels of its last play. */
  private duckShare(cue: CueId, spec: CueSpec, now: number): number {
    const last = this.lastPlay.get(cue);
    return last !== undefined && now - last < (spec.duckRestSeconds ?? 0) ? REPEAT_DUCK : 1;
  }

  private pickVariant(id: SfxAssetId, count: number): number {
    const previous = this.lastVariant.get(id);
    let pick = 0;
    if (count > 1) {
      pick = Math.floor(Math.random() * (count - 1));
      pick = previous !== undefined && pick >= previous ? pick + 1 : pick;
    }
    this.lastVariant.set(id, pick);
    return pick;
  }

  /** Per-cue budget first, then the global cap; false when nothing may yield. */
  private makeRoom(cue: CueId, spec: CueSpec): boolean {
    const same = this.voices.filter((voice) => voice.cue === cue);
    const [oldest] = same;
    if (same.length >= spec.voices && oldest !== undefined) {
      this.steal(oldest);
    }
    if (this.voices.length < MAX_VOICES) {
      return true;
    }
    let victim: Voice | undefined;
    for (const voice of this.voices) {
      if (voice.priority <= spec.priority && (!victim || voice.priority < victim.priority)) {
        victim = voice;
      }
    }
    if (!victim) {
      return false;
    }
    this.steal(victim);
    return true;
  }

  private steal(voice: Voice): void {
    const now = voice.gain.context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + STEAL_FADE_SECONDS);
    stopSources(voice, now + STEAL_FADE_SECONDS);
    // It still owns its nodes until it ends, but no longer counts against budgets.
    this.forget(voice);
  }

  /** Cut short every sounding voice of `cues` that started before `before` (context time). */
  private choke(cues: readonly CueId[], before = Number.POSITIVE_INFINITY): void {
    const cut = this.voices.filter((v) => cues.includes(v.cue) && v.startedAt < before);
    for (const voice of cut) {
      this.steal(voice);
    }
  }

  /** Dip every effect now sounding by `depthDb` from context time `at`, for `seconds`, and keep the crew quiet until then. */
  private clear(depthDb: number, at: number, seconds: number): void {
    this.holeUntil = Math.max(this.holeUntil, at + seconds);
    for (const { gain, level } of this.voices) {
      const now = gain.context.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.setTargetAtTime(level * dbToGain(-depthDb), at, CLEAR_ATTACK);
      gain.gain.setTargetAtTime(level, at + seconds, CLEAR_RELEASE);
    }
  }

  private forget(voice: Voice): void {
    const index = this.voices.indexOf(voice);
    if (index >= 0) {
      this.voices.splice(index, 1);
    }
  }

  private release(voice: Voice): void {
    this.forget(voice);
    for (const node of voice.nodes) {
      node.disconnect();
    }
  }
}

export const soundEngine = new SoundEngine();

registerSfxSession({
  start: (mixer) => soundEngine.preload(mixer),
  stop: () => soundEngine.stopAll(),
  reset: () => {
    soundEngine.stopAll();
    resetSampleBank();
  },
});

/** The one way gameplay makes a sound. Returns whether a voice actually started. */
export function playCue(cue: CueId, options?: CueOptions): boolean {
  try {
    return soundEngine.play(cue, options);
  } catch (error: unknown) {
    logger.error(
      'SOUND',
      'Unexpected sound playback failure',
      error instanceof Error ? error : new Error(String(error)),
      {
        cue,
      }
    );
    return false;
  }
}
