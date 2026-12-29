// The recorder's side of a stepped recording: one frame counter that the harness's pilots sleep
// on, and stand-ins for Playwright's page that wait in frames instead of real time.
//
// A frame plays only when every pilot is asleep and nothing they asked of a page is still being
// answered, so an input always lands on the frame its pilot chose, however slow the machine is.
import { log } from './util.mjs';

/** Real time without a sleeping pilot or an answer on its way before the run counts as hung. */
const HUNG_MS = 60_000;

/** Real time a page may take over one click or tap: drawn in software, the title's first pictures hold it for half a minute. */
const PRESS_MS = 300_000;

const turn = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

export class SteppedClock {
  constructor({ fps, epoch }) {
    this.fps = fps;
    this.epoch = epoch;
    this.frame = 0;
    this.sleepers = [];
    this.asked = 0;
    this.busy = 0;
  }

  /** Wall time of the current frame, in whole milliseconds like `Date.now`. */
  now() {
    return Math.floor(this.epoch + (this.frame * 1000) / this.fps + 1e-6);
  }

  /** Sleep to the first frame at least `ms` away. */
  sleep(ms) {
    const frames = Math.max(1, Math.ceil((ms * this.fps) / 1000 - 1e-6));
    return new Promise((resolve) => {
      this.sleepers.push({ at: this.frame + frames, order: this.asked++, resolve });
    });
  }

  /** Hold the next frame until `promise` settles. */
  track(promise) {
    this.busy++;
    const done = () => {
      this.busy--;
    };
    promise.then(done, done);
    return promise;
  }

  /** Until every pilot is asleep or waiting on a sleeping one. */
  async quiet() {
    let calm = 0;
    while (calm < 3) {
      await turn();
      calm = this.busy === 0 ? calm + 1 : 0;
    }
  }

  /**
   * Play `playFrame(n)` for frame 1, 2, 3... until `work` settles or `playFrame` returns true.
   * Pilots due on a frame wake one at a time, in the order they went to sleep.
   */
  async run(work, playFrame) {
    let settled = false;
    const done = () => {
      settled = true;
    };
    work.then(done, done);
    let idleSince = null;
    for (;;) {
      await this.quiet();
      if (settled) {
        break;
      }
      const due = this.sleepers
        .filter((sleeper) => sleeper.at <= this.frame)
        .toSorted((a, b) => a.at - b.at || a.order - b.order)[0];
      if (due !== undefined) {
        this.sleepers.splice(this.sleepers.indexOf(due), 1);
        due.resolve();
        continue;
      }
      if (this.sleepers.length === 0) {
        idleSince ??= performance.now();
        if (performance.now() - idleSince > HUNG_MS) {
          throw new Error(`Nothing has asked for a frame after ${this.frame} frames`);
        }
        continue;
      }
      idleSince = null;
      this.frame++;
      if ((await playFrame(this.frame)) === true) {
        return;
      }
    }
    await work;
  }
}

const isPromise = (value) => typeof value?.then === 'function';

async function visible(locator) {
  return (await locator.count()) > 0 && (await locator.first().isVisible());
}

const REACHED = {
  visible,
  hidden: async (locator) => !(await visible(locator)),
  attached: async (locator) => (await locator.count()) > 0,
  detached: async (locator) => (await locator.count()) === 0,
};

/** Check `ready` once a frame until it holds. */
async function eachFrame(clock, ready, timeout, label) {
  const deadline = clock.now() + timeout;
  while (!(await clock.track(ready()))) {
    if (clock.now() >= deadline) {
      throw new Error(`Timed out after ${timeout} ms of game time waiting for ${label}`);
    }
    await clock.sleep(1);
  }
}

/** Any Playwright object: what it is asked holds the next frame until it is answered. */
function answered(target, clock, special = {}) {
  return new Proxy(target, {
    get(owner, key) {
      if (Object.hasOwn(special, key)) {
        return special[key];
      }
      const value = Reflect.get(owner, key, owner);
      if (typeof value !== 'function') {
        return value;
      }
      return (...args) => {
        const result = value.apply(owner, args);
        if (isPromise(result)) {
          return clock.track(result);
        }
        return typeof result?.waitFor === 'function' ? steppedLocator(result, clock) : result;
      };
    },
  });
}

function steppedLocator(locator, clock) {
  const ready = (timeout = 30_000) =>
    eachFrame(
      clock,
      async () => (await visible(locator)) && (await locator.isEnabled()),
      timeout,
      `${locator} to take input`
    );
  const whenReady =
    (name) =>
    async (...args) => {
      await ready();
      return await clock.track(locator[name](...args));
    };
  return answered(locator, clock, {
    waitFor: ({ state = 'visible', timeout = 30_000 } = {}) =>
      eachFrame(clock, () => REACHED[state](locator), timeout, `${locator} to be ${state}`),
    click: (options) => whenReady('click')({ timeout: PRESS_MS, ...options }),
    tap: (options) => whenReady('tap')({ timeout: PRESS_MS, ...options }),
    fill: whenReady('fill'),
  });
}

/** `page` for a pilot on `clock`; `takeStill(options)` replaces `page.screenshot`. */
export function steppedPage(page, clock, takeStill) {
  return answered(page, clock, {
    mouse: answered(page.mouse, clock),
    keyboard: answered(page.keyboard, clock),
    screenshot: (options) => clock.track(takeStill(options)),
    waitForFunction: (check, argument, { timeout = 30_000 } = {}) =>
      eachFrame(
        clock,
        async () => Boolean(await page.evaluate(check, argument)),
        timeout,
        'a page condition'
      ),
  });
}

/** A DevTools session on `clock`. Input is stamped by the page's own clock, not the caller's. */
export function steppedSession(session, clock) {
  return {
    send: (method, { timestamp: _machineTime, ...parameters } = {}) =>
      clock.track(session.send(method, parameters)),
  };
}

export function note(clock, message) {
  log(`frame ${clock.frame}: ${message}`);
}
