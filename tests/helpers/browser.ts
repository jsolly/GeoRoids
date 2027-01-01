import process from 'node:process';
import {
  type Browser,
  type BrowserContext,
  chromium,
  firefox,
  type Page,
  webkit,
} from 'playwright';
import { GAME } from '../../shared/constants/gameplay';
import { HANG_GUARD_MS } from './hang-guard';

// The Playwright wiring every browser scenario shares.

const PHONE = { width: 390, height: 844 } as const;
const PHONE_ON_ITS_SIDE = { width: PHONE.height, height: PHONE.width } as const;
const DESKTOP = { width: 1280, height: 900 } as const;
/** Two windows side by side on one desktop screen, for a scenario that draws two pages a frame. */
const HALF_DESKTOP = { width: 640, height: 720 } as const;

/** The instant every page's clock starts at, held: 2026-01-01T00:00:00Z. */
const PAGE_CLOCK_START = new Date(Date.UTC(2026, 0, 1));

/**
 * Chromium for a game served on this machine: every host name but 127.0.0.1 and localhost fails
 * to resolve, so no page reaches the network, and QUIC stays off so nothing bypasses that resolver.
 * The game page is opened on its Canvas 2D world renderer (`tests/game/game.helpers.ts`), so no
 * scenario depends on the machine's GPU or WebGL2 driver.
 */
export function launchLoopbackBrowser(): Promise<Browser> {
  if (process.env['ENGINE'] === 'firefox') {
    return firefox.launch();
  }
  if (process.env['ENGINE'] === 'webkit') {
    return webkit.launch();
  }
  return chromium.launch({
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
      '--disable-quic',
    ],
  });
}

export type Device = 'desktop' | 'half-desktop' | 'phone' | 'phone on its side';

/** What a visitor's browser keeps once its pages close: the guest key and settings. */
export type Kept = Awaited<ReturnType<BrowserContext['storageState']>>;

/** The time zone and locale every visitor has, so a date or number a page formats never follows the host. */
const EVERY_MACHINE = { timezoneId: 'UTC', locale: 'en-US' } as const;

/**
 * A fresh visitor on `device`: a phone is a touch screen at phone size, and a half desktop is a
 * desktop window beside another. Vercel, not the game
 * server, serves the Speed Insights script in production, so the visitor gets an empty one here.
 * Pass what an earlier visitor's browser kept (`keeps`) for a player who comes back.
 */
export async function newVisitor(
  browser: Browser,
  device: Device,
  keeps?: Kept
): Promise<BrowserContext> {
  const visitor = { ...EVERY_MACHINE, ...(keeps === undefined ? {} : { storageState: keeps }) };
  const context = await browser.newContext(
    device === 'phone' || device === 'phone on its side'
      ? {
          ...visitor,
          viewport: device === 'phone' ? PHONE : PHONE_ON_ITS_SIDE,
          ...(process.env['ENGINE'] === 'firefox' ? {} : { isMobile: true }),
          hasTouch: true,
          deviceScaleFactor: 1,
        }
      : {
          ...visitor,
          viewport: device === 'half-desktop' ? HALF_DESKTOP : DESKTOP,
          deviceScaleFactor: 1,
        }
  );
  await context.route('**/_vercel/speed-insights/script.js', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  );
  return context;
}

/** What a held page's game socket has carried, counted inside the page as it happens. */
interface PageWire {
  /** The name the page's game sockets give the server, so its counts match the page's. */
  readonly tag: string;
  /** Messages the page sent on its game sockets. */
  readonly sent: number;
  /** Messages the page's game sockets delivered to the page. */
  readonly received: number;
  /** Game sockets the page has seen close. */
  readonly closed: number;
}

