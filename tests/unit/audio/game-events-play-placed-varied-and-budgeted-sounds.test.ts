import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  chainOf,
  FakeFilter,
  FakeGain,
  FakePanner,
  type FakeSource,
  installFakeWebAudio,
  onlyContext,
  settleAudio,
} from '../../support/fakeWebAudio';

// Audio unit tests must not connect to a developer's running game server.
vi.mock('../../../src/utils/logForwarder', () => ({
  startClientLogForwarder: vi.fn(),
  forwardLogToServer: vi.fn(),
}));

type AudioModules = {
  runtime: typeof import('../../../src/audio/audioRuntime');
  engine: typeof import('../../../src/audio/soundEngine');
  spatial: typeof import('../../../src/audio/spatialAudio');
};
let audio: AudioModules;
const listener = { x: 1000, y: 1000 };

async function flyWithSound(): Promise<void> {
  localStorage.setItem('soundOn', 'true');
  localStorage.setItem('musicOn', 'false');
  audio.runtime.activateAudio();
  await settleAudio();
}

function pan(source: FakeSource): number {
  const panner = chainOf(source).find((node): node is FakePanner => node instanceof FakePanner);
  return panner?.pan.value ?? 0;
}

function voiceGain(source: FakeSource): number {
  const gain = chainOf(source).find((node): node is FakeGain => node instanceof FakeGain);
  return gain?.gain.value ?? 1;
}

/** The voice's own distance low-pass; the mix's shared muffle filter idles wide open. */
function muffled(source: FakeSource): boolean {
  return chainOf(source).some(
    (node) => node instanceof FakeFilter && node.type === 'lowpass' && node.frequency.value < 20000
  );
}

/** Advance the audio clock past every flam guard. */
function later(seconds = 0.2): void {
  onlyContext().currentTime += seconds;
}

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  installFakeWebAudio();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  audio = {
    runtime: await import('../../../src/audio/audioRuntime'),
    engine: await import('../../../src/audio/soundEngine'),
    spatial: await import('../../../src/audio/spatialAudio'),
  };
  audio.spatial.bindGameAudio({
    getListenerPosition: () => listener,
    getViewport: () => ({ width: 1440, height: 900 }),
  });
});

