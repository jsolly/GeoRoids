// The two ways to film a live page at 60 pictures a second. Each is { start(page, options),
// hold(page), stop(page, dir) }: `hold` ends the film at once, `stop` then writes it and returns
// { file, startEpoch, ... } on the page's wall clock.

import { jpegRecorder, playwrightRecorder } from './page-film.mjs';
import { screenRecorder } from './screen-film.mjs';
import { tabRecorder } from './tab-film.mjs';

/** Chromium flags the `tab` recorder needs: accept the page's request to film its own tab. */
export const RECORDER_ARGS = ['--auto-accept-this-tab-capture'];

export const RECORDERS = {
  screen: screenRecorder,
  tab: tabRecorder,
  jpeg: jpegRecorder,
  playwright: playwrightRecorder,
};
