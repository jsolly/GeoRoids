import assert from 'node:assert/strict';
import { type ChildProcessByStdio, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import type { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, type TestContext, test } from 'vitest';
import {
  candidateMatches,
  canonicalEnvironment,
  receipt as checkedReceipt,
  digest,
  fileRecord,
  type GateIdentity,
  type GateReceipt,
  GRAPH_COMMANDS,
  identity,
  lifecycleCommand,
  literalOnlyChange,
  runGate,
  STAGES,
  type StageRunner,
  sourceRows,
} from './fixtures/gate-interop';

function objectValue(value: unknown): Record<string, unknown> {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value));
  return Object.fromEntries(Object.entries(value));
}

function at<T>(values: T[], index: number): T {
  const value = values[index];
  assert.ok(value !== undefined, `Missing entry ${index}`);
  return value;
}

function present<T>(value: T | undefined): T {
  assert.ok(value !== undefined, 'Missing required value');
  return value;
}

function birthRecord(value: unknown): { pid: number; start: string } {
  const data = objectValue(value);
  const pid = data['pid'];
  const start = data['start'];
  assert.ok(
    typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && typeof start === 'string'
  );
  return { pid, start };
}

function runtimeProbe(source: string) {
  const data = objectValue(JSON.parse(source));
  const runtime = data['runtime'];
  const installation = data['installation'];
  const reusable = data['reusable'];
  const unknown: unknown = data['unknown'];
  const presentValues: unknown = data['present'];
  assert.ok(
    typeof runtime === 'string' && typeof installation === 'string' && typeof reusable === 'boolean'
  );
  assert.ok(Array.isArray(unknown) && unknown.every((item: unknown) => typeof item === 'string'));
  assert.ok(
    Array.isArray(presentValues) && presentValues.every((item: unknown) => typeof item === 'string')
  );
  return { ...data, runtime, installation, reusable, unknown, present: presentValues };
}

// This file runs in a dedicated Vitest fork. Isolate every fixture Git
// call, including production helpers under test, from a committing parent's
// exported index/repository/config and from the user's global configuration.
const fixtureHome = mkdtempSync(join(tmpdir(), 'georoids-gate-home-'));
for (const key of Object.keys(process.env)) {
  if (key.startsWith('GIT_')) {
    delete process.env[key];
  }
}
process.env['HOME'] = fixtureHome;
process.env['XDG_CONFIG_HOME'] = join(fixtureHome, 'xdg');
process.env['GIT_CONFIG_GLOBAL'] = '/dev/null';
process.env['GIT_CONFIG_NOSYSTEM'] = '1';
afterAll(() => rmSync(fixtureHome, { recursive: true, force: true }));

// Independent acceptance contract: never derive this battery from STAGES.
const REQUIRED_COMMANDS = [
  'check:repo-setup',
  'check:python',
  'check:lint-policy',
  'check:lint',
  'check:knip',
  'check:ts-prune',
  'check:members',
  'check:md',
  'check:yaml',
  'check:actions',
  'check:test-runner',
  'check:dev-server',
  'check:ts',
  'check:frontend',
  'check:format',
  'check:benchmarks',
  'test',
  'build',
  'test:review',
];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'georoids-gate-contract-'));
  const git = (...args: string[]) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  git('init', '-q');
  writeFileSync(join(root, '.gitignore'), '.performance/\n');
  writeFileSync(join(root, 'data.ts'), 'export const tuning = { speed: 2, enabled: true };\n');
  git('add', '.');
  let installation = 'installed';
  let runtime = 'runtime';
  let buildHead = 'a'.repeat(40);
  const capture = (): GateIdentity => {
    const source = sourceRows(root);
    return {
      source,
      sourceDigest: digest(JSON.stringify(source)),
      installation,
      runtime,
      buildHead,
      reusable: true,
      manifest: digest(JSON.stringify(STAGES)),
    };
  };
  const calls: string[] = [];
  const run: StageRunner = (_, args, options) => {
    calls.push(args[1]);
    writeFileSync(options.artifact, 'passed\n');
    if (args[1] === 'test:review') {
      const reviewPath = options.env['GEOROIDS_REVIEW_RECEIPT'];
      assert.ok(reviewPath);
      writeFileSync(reviewPath, '{"cleanupSucceeded":true}');
    }
    return { status: 0, stdout: 'passed\n', stderr: '' };
  };
  const validateReview = (path: string) => {
    assert.equal(objectValue(JSON.parse(readFileSync(path, 'utf8')))['cleanupSucceeded'], true);
  };
  const gate = () =>
    runGate({
      root,
      capture,
      run,
      validateReview,
      prepare: () => ({ status: 0, stdout: 'fixture tool preparation' }),
      environment: {},
    });
  return {
    root,
    git,
    calls,
    gate,
    capture,
    run,
    validateReview,
    buildHead: (value = 'b'.repeat(40)) => {
      buildHead = value;
    },
    installation: () => {
      installation += 'changed';
    },
    runtime: () => {
      runtime += 'changed';
    },
  };
}

/** The digested variables Claude Code cloud's egress proxy injects, at fixture paths. */
function cloudProxyEnvironment(root: string) {
  return {
    NODE_EXTRA_CA_CERTS: join(root, '.performance', 'proxy-ca.crt'),
    NPM_CONFIG_USERCONFIG: join(root, '.performance', 'proxy.npmrc'),
    npm_config_https_proxy: 'http://proxy.invalid:3128',
  };
}

