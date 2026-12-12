import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  chainOf,
  FakeGain,
  type FakeSource,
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

const position = { x: 0, y: 0 };
let now = 0;
let runtime: typeof import('../../../src/audio/audioRuntime');
let resource: typeof import('../../../src/audio/resourceMusic');
let spatial: typeof import('../../../src/audio/spatialAudio');

interface Note {
  part: 'tap-eject' | 'loot-pickup';
  semitones: number;
  gain: number;
}

/** Every resource note that actually sounded, in order, as its transposition and level. */
function notes(): Note[] {
  return onlyContext()
    .sources.filter((source: FakeSource) =>
      /\/(tap-eject|loot-pickup)-/u.test(source.buffer?.url ?? '')
    )
    .map((source) => ({
      part: source.buffer?.url.includes('tap-eject') ? 'tap-eject' : 'loot-pickup',
      semitones: Math.round(Math.log2(source.playbackRate.value) * 12),
      // A muted session tears its voices down, so an ended note reads as silent.
      gain:
        (chainOf(source).find((node) => node instanceof FakeGain) as FakeGain | undefined)?.gain
          .value ?? 0,
    }));
}

async function soundOn(): Promise<void> {
  runtime.setSound(true);
  await settleAudio();
}

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem('musicOn', 'false');
  installFakeWebAudio();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  runtime = await import('../../../src/audio/audioRuntime');
  resource = await import('../../../src/audio/resourceMusic');
  spatial = await import('../../../src/audio/spatialAudio');
  spatial.bindGameAudio({
    getListenerPosition: () => position,
    getViewport: () => ({ width: 800, height: 600 }),
  });
});

afterEach(() => {
  runtime.disposeAudioRuntime();
  spatial.resetGameAudio();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('three pickups answer lower extraction notes with E, G, C and a longer streak varies', async () => {
  await soundOn();
  resource.playTapEjection(position);
  resource.playLootPickup(position);
  now += 350;
  resource.playTapEjection(position);
  resource.playLootPickup(position);
  now += 350;
  resource.playTapEjection(position);
  resource.playLootPickup(position);
  const played = notes();
  expect(played.filter((note) => note.part === 'tap-eject').map((note) => note.semitones)).toEqual([
    0, 7, 4,
  ]);
  expect(
    played.filter((note) => note.part === 'loot-pickup').map((note) => note.semitones)
  ).toEqual([4, 7, 12]);
  for (let i = 0; i < 9; i++) {
    now += 200;
    resource.playLootPickup(position);
  }
  expect(
    notes()
      .slice(-9)
      .map((note) => note.semitones)
  ).toEqual([2, 4, 9, 7, 9, 16, 7, 4, 12]);
  now += 1500;
  resource.playLootPickup(position);
  expect(notes().at(-1)).toMatchObject({ part: 'loot-pickup', semitones: 4 });
});

test('simultaneous pickups form a chord immediately and a mute starts a fresh phrase', async () => {
  await soundOn();
  for (let i = 0; i < 3; i++) {
    resource.playLootPickup(position);
  }
  expect(notes().map((note) => note.semitones)).toEqual([4, 7, 12]);
  runtime.setSound(false);
  resource.playTapEjection(position);
  resource.playLootPickup(position);
  expect(notes()).toHaveLength(3);
  await soundOn();
  resource.playLootPickup(position);
  expect(notes().at(-1)?.semitones).toBe(4);
});

test('offscreen, reconnect-baseline and still-loading voices do not consume melody notes', async () => {
  const release = holdDecode('/audio/sfx/loot-pickup-1.mp3');
  await soundOn();
  resource.playTapEjection({ x: 5000, y: 0 });
  resource.playLootPickup({ x: 5000, y: 0 });
  spatial.withoutWorldAudio(() => {
    resource.playTapEjection(position);
    resource.playLootPickup(position);
  });
  expect(notes()).toEqual([]);
  // The pickup chime is still decoding: that pickup is silent and keeps its note.
  resource.playLootPickup(position);
  release();
  await settleAudio();
  resource.playLootPickup(position);
  expect(notes().map((note) => note.semitones)).toEqual([4]);
  resource.playLootPickup({ x: 300, y: 0 });
  const [near, far] = notes();
  expect(far?.semitones).toBe(7);
  expect(far?.gain ?? 1).toBeLessThan((near?.gain ?? 0) * 0.6);
  resource.resetResourceMusic();
  resource.playLootPickup(position);
  expect(notes().at(-1)?.semitones).toBe(4);
});
