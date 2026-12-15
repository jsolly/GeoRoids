import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  FakeAudioContext,
  installFakeWebAudio,
  onlyContext,
  settleAudio,
} from '../../support/fakeWebAudio';

// Audio unit tests must not connect to a developer's running game server.
vi.mock('../../../src/utils/logForwarder', () => ({
  startClientLogForwarder: vi.fn(),
  forwardLogToServer: vi.fn(),
}));

let runtime: typeof import('../../../src/audio/audioRuntime');
let engine: typeof import('../../../src/audio/soundEngine');
let logger: typeof import('../../../src/utils/Logger').logger;
let removeListeners: Array<() => void> = [];

function audioDeviceError(): DOMException {
  return new DOMException('Failed to start the audio device', 'InvalidStateError');
}

// Invoke the registered listener with a trusted-event double.
// Native gesture recovery of a frozen AudioContext requires manual browser evidence.
function trustedPointerDown(): void {
  const listener = vi
    .mocked(document.addEventListener)
    .mock.calls.find(([type]) => type === 'pointerdown')?.[1];
  if (typeof listener !== 'function') {
    throw new Error('Expected audio gesture listener');
  }
  listener.call(
    document,
    new Proxy(new Event('pointerdown'), {
      get(target, property, receiver) {
        return property === 'isTrusted' ? true : Reflect.get(target, property, receiver);
      },
    })
  );
}

async function soundOn(): Promise<FakeAudioContext> {
  runtime.setSound(true);
  await settleAudio();
  return onlyContext();
}

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem('musicOn', 'false');
  installFakeWebAudio();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const addEventListener = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((...args) => {
    addEventListener(...args);
    removeListeners.push(() => document.removeEventListener(...args));
  });
  runtime = await import('../../../src/audio/audioRuntime');
  engine = await import('../../../src/audio/soundEngine');
  ({ logger } = await import('../../../src/utils/Logger'));
});

