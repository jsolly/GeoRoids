import { availableParallelism } from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

interface SuiteConfig {
  readonly include: string[];
  /** The most files the suite runs at once on a machine with CPUs to spare. */
  readonly maxWorkers: number;
}

/**
 * Each `TEST_SUITE` the scripts in package.json select; with none set, `npm test` runs them all.
 * `e2e` (after `npm run build`) drives the built client, served by the real game server, through
 * Chromium. `server` connects pilots to a real game server over its WebSocket and needs no build.
 * Every file runs its own game server, so a worker beyond the machine's CPUs only slows every file
 * down: `selectSuite` caps each suite at the CPUs it may use.
 */
const SUITES = {
  e2e: { include: ['tests/game/**/*.test.ts', 'tests/wiki/**/*.test.ts'], maxWorkers: 4 },
  server: { include: ['tests/server/**/*.test.ts'], maxWorkers: 4 },
} satisfies Record<string, SuiteConfig>;

type Suite = keyof typeof SUITES;

const isSuite = (name: string): name is Suite => Object.hasOwn(SUITES, name);

function selectSuite(cpus: number): SuiteConfig {
  const name = process.env['TEST_SUITE'];
  if (name === undefined) {
    const suites = Object.values(SUITES);
    return {
      include: suites.flatMap((entry) => entry.include),
      maxWorkers: Math.min(Math.max(...suites.map((entry) => entry.maxWorkers)), cpus),
    };
  }
  if (!isSuite(name)) {
    throw new Error(
      `Unknown TEST_SUITE "${name}"; expected one of ${Object.keys(SUITES).join(', ')}.`
    );
  }
  const suite = SUITES[name];
  return { ...suite, maxWorkers: Math.min(suite.maxWorkers, cpus) };
}

const { include, maxWorkers } = selectSuite(availableParallelism());

export default defineConfig({
  root: repositoryRoot,
  test: {
    root: repositoryRoot,
    include,
    // The game server keeps one engine per process, so every file gets its own fork.
    pool: 'forks',
    isolate: true,
    maxWorkers,
    sequence: { hooks: 'list' },
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: { ASTRO_TELEMETRY_DISABLED: '1', NODE_ENV: 'test' },
  },
});
