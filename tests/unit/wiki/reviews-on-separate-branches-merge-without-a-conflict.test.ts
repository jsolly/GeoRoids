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
import { readWikiReviewLedger, WIKI_REVIEW_DIRECTORY } from '../../../scripts/wiki-review-ledger';
import { wikiSourceDigest } from '../../../scripts/wiki-source-digest';

const WIKI_PAGE = 'src/pages/wiki.astro';
const GAME_PAGE = 'src/pages/index.astro';
const CONCURRENT_WIKI_PAGE = /src\/pages\/wiki\.astro \(recorded by concurrent reviews\)/u;

/** A disposable checkout holding every reviewed source and one accepted batch. */
function createFixture(prefix: string) {
  const root = process.cwd();
  const reviewed = Object.keys(readWikiReviewLedger(root).accepted);
  if (!reviewed.length) {
    throw new Error('Wiki source review must exist before testing its batches');
  }
  const fixture = mkdtempSync(join(tmpdir(), prefix));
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
    if (existsSync(path)) {
      mkdirSync(dirname(join(fixture, path)), { recursive: true });
      cpSync(path, join(fixture, path));
    }
  }
  const directory = join(fixture, WIKI_REVIEW_DIRECTORY);
  mkdirSync(directory);
  writeFileSync(
    join(directory, '20260101T000000000Z-existing.json'),
    `${JSON.stringify(
      {
        note: 'Existing review',
        sources: Object.fromEntries(
          reviewed
            .filter((path) => existsSync(join(fixture, path)))
            .map((path) => [
              path,
              {
                reviewed: wikiSourceDigest(path, readFileSync(join(fixture, path))),
                replaced: null,
              },
            ])
        ),
        topics: [],
        media: [],
        owners: {},
      },
      null,
      2
    )}\n`
  );
  // The real CLI, as `npm run check:wiki` and `npm run wiki:review` run it.
  const wiki = (...args: string[]): string =>
    execFileSync(
      process.execPath,
      ['--import', 'tsx', join(fixture, 'scripts/wiki-check.ts'), ...args],
      { cwd: fixture, encoding: 'utf8', stdio: 'pipe' }
    );
  const review = (path: string, note: string): string =>
    wiki(
      '--accept',
      '--note',
      note,
      '--source',
      path,
      '--topic',
      'field-manual',
      '--owner',
      `${path}=field-manual`
    );
  const batches = (): string[] => readdirSync(directory).sort();
  return { fixture, directory, wiki, review, batches };
}