/**
 * Runs in the page before any of its own scripts. `Math.random` becomes a small seeded generator
 * (mulberry32), so every draw the client makes (its spawn point among them) repeats on every run.
 * Sound and music both start off: their files load and decode on the machine's clock and
 * network, so a load callback, or a load error the scenario would fail on, would land at a point
 * that varies. No scenario plays audio; the harness clips cover it.
 * CSS animations and transitions are switched off: the compositor runs them on the machine's own
 * clock, which `page.clock` does not hold, so a dialog that waits for one would close after a
 * number of frames that depends on the machine's speed. Without them it closes on the page's next
 * animation frames, which the held clock runs. Every game socket (`/ws`) the page opens counts the
 * messages it sends and receives, and names itself to the server with a `wire` query parameter,
 * so a scenario can wait until the server has read everything the page sent and the page has
 * received everything the server sent. A page given a latency (`delayGameSockets`) sends and hears
 * each message that much later on its own held clock; one it still holds back is not yet sent, so
 * nothing the counts promise is ever in flight.
 */
function holdPageInputs({ seed, tag }: { seed: number; tag: string }): void {
  try {
    for (const preference of ['soundOn', 'musicOn']) {
      if (localStorage.getItem(preference) === null) {
        localStorage.setItem(preference, 'false');
      }
    }
  } catch {
    // A page with no storage of its own (about:blank) plays no audio either.
  }
  let state = seed >>> 0;
  Math.random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const wire = {
    tag,
    sent: 0,
    received: 0,
    closed: 0,
    delayMs: 0,
    sentLog: [] as string[],
    receivedLog: [] as ReceivedMessage[],
  };
  const still = document.createElement('style');
  still.textContent =
    '*, *::before, *::after { animation: none !important; transition: none !important; }';
  document.addEventListener('DOMContentLoaded', () => document.head.append(still), { once: true });
  let sockets = 0;
  Object.defineProperty(globalThis, '__georoidsWire', { value: wire });
  const Native = globalThis.WebSocket;
  class CountedWebSocket extends Native {
    private readonly game: boolean;

    constructor(url: string | URL, protocols?: string | string[]) {
      const address = new URL(url, globalThis.location.href);
      const game = address.pathname === '/ws';
      if (game) {
        address.searchParams.set('wire', tag);
      }
      super(address, protocols);
      this.game = game;
      if (game) {
        const socket = sockets++;
        this.addEventListener('close', () => {
          wire.closed++;
        });
        this.addEventListener('message', (event) => {
          if (event.isTrusted) {
            wire.received++;
            if (wire.delayMs > 0) {
              event.stopImmediatePropagation();
              setTimeout(
                () => this.dispatchEvent(new MessageEvent('message', { data: event.data })),
                wire.delayMs
              );
              return;
            }
          }
          wire.receivedLog.push({
            socket,
            data: typeof event.data === 'string' ? event.data : '',
          });
        });
      }
    }

    override send(data: Parameters<WebSocket['send']>[0]): void {
      if (this.game && wire.delayMs > 0) {
        setTimeout(() => this.sendNow(data), wire.delayMs);
      } else {
        this.sendNow(data);
      }
    }

    private sendNow(data: Parameters<WebSocket['send']>[0]): void {
      super.send(data);
      if (this.game) {
        wire.sent++;
        wire.sentLog.push(typeof data === 'string' ? data : '');
      }
    }
  }
  globalThis.WebSocket = CountedWebSocket;
}

/**
 * A new page whose clock is held before it loads anything: its `Date`, timers and animation
 * frames move only when a scenario plays frames (`Frames`), so the page lives through the same
 * time on every run, however fast the machine is. The clock is held from the start, never
 * installed running and then paused: the milliseconds between those two calls would stay on the
 * page's `performance.now()`, which its animation frames line up with, and a simulation step would
 * fall a frame earlier or later from run to run. Its `Math.random` draws from `seed`, so give each
 * page in a scenario its own; the seed also names the page's game sockets.
 */
export async function heldPage(context: BrowserContext, seed: number): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript(holdPageInputs, { seed, tag: String(seed) });
  await page.clock.pauseAt(PAGE_CLOCK_START);
  page.setDefaultTimeout(HANG_GUARD_MS);
  return page;
}

/** One message a held page's game socket delivered to the page; `socket` counts from 0 per page. */
interface ReceivedMessage {
  readonly socket: number;
  /** The text frame, or empty for a binary one. */
  readonly data: string;
}

