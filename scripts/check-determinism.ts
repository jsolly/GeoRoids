import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Game rules run the same way on every run of the same seed and inputs: they draw from the
// world's seeded RNGService, name entities from WorldIds or their manager's counter, and read time
// through gameEngine.getServerTime(). This check fails when the rule directories reach for a
// hidden source instead. A read that only feeds a metric, a log or debug output is allowed by
// name below, counted, with its reason, so a new read in an allowed file still fails.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RULE_DIRECTORIES = ['server/core', 'server/world', 'shared'];

type HiddenSource = 'Math.random' | 'Date.now' | 'performance.now' | 'new Date(' | 'randomUUID';

interface Allowance {
  readonly file: string;
  readonly source: HiddenSource;
  readonly uses: number;
  readonly reason: string;
}

const ALLOWED: readonly Allowance[] = [
  {
    file: 'server/core/ServerClock.ts',
    source: 'Date.now',
    uses: 1,
    reason: 'the realtime clock itself; game rules read it through getServerTime()',
  },
  {
    file: 'server/core/ServerClock.ts',
    source: 'performance.now',
    uses: 1,
    reason: 'the realtime clock itself; game rules read it through getServerTime()',
  },
  {
    file: 'server/core/GameEngine.ts',
    source: 'performance.now',
    uses: 2,
    reason: 'metric: tick duration',
  },
  {
    file: 'server/core/GameEngine.ts',
    source: 'Date.now',
    uses: 1,
    reason: 'log: player_respawned observedAt',
  },
  {
    file: 'server/core/ShipDamage.ts',
    source: 'Date.now',
    uses: 1,
    reason: 'log: damage state observedAt',
  },
  {
    file: 'server/world/InlineWorldPersistence.ts',
    source: 'performance.now',
    uses: 2,
    reason: 'metric: commit duration',
  },
  {
    file: 'server/world/worldStoreWorker.ts',
    source: 'performance.now',
    uses: 2,
    reason: 'metric: commit duration',
  },
  {
    file: 'server/world/WorkerWorldPersistence.ts',
    source: 'performance.now',
    uses: 2,
    reason: 'metric: how long a batch has waited on the disk writer, for its stall report',
  },
  {
    file: 'server/world/worldPersistence.ts',
    source: 'Date.now',
    uses: 1,
    reason: 'metric: last commit time on /health',
  },
  {
    file: 'server/world/worldVolume.ts',
    source: 'Date.now',
    uses: 1,
    reason: 'metric: volume sample time on /health',
  },
  {
    file: 'shared/snapshotProtocol.ts',
    source: 'performance.now',
    uses: 5,
    reason: 'metric: snapshot parse and decode timings',
  },
];

function ruleFiles(directory: string): string[] {
  return readdirSync(join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return ruleFiles(path);
    }
    return /\.m?ts$/u.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

/** The trailing name of `expression`: `Math` for `Math` and `globalThis.Math`. */
function trailingName(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) {
    return expression.text;
  }
  return ts.isPropertyAccessExpression(expression) ? expression.name.text : undefined;
}

function hiddenSource(node: ts.Node): HiddenSource | undefined {
  if (ts.isPropertyAccessExpression(node)) {
    const owner = trailingName(node.expression);
    const name = node.name.text;
    if (owner === 'Math' && name === 'random') {
      return 'Math.random';
    }
    if (owner === 'Date' && name === 'now') {
      return 'Date.now';
    }
    if (owner === 'performance' && name === 'now') {
      return 'performance.now';
    }
  }
  if (ts.isNewExpression(node) && trailingName(node.expression) === 'Date') {
    return 'new Date(';
  }
  if (
    ts.isIdentifier(node) &&
    node.text === 'randomUUID' &&
    !ts.isImportSpecifier(node.parent) &&
    !(ts.isPropertyAccessExpression(node.parent) && node.parent.name !== node)
  ) {
    return 'randomUUID';
  }
  return undefined;
}

interface Use {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly source: HiddenSource;
}

function usesIn(file: string): Use[] {
  const text = readFileSync(join(ROOT, file), 'utf8');
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const uses: Use[] = [];
  const visit = (node: ts.Node): void => {
    const source = hiddenSource(node);
    if (source !== undefined) {
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
      uses.push({ file, line: line + 1, column: character + 1, source });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return uses;
}

const uses = RULE_DIRECTORIES.flatMap(ruleFiles)
  .map((path) => path.split(sep).join('/'))
  .sort()
  .flatMap(usesIn);
const problems: string[] = [];
const counts = new Map<string, Use[]>();
for (const use of uses) {
  const key = `${use.file}\u0000${use.source}`;
  counts.set(key, [...(counts.get(key) ?? []), use]);
}
for (const [key, found] of counts) {
  const [file, source] = key.split('\u0000');
  const allowance = ALLOWED.find((entry) => entry.file === file && entry.source === source);
  if (allowance === undefined || found.length > allowance.uses) {
    const extra = allowance === undefined ? found : found.slice(allowance.uses);
    for (const use of extra) {
      problems.push(
        `${use.file}:${use.line}:${use.column} calls ${use.source}${
          allowance === undefined ? '' : ` (the allow-list grants ${allowance.uses})`
        }`
      );
    }
  }
}
for (const allowance of ALLOWED) {
  const found = counts.get(`${allowance.file}\u0000${allowance.source}`)?.length ?? 0;
  if (found < allowance.uses) {
    problems.push(
      `${allowance.file}: the allow-list grants ${allowance.uses} ${allowance.source} but the file has ${found}; lower or remove the entry`
    );
  }
}

if (problems.length > 0) {
  process.stderr.write(
    [
      '✗ check:determinism: game rules must not read a hidden random source or the wall clock.',
      ...problems.map((problem) => `  ${problem}`),
      `Fix: in ${RULE_DIRECTORIES.join(', ')}, draw from the world's seeded RNGService, name`,
      "entities from WorldIds or the manager's own counter, and read time through",
      'gameEngine.getServerTime(). A read that only feeds a metric, a log or debug output belongs',
      `in the allow-list in ${relative(ROOT, fileURLToPath(import.meta.url))}, with its reason.`,
      '',
    ].join('\n')
  );
  process.exit(1);
}
process.stdout.write(
  `✓ check:determinism: ${RULE_DIRECTORIES.join(', ')} read no hidden random source or wall clock (${ALLOWED.length} allowed reads for metrics, logs and the realtime clock).\n`
);
