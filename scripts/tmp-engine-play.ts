// @ts-nocheck: temporary diagnostics
// biome-ignore-all lint: temporary diagnostics, removed before this merges
/* Temporary diagnostics: plays the game in one engine and prints what it saw. Never merged. */
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, firefox, type Page, webkit } from 'playwright';

const engine = process.env['ENGINE'] as 'chromium' | 'firefox' | 'webkit';
const device = process.env['DEVICE'] as 'desktop' | 'phone' | 'side';
const touch = device !== 'desktop';
const viewport = {
  desktop: { width: 1280, height: 900 },
  phone: { width: 390, height: 844 },
  side: { width: 844, height: 390 },
}[device];
const origin = 'http://127.0.0.1:5173';
const say = (...parts: unknown[]) => console.debug(`PLAY ${engine} ${device}`, ...parts);
const browser = await { chromium, firefox, webkit }[engine].launch(
  engine === 'firefox'
    ? {
        headless: false,
        firefoxUserPrefs: { 'media.autoplay.default': 0, 'webgl.force-enabled': true },
      }
    : {}
);
const context = await browser.newContext({
  viewport,
  hasTouch: touch,
  deviceScaleFactor: 1,
  ...(engine === 'firefox' ? {} : { isMobile: touch }),
});
await context.addInitScript(() => {
  const w = window as unknown as Record<string, unknown>;
  const contexts: AudioContext[] = [];
  w['__contexts'] = contexts;
  const decodes = { ok: 0, failed: [] as string[] };
  w['__decodes'] = decodes;
  const Real = window.AudioContext;
  if (Real) {
    window.AudioContext = class extends Real {
      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }
    };
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (...args: Parameters<typeof decode>) {
      const made = decode.apply(this, args);
      made.then(
        () => decodes.ok++,
        (e: unknown) => decodes.failed.push(String(e))
      );
      return made;
    } as typeof decode;
  }
});
const page = await context.newPage();
page.setDefaultTimeout(25_000);
page.on('pageerror', (e) => say('PAGEERROR', e.message, (e.stack ?? '').slice(0, 600)));
page.on('console', (m) => {
  if (
    m.type() === 'error' ||
    m.type() === 'warning' ||
    /transport_closed|resum|NETWORK/.test(m.text())
  )
    say(`CONSOLE ${m.type()}`, m.text().slice(0, 500));
});
page.on('requestfailed', (r) =>
  say('REQUESTFAILED', r.url().slice(0, 120), r.failure()?.errorText)
);
async function shot(name: string): Promise<void> {
  try {
    const image = await page.screenshot({ type: 'jpeg', quality: 50, timeout: 60_000 });
    const text = image.toString('base64');
    for (let at = 0, part = 0; at < text.length; at += 30_000, part++) {
      console.debug(`SHOT ${engine}-${device}-${name} ${part} ${text.slice(at, at + 30_000)}`);
    }
  } catch (e) {
    say('SHOT FAILED', name, String(e).slice(0, 200));
  }
}
async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  const from = Date.now();
  try {
    const told = await run();
    say(
      'STEP',
      name,
      'ok',
      Date.now() - from,
      told === undefined ? '' : JSON.stringify(told).slice(0, 900)
    );
  } catch (e) {
    say('STEP', name, 'FAILED', Date.now() - from, String(e).slice(0, 700));
  }
  await shot(name);
}
const state = (p: Page) =>
  p.evaluate(async () => {
    const w = window as unknown as Record<string, never>;
    let pictures = 0;
    const from = performance.now();
    while (performance.now() - from < 2000) {
      await new Promise((done) => requestAnimationFrame(done));
      pictures++;
    }
    const metrics = (
      w['georoidsPerformance'] as { read(): { renderer: unknown } } | undefined
    )?.read();
    return {
      fps: pictures / 2,
      renderer: JSON.stringify(metrics?.renderer ?? null).slice(0, 400),
      audio: (w['__contexts'] as AudioContext[]).map((c) => [
        c.state,
        Math.round(c.currentTime * 10) / 10,
      ]),
      decodes: w['__decodes'],
      scroll: [
        document.documentElement.scrollWidth - innerWidth,
        document.documentElement.scrollHeight - innerHeight,
      ],
      overlay: [...document.querySelectorAll('[role=dialog]')].map(
        (d) => d.getAttribute('aria-labelledby') && d.textContent?.slice(0, 40)
      ),
    };
  });
const press = (selector: string) =>
  touch ? page.locator(selector).tap() : page.locator(selector).click();