afterEach(() => {
  runtime.disposeAudioRuntime();
  for (const remove of removeListeners) {
    remove();
  }
  removeListeners = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('muted play allocates no context and downloads nothing, frame after frame', async () => {
  localStorage.setItem('soundOn', 'false');
  for (let frame = 0; frame < 60; frame++) {
    engine.playCue('shot', { kit: 'scout' });
    runtime.activateAudio();
  }
  await settleAudio();
  expect(FakeAudioContext.instances).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

test('the Sound Effects gesture creates and resumes one context inside the gesture and fetches every effect', async () => {
  runtime.setSound(true);
  expect(FakeAudioContext.instances).toHaveLength(1);
  expect(onlyContext().resume).toHaveBeenCalledTimes(1);
  await settleAudio();
  runtime.activateAudio();
  expect(FakeAudioContext.instances).toHaveLength(1);
  expect(vi.mocked(fetch).mock.calls.every(([url]) => String(url).startsWith('/audio/sfx/'))).toBe(
    true
  );
  expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(60);
  expect(localStorage.getItem('soundOn')).toBe('true');
});

test('a stalled clock ignores synthetic input; a trusted touch rebuilds audio and old shots never return', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const previous = await soundOn();
  engine.playCue('shot', { kit: 'scout' });
  const [oldShot] = previous.playing();
  await vi.advanceTimersByTimeAsync(2000);
  expect(runtime.readAudioDiagnostics().clockProgress).toBe('stalled');
  await vi.advanceTimersByTimeAsync(3000);
  expect(FakeAudioContext.instances).toHaveLength(1);
  document.dispatchEvent(new Event('pointerdown'));
  await settleAudio();
  expect(FakeAudioContext.instances).toHaveLength(1);

  trustedPointerDown();
  await settleAudio();
  expect(previous.close).toHaveBeenCalledOnce();
  expect(oldShot?.stoppedAt).not.toBeNull();
  const replacement = onlyContext();
  expect(replacement).not.toBe(previous);
  expect(replacement.playing()).toHaveLength(0);
  expect(engine.playCue('shot', { kit: 'scout' })).toBe(true);
  expect(replacement.playingFrom('/laser-scout-')).toHaveLength(1);
  expect(runtime.readAudioDiagnostics()).toMatchObject({
    contextState: 'running',
    contextRestarts: 1,
    lastRestartReason: 'stalled-clock',
  });
});

test('an advancing clock and a hidden tab never trigger a rebuild', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const context = await soundOn();
  context.currentTime = 1;
  await vi.advanceTimersByTimeAsync(1000);
  expect(runtime.readAudioDiagnostics().clockProgress).toBe('advancing');
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(5000);
  expect(runtime.readAudioDiagnostics().clockProgress).toBe('not-observed');
  trustedPointerDown();
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  await settleAudio();
  expect(FakeAudioContext.instances).toHaveLength(1);
});

test('an interrupted phone session waits for a gesture, survives a deferred device start and plays again', async () => {
  const warnings = vi.spyOn(logger, 'warn');
  const errors = vi.spyOn(logger, 'error');
  const context = await soundOn();
  engine.playCue('shot', { kit: 'scout' });
  context.changeState('interrupted');
  expect(context.playing()).toHaveLength(0);
  const resumes = context.resume.mock.calls.length;
  document.dispatchEvent(new Event('visibilitychange'));
  await settleAudio();
  expect(context.resume).toHaveBeenCalledTimes(resumes);

  context.changeState('suspended');
  let rejectResume: (error: DOMException) => void = () => {};
  context.resume.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectResume = reject;
      })
  );
  document.dispatchEvent(new Event('visibilitychange'));
  document.dispatchEvent(new Event('pointerdown'));
  expect(context.resume).toHaveBeenCalledTimes(resumes + 2);
  rejectResume(audioDeviceError());
  await settleAudio();
  expect(context.state).toBe('running');
  later(context);
  expect(engine.playCue('shot', { kit: 'scout' })).toBe(true);
  expect(errors.mock.calls.some((call) => call[1] === 'Audio initialization failed')).toBe(false);
  expect(warnings.mock.calls.some((call) => call[1] === 'Audio device start deferred')).toBe(true);
});

test('a resume that completes after the pilot muted is suspended again and plays nothing', async () => {
  const context = await soundOn();
  context.changeState('interrupted');
  let finish = () => {};
  context.resume.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = () => {
          context.changeState('running');
          resolve();
        };
      })
  );
  runtime.activateAudio();
  runtime.setSound(false);
  await settleAudio();
  finish();
  await settleAudio();
  expect(context.state).toBe('suspended');
  expect(engine.playCue('shot', { kit: 'scout' })).toBe(false);
});

test('hiding the page stops every voice and returning resumes without replaying cues', async () => {
  const context = await soundOn();
  engine.playCue('tow-smash', { material: 'metal' });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  await settleAudio();
  expect(context.playing()).toHaveLength(0);
  expect(context.state).toBe('suspended');
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  await settleAudio();
  expect(context.state).toBe('running');
  expect(context.sources.filter((source) => source.buffer?.url.includes('/boom-'))).toHaveLength(1);
});

test('lifting a finger unlocks audio while an earlier resume never settles', async () => {
  const context = await soundOn();
  context.changeState('suspended');
  context.resume.mockImplementationOnce(() => new Promise<void>(() => {}));
  document.dispatchEvent(new Event('visibilitychange'));
  const attempts = context.resume.mock.calls.length;
  document.dispatchEvent(new Event('touchend'));
  expect(context.resume).toHaveBeenCalledTimes(attempts + 1);
  expect(context.state).toBe('running');
  await settleAudio();
  later(context);
  expect(engine.playCue('shot', { kit: 'scout' })).toBe(true);
});

/** Step the audio clock past every flam guard. */
function later(context: FakeAudioContext): void {
  context.currentTime += 0.5;
}
