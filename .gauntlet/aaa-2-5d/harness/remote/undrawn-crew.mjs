// Loaded before capture.mjs on a runner (`node --import`): the extra pilots' pages skip their
// draw calls. Nobody ever sees those pages (only the recorded pilot has video and stills), while
// their game, input, network and HUD run as always, so the recorded pilot's page gets the
// machine to itself and nothing it shows or hears changes.
import { loadPlaywright } from '../browser.mjs';

/** Runs in an extra pilot's page, before the game. */
function skipDrawing() {
  const skip = (proto, names) => {
    for (const name of names) {
      proto[name] = () => undefined;
    }
  };
  skip(WebGL2RenderingContext.prototype, [
    'blitFramebuffer',
    'clear',
    'drawArrays',
    'drawArraysInstanced',
    'drawElements',
    'drawElementsInstanced',
    'drawRangeElements',
    'generateMipmap',
  ]);
  skip(CanvasRenderingContext2D.prototype, [
    'drawImage',
    'fill',
    'fillRect',
    'fillText',
    'putImageData',
    'stroke',
    'strokeRect',
    'strokeText',
  ]);
}

const { chromium } = loadPlaywright();
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const browser = await launch(options);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (contextOptions = {}) => {
    const { observerPage, ...rest } = contextOptions;
    const context = await newContext(rest);
    if (!observerPage) {
      await context.addInitScript(skipDrawing);
    }
    return context;
  };
  return browser;
};
