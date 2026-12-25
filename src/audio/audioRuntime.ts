/**
 * One AudioContext for the whole game: created inside a trusted gesture,
 * resumed and suspended with the Sound and Music preferences and the tab's
 * visibility, and rebuilt when the platform leaves its clock stalled.
 *
 * Effects and music register a session: `start` runs whenever the context is
 * running and that half is enabled (it must be idempotent), `stop` silences
 * every source, and `reset` forgets anything tied to a retired context.
 */
import { LOCAL_STORAGE_KEYS, musicIsOn, soundIsOn } from '../constants/user-preferences';
import { logger } from '../utils/Logger';
import { setStoredItem } from '../utils/safeStorage';
import { createMixer, type Mixer } from './mixer';

interface AudioSession {
  start: (mixer: Mixer) => void;
  stop: () => void;
  reset: () => void;
}

let context: AudioContext | undefined;
let mixer: Mixer | undefined;
let unlockSource: AudioBufferSourceNode | undefined;
let resuming: Promise<void> | undefined;
let suspending: Promise<void> | undefined;
let needsPlaybackRestart = false;
let musicAvailable = false;
let listenersInstalled = false;
let clockTimer: ReturnType<typeof setInterval> | undefined;
let clockSample: { time: number; observedAt: number } | undefined;
let clockProgress: 'not-observed' | 'advancing' | 'stalled' = 'not-observed';
let contextRestarts = 0;
let lastRestartReason: 'stalled-clock' | null = null;
/** The browser has let the game play once: until then it holds every sound for the first touch. */
let unlocked = false;
const unlockListeners = new Set<() => void>();
const sfxSessions = new Set<AudioSession>();
const musicSessions = new Set<AudioSession>();
const sfxStopHooks = new Set<() => void>();

function sfxEnabled(): boolean {
  return soundIsOn() && !document.hidden;
}

function musicEnabled(): boolean {
  return musicAvailable && musicIsOn() && !document.hidden;
}

function sessionEnabled(): boolean {
  return sfxEnabled() || musicEnabled();
}

function contextState(): string {
  return context?.state ?? '';
}

function isInterrupted(): boolean {
  return contextState() === 'interrupted';
}

function isAudioDeviceError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.includes('Failed to start the audio device');
}

function report(error: unknown): void {
  logger.error(
    'SOUND',
    'Audio initialization failed',
    error instanceof Error ? error : new Error(String(error))
  );
}

function reportDeferredDeviceStart(error: unknown): void {
  needsPlaybackRestart = true;
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  logger.warn('SOUND', 'Audio device start deferred', {
    contextState: contextState(),
    message: text,
  });
}

function handleContextControlError(error: unknown): void {
  if (isAudioDeviceError(error) || isInterrupted()) {
    reportDeferredDeviceStart(error);
    return;
  }
  report(error);
}

function stopSfxSources(): void {
  for (const session of sfxSessions) {
    session.stop();
  }
  for (const stop of sfxStopHooks) {
    stop();
  }
}

function stopMusicSources(): void {
  for (const session of musicSessions) {
    session.stop();
  }
}

/** Silence the effect bus at once, so a muted mix never leaks a tail. */
function setSfxBusOpen(open: boolean): void {
  mixer?.setEffectsOpen(open);
}

function stopSources(): void {
  unlockSource?.stop();
  unlockSource?.disconnect();
  unlockSource = undefined;
  stopSfxSources();
  stopMusicSources();
}

function restartPlayback(): void {
  initializeSfx();
  initializeMusic();
  needsPlaybackRestart = false;
  monitorClock();
}

function stopClockMonitor(): void {
  clearInterval(clockTimer);
  clockTimer = undefined;
  clockSample = undefined;
  clockProgress = 'not-observed';
}

function monitorClock(): void {
  if (clockTimer !== undefined || !contextIsLive() || !context) {
    return;
  }
  clockSample = { time: context.currentTime, observedAt: performance.now() };
  clockTimer = setInterval(() => {
    if (!contextIsLive() || !context || !clockSample) {
      stopClockMonitor();
      return;
    }
    const now = performance.now();
    if (context.currentTime > clockSample.time) {
      clockSample = { time: context.currentTime, observedAt: now };
      clockProgress = 'advancing';
    } else if (now - clockSample.observedAt >= 2000 && clockProgress !== 'stalled') {
      clockProgress = 'stalled';
      logger.warn('SOUND', 'Audio clock stalled; next gesture will restart audio', {
        contextState: context.state,
        contextTime: context.currentTime,
      });
    }
  }, 1000);
}

