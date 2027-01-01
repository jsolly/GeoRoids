import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { type Browser, chromium, type Page } from 'playwright';
import type * as ControlsModule from './ci-browser-sanity-controls';

/**
 * The bound on one wait on a page. Hosted runners draw WebGL2 on the processor, where flight runs
 * under three frames a second and one picture of it has taken 17 s, so this only ends a hang: it is
 * never a speed claim.
 */
const PAGE_HANG_MS = 90_000;

/**
 * The game document the exercise opens. WebGL2 is the game's default world renderer (the `e2e`
 * scenarios force the Canvas 2D twin with `worldRenderer=canvas2d`); `performance=1` changes no
 * rendering default and exposes `window.georoidsPerformance`, where the canvas surface reports the
 * backend that actually drew.
 */
const webgl2GamePath = '/?performance=1';

type RendererReport = {
  requested: string;
  backend: string;
  frames: { canvas: number; webgl2: number };
};

// The verification entry point accepts no target URL and uses the owned local origin.
const origin = 'http://127.0.0.1:5173';
const artifactSetting = process.env['BROWSER_SANITY_ARTIFACTS'];
const candidateSha = process.env['REQUESTED_SHA'];
assert(process.env['GITHUB_ACTIONS'] === 'true', 'Run through the manual Browser sanity workflow');
assert(
  artifactSetting && isAbsolute(artifactSetting),
  'An absolute artifact directory is required'
);
const artifacts: string = artifactSetting;
assert(candidateSha && /^[0-9a-f]{40}$/u.test(candidateSha), 'An exact candidate SHA is required');
const candidateRoot = process.env['BROWSER_SANITY_CANDIDATE_ROOT'];
assert(candidateRoot && isAbsolute(candidateRoot), 'An absolute candidate checkout is required');
await mkdir(artifacts, { recursive: true });

const errors: string[] = [];
const warnings: { messages: string[]; dropped: number } = { messages: [], dropped: 0 };
const completed: string[] = [];
const screenshots: string[] = [];
let browser: Browser | undefined;
let succeeded = false;

function recordError(error: unknown): void {
  errors.push(error instanceof Error ? error.message.slice(0, 2000) : 'Unknown browser failure');
}

/** The result of `work`, or a failure once it has taken `PAGE_HANG_MS`. */
async function withinHang<T>(work: Promise<T>, failure: string): Promise<T> {
  const timer = new AbortController();
  try {
    return await Promise.race([
      work,
      delay(PAGE_HANG_MS, undefined, { signal: timer.signal }).then(() => assert.fail(failure)),
    ]);
  } finally {
    timer.abort();
  }
}

/**
 * Never resolves: fails once the page has answered nothing for `PAGE_HANG_MS`, or closes. Playwright
 * puts no time limit on evaluating in a page or on keyboard input, so an exercise waiting on a
 * frozen page would otherwise run until the job is killed, with no receipt.
 */
async function failWhenFrozen(page: Page): Promise<never> {
  while (!page.isClosed()) {
    // Any answer shows a live page, including the refusal a navigation gives.
    const answer = page.evaluate(() => null).catch(() => null);
    await withinHang(answer, `The page froze: no answer in ${PAGE_HANG_MS / 1000} s`);
    await delay(1000);
  }
  return assert.fail('The page closed before its exercise finished');
}

/** The game fills its viewport and never scrolls; only a document page needs its full length. */
async function capture(
  page: Page,
  name: string,
  { fullPage = false, timeout = PAGE_HANG_MS } = {}
): Promise<void> {
  const filename = `${name}.png`;
  await page.screenshot({ path: join(artifacts, filename), fullPage, timeout });
  screenshots.push(filename);
}

function monitor(page: Page, name: string): void {
  page.setDefaultTimeout(PAGE_HANG_MS);
  page.on('pageerror', (error) => {
    if (errors.length < 50) {
      errors.push(`${name}: ${error.message.slice(0, 1000)}`);
    }
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && errors.length < 50) {
      errors.push(`${name}: ${message.text().slice(0, 1000)}`);
    }
    if (message.type() === 'warning') {
      if (warnings.messages.length < 50) {
        warnings.messages.push(`${name}: ${message.text().slice(0, 1000)}`);
      } else {
        warnings.dropped++;
      }
    }
  });
}

/**
 * Fails unless the page composes frames with the WebGL2 renderer. The canvas surface falls back
 * to Canvas 2D silently when WebGL2 cannot start or fails, so a request alone proves nothing.
 */
async function expectWebgl2(page: Page): Promise<void> {
  const deadline = Date.now() + PAGE_HANG_MS;
  for (;;) {
    const report = await page.evaluate(() => {
      const metrics = (window as { georoidsPerformance?: { read(): { renderer: RendererReport } } })
        .georoidsPerformance;
      return metrics ? metrics.read().renderer : null;
    });
    if (report?.requested === 'webgl2' && report.backend === 'webgl2' && report.frames.webgl2 > 0) {
      return;
    }
    assert(
      Date.now() < deadline,
      `WebGL2 renderer was requested but is not drawing: ${JSON.stringify(report)}`
    );
    await delay(100);
  }
}

