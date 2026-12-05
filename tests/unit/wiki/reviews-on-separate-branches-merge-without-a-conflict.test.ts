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
const EXISTING = '20260101T000000000Z-existing.json';
const CONCURRENT_WIKI_PAGE = /src\/pages\/wiki\.astro \(recorded by concurrent reviews\)/u;

/** A disposable checkout holding every reviewed source and one accepted batch, with real Git. */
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
    join(directory, EXISTING),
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
                replaces: [],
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
  const newestBatch = (): string => batches().at(-1) ?? '';
  // Git reads none of this machine's global or system settings, so a developer's
  // merge.ff=only or signing setup cannot change what the merges below do.
  const environment = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  };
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
  const original: Record<string, string> = {
    [WIKI_PAGE]: readFileSync(join(fixture, WIKI_PAGE), 'utf8'),
    [GAME_PAGE]: readFileSync(join(fixture, GAME_PAGE), 'utf8'),
  };
  const edit = (path: string, marker: string): void => {
    writeFileSync(join(fixture, path), `${original[path]}\n<!-- ${marker} -->\n`);
  };
  const initialize = (): void => {
    writeFileSync(join(fixture, '.gitignore'), 'node_modules\n');
    git('init', '-q', '-b', 'main');
    commit('fixture');
  };
  return {
    fixture,
    directory,
    wiki,
    review,
    batches,
    newestBatch,
    git,
    commit,
    edit,
    initialize,
  };
}

