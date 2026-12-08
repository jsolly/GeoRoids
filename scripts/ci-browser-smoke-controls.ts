import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright';

// The trusted smoke script comes from the workflow commit while the page under test comes from
// the candidate, so it finds what it drives by the element ids the components already carry and
// the role each one must still have. Visible copy is the candidate's to change: matching a label
// here made a candidate that renamed the join button fail until it had landed on main.
function control(page: Page, id: string, role: 'button' | 'dialog' | 'heading' | 'textbox') {
  return page.locator(`#${id}`).and(page.getByRole(role));
}

export function startScreen(page: Page) {
  return {
    title: control(page, 'game-title', 'heading'),
    pilotName: control(page, 'playerNameInput', 'textbox'),
    join: control(page, 'start-game', 'button'),
  };
}

export function playfield(page: Page): Locator {
  return page.locator('#gameCanvas');
}

/** Joins from the filled start screen and waits out the spawn fly-in. */
export async function enterUniverse(page: Page): Promise<Locator> {
  await startScreen(page).join.click();
  const canvas = playfield(page);
  await canvas.waitFor({ state: 'visible' });
  await page.keyboard.press('Space');
  await page.locator('#spawn-fly-in').waitFor({ state: 'hidden' });
  return canvas;
}

function universeMap(page: Page): Locator {
  return control(page, 'universe-map-dialog', 'dialog');
}

/**
 * Opens the map from the radar the way the pilot's device does: a click with a mouse, and on a
 * touch screen a finger held still on the radar until the map appears (a tap leaves it closed).
 * The hold is a real touch sequence, so the candidate sees `pointerType: 'touch'` pointer events.
 */
export async function openUniverseMap(page: Page, touch: boolean): Promise<Locator> {
  const radar = control(page, 'universe-map-toggle', 'button');
  const map = universeMap(page);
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
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    try {
      await map.waitFor({ state: 'visible' });
    } finally {
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
  } finally {
    await session.detach();
  }
  return map;
}

export async function closeUniverseMap(page: Page, touch: boolean): Promise<void> {
  const close = control(page, 'universe-map-close', 'button');
  await (touch ? close.tap() : close.click());
  await universeMap(page).waitFor({ state: 'hidden' });
}
