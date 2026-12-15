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
// fails. Since it reads only the rule files, a value they import from any other module must be on
// the import allow-list, and a cast of a global that holds hidden sources fails; the check runs
// itself on an in-memory fixture of both and fails if either goes unreported.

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
  | 'process or host value'
  | 'clock-reading format'
  | 'Function constructor'
  | 'timer'
  | 'escaped global';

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

/**
 * A rule file reaches a module outside the rule directories only through these values. Any other
 * value import (a named, default or namespace import, a side-effect import, a re-export or a
 * dynamic `import()`) fails, because this check reads only the rule files: a helper exported from
 * `server/release.ts` that returned `Date.now()` would otherwise launder the wall clock into a rule.
 * Each value here is an output (logs, metrics, debug reports, HTTP routes) or a constant fixed for
 * the process (`SERVER_RELEASE_ID`, the environment's configuration), never a source a rule reads.
 */
const ALLOWED_IMPORTS: readonly ImportAllowance[] = [
  {
    module: 'setup/serverLogger.ts',
    names: ['logger', 'emitExternalLogRecord', 'getServerLogDiagnostics', 'writeServerDiagnostic'],
    reason: 'logs and their diagnostics',
  },
  { module: 'setup/rotatingLogFile.ts', names: ['RotatingLogFile'], reason: 'the log file' },
  { module: 'server/release.ts', names: ['SERVER_RELEASE_ID'], reason: 'a constant per process' },
  {
    module: 'server/performanceMetrics.ts',
    names: [
      'serverPerformanceMetrics',
      'acquireServerPerformanceMetrics',
      'releaseServerPerformanceMetrics',
      'serverPerformanceMetricsEnabled',
    ],
    reason: 'metrics',
  },
  {
    module: 'server/configuration.ts',
    names: ['readServerConfiguration'],
    reason: 'the environment, read once at startup',
  },
  {
    module: 'server/debugReports/client.ts',
    names: ['DebugReportWorker'],
    reason: 'debug output',
  },
  {
    module: 'server/debugReports/configuration.ts',
    names: ['readDebugReportConfiguration'],
    reason: 'debug output',
  },
  {
    module: 'server/debugReports/http.ts',
    names: ['createDebugReportHttp'],
    reason: 'debug output',
  },
  { module: 'server/health.ts', names: ['buildHealthResponse'], reason: 'the /health route' },
  { module: 'server/staticClient.ts', names: ['createStaticClient'], reason: 'serving the client' },
  { module: 'server/statusPage.ts', names: ['renderStatusPage'], reason: 'the /status route' },
  {
    module: 'server/testHttpHandlers.ts',
    names: ['acceptTestPost', 'areTestHttpEndpointsEnabled', 'handleTestResetWorld'],
    reason: 'test-server HTTP routes',
  },
];

