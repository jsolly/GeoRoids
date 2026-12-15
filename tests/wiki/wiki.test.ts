import { expect } from 'vitest';
import { collectErrors, Frames, heldPage, newVisitor, waitForIslands } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { article } from './wiki.helpers';

test('A reader can search the field manual, open an article, and get back to the manual', async ({
  game,
  browser,
}) => {
  const hauler = await article('hauler');
  const context = await newVisitor(browser, 'desktop');
  try {
    const page = await heldPage(context, 4);
    const errors = collectErrors(page);
    const frames = new Frames([page]);
    await page.goto(`${game.origin}/wiki/`);
    await waitForIslands(page);

    await page.getByRole('searchbox', { name: 'Find a mechanic' }).fill(hauler.title);
    const results = page.getByRole('heading', {
      level: 1,
      name: `Results for “${hauler.title}”`,
    });
    const count = page.getByRole('status').getByText(/^\d+ matching entr/u);
    await frames.until(
      async () => (await results.isVisible()) && (await count.isVisible()),
      'the search lists its results'
    );

    await page
      .getByRole('link')
      .filter({ has: page.getByRole('heading', { name: hauler.title, exact: true }) })
      .click();
    const title = page.getByRole('heading', { level: 1, name: hauler.title });
    const summary = page.getByText(hauler.summary, { exact: true }).first();
    await frames.until(
      async () =>
        new URL(page.url()).hash === '#hauler' &&
        (await title.isVisible()) &&
        (await summary.isVisible()),
      'the Hauler article opens'
    );

    await page.getByRole('banner').getByRole('link', { name: 'Field manual', exact: true }).click();
    await frames.until(async () => !(await title.isVisible()), 'the manual returns');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
