import { expect } from 'vitest';
import { collectErrors, newVisitor, waitForIslands } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { article } from './wiki.helpers';

test('A reader can search the field manual, open an article, and get back to the manual', async ({
  game,
  browser,
}) => {
  const hauler = await article('hauler');
  const context = await newVisitor(browser, 'desktop');
  try {
    const page = await context.newPage();
    const errors = collectErrors(page);
    page.setDefaultTimeout(15_000);
    await page.goto(`${game.origin}/wiki/`);
    await waitForIslands(page);

    await page.getByRole('searchbox', { name: 'Find a mechanic' }).fill(hauler.title);
    await page.getByRole('heading', { level: 1, name: `Results for “${hauler.title}”` }).waitFor();
    await page
      .getByRole('status')
      .getByText(/^\d+ matching entr/u)
      .waitFor();

    await page
      .getByRole('link')
      .filter({ has: page.getByRole('heading', { name: hauler.title, exact: true }) })
      .click();
    await page.waitForURL((url) => url.hash === '#hauler');
    await page.getByRole('heading', { level: 1, name: hauler.title }).waitFor();
    await page.getByText(hauler.summary, { exact: true }).first().waitFor();

    await page.getByRole('banner').getByRole('link', { name: 'Field manual', exact: true }).click();
    await page.getByRole('heading', { level: 1, name: hauler.title }).waitFor({ state: 'hidden' });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
