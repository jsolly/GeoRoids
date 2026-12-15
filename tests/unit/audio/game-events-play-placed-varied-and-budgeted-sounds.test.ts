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
  world: typeof import('../../../src/audio/worldSounds');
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
    world: await import('../../../src/audio/worldSounds'),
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
  // Music is its own checkbox; with it off too, nothing may open.
  localStorage.setItem('musicOn', 'false');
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

test('each mineral rings with its own hit, and its break carries its own body and debris over a shared crack and sub', async () => {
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
    expect(urls.some((url) => url.includes(`/body-${material}-`))).toBe(true);
    expect(urls.some((url) => url.includes(`/debris-${material}-`))).toBe(true);
  }
  expect(context.playingFrom('/impact-crack-')).toHaveLength(4);
  expect(context.playingFrom('/impact-sub-')).toHaveLength(4);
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

  const [right, farLeft, close] = context.playingFrom('/body-rubble-');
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
    ['hull-damage', '/hull-plate-'],
    ['tow-smash', '/body-rubble-'],
    ['rock-break', '/body-rubble-'],
    ['furnace-reward', '/furnace-reward-'],
    ['tow-latch', '/tow-latch-'],
    ['mining-hit', '/hit-rubble-'],
    ['shot', '/laser-scout-'],
  ] as const;

  const levels = ladder.map(([cue, file]) => {
    audio.engine.playCue(cue, { material: 'rubble', kit: 'scout' });
    later();
    const voice = context.playingFrom(file).at(-1);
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

  audio.engine.playCue('tow-smash', { material: 'ice' });
  audio.engine.playCue('mining-hit', { material: 'ice' });
  later();
  audio.engine.playCue('tow-smash', { at: across, material: 'ice' });
  audio.engine.playCue('mining-hit', { at: across, material: 'ice' });

  const [smashHere, smashThere] = context.playingFrom('/body-ice-').map(voiceGain);
  const [chipHere, chipThere] = context.playingFrom('/hit-ice-').map(voiceGain);
  expect(smashThere).toBeGreaterThan((smashHere ?? 0) * 0.7);
  expect(chipThere).toBeLessThan((chipHere ?? 0) * 0.3);
});

test('an explosion outside the view makes no sound, and a reconnect baseline replays nothing', async () => {
  await flyWithSound();
  const context = onlyContext();

  expect(audio.engine.playCue('tow-smash', { at: { x: 5000, y: 1000 } })).toBe(false);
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
  expect(context.playingFrom('/hull-plate-')).toHaveLength(1);
  expect(context.playingFrom('/shatter-metal-')).toHaveLength(1);
});

