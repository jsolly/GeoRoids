import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import { GAME } from '../../shared/constants/gameplay';

// The Playwright wiring every browser scenario shares.

const PHONE = { width: 390, height: 844 } as const;
const DESKTOP = { width: 1280, height: 900 } as const;

/** The instant every page's clock is installed at and held: 2026-01-01T00:00:00Z. */
const PAGE_CLOCK_START = new Date(Date.UTC(2026, 0, 1));

/** A hang bound for one wait on a page or the server; never a speed claim. */
const WAIT_CEILING_MS = 15_000;

/**
 * Chromium for a game served on this machine: every host name but 127.0.0.1 and localhost fails
 * to resolve, so no page reaches the network, and QUIC stays off so nothing bypasses that resolver.
 * The game page is opened on its Canvas 2D world renderer (`tests/game/game.helpers.ts`), so no
 * scenario depends on the machine's GPU or WebGL2 driver.
 */
export function launchLoopbackBrowser(): Promise<Browser> {
  return chromium.launch({
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
      '--disable-quic',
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

/**
 * A new page whose clock is installed and held before it loads anything: its `Date`, timers and
 * animation frames move only when a scenario plays frames (`Frames`), so the page lives through
 * the same time on every run, however fast the machine is.
 */
export async function heldPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.clock.install({ time: PAGE_CLOCK_START });
  await page.clock.pauseAt(PAGE_CLOCK_START);
  page.setDefaultTimeout(WAIT_CEILING_MS);
  return page;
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

/**
 * The time a scenario plays: held pages, and the game server's world when there is one, move
 * forward together, one 60 Hz frame at a time. Nothing else moves them.
 */
export class Frames {
  private played = 0;

  constructor(
    private readonly pages: readonly Page[],
    private readonly world?: { step(frames: number): void }
  ) {}

  /** Plays exactly `count` frames on every page and in the world. */
  async play(count: number): Promise<void> {
    for (let frame = 0; frame < count; frame++) {
      // Whole milliseconds that never drift from the world's 60 Hz ticks.
      const before = Math.round((this.played * 1000) / GAME.FPS);
      this.played++;
      const ms = Math.round((this.played * 1000) / GAME.FPS) - before;
      await Promise.all(this.pages.map((page) => page.clock.runFor(ms)));
      this.world?.step(1);
    }
  }

  /**
   * Plays frames, two at a time, until `ready` reports what the scenario waits for: a control
   * appearing, a frame carrying a fact. How many frames that takes is never asserted; the
   * ceiling only bounds a hang.
   */
  async until(ready: () => Promise<boolean> | boolean, label: string): Promise<void> {
    let hung = false;
    const ceiling = setTimeout(() => {
      hung = true;
    }, WAIT_CEILING_MS);
    try {
      while (!(await ready())) {
        if (hung) {
          throw new Error(`Timed out: ${label}`);
        }
        await this.play(2);
      }
    } finally {
      clearTimeout(ceiling);
    }
  }
}
