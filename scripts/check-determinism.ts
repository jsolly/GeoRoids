import { readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Game rules run the same way on every run of the same seed and inputs: they draw from the
// world's seeded RNGService, name entities from WorldIds or their manager's counter, read time
// through gameEngine.getServerTime(), and move only when the loop steps them. This check fails when
// the rule directories reach for a hidden source instead. It asks the TypeScript checker what each
// call, construction and property read resolves to, so an alias (`const { random } = Math`,
// `const D = Date`, `import { performance as p }`), a bracket read (`Math['random']`) or a call
// without `new` (`Date()`) is the same source as its plain spelling. A read that only feeds a
// metric, a log or debug output, and a timer only the realtime loop, the disk writer or a shutdown
// runs, is allowed by name below, counted, with its reason, so a new read in an allowed file still
// fails.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RULE_DIRECTORIES = [
  'server/core',
  'server/world',
  'server/services',
  'server/communication',
  'shared',
];
const BASE_CONFIG = join(ROOT, 'config/typescript/tsconfig.json');

type HiddenSource =
  | 'Math.random'
  | 'Date.now'
  | 'new Date'
  | 'Date()'
  | 'performance.now'
  | 'performance.timeOrigin'
  | 'process.hrtime'
  | 'randomUUID'
  | 'crypto random'
  | 'timer';

interface Allowance {
  readonly file: string;
  readonly source: HiddenSource;
  readonly uses: number;
  readonly reason: string;
}

const ALLOWED: readonly Allowance[] = [
  {
    file: 'server/core/GameEngine.ts',
    source: 'timer',
    uses: 1,
    reason: 'the realtime loop: the 60 Hz game loop the manual loop replaces with step()',
  },
  {
    file: 'server/core/WorldCheckpointer.ts',
    source: 'timer',
    uses: 1,
    reason: 'shutdown: the bound on waiting for the disk writer, unbounded on the manual loop',
  },
  {
    file: 'server/world/WorkerWorldPersistence.ts',
    source: 'timer',
    uses: 3,
    reason:
      'the disk writer: its stall watchdog and its shutdown bounds, unbounded on the manual loop',
  },
  {
    file: 'server/world/worldStoreWorker.ts',
    source: 'timer',
    uses: 1,
    reason: 'the disk writer: its volume sample for /health',
  },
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
  {
    file: 'shared/pilotResume.ts',
    source: 'crypto random',
    uses: 1,
    reason: 'private resume and guest keys, which must never repeat between runs',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    source: 'performance.now',
    uses: 7,
    reason:
      'metric: broadcast and transport timings; and the realtime clock snapshot acknowledgements age on, which the manual loop replaces with the stepped clock',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    source: 'timer',
    uses: 1,
    reason: 'the realtime loop: the 30 Hz broadcast the manual loop replaces with step()',
  },
  {
    file: 'server/services/ClientLogger.ts',
    source: 'new Date',
    uses: 2,
    reason: 'log: received-at and last write error stamps on forwarded client logs',
  },
  {
    file: 'server/services/ClientLogger.ts',
    source: 'Date.now',
    uses: 2,
    reason: 'log ingress rate limit, which never feeds game state',
  },
  {
    file: 'server/services/ClientLogger.ts',
    source: 'timer',
    uses: 1,
    reason: 'log: the bound on flushing forwarded logs at shutdown',
  },
  {
    file: 'server/communication/messageBudget.ts',
    source: 'Date.now',
    uses: 1,
    reason: 'inbound message rate limit, off on test and development servers',
  },
];

/** Every authored module under `directory`, TypeScript or JavaScript. */
function ruleFiles(directory: string): string[] {
  return readdirSync(join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return ruleFiles(path);
    }
    return /\.[cm]?[jt]s$/u.test(entry.name) && !/\.d\.[cm]?ts$/u.test(entry.name) ? [path] : [];
  });
}

/** The repository's compiler options, with JavaScript admitted so a `.js` rule file is read. */
function compilerOptions(): ts.CompilerOptions {
  const read = ts.readConfigFile(BASE_CONFIG, ts.sys.readFile);
  if (read.error !== undefined) {
    throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
  }
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(BASE_CONFIG));
  return { ...parsed.options, allowJs: true, checkJs: false, noEmit: true };
}

