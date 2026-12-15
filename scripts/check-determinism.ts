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
/** Files outside those directories that own the loop: the manual loop's `step()` lives here. */
const RULE_FILES = ['server/createServer.ts'];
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
  | 'uptime'
  | 'clock-reading format'
  | 'Function constructor'
  | 'timer';

interface Allowance {
  readonly file: string;
  /**
   * The declarations the uses sit in, innermost last (`ClassName.method`, `function.variable`,
   * `CONSTANT.key`): an allowance covers only those call sites, so moving a metric's read into a
   * rule, or adding one beside it, fails even while the file's count stays the same.
   */
  readonly within: string;
  readonly source: HiddenSource;
  readonly uses: number;
  readonly reason: string;
}

const ALLOWED: readonly Allowance[] = [
  {
    file: 'server/core/GameEngine.ts',
    within: 'GameEngine.startGameLoop',
    source: 'timer',
    uses: 1,
    reason: 'the realtime loop: the 60 Hz game loop the manual loop replaces with step()',
  },
  {
    file: 'server/core/GameEngine.ts',
    within: 'GameEngine.advanceOneFrame.startedAt',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: tick duration',
  },
  {
    file: 'server/core/GameEngine.ts',
    within: 'GameEngine.advanceOneFrame',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: tick duration',
  },
  {
    file: 'server/core/GameEngine.ts',
    within: 'GameEngine.logRespawns.observedAt',
    source: 'Date.now',
    uses: 1,
    reason: 'log: player_respawned observedAt',
  },
  {
    file: 'server/core/ServerClock.ts',
    within: 'DEFAULT_SOURCE.wallNow',
    source: 'Date.now',
    uses: 1,
    reason: 'the realtime clock itself; game rules read it through getServerTime()',
  },
  {
    file: 'server/core/ServerClock.ts',
    within: 'DEFAULT_SOURCE.monotonicNow',
    source: 'performance.now',
    uses: 1,
    reason: 'the realtime clock itself; game rules read it through getServerTime()',
  },
  {
    file: 'server/core/ShipDamage.ts',
    within: 'ShipDamage.logState.observedAt',
    source: 'Date.now',
    uses: 1,
    reason: 'log: damage state observedAt',
  },
  {
    file: 'server/core/WorldCheckpointer.ts',
    within: 'settledWithin.timer',
    source: 'timer',
    uses: 1,
    reason:
      "shutdown: production's bound on waiting for the disk writer; the manual loop waits without one",
  },
  {
    file: 'server/world/InlineWorldPersistence.ts',
    within: 'InlineWorldPersistence.persist.started',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: commit duration',
  },
  {
    file: 'server/world/InlineWorldPersistence.ts',
    within: 'InlineWorldPersistence.persist',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: commit duration',
  },
  {
    file: 'server/world/WorkerWorldPersistence.ts',
    within: 'WorkerWorldPersistence.shutdown.deadline',
    source: 'timer',
    uses: 1,
    reason: "shutdown: production's bound on the writer's close; the manual loop waits without one",
  },
  {
    file: 'server/world/WorkerWorldPersistence.ts',
    within: 'terminateWithin.deadline',
    source: 'timer',
    uses: 1,
    reason:
      "shutdown: production's bound on releasing the writer; the manual loop waits without one",
  },
  {
    file: 'server/world/WorkerWorldPersistence.ts',
    within: 'WorkerWorldPersistence.ensureWorker',
    source: 'timer',
    uses: 1,
    reason: "the disk writer's stall watchdog in production; the manual loop starts none",
  },
  {
    file: 'server/world/WorkerWorldPersistence.ts',
    within: 'WorkerWorldPersistence.send.postedAt',
    source: 'performance.now',
    uses: 1,
    reason: 'the stall watchdog: when a batch was handed to the writer',
  },
  {
    file: 'server/world/WorkerWorldPersistence.ts',
    within: 'WorkerWorldPersistence.failIfStalled.waitedMs',
    source: 'performance.now',
    uses: 1,
    reason: 'the stall watchdog: how long a batch has waited, which the manual loop never asks',
  },
  {
    file: 'server/world/worldPersistence.ts',
    within: 'CommitStats.recordCommit',
    source: 'Date.now',
    uses: 1,
    reason: 'metric: last commit time on /health',
  },
  {
    file: 'server/world/worldStoreWorker.ts',
    within: 'volumeWatch',
    source: 'timer',
    uses: 1,
    reason: 'the disk writer: its volume sample for /health',
  },
  {
    file: 'server/world/worldStoreWorker.ts',
    within: 'started',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: commit duration',
  },
  {
    file: 'server/world/worldStoreWorker.ts',
    within: 'durationMs',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: commit duration',
  },
  {
    file: 'server/world/worldVolume.ts',
    within: 'sampleWorldVolume.sampledAt',
    source: 'Date.now',
    uses: 1,
    reason: 'metric: volume sample time on /health',
  },
  {
    file: 'shared/snapshotProtocol.ts',
    within: 'SnapshotDecoder.readMessage.parseStarted',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: snapshot parse timing',
  },
  {
    file: 'shared/snapshotProtocol.ts',
    within: 'SnapshotDecoder.readMessage.parseMs',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: snapshot parse timing',
  },
  {
    file: 'shared/snapshotProtocol.ts',
    within: 'SnapshotDecoder.readMessage.decodeStarted',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: snapshot decode timing',
  },
  {
    file: 'shared/snapshotProtocol.ts',
    within: 'SnapshotDecoder.readMessage.timings.decodeMs',
    source: 'performance.now',
    uses: 2,
    reason: 'metric: snapshot decode timing',
  },
  {
    file: 'shared/pilotResume.ts',
    within: 'randomHex.values',
    source: 'crypto random',
    uses: 1,
    reason: 'private resume and guest keys, which must never repeat between runs',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    within: 'GameStateBroadcaster.constructor',
    source: 'performance.now',
    uses: 1,
    reason:
      'the realtime clock snapshot acknowledgements age on in production; the manual loop passes the stepped clock',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    within: 'GameStateBroadcaster.startPeriodicBroadcast',
    source: 'timer',
    uses: 1,
    reason: 'the realtime loop: the 30 Hz broadcast the manual loop replaces with step()',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    within: 'GameStateBroadcaster.broadcastGameState.startedAt',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: broadcast duration',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    within: 'GameStateBroadcaster.broadcastGameState',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: broadcast duration',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    within: 'GameStateBroadcaster.sendSerialized.submittedAt',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: transport acceptance time',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    within: 'GameStateBroadcaster.sendSerialized',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: transport acceptance time',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    within: 'GameStateBroadcaster.broadcastToAll.startedAt',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: broadcast duration',
  },
  {
    file: 'server/services/GameStateBroadcaster.ts',
    within: 'GameStateBroadcaster.broadcastToAll',
    source: 'performance.now',
    uses: 1,
    reason: 'metric: broadcast duration',
  },
  {
    file: 'server/services/ClientLogger.ts',
    within: 'receivedRecord.receivedAt',
    source: 'new Date',
    uses: 1,
    reason: 'log: received-at stamp on forwarded client logs',
  },
  {
    file: 'server/services/ClientLogger.ts',
    within: 'createClientLogger.reportWriteFailure',
    source: 'new Date',
    uses: 1,
    reason: 'log: last write error stamp on forwarded client logs',
  },
  {
    file: 'server/services/ClientLogger.ts',
    within: 'createClientLogger.nowFn',
    source: 'Date.now',
    uses: 1,
    reason: 'log ingress rate limit, which never feeds game state',
  },
  {
    file: 'server/services/ClientLogger.ts',
    within: 'createClientLogger.currentTimeMs.raw',
    source: 'Date.now',
    uses: 1,
    reason: 'log ingress rate limit, which never feeds game state',
  },
  {
    file: 'server/services/ClientLogger.ts',
    within: 'createClientLogger.flushPending.completed',
    source: 'timer',
    uses: 1,
    reason: "log: production's bound on flushing forwarded logs at shutdown",
  },
  {
    file: 'server/communication/messageBudget.ts',
    within: 'GameplayMessageBudget.constructor',
    source: 'Date.now',
    uses: 1,
    reason:
      "production's inbound message rate limit (off on test and development servers); the manual loop passes the stepped clock",
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.reportHttp.health.timestamp',
    source: 'new Date',
    uses: 1,
    reason: '/health response stamp',
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.httpServer.timestamp',
    source: 'new Date',
    uses: 1,
    reason: '/test-server-log response stamp',
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.httpServer.serverStats.timestamp',
    source: 'new Date',
    uses: 1,
    reason: '/status response stamp',
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.reportHttp.health.uptime',
    source: 'uptime',
    uses: 1,
    reason: 'metric: process uptime on /health',
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.httpServer.serverStats.server.uptime',
    source: 'uptime',
    uses: 1,
    reason: 'metric: process uptime on /status',
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.admissionTime',
    source: 'performance.now',
    uses: 1,
    reason: "production's connection admission windows; the manual loop reads the stepped clock",
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.cleanupInterval',
    source: 'timer',
    uses: 1,
    reason: "production's admission prune housekeeping; the manual loop starts none",
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.cleanupInterval',
    source: 'performance.now',
    uses: 1,
    reason: "production's admission prune housekeeping; the manual loop starts none",
  },
  {
    file: 'server/createServer.ts',
    within: 'createServerInstance.close.stopTransports.deadline',
    source: 'timer',
    uses: 1,
    reason: "shutdown: production's two-second transport bound; the manual loop waits without one",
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
function sourceNamed(name: string): Exclude<HiddenSource, 'clock-reading format'> | undefined {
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
  if (/^(?:NodeJS\.Process|"(?:node:)?os")\.uptime$/u.test(bare)) {
    return 'uptime';
  }
  // Code built from a string is code this check cannot read.
  if (bare === 'FunctionConstructor.__new' || bare === 'FunctionConstructor.__call') {
    return 'Function constructor';
  }
  if (
    /^(?:"(?:node:)?timers(?:\/promises)?"\.)?(?:setTimeout|setInterval|setImmediate)$/u.test(
      bare
    ) ||
    bare === 'AbortSignal.timeout'
  ) {
    return 'timer';
  }
  return undefined;
}

/** A date formatter's `format` or `formatToParts` given no date formats the current time. */
const CLOCK_READING_FORMATS = new Set([
  'Intl.DateTimeFormat.format',
  'Intl.DateTimeFormat.formatToParts',
]);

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
  if (symbol === undefined) {
    return undefined;
  }
  const name = checker.getFullyQualifiedName(symbol);
  if (CLOCK_READING_FORMATS.has(name)) {
    return (node.arguments ?? []).length === 0 ? 'clock-reading format' : undefined;
  }
  return sourceNamed(name);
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

/**
 * The named declarations around `node`, outermost first, joined by dots: functions, classes and
 * their members, variables and object-literal keys. Anonymous callbacks are skipped, so a timer's
 * callback belongs to the declaration that schedules it.
 */
function enclosingPath(node: ts.Node): string {
  const names: string[] = [];
  for (let current = node.parent; current !== undefined; current = current.parent) {
    if (ts.isConstructorDeclaration(current)) {
      names.push('constructor');
      continue;
    }
    const named =
      ts.isFunctionDeclaration(current) ||
      ts.isClassDeclaration(current) ||
      ts.isClassExpression(current) ||
      ts.isMethodDeclaration(current) ||
      ts.isGetAccessorDeclaration(current) ||
      ts.isSetAccessorDeclaration(current) ||
      ts.isPropertyDeclaration(current) ||
      ts.isVariableDeclaration(current) ||
      ts.isPropertyAssignment(current)
        ? current.name
        : undefined;
    if (named !== undefined && (ts.isIdentifier(named) || ts.isPrivateIdentifier(named))) {
      names.push(named.text);
    }
  }
  return names.length === 0 ? '<module>' : names.reverse().join('.');
}

interface Use {
  readonly file: string;
  readonly within: string;
  readonly line: number;
  readonly column: number;
  readonly source: HiddenSource;
}

const files = [
  ...RULE_DIRECTORIES.flatMap(ruleFiles)
    .map((path) => path.split(sep).join('/'))
    .sort(),
  ...RULE_FILES,
];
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
    uses.push({
      file,
      within: enclosingPath(node),
      line: line + 1,
      column: character + 1,
      source,
    });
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
const keyOf = (entry: { file: string; within: string; source: HiddenSource }): string =>
  `${entry.file}\u0000${entry.within}\u0000${entry.source}`;
const counts = new Map<string, Use[]>();
for (const use of uses) {
  counts.set(keyOf(use), [...(counts.get(keyOf(use)) ?? []), use]);
}
for (const [key, found] of counts) {
  const allowance = ALLOWED.find((entry) => keyOf(entry) === key);
  if (allowance === undefined || found.length > allowance.uses) {
    const extra = allowance === undefined ? found : found.slice(allowance.uses);
    for (const use of extra) {
      problems.push(
        `${use.file}:${use.line}:${use.column} reaches ${use.source} in ${use.within}${
          allowance === undefined ? '' : ` (the allow-list grants ${allowance.uses} there)`
        }`
      );
    }
  }
}
for (const allowance of ALLOWED) {
  const found = counts.get(keyOf(allowance))?.length ?? 0;
  if (found < allowance.uses) {
    problems.push(
      `${allowance.file}: the allow-list grants ${allowance.uses} ${allowance.source} in ${allowance.within} but it has ${found}; lower or remove the entry`
    );
  }
}

if (problems.length > 0) {
  process.stderr.write(
    [
      '✗ check:determinism: game rules must not reach a hidden random source, the wall clock or a timer.',
      ...problems.map((problem) => `  ${problem}`),
      `Fix: in ${[...RULE_DIRECTORIES, ...RULE_FILES].join(', ')}, draw from the world's seeded RNGService, name`,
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
  `✓ check:determinism: ${[...RULE_DIRECTORIES, ...RULE_FILES].join(', ')} reach no hidden random source, wall clock or timer (${ALLOWED.length} counted allowances for metrics, logs, private keys, shutdown and the realtime loop).\n`
);