function suspend(): void {
  if (
    !context ||
    context.state === 'closed' ||
    context.state === 'suspended' ||
    isInterrupted() ||
    suspending
  ) {
    return;
  }
  const target = context;
  suspending = target
    .suspend()
    .catch((error: unknown) => {
      if (context === target) {
        handleContextControlError(error);
      }
    })
    .finally(() => {
      if (context === target) {
        suspending = undefined;
        if (sessionEnabled()) {
          resume();
        }
      }
    });
}

function resume(fromGesture = false): void {
  if (!context || !sessionEnabled() || context.state === 'closed') {
    return;
  }
  // A blocked browser resume can remain pending until another trusted gesture.
  // Retry inside that gesture rather than waiting for the blocked promise.
  if (resuming && !fromGesture) {
    return;
  }
  if (!fromGesture && isInterrupted()) {
    needsPlaybackRestart = true;
    return;
  }
  if (context.state === 'running') {
    if (fromGesture || needsPlaybackRestart) {
      restartPlayback();
    }
    return;
  }
  const target = context;
  const attempt = target
    .resume()
    .catch((error: unknown) => {
      if (context === target) {
        handleContextControlError(error);
      }
    })
    .finally(() => {
      if (context === target) {
        if (resuming === attempt) {
          resuming = undefined;
        }
        if (!sessionEnabled()) {
          suspend();
        } else if (context.state === 'running') {
          restartPlayback();
        }
      }
    });
  resuming = attempt;
}

function resumeFromGesture(event: Event): void {
  if (clockProgress === 'stalled' && event.isTrusted) {
    rebuildAudio();
    return;
  }
  resume(true);
}

function onContextStateChange(): void {
  if (context?.state === 'running' && !unlocked) {
    unlocked = true;
    for (const listener of unlockListeners) {
      listener();
    }
  }
  if (context?.state !== 'running') {
    stopClockMonitor();
    stopSources();
    needsPlaybackRestart = true;
    if (!sessionEnabled()) {
      suspend();
    }
    return;
  }
  if (!sessionEnabled()) {
    stopSources();
    suspend();
    return;
  }
  // Looping beds must restart after an interruption; SFX initializers are
  // idempotent and do not replay one-shot cues.
  restartPlayback();
}

function onVisibilityChange(): void {
  stopClockMonitor();
  if (sessionEnabled()) {
    resume();
    initializeSfx();
    initializeMusic();
  } else {
    stopSources();
    suspend();
  }
}

function initializeSfx(): void {
  setSfxBusOpen(sfxEnabled());
  if (!mixer || !sfxEnabled() || context?.state !== 'running') {
    return;
  }
  for (const session of sfxSessions) {
    session.start(mixer);
  }
}

function initializeMusic(): void {
  if (!mixer || !musicEnabled() || context?.state !== 'running') {
    return;
  }
  for (const session of musicSessions) {
    session.start(mixer);
  }
}

function resetSessions(): void {
  for (const session of [...sfxSessions, ...musicSessions]) {
    session.reset();
  }
}

function contextIsLive(): boolean {
  return sessionEnabled() && context?.state === 'running';
}

function rebuildAudio(): void {
  if (!sessionEnabled() || typeof AudioContext === 'undefined') {
    return;
  }
  const previous = context;
  stopClockMonitor();
  stopSources();
  // Forget buffers and voices of the old context, so nothing it owned can restart.
  resetSessions();
  previous?.removeEventListener('statechange', onContextStateChange);
  mixer?.dispose();
  mixer = undefined;
  context = undefined;
  resuming = undefined;
  suspending = undefined;
  needsPlaybackRestart = false;
  if (previous && previous.state !== 'closed') {
    void previous.close().catch((error: unknown) => {
      logger.error(
        'SOUND',
        'Previous audio context failed to close',
        error instanceof Error ? error : new Error(String(error))
      );
    });
  }
  contextRestarts++;
  lastRestartReason = 'stalled-clock';
  // Keep creation and resume inside the trusted gesture, without awaiting close.
  activateAudio();
  logger.info('SOUND', 'Audio context restart requested', {
    reason: lastRestartReason,
    contextRestarts,
  });
}

/** The music module declares itself, so effect-only tests never open a music session. */
export function registerMusicAvailability(available: boolean): void {
  musicAvailable = available;
}

/**
 * Called synchronously by the enabled Play/checkbox gesture, never by gameplay;
 * the score also calls it once at page load in browsers whose new context may
 * start without a gesture (it stays suspended until a gesture resumes it).
 */
