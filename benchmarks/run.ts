import assert from 'node:assert/strict';
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  type FileHandle,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  readlink,
  rm,
  symlink,
} from 'node:fs/promises';
import { cpus, hostname, platform, release, totalmem } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  canonicalJson,
  compareMeasurements,
  type MeasurementPair,
  validateMeasurement,
} from './results';
import { errorRecord, sampleOptions, writeJson } from './sample';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const GIT_COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/u;
type Command =
  | { mode: 'measure'; revision: string }
  | { mode: 'compare'; baseline: string; candidate: string };

const HARNESS_PATHS = ['benchmarks', 'tests/unit/network/snapshotFixture.ts'];
const GENERATED = new Set(['.git', 'node_modules', 'logs', 'dist', 'coverage', '.cache', '.vite']);

export function parseArguments(argv: readonly string[]) {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      revision: { type: 'string' },
      baseline: { type: 'string' },
      candidate: { type: 'string' },
      seed: { type: 'string' },
      viewport: { type: 'string' },
      renderer: { type: 'string' },
      scene: { type: 'string' },
      dpr: { type: 'string' },
      'chromium-gpu': { type: 'boolean', default: false },
    },
  });
  assert.equal(positionals.length, 2, 'Usage: benchmark <measure|compare> <kind> [options]');
  const options = sampleOptions(
    positionals[1],
    values.seed,
    values.viewport,
    values.renderer,
    values.dpr,
    values['chromium-gpu'],
    values.scene
  );
  const mode = positionals[0];
  if (mode === 'measure') {
    assert(
      values.revision && !values.baseline && !values.candidate,
      'measure requires only --revision'
    );
    const command: Command = { mode, revision: values.revision };
    return { ...options, command };
  }
  assert(mode === 'compare', 'Expected measure or compare');
  assert(options.kind !== 'transport', 'Transport is single-revision only');
  assert(
    options.kind !== 'wire-ledger',
    'Wire ledger is a single-revision byte diagnostic, not a timing comparison'
  );
  assert(
    values.baseline && values.candidate && !values.revision,
    'compare requires --baseline and --candidate'
  );
  const command: Command = { mode, baseline: values.baseline, candidate: values.candidate };
  return { ...options, command };
}

function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
      return false;
    }
    throw error;
  }
}

// ps(1) STAT is one run-state letter followed by modifier flags, and only a
// leading Z marks a zombie. Anything else in a measured group's row is not a
// state this harness can trust, so it fails inspection rather than reading as
// an exit (which would skip the forced cleanup) or as a live process.
const PROCESS_STATE =
  process.platform === 'darwin' ? /^[IRSTUZ][+<>AELNSVWXs]*$/u : /^[DIPRSTtWXZ][<NLsl+]*$/u;

function groupRunning(group: number): boolean {
  // kill(..., 0) also succeeds for zombies retained by a container's init.
  // Those processes have exited; only a live group member blocks cleanup.
  const scoped = process.platform === 'darwin';
  const result = spawnSync(
    'ps',
    scoped ? ['-g', String(group), '-o', 'pgid=,stat='] : ['-axo', 'pgid=,stat='],
    { encoding: 'utf8', timeout: 5_000 }
  );
  const stderr = result.stderr ?? '';
  const absent = scoped && result.status === 1 && result.stdout === '' && result.stderr === '';
  assert(
    (result.status === 0 || absent) && !result.error && !result.signal && !stderr.trim(),
    `Cannot inspect measurement process group ${group}: ${JSON.stringify({
      status: result.status,
      signal: result.signal,
      error: result.error?.message,
      stderr: stderr.trim().slice(0, 500),
    })}`
  );
  return result.stdout
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [, groupText, state] = line.trim().match(/^(\d+)\s+(\S+)$/u) ?? [];
      assert(
        groupText !== undefined && state !== undefined,
        'Malformed measurement process group inspection'
      );
      assert(!scoped || Number(groupText) === group, 'Unexpected measurement process group');
      assert(
        Number(groupText) !== group || PROCESS_STATE.test(state),
        `Malformed measurement process state ${JSON.stringify(state.slice(0, 20))}`
      );
      return { group: Number(groupText), state };
    })
    .some((entry) => entry.group === group && !entry.state.startsWith('Z'));
}

