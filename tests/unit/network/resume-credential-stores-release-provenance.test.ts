import { afterEach, expect, test, vi } from 'vitest';
import { isGuestKey } from '../../../shared/pilotResume';
import { DEV_RELEASE_ID } from '../../../shared/releaseId';
import {
  adoptGuestKey,
  guestKeyForJoin,
  readStoredResumeProvenance,
  readStoredResumeToken,
  storeResumeIdentity,
} from '../../../src/network/services/resumeCredential';
import { logger } from '../../../src/utils/Logger';
import { resetSafeStorage } from '../../../src/utils/safeStorage';

const SERVER = 'b'.repeat(40);
const CLIENT = 'c'.repeat(40);
const CLIENT_RELEASE_ID_PATTERN = /^(dev|[a-f0-9]{40})$/u;
const GUEST_KEY_STORAGE_KEY = 'georoids-resume-token';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetSafeStorage();
  vi.restoreAllMocks();
});

test('a joined pilot stores the releases that first saved its key and last wrote score', () => {
  storeResumeIdentity('Bob', {
    credentialReleaseId: SERVER,
    scoreReleaseId: DEV_RELEASE_ID,
    clientReleaseId: CLIENT,
  });

  expect(readStoredResumeProvenance()).toEqual({
    credentialReleaseId: SERVER,
    scoreReleaseId: DEV_RELEASE_ID,
    clientReleaseId: CLIENT,
  });
});

test('malformed stored provenance is ignored instead of blocking resume', () => {
  storeResumeIdentity('Bob', {
    credentialReleaseId: 'short',
    scoreReleaseId: SERVER,
  });

  expect(readStoredResumeProvenance()).toEqual({
    scoreReleaseId: SERVER,
    clientReleaseId: expect.stringMatching(CLIENT_RELEASE_ID_PATTERN),
  });
});

test('a browser makes its guest key before its first join and keeps it for every later join', () => {
  expect(readStoredResumeToken()).toBeUndefined();
  const first = guestKeyForJoin();
  expect(isGuestKey(first)).toBe(true);
  // Stored before the join leaves, so a join lost on the wire is resumed by the same key.
  expect(localStorage.getItem(GUEST_KEY_STORAGE_KEY)).toBe(first);
  expect(guestKeyForJoin()).toBe(first);
  expect(guestKeyForJoin(first)).toBe(first);
});

test('a page that flew a pilot keeps its key and writes it back when another release changed storage', () => {
  const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
  const own = guestKeyForJoin();
  // A new page with no key of its own reads the browser's stored key.
  expect(guestKeyForJoin()).toBe(own);
  // An older release's tab stored another key: a page that flew a pilot under
  // its own keeps it and restores it.
  const olderTabKey = 'd'.repeat(64);
  localStorage.setItem(GUEST_KEY_STORAGE_KEY, olderTabKey);
  expect(guestKeyForJoin(own, 'pilot-a')).toBe(own);
  expect(localStorage.getItem(GUEST_KEY_STORAGE_KEY)).toBe(own);
  // Storage was cleared: the page writes its key back.
  localStorage.clear();
  expect(guestKeyForJoin(own, 'pilot-a')).toBe(own);
  expect(localStorage.getItem(GUEST_KEY_STORAGE_KEY)).toBe(own);
  expect(info.mock.calls.map((call) => call[2])).toEqual([
    { storage: 'another key' },
    { storage: 'empty' },
  ]);
  // The key itself is never logged.
  expect(JSON.stringify(info.mock.calls)).not.toContain(own);
  // A page that presented a key but flew nothing reads storage instead, and
  // makes a key only when storage holds none.
  localStorage.setItem(GUEST_KEY_STORAGE_KEY, olderTabKey);
  expect(guestKeyForJoin(own)).toBe(olderTabKey);
  localStorage.clear();
  const made = guestKeyForJoin(own);
  expect(made).not.toBe(own);
  expect(localStorage.getItem(GUEST_KEY_STORAGE_KEY)).toBe(made);
});

test('a malformed stored key is replaced rather than sent', () => {
  localStorage.setItem(GUEST_KEY_STORAGE_KEY, 'not-a-key');
  expect(readStoredResumeToken()).toBeUndefined();
  const key = guestKeyForJoin();
  expect(isGuestKey(key)).toBe(true);
  expect(localStorage.getItem(GUEST_KEY_STORAGE_KEY)).toBe(key);
});

test('without storage the key lives in memory for the page only', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('localStorage', undefined);
  resetSafeStorage();
  const key = guestKeyForJoin();
  expect(guestKeyForJoin()).toBe(key);
  expect(readStoredResumeToken()).toBe(key);
  // A new page starts from nothing: that browser's pilot is not found again.
  resetSafeStorage();
  expect(readStoredResumeToken()).toBeUndefined();
});

test('only a well-formed key an older server issued is adopted', () => {
  const key = guestKeyForJoin();
  adoptGuestKey('short', 'pilot-a');
  expect(readStoredResumeToken()).toBe(key);
  adoptGuestKey('e'.repeat(64), 'pilot-a');
  expect(readStoredResumeToken()).toBe('e'.repeat(64));
});
