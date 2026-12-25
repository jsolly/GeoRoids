const ARTICLE_HEADING_OPEN_PATTERN = /<h([2-5])(?=\s|>|\/)/giu;
const ARTICLE_HEADING_CLOSE_PATTERN = /<\/h([2-5])(?=\s|>)/giu;
const PROMOTABLE_HEADING_LEVELS = new Set(['2', '3', '4', '5']);

/** Shift article body headings down one level when rendered under an H2 in the static document. */
export function demoteArticleHeadings(html: string): string {
  return html
    .replace(
      ARTICLE_HEADING_OPEN_PATTERN,
      (_match, level: string) => `<h${Number(level) + 1} data-wiki-heading-level="${level}"`
    )
    .replace(ARTICLE_HEADING_CLOSE_PATTERN, (_match, level: string) => `</h${Number(level) + 1}`);
}

/** Restore demoted body headings in place once hydrated so sibling DOM and focus stay intact. */
export function promoteArticleHeadings(container: HTMLElement): void {
  const doc = container.ownerDocument;
  for (const heading of container.querySelectorAll<HTMLElement>('[data-wiki-heading-level]')) {
    const level = heading.dataset['wikiHeadingLevel'];
    if (level === undefined || !PROMOTABLE_HEADING_LEVELS.has(level)) {
      continue;
    }
    const promoted = doc.createElement(`h${level}`);
    for (const attribute of heading.attributes) {
      if (attribute.name !== 'data-wiki-heading-level') {
        promoted.setAttribute(attribute.name, attribute.value);
      }
    }
    const elementCtor = doc.defaultView?.HTMLElement;
    const active = doc.activeElement;
    const restoreFocus =
      active === heading
        ? promoted
        : elementCtor && active instanceof elementCtor && heading.contains(active)
          ? active
          : null;
    promoted.append(...heading.childNodes);
    heading.replaceWith(promoted);
    if (restoreFocus) {
      restoreFocus.focus({ preventScroll: true });
    }
  }
}
