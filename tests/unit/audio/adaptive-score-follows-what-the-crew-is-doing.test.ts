import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MUSIC_ASSETS } from '../../../src/audio/soundBank';
import {
  chainOf,
  FakeAudioContext,
  FakeFilter,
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

/** Music downloads only: the effects preload is not the score's business. */
const requests = { count: 0 };
vi.mock('../../../src/audio/sampleBank', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/audio/sampleBank')>();
  return {
    ...original,
    requestAsset: (...args: Parameters<typeof original.requestAsset>) => {
      if (args[1] in MUSIC_ASSETS) {
        requests.count++;
      }
      return original.requestAsset(...args);
    },
  };
});

let runtime: typeof import('../../../src/audio/audioRuntime');
let music: typeof import('../../../src/audio/music');
let engine: typeof import('../../../src/audio/soundEngine');
let worldSounds: typeof import('../../../src/audio/worldSounds');
let threat: typeof import('../../../src/audio/musicThreat');
let intensity: typeof import('../../../src/audio/musicIntensity');
let spatial: typeof import('../../../src/audio/spatialAudio');
let ui: typeof import('../../../src/ui/uiUtils');

const STEMS = ['score-pad', 'score-pulse', 'score-drums', 'score-lead'] as const;
type Stem = (typeof STEMS)[number];
const listener = { x: 0, y: 0 };

function stemSource(context: FakeAudioContext, stem: Stem): FakeSource {
  const [source] = context.playingFrom(`/${stem}-`);
  if (!source) {
    throw new Error(`Expected ${stem} to be playing`);
  }
  return source;
}

/** The fade gain each stem owns. */
function stemGain(context: FakeAudioContext, stem: Stem): FakeGain {
  return chainOf(stemSource(context, stem))[1] as FakeGain;
}

function audibleStems(context: FakeAudioContext): Stem[] {
  return STEMS.filter((stem) => stemGain(context, stem).gain.settled > 0.5);
}

function scoreSources(context: FakeAudioContext): FakeSource[] {
  return STEMS.flatMap((stem) => context.playingFrom(`/${stem}-`));
}

/** Context time at which the score's loop position zero sounds. */
function scoreOrigin(context: FakeAudioContext): number {
  return stemSource(context, 'score-pad').started?.when ?? Number.NaN;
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

/** Let the score's intensity tick read the game. */
async function listen(ms = 300): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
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
  intensity = await import('../../../src/audio/musicIntensity');
  spatial = await import('../../../src/audio/spatialAudio');
  ui = await import('../../../src/ui/uiUtils');
  spatial.bindGameAudio({
    getListenerPosition: () => listener,
    getViewport: () => ({ width: 1440, height: 900 }),
  });
});

