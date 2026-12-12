import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TowCable } from '../../../shared-types';
import {
  chainOf,
  FakeGain,
  FakePanner,
  installFakeWebAudio,
  onlyContext,
  settleAudio,
} from '../../support/fakeWebAudio';

// Audio unit tests must not connect to a developer's running game server.
vi.mock('../../../src/utils/logForwarder', () => ({
  startClientLogForwarder: vi.fn(),
  forwardLogToServer: vi.fn(),
}));

const listener = { x: 0, y: 0 };
let runtime: typeof import('../../../src/audio/audioRuntime');
let loops: typeof import('../../../src/audio/shipLoops');
let world: typeof import('../../../src/audio/worldSounds');
let intensity: typeof import('../../../src/audio/musicIntensity');
let sounds: typeof import('../../../src/audio/soundEngine');

interface Hull {
  kitId: 'scout' | 'hauler';
  thrusting: boolean;
  velocity: { x: number; y: number };
  position: { x: number; y: number };
  health: number;
  exploding: boolean;
  towCable: TowCable | null;
}

function hull(overrides: Partial<Hull> = {}): Hull {
  return {
    kitId: 'hauler',
    thrusting: false,
    velocity: { x: 0, y: 0 },
    position: { ...listener },
    health: 100,
    exploding: false,
    towCable: null,
    ...overrides,
  };
}

/** Level the named loop is gliding toward, or null when it is not sounding. */
function loopLevel(fragment: string): number | null {
  const [source] = onlyContext().playingFrom(fragment);
  if (!source) {
    return null;
  }
  const gain = chainOf(source).find((node): node is FakeGain => node instanceof FakeGain);
  return gain?.gain.settled ?? null;
}

/** Loops decode on first use; the next frame starts them. */
interface Cargo {
  position: { x: number; y: number };
  velocity: { x: number; y: number };
}

/** Towed rock at `x` on the ship's axis, drifting with the ship unless told otherwise. */
function rockAt(x: number, velocity = { x: 0, y: 0 }): Cargo {
  return { position: { x, y: 0 }, velocity };
}

async function frame(ship: Hull, cargo?: Cargo): Promise<void> {
  loops.updateShipLoops(ship, cargo);
  await settleAudio();
  loops.updateShipLoops(ship, cargo);
}

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem('soundOn', 'true');
  localStorage.setItem('musicOn', 'false');
  installFakeWebAudio();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  runtime = await import('../../../src/audio/audioRuntime');
  loops = await import('../../../src/audio/shipLoops');
  world = await import('../../../src/audio/worldSounds');
  intensity = await import('../../../src/audio/musicIntensity');
  sounds = await import('../../../src/audio/soundEngine');
  const spatial = await import('../../../src/audio/spatialAudio');
  spatial.bindGameAudio({
    getListenerPosition: () => listener,
    getViewport: () => ({ width: 1280, height: 720 }),
  });
  runtime.activateAudio();
  await settleAudio();
});