test('complete proof reuses only exact candidate and retained successful artifacts', async () => {
  const f = fixture();
  try {
    const first = await f.gate();
    assert.deepEqual(
      f.calls,
      STAGES.map(([, command]) => command)
    );
    f.calls.length = 0;
    await f.gate();
    assert.deepEqual([...f.calls], []);
    writeFileSync(at(first.stages, 0).artifact, 'corrupt');
    await f.gate();
    assert.equal(f.calls.length, STAGES.length);
    f.calls.length = 0;
    f.installation();
    await f.gate();
    assert.equal(f.calls.length, STAGES.length);
    f.calls.length = 0;
    f.runtime();
    await f.gate();
    assert.equal(f.calls.length, STAGES.length);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
test('committing the already verified source reuses code checks and executes a build for the new HEAD', async () => {
  const f = fixture();
  try {
    const original = await f.gate();
    f.buildHead();
    f.calls.length = 0;
    const committed = await f.gate();
    assert.deepEqual(f.calls, ['build']);
    assert.equal(committed.identity.buildHead, 'b'.repeat(40));
    assert.equal(present(committed.stages.find((stage) => stage.command === 'build')).kind, 'ran');
    for (const stage of committed.stages.filter((row) => row.command !== 'build')) {
      assert.equal(stage.kind, 'head-reuse');
      assert.equal(
        stage.artifact,
        present(original.stages.find((row) => row.command === stage.command)).artifact
      );
      assert.equal(
        stage.digest,
        present(original.stages.find((row) => row.command === stage.command)).digest
      );
      assert.equal(present(stage.provenance).buildHead, 'a'.repeat(40));
    }
    f.calls.length = 0;
    await f.gate();
    assert.deepEqual([...f.calls], [], 'complete new-head receipt is reusable');
    f.buildHead('c'.repeat(40));
    const later = await f.gate();
    assert.deepEqual(f.calls, ['build']);
    for (const row of later.stages.filter((item) => item.kind === 'head-reuse')) {
      const earlier = committed.stages.find((item) => item.command === row.command);
      assert.deepEqual(
        row.provenance,
        present(earlier).provenance,
        'reuse keeps the fully executed origin'
      );
    }
    f.buildHead('a'.repeat(40));
    f.calls.length = 0;
    await f.gate();
    assert.deepEqual(f.calls, ['build'], 'returning to the original HEAD still rebuilds its stamp');
    f.calls.length = 0;
    await f.gate();
    assert.deepEqual([...f.calls], [], 'the round-trip receipt retains valid executed origins');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('new-head reuse refuses changed execution inputs, damaged donor evidence and a failed build', async () => {
  const changes: ('source' | 'installation' | 'runtime' | 'unknown' | 'cleanup')[] = [
    'source',
    'installation',
    'runtime',
    'unknown',
    'cleanup',
  ];
  for (const changed of changes) {
    const f = fixture();
    try {
      const validated = await f.gate();
      f.buildHead();
      if (changed === 'source') {
        writeFileSync(join(f.root, 'data.ts'), 'export const changedShape = true;');
        f.git('add', 'data.ts');
      } else if (changed === 'cleanup') {
        writeFileSync(validated.reviewReceipt, '{"cleanupSucceeded":false}');
      } else if (changed === 'unknown') {
        const capture = f.capture;
        f.capture = () => ({ ...capture(), reusable: false, unknown: ['UNCLASSIFIED'] });
      } else {
        f[changed]();
      }
      f.calls.length = 0;
      await runGate({
        root: f.root,
        capture: f.capture,
        run: f.run,
        validateReview: f.validateReview,
        prepare: () => ({ status: 0 }),
        environment: {},
      });
      assert.deepEqual(f.calls, REQUIRED_COMMANDS, changed);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }
  const f = fixture();
  try {
    await f.gate();
    f.buildHead();
    const path = join(f.root, '.performance/gate/receipt.json');
    const prior = readFileSync(path, 'utf8');
    f.calls.length = 0;
    await assert.rejects(
      () =>
        runGate({
          root: f.root,
          capture: f.capture,
          run: (_, args, options) => {
            f.calls.push(args[1]);
            writeFileSync(options.artifact, 'actual failed new-head build');
            return { status: 7 };
          },
          validateReview: f.validateReview,
          prepare: () => ({ status: 0 }),
          environment: {},
        }),
      /failed/u
    );
    assert.deepEqual(f.calls, ['build']);
    assert.equal(
      readFileSync(path, 'utf8'),
      prior,
      'failed build cannot publish a new-head success'
    );
    f.calls.length = 0;
    const committed = await f.gate();
    assert.deepEqual(f.calls, ['build'], 'retry still executes the failed build');
    const proof = present(
      present(committed.stages.find((row) => row.kind === 'head-reuse')).provenance
    ).receipt;
    writeFileSync(proof, 'damaged complete donor evidence');
    f.calls.length = 0;
    await f.gate();
    assert.deepEqual(f.calls, REQUIRED_COMMANDS, 'damaged origin cannot certify reused stages');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('new-head reuse refuses late index mutation or loss of retained donor evidence', async () => {
  for (const fault of ['index', 'artifact']) {
    const f = fixture();
    try {
      const old = await f.gate();
      f.buildHead();
      const prior = readFileSync(join(f.root, '.performance/gate/receipt.json'), 'utf8');
      await assert.rejects(
        () =>
          runGate({
            root: f.root,
            capture: f.capture,
            run: (_, args, options) => {
              assert.equal(args[1], 'build');
              writeFileSync(options.artifact, 'new-head build completed');
              if (fault === 'index') {
                f.git('rm', '--cached', 'data.ts');
              } else {
                writeFileSync(at(old.stages, 0).artifact, 'damaged during build');
              }
              return { status: 0 };
            },
            validateReview: f.validateReview,
            prepare: () => ({ status: 0 }),
            environment: {},
          }),
        fault === 'index' ? /Candidate index changed/u : /donor evidence changed/u
      );
      assert.equal(readFileSync(join(f.root, '.performance/gate/receipt.json'), 'utf8'), prior);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }
});

test('a newer failed or interrupted code attempt blocks an older pass until fresh code validation', async () => {
  for (const outcome of [
    { status: 1 },
    { status: null, signal: 'SIGTERM' },
    new Error('owned stage setup interrupted'),
  ]) {
    const f = fixture();
    try {
      await f.gate();
      if (!(outcome instanceof Error)) {
        f.buildHead();
      }
      f.git('rm', '--cached', 'data.ts');
      const receiptPath = join(f.root, '.performance/gate/receipt.json');
      const old = readFileSync(receiptPath, 'utf8');
      await assert.rejects(
        () =>
          runGate({
            root: f.root,
            capture: f.capture,
            run: (_, args, options) => {
              if (args[1] === 'test') {
                writeFileSync(options.artifact, 'newer unit failure or interruption');
                if (outcome instanceof Error) {
                  throw outcome;
                }
                return outcome;
              }
              return f.run(_, args, options);
            },
            validateReview: f.validateReview,
            prepare: () => ({ status: 0 }),
            environment: {},
          }),
        /Gate vitest failed|owned stage setup interrupted/u
      );
      assert.equal(readFileSync(receiptPath, 'utf8'), old, 'retain the old pass for diagnostics');
      f.git('add', 'data.ts');
      // An unrelated failed scope must not erase the earlier failure marker.
      f.installation();
      await assert.rejects(
        () =>
          runGate({
            root: f.root,
            capture: f.capture,
            run: () => ({ status: 3 }),
            validateReview: f.validateReview,
            prepare: () => ({ status: 0 }),
            environment: {},
          }),
        /failed/u
      );
      const capture = f.capture;
      const originalInstallation = checkedReceipt(JSON.parse(old)).identity.installation;
      const retryOptions = {
        root: f.root,
        capture: () => ({ ...capture(), installation: originalInstallation }),
        run: f.run,
        validateReview: f.validateReview,
        prepare: () => ({ status: 0 }),
        environment: {},
      };
      f.calls.length = 0;
      await runGate(retryOptions);
      assert.deepEqual(
        f.calls,
        REQUIRED_COMMANDS,
        'fresh code evidence supersedes the failed attempt'
      );
      f.calls.length = 0;
      await runGate(retryOptions);
      assert.deepEqual([...f.calls], [], 'the newly complete pass remains reusable');
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }
});

test('the receipt validator and the runner agree on which graph checks skip', () => {
  // `readReusable` compares the skipped and recorded commands IN ORDER, so a
  // reorder makes every green receipt unreusable while each stage still passes.
  assert.deepEqual(GRAPH_COMMANDS, ['check:knip', 'check:ts-prune', 'check:members']);
  assert.deepEqual(
    STAGES.map(([, command]) => command).filter((command) => GRAPH_COMMANDS.includes(command)),
    GRAPH_COMMANDS
  );
});

test('literal tuning skips only graphs while partial staging never certifies candidate', async () => {
  const f = fixture();
  try {
    await f.gate();
    f.calls.length = 0;
    writeFileSync(join(f.root, 'data.ts'), 'export const tuning = { speed: 3, enabled: false };\n');
    const result = await f.gate();
    assert.equal(result.candidateCertified, false);
    assert.deepEqual(
      f.calls,
      STAGES.filter(([, command]) => !GRAPH_COMMANDS.includes(command)).map(
        ([, command]) => command
      )
    );
    f.calls.length = 0;
    await f.gate();
    assert.ok(f.calls.includes('test:review'));
    f.git('add', '.');
    f.calls.length = 0;
    await f.gate();
    assert.deepEqual([...f.calls], []);
    chmodSync(join(f.root, 'data.ts'), 0o755);
    assert.equal(candidateMatches(f.root, sourceRows(f.root)), false);
    f.calls.length = 0;
    await f.gate();
    assert.ok(f.calls.includes('check:knip'));
    writeFileSync(join(f.root, 'extra.ts'), 'export const extra = 1;');
    assert.equal(candidateMatches(f.root, sourceRows(f.root)), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
test('failed or cancelled stage and incomplete cleanup never replace successful receipt', async () => {
  const f = fixture();
  try {
    await f.gate();
    f.installation();
    const path = join(f.root, '.performance/gate/receipt.json');
    const prior = readFileSync(path, 'utf8');
    for (const outcome of [{ status: 1 }, { status: null, signal: 'SIGTERM' }]) {
      await assert.rejects(
        () =>
          runGate({
            root: f.root,
            capture: f.capture,
            run: () => outcome,
            validateReview: f.validateReview,
            prepare: () => ({ status: 0, stdout: 'fixture tool preparation' }),
            environment: {},
          }),
        /failed/u
      );
      assert.equal(readFileSync(path, 'utf8'), prior);
    }
    await assert.rejects(
      () =>
        runGate({
          root: f.root,
          capture: f.capture,
          run: f.run,
          validateReview: () => {
            throw new Error('cleanup incomplete');
          },
          prepare: () => ({ status: 0, stdout: 'fixture tool preparation' }),
          environment: {},
        }),
      /cleanup incomplete/u
    );
    assert.equal(readFileSync(path, 'utf8'), prior);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
test('queued stage reports progress before completion and retains failed subprocess output', async () => {
  const f = fixture();
  let child: ChildProcessByStdio<null, Readable, Readable> | undefined;
  try {
    await f.gate();
    f.installation();
    const receiptPath = join(f.root, '.performance/gate/receipt.json');
    const prior = readFileSync(receiptPath, 'utf8');
    const bin = join(f.root, 'bin');
    mkdirSync(bin);
    const release = join(f.root, 'release');
    const completed = join(f.root, 'completed');
    writeFileSync(
      join(bin, 'npm'),
      `#!${process.execPath}
import { existsSync, writeFileSync } from 'node:fs';
process.stdout.write('private stdout diagnostics\\nReview artifacts: fixture-review\\n');
process.stderr.write('private stderr diagnostics\\nWaiting for heavy validation ticket allocation: fixture-allocation\\nWaiting for heavy validation admission,');
setTimeout(() => process.stderr.write(' ticket fixture: fixture-queue\\n'), 10);
const timer = setInterval(() => {
  if (existsSync(${JSON.stringify(release)})) {
    clearInterval(timer);
    writeFileSync(${JSON.stringify(completed)}, 'finished');
    process.stdout.write('last stdout diagnostics\\n');
    process.stderr.write('last stderr diagnostics\\n');
    process.exitCode = 7;
  }
}, 10);
setTimeout(() => process.exit(8), 5000).unref();
`,
      { mode: 0o755 }
    );
    child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { runGate } from ${JSON.stringify(new URL('./gate.mjs', import.meta.url).href)};
try {
  await runGate({
    root: ${JSON.stringify(f.root)},
    capture: () => (${JSON.stringify(f.capture())}),
    prepare: () => ({status: 0}),
    environment: {...process.env, PATH: ${JSON.stringify(bin)}}
  });
} catch (error) { console.error(error.message); process.exitCode = 1; }
`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], detached: true }
    );
    const finished = new Promise<{ status: number | null; signal: NodeJS.Signals | null }>(
      (accept, reject) => {
        present(child).once('error', reject);
        present(child).once('close', (status, signal) => accept({ status, signal }));
      }
    );
    let output = '';
    const reported = Promise.withResolvers<boolean>();
    const report = (chunk: Buffer) => {
      output += chunk;
      if (
        output.includes('Waiting for heavy validation admission, ticket fixture: fixture-queue') &&
        output.includes('Review artifacts: fixture-review') &&
        output.includes('Waiting for heavy validation ticket allocation: fixture-allocation')
      ) {
        reported.resolve(true);
      }
    };
    child.stdout.on('data', report);
    child.stderr.on('data', report);
    assert.equal(await Promise.race([reported.promise, finished.then(() => false)]), true, output);
    assert.equal(existsSync(completed), false);
    assert.doesNotMatch(output, /private (?:stdout|stderr) diagnostics/u);
    writeFileSync(release, 'continue');
    assert.deepEqual(await finished, { status: 1, signal: null });
    assert.match(output, /failed \(7\); diagnostics:/u);
    const artifact = output.match(/diagnostics: (.+\.log)/u)?.[1];
    assert.ok(artifact, output);
    const log = readFileSync(artifact, 'utf8');
    for (const line of [
      'private stdout diagnostics',
      'private stderr diagnostics',
      'last stdout diagnostics',
      'last stderr diagnostics',
      'Waiting for heavy validation ticket allocation: fixture-allocation',
      'Waiting for heavy validation admission, ticket fixture: fixture-queue',
      'Review artifacts: fixture-review',
    ]) {
      assert.ok(log.includes(line), line);
    }
    assert.equal(readFileSync(receiptPath, 'utf8'), prior);
  } finally {
    if (child?.exitCode === null && child.pid) {
      process.kill(-child.pid, 'SIGKILL');
    }
    rmSync(f.root, { recursive: true, force: true });
  }
});
test('classifier freezes symbols, shape, module strings, and unknown string use', () => {
  const check = (a: string, b: string) => literalOnlyChange({ 'data.ts': a }, { 'data.ts': b });
  assert.equal(check('export const a={speed:1};', 'export const a={speed:2};'), true);
  for (const [a, b] of [
    ['const a=1;', 'const b=1;'],
    ['const a={x:1};', 'const a={y:1};'],
    ['import("a")', 'import("b")'],
    ['const a="module-a";', 'const a="module-b";'],
    ['const a=foo(1);', 'const a=foo(2);'],
    ['const a=1;', 'const a=1+1;'],
  ]) {
    assert.equal(check(present(a), present(b)), false);
  }
  assert.equal(literalOnlyChange({ 'package.json': '{}' }, { 'package.json': '{"a":1}' }), false);
});
test('installed payload identity records executable mode and symlink contents', () => {
  const root = mkdtempSync(join(tmpdir(), 'georoids-payload-contract-'));
  try {
    mkdirSync(join(root, 'node_modules'));
    const path = join(root, 'node_modules/tool');
    writeFileSync(path, 'payload');
    const before = fileRecord(path);
    chmodSync(path, 0o755);
    assert.notDeepEqual(fileRecord(path), before);
    writeFileSync(path, 'different');
    assert.notEqual(fileRecord(path).digest, before.digest);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function runtimeIdentityFixture(root: string) {
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(
    join(root, 'scripts/repo-python.sh'),
    readFileSync(new URL('./repo-python.sh', import.meta.url))
  );
  const shell = spawnSync('bash', ['-c', 'printf %s "$BASH"'], { encoding: 'utf8' });
  assert.equal(shell.status, 0, shell.stderr);
  const bash = join(root, 'bin/bash');
  writeFileSync(bash, `#!/bin/sh\nexec "${shell.stdout}" "$@"\n`, { mode: 0o755 });
  const python = join(root, 'bin/python3');
  writeFileSync(python, `#!/bin/sh\nprintf '%s\\n' '${python}'\n`, { mode: 0o755 });
  const npm = join(root, 'bin/npm');
  // Native npm's backing CLI is JavaScript. Keep that fixture format so the
  // identity check still follows the real shell-wrapper-to-JavaScript boundary.
  const cli = join(root, 'bin/npm-cli.js');
  writeFileSync(cli, readFileSync(npm));
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  writeFileSync(npm, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(cli)} "$@"\n`, {
    mode: 0o755,
  });
  return { bash, python, npm, cli };
}

test('installed identity ignores the caches validation itself writes', () => {
  const f = fixture();
  try {
    mkdirSync(join(f.root, 'bin'));
    mkdirSync(join(f.root, 'node_modules'));
    for (const name of ['npm', 'bash', 'git', 'uvx']) {
      writeFileSync(join(f.root, 'bin', name), name, { mode: 0o755 });
    }
    // runtimeIdentityFixture copies bin/npm into the CLI it then wraps, so the
    // configuration probe identity runs must be in place before that call.
    writeFileSync(
      join(f.root, 'bin', 'npm'),
      `console.log('userconfig='+(process.env.npm_config_userconfig || process.env.NPM_CONFIG_USERCONFIG || process.env.HOME+'/.npmrc')); console.log('globalconfig='+(process.env.npm_config_globalconfig || process.env.HOME+'/etc/npmrc'));`,
      { mode: 0o755 }
    );
    writeFileSync(join(f.root, '.gitignore'), '.performance/\nnode_modules/\nbin/\n.env.local\n');
    writeFileSync(join(f.root, 'node_modules', 'installed.js'), 'module.exports = 1;\n');
    const pythonTools = runtimeIdentityFixture(f.root);
    const env = {
      PATH: join(f.root, 'bin'),
      HOME: fixtureHome,
      npm_execpath: pythonTools.cli,
      npm_node_execpath: process.execPath,
    };

    // A cold installation: no tool downloads, loader caches or build caches yet.
    const cold = identity(f.root, env).installation;

    // These .js/.mjs payloads are generated cache/module-format inputs under
    // inspection, not authored test-driver modules. Preserve their exact bytes.
    // Stages then write their own scratch, exactly as a real run does: pinned
    // tool archives and their extraction directory, jiti's loader cache for the
    // Vitest configuration, the build and test caches, and the API token the
    // pinned Vitest falls back to writing in node_modules/.vitest whenever its
    // user data directory is not writable, as in a sandbox confined to the checkout.
    const scratch = {
      '.cache/check-actions': { 'actionlint-abc.tar.gz': 'archive', 'shellcheck-def.tar.gz': 'ar' },
      '.cache/check-actions/run.abc123': { extracted: 'tool' },
      '.cache/jiti': { 'testing-vitest.deadbeef.mjs': 'export default 1;\n' },
      '.vite/deps': { '_metadata.json': '{}\n' },
      '.vite-temp': {},
      '.vitest-cache': { 'results.json': '{}\n' },
      '.vitest': { '.vitest-secret-token': 'fixture token\n' },
    };
    for (const [directory, files] of Object.entries(scratch)) {
      mkdirSync(join(f.root, 'node_modules', directory), { recursive: true });
      for (const [name, body] of Object.entries(files)) {
        writeFileSync(join(f.root, 'node_modules', directory, name), body);
      }
    }
    assert.equal(
      identity(f.root, env).installation,
      cold,
      'Validation must not invalidate its own identity by writing its caches'
    );

    // A second run finds the caches present and moves them on.
    writeFileSync(join(f.root, 'node_modules/.cache/jiti/testing-vitest.deadbeef.mjs'), 'nine\n');
    rmSync(join(f.root, 'node_modules/.cache/check-actions/run.abc123'), {
      recursive: true,
      force: true,
    });
    // Each Vitest start that finds no token writes a fresh one.
    writeFileSync(
      join(f.root, 'node_modules/.vitest/.vitest-secret-token'),
      'fresh fixture token\n'
    );
    assert.equal(identity(f.root, env).installation, cold, 'Cache churn is not an install change');

    // The exclusion must stay narrow: a real installed package still counts.
    mkdirSync(join(f.root, 'node_modules/.cache-like-package'));
    writeFileSync(join(f.root, 'node_modules/.cache-like-package/index.js'), 'module.exports=2;\n');
    assert.notEqual(
      identity(f.root, env).installation,
      cold,
      'A package whose name merely begins with .cache must still be inventoried'
    );
    rmSync(join(f.root, 'node_modules/.cache-like-package'), { recursive: true, force: true });
    mkdirSync(join(f.root, 'node_modules/.vitest-like-package'));
    writeFileSync(
      join(f.root, 'node_modules/.vitest-like-package/index.js'),
      'module.exports=3;\n'
    );
    assert.notEqual(
      identity(f.root, env).installation,
      cold,
      'A package whose name merely begins with .vitest must still be inventoried'
    );
    rmSync(join(f.root, 'node_modules/.vitest-like-package'), { recursive: true, force: true });

    writeFileSync(join(f.root, 'node_modules', 'installed.js'), 'module.exports = 2;\n');
    assert.notEqual(
      identity(f.root, env).installation,
      cold,
      'Installed bytes must still move the identity'
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('real identity covers installed bytes, ignored env, tool bytes, and unknown overrides', () => {
  const f = fixture();
  try {
    mkdirSync(join(f.root, 'bin'));
    mkdirSync(join(f.root, 'node_modules'));
    for (const name of ['npm', 'bash', 'git', 'uvx']) {
      writeFileSync(join(f.root, 'bin', name), name, { mode: 0o755 });
    }
    writeFileSync(
      join(f.root, 'bin', 'npm'),
      `console.log('userconfig='+(process.env.npm_config_userconfig || process.env.NPM_CONFIG_USERCONFIG || process.env.HOME+'/.npmrc')); console.log('globalconfig='+(process.env.npm_config_globalconfig || process.env.HOME+'/etc/npmrc'));`,
      { mode: 0o755 }
    );
    writeFileSync(join(f.root, '.gitignore'), '.performance/\nnode_modules/\nbin/\n.env.local\n');
    const payload = join(f.root, 'node_modules', 'native.node');
    writeFileSync(payload, 'native payload');
    writeFileSync(join(f.root, '.env.local'), 'SECRET=one');
    const pythonTools = runtimeIdentityFixture(f.root);
    const env = {
      PATH: join(f.root, 'bin'),
      HOME: fixtureHome,
      npm_execpath: pythonTools.cli,
      npm_node_execpath: process.execPath,
    };
    const first = identity(f.root, env);
    writeFileSync(
      pythonTools.python,
      `${readFileSync(pythonTools.python, 'utf8')}# replaced interpreter bytes\n`
    );
    assert.notEqual(
      identity(f.root, env).runtime,
      first.runtime,
      'Python replacement invalidates prior evidence'
    );
    unlinkSync(pythonTools.python);
    assert.throws(() => identity(f.root, env), /Cannot identify supported Python runtime/u);
    // A supported versioned fallback is selected by the same production launcher.
    const fallback = join(f.root, 'bin/python3.11');
    writeFileSync(fallback, `#!/bin/sh\nprintf '%s\\n' '${fallback}'\n`, { mode: 0o755 });
    assert.notEqual(
      identity(f.root, env).runtime,
      first.runtime,
      'Fallback selection changes runtime identity'
    );
    writeFileSync(payload, 'changed native payload');
    assert.notEqual(identity(f.root, env).installation, first.installation);
    writeFileSync(join(f.root, '.env.local'), 'SECRET=two');
    const second = identity(f.root, env);
    assert.notEqual(second.runtime, first.runtime);
    assert.equal(JSON.stringify(second).includes('SECRET=two'), false);
    writeFileSync(
      pythonTools.bash,
      `${readFileSync(pythonTools.bash, 'utf8')}# changed shell bytes\n`
    );
    assert.notEqual(identity(f.root, env).runtime, second.runtime);
    assert.equal(identity(f.root, { ...env, GEOROIDS_UNKNOWN_OVERRIDE: '1' }).reusable, false);
    const systemCa = identity(f.root, { ...env, NODE_USE_SYSTEM_CA: '1' });
    assert.equal(systemCa['reusable'], true, JSON.stringify(systemCa['unknown']));
    assert.notEqual(systemCa['runtime'], identity(f.root, env).runtime);
    const proxyVariables = cloudProxyEnvironment(f.root);
    for (const [key, value] of Object.entries(proxyVariables)) {
      const proxied = identity(f.root, { ...env, [key]: value });
      assert.equal(proxied['reusable'], true, `${key}: ${JSON.stringify(proxied['unknown'])}`);
      assert.notEqual(proxied['runtime'], identity(f.root, env).runtime, key);
    }
    // npm selects its user config from either case; the selected file's bytes are consumed.
    const userconfig = { ...env, NPM_CONFIG_USERCONFIG: proxyVariables.NPM_CONFIG_USERCONFIG };
    mkdirSync(join(f.root, '.performance'), { recursive: true });
    writeFileSync(proxyVariables.NPM_CONFIG_USERCONFIG, 'loglevel=warn\n');
    const configured = identity(f.root, userconfig);
    writeFileSync(proxyVariables.NPM_CONFIG_USERCONFIG, 'loglevel=error\n');
    assert.notEqual(identity(f.root, userconfig).runtime, configured.runtime);
    // Only the exact injected names are classified; a sibling npm control still disables reuse.
    const sibling = identity(f.root, {
      ...env,
      NPM_CONFIG_HTTPS_PROXY: 'http://proxy.invalid:3128',
    });
    assert.equal(sibling.reusable, false);
    assert(sibling.unknown.includes('NPM_CONFIG_HTTPS_PROXY'));
    const beforeCli = identity(f.root, env);
    const wrapper = fileRecord(pythonTools.npm);
    writeFileSync(
      pythonTools.cli,
      `${readFileSync(pythonTools.cli, 'utf8')}\n// changed npm CLI bytes\n`
    );
    assert.notEqual(identity(f.root, env).runtime, beforeCli.runtime);
    assert.deepEqual(fileRecord(pythonTools.npm), wrapper, 'the wrapper itself did not change');
    unlinkSync(pythonTools.cli);
    assert.throws(() => identity(f.root, env), /ENOENT/u);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('manifest tampering, missing receipts and final source mutation fail closed', async () => {
  const f = fixture();
  try {
    await f.gate();
    const path = join(f.root, '.performance/gate/receipt.json');
    const receipt = checkedReceipt(JSON.parse(readFileSync(path, 'utf8')));
    receipt.stages.reverse();
    writeFileSync(path, JSON.stringify(receipt));
    f.calls.length = 0;
    await f.gate();
    assert.equal(f.calls.length, STAGES.length);
    const current = checkedReceipt(JSON.parse(readFileSync(path, 'utf8')));
    rmSync(current.reviewReceipt);
    f.calls.length = 0;
    await f.gate();
    assert.equal(f.calls.length, STAGES.length);
    f.installation();
    const prior = readFileSync(path, 'utf8');
    const mutate = (...args: Parameters<StageRunner>) => {
      const result = f.run(...args);
      if (args[1][1] === 'build') {
        writeFileSync(join(f.root, 'data.ts'), 'const changed=123;');
      }
      return result;
    };
    await assert.rejects(
      () =>
        runGate({
          root: f.root,
          capture: f.capture,
          run: mutate,
          validateReview: f.validateReview,
          prepare: () => ({ status: 0, stdout: 'fixture tool preparation' }),
          environment: {},
        }),
      /inputs changed/u
    );
    assert.equal(readFileSync(path, 'utf8'), prior);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('the commit hook runs only fast checks, and the gate entry runs the complete battery once', () => {
  const root = mkdtempSync(join(tmpdir(), 'georoids-hook-contract-'));
  try {
    mkdirSync(join(root, '.git-hooks'));
    mkdirSync(join(root, 'scripts'));
    mkdirSync(join(root, 'gate'));
    for (const entry of ['.git-hooks/pre-commit', 'gate/run.sh']) {
      writeFileSync(join(root, entry), readFileSync(new URL(`../${entry}`, import.meta.url)));
    }
    const calls = join(root, 'calls');
    writeFileSync(
      join(root, 'gate/gate-lib.sh'),
      `gate_enter_committing_tree() { cd "$FIXTURE_ROOT"; }
gate_begin_commit() { printf 'preamble\\n' >> "$CALLS"; }
gate_check_bash_floor() { :; }
gate_use_mise_tools() { printf 'tools:%s\\n' "$*" >> "$CALLS"; }
run_step() { printf 'step:%s\\n' "$1" >> "$CALLS"; }
`
    );
    writeFileSync(
      join(root, 'scripts/security-scan.sh'),
      'printf "security-scan:%s\\n" "$*" >> "$CALLS"\n'
    );
    writeFileSync(
      join(root, 'scripts/gate.mjs'),
      "import{appendFileSync}from'node:fs';appendFileSync(process.env.CALLS,'core\\n');"
    );
    const run = (entry: string): string[] => {
      writeFileSync(calls, '');
      const result = spawnSync('bash', [entry], {
        cwd: root,
        env: { ...process.env, FIXTURE_ROOT: root, CALLS: calls },
        encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);
      return readFileSync(calls, 'utf8').trim().split('\n');
    };
    // gate_begin_commit runs the staged secret scan, the offline workflow audit and staged Markdown.
    assert.deepEqual(run('.git-hooks/pre-commit'), [
      'tools:node gitleaks zizmor',
      'preamble',
      'step:bash floor',
      'step:lint',
    ]);
    assert.deepEqual(run('gate/run.sh'), [
      'tools:node uv zizmor gitleaks osv-scanner',
      'step:bash floor',
      'security-scan:zizmor',
      'step:gitleaks (range)',
      'security-scan:semgrep',
      'security-scan:osv',
      'security-scan:checkov',
      'core',
    ]);
    const packageJson = objectValue(
      JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    );
    assert.equal(objectValue(packageJson['scripts'])['gate'], 'bash gate/run.sh');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('staging a deletion preserves working content identity but changes candidate parity', () => {
  const f = fixture();
  try {
    rmSync(join(f.root, 'data.ts'));
    const before = sourceRows(f.root);
    assert.equal(candidateMatches(f.root, before), false);
    f.git('add', '-u');
    assert.deepEqual(sourceRows(f.root), before);
    assert.equal(candidateMatches(f.root, before), true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('an interrupted type check leaves no cache the source identity counts', () => {
  const f = fixture();
  try {
    // The repository's own ignore rules, as the gate reads them in a real checkout.
    writeFileSync(
      join(f.root, '.gitignore'),
      readFileSync(new URL('../.gitignore', import.meta.url), 'utf8')
    );
    f.git('add', '.gitignore');
    const before = f.capture().sourceDigest;

    // mypy writes its databases first and its own `*` ignore file only when the
    // run finishes, so an interrupted first pass leaves the databases unignored.
    const cache = join(f.root, '.mypy_cache', '3.11');
    mkdirSync(cache, { recursive: true });
    for (const name of ['cache.db', 'cache.db-shm', 'cache.db-wal']) {
      writeFileSync(join(cache, name), 'type-check cache\n');
    }
    assert.equal(f.capture().sourceDigest, before, 'An interrupted cache is not source');

    // The next complete run adds mypy's ignore file and rewrites the databases.
    writeFileSync(
      join(f.root, '.mypy_cache', '.gitignore'),
      '# Automatically created by mypy\n*\n'
    );
    writeFileSync(join(cache, 'cache.db'), 'rewritten type-check cache\n');
    assert.equal(f.capture().sourceDigest, before, 'A finished cache is not source either');

    // The rule stays narrow: a real Python source change still moves the identity.
    mkdirSync(join(f.root, 'scripts'));
    writeFileSync(join(f.root, 'scripts', 'encode.py'), 'print("frame")\n');
    assert.notEqual(f.capture().sourceDigest, before, 'Untracked Python source still counts');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('every gate stage writes generated caches in its issued artifact session', async () => {
  const f = fixture();
  try {
    const sessions: string[] = [];
    const cacheRunner = (...args: Parameters<StageRunner>) => {
      const options = args[2];
      const session = present(options.env['GEOROIDS_TEST_SESSION_DIR']);
      assert.match(session, /\.performance\/gate\/run\.[^/]+\/session-\d+$/u);
      assert.equal(session.startsWith(`${f.root}/`), true);
      sessions.push(session);
      mkdirSync(join(session, 'cache'), { recursive: true });
      writeFileSync(join(session, 'cache', 'generated'), args[1][1]);
      return f.run(...args);
    };
    const receipt = await runGate({
      root: f.root,
      capture: f.capture,
      run: cacheRunner,
      validateReview: f.validateReview,
      prepare: () => ({ status: 0, stdout: 'fixture tool preparation' }),
      environment: {},
    });
    assert.equal(new Set(sessions).size, STAGES.length);
    assert.equal(receipt.identity.sourceDigest, f.capture().sourceDigest);
    f.calls.length = 0;
    await runGate({
      root: f.root,
      capture: f.capture,
      run: cacheRunner,
      validateReview: f.validateReview,
      prepare: () => ({ status: 0, stdout: 'fixture tool preparation' }),
      environment: {},
    });
    assert.deepEqual([...f.calls], []);
    assert.equal(sessions.length, STAGES.length);
    assert.match(
      readFileSync(new URL('./client-build.ts', import.meta.url), 'utf8'),
      /GEOROIDS_TEST_SESSION_DIR/u
    );
    const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
    const consumer = join(f.root, 'consumer');
    const installation = join(consumer, 'node_modules');
    mkdirSync(installation, { recursive: true });
    // Keep the fixture installation real so a misplaced cache cannot write
    // through a node_modules directory link into the checkout under test.
    for (const name of readdirSync(join(sourceRoot, 'node_modules'))) {
      if (name.startsWith('.')) {
        continue;
      }
      symlinkSync(join(sourceRoot, 'node_modules', name), join(installation, name));
    }
    for (const name of [
      'package.json',
      'package-lock.json',
      'config/testing/vitest.ts',
      'config/testing/tooling.ts',
      'config/app/svelte.ts',
      'tests/viteSetup.ts',
      'tests/support/canvas.html',
      'src/utils/logLevel.ts',
      'tsconfig.json',
      'config/typescript/tsconfig.json',
    ]) {
      const target = join(consumer, name);
      mkdirSync(resolve(target, '..'), { recursive: true });
      writeFileSync(target, readFileSync(join(sourceRoot, name)));
    }
    writeFileSync(join(consumer, 'src/cache-proof.ts'), 'export const marker: number = 17;\n');
    for (const name of [
      'tests/unit/cache.test.ts',
      'tests/unit/components/cache.test.ts',
      'tests/integration/cache.test.ts',
    ]) {
      const target = join(consumer, name);
      mkdirSync(resolve(target, '..'), { recursive: true });
      const depth = name.includes('/components/') ? '../../../' : '../../';
      writeFileSync(
        target,
        `import { expect, test } from 'vitest';\nimport { marker } from '${depth}src/cache-proof';\ntest('loads the cached module', () => expect(marker).toBe(17));\n`
      );
    }
    const installedFiles = (
      directory: string,
      prefix = ''
    ): [string, ReturnType<typeof fileRecord>][] =>
      readdirSync(directory, { withFileTypes: true })
        .sort((left, right) => left.name.localeCompare(right.name))
        .flatMap((entry) => {
          const path = join(directory, entry.name);
          const name = prefix ? `${prefix}/${entry.name}` : entry.name;
          return entry.isDirectory() ? installedFiles(path, name) : [[name, fileRecord(path)]];
        });
    const originalFiles = installedFiles(installation);
    const issuedSession = join(f.root, '.performance/consumer-session');
    for (const issued of [true, false]) {
      const env = { ...process.env };
      delete env['GEOROIDS_TEST_SESSION_DIR'];
      if (issued) {
        env['GEOROIDS_TEST_SESSION_DIR'] = issuedSession;
      }
      const result = spawnSync(
        process.execPath,
        [
          join(sourceRoot, 'node_modules/vitest/vitest.mjs'),
          'run',
          '--config',
          'config/testing/vitest.ts',
          '--project',
          'unit',
          '--project',
          'components',
          '--project',
          'integration',
        ],
        { cwd: consumer, env, encoding: 'utf8' }
      );
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /3 passed/u);
      const moduleCache = issued
        ? join(issuedSession, 'cache/vitest-modules')
        : join(installation, '.vitest-cache');
      assert(existsSync(join(moduleCache, '_metadata.json')), moduleCache);
      assert(readdirSync(moduleCache).some((name) => /^[a-f0-9]{40}$/u.test(name)));
      if (issued) {
        assert.deepEqual(installedFiles(installation), originalFiles);
      }
    }
    // Execute the tooling configuration too: its caches must preserve the
    // installed tree just as the game projects do during an admitted gate.
    for (const [name, extension] of [
      ['code-integration-runner', 'mjs'],
      ['ci-contract', 'ts'],
      ['server-release-inputs', 'mjs'],
      ['dev-server', 'ts'],
      ['lint-policy', 'ts'],
    ]) {
      const target = join(consumer, 'scripts', `${name}.test.${extension}`);
      mkdirSync(resolve(target, '..'), { recursive: true });
      writeFileSync(
        target,
        "import { expect, test } from 'vitest';\nimport { marker } from '../src/cache-proof';\ntest('loads tooling code', () => expect(marker).toBe(17));\n"
      );
    }
    const beforeTooling = installedFiles(installation);
    const toolingSession = join(f.root, '.performance/tooling-consumer-session');
    const tooling = spawnSync(
      process.execPath,
      [
        join(sourceRoot, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--config',
        'config/testing/tooling.ts',
      ],
      {
        cwd: consumer,
        env: { ...process.env, GEOROIDS_TEST_SESSION_DIR: toolingSession },
        encoding: 'utf8',
      }
    );
    assert.ifError(tooling.error);
    assert.equal(tooling.status, 0, tooling.stdout + tooling.stderr);
    assert.match(tooling.stdout, /5 passed/u);
    assert.deepEqual(installedFiles(installation), beforeTooling);
    assert(existsSync(join(toolingSession, 'cache/tooling-vitest-modules/_metadata.json')));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

// This case spawns a nested Vitest run of this same file that excludes only
// itself, so it costs the sum of every other case here and every case added
// here is paid for twice. It measured 117.6s in a cloud sandbox against the
// 120000 default, which is why it carries its own ceiling; CI's runner is far
// cheaper, spending 98s on the whole check:actions step. The nested run is
// bounded below that ceiling so a hang reports as a spawn timeout carrying the
// child's output rather than an opaque one.
test('hostile inherited Git repository, index and config never affect parent state', {
  timeout: 240000,
}, () => {
  const f = fixture();
  try {
    f.git('config', '--local', 'fixture.guard', 'original');
    f.git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '-qm',
      'fixture'
    );
    const tracked = ['HEAD', 'index', 'config'].map((name): [string, Buffer] => [
      name,
      readFileSync(join(f.root, '.git', name)),
    ]);
    const childEnvironment = { ...process.env };
    // The child starts a new runner and receives its own worker identity.
    for (const key of Object.keys(childEnvironment)) {
      if (key.startsWith('VITEST')) {
        delete childEnvironment[key];
      }
    }
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)),
        'run',
        '--config',
        'config/testing/tooling.ts',
        'scripts/gate-contract.test.ts',
        '--reporter=verbose',
        '--testNamePattern=^(?!hostile inherited Git repository, index and config never affect parent state$)',
      ],
      {
        env: {
          ...childEnvironment,
          GIT_DIR: join(f.root, '.git'),
          GIT_WORK_TREE: f.root,
          GIT_INDEX_FILE: join(f.root, '.git/index'),
          GIT_CONFIG_COUNT: '1',
          GIT_CONFIG_KEY_0: 'fixture.guard',
          GIT_CONFIG_VALUE_0: 'hostile',
          GIT_CONFIG_GLOBAL: join(f.root, '.git/config'),
        },
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: 220000,
      }
    );
    if (result.error) {
      assert.fail(`${result.error.message}\n${result.stdout}${result.stderr}`);
    }
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /every gate stage writes generated caches/u);
    for (const [name, bytes] of tracked) {
      assert.deepEqual(readFileSync(join(f.root, '.git', name)), bytes);
    }
    assert.equal(
      readFileSync(join(f.root, 'data.ts'), 'utf8'),
      'export const tuning = { speed: 2, enabled: true };\n'
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('changed TypeScript symlink plus literal tuning requires every graph check', async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.root, 'a.ts'), 'export const a=1;');
    writeFileSync(join(f.root, 'b.ts'), 'export const b=1;');
    symlinkSync('a.ts', join(f.root, 'linked.ts'));
    f.git('add', '.');
    await f.gate();
    unlinkSync(join(f.root, 'linked.ts'));
    symlinkSync('b.ts', join(f.root, 'linked.ts'));
    writeFileSync(join(f.root, 'data.ts'), 'export const tuning = { speed: 3, enabled: true };\n');
    f.calls.length = 0;
    await f.gate();
    assert.ok(f.calls.includes('check:knip'));
    assert.ok(f.calls.includes('check:ts-prune'));
    assert.ok(f.calls.includes('check:members'));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('cache-hit final boundary rejects index-only candidate mutation', async () => {
  const f = fixture();
  try {
    await f.gate();
    let captures = 0;
    f.calls.length = 0;
    const capture = () => {
      const value = f.capture();
      if (++captures === 2) {
        f.git('rm', '--cached', 'data.ts');
      }
      return value;
    };
    await assert.rejects(
      () =>
        runGate({
          root: f.root,
          capture,
          run: f.run,
          validateReview: f.validateReview,
          prepare: () => ({ status: 0, stdout: 'fixture tool preparation' }),
          environment: {},
        }),
      /inputs changed/u
    );
    assert.deepEqual([...f.calls], []);
    assert.equal(candidateMatches(f.root, f.capture().source), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('malformed graph skip, classifier and witness metadata always force complete rerun', async () => {
  const f = fixture();
  try {
    await f.gate();
    const path = join(f.root, '.performance/gate/receipt.json');
    const original = readFileSync(path, 'utf8');
    const mutations: ((r: GateReceipt) => void)[] = [
      (r) => {
        for (const stage of r.stages) {
          stage.kind = 'literal-graph';
        }
        delete r.classifier;
        delete r.graphWitness;
      },
      (r) => {
        at(r.stages, 2).kind = 'literal-graph';
      },
      (r) => {
        delete r.classifier;
      },
      (r) => {
        at(r.graphArtifacts, 0).witness = '0'.repeat(64);
      },
      (r) => {
        at(r.graphArtifacts, 0).command = 'test';
      },
      (r) => {
        r.classifier = { kind: 'literal-only', witness: r.graphWitness };
      },
    ];
    for (const mutation of mutations) {
      const receipt = checkedReceipt(JSON.parse(original));
      mutation(receipt);
      writeFileSync(path, JSON.stringify(receipt));
      f.calls.length = 0;
      await f.gate();
      assert.equal(f.calls.length, STAGES.length);
    }
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('actual identity hashes hosted SHAs, npm config and resolved consumed file links', () => {
  const f = fixture();
  const external = mkdtempSync(join(tmpdir(), 'georoids-consumed-'));
  try {
    for (const name of ['bin', 'node_modules', 'home', 'home/etc']) {
      mkdirSync(join(f.root, name), { recursive: true });
    }
    for (const name of ['bash', 'git', 'uvx']) {
      writeFileSync(join(f.root, 'bin', name), name, { mode: 0o755 });
    }
    writeFileSync(
      join(f.root, 'bin/npm'),
      `console.log('userconfig='+(process.env.npm_config_userconfig||process.env.HOME+'/.npmrc'));console.log('globalconfig='+(process.env.npm_config_globalconfig||process.env.HOME+'/etc/npmrc'));`,
      { mode: 0o755 }
    );
    writeFileSync(
      join(f.root, '.gitignore'),
      '.performance/\nnode_modules/\nbin/\nhome/\n.env.local\n'
    );
    const pythonTools = runtimeIdentityFixture(f.root);
    const env = {
      PATH: join(f.root, 'bin'),
      HOME: join(f.root, 'home'),
      npm_execpath: pythonTools.cli,
      npm_node_execpath: process.execPath,
    };
    assert.ok(existsSync(pythonTools.python));
    const first = identity(f.root, env);
    f.git('add', '.');
    f.git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '-qm',
      'first build HEAD'
    );
    const committed = identity(f.root, env);
    assert.equal(committed.runtime, first.runtime);
    assert.notEqual(committed.buildHead, first.buildHead);
    assert.deepEqual(committed.source, first.source);
    f.git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '--allow-empty',
      '-qm',
      'second build HEAD'
    );
    assert.equal(identity(f.root, env).runtime, committed.runtime);
    assert.notEqual(identity(f.root, env).buildHead, committed.buildHead);
    for (const key of ['VERCEL_GIT_COMMIT_SHA', 'RAILWAY_GIT_COMMIT_SHA']) {
      assert.notEqual(identity(f.root, { ...env, [key]: '123' }).runtime, first.runtime);
    }
    const configs = [join(f.root, 'home/.npmrc'), join(f.root, 'home/etc/npmrc')];
    for (const path of configs) {
      const before = identity(f.root, env);
      writeFileSync(path, 'script-shell=/private/shell');
      assert.notEqual(identity(f.root, env).runtime, before.runtime);
    }
    const selected = join(external, 'npmrc');
    writeFileSync(selected, 'script-shell=/selected/one');
    const chosen = { ...env, npm_config_userconfig: selected };
    const selectedBefore = identity(f.root, chosen);
    writeFileSync(selected, 'script-shell=/selected/two');
    assert.notEqual(identity(f.root, chosen).runtime, selectedBefore.runtime);
    const tool = join(external, 'tool');
    writeFileSync(tool, 'one', { mode: 0o755 });
    symlinkSync(tool, join(f.root, 'node_modules/tool'));
    mkdirSync(join(f.root, 'node_modules/canonical'));
    writeFileSync(join(f.root, 'node_modules/canonical/payload'), 'canonical one');
    symlinkSync('canonical', join(f.root, 'node_modules/alias'));
    symlinkSync('..', join(f.root, 'node_modules/canonical/cycle'));
    const aliasBefore = identity(f.root, env);
    writeFileSync(join(f.root, 'node_modules/canonical/payload'), 'canonical two');
    assert.notEqual(identity(f.root, env).installation, aliasBefore.installation);
    symlinkSync('../canonical', join(f.root, 'node_modules/canonical/self'));
    assert.equal(identity(f.root, env).reusable, true);
    const linked = identity(f.root, env);
    writeFileSync(tool, 'two', { mode: 0o755 });
    assert.notEqual(identity(f.root, env).installation, linked.installation);
    const secret = join(external, 'env');
    writeFileSync(secret, 'PRIVATE=one');
    symlinkSync(secret, join(f.root, '.env.local'));
    const envBefore = identity(f.root, env);
    writeFileSync(secret, 'PRIVATE=two');
    const envAfter = identity(f.root, env);
    assert.notEqual(envAfter.runtime, envBefore.runtime);
    assert.equal(JSON.stringify(envAfter).includes('PRIVATE=two'), false);
    symlinkSync(external, join(f.root, 'node_modules/directory'));
    assert.throws(() => identity(f.root, env), /Unsupported installed directory link/u);
    unlinkSync(join(f.root, 'node_modules/directory'));
    assert.equal(
      identity(f.root, {
        ...env,
        npm_config_allow_scripts: 'a',
        npm_config_noproxy: 'localhost',
        npm_config_yes: 'true',
        npm_config_loglevel: 'silent',
      }).reusable,
      true
    );
    assert.equal(identity(f.root, { ...env, npm_config_unclassified: 'x' }).reusable, false);
    const biome = identity(f.root, {
      ...env,
      BIOME_CONFIG_PATH: join(external, 'missing-policy.jsonc'),
    });
    assert.equal(biome.reusable, false);
    assert.notEqual(biome.runtime, identity(f.root, env).runtime);
    assert.ok(biome.unknown.includes('BIOME_CONFIG_PATH'));
    assert.equal(identity(f.root, { ...env, BIOME_UNKNOWN_OVERRIDE: 'x' }).reusable, false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
    rmSync(external, { recursive: true, force: true });
  }
});

test('missing mandatory unit stage fails independent battery assertion', async () => {
  const f = fixture();
  const index = STAGES.findIndex(([, command]) => command === 'test');
  const [removed] = STAGES.splice(index, 1);
  assert.ok(removed);
  try {
    await f.gate();
    assert.throws(() =>
      assert.deepEqual(
        STAGES.map(([, command]) => command),
        REQUIRED_COMMANDS
      )
    );
    assert.throws(() => assert.deepEqual(f.calls, REQUIRED_COMMANDS));
  } finally {
    STAGES.splice(index, 0, removed);
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('cold pinned archive bootstrap precedes capture and failure cannot consume prior proof', async () => {
  const f = fixture();
  try {
    mkdirSync(join(f.root, 'scripts'));
    mkdirSync(join(f.root, 'node_modules'));
    writeFileSync(join(f.root, '.gitignore'), '.performance/\nnode_modules/\n');
    const archive = join(f.root, 'node_modules/pinned-archive.tar.gz');
    writeFileSync(
      join(f.root, 'scripts/check-actions.sh'),
      `#!/usr/bin/env bash\nset -euo pipefail\nif [[ ! -f node_modules/pinned-archive.tar.gz ]]; then printf 'pinned bytes' > node_modules/pinned-archive.tar.gz; fi\necho canonical-helper-prepared\n`
    );
    f.git('add', '.');
    const capture = () => {
      const result = f.capture();
      assert.equal(readFileSync(archive, 'utf8'), 'pinned bytes');
      return { ...result, installation: digest(readFileSync(archive)) };
    };
    const options = {
      root: f.root,
      capture,
      run: f.run,
      validateReview: f.validateReview,
      environment: process.env,
    };
    const first = await runGate(options);
    assert.deepEqual(f.calls, REQUIRED_COMMANDS);
    assert.match(readFileSync(first.bootstrap.artifact, 'utf8'), /canonical-helper-prepared/u);
    f.calls.length = 0;
    await runGate(options);
    assert.deepEqual([...f.calls], []);
    const path = join(f.root, '.performance/gate/receipt.json');
    const prior = readFileSync(path, 'utf8');
    await assert.rejects(
      () =>
        runGate({
          ...options,
          prepare: () => ({ status: 9, stdout: 'bootstrap failed diagnostics' }),
        }),
      /tool preparation failed/u
    );
    assert.deepEqual([...f.calls], []);
    assert.equal(readFileSync(path, 'utf8'), prior);
    const preparationHomes = readdirSync(join(f.root, '.performance/gate')).filter((name) =>
      name.startsWith('prepare.')
    );
    assert.ok(
      preparationHomes.some((name) =>
        readFileSync(join(f.root, '.performance/gate', name, 'output.log'), 'utf8').includes(
          'bootstrap failed diagnostics'
        )
      )
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('candidate index parity reads large tracked binary assets without pipe truncation', () => {
  const f = fixture();
  try {
    const path = join(f.root, 'large-music.bin');
    const payload = Buffer.alloc(4 * 1024 * 1024, 0x63);
    writeFileSync(path, payload);
    f.git('add', '.');
    assert.equal(candidateMatches(f.root, sourceRows(f.root)), true);
    payload[payload.length - 1] = 0x64;
    writeFileSync(path, payload);
    assert.equal(candidateMatches(f.root, sourceRows(f.root)), false);
    f.git('add', '.');
    assert.equal(candidateMatches(f.root, sourceRows(f.root)), true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('Git boundary failures retain bounded exit, signal, error and stderr diagnostics', () => {
  const root = mkdtempSync(join(tmpdir(), 'georoids-git-error-'));
  try {
    assert.throws(
      () => sourceRows(root),
      /git ls-files failed \(exit=128, signal=none, error=none\): fatal: not a git repository/u
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Each behavior owns its checkout and configuration. Keep per-launch watchdogs
// separate from the case watchdog, rather than accumulating every mode in one case.
function runtimeFixture(t: TestContext) {
  const f = fixture();
  t.onTestFinished(() => rmSync(f.root, { recursive: true, force: true }));
  const home = mkdtempSync(join(tmpdir(), 'georoids-runtime-home-'));
  t.onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(f.root, 'scripts'));
  writeFileSync(
    join(f.root, 'scripts/repo-python.sh'),
    readFileSync(new URL('./repo-python.sh', import.meta.url))
  );
  mkdirSync(join(f.root, 'bin'));
  mkdirSync(join(f.root, 'node_modules'));
  writeFileSync(join(f.root, '.gitignore'), '.performance/\nnode_modules/\nbin/\n');
  writeFileSync(join(f.root, 'package.json'), '{"name":"owned-runtime-fixture","private":true}');
  const gitTool = join(f.root, 'bin/git');
  writeFileSync(gitTool, '#!/bin/sh\nexec /usr/bin/git "$@"\n', { mode: 0o755 });
  // This fixture exercises the production launcher's JavaScript ESM entrypoint
  // and npm CLI selection. Keep those input module formats while the driver is TS.
  const probe = join(f.root, 'probe.mjs');
  writeFileSync(
    probe,
    `
    import {canonicalEnvironment} from ${JSON.stringify(new URL('./gate-runtime.mjs', import.meta.url).href)};
    import {identity} from ${JSON.stringify(new URL('./gate-receipt.mjs', import.meta.url).href)};
    import {verifyChild} from ${JSON.stringify(new URL('./validation-admission.mjs', import.meta.url).href)};
    verifyChild(process.cwd(), 'checkout');
    // Checked as received from the launcher, before this probe's own cleanup.
    const incoming = { ...process.env };
    for (const key of ['NODE_PATH','NODE_REPL_NODE_MODULE_DIRS','NODE_REPL_TRUSTED_CODE_PATHS','NODE_REPL_TRUSTED_SERVICES']) {
      if (Object.hasOwn(incoming, key)) throw new Error('Host-only variable '+key+' reached validation execution');
    }
    const present = ['NODE_EXTRA_CA_CERTS','NPM_CONFIG_USERCONFIG','npm_config_https_proxy']
      .filter((key) => Object.hasOwn(incoming, key));
    const env = canonicalEnvironment(process.cwd(), process.env);
    process.env.PATH = env.PATH;
    for (const key of Object.keys(process.env)) {
      if (!Object.hasOwn(env, key)) delete process.env[key];
    }
    const r=identity(process.cwd(), env);
    console.log(JSON.stringify({runtime:r.runtime, source:r.sourceDigest, installation:r.installation,
      reusable:r.reusable, unknown:r.unknown, present}));
  `
  );
  const launcher = join(f.root, 'launcher.mjs');
  writeFileSync(
    launcher,
    `
    import {validationLaunch} from ${JSON.stringify(new URL('./gate-runtime.mjs', import.meta.url).href)};
    import {runAdmitted} from ${JSON.stringify(new URL('./validation-admission.mjs', import.meta.url).href)};
    const launch = await validationLaunch(process.cwd(), process.env, ${JSON.stringify(probe)});
    process.exitCode = await runAdmitted('checkout', launch.command, {
      root: process.cwd(), environment: launch.environment,
    });
  `
  );
  const admittedParent = join(f.root, 'admitted-parent.mjs');
  writeFileSync(
    admittedParent,
    `
    import {runAdmitted} from ${JSON.stringify(new URL('./validation-admission.mjs', import.meta.url).href)};
    process.exitCode = await runAdmitted('checkout', [process.execPath, ${JSON.stringify(launcher)}], { root: process.cwd() });
  `
  );
  const base: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith('GIT_') &&
        !key.startsWith('GEOROIDS_') &&
        !key.startsWith('NODE_') &&
        !key.startsWith('VITEST') &&
        !key.startsWith('VITE_') &&
        !/^npm_config_/iu.test(key)
    )
  );
  Object.assign(base, {
    HOME: home,
    XDG_CONFIG_HOME: join(home, 'xdg'),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    NODE_REPL_NODE_MODULE_DIRS: 'fixture-only-modules',
    NODE_REPL_TRUSTED_CODE_PATHS: 'fixture-only-paths',
    NODE_REPL_TRUSTED_SERVICES: 'fixture-only-services',
    PATH: `${join(f.root, 'bin')}:${process.env['PATH']}`,
  });
  const core = spawnSync('/usr/bin/git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  function launch(environment: NodeJS.ProcessEnv, nested = false, admitted = false) {
    const command = nested
      ? lifecycleCommand(f.root, environment, launcher)
      : [process.execPath, admitted ? admittedParent : launcher];
    const result = spawnSync(present(command[0]), command.slice(1), {
      cwd: f.root,
      env: environment,
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.equal(result.status, 0, result.stderr);
    return runtimeProbe(result.stdout.slice(result.stdout.indexOf('{')));
  }
  return { ...f, base, core, launch, probe, gitTool };
}

function runtimeProxy(f: ReturnType<typeof runtimeFixture>) {
  const proxyVariables = cloudProxyEnvironment(f.root);
  mkdirSync(join(f.root, '.performance'), { recursive: true });
  writeFileSync(proxyVariables.NPM_CONFIG_USERCONFIG, 'loglevel=warn\n');
  writeFileSync(proxyVariables.NODE_EXTRA_CA_CERTS, 'fixture CA bundle\n');
  const proxied: NodeJS.ProcessEnv = { ...f.base, ...proxyVariables };
  return { proxyVariables, proxied };
}

test('manual, nested, admitted and hook launches preserve canonical inputs and PATH selection', (t) => {
  const f = runtimeFixture(t);
  const { base, core, launch } = f;
  const direct = launch(base);
  assert.equal(direct.reusable, true, JSON.stringify(direct.unknown));
  assert.deepEqual(launch(base, true), direct);
  assert.deepEqual(
    launch(base, false, true),
    direct,
    'an admitted parent retains its authenticated authority'
  );
  assert.deepEqual(
    launch({
      ...base,
      NODE_REPL_NODE_MODULE_DIRS: 'different-modules',
      NODE_REPL_TRUSTED_CODE_PATHS: 'different-paths',
      NODE_REPL_TRUSTED_SERVICES: 'different-services',
    }),
    direct
  );
  assert.deepEqual(launch({ ...base, GIT_PREFIX: '', PATH: `${core}:${base['PATH']}` }), direct);
  assert.notEqual(
    launch({ ...base, PATH: `${core}:${base['PATH']}` }).runtime,
    direct.runtime,
    'an intentional non-hook Git backend selection remains distinct'
  );
  assert.notEqual(
    launch({ ...base, PATH: `${base['PATH']}:${join(f.root, 'extra-path')}` }).runtime,
    direct.runtime
  );
});

test('system TLS trust survives every launch mode and changes runtime identity', (t) => {
  const f = runtimeFixture(t);
  const { base, core, launch } = f;
  const direct = launch(base);
  // Claude desktop sets Node's system TLS trust; every launch keeps and digests it.
  const systemCa: NodeJS.ProcessEnv = { ...base, NODE_USE_SYSTEM_CA: '1' };
  const trusted = launch(systemCa);
  assert.equal(trusted.reusable, true, JSON.stringify(trusted.unknown));
  assert.deepEqual(launch(systemCa, true), trusted);
  assert.deepEqual(launch(systemCa, false, true), trusted);
  assert.deepEqual(
    launch({ ...systemCa, GIT_PREFIX: '', PATH: `${core}:${systemCa['PATH']}` }),
    trusted
  );
  assert.notEqual(trusted.runtime, direct.runtime);
  assert.notEqual(launch({ ...base, NODE_USE_SYSTEM_CA: '0' }).runtime, trusted.runtime);
});

test('proxy inputs survive every launch mode and selected CA paths retain identity', (t) => {
  const f = runtimeFixture(t);
  const { base, core, launch } = f;
  const { proxyVariables, proxied } = runtimeProxy(f);
  const direct = launch(base);
  for (const [key, value] of Object.entries(proxyVariables)) {
    const alone = launch({ ...base, [key]: value });
    assert.equal(alone.reusable, true, `${key}: ${JSON.stringify(alone.unknown)}`);
    assert.deepEqual(alone.present, [key], `${key} stays in execution`);
    assert.notEqual(alone.runtime, direct.runtime, `${key} enters the runtime digest`);
  }
  const cloud = launch(proxied);
  assert.equal(cloud.reusable, true, JSON.stringify(cloud.unknown));
  assert.deepEqual(cloud.present, Object.keys(proxyVariables));
  // The proxy rotates its CA bundle; only the selected path is digested.
  writeFileSync(proxyVariables.NODE_EXTRA_CA_CERTS, 'rotated fixture CA bundle\n');
  assert.deepEqual(launch(proxied), cloud);
  assert.deepEqual(launch(proxied, true), cloud);
  assert.deepEqual(launch(proxied, false, true), cloud);
  assert.deepEqual(
    launch({ ...proxied, GIT_PREFIX: '', PATH: `${core}:${proxied['PATH']}` }),
    cloud
  );
  assert.notEqual(cloud.runtime, direct.runtime);
  assert.notEqual(
    launch({ ...proxied, npm_config_https_proxy: 'http://other-proxy.invalid:3128' }).runtime,
    cloud.runtime
  );
});

test('global module paths stay excluded while selected npm config bytes change identity', (t) => {
  const f = runtimeFixture(t);
  const { base, launch } = f;
  const { proxyVariables, proxied } = runtimeProxy(f);
  const cloud = launch(proxied);
  // Its global module path never reaches execution, so neither its value nor the
  // packages it names can alter or reuse a validation runtime.
  assert.deepEqual(launch({ ...proxied, NODE_PATH: join(f.root, 'global-modules') }), cloud);
  assert.deepEqual(launch({ ...proxied, NODE_PATH: join(f.root, 'other-modules') }, true), cloud);
  // The uppercase npm user config selection is consumed by its bytes, as npm reads it.
  writeFileSync(proxyVariables.NPM_CONFIG_USERCONFIG, 'loglevel=error\n');
  assert.notEqual(launch(proxied).runtime, cloud.runtime);
  mkdirSync(join(f.root, '.performance'), { recursive: true });
  const config = join(f.root, '.performance/config.npmrc');
  writeFileSync(config, 'loglevel=warn\n');
  const selected = { ...base, npm_config_userconfig: config };
  const before = launch(selected);
  writeFileSync(config, 'loglevel=error\n');
  assert.notEqual(launch(selected).runtime, before.runtime);
});

test('selected Git bytes and installed payload bytes invalidate runtime evidence', (t) => {
  const f = runtimeFixture(t);
  const { base, launch, gitTool } = f;
  const direct = launch(base);
  writeFileSync(gitTool, '#!/bin/sh\n# changed selected tool bytes\nexec /usr/bin/git "$@"\n', {
    mode: 0o755,
  });
  assert.notEqual(launch(base).runtime, direct.runtime);
  writeFileSync(join(f.root, 'node_modules/payload'), 'changed installed bytes');
  assert.notEqual(launch(base).installation, direct.installation);
});

test('unknown overrides and invalid launch configuration fail closed', (t) => {
  const f = runtimeFixture(t);
  const { base, launch, probe } = f;
  const unknown = launch({ ...base, GEOROIDS_UNCLASSIFIED_INPUT: 'enabled' });
  assert.equal(unknown.reusable, false);
  assert(unknown.unknown.includes('GEOROIDS_UNCLASSIFIED_INPUT'));
  const viteUnknown = launch({ ...base, VITE_WEBSOCKET_URL: 'wss://fixture.invalid' });
  assert.equal(viteUnknown.reusable, false);
  assert(viteUnknown.unknown.includes('VITE_WEBSOCKET_URL'));
  const replUnknown = launch({ ...base, NODE_REPL_NEW_OVERRIDE: 'enabled' });
  assert.equal(replUnknown.reusable, false);
  assert(replUnknown.unknown.includes('NODE_REPL_NEW_OVERRIDE'));
  writeFileSync(join(f.root, 'package.json'), '{"scripts":{"env":"echo bypass"}}');
  assert.throws(() => lifecycleCommand(f.root, base, probe), /built-in env/u);
  writeFileSync(join(f.root, 'package.json'), '{"scripts":{"preenv":"echo unexpected"}}');
  assert.throws(() => lifecycleCommand(f.root, base, probe), /built-in env/u);
  assert.throws(
    () => canonicalEnvironment(f.root, { ...base, PATH: join(f.root, 'missing-bin') }),
    /Cannot identify Git hook runtime/u
  );
});

test('npm wrappers and basename-sensitive multiplexers retain launch identity until replaced', (t) => {
  const f = runtimeFixture(t);
  const { base, core, launch } = f;
  // Tool managers can expose npm as a shell wrapper around the actual CLI.
  const beforeWrapper = launch(base);
  const installedNpm = present(base['PATH'])
    .split(':')
    .map((path) => join(path, 'npm'))
    .find(existsSync);
  assert(installedNpm);
  // Make the backing tool basename-sensitive on every host, including CI.
  const backingDirectory = join(f.root, 'bin/backing');
  mkdirSync(backingDirectory);
  const originalNpm = join(backingDirectory, 'npm');
  const quotedInstalledNpm = `'${resolve(installedNpm).replaceAll("'", "'\\''")}'`;
  writeFileSync(
    join(backingDirectory, 'tool-multiplexer'),
    `#!/bin/sh\ncase "\${0##*/}" in npm) exec ${quotedInstalledNpm} "$@" ;; *) exit 92 ;; esac\n`,
    { mode: 0o755 }
  );
  symlinkSync('tool-multiplexer', originalNpm);
  const quotedNpm = `'${resolve(originalNpm).replaceAll("'", "'\\''")}'`;
  writeFileSync(join(f.root, 'bin/npm'), `#!/bin/sh\nexec ${quotedNpm} "$@"\n`, {
    mode: 0o755,
  });
  const wrapped = launch(base);
  assert.equal(wrapped.reusable, true, JSON.stringify(wrapped.unknown));
  assert.notEqual(wrapped.runtime, beforeWrapper.runtime);
  assert.deepEqual(launch(base, true), wrapped);
  assert.deepEqual(launch({ ...base, GIT_PREFIX: '', PATH: `${core}:${base['PATH']}` }), wrapped);
  // Multiplexer shims choose the tool from the invoked symlink's basename.
  const npmShim = join(f.root, 'bin/npm');
  const multiplexer = join(f.root, 'bin/tool-multiplexer');
  writeFileSync(
    multiplexer,
    `#!/bin/sh\ncase "\${0##*/}" in npm) exec ${quotedNpm} "$@" ;; *) exit 91 ;; esac\n`,
    { mode: 0o755 }
  );
  unlinkSync(npmShim);
  symlinkSync('tool-multiplexer', npmShim);
  const multiplexed = launch(base);
  assert.equal(multiplexed.reusable, true, JSON.stringify(multiplexed.unknown));
  assert.deepEqual(launch(base, true), multiplexed);
  assert.deepEqual(
    launch({ ...base, GIT_PREFIX: '', PATH: `${core}:${base['PATH']}` }),
    multiplexed
  );
  writeFileSync(multiplexer, `${readFileSync(multiplexer, 'utf8')}# changed target bytes\n`);
  assert.notEqual(
    launch(base).runtime,
    multiplexed.runtime,
    'a shim target replacement invalidates prior runtime evidence'
  );
});

test('stalled npm script-shell setup is owned, cancelled and cleaned without exposing captured environment', async () => {
  for (const fault of ['timeout', 'interruption', 'overflow', 'resistant']) {
    const f = fixture();
    const records: [string, string] = [join(f.root, 'shell.json'), join(f.root, 'descendant.json')];
    let driver: ChildProcessByStdio<null, Readable, Readable> | undefined;
    let completed: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined;
    const live = (record: { pid: number; start: string }) => {
      const start = spawnSync('ps', ['-p', String(record.pid), '-o', 'lstart='], {
        encoding: 'utf8',
      }).stdout.trim();
      const state = spawnSync('ps', ['-p', String(record.pid), '-o', 'stat='], {
        encoding: 'utf8',
      }).stdout.trim();
      return start === record.start && state && !state.includes('Z');
    };
    try {
      writeFileSync(join(f.root, 'package.json'), '{"private":true}');
      const privateValue = 'fixture-private-environment-value';
      const report = `const fs = require('node:fs');
        const start = require('node:child_process').spawnSync('ps', ['-p', String(process.pid), '-o', 'lstart='], {encoding:'utf8'}).stdout.trim();
        if (process.env.TERM_RESISTANT === '1') process.on('SIGTERM', () => {});
        fs.writeFileSync(process.argv[1] + '.tmp', JSON.stringify({pid:process.pid,start}));
        fs.renameSync(process.argv[1] + '.tmp', process.argv[1]);
        setInterval(() => {}, 1000);`;
      // npm script-shell executes a CommonJS shebang, including inherited streams.
      // Preserve this explicit runtime input format for cancellation/identity proof.
      const shell = join(f.root, 'stalled-shell.cjs');
      writeFileSync(
        shell,
        `#!${process.execPath}
        const fs = require('node:fs');
        const cp = require('node:child_process');
        if (process.env.TERM_RESISTANT === '1') process.on('SIGTERM', () => {});
        const start = cp.spawnSync('ps', ['-p', String(process.pid), '-o', 'lstart='], {encoding:'utf8'}).stdout.trim();
        fs.writeFileSync(${JSON.stringify(`${records[0]}.tmp`)}, JSON.stringify({pid:process.pid,start}));
        fs.renameSync(${JSON.stringify(`${records[0]}.tmp`)}, ${JSON.stringify(records[0])});
        cp.spawn(process.execPath, ['-e', ${JSON.stringify(report)}, ${JSON.stringify(records[1])}], {stdio:'inherit'});
        process.stdout.write(${JSON.stringify(privateValue)});
        if (${JSON.stringify(fault)} === 'overflow') {
          const timer = setInterval(() => {
            if (fs.existsSync(${JSON.stringify(records[1])})) {
              clearInterval(timer); process.stdout.write(Buffer.alloc(5 * 1024 * 1024, 120));
            }
          }, 10);
        }
        setInterval(() => {}, 1000);
      `,
        { mode: 0o755 }
      );
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) =>
            !key.startsWith('GIT_') && !key.startsWith('GEOROIDS_') && !key.startsWith('VITEST')
        )
      );
      Object.assign(env, {
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        npm_config_script_shell: shell,
      });
      const preload = join(f.root, 'controlled-deadline.mjs');
      const deadlineArmed = join(f.root, 'deadline-armed');
      const deadlineAdvance = join(f.root, 'advance-deadline');
      writeFileSync(
        preload,
        `import fs from 'node:fs';
        const schedule = globalThis.setTimeout, cancel = globalThis.clearTimeout;
        const controlled = {}; let deadline;
        globalThis.setTimeout = (callback, ms, ...args) => {
          if (${JSON.stringify(fault)} === 'timeout' && ms === 1000) {
            deadline = () => callback(...args);
            fs.writeFileSync(${JSON.stringify(deadlineArmed)}, '');
            return controlled;
          }
          return schedule(callback, ${JSON.stringify(fault)} === 'resistant' && ms === 45000 ? 100 : ms, ...args);
        };
        globalThis.clearTimeout = (timer) => timer === controlled ? (deadline = undefined) : cancel(timer);
        const poll = setInterval(() => {
          if (deadline && fs.existsSync(${JSON.stringify(deadlineAdvance)})) {
            const fire = deadline; deadline = undefined; fire();
          }
        }, 10);
        poll.unref();`
      );
      if (fault === 'resistant') {
        env['TERM_RESISTANT'] = '1';
      }
      driver = spawn(
        process.execPath,
        [
          ...(['timeout', 'resistant'].includes(fault) ? ['--import', preload] : []),
          '--input-type=module',
          '-e',
          `
        import {validationLaunch} from ${JSON.stringify(new URL('./gate-runtime.mjs', import.meta.url).href)};
        try {
          await validationLaunch(process.cwd(), process.env, 'unused-after-setup-failure', {timeoutMs:${fault === 'timeout' ? 1000 : 20000}});
          process.exitCode = 2;
        } catch(error) { console.error(error.message); process.exitCode = 1; }
      `,
        ],
        { cwd: f.root, env, stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let output = '';
      driver.stdout.on('data', (chunk) => {
        output += chunk;
      });
      driver.stderr.on('data', (chunk) => {
        output += chunk;
      });
      completed = new Promise((accept) =>
        present(driver).once('close', (code, signal) => accept({ code, signal }))
      );
      const deadline = Date.now() + 8000;
      const ready = () =>
        records.every(existsSync) && (fault !== 'timeout' || existsSync(deadlineArmed));
      while (!ready()) {
        const readiness: string = `fault=${fault}; shell=${existsSync(records[0])}; descendant=${existsSync(records[1])}; deadline=${existsSync(deadlineArmed)}; driverExit=${driver.exitCode}; driverSignal=${driver.signalCode}`;
        assert(
          driver.exitCode === null && driver.signalCode === null,
          `owned setup exited before readiness: ${readiness}`
        );
        assert(Date.now() < deadline, `owned setup readiness deadline: ${readiness}`);
        await delay(10);
      }
      const owned = records.map((path) => birthRecord(JSON.parse(readFileSync(path, 'utf8'))));
      if (fault === 'timeout') {
        writeFileSync(deadlineAdvance, '');
      }
      if (fault === 'interruption' || fault === 'resistant') {
        driver.kill('SIGTERM');
      }
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const result = await Promise.race([
        completed,
        new Promise<never>((_, reject) => {
          watchdog = setTimeout(
            () => reject(new Error('owned setup supervisor did not close')),
            8000
          );
        }),
      ]).finally(() => clearTimeout(watchdog));
      assert.equal(result.code, 1, output);
      assert.equal(result.signal, null);
      if (fault === 'resistant') {
        assert.match(output, /Validation cleanup is unproven/u);
        assert.match(output, /Preserved checkout ownership/u);
        assert.equal(output.includes(privateValue), false);
        for (const record of owned) {
          assert.equal(Boolean(live(record)), true);
        }
        assert.equal(existsSync(join(f.root, '.git/georoids-validation-checkout.lock')), true);
        const retry = spawnSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `
          import {validationLaunch} from ${JSON.stringify(new URL('./gate-runtime.mjs', import.meta.url).href)};
          try { await validationLaunch(process.cwd(), process.env, 'never-issued'); }
          catch(error) { console.error(error.message); process.exitCode = 1; }
        `,
          ],
          { cwd: f.root, env, encoding: 'utf8', timeout: 5000 }
        );
        assert.equal(retry.status, 1);
        assert.match(retry.stderr, /Checkout validation already owned/u);
        continue;
      }
      assert.match(
        output,
        new RegExp(`exit=${fault === 'timeout' ? 124 : fault === 'interruption' ? 143 : 1}`, 'u')
      );
      assert.equal(
        output.includes(privateValue),
        false,
        'captured environment never reaches diagnostics'
      );
      for (const record of owned) {
        assert.equal(Boolean(live(record)), false, 'owned setup descendants are stopped');
      }
      assert.equal(existsSync(join(f.root, '.git/georoids-validation-checkout.lock')), false);
    } finally {
      // Only fixture processes whose recorded birth still matches may be stopped.
      const lock = join(f.root, '.git/georoids-validation-checkout.lock/children');
      if (existsSync(lock)) {
        for (const name of readdirSync(lock)) {
          const value = objectValue(JSON.parse(readFileSync(join(lock, name), 'utf8')))['command'];
          const command = value === undefined || value === null ? undefined : birthRecord(value);
          if (command && live(command)) {
            process.kill(command.pid, 'SIGKILL');
          }
        }
      }
      for (const path of records.filter(existsSync)) {
        const record = birthRecord(JSON.parse(readFileSync(path, 'utf8')));
        if (live(record)) {
          process.kill(record.pid, 'SIGKILL');
        }
      }
      if (driver && driver.exitCode === null && driver.signalCode === null) {
        driver.kill('SIGTERM');
      }
      if (await completed) {
        await completed;
      }
      rmSync(f.root, { recursive: true, force: true });
    }
  }
});
