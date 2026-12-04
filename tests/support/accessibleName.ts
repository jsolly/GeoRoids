import axe from 'axe-core';

/**
 * The accessible name a screen reader would announce for `node`, computed by
 * axe-core against the DOM under `root`. Axe holds one global setup, so the
 * teardown must run even when the lookup throws, or every later setup in the
 * file fails with "already setup".
 */
export function accessibleName(node: Element, root: Element = document.body): string {
  axe.setup(root);
  try {
    return axe.commons.text.accessibleText(node);
  } finally {
    axe.teardown();
  }
}
