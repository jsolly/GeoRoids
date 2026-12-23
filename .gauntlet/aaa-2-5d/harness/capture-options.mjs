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
  'stage-only': FLAG,
};

const VALUES = {
  music: ['on', 'off'],
  'image-format': ['jpeg', 'png'],
  // The crew has five names besides the observer's (session.mjs).
  pilots: ['1', '2', '3', '4', '5', '6'],
};

/** Refuse a value the capture would otherwise read as something else (`--music true` as off). */
export function checkCaptureValues(options) {
  for (const [name, allowed] of Object.entries(VALUES)) {
    if (options[name] !== undefined && !allowed.includes(options[name])) {
      throw new Error(`--${name} must be one of ${allowed.join(', ')}, not "${options[name]}"`);
    }
  }
}

/** The profiles an observer records with; the crew's own is never filmed. */
export const CAPTURE_PROFILES = Object.keys(PROFILES).filter((name) => PROFILES[name].video);

/** What is recorded when nobody names a profile. */
export const DEFAULT_PROFILES = ['desktop', 'phone'];