afterEach(() => {
  ui.resetPlayView();
  music.disposeMusic();
  runtime.disposeAudioRuntime();
  spatial.resetGameAudio();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Report an autoplay policy the way Firefox does, for the rest of the test. */
function reportAutoplay(policy: 'allowed' | 'disallowed'): void {
  Object.defineProperty(navigator, 'getAutoplayPolicy', {
    configurable: true,
    value: (type: string) => (type === 'audiocontext' ? policy : 'disallowed'),
  });
}

function titlePlaying(): boolean {
  const context = FakeAudioContext.instances.at(-1);
  return (context?.playingFrom('/audio/music/title-').length ?? 0) > 0;
}

test('a browser that reports autoplay allowed opens the title theme with the page; one that forbids it waits for the first touch', async () => {
  try {
    reportAutoplay('allowed');
    music.mountMusic();
    await settleAudio();
    expect(titlePlaying()).toBe(true);
    music.disposeMusic();
    runtime.disposeAudioRuntime();

    reportAutoplay('disallowed');
    FakeAudioContext.instances = [];
    music.mountMusic();
    await settleAudio();
    expect(FakeAudioContext.instances).toHaveLength(0);
    document.dispatchEvent(new Event('pointerdown'));
    await settleAudio();
    expect(titlePlaying()).toBe(true);
  } finally {
    Reflect.deleteProperty(navigator, 'getAutoplayPolicy');
  }
});

test('in Chromium, which cannot report its policy, the theme starts as soon as the browser lets the audio run', async () => {
  // A Chromium tab without autoplay permission holds a new context suspended until a gesture.
  let gestured = false;
  class HeldUntilGesture extends FakeAudioContext {
    override resume = vi.fn((): Promise<void> => {
      if (!gestured) {
        return new Promise<void>(() => undefined);
      }
      this.changeState('running');
      return Promise.resolve();
    });
  }
  vi.stubGlobal('AudioContext', HeldUntilGesture);

  music.mountMusic();
  await settleAudio();
  // The context exists from the start, so the first touch only has to resume it.
  expect(FakeAudioContext.instances).toHaveLength(1);
  expect(titlePlaying()).toBe(false);

  gestured = true;
  document.dispatchEvent(new Event('pointerdown'));
  await settleAudio();
  expect(FakeAudioContext.instances).toHaveLength(1);
  expect(titlePlaying()).toBe(true);
});

test('in WebKit, which must create audio inside a gesture, the theme waits for the first touch', async () => {
  vi.stubGlobal('webkitAudioContext', FakeAudioContext);

  music.mountMusic();
  await settleAudio();
  expect(FakeAudioContext.instances).toHaveLength(0);

  document.dispatchEvent(new Event('pointerdown'));
  await settleAudio();
  expect(titlePlaying()).toBe(true);
});

test('the title theme loops on the start screen even with Sound Effects off', async () => {
  localStorage.setItem('soundOn', 'false');
  const context = await titleScreenWithMusic();

  const [title] = context.playingFrom('/audio/music/title-');
  expect(title?.loop).toBe(true);
  // The stored file has wrapped padding on both sides; the loop window skips it.
  expect(title?.loopStart).toBeCloseTo(0.3);
  // It opens on the kit's fill into the hook (bar 3 at 100 BPM), not on a slow intro.
  expect(title?.started?.offset).toBeCloseTo(0.3 + 7.2);
  expect(context.playing()).toHaveLength(1);
});

test('Enter Universe swells the title away into the launch hit, then every stem starts on one sample with the pad alone audible', async () => {
  const context = await titleScreenWithMusic();
  const [title] = context.playingFrom('/title-');

  expect(music.playStinger('launch')).toBe(true);
  expect(context.playingFrom('/stinger-launch-')).toHaveLength(1);
  expect(title?.stoppedAt).not.toBeNull();

  await enterUniverse();
  const stems = scoreSources(context);
  expect(stems).toHaveLength(4);
  expect(new Set(stems.map((source) => source.started?.when)).size).toBe(1);
  expect(audibleStems(context)).toEqual(['score-pad']);
});

test('play heats the score up stem by stem, each entering on a beat, and it settles back to the pad', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const origin = scoreOrigin(context);

  // Wingmen flying close keep the pulse ticking under a cruise.
  intensity.setNearbyPilots(2);
  context.currentTime = origin + 3.1;
  await listen();
  expect(audibleStems(context)).toEqual(['score-pad', 'score-pulse']);
  // The pulse came in on the next beat, not halfway through one.
  const entry = stemGain(context, 'score-pulse').gain.scheduled.findLast(
    (event) => event.kind === 'target'
  );
  expect(entry?.at).toBeCloseTo(origin + 3.5, 6);

  // A wingman firing beside the pilot is company, not combat: no drums yet.
  engine.playCue('wing-shot', { kit: 'hauler' });
  await listen();
  expect(audibleStems(context)).toEqual(['score-pad', 'score-pulse']);
  const cruisePad = stemGain(context, 'score-pad').gain.settled;

  // Firing and mining in the last two seconds bring in the drums.
  engine.playCue('shot', { kit: 'scout' });
  engine.playCue('mining-hit', { material: 'metal' });
  await listen();
  expect(audibleStems(context)).toEqual(['score-pad', 'score-pulse', 'score-drums']);

  // A hull hit calls the lead, and the whole score leans in above its cruise level.
  worldSounds.playHullDamage(0.7);
  await listen();
  expect(audibleStems(context)).toEqual(STEMS);
  expect(stemGain(context, 'score-pad').gain.settled).toBeGreaterThan(cruisePad * 1.2);

  // Quiet again: back to cruise once every moment has passed.
  intensity.setNearbyPilots(0);
  await listen(12_000);
  expect(audibleStems(context)).toEqual(['score-pad']);
});

test('hauling a towed rock keeps the drums in, a fast swing brings the lead, and a hunting spider holds everything up', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const context = await titleScreenWithMusic();
  await enterUniverse();

  intensity.setTowMotion(0.2);
  await listen();
  expect(audibleStems(context)).toEqual(['score-pad', 'score-pulse', 'score-drums']);

  intensity.setTowMotion(1);
  engine.playCue('mining-hit', { material: 'ice' });
  await listen();
  expect(audibleStems(context)).toEqual(STEMS);

  intensity.setTowMotion(null);
  threat.pushMusicThreat();
  await listen(12_000);
  expect(audibleStems(context)).toEqual(STEMS);

  threat.clearMusicThreat();
  await listen(12_000);
  expect(audibleStems(context)).toEqual(['score-pad']);
});

