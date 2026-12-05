import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { expect, test } from 'vitest';
import { checkWiki } from '../../../scripts/wiki-check';
import { readWikiReviewLedger, WIKI_REVIEW_DIRECTORY } from '../../../scripts/wiki-review-ledger';
import { wikiSourceDigest } from '../../../scripts/wiki-source-digest';

const WIKI_INDEX_ENTRYPOINT_PATTERN = /src\/pages\/wiki\.astro/u;
const NEW_GAME_RULE_PATH_PATTERN = /src\/entities\/new-game-rule\.ts/u;

test('a changed wiki entrypoint or newly added game rule requires a new documentation review', async () => {
  const root = process.cwd();
  const fixture = mkdtempSync(join(tmpdir(), 'georoids-wiki-review-'));
  const reviewed = Object.keys(readWikiReviewLedger(root).accepted);
  if (!reviewed.length) {
    throw new Error('Wiki source review must exist before testing its invalidation');
  }
  try {
    // All scenarios use the real checker and formatter on disposable files.
    // Exercise the CLI boundary explicitly without starting its full module graph
    // again for every source mutation. Include uncited transitive client imports.
    cpSync('src', join(fixture, 'src'), { recursive: true });
    cpSync('content', join(fixture, 'content'), { recursive: true });
    cpSync('public/wiki', join(fixture, 'public/wiki'), { recursive: true });
    mkdirSync(join(fixture, 'config/quality'), { recursive: true });
    cpSync(
      'config/quality/biome.settings.jsonc',
      join(fixture, 'config/quality/biome.settings.jsonc')
    );
    symlinkSync(resolve(root, 'node_modules'), join(fixture, 'node_modules'));
    for (const path of reviewed) {
      const target = join(fixture, path);
      mkdirSync(dirname(target), { recursive: true });
      if (existsSync(path)) {
        cpSync(path, target);
      }
    }
    const hashes = Object.fromEntries(
      reviewed
        .filter((path) => existsSync(join(fixture, path)))
        .map((path) => [path, wikiSourceDigest(path, readFileSync(join(fixture, path)))])
    );
    const reviewDirectory = join(fixture, WIKI_REVIEW_DIRECTORY);
    mkdirSync(reviewDirectory);
    const existingPath = join(reviewDirectory, '20260101T000000000Z-existing.json');
    writeFileSync(
      existingPath,
      JSON.stringify({
        note: 'Existing review',
        sources: Object.fromEntries(
          Object.entries(hashes).map(([path, digest]) => [
            path,
            { reviewed: digest, replaced: null },
          ])
        ),
        topics: [],
        media: [],
        owners: {},
      })
    );
    // A batch carried over from the single-file ledger lists sources without digests.
    const previousPath = join(reviewDirectory, '20260101T000000000Z-legacy-0001.json');
    writeFileSync(
      previousPath,
      JSON.stringify({
        note: 'Previous batch',
        sources: ['src/pages/wiki.astro'],
        topics: ['field-manual'],
        media: [],
        owners: {},
      })
    );
    const existing = readFileSync(existingPath, 'utf8');
    const previous = readFileSync(previousPath, 'utf8');
    // Every batch file, so a refused acceptance can be shown to write nothing.
    const batches = (): string =>
      readdirSync(reviewDirectory)
        .sort()
        .map((name) => `${name}\n${readFileSync(join(reviewDirectory, name), 'utf8')}`)
        .join('\n');
    const newestBatch = () => {
      const name = readdirSync(reviewDirectory).sort().at(-1) ?? '';
      const path = join(reviewDirectory, name);
      return { path, batch: JSON.parse(readFileSync(path, 'utf8')) };
    };
    const cliCheck = (...args: string[]): string =>
      execFileSync(
        process.execPath,
        ['--import', 'tsx', join(fixture, 'scripts/wiki-check.ts'), ...args],
        { cwd: fixture, encoding: 'utf8', stdio: 'pipe' }
      );
    const check = async (...args: string[]): Promise<string> => {
      const result = await checkWiki({ root: fixture, args });
      if (result.exitCode !== 0) {
        throw new Error(result.output);
      }
      return result.output;
    };
    expect(cliCheck()).toContain('source review passed');
    expect(() => cliCheck('--unknown')).toThrow('Invalid Wiki review argument');
    const prose = join(fixture, 'content/wiki/controls.md');
    writeFileSync(
      prose,
      `${readFileSync(prose, 'utf8')}\nA pilot can practice these controls before a fight.\n`
    );
    expect(await check()).toContain('source review passed');
    mkdirSync(join(fixture, 'public/wiki/uploads'), { recursive: true });
    cpSync('public/wiki/media/movement.png', join(fixture, 'public/wiki/uploads/editor.png'));
    writeFileSync(
      prose,
      `${readFileSync(prose, 'utf8')}\n![A pilot practicing thrust](/wiki/uploads/editor.png)\n`
    );
    expect(await check()).toContain('source review passed');
    const entry = join(fixture, 'src/pages/wiki.astro');
    const original = readFileSync(entry);
    writeFileSync(entry, `${original.toString()}\n<!-- changed entrypoint -->\n`);
    expect(cliCheck).toThrow(WIKI_INDEX_ENTRYPOINT_PATTERN);
    writeFileSync(entry, original);
    expect(await check()).toContain('source review passed');
    const otherEntry = 'src/pages/index.astro';
    const otherOriginal = readFileSync(join(fixture, otherEntry));
    writeFileSync(entry, `${original.toString()}\n<!-- first source review -->\n`);
    writeFileSync(
      join(fixture, otherEntry),
      `${otherOriginal.toString()}\n<!-- second source review -->\n`
    );
    const oldEntryHash = hashes[otherEntry];
    cliCheck(
      '--accept',
      '--note',
      'Reviewed first entry',
      '--source',
      'src/pages/wiki.astro',
      '--topic',
      'field-manual',
      '--owner',
      'src/pages/wiki.astro=field-manual'
    );
    const first = newestBatch();
    expect(Object.keys(first.batch.sources)).toEqual(['src/pages/wiki.astro']);
    expect(readWikiReviewLedger(fixture).accepted[otherEntry]).toBe(oldEntryHash);
    expect(readFileSync(existingPath, 'utf8')).toBe(existing);
    execFileSync(
      process.execPath,
      [
        resolve(root, 'node_modules/@biomejs/biome/bin/biome'),
        'check',
        `--config-path=${join(fixture, 'config/quality/biome.settings.jsonc')}`,
        '--vcs-enabled=false',
        '--error-on-warnings',
        first.path,
      ],
      { cwd: fixture, stdio: 'pipe' }
    );
    const beforeFormatterFailure = batches();
    const formatterConfig = join(fixture, 'config/quality/biome.settings.jsonc');
    const originalConfig = readFileSync(formatterConfig);
    try {
      writeFileSync(formatterConfig, '{ invalid formatter config');
      expect(() =>
        cliCheck(
          '--accept',
          '--source',
          otherEntry,
          '--topic',
          'field-manual',
          '--owner',
          `${otherEntry}=field-manual`,
          '--note',
          'Reviewed formatter failure'
        )
      ).toThrow(/biome/u);
      expect(batches()).toBe(beforeFormatterFailure);
    } finally {
      writeFileSync(formatterConfig, originalConfig);
    }
    await expect(check()).rejects.toThrow(/index\.astro/u);
    await check(
      '--accept',
      '--note',
      'Reviewed second entry',
      '--source',
      otherEntry,
      '--topic',
      'field-manual',
      '--owner',
      `${otherEntry}=field-manual`
    );
    expect(await check()).toContain('source review passed');
    writeFileSync(
      join(fixture, 'src/entities/new-game-rule.ts'),
      'export const changedRule = true;\n'
    );
    await expect(check()).rejects.toThrow(NEW_GAME_RULE_PATH_PATTERN);
    const added = 'src/entities/new-game-rule.ts';
    const second = 'src/entities/second-game-rule.ts';
    writeFileSync(join(fixture, second), 'export const secondRule = true;\n');
    const accept = (...selectors: string[]): Promise<string> =>
      check('--accept', '--note', 'Reviewed rules', ...selectors);
    const before = batches();
    for (const selectors of [
      [],
      ['--source', added, '--topic', 'controls'],
      ['--source', added, '--topic', 'missing', '--owner', `${added}=missing`],
      [
        '--source',
        added,
        '--topic',
        'controls',
        '--owner',
        `${added}=controls`,
        '--media',
        'missing',
      ],
      ['--source', '../escape', '--topic', 'controls'],
      ['--source', added, '--source', added, '--topic', 'controls'],
      ['--source', added, '--topic', 'controls', '--owner', 'malformed'],
    ]) {
      await expect(accept(...selectors)).rejects.toThrow();
      expect(batches()).toBe(before);
    }
    for (const inheritedId of ['constructor', '__proto__']) {
      await expect(
        accept(
          '--source',
          added,
          '--topic',
          'controls',
          '--owner',
          `${added}=controls`,
          '--media',
          inheritedId
        )
      ).rejects.toThrow(`Unknown media: ${inheritedId}`);
      expect(batches()).toBe(before);
    }
    expect(
      await accept('--source', added, '--topic', 'controls', '--owner', `${added}=controls`)
    ).toContain('1 pending sources');
    expect(newestBatch().batch).toEqual({
      note: 'Reviewed rules',
      sources: {
        [added]: {
          reviewed: wikiSourceDigest(added, readFileSync(join(fixture, added))),
          replaced: null,
        },
      },
      topics: ['controls'],
      media: [],
      owners: { [added]: 'controls' },
    });
    expect(readFileSync(existingPath, 'utf8')).toBe(existing);
    expect(readFileSync(previousPath, 'utf8')).toBe(previous);
    expect(readWikiReviewLedger(fixture).accepted[second]).toBeUndefined();
    const afterOne = batches();
    await expect(check()).rejects.toThrow(/second-game-rule/u);
    expect(batches()).toBe(afterOne);
    await accept('--source', second, '--topic', 'controls', '--owner', `${second}=controls`);
    expect(await check()).toContain('source review passed');
    rmSync(join(fixture, added));
    const beforeDeletion = batches();
    await expect(accept('--source', added, '--topic', 'controls')).rejects.toThrow(
      /requires --owner/u
    );
    expect(batches()).toBe(beforeDeletion);
    await accept('--source', added, '--topic', 'controls', '--owner', `${added}=controls`);
    expect(newestBatch().batch.sources[added]).toEqual({
      reviewed: null,
      replaced: wikiSourceDigest(added, Buffer.from('export const changedRule = true;\n')),
    });
    expect(readWikiReviewLedger(fixture).accepted[added]).toBeUndefined();
    expect(await check()).toContain('source review passed');
    // Gameplay and published interfaces invalidate on addition, edit and deletion.
    for (const path of [
      'src/runtime/review-fixture.ts',
      'src/components/GameDocument.astro',
      'src/components/wiki/ReviewFixture.svelte',
      'src/pages/review-fixture.astro',
      'scripts/client-build.ts',
    ]) {
      const target = join(fixture, path);
      mkdirSync(dirname(target), { recursive: true });
      const originalSource = existsSync(target) ? readFileSync(target) : undefined;
      writeFileSync(target, '/* first reviewed source */\n');
      await expect(check()).rejects.toThrow(path);
      await accept('--source', path, '--topic', 'field-manual', '--owner', `${path}=field-manual`);
      writeFileSync(target, '/* second reviewed source */\n');
      await expect(check()).rejects.toThrow(path);
      await accept('--source', path, '--topic', 'field-manual', '--owner', `${path}=field-manual`);
      rmSync(target);
      await expect(check()).rejects.toThrow(path);
      await expect(accept('--source', path, '--topic', 'field-manual')).rejects.toThrow(
        /requires --owner/u
      );
      await accept('--source', path, '--topic', 'field-manual', '--owner', `${path}=field-manual`);
      if (originalSource !== undefined) {
        writeFileSync(target, originalSource);
        await accept(
          '--source',
          path,
          '--topic',
          'field-manual',
          '--owner',
          `${path}=field-manual`
        );
      }
      expect(await check()).toContain('source review passed');
    }
    // These maintenance surfaces remain visible but need no acceptance or ledger write.
    for (const path of [
      'src/diagnostics/review-fixture.ts',
      'src/release/review-fixture.ts',
      'src/styles/review-fixture.css',
      'src/components/ui/ReviewFixture.svelte',
      'src/entities/review-fixture.css',
      'config/app/astro.ts',
      'config/app/svelte.ts',
      'config/quality/prettier.json',
      'config/typescript/frontend.json',
      'config/typescript/tsconfig.json',
      'tsconfig.json',
    ]) {
      const target = join(fixture, path);
      mkdirSync(dirname(target), { recursive: true });
      const originalSource = existsSync(target) ? readFileSync(target) : undefined;
      const beforeAdvisory = batches();
      writeFileSync(target, '/* first maintenance edit */\n');
      expect(await check()).toContain('source review passed');
      expect(await check()).toContain(path);
      writeFileSync(target, '/* second maintenance edit */\n');
      expect(await check()).toContain(path);
      expect(batches()).toBe(beforeAdvisory);
      // A previously inventoried maintenance file can be removed without a note.
      const inventoried = wikiSourceDigest(path, readFileSync(target));
      const inventory = join(reviewDirectory, '20260101T000000001Z-inventory.json');
      writeFileSync(
        inventory,
        JSON.stringify({
          note: 'Inventoried maintenance file',
          sources: {
            [path]: {
              reviewed: inventoried,
              replaced: readWikiReviewLedger(fixture).latest.get(path) ?? null,
            },
          },
          topics: [],
          media: [],
          owners: {},
        })
      );
      const withInventory = batches();
      rmSync(target);
      expect(await check()).toContain('source review passed');
      expect(await check()).toContain(path);
      expect(batches()).toBe(withInventory);
      expect(readWikiReviewLedger(fixture).accepted[path]).toBe(inventoried);
      rmSync(inventory);
      if (originalSource !== undefined) {
        writeFileSync(target, originalSource);
      }
    }
    // A declared diagnostics or CSS source still controls documented behavior.
    for (const path of ['src/diagnostics/debugHudMetrics.ts', 'index.css']) {
      const target = join(fixture, path);
      const originalSource = readFileSync(target);
      writeFileSync(target, `${originalSource.toString()}\n/* changed documented behavior */\n`);
      await expect(check()).rejects.toThrow(path);
      writeFileSync(target, originalSource);
      expect(await check()).toContain('source review passed');
    }
    const mapped = 'src/input/keybindings.ts';
    writeFileSync(
      join(fixture, mapped),
      `${readFileSync(join(fixture, mapped), 'utf8')}\n// reviewed change\n`
    );
    const beforeMapped = batches();
    await expect(accept('--source', mapped, '--topic', 'field-manual')).rejects.toThrow(
      /missing affected --topic controls/u
    );
    expect(batches()).toBe(beforeMapped);
    await accept('--source', mapped, '--topic', 'controls');
    const image = 'public/wiki/media/movement.gif';
    writeFileSync(
      join(fixture, image),
      Buffer.concat([readFileSync(join(fixture, image)), Buffer.from('review')])
    );
    const beforeMedia = batches();
    await expect(accept('--source', image, '--topic', 'controls')).rejects.toThrow(
      /missing affected --media movement/u
    );
    expect(batches()).toBe(beforeMedia);
    await accept('--source', image, '--topic', 'controls', '--media', 'movement');
    expect(cliCheck()).toContain('source review passed');
    expect(readFileSync(existingPath, 'utf8')).toBe(existing);
    expect(readFileSync(previousPath, 'utf8')).toBe(previous);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
