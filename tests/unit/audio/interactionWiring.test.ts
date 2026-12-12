import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CueId } from '../../../src/audio/cues';
import * as soundEngine from '../../../src/audio/soundEngine';
import { bindGameAudio, resetGameAudio } from '../../../src/audio/spatialAudio';
import { LOCAL_STORAGE_KEYS } from '../../../src/constants/user-preferences';
import { Player } from '../../../src/entities/player/Player';
import { Ship } from '../../../src/entities/ship/Ship';

const listener = { x: 400, y: 300 };

beforeEach(() => {
  localStorage.setItem(LOCAL_STORAGE_KEYS.soundOn, 'true');
  resetGameAudio();
  bindGameAudio({
    getListenerPosition: () => listener,
    getViewport: () => ({ width: 800, height: 600 }),
  });
});

afterEach(() => {
  resetGameAudio();
  vi.restoreAllMocks();
  localStorage.removeItem(LOCAL_STORAGE_KEYS.soundOn);
});

/** Every cue gameplay asks for, in order; the engine's own playback is covered elsewhere. */
function recordCues(): CueId[] {
  const played: CueId[] = [];
  vi.spyOn(soundEngine, 'playCue').mockImplementation((cue) => {
    played.push(cue);
    return true;
  });
  return played;
}

describe('game interaction sound wiring', () => {
  test('a persistent Hauler latch releases without a timer-driven sound', () => {
    const played = recordCues();
    const ship = new Ship({ kitId: 'hauler' });
    ship.harpoonTargetId = 'rock-1';
    ship.harpoonLatchPos = { x: 420, y: 300 };

    expect(ship.activateAbility()).toBe(true);
    expect(ship.harpoonTargetId).toBeNull();
    expect(ship.harpoonLatchPos).toBeUndefined();
    expect(played).toEqual([]);
  });
});

test('a local pilot hears one cue for acquisition and one for release, with no extra cue on rail changes', () => {
  const played = recordCues();
  const ship = new Ship({
    isLocalPlayer: true,
    position: { x: 2253.9780217479483, y: -0.007169463344477992 },
  });
  expect(ship.toggleContourLock()).toBe(true);
  const state = ship.contourLock;
  if (!state) {
    throw new Error('Missing captured rail');
  }
  ship.contourLock = { ...state, direction: -1 };
  ship.contourLock = { ...state };
  ship.releaseContourLock();
  ship.releaseContourLock();
  expect(played).toEqual(['contour-lock', 'contour-release']);
});

test('authoritative release sounds once locally while remote lock snapshots stay silent', () => {
  const played = recordCues();
  const ship = new Ship({ isLocalPlayer: true });
  ship.contourLock = { height: 0.16, direction: 1 };
  ship.contourLock = null;
  ship.contourLock = null;
  const remote = new Ship();
  remote.contourLock = { height: 0.16, direction: 1 };
  remote.releaseContourLock();
  expect(played).toEqual(['contour-lock', 'contour-release']);
});

test('tow snapshots sound launch, attachment and disengagement once even when repeated', () => {
  const played = recordCues();
  const player = new Player({
    id: 'tow-audio',
    name: 'Hauler',
    type: 'local',

    kitId: 'hauler',
  });
  player.ship.position = { ...listener };
  const outbound = {
    utilityFlight: {
      kind: 'tow' as const,
      phase: 'outbound' as const,
      position: { ...listener },
      velocity: { x: 10, y: 0 },
      remainingDistance: 100,
    },
    harpoonTargetId: null,
  };
  player.updateFromServer(outbound);
  player.updateFromServer(outbound);
  const latched = {
    utilityFlight: null,
    harpoonTargetId: 'rock',
    harpoonLatchPos: { ...listener },
  };
  player.updateFromServer(latched);
  player.updateFromServer(latched);
  player.updateFromServer({ harpoonTargetId: null });
  player.updateFromServer({ harpoonTargetId: null });
  expect(played).toEqual(['tow-launch', 'tow-latch', 'tow-release']);
});

test('recalling or losing an outgoing tow sounds disengagement without a false attachment', () => {
  const played = recordCues();
  const player = new Player({
    id: 'recall-audio',
    name: 'Hauler',
    type: 'local',

    kitId: 'hauler',
  });
  player.ship.position = { ...listener };
  player.updateFromServer({
    utilityFlight: {
      kind: 'tow',
      phase: 'outbound',
      position: { ...listener },
      velocity: { x: 10, y: 0 },
      remainingDistance: 100,
    },
  });
  player.updateFromServer({ utilityFlight: null, harpoonTargetId: null });
  player.updateFromServer({ utilityFlight: null, harpoonTargetId: null });
  expect(played).toEqual(['tow-launch', 'tow-release']);
});

test.each([false, true])(
  'death cancels an outgoing tow audibly even after predicted cleanup: %s',
  (predicted) => {
    const played = recordCues();
    const player = new Player({
      id: 'death-tow',
      name: 'Hauler',
      type: 'local',

      kitId: 'hauler',
    });
    player.ship.position = { ...listener };
    player.updateFromServer({
      utilityFlight: {
        kind: 'tow',
        phase: 'outbound',
        position: { ...listener },
        velocity: { x: 10, y: 0 },
        remainingDistance: 100,
      },
    });
    if (predicted) {
      player.ship.explode();
    }
    const death = { exploding: true, utilityFlight: null, harpoonTargetId: null };
    player.updateFromServer(death);
    player.updateFromServer(death);
    expect(played.filter((cue) => cue.startsWith('tow-'))).toEqual(['tow-launch', 'tow-release']);
  }
);