export function activateAudio(): void {
  if (!sessionEnabled()) {
    return;
  }
  if (!context) {
    if (typeof AudioContext === 'undefined') {
      return;
    }
    try {
      // Creating and resuming inside the gesture preserves iOS user activation.
      context = new AudioContext();
      context.addEventListener('statechange', onContextStateChange);
      if (!listenersInstalled) {
        document.addEventListener('visibilitychange', onVisibilityChange);
        document.addEventListener('pointerdown', resumeFromGesture, true);
        document.addEventListener('touchend', resumeFromGesture, true);
        document.addEventListener('keydown', resumeFromGesture, true);
        listenersInstalled = true;
      }
      const unlock = context.createBufferSource();
      unlock.buffer = context.createBuffer(1, 1, context.sampleRate);
      unlock.connect(context.destination);
      unlockSource = unlock;
      unlock.onended = () => {
        unlock.disconnect();
        if (unlockSource === unlock) {
          unlockSource = undefined;
        }
      };
      unlock.start();
    } catch (error) {
      report(error);
      return;
    }
  }
  mixer ??= createMixer(context);
  resume(true);
  initializeSfx();
  initializeMusic();
}

export function registerSfxSession(session: AudioSession): void {
  sfxSessions.add(session);
  if (mixer && sfxEnabled() && context?.state === 'running') {
    session.start(mixer);
  }
}

export function registerMusicSession(session: AudioSession): void {
  musicSessions.add(session);
  if (mixer && musicEnabled() && context?.state === 'running') {
    session.start(mixer);
  }
}

export function registerSoundStopHook(stop: () => void): void {
  sfxStopHooks.add(stop);
}

function muteAudio(): void {
  stopClockMonitor();
  stopSources();
  setSfxBusOpen(false);
  suspend();
}

/** The Sound Effects checkbox. */
export function setSound(pref: boolean): void {
  setStoredItem(LOCAL_STORAGE_KEYS.soundOn, String(pref));
  if (pref) {
    activateAudio();
  } else {
    muteSfxKeepSession();
  }
}

/** Stop cues without tearing down a live music session. */
function muteSfxKeepSession(): void {
  stopSfxSources();
  setSfxBusOpen(false);
  if (!sessionEnabled()) {
    muteAudio();
  }
}

/** Whether the sound the player has on is still held back until the first touch, click or key. */
export function soundAwaitsTouch(): boolean {
  return !unlocked && typeof AudioContext !== 'undefined' && (soundIsOn() || musicIsOn());
}

/** Told once, when the browser lets the first sound out. */
export function subscribeSoundUnlocked(listener: () => void): () => void {
  unlockListeners.add(listener);
  return () => unlockListeners.delete(listener);
}

/** Stop beds without tearing down a live Sound Effects session. */
export function muteMusicKeepSession(): void {
  stopMusicSources();
  if (!sessionEnabled()) {
    muteAudio();
  }
}

/** The live effect bus, only while Sound Effects are on and the context runs. */
export function getSfxOutput(): { context: AudioContext; output: AudioNode } | null {
  return sfxEnabled() && context?.state === 'running' && mixer
    ? { context, output: mixer.sfx }
    : null;
}

/** The live mix while the context runs, for whichever half is enabled. */
export function getRunningMixer(): Mixer | null {
  return contextIsLive() && mixer ? mixer : null;
}

/** Snapshot only: copying diagnostics never creates or resumes audio. */
export function readAudioDiagnostics() {
  return {
    soundEnabled: soundIsOn(),
    musicEnabled: musicIsOn(),
    contextState: context?.state ?? 'not-created',
    contextTime: context?.currentTime ?? null,
    clockProgress,
    contextRestarts,
    lastRestartReason,
    sampleRate: context?.sampleRate ?? null,
    mixerReady: mixer !== undefined,
    resumePending: resuming !== undefined,
    suspendPending: suspending !== undefined,
    needsPlaybackRestart,
  };
}

/** Retire the mounted game's audio. */
export function disposeAudioRuntime(): void {
  stopClockMonitor();
  stopSources();
  resetSessions();
  document.removeEventListener('visibilitychange', onVisibilityChange);
  document.removeEventListener('pointerdown', resumeFromGesture, true);
  document.removeEventListener('touchend', resumeFromGesture, true);
  document.removeEventListener('keydown', resumeFromGesture, true);
  listenersInstalled = false;
  unlocked = false;
  const previous = context;
  previous?.removeEventListener('statechange', onContextStateChange);
  mixer?.dispose();
  mixer = undefined;
  context = undefined;
  resuming = undefined;
  suspending = undefined;
  needsPlaybackRestart = false;
  if (previous && previous.state !== 'closed') {
    void previous.close().catch(report);
  }
}
