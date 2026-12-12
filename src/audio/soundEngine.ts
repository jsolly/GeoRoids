/**
 * Plays cues through the mix: picks a variant (never the same one twice in a
 * row), jitters pitch and level, places world sounds by the local ship with
 * pan, distance gain and distance muffle, enforces per-cue and global voice
 * budgets by fading out the oldest voice, guards against flams and ducks the
 * score under big moments.
 */
import { soundIsOn } from '../constants/user-preferences';
import { logger } from '../utils/Logger';
import { getRunningMixer, registerSfxSession } from './audioRuntime';
import { CUES, type CueId, type CueOptions, type CueSpec } from './cues';
import type { Mixer } from './mixer';
import { noteCueActivity } from './musicIntensity';
import { type DecodedAsset, readyAsset, requestAsset, resetSampleBank } from './sampleBank';
import { SFX_ASSETS, type SfxAssetId } from './soundBank';
import { planBoundPlayback } from './spatialAudio';

/** Total simultaneous one-shot voices; past this the least important oldest yields. */
const MAX_VOICES = 32;
const STEAL_FADE_SECONDS = 0.03;

interface Voice {
  cue: CueId;
  priority: number;
  startedAt: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
  nodes: AudioNode[];
}

const dbToGain = (db: number): number => 10 ** (db / 20);

function resolveAsset(spec: CueSpec, options: CueOptions): SfxAssetId {
  return typeof spec.asset === 'function' ? spec.asset(options) : spec.asset;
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

export class SoundEngine {
  private readonly voices: Voice[] = [];
  private readonly loops = new Set<LoopVoice>();
  private readonly lastPlay = new Map<CueId, { at: number; variant: number }>();

  /** Session start: begin decoding every effect so the first shot is ready. */
  preload(mixer: Mixer): void {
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
    noteCueActivity(cue, plan.volumeScale);
    const mixer = getRunningMixer();
    if (!soundIsOn() || !mixer) {
      return false;
    }
    const context = mixer.context;
    const assetId = resolveAsset(spec, options);
    const asset = readyAsset(context, assetId);
    if (!asset) {
      void requestAsset(context, assetId);
      return false;
    }
    const now = context.currentTime;
    const last = this.lastPlay.get(cue);
    if (last && (now - last.at) * 1000 < spec.minIntervalMs) {
      return false;
    }
    if (!this.makeRoom(cue, spec)) {
      return false;
    }
    const variant = this.pickVariant(asset.buffers.length, last?.variant);
    const buffer = asset.buffers[variant];
    if (!buffer) {
      return false;
    }
    this.lastPlay.set(cue, { at: now, variant });

    const source = context.createBufferSource();
    source.buffer = buffer;
    const rise = (spec.rise ?? 0) * Math.min(1, Math.max(0, options.progress ?? 0));
    const semitones = options.semitones ?? (Math.random() * 2 - 1) * spec.pitchJitter + rise;
    source.playbackRate.value = 2 ** (semitones / 12);
    const intensity =
      options.intensity === undefined
        ? 1
        : 0.55 + 0.45 * Math.min(1, Math.max(0, options.intensity));
    const jitter = (Math.random() * 2 - 1) * spec.gainJitterDb;
    const gain = context.createGain();
    gain.gain.value = dbToGain(spec.gainDb + jitter) * plan.volumeScale * intensity;
    const nodes: AudioNode[] = [source, gain];
    let tail: AudioNode = source;
    if (plan.distance > 0.3) {
      const muffle = context.createBiquadFilter();
      muffle.type = 'lowpass';
      muffle.frequency.value = 1200 + 16000 * (1 - plan.distance) ** 2;
      tail.connect(muffle);
      tail = muffle;
      nodes.push(muffle);
    }
    tail.connect(gain);
    tail = gain;
    if (plan.pan !== 0) {
      const panner = context.createStereoPanner();
      panner.pan.value = plan.pan;
      tail.connect(panner);
      tail = panner;
      nodes.push(panner);
    }
    tail.connect(busFor(mixer, spec));

    const voice: Voice = { cue, priority: spec.priority, startedAt: now, source, gain, nodes };
    this.voices.push(voice);
    source.onended = () => this.release(voice);
    source.start(now, asset.starts[variant] ?? 0);
    if (spec.duck && plan.volumeScale > 0.4) {
      mixer.duckBeds(spec.duck[0] * plan.volumeScale, spec.duck[1]);
    }
    if (spec.muffle) {
      mixer.muffle(spec.muffle[0], spec.muffle[1]);
    }
    return true;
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
      try {
        voice.source.stop();
      } catch (error: unknown) {
        logger.error(
          'SOUND',
          'Sound voice failed to stop',
          error instanceof Error ? error : new Error('Non-Error thrown by stop()', { cause: error })
        );
      }
      this.release(voice);
    }
    for (const loop of [...this.loops]) {
      loop.stop(0.01);
    }
    this.lastPlay.clear();
  }

  activeVoices(): number {
    return this.voices.length;
  }

  private pickVariant(count: number, previous: number | undefined): number {
    if (count <= 1) {
      return 0;
    }
    const pick = Math.floor(Math.random() * (count - 1));
    return previous !== undefined && pick >= previous ? pick + 1 : pick;
  }

  /** Per-cue budget first, then the global cap; false when nothing may yield. */
  private makeRoom(cue: CueId, spec: CueSpec): boolean {
    const same = this.voices.filter((voice) => voice.cue === cue);
    if (same.length >= spec.voices && same[0]) {
      this.steal(same[0]);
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
    const context = voice.source.context;
    const now = context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + STEAL_FADE_SECONDS);
    try {
      voice.source.stop(now + STEAL_FADE_SECONDS);
    } catch (error: unknown) {
      logger.error(
        'SOUND',
        'Sound voice failed to stop',
        error instanceof Error ? error : new Error('Non-Error thrown by stop()', { cause: error })
      );
    }
    // It still owns its nodes until it ends, but no longer counts against budgets.
    this.forget(voice);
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
