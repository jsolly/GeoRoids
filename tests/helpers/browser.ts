import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';

// The Playwright wiring every browser scenario shares.

const PHONE = { width: 390, height: 844 } as const;
const DESKTOP = { width: 1280, height: 900 } as const;

/**
 * Chromium for a game served on this machine: every host name but 127.0.0.1 and localhost fails
 * to resolve, so no page reaches the network, and QUIC stays off so nothing bypasses that resolver.
 * WebGL2 always comes from Chromium's bundled SwiftShader, so every machine, with a GPU or
 * without, a blocklisted one or not, gives the game the same renderer.
 */
export function launchLoopbackBrowser(): Promise<Browser> {
  return chromium.launch({
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
      '--disable-quic',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });
}

export type Device = 'desktop' | 'phone';

/**
 * A fresh visitor on `device`: a phone is a touch screen at phone size. Vercel, not the game
 * server, serves the Speed Insights script in production, so the visitor gets an empty one here.
 */
export async function newVisitor(browser: Browser, device: Device): Promise<BrowserContext> {
  const context = await browser.newContext(
    device === 'phone'
      ? { viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
      : { viewport: DESKTOP, deviceScaleFactor: 1 }
  );
  await context.route('**/_vercel/speed-insights/script.js', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  );
  return context;
}

/** Collects the page's console errors and uncaught page errors as they happen. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(String(error)));
  return errors;
}

/**
 * Waits until every server-rendered island on the page has hydrated. Until then its controls are
 * plain HTML: typing into one changes the box but runs none of the page's handlers.
 */
export async function waitForIslands(page: Page): Promise<void> {
  await page.waitForFunction(() => document.querySelector('astro-island[ssr]') === null);
}