/** Logs go straight to exclusive files; an aborted command cannot leave its process group running. */
export function commands(directory: string, signal: AbortSignal) {
  let sequence = 0;
  return async (
    program: string,
    args: string[],
    cwd = ROOT,
    timeoutMs = 30_000,
    allowNonZero = false
  ) => {
    signal.throwIfAborted();
    const prefix = join(directory, `command-${++sequence}`);
    const failures: unknown[] = [];
    const logs: FileHandle[] = [];
    let child: ChildProcess | undefined;
    try {
      const stdout = await open(`${prefix}.stdout.log`, 'wx');
      logs.push(stdout);
      const stderr = await open(`${prefix}.stderr.log`, 'wx');
      logs.push(stderr);
      child = spawn(program, args, {
        cwd,
        detached: true,
        stdio: ['ignore', stdout.fd, stderr.fd],
        env: {
          ...process.env,
          CI: '1',
          NODE_ENV: 'production',
          SERVER_LOG_LEVEL: 'error',
          npm_config_audit: 'false',
          npm_config_fund: 'false',
        },
      });
      const [code, exitSignal] = await once(child, 'exit', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      assert(
        exitSignal === null && (allowNonZero || code === 0),
        `${program} exited with ${code ?? exitSignal}`
      );
      assert(!child.pid || !groupRunning(child.pid), `${program} left child processes running`);
    } catch (error) {
      failures.push(error);
    } finally {
      try {
        if (child?.pid && signalGroup(child.pid, 'SIGTERM')) {
          // Inspection failure cannot strand the group we just spawned. Keep
          // that failure, then force owned cleanup unless exit was observed.
          let needsForce = true;
          try {
            const gracefulDeadline = Date.now() + 2_000;
            while (groupRunning(child.pid) && Date.now() < gracefulDeadline) {
              await delay(20);
            }
            needsForce = groupRunning(child.pid);
          } catch (error) {
            failures.push(error);
          }
          if (needsForce) {
            // Poll the direct child's recorded exit rather than wait on an
            // event with its own timer: a refused SIGKILL then leaves nothing
            // pending to reject later, and one deadline covers both the exit
            // status the record needs and every other member of the group.
            const owned = child;
            const pid = child.pid;
            const exited = () => owned.exitCode !== null || owned.signalCode !== null;
            signalGroup(pid, 'SIGKILL');
            const forcedDeadline = Date.now() + 10_000;
            while (!exited() || groupRunning(pid)) {
              assert(
                Date.now() < forcedDeadline,
                exited()
                  ? `Process group ${pid} survived SIGKILL`
                  : `${program} (pid ${pid}) did not exit after SIGKILL`
              );
              await delay(20);
            }
          }
        }
      } catch (error) {
        failures.push(error);
      }
      for (const log of logs) {
        try {
          await log.close();
        } catch (error) {
          failures.push(error);
        }
      }
      await writeJson(`${prefix}.json`, {
        program,
        args,
        cwd,
        timeoutMs,
        exitCode: child?.exitCode ?? null,
        signal: child?.signalCode ?? null,
        errors: failures.map((error) => errorRecord(error)),
      });
    }
    if (failures.length) {
      throw new AggregateError(failures, `Command failed; logs: ${prefix}`);
    }
    return {
      code: child?.exitCode ?? null,
      stdout: await readFile(`${prefix}.stdout.log`, 'utf8'),
    };
  };
}

type RunCommand = ReturnType<typeof commands>;

async function revision(input: string, command: RunCommand) {
  assert(input && !input.startsWith('-'), 'Invalid Git revision');
  const commit = (
    await command('git', ['rev-parse', '--verify', '--end-of-options', `${input}^{commit}`])
  ).stdout.trim();
  assert(GIT_COMMIT_SHA_PATTERN.test(commit), 'Expected a Git commit SHA');
  const tree = (await command('git', ['rev-parse', '--verify', `${commit}^{tree}`])).stdout.trim();
  return { input, commit, tree };
}

async function harnessState(command: RunCommand) {
  const pinned = await revision('HEAD', command);
  const { stdout: status } = await command('git', [
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
  ]);
  assert.equal(status, '', 'Benchmark harness must be clean and committed');
  return { ...pinned, sourceHash: await sourceHash(ROOT) };
}

async function sourceHash(root: string, excluded = GENERATED): Promise<string> {
  const hash = createHash('sha256');
  async function visit(relative: string) {
    for (const entry of (await readdir(join(root, relative), { withFileTypes: true })).toSorted(
      (a, b) => a.name.localeCompare(b.name)
    )) {
      if (!relative && excluded.has(entry.name)) {
        continue;
      }
      const path = join(relative, entry.name);
      if (entry.isDirectory()) {
        await visit(path);
      } else if (entry.isSymbolicLink()) {
        hash.update(`link\0${path}\0${await readlink(join(root, path))}\0`);
      } else {
        assert(entry.isFile(), `Unsupported source entry: ${path}`);
        const bytes = await readFile(join(root, path));
        hash.update(`file\0${path}\0${bytes.length}\0`).update(bytes);
      }
    }
  }
  await visit('');
  return hash.digest('hex');
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function object(value: unknown) {
  assert(isObject(value), 'Expected JSON object');
  return value;
}

/** npm checks the installed graph; the hidden lock also pins each installed package to our lock. */
async function verifyDependencies(command: RunCommand, directory: string) {
  // Invalid dependencies allow npm ci; a process timeout or failed cleanup still fails the run.
  const graph = await command(
    'npm',
    ['ls', '--all', '--include=dev', '--json'],
    ROOT,
    120_000,
    true
  );
  try {
    assert.equal(graph.code, 0, 'Installed npm dependency graph is invalid');
    const locked = object(
      object(JSON.parse(await readFile(join(ROOT, 'package-lock.json'), 'utf8')))['packages']
    );
    const installed = object(
      object(JSON.parse(await readFile(join(ROOT, 'node_modules/.package-lock.json'), 'utf8')))[
        'packages'
      ]
    );
    for (const [path, metadata] of Object.entries(installed)) {
      assert(
        path.startsWith('node_modules/') && !path.split('/').includes('..'),
        'Invalid installed package path'
      );
      const expected = object(locked[path]);
      const actual = object(metadata);
      for (const key of ['version', 'resolved', 'integrity']) {
        assert.equal(actual[key], expected[key], `${path}: ${key} differs from lock`);
      }
      const manifest = object(JSON.parse(await readFile(join(ROOT, path, 'package.json'), 'utf8')));
      assert.equal(
        manifest['version'],
        expected['version'],
        `${path}: installed version differs from lock`
      );
    }
    return true;
  } catch (error) {
    await writeJson(join(directory, 'dependency-link-rejected.json'), errorRecord(error));
    return false;
  }
}

async function prepareRuntime(options: {
  directory: string;
  label: string;
  product: Awaited<ReturnType<typeof revision>>;
  harness: Awaited<ReturnType<typeof harnessState>>;
  command: RunCommand;
  canLink: boolean;
}) {
  const { directory, label, product, harness, command, canLink } = options;
  const path = join(directory, label);
  await mkdir(path);
  await command(
    'git',
    ['archive', '--format=tar', `--output=${directory}/${label}.tar`, product.commit],
    ROOT,
    120_000
  );
  await command('tar', ['-xf', `${directory}/${label}.tar`, '-C', path], ROOT, 120_000);
  // Remove the product's historical harness before overlaying the one pinned implementation.
  await rm(join(path, 'benchmarks'), { recursive: true, force: true });
  await command('tar', ['-xf', `${directory}/harness.tar`, '-C', path], ROOT, 120_000);
  const before = await sourceHash(path);
  const lock = await readFile(join(path, 'package-lock.json'));
  const link = canLink && lock.equals(await readFile(join(ROOT, 'package-lock.json')));
  const runtime = {
    label,
    path,
    product,
    harnessCommit: harness.commit,
    dependencyMode: link ? 'verified-installed-link' : 'npm-ci',
    packageLockSha256: createHash('sha256').update(lock).digest('hex'),
    sourceHash: before,
  };
  await writeJson(join(directory, `${label}.setup.json`), runtime);
  const failures: unknown[] = [];
  try {
    if (link) {
      await symlink(join(ROOT, 'node_modules'), join(path, 'node_modules'), 'dir');
    } else {
      await command('npm', ['ci', '--include=dev'], path, 600_000);
    }
  } catch (error) {
    failures.push(error);
  }
  try {
    const after = await sourceHash(path);
    await writeJson(join(directory, `${label}.setup-hash.json`), { before, after });
    assert.equal(after, before, 'Dependency setup mutated archived source');
  } catch (error) {
    failures.push(error);
  }
  if (failures.length) {
    throw new AggregateError(failures, `${label} setup failed`);
  }
  return { ...runtime, dependenciesHash: await sourceHash(join(path, 'node_modules'), new Set()) };
}

async function measure(
  runtime: Awaited<ReturnType<typeof prepareRuntime>>,
  id: string,
  options: ReturnType<typeof parseArguments>,
  directory: string,
  command: RunCommand
) {
  const output = join(directory, `${id}.json`);
  const args = [
    '--import',
    'tsx',
    'benchmarks/sample.ts',
    '--kind',
    options.kind,
    '--seed',
    String(options.seed),
    '--viewport',
    options.viewport,
    '--renderer',
    options.renderer,
    '--dpr',
    String(options.dpr),
    '--output',
    output,
  ];
  if (options.chromiumGpu) {
    args.push('--chromium-gpu');
  }
  if (options.kind === 'client') {
    args.push('--scene', options.scene);
  }
  await writeJson(join(directory, `${id}.metadata.json`), {
    id,
    product: runtime.product,
    harnessCommit: runtime.harnessCommit,
    args,
    cwd: runtime.path,
  });
  await command(process.execPath, args, runtime.path, 300_000);
  const result: unknown = JSON.parse(await readFile(output, 'utf8'));
  validateMeasurement(result);
  if (options.kind === 'client') {
    assert(
      'browserVersion' in result.parameters && typeof result.parameters.browserVersion === 'string',
      'Client result must record its Chromium version'
    );
  }
  return result;
}

async function main(argv: readonly string[] = process.argv.slice(2)) {
  await mkdir('/tmp/georoids-benchmarks', { recursive: true });
  const directory = await mkdtemp('/tmp/georoids-benchmarks/run-');
  const interruption = new AbortController();
  const interrupt = (signal: NodeJS.Signals) =>
    interruption.abort(new Error(`Benchmark interrupted by ${signal}`));
  const onSigint = () => interrupt('SIGINT');
  const onSigterm = () => interrupt('SIGTERM');
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);
  const command = commands(directory, interruption.signal);
  process.stdout.write(`Benchmark artifacts: ${directory}\n`);
  const failures: unknown[] = [];
  try {
    const options = parseArguments(argv);
    const harness = await harnessState(command);
    await writeJson(join(directory, 'invocation.json'), {
      startedAt: new Date().toISOString(),
      argv: process.argv,
      requestedArgs: argv,
      cwd: ROOT,
      options,
      harness,
      environment: {
        node: process.version,
        npm: (await command('npm', ['--version'])).stdout.trim(),
        os: platform(),
        release: release(),
        arch: process.arch,
        hostname: hostname(),
        cpus: cpus(),
        totalMemory: totalmem(),
      },
      excludedGeneratedRoots: [...GENERATED],
      harnessPaths: HARNESS_PATHS,
    });
    const runtimes: Awaited<ReturnType<typeof prepareRuntime>>[] = [];
    try {
      await command(
        'git',
        [
          'archive',
          '--format=tar',
          `--output=${directory}/harness.tar`,
          harness.commit,
          '--',
          ...HARNESS_PATHS,
        ],
        ROOT,
        120_000
      );
      const canLink = await verifyDependencies(command, directory);
      const baseline = await prepareRuntime({
        directory,
        label: 'baseline',
        harness,
        command,
        canLink,
        product: await revision(
          options.command.mode === 'measure' ? options.command.revision : options.command.baseline,
          command
        ),
      });
      runtimes.push(baseline);
      const candidate =
        options.command.mode === 'compare'
          ? await prepareRuntime({
              directory,
              label: 'candidate',
              harness,
              command,
              canLink,
              product: await revision(options.command.candidate, command),
            })
          : baseline;
      if (candidate !== baseline) {
        runtimes.push(candidate);
      }
      await writeJson(join(directory, 'runtimes.json'), { baseline, candidate });
      const sample = (runtime: typeof baseline, id: string) =>
        measure(runtime, id, options, directory, command);
      let result: object;
      if (options.command.mode === 'measure') {
        result = await sample(baseline, 'measure');
      } else {
        const calibration: MeasurementPair[] = [];
        const pairs: MeasurementPair[] = [];
        for (let i = 0; i < 3; i++) {
          calibration.push({
            a: await sample(baseline, `calibration-${i}-a`),
            b: await sample(baseline, `calibration-${i}-b`),
          });
        }
        for (let i = 0; i < 12; i++) {
          if (i % 2 === 0) {
            pairs.push({
              a: await sample(baseline, `pair-${i}-a`),
              b: await sample(candidate, `pair-${i}-b`),
            });
          } else {
            const b = await sample(candidate, `pair-${i}-b`);
            pairs.push({ a: await sample(baseline, `pair-${i}-a`), b });
          }
        }
        result = compareMeasurements(calibration, pairs, options.seed);
      }
      await writeJson(join(directory, 'measurement.json'), result);
    } catch (error) {
      failures.push(error);
    }
    for (const runtime of runtimes) {
      try {
        const after = await sourceHash(runtime.path);
        await writeJson(join(directory, `${runtime.label}.source-hash.json`), {
          before: runtime.sourceHash,
          after,
        });
        assert.equal(
          after,
          runtime.sourceHash,
          `${runtime.label} source changed during measurement`
        );
        const dependenciesAfter = await sourceHash(join(runtime.path, 'node_modules'), new Set());
        await writeJson(join(directory, `${runtime.label}.dependencies-hash.json`), {
          before: runtime.dependenciesHash,
          after: dependenciesAfter,
        });
        assert.equal(
          dependenciesAfter,
          runtime.dependenciesHash,
          `${runtime.label} dependencies changed during measurement`
        );
      } catch (error) {
        failures.push(error);
      }
    }
    try {
      const finish = await harnessState(command);
      await writeJson(join(directory, 'finish.json'), finish);
      assert.equal(
        canonicalJson(finish),
        canonicalJson(harness),
        'Harness changed during measurement'
      );
    } catch (error) {
      failures.push(error);
    }
    if (failures.length) {
      throw new AggregateError(failures, 'Benchmark failed');
    }
    interruption.signal.throwIfAborted();
    await writeJson(join(directory, 'report.json'), {
      status: 'complete',
      finishedAt: new Date().toISOString(),
      measurement: 'measurement.json',
      invocation: 'invocation.json',
      runtimes: 'runtimes.json',
    });
  } catch (error) {
    let artifactError: unknown;
    try {
      await writeJson(join(directory, 'failure.json'), {
        status: 'failed',
        argv,
        error: errorRecord(error),
      });
    } catch (writeError) {
      artifactError = writeError;
    }
    if (artifactError) {
      const artifactMessage =
        artifactError instanceof Error ? artifactError.message : 'unknown artifact failure';
      throw new Error(`Benchmark and failure artifact write failed (${artifactMessage})`, {
        cause: error,
      });
    }
    throw error;
  } finally {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${JSON.stringify(errorRecord(error))}\n`);
    process.exitCode = 1;
  }
}
