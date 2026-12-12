import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  chainOf,
  type FakeAudioContext,
  FakeGain,
  type FakeSource,
  fakeAudioFiles,
  holdDecode,
  installFakeWebAudio,
  onlyContext,
  settleAudio,
} from '../../support/fakeWebAudio';

// Audio unit tests must not connect to a developer's running game server.
vi.mock('../../../src/utils/logForwarder', () => ({
  startClientLogForwarder: vi.fn(),
  forwardLogToServer: vi.fn(),
}));

const requests = { count: 0 };
vi.mock('../../../src/audio/sampleBank', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/audio/sampleBank')>();
  return {
    ...original,
    requestAsset: (...args: Parameters<typeof original.requestAsset>) => {
      requests.count++;
      return original.requestAsset(...args);
    },
  };
});

let runtime: typeof import('../../../src/audio/audioRuntime');
let music: typeof import('../../../src/audio/music');
let engine: typeof import('../../../src/audio/soundEngine');
let worldSounds: typeof import('../../../src/audio/worldSounds');
let threat: typeof import('../../../src/audio/musicThreat');
let ui: typeof import('../../../src/ui/uiUtils');

const LAYERS = ['score-cruise', 'score-work', 'score-threat'] as const;

/** The fade gain each looping layer owns, keyed by layer. */
function layerGains(context: FakeAudioContext): Record<(typeof LAYERS)[number], number> {
  const levels = {} as Record<(typeof LAYERS)[number], number>;
  for (const layer of LAYERS) {
    const [source] = context.playingFrom(`/${layer}-`);
    if (!source) {
      throw new Error(`Expected ${layer} to be playing`);
    }
    levels[layer] = (chainOf(source)[1] as FakeGain).gain.settled;
  }
  return levels;
}

function scoreSources(context: FakeAudioContext): FakeSource[] {
  return LAYERS.flatMap((layer) => context.playingFrom(`/${layer}-`));
}

async function titleScreenWithMusic(): Promise<FakeAudioContext> {
  music.mountMusic();
  document.dispatchEvent(new Event('pointerdown'));
  await settleAudio();
  return onlyContext();
}

async function enterUniverse(): Promise<void> {
  ui.setPlayView(true);
  await settleAudio();
}

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  requests.count = 0;
  installFakeWebAudio();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  runtime = await import('../../../src/audio/audioRuntime');
  music = await import('../../../src/audio/music');
  engine = await import('../../../src/audio/soundEngine');
  worldSounds = await import('../../../src/audio/worldSounds');
  threat = await import('../../../src/audio/musicThreat');
  ui = await import('../../../src/ui/uiUtils');
});