/** The counts and logs `holdPageInputs` keeps in the page. */
type WireCounts = PageWire & {
  readonly sentLog: readonly string[];
  readonly receivedLog: readonly ReceivedMessage[];
  delayMs: number;
};

/** What `page`'s game sockets have carried so far. */
function pageWire(page: Page): Promise<PageWire> {
  return page.evaluate(() => {
    const { tag, sent, received, closed } = (
      globalThis as unknown as { __georoidsWire: WireCounts }
    ).__georoidsWire;
    return { tag, sent, received, closed };
  });
}

/**
 * Puts `page` on a connection that takes `ms` each way from now on, counted on the page's own held
 * clock, so a message lands on the same frame on every run.
 */
export function delayGameSockets(page: Page, ms: number): Promise<void> {
  return page.evaluate((delay) => {
    (globalThis as unknown as { __georoidsWire: WireCounts }).__georoidsWire.delayMs = delay;
  }, ms);
}

/**
 * Restarts the server under `page` with `restart`, and waits until the page has seen its game socket
 * close, so it counts down to its next try from the same frame on every run.
 */
export async function restartUnder(page: Page, restart: () => Promise<void>): Promise<void> {
  const { closed } = await pageWire(page);
  await restart();
  let hung = false;
  const ceiling = setTimeout(() => {
    hung = true;
  }, HANG_GUARD_MS);
  try {
    while ((await pageWire(page)).closed === closed) {
      if (hung) {
        throw new Error('Timed out: the page sees its connection close');
      }
    }
  } finally {
    clearTimeout(ceiling);
  }
}

/** Every message `page` has sent on its game sockets, in the order it sent them. */
export function sentOnGameSockets(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...(globalThis as unknown as { __georoidsWire: WireCounts }).__georoidsWire.sentLog,
  ]);
}

/**
 * Every message `page`'s game sockets delivered to it from the `from`th on, in the order the page
 * received them: read from the page's own log, so once `Frames` has played a frame none is still
 * on its way to this process.
 */