test('reviews recorded on two branches merge without a ledger conflict', () => {
  const { fixture, directory, wiki, review, batches } = createFixture('georoids-wiki-branches-');
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
  );
  const git = (...args: string[]): string =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: fixture, env: environment, encoding: 'utf8', stdio: 'pipe' }
    );
  const commit = (message: string): void => {
    git('add', '-A');
    git('commit', '-qm', message);
  };
  const edit = (path: string, marker: string): void => {
    writeFileSync(join(fixture, path), `${original[path]}\n<!-- ${marker} -->\n`);
  };
  const original: Record<string, string> = {
    [WIKI_PAGE]: readFileSync(join(fixture, WIKI_PAGE), 'utf8'),
    [GAME_PAGE]: readFileSync(join(fixture, GAME_PAGE), 'utf8'),
  };
  try {
    writeFileSync(join(fixture, '.gitignore'), 'node_modules\n');
    git('init', '-q', '-b', 'main');
    commit('fixture');
    expect(wiki()).toContain('source review passed');

    // Each branch changes a different source and records its own review.
    git('checkout', '-q', '-b', 'wiki-page');
    edit(WIKI_PAGE, 'wiki branch');
    expect(() => wiki()).toThrow(WIKI_PAGE);
    review(WIKI_PAGE, 'Reviewed the wiki page entrypoint');
    commit('wiki page');
    git('checkout', '-q', 'main');
    git('checkout', '-q', '-b', 'game-page');
    edit(GAME_PAGE, 'game branch');
    review(GAME_PAGE, 'Reviewed the game page entrypoint');
    commit('game page');
    const [gameBatch] = batches().filter((name) => !name.includes('existing'));

    // Git combines the two batch files with no conflict and no merge tool.
    git('checkout', '-q', 'wiki-page');
    const [wikiBatch] = batches().filter((name) => !name.includes('existing'));
    git('merge', '-q', '--no-edit', 'game-page');
    expect(git('status', '--porcelain')).toBe('');
    expect(batches()).toEqual(['20260101T000000000Z-existing.json', wikiBatch, gameBatch].sort());
    expect(wiki()).toContain('source review passed');

    // Both branches review the same source; the merge keeps one side's bytes.
    git('checkout', '-q', '-b', 'first-review');
    edit(WIKI_PAGE, 'first review');
    review(WIKI_PAGE, 'Reviewed the first wiki page change');
    commit('first review');
    git('checkout', '-q', 'wiki-page');
    git('checkout', '-q', '-b', 'second-review');
    edit(WIKI_PAGE, 'second review');
    review(WIKI_PAGE, 'Reviewed the second wiki page change');
    commit('second review');
    const second = readFileSync(join(fixture, WIKI_PAGE));
    git('merge', '-q', '--no-edit', '-X', 'ours', 'first-review');
    expect(git('status', '--porcelain')).toBe('');
    // The merged bytes are exactly what the newest review saw, so only the
    // concurrent-review rule stops the first review's change going unreviewed.
    expect(readFileSync(join(fixture, WIKI_PAGE))).toEqual(second);
    const merged = readWikiReviewLedger(fixture);
    expect(merged.accepted[WIKI_PAGE]).toBe(wikiSourceDigest(WIKI_PAGE, second));
    expect(() => wiki()).toThrow(CONCURRENT_WIKI_PAGE);
    expect(review(WIKI_PAGE, 'Reviewed the merged wiki page')).toContain('0 pending sources');
    const resolution = JSON.parse(readFileSync(join(directory, batches().at(-1) ?? ''), 'utf8'));
    expect(resolution.sources[WIKI_PAGE]).toEqual({
      reviewed: wikiSourceDigest(WIKI_PAGE, second),
      replaced: wikiSourceDigest(WIKI_PAGE, second),
    });
    expect(wiki()).toContain('source review passed');
    commit('merged review');

    // Two reviews of identical bytes agree, so their merge needs nothing more.
    for (const branch of ['same-left', 'same-right']) {
      git('checkout', '-q', 'second-review');
      git('checkout', '-q', '-b', branch);
      edit(GAME_PAGE, 'same change');
      review(GAME_PAGE, `Reviewed the game page on ${branch}`);
      commit(branch);
    }
    git('merge', '-q', '--no-edit', 'same-left');
    expect(git('status', '--porcelain')).toBe('');
    expect(wiki()).toContain('source review passed');
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('a malformed review batch fails the check and blocks new reviews', () => {
  const { fixture, directory, wiki, review, batches } = createFixture('georoids-wiki-malformed-');
  const digest = wikiSourceDigest(WIKI_PAGE, readFileSync(join(fixture, WIKI_PAGE)));
  const valid = {
    note: 'Reviewed the wiki page entrypoint',
    sources: { [WIKI_PAGE]: { reviewed: digest, replaced: digest } },
    topics: ['field-manual'],
    media: [],
    owners: { [WIKI_PAGE]: 'field-manual' },
  };
  try {
    expect(wiki()).toContain('source review passed');
    // Finder and editor litter is not a batch.
    writeFileSync(join(directory, '.DS_Store'), 'not json');
    expect(wiki()).toContain('source review passed');
    const cases: [string, string, RegExp][] = [
      ['20261204T120000000Z-broken.json', '{', /Invalid Wiki review batch JSON/u],
      [
        '20261204T120000000Z-extra.json',
        JSON.stringify({ ...valid, reviewer: 'someone' }),
        /must have exactly the fields/u,
      ],
      [
        '20261204T120000000Z-missing.json',
        JSON.stringify({ ...valid, owners: undefined }),
        /must have exactly the fields/u,
      ],
      [
        '20261204T120000000Z-digest.json',
        JSON.stringify({
          ...valid,
          sources: { [WIKI_PAGE]: { reviewed: 'sha256:abc', replaced: null } },
        }),
        /invalid record for src\/pages\/wiki\.astro/u,
      ],
      [
        '20261204T120000000Z-record.json',
        JSON.stringify({ ...valid, sources: { [WIKI_PAGE]: { reviewed: digest } } }),
        /invalid record for src\/pages\/wiki\.astro/u,
      ],
      [
        '20261204T120000000Z-owner.json',
        JSON.stringify({ ...valid, owners: { 'src/pages/index.astro': 'field-manual' } }),
        /owners must map recorded sources to recorded topics/u,
      ],
      [
        '20261204T120000000Z-unsorted.json',
        JSON.stringify({ ...valid, topics: ['scout', 'field-manual'] }),
        /topics and media must be sorted/u,
      ],
      ['review.json', JSON.stringify(valid), /Invalid Wiki review batch name/u],
      ['20261304T120000000Z-month.json', JSON.stringify(valid), /Invalid Wiki review batch name/u],
    ];
    // A changed source gives each refused review something it could have recorded.
    writeFileSync(join(fixture, WIKI_PAGE), `${readFileSync(join(fixture, WIKI_PAGE), 'utf8')} `);
    for (const [name, content, message] of cases) {
      const before = batches();
      writeFileSync(join(directory, name), content);
      expect(() => wiki(), name).toThrow(message);
      expect(() => wiki(), name).toThrow(name);
      expect(() => review(WIKI_PAGE, 'Reviewed beside a malformed batch'), name).toThrow(message);
      expect(batches()).toEqual([...before, name].sort());
      rmSync(join(directory, name));
    }
    mkdirSync(join(directory, '20261204T120000000Z-folder.json'));
    expect(() => wiki()).toThrow(/Invalid Wiki review batch name/u);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