interface ImportAllowance {
  /** The imported module, from the repository root. */
  readonly module: string;
  readonly names: readonly string[];
  readonly reason: string;
}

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
  // Values that differ between processes or machines replay no differently from a clock.
  if (
    /^NodeJS\.Process\.(?:pid|ppid|memoryUsage|cpuUsage|resourceUsage)$/u.test(bare) ||
    /^"(?:node:)?os"\.(?:hostname|networkInterfaces|userInfo|loadavg|freemem|totalmem|cpus|availableParallelism)$/u.test(
      bare
    )
  ) {
    return 'process or host value';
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

/**
 * The global objects that hold hidden sources. A rule that casts one (`Date as unknown as …`) or
 * hands one to an `any` or `unknown` position (`const M: any = Math`) hides from the checker
 * which member it then reads, so the escape itself counts.
 */
const SOURCE_HOLDERS =
  /^(?:global\.)?(?:Math|Date|performance|crypto|globalThis)$|^"(?:node:)?(?:crypto|perf_hooks)"(?:\.performance)?$/u;

/** Whether `node` names a global that holds hidden sources, declared by the platform. */
function holdsSources(checker: ts.TypeChecker, node: ts.Identifier | ts.PropertyAccessExpression) {
  const symbol = referencedSymbol(checker, node);
  return (
    symbol !== undefined &&
    SOURCE_HOLDERS.test(checker.getFullyQualifiedName(symbol)) &&
    (symbol.declarations ?? []).every(
      (declaration) => declaration.getSourceFile().isDeclarationFile
    )
  );
}

/** Whether the value `node` reads leaves the checker's sight: cast, or typed `any` or `unknown`. */
function escapes(checker: ts.TypeChecker, node: ts.Expression): boolean {
  let outer: ts.Expression = node;
  while (ts.isParenthesizedExpression(outer.parent)) {
    outer = outer.parent;
  }
  const parent = outer.parent;
  if (
    (ts.isAsExpression(parent) || ts.isTypeAssertionExpression(parent)) &&
    parent.expression === outer
  ) {
    return true;
  }
  const contextual = checker.getContextualType(outer);
  return (
    contextual !== undefined && (contextual.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0
  );
}

interface Use {
  readonly file: string;
  readonly within: string;
  readonly line: number;
  readonly column: number;
  readonly source: HiddenSource;
}

/** A value a rule file imports from a module outside the rule files. */
interface ImportUse {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  /** The module, from the root, or `<computed>` for a dynamic `import()` of a computed path. */
  readonly module: string;
  /** The imported name: `default`, `*` for a namespace, re-export or dynamic import, or `<side effect>`. */
  readonly name: string;
}

/**
 * The file a module specifier resolves to, `external` for a package or a platform module the
 * checker declares (`node:fs`), or undefined when it names nothing the checker can find.
 */
function resolvedFile(
  program: ts.Program,
  host: ts.ModuleResolutionHost,
  sourceFile: ts.SourceFile,
  specifier: ts.StringLiteralLike
): string | 'external' | undefined {
  const { resolvedModule } = ts.resolveModuleName(
    specifier.text,
    sourceFile.fileName,
    program.getCompilerOptions(),
    host,
    undefined,
    undefined,
    program.getModeForUsageLocation(sourceFile, specifier)
  );
  if (resolvedModule === undefined) {
    return program.getTypeChecker().getSymbolAtLocation(specifier) === undefined
      ? undefined
      : 'external';
  }
  return resolvedModule.isExternalLibraryImport === true
    ? 'external'
    : resolvedModule.resolvedFileName;
}

/** The names an import or re-export takes as values; a type-only one takes none. */
function importedNames(node: ts.ImportDeclaration | ts.ExportDeclaration): string[] {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (clause === undefined) {
      return ['<side effect>'];
    }
    if (clause.isTypeOnly) {
      return [];
    }
    const bindings = clause.namedBindings;
    return [
      ...(clause.name === undefined ? [] : ['default']),
      ...(bindings === undefined
        ? []
        : ts.isNamespaceImport(bindings)
          ? ['*']
          : bindings.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text)),
    ];
  }
  if (node.isTypeOnly) {
    return [];
  }
  const clause = node.exportClause;
  return clause === undefined || ts.isNamespaceExport(clause)
    ? ['*']
    : clause.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => (element.propertyName ?? element.name).text);
}

/** What one rule file reaches: hidden sources and escaped holders, and values from outside. */
function inspect(
  program: ts.Program,
  host: ts.ModuleResolutionHost,
  root: string,
  rules: ReadonlySet<string>,
  file: string
): { uses: Use[]; imports: ImportUse[] } {
  const checker = program.getTypeChecker();
  const sourceFile = program.getSourceFile(join(root, file));
  if (sourceFile === undefined) {
    throw new Error(`The checker could not read ${file}`);
  }
  const uses: Use[] = [];
  const imports: ImportUse[] = [];
  const position = (node: ts.Node) => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    return { line: line + 1, column: character + 1 };
  };
  const found = (node: ts.Node, source: HiddenSource): void => {
    uses.push({ file, within: enclosingPath(node), ...position(node), source });
  };
  const imported = (node: ts.Node, specifier: ts.Expression | undefined, names: string[]): void => {
    if (names.length === 0) {
      return;
    }
    let module = '<computed>';
    if (specifier !== undefined && ts.isStringLiteralLike(specifier)) {
      const target = resolvedFile(program, host, sourceFile, specifier);
      if (target === 'external') {
        return;
      }
      // A module the checker cannot find is one it cannot read either, so it is reported rather
      // than left to the type check that runs beside this one.
      if (target === undefined) {
        module = `<unresolved ${specifier.text}>`;
      } else {
        module = relative(root, target).split(sep).join('/');
        if (rules.has(module) || module.startsWith('..') || target.includes('/node_modules/')) {
          return;
        }
      }
    }
    for (const name of names) {
      imports.push({ file, ...position(node), module, name });
    }
  };
  const visit = (node: ts.Node): void => {
    // A type never runs: `ReturnType<typeof setTimeout>` reads no clock.
    if (ts.isTypeNode(node)) {
      return;
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      imported(node, node.moduleSpecifier, importedNames(node));
      return;
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      imported(node, node.arguments[0], ['*']);
    }
    // A call counts once, as what it runs; only its arguments are read further, so the callee
    // that named it (`Date.now` in `Date.now()`) is not counted a second time.
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const source = calledSource(checker, node);
      if (source !== undefined) {
        found(node, source);
        for (const argument of node.arguments ?? []) {
          visit(argument);
        }
        return;
      }
    }
    // A reference counts once too: `process.hrtime` inside `process.hrtime.bigint` is not a second.
    const source = referencedSource(checker, node);
    if (source !== undefined) {
      found(node, source);
      return;
    }
    if (
      (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) &&
      holdsSources(checker, node) &&
      escapes(checker, node)
    ) {
      found(node, 'escaped global');
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { uses, imports };
}