afterEach(() => {
  loops.stopShipLoops();
  runtime.disposeAudioRuntime();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('each hull has its own engine, which swells under thrust and stops when the ship dies', async () => {
  const ship = hull({ kitId: 'scout' });
  await frame(ship);
  const idle = loopLevel('/engine-scout-');
  expect(idle).toBeGreaterThan(0);
  expect(loopLevel('/engine-hauler-')).toBeNull();

  ship.thrusting = true;
  ship.velocity = { x: 6, y: 0 };
  loops.updateShipLoops(ship);
  expect(loopLevel('/engine-scout-')).toBeGreaterThan((idle ?? 0) * 3);
  const [engine] = onlyContext().playingFrom('/engine-scout-');
  expect(engine?.playbackRate.settled).toBeGreaterThan(1);

  ship.kitId = 'hauler';
  await frame(ship);
  expect(loopLevel('/engine-scout-')).toBeNull();
  expect(loopLevel('/engine-hauler-')).toBeGreaterThan(0);

  ship.exploding = true;
  loops.updateShipLoops(ship);
  expect(onlyContext().playingFrom('/engine-')).toEqual([]);
});

test('a lit furnace roars louder as the ship flies in, from its side of the screen, and falls quiet once the ship leaves', async () => {
  // Town Square burns at the origin; the ship starts at the edge of earshot, east of it.
  const ship = hull({ position: { x: 700, y: 0 } });
  await frame(ship);
  const approach = loopLevel('/furnace-roar-') ?? 0;
  expect(approach).toBeGreaterThan(0);

  ship.position = { x: 200, y: 0 };
  loops.updateShipLoops(ship);
  expect(loopLevel('/furnace-roar-')).toBeGreaterThan(approach * 4);
  const [roar] = onlyContext().playingFrom('/furnace-roar-');
  if (!roar) {
    throw new Error('Expected the furnace roar');
  }
  const panner = chainOf(roar).find((node): node is FakePanner => node instanceof FakePanner);
  expect(panner?.pan.settled).toBeLessThan(-0.1);

  ship.position = { x: 2000, y: 0 };
  loops.updateShipLoops(ship);
  expect(loopLevel('/furnace-roar-')).toBeNull();
});

test('a tow cable creaks with the pull it puts on the cargo, and falls silent on release', async () => {
  const ship = hull({ towCable: { targetId: 'rock-1', restLength: 100 } });
  await frame(ship, rockAt(-60));
  const slack = loopLevel('/tow-strain-') ?? 0;
  expect(slack).toBeGreaterThan(0);

  // Just past its slack length the cable starts to take up the load...
  loops.updateShipLoops(ship, rockAt(-102));
  const taking = loopLevel('/tow-strain-') ?? 0;
  // ...and hauling away at speed pulls it as hard as it can.
  ship.thrusting = true;
  ship.velocity = { x: 2, y: 0 };
  loops.updateShipLoops(ship, rockAt(-104));
  const hauling = loopLevel('/tow-strain-') ?? 0;
  expect(taking).toBeGreaterThan(slack);
  expect(hauling).toBeGreaterThan(taking * 2);
  // Holding a tow lifts the score past its pulse layer...
  const holding = intensity.readMusicIntensity();
  expect(holding).toBeGreaterThanOrEqual(0.5);

  // Once the cargo catches up, the cable slackens again...
  loops.updateShipLoops(ship, rockAt(-104, { x: 2, y: 0 }));
  expect(loopLevel('/tow-strain-')).toBeLessThan(hauling);
  // ...and a rock in motion drives the score harder than a rock at rest.
  expect(intensity.readMusicIntensity()).toBeGreaterThan(holding);

  ship.towCable = null;
  loops.updateShipLoops(ship, rockAt(-104));
  expect(loopLevel('/tow-strain-')).toBeNull();
  expect(intensity.readMusicIntensity()).toBeLessThan(holding);
});

test('a towed rock breaking snaps its cable, and one swung into another rock lands the heavy smash', () => {
  const cargo = { id: 'cargo', position: { x: 100, y: 0 }, r: 40 };
  const bystander = { id: 'other', position: { x: 100, y: 90 }, r: 30 };
  const far = { id: 'far', position: { x: -300, y: 0 }, r: 30 };
  const rocks = new Map([cargo, bystander, far].map((rock) => [rock.id, rock]));
  const find = (id: string) => rocks.get(id);

  world.playRockDestroyed({
    at: far.position,
    size: far.r,
    ...world.towRoleOf(far, ['cargo'], find),
  });
  expect(onlyContext().playingFrom('/smash-')).toEqual([]);
  expect(onlyContext().playingFrom('/tow-snap-')).toEqual([]);
  expect(onlyContext().playingFrom('/break-rubble-')).toHaveLength(1);

  onlyContext().currentTime += 1;
  world.playRockDestroyed({
    at: bystander.position,
    material: 'metal',
    size: bystander.r,
    ...world.towRoleOf(bystander, ['cargo'], find),
  });
  expect(onlyContext().playingFrom('/smash-')).toHaveLength(1);
  expect(onlyContext().playingFrom('/break-metal-')).toHaveLength(1);

  onlyContext().currentTime += 1;
  world.playRockDestroyed({
    at: cargo.position,
    material: 'ice',
    size: cargo.r,
    ...world.towRoleOf(cargo, ['cargo'], find),
  });
  expect(onlyContext().playingFrom('/tow-snap-')).toHaveLength(1);
  expect(onlyContext().playingFrom('/break-ice-')).toHaveLength(1);
});

/** How loud a sounding loop reaches the speakers at context time `at`, through every gain on its way. */
function loopReachAt(fragment: string, at: number): number {
  const [source] = onlyContext().playingFrom(fragment);
  if (!source) {
    throw new Error(`Expected ${fragment} to be sounding`);
  }
  return chainOf(source)
    .filter((node): node is FakeGain => node instanceof FakeGain)
    .reduce((product, gain) => product * gain.gain.valueAt(at), 1);
}

test('a smash pulls the engine and the straining cable down under the hit, then lets them back', async () => {
  const ship = hull({ towCable: { targetId: 'cargo', restLength: 100 }, thrusting: true });
  ship.velocity = { x: 2, y: 0 };
  await frame(ship, rockAt(-104));
  const context = onlyContext();
  context.currentTime += 1;
  const hit = context.currentTime;
  const engineBefore = loopReachAt('/engine-hauler-', hit);
  const strainBefore = loopReachAt('/tow-strain-', hit);

  world.playRockDestroyed({ at: { x: -150, y: 40 }, material: 'metal', size: 40, tow: 'struck' });

  const dB = (now: number, before: number) => 20 * Math.log10(now / before);
  // On the hit's first frame both beds are already 10 dB down...
  expect(dB(loopReachAt('/engine-hauler-', hit + 0.02), engineBefore)).toBeLessThan(-10);
  expect(dB(loopReachAt('/tow-strain-', hit + 0.02), strainBefore)).toBeLessThan(-10);
  // ...and within a second and a half the pilot hears the ship again.
  expect(dB(loopReachAt('/engine-hauler-', hit + 1.5), engineBefore)).toBeGreaterThan(-0.5);
  // A mining chip leaves the beds alone.
  context.currentTime += 3;
  const later = context.currentTime;
  const engineNow = loopReachAt('/engine-hauler-', later);
  sounds.playCue('mining-hit', { material: 'ice' });
  expect(dB(loopReachAt('/engine-hauler-', later + 0.02), engineNow)).toBeCloseTo(0, 2);
});