test('a delivery lands as a payoff on the next beat, in the chord that is sounding, while the stems dip under it', async () => {
  const context = await titleScreenWithMusic();
  expect(music.playStinger('delivery')).toBe(false);
  await enterUniverse();
  const origin = scoreOrigin(context);

  // 5.2 s in: the next beat is 5.5 s, inside bars 2-3, which play F.
  context.currentTime = origin + 5.2;
  worldSounds.playDeliveryReward();

  const [stinger] = context.playingFrom('/stinger-delivery-');
  expect(stinger?.buffer?.url).toBe('/audio/music/stinger-delivery-2.mp3');
  expect(stinger?.started?.when).toBeCloseTo(origin + 5.5, 6);
  expect(context.playingFrom('/furnace-reward-')).toHaveLength(1);
  const layersBus = chainOf(stemSource(context, 'score-pad'))[2] as FakeGain;
  expect(layersBus.gain.lowest).toBeLessThan(0.45);
  expect(layersBus.gain.settled).toBe(1);
  const dip = layersBus.gain.scheduled.find((event) => event.kind === 'target' && event.value < 1);
  expect(dip?.at).toBeCloseTo(origin + 5.5, 6);
});

test('a rock breaking near the pilot is answered on the next eighth note; a distant break and a quick repeat are not', async () => {
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const origin = scoreOrigin(context);

  // Bars 12-13 play Dm: 24.1 s in, the next eighth note is 24.25 s.
  context.currentTime = origin + 24.1;
  worldSounds.playRockDestroyed({
    at: { x: 40, y: 0 },
    material: 'ice',
    size: 30,
  });
  const [answer] = context.playingFrom('/stinger-break-');
  expect(answer?.buffer?.url).toBe('/audio/music/stinger-break-5.mp3');
  expect(answer?.started?.when).toBeCloseTo(origin + 24.25, 6);

  context.currentTime += 0.4;
  worldSounds.playRockDestroyed({
    at: { x: -40, y: 10 },
    material: 'ice',
    size: 30,
  });
  context.currentTime += 1;
  worldSounds.playRockDestroyed({
    at: { x: 700, y: 400 },
    material: 'ice',
    size: 30,
  });
  expect(context.playingFrom('/stinger-break-')).toHaveLength(1);
});

test('a ship death ducks the whole score under the blast', async () => {
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const ducks = chainOf(stemSource(context, 'score-pad')).filter(
    (node): node is FakeGain => node instanceof FakeGain
  );
  const before = ducks.map((gain) => gain.gain.lowest);

  engine.playCue('mining-hit', { material: 'ice' });
  expect(ducks.map((gain) => gain.gain.lowest)).toEqual(before);

  worldSounds.playShipDestroyed({ x: 0, y: 0 }, true);
  expect(context.playingFrom('/boom-')).toHaveLength(1);
  expect(Math.min(...ducks.slice(2).map((gain) => gain.gain.lowest))).toBeLessThan(0.45);
});

/** The score's level at context time `at` against `before`, in dB, past its own stem fades. */
function scoreDuckDb(context: FakeAudioContext, at: number, before: number): number {
  const level = chainOf(stemSource(context, 'score-pad'))
    .filter((node): node is FakeGain => node instanceof FakeGain)
    .slice(1)
    .reduce((product, gain) => product * gain.gain.valueAt(at), 1);
  return 20 * Math.log10(level / before);
}

/** How far the score's lows (its shelf under the bass) sit at context time `at`, dB. */
function lowsDb(context: FakeAudioContext, at: number): number {
  const shelf = chainOf(stemSource(context, 'score-pad')).find(
    (node): node is FakeFilter => node instanceof FakeFilter && node.type === 'lowshelf'
  );
  if (!shelf) {
    throw new Error('The score has no low shelf');
  }
  return shelf.gain.valueAt(at);
}

/** The world's shared muffle, as a cutoff at context time `at`. */
function muffleHz(context: FakeAudioContext, at: number): number {
  const muffle = chainOf(stemSource(context, 'score-pad')).find(
    (node): node is FakeFilter => node instanceof FakeFilter && node.type === 'lowpass'
  );
  if (!muffle) {
    throw new Error('The score does not pass the world muffle');
  }
  return muffle.frequency.valueAt(at);
}

