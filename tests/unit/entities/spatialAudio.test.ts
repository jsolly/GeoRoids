import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installFakeWebAudio, onlyContext, settleAudio } from '../../support/fakeWebAudio';

// Audio unit tests must not connect to a developer's running game server.
vi.mock('../../../src/utils/logForwarder', () => ({
  startClientLogForwarder: vi.fn(),
  forwardLogToServer: vi.fn(),
}));

const listener = { x: 400, y: 300 };
const viewport = { width: 800, height: 600 };

let runtime: typeof import('../../../src/audio/audioRuntime');
let spatial: typeof import('../../../src/audio/spatialAudio');
let constants: typeof import('../../../src/constants');

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem('soundOn', 'true');
  localStorage.setItem('musicOn', 'false');
  installFakeWebAudio();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  runtime = await import('../../../src/audio/audioRuntime');
  spatial = await import('../../../src/audio/spatialAudio');
  constants = await import('../../../src/constants');
  spatial.bindGameAudio({ getListenerPosition: () => listener, getViewport: () => viewport });
});

afterEach(() => {
  runtime.disposeAudioRuntime();
  spatial.resetGameAudio();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flyWithSound(): Promise<void> {
  runtime.activateAudio();
  await settleAudio();
}

function explosionsHeard(): number {
  return onlyContext().sources.filter((source) => source.buffer?.url.includes('/ship-explode-'))
    .length;
}

async function remotePilot() {
  const { Player } = await import('../../../src/entities/player/Player');
  const remote = new Player({ id: 'remote-1', name: 'Remote', type: 'remote' });
  remote.ship.position = { ...listener };
  return remote;
}

test('automatic thrust stays silent while firing still plays its sound', async () => {
  await flyWithSound();
  const { Player } = await import('../../../src/entities/player/Player');
  const { reconcilePlayerInput } = await import('../../../src/input/keybindings');
  const player = new Player({ id: 'silent-pilot', name: 'Pilot', type: 'local' });
  player.ship.position = { ...listener };
  for (let frame = 0; frame < 60; frame++) {
    reconcilePlayerInput(player);
    player.ship.update();
  }
  expect(player.ship.thrusting).toBe(true);
  expect(onlyContext().playing()).toEqual([]);
  player.ship.shoot();
  expect(onlyContext().playingFrom('/laser-')).toHaveLength(1);
});

test('a second explode on the same ship does not play another sound', async () => {
  await flyWithSound();
  const { Ship } = await import('../../../src/entities/ship/Ship');
  const ship = new Ship({ position: listener });
  ship.explode();
  onlyContext().currentTime += 1;
  ship.explode();
  expect(explosionsHeard()).toBe(1);
});

test('server exploding flag plays once for a remote and a second update does not', async () => {
  await flyWithSound();
  const remote = await remotePilot();
  remote.updateFromServer({ health: 0, exploding: true });
  onlyContext().currentTime += 1;
  remote.updateFromServer({ health: 0, exploding: true });
  expect(remote.ship.exploding).toBe(true);
  expect(explosionsHeard()).toBe(1);
});

test('health drop and exploding flag together still play only one explosion', async () => {
  await flyWithSound();
  const remote = await remotePilot();
  remote.ship.health = 100;
  remote.updateFromServer({ health: 0, exploding: true });
  expect(explosionsHeard()).toBe(1);
});

test('sound with no position or no listener plays centred at full volume', () => {
  expect(spatial.planPositionalPlayback(undefined, listener, viewport)).toEqual({
    shouldPlay: true,
    volumeScale: 1,
    pan: 0,
    distance: 0,
  });
  expect(spatial.planPositionalPlayback({ x: 0, y: 0 }, undefined, viewport)).toMatchObject({
    shouldPlay: true,
    volumeScale: 1,
  });
});

test('explosion at the local ship is in the viewport at full volume and centred', () => {
  expect(spatial.isInViewport(listener, listener, viewport)).toBe(true);
  expect(spatial.planPositionalPlayback(listener, listener, viewport)).toEqual({
    shouldPlay: true,
    volumeScale: 1,
    offset: { x: 0, y: 0 },
    pan: 0,
    distance: 0,
  });
});

test('explosion inside the viewport far from the ship is quieter, further right and further away', () => {
  const farOnScreen = { x: listener.x + 300, y: listener.y };
  const plan = spatial.planPositionalPlayback(farOnScreen, listener, viewport);
  expect(spatial.isInViewport(farOnScreen, listener, viewport)).toBe(true);
  expect(plan.shouldPlay).toBe(true);
  expect(plan.volumeScale).toBeGreaterThan(0);
  expect(plan.volumeScale).toBeLessThan(1);
  expect(plan.volumeScale).toBe(spatial.volumeScaleForDistance(300, Math.hypot(400, 300)));
  expect(plan.pan).toBeGreaterThan(0.5);
  expect(plan.distance).toBeCloseTo(300 / 500);
  const left = spatial.planPositionalPlayback(
    { x: listener.x - 300, y: listener.y },
    listener,
    viewport
  );
  expect(left.pan).toBeCloseTo(-plan.pan);
});

test('explosion outside the viewport does not play', () => {
  const offScreen = { x: listener.x + 1000, y: listener.y };
  expect(spatial.isInViewport(offScreen, listener, viewport)).toBe(false);
  expect(spatial.planPositionalPlayback(offScreen, listener, viewport)).toMatchObject({
    shouldPlay: false,
    volumeScale: 0,
  });
});

test('close world sounds are louder than far world sounds without viewport culling', () => {
  const near = spatial.planPositionalPlayback(
    { x: listener.x + 50, y: listener.y },
    listener,
    viewport
  );
  const far = spatial.planPositionalPlayback(
    { x: listener.x + 400, y: listener.y },
    listener,
    viewport
  );
  expect(near.shouldPlay).toBe(true);
  expect(far.shouldPlay).toBe(true);
  expect(near.volumeScale).toBeGreaterThan(far.volumeScale);
});

test('in-viewport explosions never drop below the audible floor', () => {
  const corner = { x: listener.x + 399, y: listener.y + 299 };
  const plan = spatial.planPositionalPlayback(corner, listener, viewport);
  expect(plan.shouldPlay).toBe(true);
  expect(plan.volumeScale).toBeGreaterThanOrEqual(constants.AUDIO.MIN_IN_VIEWPORT_VOLUME);
});

test('blush falloff stays warmer than linear nearby and softer at the edge', () => {
  const max = 1000;
  expect(spatial.volumeScaleForDistance(250, max)).toBeGreaterThan(1 - 250 / max);
  expect(spatial.volumeScaleForDistance(750, max)).toBeLessThan(1 - 750 / max);
});

test('directions stay relative to the listener as both move across world sectors', () => {
  const source = { x: 9000, y: -3000 };
  const plan = spatial.planPositionalPlayback(source, { x: 8800, y: -3100 }, viewport);
  expect(plan.offset).toEqual({ x: 200, y: 100 });
  const moved = spatial.planPositionalPlayback(source, { x: 9200, y: -2900 }, viewport);
  expect(moved.offset).toEqual({ x: -200, y: -100 });
  expect(moved.volumeScale).toBe(plan.volumeScale);
  expect(moved.pan).toBeCloseTo(-plan.pan);
});
