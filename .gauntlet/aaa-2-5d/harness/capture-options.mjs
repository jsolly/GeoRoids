// What capture.mjs accepts. A module of its own so remote.mjs can refuse a bad request without
// starting a capture; the options table is the form Node's util.parseArgs takes.
import { PROFILES } from './browser.mjs';

const TEXT = { type: 'string' };
const FLAG = { type: 'boolean' };

export const CAPTURE_OPTIONS = {
  'client-port': TEXT,
  out: TEXT,
  profiles: TEXT,
  scenarios: TEXT,
  pilots: TEXT,
  'render-dpr': TEXT,
  'image-format': TEXT,
  'max-clip-s': TEXT,
  'no-sound': FLAG,
  music: TEXT,
  'keep-raw': FLAG,
  headed: FLAG,
};

/** The profiles an observer records with; the crew's own is never filmed. */
export const CAPTURE_PROFILES = Object.keys(PROFILES).filter((name) => PROFILES[name].video);

/** What is recorded when nobody names a profile. */
export const DEFAULT_PROFILES = ['desktop', 'phone'];
