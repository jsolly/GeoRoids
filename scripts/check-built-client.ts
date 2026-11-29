import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { clientAssetGraph, clientDocumentAssets } from './client-asset-graph.ts';

export function checkBuiltClient(root = process.cwd()) {
  const read = (path: string) => readFileSync(join(root, 'dist', path), 'utf8');
  const manifest: unknown = JSON.parse(read('client-assets.json'));
  assert(manifest !== null && typeof manifest === 'object' && 'modules' in manifest);
  assert(manifest.modules !== null && typeof manifest.modules === 'object');
  const gameDocuments: string[][] = [];
  for (const path of ['index.html', 'debug/index.html', 'wiki/index.html']) {
    const html = read(path);
    assert.match(html, /<!doctype html>/iu, `Missing static document: ${path}`);
    const dom = new JSDOM(html);
    try {
      const document = dom.window.document;
      assert(document.title.trim(), `Missing title: ${path}`);
      assert(document.querySelector('link[rel="canonical"]'), `Missing canonical URL: ${path}`);
      const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '';
      if (path === 'debug/index.html') {
        assert.equal(robots, 'noindex, nofollow', 'Debug route must be excluded from search');
      } else {
        assert(!robots.includes('noindex'), `Public route must remain indexable: ${path}`);
      }
      const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
      assert.equal(new Set(ids).size, ids.length, `Duplicate anchors: ${path}`);
      assert(
        !document.querySelector(
          '[data-context7-ask] h1, [data-context7-ask] h2, [data-context7-ask] h3, [data-context7-ask] h4, [data-context7-ask] h5, [data-context7-ask] h6'
        ),
        `Hidden Context7 note must not contain headings: ${path}`
      );
      if (path === 'wiki/index.html') {
        const h1s = [...document.querySelectorAll('h1')];
        assert.equal(h1s.length, 1, `Expected 1 static Wiki H1, found ${h1s.length}`);
        assert(document.querySelector('#content h1'), 'The static Wiki overview is missing');
        assert(document.querySelector('#ships'), 'The static ship overview is missing');
        for (const file of readdirSync(join(root, 'content/wiki')).filter((name) =>
          name.endsWith('.md')
        )) {
          const id = basename(file, '.md');
          const panel = [...document.querySelectorAll('[data-panel="article"]')].find(
            (element) => element.id === id
          );
          assert(
            panel?.matches('[data-panel="article"]') === true,
            `Static Wiki article is missing: ${id}`
          );
          const headings = [...panel.querySelectorAll('h1, h2, h3, h4, h5, h6')];
          assert(headings[0]?.tagName === 'H2', `Static Wiki article heading must be H2: ${id}`);
          let previousLevel = 2;
          for (const heading of headings.slice(1)) {
            const level = Number(heading.tagName.slice(1));
            assert(
              level >= 3 && level <= previousLevel + 1,
              `Static Wiki article has invalid subheading H${level} after H${previousLevel}: ${id}`
            );
            previousLevel = level;
          }
          assert(panel.textContent.trim(), `Static Wiki article is empty: ${id}`);
        }
        assert(!document.querySelector('#gameCanvas'), 'The Wiki contains a game host');
      } else {
        assert(document.querySelector('canvas#gameCanvas'), `Missing game canvas: ${path}`);
        const { modules: entries } = clientDocumentAssets(html);
        gameDocuments.push(clientAssetGraph(manifest, entries));
      }
    } finally {
      dom.window.close();
    }
  }
  assert.deepEqual(gameDocuments[0], gameDocuments[1], 'Debug and game entry graphs differ');
  for (const path of Object.keys(manifest.modules)) {
    assert(read(path).length > 0, `Emitted module is empty: ${path}`);
  }
  return { routes: 3, modules: Object.keys(manifest.modules).length };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const result = checkBuiltClient();
  process.stdout.write(
    `Built client verified: ${result.routes} static routes, ${result.modules} modules\n`
  );
}
