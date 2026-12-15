import { readFile } from 'node:fs/promises';
import { expect } from 'vitest';
import { collectErrors, newVisitor } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';

/** The title and summary an editor wrote in an article's front matter. */
async function article(id: string): Promise<{ title: string; summary: string }> {
  const source = await readFile(new URL(`../../content/wiki/${id}.md`, import.meta.url), 'utf8');
  const field = (name: string) => {
    const value = new RegExp(`^${name}: (.+)$`, 'mu').exec(source)?.[1];
    if (value === undefined) {
      throw new Error(`content/wiki/${id}.md has no ${name}`);
    }
    return value.trim();
  };
  return { title: field('title'), summary: field('summary') };
}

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