afterEach(() => {
  ui.resetPlayView();
  music.disposeMusic();
  runtime.disposeAudioRuntime();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('the title theme loops on the start screen even with Sound Effects off', async () => {
  const context = await titleScreenWithMusic();

  const [title] = context.playingFrom('/audio/music/title-');
  expect(title?.loop).toBe(true);
  // The stored file has wrapped padding on both sides; the loop window skips it.
  expect(title?.loopStart).toBeCloseTo(0.3);
  expect(context.playing()).toHaveLength(1);
});

test('Enter Universe fades the title out and starts every score layer on one beat, cruise alone audible', async () => {
  const context = await titleScreenWithMusic();
  const [title] = context.playingFrom('/title-');

  await enterUniverse();

  expect(title?.stoppedAt).not.toBeNull();
  const layers = scoreSources(context);
  expect(layers).toHaveLength(3);
  const starts = new Set(layers.map((source) => source.started?.when));
  expect(starts.size).toBe(1);
  expect(layerGains(context)).toEqual({ 'score-cruise': 0.7, 'score-work': 0, 'score-threat': 0 });
});

test('mining near the pilot brings in the work groove, danger brings in the threat layer, and both settle back to cruise', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const context = await titleScreenWithMusic();
  await enterUniverse();

  // The score follows play even while Sound Effects stay off.
  for (let hit = 0; hit < 4; hit++) {
    engine.playCue('mining-hit', { material: 'metal' });
    await vi.advanceTimersByTimeAsync(300);
  }
  engine.playCue('rock-break', { material: 'metal', intensity: 0.5 });
  await vi.advanceTimersByTimeAsync(300);
  const mining = layerGains(context);
  expect(mining['score-work']).toBeGreaterThan(0.9);
  expect(mining['score-threat']).toBe(0);
  // The calm cruise layer lifts with the groove.
  expect(mining['score-cruise']).toBeGreaterThan(0.9);

  threat.pushMusicThreat();
  await vi.advanceTimersByTimeAsync(300);
  const danger = layerGains(context);
  expect(danger['score-threat']).toBe(1);
  expect(danger['score-cruise']).toBeLessThan(0.7);

  threat.clearMusicThreat();
  await vi.advanceTimersByTimeAsync(40_000);
  expect(layerGains(context)).toEqual({ 'score-cruise': 0.7, 'score-work': 0, 'score-threat': 0 });
});

test('a delivery stinger plays over the score and pulls the layers down while it speaks', async () => {
  const context = await titleScreenWithMusic();
  expect(music.playStinger('delivery')).toBe(false);
  await enterUniverse();

  worldSounds.playDeliveryReward();

  const [stinger] = context.playingFrom('/stinger-delivery-');
  expect(stinger).toBeDefined();
  const [cruise] = context.playingFrom('/score-cruise-');
  if (!cruise) {
    throw new Error('Expected the cruise layer');
  }
  const layersBus = chainOf(cruise)[2] as FakeGain;
  expect(layersBus).toBeInstanceOf(FakeGain);
  expect(layersBus.gain.lowest).toBeLessThan(0.4);
  expect(layersBus.gain.settled).toBe(1);
});

test('a ship death ducks the whole score under the blast', async () => {
  localStorage.setItem('soundOn', 'true');
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const [cruise] = context.playingFrom('/score-cruise-');
  if (!cruise) {
    throw new Error('Expected the cruise layer');
  }
  const ducks = chainOf(cruise).filter((node): node is FakeGain => node instanceof FakeGain);
  const before = ducks.map((gain) => gain.gain.lowest);

  engine.playCue('mining-hit', { material: 'ice' });
  expect(ducks.map((gain) => gain.gain.lowest)).toEqual(before);

  worldSounds.playShipDestroyed({ x: 0, y: 0 }, true);
  expect(context.playingFrom('/ship-explode-')).toHaveLength(1);
  expect(Math.min(...ducks.slice(2).map((gain) => gain.gain.lowest))).toBeLessThan(0.45);
});

test('Music off stops the score while effects keep playing; Sound Effects off leaves the score running', async () => {
  localStorage.setItem('soundOn', 'true');
  const context = await titleScreenWithMusic();
  await enterUniverse();
  expect(scoreSources(context)).toHaveLength(3);

  music.setMusic(false);
  expect(scoreSources(context)).toHaveLength(0);
  expect(engine.playCue('shot', { kit: 'scout' })).toBe(true);

  music.setMusic(true);
  await settleAudio();
  expect(scoreSources(context)).toHaveLength(3);
  runtime.setSound(false);
  expect(scoreSources(context)).toHaveLength(3);
  expect(context.state).toBe('running');
});

test('hiding the tab silences the score at once and returning restarts it', async () => {
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  await settleAudio();
  expect(context.playing()).toHaveLength(0);
  expect(context.state).toBe('suspended');

  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  await settleAudio();
  expect(scoreSources(context)).toHaveLength(3);
});

test('a layer that decodes late starts the whole score together without spinning the main thread', async () => {
  const release = holdDecode('/audio/music/score-threat-1.mp3');
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const waiting = requests.count;
  await settleAudio();
  await settleAudio();
  // Waiting for the slow layer costs no further requests, however long it takes.
  expect(requests.count).toBe(waiting);
  expect(scoreSources(context)).toHaveLength(0);

  release();
  await settleAudio();
  const layers = scoreSources(context);
  expect(layers).toHaveLength(3);
  expect(new Set(layers.map((source) => source.started?.when)).size).toBe(1);
});

test('a broken title file is reported once and never retried in a loop', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  fakeAudioFiles.failing.add('/audio/music/title-1.mp3');
  const context = await titleScreenWithMusic();
  const afterFailure = requests.count;
  document.dispatchEvent(new Event('pointerdown'));
  await settleAudio();

  expect(context.playing()).toHaveLength(0);
  expect(
    errors.mock.calls.filter((call) => String(call[0]).includes('Failed to load sound'))
  ).toHaveLength(1);
  expect(requests.count - afterFailure).toBeLessThanOrEqual(1);
});

test('an interrupted phone session restarts the score after a deferred device start', async () => {
  const context = await titleScreenWithMusic();
  await enterUniverse();
  context.changeState('interrupted');
  await settleAudio();
  expect(context.playing()).toHaveLength(0);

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
  rejectResume(new DOMException('Failed to start the audio device', 'InvalidStateError'));
  await settleAudio();
  expect(context.state).toBe('running');
  expect(scoreSources(context)).toHaveLength(3);
});
