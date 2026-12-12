/**
 * The score: a title theme on the start screen and, in flight, three loops
 * that start on the same sample and crossfade with play — calm cruise always,
 * a mining and towing groove while work is happening near the pilot, and a
 * combat layer under danger. Stingers mark deliveries, settlement milestones
 * and the local pilot's death, ducking the layers while they speak.
 *
 * Music follows its own checkbox, independently of Sound Effects.
 */
import { LOCAL_STORAGE_KEYS, musicIsOn } from '../constants/user-preferences';
import { isPlayViewOn } from '../ui/uiUtils';
import { logger } from '../utils/Logger';
import { setStoredItem } from '../utils/safeStorage';
import {
  activateAudio,
  getRunningMixer,
  muteMusicKeepSession,
  registerMusicAvailability,
  registerMusicSession,
} from './audioRuntime';
import type { Mixer } from './mixer';
import { readMusicIntensity, resetMusicIntensity } from './musicIntensity';
import { registerMusicThreatListener, resetMusicThreats } from './musicThreat';
import { registerRouteMusicListener, resetRouteMusic } from './routeMusic';
import { type DecodedAsset, readyAsset, requestAsset } from './sampleBank';
import type { MusicAssetId } from './soundBank';

const LAYERS = ['score-cruise', 'score-work', 'score-threat'] as const;
type LayerId = (typeof LAYERS)[number];
/** Score accents; discovery and build-complete wait for the exploring and outpost pieces. */
export type StingerId = 'delivery' | 'milestone' | 'death' | 'discovery' | 'build-complete';

const STINGER_ASSETS: Record<StingerId, MusicAssetId> = {
  delivery: 'stinger-delivery',
  milestone: 'stinger-milestone',
  death: 'stinger-death',
  discovery: 'stinger-discovery',
  'build-complete': 'stinger-build',
};

/** Everything flight needs, fetched while the title plays so Enter Universe never waits. */
const FLIGHT_MUSIC: readonly MusicAssetId[] = [...LAYERS, ...Object.values(STINGER_ASSETS)];

const TITLE_FADE_SECONDS = 1.2;
const LAYER_RISE_SECONDS = 0.7;
const LAYER_FALL_SECONDS = 2.2;
const INTENSITY_TICK_MS = 250;
/** Cruise layer level with nothing going on: about 3 dB under its full level. */
const CRUISE_CALM = 0.7;
/** Never let the stinger and the bed fight: layers dip this far while it plays. */
const STINGER_DUCK_DB = 9;

