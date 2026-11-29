/* @vitest-environment node */
import { JSDOM } from 'jsdom';
import { render } from 'svelte/server';
import { expect, test } from 'vitest';
import { readWikiArticles } from '../../../scripts/wiki-content';
import WikiShell from '../../../src/components/wiki/WikiShell.svelte';

test('server-rendered field manual keeps one H1, stable article anchors, and logical subheadings', () => {
  const articles = readWikiArticles();
  const { body } = render(WikiShell, { props: { articles } });
  const dom = new JSDOM(`<!doctype html><html><body>${body}</body></html>`);
  try {
    const document = dom.window.document;
    const h1s = [...document.querySelectorAll('h1')];
    expect(h1s).toHaveLength(1);
    expect(document.querySelector('[data-panel="overview"] h1')).toBe(h1s[0]);

    const panels = [...document.querySelectorAll<HTMLElement>('[data-panel="article"]')];
    expect(panels.map((panel) => panel.id)).toEqual(articles.map((article) => article.id));

    for (const panel of panels) {
      expect(panel.querySelector('h1')).toBeNull();
      const headings = [...panel.querySelectorAll('h1, h2, h3, h4, h5, h6')];
      expect(headings[0]?.tagName).toBe('H2');
      let previousLevel = 2;
      for (const heading of headings.slice(1)) {
        const level = Number(heading.tagName.slice(1));
        expect(level).toBeGreaterThanOrEqual(3);
        expect(level).toBeLessThanOrEqual(previousLevel + 1);
        previousLevel = level;
      }
      for (const labelled of panel.querySelectorAll('section[aria-labelledby]')) {
        const labelId = labelled.getAttribute('aria-labelledby');
        expect(labelId && document.querySelector(`#${labelId}`)).not.toBeNull();
      }
    }
  } finally {
    dom.window.close();
  }
});
