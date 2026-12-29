import { fileURLToPath } from 'node:url';
import { type Browser, chromium, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';

// A blank page in headless Chromium that runs a small module against the game's own renderers.
// SwiftShader is forced, so it draws the same with or without a GPU.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENTRY_ID = 'virtual:georoids-drawing-page';
const RESOLVED_ENTRY_ID = '\0georoids-drawing-page';

/** `entry` and all it imports as one module. */
async function bundle(entry: string): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    root: ROOT,
    plugins: [
      {
        name: 'georoids-drawing-page-entry',
        resolveId: (id) => (id === ENTRY_ID ? RESOLVED_ENTRY_ID : null),
        load: (id) => (id === RESOLVED_ENTRY_ID ? entry : null),
      },
    ],
    build: {
      write: false,
      // The page has no server behind it, so the hero meshes travel inside the bundle.
      assetsInlineLimit: Number.POSITIVE_INFINITY,
      minify: false,
      emptyOutDir: false,
      rolldownOptions: { input: ENTRY_ID, output: { format: 'es' } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  const chunks = outputs.flatMap((output) => output.output).filter((item) => item.type === 'chunk');
  if (chunks.length !== 1 || chunks[0] === undefined) {
    throw new Error(`Expected one bundled chunk for the page, got ${chunks.length}`);
  }
  return chunks[0].code;
}

export function launchDrawingBrowser(): Promise<Browser> {
  return chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
}

/** A page running `entry`, once it has set the function `global` on `globalThis`. */
export async function openDrawingPage(
  browser: Browser,
  entry: string,
  global: string
): Promise<Page> {
  const code = await bundle(entry);
  const page = await browser.newPage();
  await page.setContent('<!doctype html><title>drawing page</title>');
  await page.addScriptTag({ type: 'module', content: code });
  // An inline module runs after its tag is in the page, later still on a busy machine.
  await page.waitForFunction(`typeof globalThis.${global} === "function"`);
  return page;
}