/** Joins, flies, opens the map and visits the document pages. */
async function exercise(
  page: Page,
  profile: { readonly name: string; readonly hasTouch: boolean },
  controls: typeof ControlsModule
): Promise<void> {
  const { closeUniverseMap, enterUniverse, openUniverseMap, startScreen } = controls;
  const response = await page.goto(`${origin}${webgl2GamePath}`);
  assert(response?.ok(), 'Game document failed');
  const start = startScreen(page);
  await start.title.waitFor();
  await start.pilotName.fill(`CI ${profile.name}`);
  await capture(page, `${profile.name}-title`);
  const canvas = await enterUniverse(page);
  assert(
    await canvas.evaluate(
      (element) => element instanceof HTMLCanvasElement && element.width > 0 && element.height > 0
    )
  );
  if (profile.hasTouch) {
    await canvas.tap({ position: { x: 150, y: 150 } });
  } else {
    await canvas.click({ position: { x: 150, y: 150 } });
  }
  await page.keyboard.press('Space');
  await expectWebgl2(page);
  await capture(page, `${profile.name}-flight`);
  completed.push(`${profile.name}: join, WebGL2 frames and playfield input sent`);

  await openUniverseMap(page, profile.hasTouch);
  await capture(page, `${profile.name}-map`);
  await closeUniverseMap(page, profile.hasTouch);
  completed.push(`${profile.name}: map opened and closed`);

  for (const route of ['wiki/', 'debug']) {
    const result = await page.goto(`${origin}/${route}`);
    assert(result?.ok(), `${route} document failed`);
    await page.locator('h1:visible').first().waitFor();
    await capture(page, `${profile.name}-${route.replace('/', '')}`, { fullPage: true });
    completed.push(`${profile.name}: /${route}`);
  }
}

/**
 * Frames text for a GitHub Actions step log so the runner prints it verbatim. Candidate console
 * text inside it could otherwise run a workflow command ("##[add-mask]" acts anywhere in a line),
 * so the runner stops parsing commands until a token the candidate never saw.
 */
function frameForStepLog(text: string): string {
  assert(
    text.endsWith('\n'),
    'Step-log text must end with a newline so the resume token starts a line'
  );
  const resume = randomUUID();
  return `::stop-commands::${resume}\n${text}::${resume}::\n`;
}

try {
  // The controls that find what to drive come from the candidate, like the page they drive, so a
  // candidate that renames a control id carries the matching locator in the same change.
  const controls: typeof ControlsModule = await import(
    pathToFileURL(join(candidateRoot, 'scripts/ci-browser-sanity-controls.ts')).href
  );
  browser = await chromium.launch();
  // A deadline bounds owned server startup; it is not a performance assertion.
  const readiness = await browser.newPage();
  try {
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        const response = await readiness.goto(origin, {
          waitUntil: 'domcontentloaded',
          timeout: 2000,
        });
        if (response?.ok()) {
          break;
        }
      } catch {
        // Astro and its same-origin proxy may still be starting.
      }
      assert(Date.now() < deadline, 'Owned development server did not become ready');
      await delay(250);
    }
  } finally {
    await withinHang(readiness.close(), 'The readiness page did not close');
  }

  for (const profile of [
    { name: 'desktop', viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
    { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  ]) {
    const { name, ...contextOptions } = profile;
    const context = await browser.newContext({
      ...contextOptions,
      deviceScaleFactor: 1,
      recordVideo: { dir: join(artifacts, 'video'), size: profile.viewport },
    });
    const page = await context.newPage();
    monitor(page, name);
    try {
      await Promise.race([exercise(page, profile, controls), failWhenFrozen(page)]);
    } catch (error) {
      // A page that froze gives no picture either, so this waits only briefly.
      await capture(page, `${profile.name}-failure`, { timeout: 15_000 }).catch(() => undefined);
      throw error;
    } finally {
      await withinHang(context.close(), `${name}: the browser context did not close`).catch(
        recordError
      );
    }
  }
  assert.deepEqual(errors, [], 'Browser errors occurred');
  succeeded = true;
} catch (error) {
  recordError(error);
  process.exitCode = 1;
} finally {
  try {
    await withinHang(Promise.resolve(browser?.close()), 'The browser did not close');
  } catch {
    succeeded = false;
    process.exitCode = 1;
    errors.push('Browser cleanup failed');
  }
  const receipt = `${JSON.stringify(
    {
      candidateSha,
      workflowSha: process.env['BROWSER_SANITY_WORKFLOW_SHA'],
      runId: process.env['GITHUB_RUN_ID'],
      browser: browser?.version() ?? null,
      node: process.version,
      completed,
      screenshots,
      errors,
      warnings: warnings.messages,
      warningsDropped: warnings.dropped,
      success: succeeded,
      limitation:
        'Hosted Chromium viewport checks do not certify physical touch, audio, iPhone memory pressure or motion quality.',
    },
    null,
    2
  )}\n`;
  // The same bytes go to this step's log, so an agent without artifact download can read the
  // verdict. Errors and warnings carry candidate console text, so the frame stops workflow
  // commands around them: a "##[" in a message cannot mask or fold the receipt.
  process.stdout.write(frameForStepLog(receipt));
  await writeFile(join(artifacts, 'receipt.json'), receipt);
  // Playwright's exit handler kills a browser that would not close, which would otherwise keep
  // this process alive after its receipt.
  process.exit();
}
