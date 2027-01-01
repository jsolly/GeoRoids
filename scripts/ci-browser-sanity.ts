import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { type Browser, chromium, type Page } from 'playwright';
import {
  type Controls,
  expectWebgl2,
  HANG_GUARD_MS,
  runPhoneDiagnostics,
  runRemoteMotion,
  webgl2GamePath,
} from './ci-browser-sanity-focus';
import {
  type CandidateProtocol,
  frameForStepLog,
  loadCandidateProtocol,
} from './ci-browser-sanity-protocol';

// The verification entry point accepts no target URL and uses the owned local origin.
const origin = 'http://127.0.0.1:5173';
const artifactSetting = process.env['BROWSER_SANITY_ARTIFACTS'];
const candidateSha = process.env['REQUESTED_SHA'];
const focus = process.env['BROWSER_SANITY_FOCUS'] ?? 'basic';
assert(
  focus === 'basic' || focus === 'remote-motion' || focus === 'phone-diagnostics',
  'Unknown browser sanity focus'
);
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
let candidateProtocol: CandidateProtocol | null = null;

/** The game fills its viewport and never scrolls; only a document page needs its full length. */
async function capture(page: Page, name: string, fullPage = false): Promise<void> {
  const filename = `${name}.png`;
  await page.screenshot({ path: join(artifacts, filename), fullPage });
  screenshots.push(filename);
}

function monitor(page: Page, name: string): void {
  page.setDefaultTimeout(HANG_GUARD_MS);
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

try {
  // The controls that find what to drive come from the candidate, like the page they drive, so a
  // candidate that renames a control id carries the matching locator in the same change.
  const controls: Controls = await import(
    pathToFileURL(join(candidateRoot, 'scripts/ci-browser-sanity-controls.ts')).href
  );
  const { closeUniverseMap, enterUniverse, openUniverseMap, startScreen } = controls;
  if (focus === 'remote-motion') {
    candidateProtocol = await loadCandidateProtocol({
      workspaceRoot: process.env['GITHUB_WORKSPACE'],
      candidateRoot,
      requestedSha: candidateSha,
    });
  }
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
    await readiness.close();
  }

  if (focus === 'basic') {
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
        const response = await page.goto(`${origin}${webgl2GamePath}`);
        assert(response?.ok(), 'Game document failed');
        const start = startScreen(page);
        await start.title.waitFor();
        await start.pilotName.fill(`CI ${profile.name}`);
        await capture(page, `${profile.name}-title`);
        const canvas = await enterUniverse(page);
        assert(
          await canvas.evaluate(
            (element) =>
              element instanceof HTMLCanvasElement && element.width > 0 && element.height > 0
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
          await capture(page, `${profile.name}-${route.replace('/', '')}`, true);
          completed.push(`${profile.name}: /${route}`);
        }
      } catch (error) {
        await capture(page, `${profile.name}-failure`).catch(() => undefined);
        throw error;
      } finally {
        await context.close();
      }
    }
  }
  const exercise = { browser, artifacts, origin, capture, monitor, controls };
  if (focus === 'remote-motion') {
    assert(candidateProtocol, 'Candidate protocol was not loaded');
    await runRemoteMotion({ ...exercise, protocol: candidateProtocol });
    completed.push(
      'Two identified pilots joined with WebGL2 frames; observer received subject motion during steer'
    );
  } else if (focus === 'phone-diagnostics') {
    await runPhoneDiagnostics(exercise);
    completed.push(
      'Same runtime drew WebGL2 frames and recorded flight and map; raw download checksum verified'
    );
  }
  assert.deepEqual(errors, [], 'Browser errors occurred');
  succeeded = true;
} catch (error) {
  errors.push(error instanceof Error ? error.message.slice(0, 2000) : 'Unknown browser failure');
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } catch {
    succeeded = false;
    process.exitCode = 1;
    errors.push('Browser cleanup failed');
  }
  const receipt = `${JSON.stringify(
    {
      candidateSha,
      focus,
      workflowSha: process.env['BROWSER_SANITY_WORKFLOW_SHA'],
      candidateDecoder: candidateProtocol?.identity ?? null,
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
        'Hosted Chromium viewport checks do not certify physical touch, audio, iPhone memory pressure or remote motion quality.',
    },
    null,
    2
  )}\n`;
  // The same bytes go to this step's log, so an agent without artifact download can read the
  // verdict. Errors and warnings carry candidate console text, so the frame stops workflow
  // commands around them: a "##[" in a message cannot mask or fold the receipt.
  process.stdout.write(frameForStepLog(receipt));
  await writeFile(join(artifacts, 'receipt.json'), receipt);
}
