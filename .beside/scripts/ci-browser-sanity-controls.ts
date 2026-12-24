import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright';

// The e2e scenarios and the hosted Browser sanity check (which loads the candidate checkout's copy
// of this module) find what they drive by the element ids the components carry and the role each
// one must keep, never by visible copy, so rewording a control breaks neither. A change that
// renames an id updates it here in the same commit.
function control(
  page: Page,
  id: string,
  role: 'button' | 'dialog' | 'heading' | 'radio' | 'textbox'
) {
  return page.locator(`#${id}`).and(page.getByRole(role));
}

export function startScreen(page: Page) {
  return {
    title: control(page, 'game-title', 'heading'),
    pilotName: control(page, 'playerNameInput', 'textbox'),
    ship: (kit: 'scout' | 'hauler') => control(page, `ship-${kit}`, 'radio'),
    join: control(page, 'start-game', 'button'),
  };
}

export function playfield(page: Page): Locator {
  return page.locator('#gameCanvas');
}

/** Joins from the filled start screen and skips the title's launch into play. */
export async function enterUniverse(page: Page): Promise<Locator> {
  await startScreen(page).join.click();
  const canvas = playfield(page);
  await canvas.waitFor({ state: 'visible' });
  await page.keyboard.press('Space');
  await page.locator('#title-stage').waitFor({ state: 'hidden' });
  return canvas;
}

/** The radar that opens the universe map, the map itself and its close button. */
export function universeMapControls(page: Page) {
  return {
    radar: control(page, 'universe-map-toggle', 'button'),
    map: control(page, 'universe-map-dialog', 'dialog'),
    close: control(page, 'universe-map-close', 'button'),
  };
}

function universeMap(page: Page): Locator {
  return universeMapControls(page).map;
}

/**
 * Opens the map from the radar the way the pilot's device does: a click with a mouse, and on a
 * touch screen a finger held still on the radar until the map appears (a tap leaves it closed).
 * The hold is a real touch sequence, so the candidate sees `pointerType: 'touch'` pointer events;
 * it ends in a cancel, so nothing taps the map that opened under the finger.
 */
export async function openUniverseMap(page: Page, touch: boolean): Promise<Locator> {
  const { radar, map } = universeMapControls(page);
  if (!touch) {
    await radar.click();
    await map.waitFor({ state: 'visible' });
    return map;
  }
  // Waits until the radar can take a finger at its centre without touching it.
  await radar.tap({ trial: true });
  const box = await radar.boundingBox();
  assert(box, 'The radar has no on-screen box to hold');
  const finger = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const session = await page.context().newCDPSession(page);
  // When the hold itself failed, a cleanup error must not replace that failure in the receipt.
  let held = false;
  const cleanup = (error: unknown) => {
    if (held) {
      throw error;
    }
  };
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    await map.waitFor({ state: 'visible' });
    held = true;
  } finally {
    // Cancel rather than lift the finger: a lift could land as a tap on the map now under it.
    await session
      .send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
      .catch(cleanup);
    await session.detach().catch(cleanup);
  }
  return map;
}

export async function closeUniverseMap(page: Page, touch: boolean): Promise<void> {
  const { close } = universeMapControls(page);
  await (touch ? close.tap() : close.click());
  await universeMap(page).waitFor({ state: 'hidden' });
}
