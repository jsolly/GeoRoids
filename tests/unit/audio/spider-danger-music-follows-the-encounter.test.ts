import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { setPlayView } from '../../../src/ui/uiUtils';

vi.mock('../../../src/audio/audioRuntime', () => ({
  getSfxOutput: () => null,
  registerSoundStopHook: vi.fn(),
}));

import {
  clearMusicThreat,
  isMusicThreatActive,
  pushMusicThreat,
  resetMusicThreats,
} from '../../../src/audio/musicThreat';
import {
  mountSpiderScore,
  resetSpiderScore,
  updateSpiderScore,
} from '../../../src/audio/spiderScore';
import { setSpiderField } from '../../../src/physics/terrain/spiderSession';

let lifetime: AbortController;

beforeEach(() => {
  lifetime = new AbortController();
  mountSpiderScore(lifetime.signal);
  resetSpiderScore();
  resetMusicThreats();
});

afterEach(() => {
  lifetime.abort();
  resetSpiderScore();
  resetMusicThreats();
});

test('a hunted pilot holds one music threat with Sound Effects off and releases it on escape', () => {
  updateSpiderScore('nearby');
  expect(isMusicThreatActive()).toBe(false);
  for (let frame = 0; frame < 120; frame++) {
    updateSpiderScore('hunted');
  }
  expect(isMusicThreatActive()).toBe(true);
  updateSpiderScore('nearby');
  expect(isMusicThreatActive()).toBe(false);
});

test('disconnect releases only the spider claim even when no more frames render', () => {
  pushMusicThreat();
  updateSpiderScore('hunted');
  setSpiderField(undefined);
  expect(isMusicThreatActive()).toBe(true);
  clearMusicThreat();
  expect(isMusicThreatActive()).toBe(false);
});

test('leaving play discards ownership so the next encounter can claim danger again', () => {
  updateSpiderScore('hunted');
  resetMusicThreats();
  setPlayView(false);
  pushMusicThreat();
  updateSpiderScore('quiet');
  expect(isMusicThreatActive()).toBe(true);
  clearMusicThreat();
  updateSpiderScore('hunted');
  expect(isMusicThreatActive()).toBe(true);
  resetSpiderScore();
  expect(isMusicThreatActive()).toBe(false);
});