afterEach(() => {
  audio.runtime.disposeAudioRuntime();
  audio.spatial.resetGameAudio();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('Sound Effects off creates no audio at all, whatever the game does', async () => {
  localStorage.setItem('soundOn', 'false');
  audio.runtime.activateAudio();
  expect(audio.engine.playCue('shot', { kit: 'scout' })).toBe(false);
  expect(audio.engine.playCue('ship-death')).toBe(false);
  await settleAudio();
  expect(fetch).not.toHaveBeenCalled();
});

test('a pilot entering flight with Sound on hears every effect from its first shot', async () => {
  await flyWithSound();
  const context = onlyContext();
  expect(context.state).toBe('running');

  expect(audio.engine.playCue('shot', { kit: 'scout' })).toBe(true);
  expect(context.playingFrom('/audio/sfx/laser-scout-')).toHaveLength(1);
});

test('each mineral rings with its own hit and break, and the Hauler fires its own heavy bolt', async () => {
  await flyWithSound();
  const context = onlyContext();
  const near = { x: 1020, y: 1000 };

  for (const material of ['ice', 'metal', 'rubble', 'crystal'] as const) {
    audio.engine.playCue('mining-hit', { at: near, material });
    audio.engine.playCue('rock-break', { at: near, material });
    later();
  }
  audio.engine.playCue('shot', { kit: 'hauler' });

  const urls = context.playing().map((source) => source.buffer?.url ?? '');
  for (const material of ['ice', 'metal', 'rubble', 'crystal']) {
    expect(urls.some((url) => url.includes(`/hit-${material}-`))).toBe(true);
    expect(urls.some((url) => url.includes(`/break-${material}-`))).toBe(true);
  }
  expect(urls.some((url) => url.includes('/laser-hauler-'))).toBe(true);
});

test('repeated shots never play the same take at the same pitch twice in a row', async () => {
  await flyWithSound();
  const context = onlyContext();

  for (let shot = 0; shot < 12; shot++) {
    audio.engine.playCue('shot', { kit: 'scout' });
    later(0.05);
  }

  const shots = context.sources.filter((source) => source.buffer?.url.includes('/laser-scout-'));
  expect(shots).toHaveLength(12);
  for (let index = 1; index < shots.length; index++) {
    const previous = shots[index - 1] as FakeSource;
    const current = shots[index] as FakeSource;
    expect(current.buffer?.url).not.toBe(previous.buffer?.url);
  }
  const rates = new Set(shots.map((source) => source.playbackRate.value.toFixed(4)));
  expect(rates.size).toBeGreaterThan(8);
  for (const rate of rates) {
    // A semitone of jitter at most, so the gun keeps its identity.
    expect(Math.abs(Math.log2(Number(rate)) * 12)).toBeLessThanOrEqual(1 + 1e-9);
  }
});

test('a rock breaking to the right of the ship sounds from the right; a distant one is quieter and duller', async () => {
  await flyWithSound();
  const context = onlyContext();

  audio.engine.playCue('rock-break', { at: { x: 1250, y: 1000 }, material: 'rubble' });
  later();
  audio.engine.playCue('rock-break', { at: { x: 300, y: 1400 }, material: 'rubble' });
  later();
  audio.engine.playCue('rock-break', { at: { x: 1010, y: 1000 }, material: 'rubble' });

  const [right, farLeft, close] = context.playingFrom('/break-rubble-');
  if (!right || !farLeft || !close) {
    throw new Error('Expected three rock breaks');
  }
  expect(pan(right)).toBeGreaterThan(0.2);
  expect(pan(farLeft)).toBeLessThan(-0.5);
  expect(Math.abs(pan(close))).toBeLessThan(0.05);
  expect(muffled(farLeft)).toBe(true);
  expect(muffled(close)).toBe(false);
  // Level jitter is at most 1.2 dB either way, far smaller than the distance falloff.
  expect(voiceGain(farLeft)).toBeLessThan(voiceGain(close) * 0.6);
});

test('the loudest thing a pilot hears is its own hull breaking, then a smash, a break, a delivery, a latch, a chip and a shot', async () => {
  await flyWithSound();
  const context = onlyContext();
  // No level jitter, so each voice plays exactly at its place in the mix.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const ladder = [
    ['hull-damage', '/hull-hit-'],
    ['tow-smash', '/smash-'],
    ['rock-break', '/break-rubble-'],
    ['furnace-reward', '/furnace-reward-'],
    ['tow-latch', '/tow-latch-'],
    ['mining-hit', '/hit-rubble-'],
    ['shot', '/laser-scout-'],
  ] as const;

  const levels = ladder.map(([cue, file]) => {
    audio.engine.playCue(cue, { material: 'rubble', kit: 'scout' });
    later();
    const [voice] = context.playingFrom(file);
    if (!voice) {
      throw new Error(`Expected ${cue} to play`);
    }
    return voiceGain(voice);
  });

  for (let rung = 1; rung < levels.length; rung++) {
    // At least 1.5 dB between neighbours, so the order survives level jitter.
    expect(levels[rung]).toBeLessThan((levels[rung - 1] ?? 0) * 0.85);
  }
  // A smash stands at least 10 dB over a mining chip.
  expect(levels[1]).toBeGreaterThan((levels[5] ?? 0) * 3.16);
});

test('a smash across the screen still lands nearly full, while a chip that far is faint', async () => {
  await flyWithSound();
  const context = onlyContext();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const across = { x: listener.x + 600, y: listener.y };

  audio.engine.playCue('tow-smash', {});
  audio.engine.playCue('mining-hit', { material: 'ice' });
  later();
  audio.engine.playCue('tow-smash', { at: across });
  audio.engine.playCue('mining-hit', { at: across, material: 'ice' });

  const [smashHere, smashThere] = context.playingFrom('/smash-').map(voiceGain);
  const [chipHere, chipThere] = context.playingFrom('/hit-ice-').map(voiceGain);
  expect(smashThere).toBeGreaterThan((smashHere ?? 0) * 0.7);
  expect(chipThere).toBeLessThan((chipHere ?? 0) * 0.3);
});

test('an explosion outside the view makes no sound, and a reconnect baseline replays nothing', async () => {
  await flyWithSound();
  const context = onlyContext();

  expect(audio.engine.playCue('big-explosion', { at: { x: 5000, y: 1000 } })).toBe(false);
  audio.spatial.withoutWorldAudio(() => {
    expect(audio.engine.playCue('rock-break', { at: listener, material: 'ice' })).toBe(false);
  });
  expect(context.playing()).toHaveLength(0);
});

test('a burst of mining hits on one frame flams into a single hit, and fast fire keeps a bounded voice count', async () => {
  await flyWithSound();
  const context = onlyContext();
  const near = { x: 1030, y: 990 };

  expect(audio.engine.playCue('mining-hit', { at: near, material: 'ice' })).toBe(true);
  expect(audio.engine.playCue('mining-hit', { at: near, material: 'ice' })).toBe(false);
  expect(context.playingFrom('/hit-ice-')).toHaveLength(1);

  for (let shot = 0; shot < 10; shot++) {
    audio.engine.playCue('shot', { kit: 'scout' });
    later(0.03);
  }
  const shots = context.sources.filter((source) => source.buffer?.url.includes('/laser-scout-'));
  expect(shots).toHaveLength(10);
  const stillSounding = shots.filter((source) => source.stoppedAt === null);
  expect(stillSounding).toHaveLength(6);
  // The oldest yield first, with a short fade rather than a click.
  expect(shots.slice(0, 4).every((source) => source.stoppedAt !== null)).toBe(true);
  expect(shots.slice(4).every((source) => source.stoppedAt === null)).toBe(true);
});

test('when the whole mix is full, a ship death still speaks and a stray shot yields to it', async () => {
  await flyWithSound();
  const context = onlyContext();
  const cues = [
    'shot',
    'mining-hit',
    'loot-pickup',
    'tap-eject',
    'rock-break',
    'tow-launch',
    'loot-break',
  ] as const;
  for (let round = 0; round < 12; round++) {
    for (const cue of cues) {
      audio.engine.playCue(cue, {
        at: { x: 1000 + round, y: 1000 },
        material: 'rubble',
        kit: 'scout',
      });
    }
    later(0.05);
  }
  expect(audio.engine.soundEngine.activeVoices()).toBe(32);

  expect(audio.engine.playCue('ship-death')).toBe(true);
  expect(audio.engine.soundEngine.activeVoices()).toBe(32);
  expect(context.playingFrom('/ship-explode-')).toHaveLength(1);
});

test('turning Sound Effects off mid-flight silences every voice at once', async () => {
  await flyWithSound();
  const context = onlyContext();
  audio.engine.playCue('big-explosion', { at: listener });
  audio.engine.playCue('shot', { kit: 'scout' });
  expect(context.playing()).toHaveLength(2);

  audio.runtime.setSound(false);

  expect(context.sources.every((source) => source.stoppedAt !== null)).toBe(true);
  expect(audio.engine.playCue('shot', { kit: 'scout' })).toBe(false);
});

test('a cue whose file is still downloading is skipped, never replayed late', async () => {
  localStorage.setItem('soundOn', 'true');
  localStorage.setItem('musicOn', 'false');
  audio.runtime.activateAudio();
  // The context is running but nothing has decoded yet.
  await Promise.resolve();
  const context = onlyContext();
  const played = audio.engine.playCue('tow-snap', { at: listener });
  await settleAudio();
  expect(played).toBe(false);
  expect(context.playingFrom('/tow-snap-')).toHaveLength(0);
});