interface Loop {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

let title: Loop | null = null;
let layers: Map<LayerId, Loop> | null = null;
let layerTargets: Record<LayerId, number> = {
  'score-cruise': 1,
  'score-work': 0,
  'score-threat': 0,
};
let tick: ReturnType<typeof setInterval> | undefined;
let wanted: 'title' | 'score' | null = null;

/** Assets this module is already waiting on, for the context that requested them. */
let awaiting: { context: BaseAudioContext; ids: Set<MusicAssetId> } | null = null;

/**
 * Re-run `sync` once every listed asset has decoded. A wait is registered only
 * once per asset and context, and a failed decode (already logged) never
 * retries, so a slow or broken file cannot spin the main thread in a
 * microtask loop.
 */
function whenDecoded(ids: readonly MusicAssetId[]): void {
  const mixer = getRunningMixer();
  if (!mixer) {
    return;
  }
  const { context } = mixer;
  if (awaiting?.context !== context) {
    awaiting = { context, ids: new Set() };
  }
  const waits = awaiting;
  const missing = ids.filter((id) => !waits.ids.has(id));
  if (missing.length === 0) {
    return;
  }
  for (const id of missing) {
    waits.ids.add(id);
  }
  void Promise.all(ids.map((id) => requestAsset(context, id))).then((decoded) => {
    for (const id of missing) {
      waits.ids.delete(id);
    }
    if (awaiting === waits && decoded.every((asset) => asset !== null)) {
      sync();
    }
  });
}

function startLoop(
  mixer: Mixer,
  asset: DecodedAsset,
  output: AudioNode,
  when: number,
  level: number,
  fade: number
): Loop {
  const { context } = mixer;
  const buffer = asset.buffers[0];
  if (!buffer || !asset.loop) {
    throw new Error('Music loop is missing its decoded loop window');
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.loopStart = asset.loop.start;
  source.loopEnd = asset.loop.end;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, when);
  gain.gain.setTargetAtTime(level, when, fade / 3);
  source.connect(gain);
  gain.connect(output);
  source.start(when, asset.loop.start);
  return { source, gain };
}

function fadeOutLoop(loop: Loop, mixer: Mixer, seconds: number): void {
  const now = mixer.context.currentTime;
  loop.gain.gain.cancelScheduledValues(now);
  loop.gain.gain.setValueAtTime(loop.gain.gain.value, now);
  loop.gain.gain.setTargetAtTime(0, now, seconds / 4);
  loop.source.stop(now + seconds);
  loop.source.onended = () => {
    loop.source.disconnect();
    loop.gain.disconnect();
  };
}

function stopLoopNow(loop: Loop): void {
  loop.source.onended = null;
  try {
    loop.source.stop();
  } catch (error: unknown) {
    logger.error(
      'SOUND',
      'Music loop failed to stop',
      error instanceof Error ? error : new Error(String(error))
    );
  }
  loop.source.disconnect();
  loop.gain.disconnect();
}

function stopImmediate(): void {
  if (tick !== undefined) {
    clearInterval(tick);
    tick = undefined;
  }
  if (title) {
    stopLoopNow(title);
    title = null;
  }
  for (const loop of layers?.values() ?? []) {
    stopLoopNow(loop);
  }
  layers = null;
}

function desired(): 'title' | 'score' | null {
  if (!musicIsOn() || document.hidden) {
    return null;
  }
  return isPlayViewOn() ? 'score' : 'title';
}

function layerLevels(): Record<LayerId, number> {
  const { work, threat } = readMusicIntensity();
  // Below about -40 dB a layer is inaudible; settle it to silence instead of creeping.
  const eased = (x: number) => (x < 0.12 ? 0 : x * x * (3 - 2 * x));
  const groove = eased(work);
  const danger = eased(threat);
  return {
    // Cruise sits back while nothing happens, so action has room to rise above it.
    'score-cruise': CRUISE_CALM + (1 - CRUISE_CALM) * groove * (1 - danger) - 0.15 * danger,
    'score-work': eased(Math.min(1, Math.max(work, threat * 0.8))),
    'score-threat': danger,
  };
}

function applyIntensity(): void {
  const mixer = getRunningMixer();
  if (!mixer || !layers) {
    return;
  }
  const now = mixer.context.currentTime;
  const next = layerLevels();
  for (const id of LAYERS) {
    const loop = layers.get(id);
    const target = next[id];
    if (loop === undefined || Math.abs(target - layerTargets[id]) < 0.01) {
      continue;
    }
    const rising = target > layerTargets[id];
    loop.gain.gain.setTargetAtTime(
      target,
      now,
      (rising ? LAYER_RISE_SECONDS : LAYER_FALL_SECONDS) / 3
    );
    layerTargets[id] = target;
  }
}

function startScore(mixer: Mixer): void {
  const assets = LAYERS.map((id) => readyAsset(mixer.context, id));
  for (const id of FLIGHT_MUSIC) {
    void requestAsset(mixer.context, id);
  }
  if (assets.some((asset) => asset === undefined)) {
    whenDecoded(LAYERS);
    return;
  }
  // One start time for every layer keeps them locked to the same beat forever.
  const when = mixer.context.currentTime + 0.05;
  layerTargets = layerLevels();
  layers = new Map(
    LAYERS.map((id, index) => [
      id,
      startLoop(mixer, assets[index] as DecodedAsset, mixer.layers, when, layerTargets[id], 2.4),
    ])
  );
  tick = setInterval(applyIntensity, INTENSITY_TICK_MS);
}

function startTitle(mixer: Mixer): void {
  const asset = readyAsset(mixer.context, 'title');
  if (!asset) {
    whenDecoded(['title']);
    return;
  }
  title = startLoop(mixer, asset, mixer.music, mixer.context.currentTime + 0.02, 1, 2.5);
  for (const id of FLIGHT_MUSIC) {
    void requestAsset(mixer.context, id);
  }
}

function sync(): void {
  const want = desired();
  const mixer = getRunningMixer();
  if (want === null) {
    wanted = null;
    if (mixer) {
      if (title) {
        fadeOutLoop(title, mixer, TITLE_FADE_SECONDS);
        title = null;
      }
      if (layers) {
        for (const loop of layers.values()) {
          fadeOutLoop(loop, mixer, TITLE_FADE_SECONDS);
        }
        layers = null;
        clearInterval(tick);
        tick = undefined;
      }
    } else {
      stopImmediate();
    }
    return;
  }
  wanted = want;
  if (!mixer) {
    // The music session's start hook calls back once the context runs.
    activateAudio();
    return;
  }
  if (want === 'score') {
    if (title) {
      fadeOutLoop(title, mixer, TITLE_FADE_SECONDS);
      title = null;
    }
    if (!layers) {
      startScore(mixer);
    } else {
      applyIntensity();
    }
    return;
  }
  if (layers) {
    for (const loop of layers.values()) {
      fadeOutLoop(loop, mixer, TITLE_FADE_SECONDS);
    }
    layers = null;
    clearInterval(tick);
    tick = undefined;
  }
  if (!title) {
    startTitle(mixer);
  }
}

/** Play a score accent now. Returns whether it sounded. */
export function playStinger(kind: StingerId): boolean {
  const mixer = getRunningMixer();
  if (!mixer || desired() !== 'score') {
    return false;
  }
  const id = STINGER_ASSETS[kind];
  const asset = readyAsset(mixer.context, id);
  const buffer = asset?.buffers[0];
  if (!asset || !buffer) {
    void requestAsset(mixer.context, id);
    return false;
  }
  const source = mixer.context.createBufferSource();
  source.buffer = buffer;
  source.connect(mixer.music);
  source.onended = () => source.disconnect();
  source.start(mixer.context.currentTime, asset.starts[0] ?? 0);
  mixer.duckLayers(STINGER_DUCK_DB, buffer.duration * 0.6);
  return true;
}

function onGesture(): void {
  if (musicIsOn()) {
    activateAudio();
    sync();
  }
}

function onPlayViewOff(): void {
  resetRouteMusic();
  resetMusicThreats();
  resetMusicIntensity();
  sync();
}

export function setMusic(pref: boolean): void {
  setStoredItem(LOCAL_STORAGE_KEYS.musicOn, String(pref));
  if (pref) {
    activateAudio();
    sync();
    return;
  }
  muteMusicKeepSession();
}

registerMusicAvailability(true);
registerMusicSession({
  start: () => sync(),
  stop: stopImmediate,
  reset: stopImmediate,
});
registerMusicThreatListener(() => {
  applyIntensity();
});
registerRouteMusicListener(() => {
  applyIntensity();
});

let listenerScope: AbortController | null = null;

export function mountMusic(): void {
  if (listenerScope) {
    return;
  }
  listenerScope = new AbortController();
  const { signal } = listenerScope;
  window.addEventListener('playViewOn', sync, { signal });
  window.addEventListener('playViewOff', onPlayViewOff, { signal });
  document.addEventListener('pointerdown', onGesture, { capture: true, signal });
  document.addEventListener('touchend', onGesture, { capture: true, signal });
  document.addEventListener('keydown', onGesture, { capture: true, signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        resetRouteMusic();
      }
    },
    { signal }
  );
}

export function disposeMusic(): void {
  resetRouteMusic();
  listenerScope?.abort();
  listenerScope = null;
  stopImmediate();
  resetMusicThreats();
  resetMusicIntensity();
}

export function readMusicDiagnostics() {
  return {
    desiredMusic: wanted,
    titlePlaying: title !== null,
    layerLevels: layers ? { ...layerTargets } : null,
  };
}