test('turning Sound Effects off mid-flight silences every voice at once', async () => {
  await flyWithSound();
  const context = onlyContext();
  audio.engine.playCue('tow-smash', { at: listener, material: 'metal' });
  audio.engine.playCue('shot', { kit: 'scout' });
  expect(context.playing()).toHaveLength(7);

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

/** Semitones a source plays at, from its playback rate. */
function semitones(source: FakeSource | undefined): number {
  return Math.log2(source?.playbackRate.value ?? Number.NaN) * 12;
}

test('a bigger rock breaks lower and rattles longer, and only a big one also throws the blast', async () => {
  await flyWithSound();
  const context = onlyContext();
  // No random pitch, so only the rock's size moves the layers.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const near = { x: 1040, y: 1000 };

  audio.world.playRockDestroyed({ at: near, material: 'metal', size: 18 });
  later(1);
  audio.world.playRockDestroyed({ at: near, material: 'metal', size: 90 });

  const [smallBody, bigBody] = context.playingFrom('/body-metal-');
  const [smallTail, bigTail] = context.playingFrom('/debris-metal-');
  // At least three semitones lower: the big rock's body is a heavier object, and its slower tail lasts longer.
  expect(semitones(bigBody)).toBeLessThan(semitones(smallBody) - 3);
  expect(semitones(bigTail)).toBeLessThan(semitones(smallTail) - 3);
  expect(context.playingFrom('/boom-')).toHaveLength(1);
  expect(context.playingFrom('/boom-')[0]?.started?.when).toBe(bigBody?.started?.when);
});

test('a break, a towed-rock smash and a hull hit are built from different layers, so the ear tells them apart', async () => {
  await flyWithSound();
  const context = onlyContext();
  const near = { x: 1030, y: 1000 };
  const layersOf = (start: number) =>
    context.sources
      .slice(start)
      .map((source) => (source.buffer?.url ?? '').replace(/^.*\/(.*)-\d+\.mp3$/u, '$1'))
      .sort();

  let mark = context.sources.length;
  audio.world.playRockDestroyed({ at: near, material: 'ice', size: 30 });
  const rockBreak = layersOf(mark);
  later(1);
  mark = context.sources.length;
  audio.world.playRockDestroyed({ at: near, material: 'ice', size: 30, tow: 'struck' });
  const smash = layersOf(mark);
  later(1);
  mark = context.sources.length;
  audio.world.playHullDamage(0.8);
  const hull = layersOf(mark);

  expect(rockBreak).toEqual(['body-ice', 'debris-ice', 'impact-crack', 'impact-sub']);
  // The smash is the break made heavier: ice bursts like glass and the blast rides under it.
  expect(smash).toEqual([
    'body-ice',
    'boom',
    'debris-ice',
    'impact-crack',
    'impact-sub',
    'shatter-glass',
  ]);
  // The hull is a dented plate, never a rock body, and no chime.
  expect(hull).toEqual(['debris-metal', 'hull-plate', 'impact-crack', 'impact-sub']);
});

test('a run of breaks never repeats a take, and each layer of one break draws its own pitch', async () => {
  await flyWithSound();
  const context = onlyContext();
  const near = { x: 1030, y: 1000 };

  for (let rock = 0; rock < 8; rock++) {
    audio.world.playRockDestroyed({ at: near, material: 'rubble', size: 30 });
    later(0.3);
  }

  const cracks = context.sources.filter((source) => source.buffer?.url.includes('/impact-crack-'));
  const bodies = context.sources.filter((source) => source.buffer?.url.includes('/body-rubble-'));
  expect(cracks).toHaveLength(8);
  for (let index = 1; index < cracks.length; index++) {
    expect(cracks[index]?.buffer?.url).not.toBe(cracks[index - 1]?.buffer?.url);
    expect(bodies[index]?.buffer?.url).not.toBe(bodies[index - 1]?.buffer?.url);
  }
  // Every break lands at a different pitch, and its crack and body were not tuned together.
  const crackPitches = new Set(cracks.map((source) => semitones(source).toFixed(3)));
  expect(crackPitches.size).toBe(8);
  const gaps = cracks.map((crack, index) => semitones(crack) - semitones(bodies[index]));
  expect(new Set(gaps.map((gap) => gap.toFixed(3))).size).toBeGreaterThan(4);
});

test('the hull alarm pulses once as the hull falls past each warning line, never on every hit, and re-arms after repair', async () => {
  await flyWithSound();
  const context = onlyContext();
  const alarms = () =>
    context.sources.filter((source) => source.buffer?.url.includes('/hull-alarm-'));

  for (const health of [0.8, 0.6, 0.45]) {
    audio.world.playHullDamage(health);
    later(2);
  }
  expect(alarms()).toHaveLength(0);

  for (const health of [0.35, 0.3, 0.25]) {
    audio.world.playHullDamage(health);
    later(2);
  }
  expect(alarms()).toHaveLength(1);

  audio.world.playHullDamage(0.15);
  later(2);
  audio.world.playHullDamage(0.1);
  expect(alarms()).toHaveLength(2);
  // The last line sounds a step higher than the first.
  expect(semitones(alarms()[1])).toBeGreaterThan(semitones(alarms()[0]) + 1);

  // A respawned hull takes a hit at full health, then falls past the first line again.
  later(2);
  audio.world.playHullDamage(0.9);
  later(2);
  audio.world.playHullDamage(0.3);
  expect(alarms()).toHaveLength(3);
});

test('a credited delivery rings its reward chord and then a glitter of coins just after it', async () => {
  await flyWithSound();
  const context = onlyContext();
  const credited = context.currentTime;

  audio.world.playDeliveryReward();

  const [chord] = context.playingFrom('/furnace-reward-');
  const [glitter] = context.playingFrom('/reward-glitter-');
  expect(chord?.started?.when).toBe(credited);
  expect(glitter?.started?.when ?? 0).toBeGreaterThan(credited);
  expect(glitter?.started?.when ?? 1).toBeLessThan(credited + 0.06);
});
