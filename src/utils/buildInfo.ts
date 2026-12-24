import { DEV_RELEASE_ID, readReleaseId } from '../../shared/releaseId';

/** Host/Git identity or opaque build token, or `dev` when Vite did not inject one. */
export function getClientReleaseId(): string {
  return readReleaseId(import.meta.env['VITE_COMMIT_SHA']) ?? DEV_RELEASE_ID;
}