function scoreLevel(context: FakeAudioContext, at: number): number {
  return 10 ** (scoreDuckDb(context, at, 1) / 20);
}

test('a towed-rock smash lands every layer on its frame while the score ducks and its lows clear for the boom; mining chips leave it alone', async () => {
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const before = scoreLevel(context, context.currentTime);

  engine.playCue('mining-hit', { material: 'ice' });
  expect(scoreDuckDb(context, context.currentTime + 0.02, before)).toBeCloseTo(0, 3);

  const hit = context.currentTime;
  worldSounds.playRockDestroyed({
    at: { x: 120, y: 40 },
    material: 'rubble',
    size: 40,
    tow: 'struck',
  });
  // Crack, rubble body, sub, a metal crumple, debris and the blast: one hit, many layers.
  for (const layer of [
    'impact-crack',
    'body-rubble',
    'impact-sub',
    'shatter-metal',
    'debris-rubble',
    'boom',
  ]) {
    const [source] = context.playingFrom(`/${layer}-`);
    expect(source?.started?.when ?? Number.NaN).toBeGreaterThanOrEqual(hit);
    // Everything starts with the flash; the tail trails the transient by a few ms at most.
    expect(source?.started?.when ?? Number.NaN).toBeLessThanOrEqual(hit + 0.02);
  }
  expect(scoreDuckDb(context, hit + 0.02, before)).toBeLessThan(-7);
  expect(lowsDb(context, hit + 0.02)).toBeLessThan(-14);
  // The bed comes back for the debris: within a second everything is up again.
  expect(scoreDuckDb(context, hit + 1, before)).toBeGreaterThan(-0.5);
  expect(lowsDb(context, hit + 1)).toBeGreaterThan(-0.5);
});

test('a hull hit dips the score for a quarter second and muffles the world for a breath, never longer, however many hits follow', async () => {
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const before = scoreLevel(context, context.currentTime);
  const hit = context.currentTime;

  worldSounds.playHullDamage(0.8);

  expect(scoreDuckDb(context, hit + 0.02, before)).toBeLessThan(-6);
  expect(scoreDuckDb(context, hit + 0.2, before)).toBeLessThan(-6);
  expect(scoreDuckDb(context, hit + 0.6, before)).toBeGreaterThan(-0.5);
  expect(muffleHz(context, hit + 0.1)).toBeLessThan(4000);
  expect(muffleHz(context, hit + 0.9)).toBeGreaterThan(15000);

  // A ram that keeps scraping the hull hits again and again: the muffle never stacks.
  for (let scrape = 1; scrape <= 5; scrape++) {
    context.currentTime = hit + scrape * 0.15;
    worldSounds.playHullDamage(0.8 - scrape * 0.02);
  }
  expect(muffleHz(context, hit + 0.95)).toBeGreaterThan(15000);
});

test('Music off stops the score while effects keep playing; Sound Effects off leaves the score running', async () => {
  const context = await titleScreenWithMusic();
  await enterUniverse();
  expect(scoreSources(context)).toHaveLength(4);

  music.setMusic(false);
  expect(scoreSources(context)).toHaveLength(0);
  expect(engine.playCue('shot', { kit: 'scout' })).toBe(true);

  music.setMusic(true);
  await settleAudio();
  expect(scoreSources(context)).toHaveLength(4);
  runtime.setSound(false);
  expect(scoreSources(context)).toHaveLength(4);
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
  expect(scoreSources(context)).toHaveLength(4);
});

test('a stem that decodes late starts the whole score together without spinning the main thread', async () => {
  const release = holdDecode('/audio/music/score-lead-1.mp3');
  const context = await titleScreenWithMusic();
  await enterUniverse();
  const waiting = requests.count;
  await settleAudio();
  await settleAudio();
  // Waiting for the slow stem costs no further requests, however long it takes.
  expect(requests.count).toBe(waiting);
  expect(scoreSources(context)).toHaveLength(0);

  release();
  await settleAudio();
  const stems = scoreSources(context);
  expect(stems).toHaveLength(4);
  expect(new Set(stems.map((source) => source.started?.when)).size).toBe(1);
});

test('a broken title file is reported once and never retried in a loop', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  fakeAudioFiles.failing.add('/audio/music/title-1.mp3');
  const context = await titleScreenWithMusic();
  const afterFailure = requests.count;
  document.dispatchEvent(new Event('pointerdown'));
  await settleAudio();

  expect(context.playingFrom('/music/')).toHaveLength(0);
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
  expect(scoreSources(context)).toHaveLength(4);
});