test('reviews recorded on two branches merge without a ledger conflict', () => {
  const { fixture, directory, wiki, review, batches, newestBatch, git, commit, edit, initialize } =
    createFixture('georoids-wiki-branches-');
  try {
    initialize();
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
    const firstReview = newestBatch();
    git('checkout', '-q', 'wiki-page');
    git('checkout', '-q', '-b', 'second-review');
    edit(WIKI_PAGE, 'second review');
    review(WIKI_PAGE, 'Reviewed the second wiki page change');
    commit('second review');
    const secondReview = newestBatch();
    const second = readFileSync(join(fixture, WIKI_PAGE));
    git('merge', '-q', '--no-edit', '-X', 'ours', 'first-review');
    expect(git('status', '--porcelain')).toBe('');
    // The merged bytes are exactly what the second review saw, but neither review
    // saw the other, so neither covers the first review's change.
    expect(readFileSync(join(fixture, WIKI_PAGE))).toEqual(second);
    const merged = readWikiReviewLedger(fixture);
    const bothReviews = [firstReview, secondReview].sort();
    expect(merged.heads.get(WIKI_PAGE)).toEqual(bothReviews);
    expect(merged.accepted[WIKI_PAGE]).toBeUndefined();
    expect(() => wiki()).toThrow(CONCURRENT_WIKI_PAGE);
    expect(review(WIKI_PAGE, 'Reviewed the merged wiki page')).toContain('0 pending sources');
    const resolution = JSON.parse(readFileSync(join(directory, newestBatch()), 'utf8'));
    expect(resolution.sources[WIKI_PAGE]).toEqual({
      reviewed: wikiSourceDigest(WIKI_PAGE, second),
      replaces: bothReviews,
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

test('a source reviewed on main and twice on a branch needs a new review after the merge', () => {
  const { fixture, wiki, review, newestBatch, git, commit, edit, initialize } = createFixture(
    'georoids-wiki-rereviewed-'
  );
  try {
    initialize();
    git('branch', 'feature');
    edit(WIKI_PAGE, 'main change');
    review(WIKI_PAGE, 'Reviewed the main change');
    commit('main change');
    const mainReview = newestBatch();
    // Review feedback changes the page again, so the branch records a second review
    // that replaces only its own first one.
    git('checkout', '-q', 'feature');
    edit(WIKI_PAGE, 'feature draft');
    review(WIKI_PAGE, 'Reviewed the feature draft');
    commit('feature draft');
    edit(WIKI_PAGE, 'feature final');
    review(WIKI_PAGE, 'Reviewed the feature after feedback');
    commit('feature final');
    const featureReview = newestBatch();
    const featureBytes = readFileSync(join(fixture, WIKI_PAGE));
    // Resolving the conflict with the feature's bytes drops main's reviewed change.
    git('checkout', '-q', 'main');
    git('merge', '-q', '--no-edit', '-X', 'theirs', 'feature');
    expect(git('status', '--porcelain')).toBe('');
    expect(readFileSync(join(fixture, WIKI_PAGE))).toEqual(featureBytes);
    expect(readWikiReviewLedger(fixture).heads.get(WIKI_PAGE)).toEqual(
      [mainReview, featureReview].sort()
    );
    expect(() => wiki()).toThrow(CONCURRENT_WIKI_PAGE);
    review(WIKI_PAGE, 'Reviewed the merged wiki page');
    expect(wiki()).toContain('source review passed');
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('a review after a batch stamped ahead of this clock sorts after it and replaces it', () => {
  const { fixture, directory, wiki, review, newestBatch, edit } =
    createFixture('georoids-wiki-clock-');
  const current = (): string => wikiSourceDigest(WIKI_PAGE, readFileSync(join(fixture, WIKI_PAGE)));
  try {
    // Another machine recorded this review while its clock ran decades ahead.
    const ahead = '20990101T000000000Z-ahead.json';
    edit(WIKI_PAGE, 'reviewed ahead');
    writeFileSync(
      join(directory, ahead),
      JSON.stringify({
        note: 'Reviewed on a machine whose clock ran ahead',
        sources: { [WIKI_PAGE]: { reviewed: current(), replaces: [EXISTING] } },
        topics: ['field-manual'],
        media: [],
        owners: { [WIKI_PAGE]: 'field-manual' },
      })
    );
    expect(wiki()).toContain('source review passed');
    edit(WIKI_PAGE, 'reviewed now');
    review(WIKI_PAGE, 'Reviewed after the clock skew');
    expect(newestBatch()).toMatch(/^20990101T000000001Z-[a-f0-9]{10}\.json$/u);
    expect(
      JSON.parse(readFileSync(join(directory, newestBatch()), 'utf8')).sources[WIKI_PAGE]
    ).toEqual({ reviewed: current(), replaces: [ahead] });
    expect(readWikiReviewLedger(fixture).accepted[WIKI_PAGE]).toBe(current());
    expect(wiki()).toContain('source review passed');
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('branches that add or delete the same source disagree until one review replaces both', () => {
  const root = mkdtempSync(join(tmpdir(), 'georoids-wiki-heads-'));
  const directory = join(root, WIKI_REVIEW_DIRECTORY);
  const added = 'src/game/added-rule.ts';
  const agreed = 'src/game/agreed-rule.ts';
  const digest = (path: string, bytes: string): string =>
    wikiSourceDigest(path, Buffer.from(bytes));
  // The batch files two branches' wiki:review runs would write.
  const write = (
    name: string,
    sources: Record<string, { reviewed: string | null; replaces: string[] }>
  ): string => {
    writeFileSync(
      join(directory, name),
      JSON.stringify({ note: `Review ${name}`, sources, topics: [], media: [], owners: {} })
    );
    return name;
  };
  try {
    mkdirSync(directory, { recursive: true });
    const left = write('20260102T000000000Z-left.json', {
      [added]: { reviewed: digest(added, 'left'), replaces: [] },
      [agreed]: { reviewed: digest(agreed, 'same'), replaces: [] },
    });
    const right = write('20260102T000000000Z-right.json', {
      [added]: { reviewed: digest(added, 'right'), replaces: [] },
      [agreed]: { reviewed: digest(agreed, 'same'), replaces: [] },
    });
    let ledger = readWikiReviewLedger(root);
    expect(ledger.failures).toEqual([]);
    expect([...ledger.concurrent]).toEqual([added]);
    expect(ledger.accepted[added]).toBeUndefined();
    // Two reviews of the same bytes agree, so the added source needs nothing more.
    expect(ledger.accepted[agreed]).toBe(digest(agreed, 'same'));
    expect(ledger.heads.get(agreed)).toEqual([left, right]);
    const merged = write('20260103T000000000Z-merged.json', {
      [added]: { reviewed: digest(added, 'merged'), replaces: [left, right] },
    });
    ledger = readWikiReviewLedger(root);
    expect(ledger.concurrent.size).toBe(0);
    expect(ledger.accepted[added]).toBe(digest(added, 'merged'));
    // One branch deletes the source while the other edits it.
    const deleted = write('20260104T000000000Z-deleted.json', {
      [added]: { reviewed: null, replaces: [merged] },
    });
    const edited = write('20260104T000000000Z-edited.json', {
      [added]: { reviewed: digest(added, 'edited'), replaces: [merged] },
    });
    ledger = readWikiReviewLedger(root);
    expect([...ledger.concurrent]).toEqual([added]);
    expect(ledger.heads.get(added)).toEqual([deleted, edited]);
    write('20260105T000000000Z-removed.json', {
      [added]: { reviewed: null, replaces: [deleted, edited] },
    });
    ledger = readWikiReviewLedger(root);
    expect(ledger.concurrent.size).toBe(0);
    expect(ledger.accepted[added]).toBeUndefined();
    expect(ledger.failures).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a malformed review batch fails the check and blocks new reviews', () => {
  const { fixture, directory, wiki, review, batches } = createFixture('georoids-wiki-malformed-');
  const digest = wikiSourceDigest(WIKI_PAGE, readFileSync(join(fixture, WIKI_PAGE)));
  const valid = {
    note: 'Reviewed the wiki page entrypoint',
    sources: { [WIKI_PAGE]: { reviewed: digest, replaces: [EXISTING] } },
    topics: ['field-manual'],
    media: [],
    owners: { [WIKI_PAGE]: 'field-manual' },
  };
  try {
    expect(wiki()).toContain('source review passed');
    // Finder and editor litter is not a batch.
    writeFileSync(join(directory, '.DS_Store'), 'not json');
    expect(wiki()).toContain('source review passed');
    // Valid companion batches a case names: one recording only another source, and
    // one of the same source that sorts after the case.
    const GAME_BATCH = '20260601T000000000Z-game.json';
    const gameBatch = JSON.stringify({
      note: 'Reviewed the game page entrypoint',
      sources: {
        [GAME_PAGE]: {
          reviewed: wikiSourceDigest(GAME_PAGE, readFileSync(join(fixture, GAME_PAGE))),
          replaces: [EXISTING],
        },
      },
      topics: ['field-manual'],
      media: [],
      owners: { [GAME_PAGE]: 'field-manual' },
    });
    const LATER_BATCH = '20261205T120000000Z-later.json';
    const cases: [string, string, RegExp, Record<string, string>?, RegExp?][] = [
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
          sources: { [WIKI_PAGE]: { reviewed: 'sha256:abc', replaces: [] } },
        }),
        /invalid record for src\/pages\/wiki\.astro/u,
      ],
      [
        '20261204T120000000Z-digest-link.json',
        JSON.stringify({
          ...valid,
          sources: { [WIKI_PAGE]: { reviewed: digest, replaced: digest } },
        }),
        /invalid record for src\/pages\/wiki\.astro/u,
      ],
      [
        '20261204T120000000Z-link.json',
        JSON.stringify({
          ...valid,
          sources: { [WIKI_PAGE]: { reviewed: digest, replaces: ['existing.json'] } },
        }),
        /invalid record for src\/pages\/wiki\.astro/u,
      ],
      [
        '20261204T120000000Z-dangling.json',
        JSON.stringify({
          ...valid,
          sources: {
            [WIKI_PAGE]: { reviewed: digest, replaces: ['20250101T000000000Z-missing.json'] },
          },
        }),
        /replaces 20250101T000000000Z-missing\.json, which is missing from docs\/wiki-source-review; a revert or cherry-pick must keep every batch file/u,
        {},
        // A missing batch is reported as missing, not also as a review this source never had.
        /which is not an earlier review/u,
      ],
      [
        '20261204T120000000Z-unsorted-replaces.json',
        JSON.stringify({
          ...valid,
          sources: { [WIKI_PAGE]: { reviewed: digest, replaces: [GAME_BATCH, EXISTING] } },
        }),
        /invalid record for src\/pages\/wiki\.astro/u,
        { [GAME_BATCH]: gameBatch },
      ],
      [
        '20261204T120000000Z-duplicate.json',
        JSON.stringify({
          ...valid,
          sources: { [WIKI_PAGE]: { reviewed: digest, replaces: [EXISTING, EXISTING] } },
        }),
        /invalid record for src\/pages\/wiki\.astro/u,
      ],
      [
        // An earlier batch that recorded only another source.
        '20261204T120000000Z-other-source.json',
        JSON.stringify({
          ...valid,
          sources: { [WIKI_PAGE]: { reviewed: digest, replaces: [GAME_BATCH] } },
        }),
        /replaces 20260601T000000000Z-game\.json, which is not an earlier review of src\/pages\/wiki\.astro/u,
        { [GAME_BATCH]: gameBatch },
      ],
      [
        '20261204T120000000Z-self.json',
        JSON.stringify({
          ...valid,
          sources: {
            [WIKI_PAGE]: { reviewed: digest, replaces: ['20261204T120000000Z-self.json'] },
          },
        }),
        /replaces 20261204T120000000Z-self\.json, which is not an earlier review of src\/pages\/wiki\.astro/u,
      ],
      [
        // A batch of the same source that sorts after the one naming it.
        '20261204T120000000Z-later.json',
        JSON.stringify({
          ...valid,
          sources: { [WIKI_PAGE]: { reviewed: digest, replaces: [LATER_BATCH] } },
        }),
        /replaces 20261205T120000000Z-later\.json, which is not an earlier review of src\/pages\/wiki\.astro/u,
        { [LATER_BATCH]: JSON.stringify(valid) },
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
    const failureOf = (label: string, command: () => string): string => {
      try {
        command();
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      throw new Error(`${label}: expected the command to fail`);
    };
    for (const [name, content, message, companions = {}, unexpected] of cases) {
      const before = batches();
      for (const [companion, companionContent] of Object.entries(companions)) {
        writeFileSync(join(directory, companion), companionContent);
      }
      writeFileSync(join(directory, name), content);
      const checked = failureOf(`${name} check:wiki`, () => wiki());
      const reviewed = failureOf(`${name} wiki:review`, () =>
        review(WIKI_PAGE, 'Reviewed beside a malformed batch')
      );
      expect(checked, name).toMatch(message);
      expect(checked, name).toContain(name);
      expect(reviewed, name).toMatch(message);
      if (unexpected) {
        expect(checked, name).not.toMatch(unexpected);
        expect(reviewed, name).not.toMatch(unexpected);
      }
      expect(batches()).toEqual([...before, name, ...Object.keys(companions)].sort());
      for (const written of [name, ...Object.keys(companions)]) {
        rmSync(join(directory, written));
      }
    }
    mkdirSync(join(directory, '20261204T120000000Z-folder.json'));
    expect(() => wiki()).toThrow(/Invalid Wiki review batch name/u);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