const until = Date.now() + 90_000;
for (;;) {
  try {
    const r = await page.goto(`${origin}/?performance=1`, {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });
    if (r?.ok()) break;
  } catch {}
  if (Date.now() > until) throw new Error('dev server not ready');
  await delay(500);
}
say('version', browser.version());
await step('title', async () => {
  await page.locator('#start-game:enabled').waitFor();
  await delay(10_000);
  return state(page);
});
if (touch) {
  await step('settings', async () => {
    await press('#open-settings');
    await delay(500);
  });
  await press('#open-settings').catch(() => undefined);
}
await step('title-hangar', async () => {
  await press('#open-hangar');
  await page.locator('#hangar-close').waitFor();
  await delay(8000);
  return state(page);
});
await step('title-hangar-closed', async () => {
  await press('#hangar-close');
  await page.locator('#hangar-close').waitFor({ state: 'hidden' });
});
await step('launch', async () => {
  await page.locator('#playerNameInput').fill(`E ${engine} ${device}`.slice(0, 20));
  await press('#start-game');
  await page.locator('#gameCanvas').waitFor({ state: 'visible' });
  await delay(1500);
});
await step('flight', async () => {
  await page.keyboard.press('Space');
  await page.locator('#title-stage').waitFor({ state: 'hidden' });
  await delay(4000);
  return state(page);
});
await step('steer', async () => {
  if (touch) {
    await page.touchscreen.tap(viewport.width * 0.7, viewport.height * 0.3);
    for (const type of ['pointerdown', 'pointerup']) {
      await page.locator('#gameCanvas').evaluate(
        (c, [kind, x, y]) =>
          c.dispatchEvent(
            new PointerEvent(kind, {
              pointerId: 9,
              pointerType: 'touch',
              clientX: x,
              clientY: y,
              bubbles: true,
              cancelable: true,
              isPrimary: true,
            })
          ),
        [type, viewport.width * 0.5, viewport.height * 0.25]
      );
      await delay(2500);
    }
    await delay(3500);
  } else {
    await page.keyboard.down('KeyD');
    await delay(700);
    await page.keyboard.up('KeyD');
    await page.keyboard.press('Space');
    await delay(300);
    await page.keyboard.down('Space');
    await delay(1500);
    await page.keyboard.up('Space');
    await page.mouse.move(900, 200);
    await page.mouse.click(900, 200);
    await delay(1000);
    await page.keyboard.press('Shift');
    await delay(1500);
    await page.keyboard.press('KeyE');
    await delay(1000);
  }
  return state(page);
});
await step('map', async () => {
  const radar = page.locator('#universe-map-toggle');
  if (touch) {
    await radar.evaluate((r) => {
      const b = r.getBoundingClientRect();
      r.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 11,
          pointerType: 'touch',
          clientX: b.x + b.width / 2,
          clientY: b.y + b.height / 2,
          bubbles: true,
        })
      );
    });
  } else await radar.click();
  await page.locator('#universe-map-dialog').waitFor();
  await delay(2500);
  return state(page);
});
await step('map-closed', async () => {
  await press('#universe-map-close');
  await page.locator('#universe-map-dialog').waitFor({ state: 'hidden' });
});
await step('tools', async () => {
  await press('#equipment-chip');
  await page.getByRole('dialog').waitFor();
  await delay(800);
});
await step('tools-closed', async () => {
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
});
await step('flight-hangar', async () => {
  await press('#hangar-chip, #hangar-dock');
  await page.locator('#hangar-close').waitFor();
  await delay(6000);
  return state(page);
});
await step('flight-hangar-closed', async () => {
  await press('#hangar-close');
  await page.locator('#hangar-close').waitFor({ state: 'hidden' });
});
await step('town', async () => {
  await page.keyboard.down('KeyS');
  await page.locator('#furnace-travel-prompt').waitFor({ timeout: 15_000 });
  await press('#furnace-travel-prompt');
  await page.getByRole('dialog').waitFor();
  await delay(800);
});
await step('travel', async () => {
  const b = page.getByRole('button', { name: 'Fast Travel' });
  await (touch ? b.tap({ timeout: 8000 }) : b.click({ timeout: 8000 }));
  await delay(800);
});
await step('town-closed', async () => {
  await page.keyboard.press('Escape');
  await page.keyboard.up('KeyS');
  await delay(1000);
  return state(page);
});
for (const [name, route] of [
  ['wiki', '/wiki/'],
  ['debug', '/debug'],
] as const) {
  await step(name, async () => {
    await page.goto(origin + route);
    await page.locator('h1:visible').first().waitFor();
    await delay(1500);
    return page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.title]);
  });
}
await browser.close();
process.exit(0);