/** What a declaration the checker resolved to is, by its fully qualified name. */
function sourceNamed(name: string): HiddenSource | undefined {
  const bare = name.replace(/^global\./u, '');
  if (bare === 'Math.random') {
    return 'Math.random';
  }
  if (bare === 'DateConstructor.now') {
    return 'Date.now';
  }
  if (bare === 'DateConstructor.__new') {
    return 'new Date';
  }
  if (bare === 'DateConstructor.__call') {
    return 'Date()';
  }
  if (/(?:^|\.)Performance\.now$/u.test(bare)) {
    return 'performance.now';
  }
  if (/(?:^|\.)Performance\.timeOrigin$/u.test(bare)) {
    return 'performance.timeOrigin';
  }
  if (/^NodeJS\.(?:Process\.hrtime|HRTime\.(?:bigint|__call))$/u.test(bare)) {
    return 'process.hrtime';
  }
  if (/^(?:"(?:node:)?crypto"|Crypto)\.randomUUID$/u.test(bare)) {
    return 'randomUUID';
  }
  if (
    /^(?:"(?:node:)?crypto"|Crypto)\.(?:getRandomValues|randomBytes|randomInt|randomFill|randomFillSync)$/u.test(
      bare
    )
  ) {
    return 'crypto random';
  }
  if (
    /^(?:"(?:node:)?timers(?:\/promises)?"\.)?(?:setTimeout|setInterval|setImmediate)$/u.test(bare)
  ) {
    return 'timer';
  }
  return undefined;
}

/** The symbol a reference names, through any import or local alias. */
function referencedSymbol(checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
  const symbol = checker.getSymbolAtLocation(node);
  return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
    ? checker.getAliasedSymbol(symbol)
    : symbol;
}

/** The source a call or construction runs, read from the signature the checker resolved. */
function calledSource(
  checker: ts.TypeChecker,
  node: ts.CallExpression | ts.NewExpression
): HiddenSource | undefined {
  const declaration = checker.getResolvedSignature(node)?.declaration;
  if (declaration === undefined || ts.isJSDocSignature(declaration)) {
    return undefined;
  }
  const symbol: ts.Symbol | undefined = (declaration as { symbol?: ts.Symbol }).symbol;
  return symbol === undefined ? undefined : sourceNamed(checker.getFullyQualifiedName(symbol));
}

/** The source a property read, bracket read or bare name refers to, called or not. */
function referencedSource(checker: ts.TypeChecker, node: ts.Node): HiddenSource | undefined {
  let target: ts.Node | undefined;
  if (ts.isPropertyAccessExpression(node)) {
    target = node;
  } else if (ts.isElementAccessExpression(node)) {
    target = node.argumentExpression;
  } else if (
    ts.isIdentifier(node) &&
    !ts.isImportSpecifier(node.parent) &&
    !ts.isImportClause(node.parent) &&
    !ts.isNamespaceImport(node.parent)
  ) {
    target = node;
  }
  if (target === undefined) {
    return undefined;
  }
  const symbol = referencedSymbol(checker, target);
  return symbol === undefined ? undefined : sourceNamed(checker.getFullyQualifiedName(symbol));
}

interface Use {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly source: HiddenSource;
}

const files = RULE_DIRECTORIES.flatMap(ruleFiles)
  .map((path) => path.split(sep).join('/'))
  .sort();
const program = ts.createProgram(
  files.map((file) => join(ROOT, file)),
  compilerOptions()
);
const typeChecker = program.getTypeChecker();

function usesIn(file: string): Use[] {
  const sourceFile = program.getSourceFile(join(ROOT, file));
  if (sourceFile === undefined) {
    throw new Error(`The checker could not read ${file}`);
  }
  const uses: Use[] = [];
  const found = (node: ts.Node, source: HiddenSource): void => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    uses.push({ file, line: line + 1, column: character + 1, source });
  };
  const visit = (node: ts.Node): void => {
    // A type never runs: `ReturnType<typeof setTimeout>` reads no clock.
    if (ts.isTypeNode(node)) {
      return;
    }
    // A call counts once, as what it runs; only its arguments are read further, so the callee
    // that named it (`Date.now` in `Date.now()`) is not counted a second time.
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const source = calledSource(typeChecker, node);
      if (source !== undefined) {
        found(node, source);
        for (const argument of node.arguments ?? []) {
          visit(argument);
        }
        return;
      }
    }
    // A reference counts once too: `process.hrtime` inside `process.hrtime.bigint` is not a second.
    const source = referencedSource(typeChecker, node);
    if (source !== undefined) {
      found(node, source);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return uses;
}

const uses = files.flatMap(usesIn);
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
        `${use.file}:${use.line}:${use.column} reaches ${use.source}${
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
      '✗ check:determinism: game rules must not reach a hidden random source, the wall clock or a timer.',
      ...problems.map((problem) => `  ${problem}`),
      `Fix: in ${RULE_DIRECTORIES.join(', ')}, draw from the world's seeded RNGService, name`,
      "entities from WorldIds or the manager's own counter, read time through",
      'gameEngine.getServerTime(), and let the loop step what moves. A read that only feeds a',
      'metric, a log or debug output, or a timer only the realtime loop, the disk writer or a',
      `shutdown runs, belongs in the allow-list in ${relative(ROOT, fileURLToPath(import.meta.url))},`,
      'with its reason.',
      '',
    ].join('\n')
  );
  process.exit(1);
}
process.stdout.write(
  `✓ check:determinism: ${RULE_DIRECTORIES.join(', ')} reach no hidden random source, wall clock or timer (${ALLOWED.length} counted allowances for metrics, logs, private keys, shutdown and the realtime loop).\n`
);