/**
 * Rule files the check must catch, read from memory and never written to disk. They launder the
 * wall clock through a helper outside the rule files, import from a module that does not exist,
 * hide `Date` and `Math` behind a cast and an `unknown` value, and read the process id; if the
 * check stops reporting any of them it fails, so deleting the import, unresolved-import, escape or
 * process-value rule turns it red.
 */
const FIXTURE_ROOT = join(ROOT, '.check-determinism-fixture');
const FIXTURES = new Map<string, string>([
  [
    'rules/clock.ts',
    [
      "import { releaseNow } from '../outside/release';",
      "import { missing } from '../outside/missing';",
      'export const laundered = (): number => releaseNow() + missing;',
      'export const cast = (): number => (Date as unknown as { now(): number }).now();',
      'const held: unknown = Math;',
      'export const hidden = (): number => (held as { random(): number }).random();',
      'export const host = (): number => process.pid;',
      '',
    ].join('\n'),
  ],
  ['outside/release.ts', 'export const releaseNow = (): number => Date.now();\n'],
]);
const FIXTURE_EXPECTED = [
  'rules/clock.ts imports releaseNow from outside/release.ts',
  'rules/clock.ts imports missing from <unresolved ../outside/missing>',
  'rules/clock.ts:4 escaped global',
  'rules/clock.ts:5 escaped global',
  'rules/clock.ts:7 process or host value',
];

function fixtureFindings(options: ts.CompilerOptions, oldProgram: ts.Program): string[] {
  const virtual = new Map(
    [...FIXTURES].map(([file, text]) => [join(FIXTURE_ROOT, file), text] as const)
  );
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (name, language, ...rest) => {
    const text = virtual.get(name);
    return text === undefined
      ? getSourceFile.call(host, name, language, ...rest)
      : ts.createSourceFile(name, text, language);
  };
  host.fileExists = (name) => virtual.has(name) || fileExists.call(host, name);
  host.readFile = (name) => virtual.get(name) ?? readFile.call(host, name);
  // Module resolution skips a directory that does not exist, and the fixture's exist only here.
  host.directoryExists = (name) =>
    [...virtual.keys()].some((file) => file.startsWith(`${name}${sep}`)) ||
    ts.sys.directoryExists(name);
  const fixtureProgram = ts.createProgram({
    rootNames: [join(FIXTURE_ROOT, 'rules/clock.ts')],
    options,
    host,
    oldProgram,
  });
  const { uses, imports } = inspect(
    fixtureProgram,
    host,
    FIXTURE_ROOT,
    new Set(['rules/clock.ts']),
    'rules/clock.ts'
  );
  return [
    ...imports.map(({ file, name, module }) => `${file} imports ${name} from ${module}`),
    ...uses.map(({ file, line, source }) => `${file}:${line} ${source}`),
  ];
}

const files = [
  ...RULE_DIRECTORIES.flatMap(ruleFiles)
    .map((path) => path.split(sep).join('/'))
    .sort(),
  ...RULE_FILES,
];
const ruleOptions = compilerOptions();
const ruleProgram = ts.createProgram(
  files.map((file) => join(ROOT, file)),
  ruleOptions
);
const ruleSet = new Set(files);
const inspected = files.map((file) => inspect(ruleProgram, ts.sys, ROOT, ruleSet, file));
const uses = inspected.flatMap((result) => result.uses);
const imports = inspected.flatMap((result) => result.imports);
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
for (const use of imports) {
  if (
    !ALLOWED_IMPORTS.some(({ module, names }) => module === use.module && names.includes(use.name))
  ) {
    problems.push(
      `${use.file}:${use.line}:${use.column} imports ${use.name} from ${use.module}, outside the rule files and not on the import allow-list`
    );
  }
}
for (const { module, names } of ALLOWED_IMPORTS) {
  for (const name of names) {
    if (!imports.some((use) => use.module === module && use.name === name)) {
      problems.push(
        `the import allow-list grants ${name} from ${module}, which no rule file imports; remove it`
      );
    }
  }
}
const caught = fixtureFindings(ruleOptions, ruleProgram);
for (const expected of FIXTURE_EXPECTED) {
  if (!caught.includes(expected)) {
    problems.push(`the check's own fixture is no longer caught: ${expected}`);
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
      'with its reason; so does a value a rule imports from outside these directories. Never cast',
      'Math, Date, performance or crypto, or hand one to an any or unknown value.',
      '',
    ].join('\n')
  );
  process.exit(1);
}
process.stdout.write(
  `✓ check:determinism: ${[...RULE_DIRECTORIES, ...RULE_FILES].join(', ')} reach no hidden random source, wall clock or timer, and import only allowed values from outside (${ALLOWED.length} counted allowances for metrics, logs, private keys, shutdown and the realtime loop; ${ALLOWED_IMPORTS.length} allowed modules).\n`
);
