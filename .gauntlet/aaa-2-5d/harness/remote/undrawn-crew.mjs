// Loaded before capture.mjs on a runner (`node --import`): the extra pilots' pages skip their
// draw calls. Nobody ever sees those pages (only the recorded pilot has video and stills), while
// their game, input, network and HUD run as always, so the recorded pilot's page gets the
// machine to itself and nothing it shows or hears changes.
import { loadPlaywright, skipDrawing } from '../browser.mjs';

const { chromium } = loadPlaywright();
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const browser = await launch(options);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (contextOptions = {}) => {
    const context = await newContext(contextOptions);
    if (contextOptions.recordVideo === undefined) {
      await context.addInitScript(skipDrawing);
    }
    return context;
  };
  return browser;
};
