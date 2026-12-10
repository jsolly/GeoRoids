import { createGuestKey, isGuestKey } from '../../../shared/pilotResume';
import { sanitizePlayerName } from '../../../shared/player';
import { releaseField } from '../../../shared/releaseId';
import { getClientReleaseId } from '../../utils/buildInfo';
import { logger } from '../../utils/Logger';
import { getStoredItem, removeStoredItem, setStoredItem } from '../../utils/safeStorage';

/** The browser's guest key, a plain 64-hex string, under the name older releases used. */
const GUEST_KEY_STORAGE_KEY = 'georoids-resume-token';
const RESUME_NAME_STORAGE_KEY = 'georoids-resume-name';
const RESUME_PROVENANCE_STORAGE_KEY = 'georoids-resume-provenance';
/** `{key, pilotId}`: the key a server issued in `joined` for that pilot. Older releases never write it. */
const ISSUED_KEY_STORAGE_KEY = 'georoids-guest-key-issued';

type ResumeReleaseProvenance = {
  credentialReleaseId?: string;
  scoreReleaseId?: string;
  clientReleaseId?: string;
};

/** The browser's stored guest key, if storage holds a well-formed one. */
export function readStoredResumeToken(): string | undefined {
  const key = getStoredItem(GUEST_KEY_STORAGE_KEY);
  return isGuestKey(key) ? key : undefined;
}

/** The pilot the issued-key record names for `key`, if the record is for that key. */
function pilotIssued(key: string): string | undefined {
  try {
    const value: unknown = JSON.parse(getStoredItem(ISSUED_KEY_STORAGE_KEY) ?? 'null');
    if (value !== null && typeof value === 'object' && 'key' in value && 'pilotId' in value) {
      return value.key === key && typeof value.pilotId === 'string' ? value.pilotId : undefined;
    }
  } catch {
    // An unreadable record vouches for nothing.
  }
  return undefined;
}

/**
 * The guest key a join presents, stored before the join is sent. A page that
 * already holds a key (`kept`) keeps it for every join, a player's included:
 * if storage now holds nothing or another key (an older release's tab, or a
 * manual edit, changed it), the page writes its own back, so it never flies
 * another pilot under its feet. One exception: when another current tab
 * stored a key a server issued for the pilot this page flies (`flown`), as an
 * older server does when it rotates the key on a saved resume, the page
 * adopts it, since its own key no longer reaches that pilot there. Only a
 * page that has never held a key reads the browser's stored key, or makes the
 * browser's first one. Where storage is unavailable, safeStorage keeps the
 * key in memory for this page only.
 */
export function guestKeyForJoin(kept?: string, flown?: string): string {
  const stored = readStoredResumeToken();
  if (
    kept !== undefined &&
    stored !== undefined &&
    stored !== kept &&
    flown !== undefined &&
    pilotIssued(stored) === flown
  ) {
    logger.info('NETWORK', "Adopted the key a server issued for this page's pilot");
    return stored;
  }
  const key = kept ?? stored ?? createGuestKey();
  if (key !== stored) {
    if (kept !== undefined) {
      logger.info('NETWORK', "Restored this page's guest key to storage", {
        storage: stored === undefined ? 'empty' : 'another key',
      });
    }
    setStoredItem(GUEST_KEY_STORAGE_KEY, key);
  }
  return key;
}

/**
 * An older server answered with a different key than the join presented: it
 * made one for a keyless join, or rotated the key on a saved resume. Store
 * it, since only it reaches the pilot there, with a record of the pilot it
 * was issued for, so another current tab flying that pilot adopts it rather
 * than writing its own stale key back. A current server always answers with
 * the key the join presented, so this never runs against one.
 */
export function adoptGuestKey(key: string, pilotId: string): void {
  if (isGuestKey(key)) {
    setStoredItem(GUEST_KEY_STORAGE_KEY, key);
    setStoredItem(ISSUED_KEY_STORAGE_KEY, JSON.stringify({ key, pilotId }));
  }
}

export function readStoredResumeName(): string | undefined {
  const name = sanitizePlayerName(getStoredItem(RESUME_NAME_STORAGE_KEY) ?? '');
  return name.length > 0 ? name : undefined;
}

export function readStoredResumeProvenance(): ResumeReleaseProvenance | undefined {
  const raw = getStoredItem(RESUME_PROVENANCE_STORAGE_KEY);
  if (raw == null || raw === '') {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== 'object') {
      return undefined;
    }
    const record = value as Record<string, unknown>;
    const provenance = {
      ...releaseField('credentialReleaseId', record['credentialReleaseId']),
      ...releaseField('scoreReleaseId', record['scoreReleaseId']),
      ...releaseField('clientReleaseId', record['clientReleaseId']),
    };
    return Object.keys(provenance).length > 0 ? provenance : undefined;
  } catch {
    return undefined;
  }
}

/** Remember the joined pilot's name and release provenance; the key is stored apart. */
export function storeResumeIdentity(name: string, provenance?: ResumeReleaseProvenance): void {
  const sanitized = sanitizePlayerName(name);
  if (sanitized) {
    setStoredItem(RESUME_NAME_STORAGE_KEY, sanitized);
  } else {
    removeStoredItem(RESUME_NAME_STORAGE_KEY);
  }
  const stored = {
    ...releaseField('credentialReleaseId', provenance?.credentialReleaseId),
    ...releaseField('scoreReleaseId', provenance?.scoreReleaseId),
    ...releaseField('clientReleaseId', provenance?.clientReleaseId ?? getClientReleaseId()),
  };
  if (Object.keys(stored).length > 0) {
    setStoredItem(RESUME_PROVENANCE_STORAGE_KEY, JSON.stringify(stored));
  } else {
    removeStoredItem(RESUME_PROVENANCE_STORAGE_KEY);
  }
}
