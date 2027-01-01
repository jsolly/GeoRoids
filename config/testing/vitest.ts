import { statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

interface SuiteConfig {
  readonly include: string[];
  /** The CPUs one file keeps busy. */
  readonly cpusPerFile: number;
}

/**
 * Each `TEST_SUITE` the scripts in package.json select; with none set, `npm test` runs them all.
 * `e2e` (after `npm run build`) drives the built client, served by the real game server, through
 * Chromium. `server` connects pilots to a real game server over its WebSocket and needs no build.
 * Every file runs its own game server, and a browser file also a Chromium that draws on the CPU, so
 * files beyond the machine's CPUs only slow each other down: four browser files on CI's four CPUs
 * took single scenarios past their 60 s limit.
 */
const SUITES = {
  e2e: { include: ['tests/game/**/*.test.ts', 'tests/wiki/**/*.test.ts'], cpusPerFile: 2 },
  server: { include: ['tests/server/**/*.test.ts'], cpusPerFile: 1 },
} satisfies Record<string, SuiteConfig>;

type Suite = keyof typeof SUITES;

const MOST_FILES_AT_ONCE = 4;

const isSuite = (name: string): name is Suite => Object.hasOwn(SUITES, name);

function selectSuite(): SuiteConfig {
  const name = process.env['TEST_SUITE'];
  if (name === undefined) {
    const suites = Object.values(SUITES);
    return {
      include: suites.flatMap((entry) => entry.include),
      cpusPerFile: Math.max(...suites.map((entry) => entry.cpusPerFile)),
    };
  }
  if (!isSuite(name)) {
    throw new Error(
      `Unknown TEST_SUITE "${name}"; expected one of ${Object.keys(SUITES).join(', ')}.`
    );
  }
  return SUITES[name];
}

const { include, cpusPerFile } = selectSuite();
const maxWorkers = Math.max(
  1,
  Math.min(MOST_FILES_AT_ONCE, Math.floor(availableParallelism() / cpusPerFile))
);

/**
 * Deals the files out to `--shard` machines so each has about as much to play. Vitest splits them
 * by a hash of their names, which put the two longest browser files on one machine and next to
 * nothing on another. A longer file takes longer to play, so the largest goes out first, each file
 * to the machine with the least so far, and every machine reckons the same shares.
 */
class EvenShares extends BaseSequencer {
  override shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shard } = this.ctx.config;
    if (!shard) {
      throw new Error('Vitest asked for a share of the test files with no --shard set.');
    }
    const shares = Array.from({ length: shard.count }, () => ({
      size: 0,
      files: [] as TestSpecification[],
    }));
    const largestFirst = files
      .map((file) => ({ file, size: statSync(file.moduleId).size }))
      .sort((a, b) => b.size - a.size || (a.file.moduleId < b.file.moduleId ? -1 : 1));
    for (const { file, size } of largestFirst) {
      const least = shares.reduce((low, share) => (share.size < low.size ? share : low));
      least.files.push(file);
      least.size += size;
    }
    return Promise.resolve(shares[shard.index - 1]?.files ?? []);
  }
}

export default defineConfig({
  root: repositoryRoot,
  test: {
    root: repositoryRoot,
    include,
    // The game server keeps one engine per process, so every file gets its own fork.
    pool: 'forks',
    isolate: true,
    maxWorkers,
    sequence: { hooks: 'list', sequencer: EvenShares },
    testTimeout: 240_000,
    hookTimeout: 60_000,
    env: { ASTRO_TELEMETRY_DISABLED: '1', NODE_ENV: 'test' },
  },
});
