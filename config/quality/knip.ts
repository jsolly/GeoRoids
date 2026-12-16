import type { KnipConfig } from 'knip';

const config = {
  $schema: '../../node_modules/knip/schema.json',
  // These files are invoked by Railway/Vite/Vitest or by shell scripts, so package.json alone cannot describe every entrypoint.
  entry: [
    'server.ts',
    'server/world/worldStoreWorker.ts',
    'server/debugReports/worker.ts',
    '.railway/**/*.ts',
    'scripts/**/*.ts',
    'scripts/**/*.mts',
    'scripts/verify-retained-assets.mjs',
    // Shell scripts and documented manual commands run these directly.
    'scripts/runner-receipt.mjs',
    'scripts/test-ports.mjs',
    'scripts/benchmark-build-receipt.mjs',
    'scripts/server-release-inputs.mjs',
    'benchmarks/atlas-resync.ts',
    'benchmarks/compare-atlas-resync.ts',
    'src/pages/**/*.astro',
    'benchmarks/client.html',
    'benchmarks/protocol-experiment.ts',
    'benchmarks/realtime-server.ts',
    'benchmarks/sample.ts',
    'benchmarks/realtime-client.ts',
    'benchmarks/load.ts',
    'benchmarks/loaded-battle.ts',
    'tests/**/*.test.ts',
  ],
  project: [
    'benchmarks/**/*.ts',
    'src/**/*.{ts,tsx,svelte,astro,css}',
    'server/**/*.ts',
    'shared/**/*.ts',
    'shared-types.ts',
    'setup/**/*.ts',
    '.railway/**/*.ts',
    'scripts/**/*.{ts,mts,mjs}',
    'tests/**/*.ts',
    'config/app/**/*.ts',
    'config/testing/**/*.ts',
  ],
  // These dependencies are executed by shell scripts, CI, or deployment
  // tooling; Knip cannot infer those non-TypeScript consumers.
  // afconvert is the macOS system encoder used by sounds:generate; uvx comes with mise.lock's uv.
  ignoreBinaries: ['afconvert', 'uvx'],
  // scripts/check-unused-typescript.ts runs ts-prune from node_modules/.bin.
  ignoreDependencies: [
    'concurrently',
    'markdownlint-cli2',
    'jsonc-parser',
    'shadcn-svelte',
    'ts-prune',
  ],
  astro: { config: ['config/app/astro.ts'] },
  svelte: { entry: ['config/app/svelte.ts', 'vite.config.{js,mjs,ts,cjs,mts,cts}'] },
  vitest: { config: ['config/testing/vitest.ts'] },
  biome: { config: ['config/quality/biome.settings.jsonc'] },
  prettier: { config: ['config/quality/prettier.json'] },
} satisfies KnipConfig;

export default config;