export function receivedOnGameSockets(page: Page, from: number): Promise<ReceivedMessage[]> {
  return page.evaluate(
    (start) =>
      (globalThis as unknown as { __georoidsWire: WireCounts }).__georoidsWire.receivedLog.slice(
        start
      ),
    from
  );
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

/** The game server's side of the lockstep: its world and what each page's sockets carried. */
interface SteppedWorld {
  step(frames: number): void;
  /** Waits until the server has read `count` messages from the page tagged `tag`. */
  read(tag: string, count: number): Promise<void>;
  /** Messages the server has sent the page tagged `tag`. */
  sent(tag: string): number;
}

/**
 * The time a scenario plays: held pages, and the game server's world when there is one, move
 * forward together, one 60 Hz frame at a time, in lockstep. Each frame the pages play their frame
 * one at a time, in the order the scenario listed them, and the server reads every message a page
 * sent before the next page plays, so what two pages send on one frame reaches the server in the
 * same order on every run. Then the world steps one frame. Before any page plays, and after every
 * page frame, world frame and input, nothing is left in flight either way (`settle`): every page
 * has received every message the server sent it, including what it sent outside a step (the
 * snapshot a later pilot's join broadcasts to every page, the replies to an input), and the server
 * has read everything a page sent on receipt (a snapshot acknowledgement). Input a scenario gives a
 * page between frames (a key, a click, a touch) goes through `act`. So which world frame takes a
 * page's key or pose, in what order, and which page frame shows a world frame, is the same on
 * every run.
 *
 * With `perPicture` over 1 the pages paint only every that many frames, as a slower device does,
 * while the clock and the world still pass every one of them. It is for a scenario of a long drawn
 * sequence, whose length is fixed in seconds and whose every painted frame is dear.
 */
export class Frames {
  private played = 0;

  constructor(
    private readonly pages: readonly Page[],
    private readonly world?: SteppedWorld,
    /** World frames to each picture the pages draw: 2 is a device that draws 30 a second. */
    private readonly perPicture = 1
  ) {}

  /**
   * Gives a page input between frames: runs `input`, then settles, so the server has read what the
   * input made the page send, and every page has received the server's replies, before a second
   * page's input or the next frame.
   */
  async act(input: () => Promise<unknown>): Promise<void> {
    await input();
    if (this.world !== undefined) {
      await this.settle(this.world);
    }
  }

  /** Plays exactly `count` 60 Hz frames on every page and in the world, in whole paints. */
  async play(count: number): Promise<void> {
    if (count % this.perPicture !== 0) {
      throw new Error(`${count} frames are no whole number of pictures of ${this.perPicture}`);
    }
    const world = this.world;
    if (world !== undefined) {
      // What the server sent between calls (a later pilot's join broadcast) lands first.
      await this.settle(world);
    }
    for (let frame = 0; frame < count; frame += this.perPicture) {
      // Whole milliseconds that never drift from the world's 60 Hz ticks.
      const before = Math.round((this.played * 1000) / GAME.FPS);
      this.played += this.perPicture;
      const ms = Math.round((this.played * 1000) / GAME.FPS) - before;
      for (const page of this.pages) {
        // A jump wakes the page once however long it is, so it draws one picture.
        await (this.perPicture === 1 ? page.clock.runFor(ms) : page.clock.fastForward(ms));
        if (world !== undefined) {
          await this.settle(world);
        }
      }
      if (world !== undefined) {
        world.step(this.perPicture);
        await this.settle(world);
      }
    }
  }

  /**
   * Waits until nothing is in flight either way: every page has received every message the server
   * sent it, and the server has read every message every page sent. A page can answer what it
   * receives and the server what it reads, so each pass counts what the server has sent each page
   * before waiting for it to arrive, then has the server read everything the pages sent, and
   * repeats until a pass in which the server sent nothing more and no page sent anything new.
   */
  private async settle(world: SteppedWorld): Promise<void> {
    let wires = await this.wires();
    for (;;) {
      const before = wires.map((wire) => ({ ...wire, owed: world.sent(wire.tag) }));
      await Promise.all(
        before.map(({ page, tag, owed, received }) =>
          received >= owed ? undefined : this.received(page, tag, owed)
        )
      );
      const after = await this.wires();
      for (const { tag, sent } of after) {
        await world.read(tag, sent);
      }
      if (
        after.every(
          ({ tag, sent }, index) =>
            world.sent(tag) === before[index]?.owed && sent === before[index]?.sent
        )
      ) {
        return;
      }
      wires = after;
    }
  }

  /** What every page's game sockets have carried, read one page after another. */
  private async wires(): Promise<Array<PageWire & { readonly page: Page }>> {
    const wires: Array<PageWire & { readonly page: Page }> = [];
    for (const page of this.pages) {
      wires.push({ ...(await pageWire(page)), page });
    }
    return wires;
  }

  /** Waits until `page`, whose sockets are tagged `tag`, has received `owed` messages. */
  private async received(page: Page, tag: string, owed: number): Promise<void> {
    let hung = false;
    const ceiling = setTimeout(() => {
      hung = true;
    }, HANG_GUARD_MS);
    try {
      for (;;) {
        const { received } = await pageWire(page);
        if (received >= owed) {
          return;
        }
        if (hung) {
          throw new Error(`Timed out: page ${tag} receives what the server sent`);
        }
      }
    } finally {
      clearTimeout(ceiling);
    }
  }

  /**
   * Plays frames, two at a time, until `ready` reports what the scenario waits for: a control
   * appearing, a frame carrying a fact. Fails if it has not happened within `maxFrames`, a bound
   * the scenario takes from what it waits on (a long press's hold, a dialog closing); everything
   * it waits on moves with the frames played, so the bound holds however fast the machine is.
   */
  async until(
    ready: () => Promise<boolean> | boolean,
    label: string,
    maxFrames: number
  ): Promise<void> {
    let played = 0;
    while (!(await ready())) {
      if (played >= maxFrames) {
        throw new Error(`${label} did not happen within ${maxFrames} frames`);
      }
      await this.play(2);
      played += 2;
    }
  }
}
