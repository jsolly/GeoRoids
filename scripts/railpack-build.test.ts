import assert from 'node:assert/strict';
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createRailwayContext, project, type ServiceNode } from 'railway/iac';
import { test } from 'vitest';
import { parse } from 'yaml';
import railway from '../.railway/railway.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The single non-empty shell assignment `name=value` (quotes stripped) in the build script. */
function scriptSetting(script: string, name: string): string {
  const values = script
    .split('\n')
    .filter((line) => line.startsWith(`${name}=`))
    .map((line) => line.slice(name.length + 1).replace(/^'(.*)'$/u, '$1'));
  assert.equal(values.length, 1, `scripts/railpack-build.sh must set ${name} exactly once`);
  const [value] = values;
  assert.ok(value, `scripts/railpack-build.sh must give ${name} a value`);
  return value;
}

async function productionService(): Promise<ServiceNode> {
  const definition = await railway(createRailwayContext(), project);
  const services = (definition.resources ?? [])
    .flat()
    .filter(
      (resource): resource is ServiceNode =>
        resource.type === 'service' && resource.name === 'Georoids'
    );
  assert.equal(services.length, 1, '.railway/railway.ts must define the Georoids service once');
  const [service] = services;
  assert.ok(service);
  return service;
}

test('production planning preserves the intentionally configured report-delivery token', async () => {
  const service = await productionService();
  assert.deepEqual(service.variables?.['TODOIST_API_TOKEN'], {
    type: 'preserve',
  });
});

test('CI builds with the Railpack release and start command Railway production uses', async () => {
  const service = await productionService();
  const script = read('scripts/railpack-build.sh');
  const version = scriptSetting(script, 'RAILPACK_VERSION');

  // build.railpackVersion records the release production last built with; the lane must run that same release.
  assert.match(service.build?.railpackVersion ?? '', /^\d+\.\d+\.\d+$/u);
  assert.equal(
    version,
    service.build?.railpackVersion,
    'scripts/railpack-build.sh RAILPACK_VERSION must equal build.railpackVersion in .railway/railway.ts'
  );
  assert.equal(scriptSetting(script, 'START_COMMAND'), service.deploy?.startCommand);
  // Railway starts the server through the script that never runs mise (scripts/railway-start.test.ts).
  assert.equal(service.deploy?.startCommand, 'bash scripts/railway-start.sh');
  assert.equal(service.build?.builder, 'RAILPACK');

  // Every download is that release, verified before use: the archive by SHA-256, the images by digest.
  assert.match(scriptSetting(script, 'RAILPACK_SHA256'), /^[0-9a-f]{64}$/u);
  assert.match(
    script,
    /^url="https:\/\/github\.com\/railwayapp\/railpack\/releases\/download\/v\$RAILPACK_VERSION\/\$archive"$/mu
  );
  assert.match(
    script,
    /^archive="railpack-v\$RAILPACK_VERSION-x86_64-unknown-linux-musl\.tar\.gz"$/mu
  );
  assert.match(
    script,
    /sha256sum --check --status <<<"\$RAILPACK_SHA256 {2}\$work\/railpack\.tar\.gz"/u
  );
  // A Retry-After header cannot stretch the download past the lane's limit.
  assert.match(
    script,
    /--retry 3 --retry-all-errors \\\n {2}--retry-max-time 200 --connect-timeout 10 --max-time 120 \\$/mu
  );
  assert.equal(
    scriptSetting(script, 'RAILPACK_FRONTEND').replace(/@sha256:[0-9a-f]{64}$/u, ''),
    `ghcr.io/railwayapp/railpack-frontend:v${version}`
  );
  assert.match(
    scriptSetting(script, 'BUILDKIT_IMAGE'),
    /^moby\/buildkit:v[\d.]+@sha256:[0-9a-f]{64}$/u
  );

  // The pins are what the commands use: the start command plans, the images build.
  const lines = script.split('\n');
  for (const use of [
    '  --start-cmd "$START_COMMAND" ||',
    `python3 -I - "$work/railpack-plan.json" "$app/.nvmrc" "$START_COMMAND" "$app/scripts/railway-start.sh" <<'PLAN' ||`,
    '  --driver-opt "image=$BUILDKIT_IMAGE" >/dev/null ||',
    '  --build-arg "BUILDKIT_SYNTAX=$RAILPACK_FRONTEND" \\',
  ]) {
    assert.ok(lines.includes(use), `scripts/railpack-build.sh must contain the line: ${use}`);
  }

  // The lane is the script, run on x64 like Railway's builder, and the required ci check needs it.
  const ci = parse(read('.github/workflows/ci.yml'));
  const lane = ci.jobs['railpack-build'];
  assert.equal(lane['runs-on'], 'ubuntu-24.04');
  assert.deepEqual(
    lane.steps
      .filter((step: { run?: string }) => /railpack/u.test(step.run ?? ''))
      .map((step: { run?: string; if?: string }) => [step.run, step.if]),
    [['bash scripts/railpack-build.sh', "steps.verified-tree.outputs.run_full != 'false'"]]
  );
  assert.ok(ci.jobs.ci.needs.includes('railpack-build'));
});

test('railpack.json keeps the mise config and node_modules out of the Railway build context', () => {
  // Railpack copies no excluded mise config and tells mise to ignore it, so Railway installs only
  // .nvmrc's Node. Any exclude list replaces Railpack's default node_modules exclusion, so it is
  // listed again. A .dockerignore would merge into this list and could negate it.
  assert.deepEqual(JSON.parse(read('railpack.json')), {
    $schema: 'https://schema.railpack.com',
    exclude: ['.mise.toml', 'mise.lock', '.mise', 'node_modules'],
  });
});

type BuildRun = {
  status: number | null;
  stdout: string;
  stderr: string;
  docker: string[];
};

type PlanCommand = {
  src?: string;
  dest?: string;
  cmd?: string;
  path?: string;
  name?: string;
};
type PlanStep = {
  name: string;
  inputs: {
    step?: string;
    image?: string;
    local?: boolean;
    include?: string[];
  }[];
  commands: PlanCommand[];
  assets?: Record<string, string>;
  variables?: Record<string, string>;
};
type RailpackPlan = {
  steps: PlanStep[];
  deploy: { startCommand?: string };
  exclude?: string[];
};

/** The plan Railpack 0.45.0 makes of this repository, trimmed to what the build script checks. */
function railwayPlan(): RailpackPlan {
  return {
    steps: [
      {
        name: 'packages:mise',
        inputs: [{ image: 'ghcr.io/railwayapp/railpack-builder:mise-2026.11.12' }],
        commands: [
          { path: '/mise/shims' },
          { src: '.nvmrc', dest: '.nvmrc' },
          { path: '/etc/mise/config.toml', name: 'generated-mise-toml' },
          { cmd: 'mise install' },
        ],
        variables: {
          MISE_DATA_DIR: '/mise',
          MISE_INSTALLS_DIR: '/mise/installs',
        },
        assets: {
          'generated-mise-toml':
            '[tools]\n  node = "26.14.0"\n\n[settings]\n  minimum_release_age = "14d"\n',
        },
      },
      {
        name: 'install',
        inputs: [{ step: 'packages:mise' }],
        commands: [
          { src: '.nvmrc', dest: '.nvmrc' },
          { src: 'package.json', dest: 'package.json' },
          { cmd: 'npm install' },
        ],
      },
      {
        name: 'build',
        inputs: [{ step: 'install' }, { local: true, include: ['.'] }],
        commands: [{ cmd: 'npm run build' }],
      },
    ],
    deploy: { startCommand: 'bash scripts/railway-start.sh' },
    exclude: ['.mise.toml', 'mise.lock', '.mise', 'node_modules'],
  };
}

function planStep(plan: RailpackPlan, name: string): PlanStep {
  const found = plan.steps.find((candidate) => candidate.name === name);
  assert.ok(found, name);
  return found;
}

/**
 * Stand-ins for the release download, Railpack and Docker, so the builder lifecycle is
 * observed without a network or a daemon. `failing` names the Docker steps that fail:
 * create, bootstrap, build or rm. A `hanging` step records its PID and logs that it hangs,
 * then runs until it is sent TERM, which fails it, or USR1, which lets it succeed, and
 * logs which.
 */
function buildFixture(
  scratch: string,
  failing: readonly string[],
  hanging: readonly string[] = [],
  plan: RailpackPlan = railwayPlan(),
  nvmrc = '26.14.0\n',
  startScript = read('scripts/railway-start.sh')
) {
  const bin = join(scratch, 'bin');
  const temporary = join(scratch, 'tmp');
  const pids = join(scratch, 'pids');
  const dockerLog = join(scratch, 'docker.log');
  const planFile = join(scratch, 'plan.json');
  const railpack = join(scratch, 'railpack');
  mkdirSync(bin);
  mkdirSync(temporary);
  mkdirSync(pids);
  // The scratch directory is the checkout: its .nvmrc, its start script (whose installs= line the
  // plan check reads), and the plan Railpack makes of it.
  writeFileSync(join(scratch, '.nvmrc'), nvmrc);
  mkdirSync(join(scratch, 'scripts'));
  writeFileSync(join(scratch, 'scripts', 'railway-start.sh'), startScript);
  writeFileSync(planFile, JSON.stringify(plan));
  const version = scriptSetting(read('scripts/railpack-build.sh'), 'RAILPACK_VERSION');
  writeFileSync(
    railpack,
    `#!/bin/sh
[ "$1" = --version ] && echo "railpack version ${version}"
if [ "$1" = prepare ]; then
  while [ $# -gt 0 ]; do [ "$1" = --plan-out ] && cp '${planFile}' "$2"; shift; done
fi
exit 0
`,
    { mode: 0o755 }
  );
  const tools: Record<string, string> = {
    uname: 'case "$1" in -s) echo Linux ;; -m) echo x86_64 ;; esac\n',
    // Writes the requested output; the archive check and extraction are stand-ins too.
    curl: 'while [ $# -gt 0 ]; do [ "$1" = --output ] && printf archive > "$2"; shift; done\n',
    sha256sum: 'cat >/dev/null\n',
    tar: `while [ $# -gt 0 ]; do [ "$1" = -C ] && dir="$2"; shift; done
cp '${railpack}' "$dir/railpack"
`,
    // Records the bound, then runs the bounded command.
    timeout: 'echo "timeout $1 $2" >> "$DOCKER_LOG"\nshift 2\nexec "$@"\n',
    docker: `echo "$*" >> "$DOCKER_LOG"
case "$2" in
  create) step=create ;;
  inspect) step=bootstrap ;;
  build) step=build ;;
  rm) step=rm ;;
esac
case " $FAILING " in
  *" $step "*) echo "fixture $step failed" >&2; exit 1 ;;
esac
case " $HANGING " in
  *" $step "*)
    trap 'echo "$step stopped" >> "$DOCKER_LOG"; exit 143' TERM
    trap 'echo "$step released" >> "$DOCKER_LOG"; exit 0' USR1
    echo "$$" > "$HANGING_PIDS/$step"
    echo "$step hangs" >> "$DOCKER_LOG"
    while :; do sleep 0.05; done ;;
esac
`,
  };
  for (const [name, body] of Object.entries(tools)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}`, { mode: 0o755 });
  }
  return {
    temporary,
    dockerLog,
    /** The PID a hanging step recorded before it logged that it hangs. */
    hangingPid: (step: string) => Number(readFileSync(join(pids, step), 'utf8')),
    args: [fileURLToPath(new URL('railpack-build.sh', import.meta.url)), scratch],
    env: {
      PATH: `${bin}:${process.env['PATH'] ?? ''}`,
      TMPDIR: temporary,
      DOCKER_LOG: dockerLog,
      FAILING: failing.join(' '),
      HANGING: hanging.join(' '),
      HANGING_PIDS: pids,
    },
  };
}

function dockerCalls(log: string): string[] {
  try {
    return readFileSync(log, 'utf8').trim().split('\n');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

/** Runs the build script to completion against the stand-ins. */
function runBuild(
  failing: readonly string[],
  plan: RailpackPlan = railwayPlan(),
  nvmrc = '26.14.0\n',
  startScript?: string
): BuildRun {
  const scratch = mkdtempSync(join(tmpdir(), 'georoids-railpack-build-'));
  try {
    const fixture = buildFixture(scratch, failing, [], plan, nvmrc, startScript);
    const result = spawnSync('bash', fixture.args, {
      encoding: 'utf8',
      env: fixture.env,
    });
    assert.deepEqual(
      readdirSync(fixture.temporary),
      [],
      'The build must remove its scratch directory'
    );
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      docker: dockerCalls(fixture.dockerLog),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

type StartedBuild = {
  child: ChildProcess;
  stdout: () => string;
  stderr: () => string;
  closed: () => boolean;
};

/**
 * Starts the build script against the stand-ins in a process group of its own, so that a
 * build which fails to stop is stopped whole by killGroup. A caller that ignores SIGINT
 * starts it with SIGINT ignored, as a background job does.
 */
function startBuild(fixture: ReturnType<typeof buildFixture>, ignoreInt = false): StartedBuild {
  const args = ignoreInt
    ? ['-c', 'trap "" INT; exec bash "$@"', 'ignoring-caller', ...fixture.args]
    : fixture.args;
  const child = spawn('bash', args, {
    env: fixture.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let closed = false;
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk;
  });
  child.once('close', () => {
    closed = true;
  });
  return {
    child,
    stdout: () => stdout,
    stderr: () => stderr,
    closed: () => closed,
  };
}

/** Kills whatever is left of a process group this test started; a group already gone is fine. */
function killGroup(leader: number): void {
  try {
    process.kill(-leader, 'SIGKILL');
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) {
      throw error;
    }
  }
}

async function until(predicate: () => boolean, description: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, `Timed out waiting for ${description}`);
    await delay(20);
  }
}

const removals = (run: BuildRun) => run.docker.filter((call) => call.startsWith('buildx rm '));

test('a build bootstraps BuildKit within its bound and removes the builder it registered', () => {
  const run = runBuild([]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /built this checkout through every Railway build step/u);
  const builder = run.docker[0]?.match(/^buildx create --name (railpack-build-\d+) /u)?.[1];
  assert.ok(builder, `the first Docker call registers the builder: ${run.docker.join('\n')}`);
  assert.deepEqual(run.docker.slice(1, 3), [
    `timeout --kill-after=10 ${scriptSetting(read('scripts/railpack-build.sh'), 'BOOTSTRAP_SECONDS')}`,
    `buildx inspect --bootstrap ${builder}`,
  ]);
  assert.deepEqual(removals(run), [`buildx rm --force ${builder}`]);
});

const generatedTools = (plan: RailpackPlan, tools: string) => {
  const assets = planStep(plan, 'packages:mise').assets ?? {};
  assets['generated-mise-toml'] = `[tools]\n${tools}\n[settings]\n  minimum_release_age = "14d"\n`;
};

for (const [problem, change, reason, nvmrc] of [
  [
    'a context that keeps .mise.toml',
    (plan: RailpackPlan) => {
      plan.exclude = ['mise.lock', '.mise', 'node_modules'];
    },
    /the build context does not exclude \.mise\.toml;/u,
  ],
  [
    'a context that keeps mise.lock',
    (plan: RailpackPlan) => {
      plan.exclude = ['.mise.toml', '.mise', 'node_modules'];
    },
    /the build context does not exclude mise\.lock;/u,
  ],
  [
    'a mise step that copies .mise.toml',
    (plan: RailpackPlan) => {
      planStep(plan, 'packages:mise').commands.splice(1, 0, {
        src: '.mise.toml',
        dest: '.mise.toml',
      });
    },
    /step packages:mise copies \.mise\.toml\n.*the packages step copies \['\.mise\.toml', '\.nvmrc'\], not only \.nvmrc/su,
  ],
  [
    'a mise step that copies another mise config',
    (plan: RailpackPlan) => {
      planStep(plan, 'packages:mise').commands.splice(1, 0, {
        src: '.tool-versions',
        dest: '.tool-versions',
      });
    },
    /the packages step copies \['\.tool-versions', '\.nvmrc'\], not only \.nvmrc/u,
  ],
  [
    'a step that copies mise.lock',
    (plan: RailpackPlan) => {
      planStep(plan, 'install').commands.unshift({
        src: './mise.lock',
        dest: 'mise.lock',
      });
    },
    /step install copies \.\/mise\.lock/u,
  ],
  [
    'a local input that includes the mise directory',
    (plan: RailpackPlan) => {
      planStep(plan, 'build').inputs.push({
        local: true,
        include: ['.mise/locks/'],
      });
    },
    /step build copies \.mise\/locks\//u,
  ],
  [
    'a mise config that installs another tool',
    (plan: RailpackPlan) => {
      generatedTools(plan, '  gitleaks = "8.24.2"\n  node = "26.14.0"\n');
    },
    /installs \{'gitleaks': '8\.24\.2', 'node': '26\.14\.0'\}, not only node 26\.14\.0 from \.nvmrc/u,
  ],
  [
    'a mise config that installs another Node',
    (plan: RailpackPlan) => {
      generatedTools(plan, '  node = "26.13.1"\n');
    },
    /installs \{'node': '26\.13\.1'\}, not only node 26\.14\.0 from \.nvmrc/u,
  ],
  [
    'an .nvmrc that pins no exact Node',
    () => undefined,
    /installs \{'node': '26\.14\.0'\}, not only node 26 from \.nvmrc/u,
    '26\n',
  ],
  [
    'no mise step',
    (plan: RailpackPlan) => {
      plan.steps = plan.steps.filter((candidate) => candidate.name !== 'packages:mise');
    },
    /the plan has 0 packages steps, not one/u,
  ],
  [
    'a mise step without its generated config',
    (plan: RailpackPlan) => {
      delete planStep(plan, 'packages:mise').assets;
    },
    /the generated tool config installs an unreadable config \(KeyError\('assets'\)\), not only node/u,
  ],
  [
    'a mise step that installs Node outside the directory the start script runs it from',
    (plan: RailpackPlan) => {
      planStep(plan, 'packages:mise').variables = {
        MISE_INSTALLS_DIR: '/mise/data/installs',
      };
    },
    /the packages step installs into '\/mise\/data\/installs', not '\/mise\/installs' where scripts\/railway-start\.sh runs Node/u,
  ],
  [
    'a mise step that does not name its install directory',
    (plan: RailpackPlan) => {
      delete planStep(plan, 'packages:mise').variables;
    },
    /the packages step installs into None, not '\/mise\/installs'/u,
  ],
  [
    'a deploy that starts Node through mise',
    (plan: RailpackPlan) => {
      plan.deploy.startCommand = 'node --import tsx server.ts';
    },
    /the deploy starts 'node --import tsx server\.ts', not 'bash scripts\/railway-start\.sh'/u,
  ],
] as const) {
  test(`a plan with ${problem} fails before BuildKit starts`, () => {
    const plan = railwayPlan();
    change(plan);
    const run = runBuild([], plan, nvmrc);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /✗ Railpack plan: /u);
    assert.match(run.stderr, reason);
    assert.match(
      run.stderr,
      /✗ Railpack [\d.]+ planned a build that reads \.mise\.toml or mise\.lock, installs Node where scripts\/railway-start\.sh does not look, or does not start with START_COMMAND/u
    );
    assert.deepEqual(run.docker, [], 'no builder may be registered for a refused plan');
  });
}

for (const [count, startScript] of [
  [0, read('scripts/railway-start.sh').replace('\ninstalls=/mise/installs\n', '\n')],
  [
    2,
    read('scripts/railway-start.sh').replace(
      '\ninstalls=/mise/installs\n',
      '\ninstalls=/mise/installs\ninstalls=/elsewhere\n'
    ),
  ],
] as const) {
  test(`a start script that sets installs= ${count} times fails the plan check before BuildKit starts`, () => {
    // The plan check compares the packages step's install directory with the one installs= line;
    // with none or several it cannot know where the start script looks.
    const run = runBuild([], railwayPlan(), '26.14.0\n', startScript);
    assert.equal(run.status, 1, run.stderr);
    assert.match(
      run.stderr,
      new RegExp(
        `✗ Railpack plan: scripts/railway-start\\.sh sets installs= ${count} times, not once`,
        'u'
      )
    );
    assert.deepEqual(run.docker, [], 'no builder may be registered for a refused plan');
  });
}

test('a builder this run could not register is never removed', () => {
  // Registration fails when the name is taken: that builder belongs to someone else.
  const run = runBuild(['create']);
  assert.deepEqual(removals(run), []);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /could not register the BuildKit builder railpack-build-\d+/u);
});

test('a failed bootstrap removes its builder and a failed removal keeps the original failure first', () => {
  const run = runBuild(['bootstrap', 'rm']);
  assert.equal(run.status, 1);
  const lines = run.stderr.split('\n').filter((line) => line.startsWith('✗'));
  assert.equal(lines.length, 2, run.stderr);
  assert.match(lines[0] ?? '', /could not start BuildKit from .* within \d+ seconds/u);
  assert.match(
    lines[1] ?? '',
    /^✗ cleanup: could not remove BuildKit builder railpack-build-\d+: fixture rm failed$/u
  );
  assert.equal(removals(run).length, 1);
});

test('a build whose builder cannot be removed does not pass', () => {
  const run = runBuild(['rm']);
  assert.match(run.stdout, /built this checkout through every Railway build step/u);
  assert.equal(run.status, 1, 'A leaked builder must fail the lane');
  assert.match(run.stderr, /✗ cleanup: could not remove BuildKit builder/u);
});

for (const [signal, status] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const) {
  test(`${signal} during a stalled bootstrap stops it, fails the build and removes the builder`, async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'georoids-railpack-interrupt-'));
    let build: StartedBuild | undefined;
    try {
      const fixture = buildFixture(scratch, [], ['bootstrap']);
      build = startBuild(fixture);
      await until(
        () => dockerCalls(fixture.dockerLog).includes('bootstrap hangs'),
        'the bootstrap to hang'
      );
      // timeout runs the bootstrap in a process group of its own, so a terminal's Ctrl-C
      // reaches only the script, as this signal does.
      build.child.kill(signal);
      await until(build.closed, `the build to stop on ${signal}`);
      assert.deepEqual(
        { code: build.child.exitCode, signal: build.child.signalCode },
        { code: status, signal: null },
        build.stderr()
      );
      assert.match(
        build.stderr(),
        new RegExp(`✗ ${signal.slice(3)} stopped the BuildKit bootstrap`, 'u')
      );
      const docker = dockerCalls(fixture.dockerLog);
      const builder = docker[0]?.match(/^buildx create --name (railpack-build-\d+) /u)?.[1];
      assert.ok(builder, docker.join('\n'));
      // The bootstrap stops before cleanup removes its builder, and nothing is built.
      assert.deepEqual(docker.slice(3), [
        'bootstrap hangs',
        'bootstrap stopped',
        `buildx rm --force ${builder}`,
      ]);
      assert.deepEqual(readdirSync(fixture.temporary), [], 'The build must remove its scratch');
    } finally {
      if (build?.child.pid !== undefined) {
        killGroup(build.child.pid);
      }
      rmSync(scratch, { recursive: true, force: true });
    }
  });
}

for (const [interruption, signal, ignoredOnEntry] of [
  ['SIGINT', 'SIGINT', false],
  ['SIGTERM', 'SIGTERM', false],
  // A background job starts the script with SIGINT ignored, and the script must keep it so.
  ['a SIGINT its caller ignores', 'SIGINT', true],
] as const) {
  for (const [outcome, failing] of [
    ['a failed bootstrap', ['bootstrap']],
    ['a passing build', []],
  ] as const) {
    test(`${interruption} during cleanup after ${outcome} lets cleanup finish and report the builder it could not remove`, async () => {
      const scratch = mkdtempSync(join(tmpdir(), 'georoids-railpack-cleanup-interrupt-'));
      let build: StartedBuild | undefined;
      try {
        const fixture = buildFixture(scratch, failing, ['rm']);
        build = startBuild(fixture, ignoredOnEntry);
        await until(
          () => dockerCalls(fixture.dockerLog).includes('rm hangs'),
          'cleanup to wait on the builder removal'
        );
        // Only the script is signalled, so the removal it waits on hangs until stopped here.
        build.child.kill(signal);
        process.kill(fixture.hangingPid('rm'), 'SIGTERM');
        await until(build.closed, `the build to stop after ${interruption}`);
        assert.deepEqual(
          { code: build.child.exitCode, signal: build.child.signalCode },
          { code: 1, signal: null },
          build.stderr()
        );
        const built = failing.length === 0;
        assert.equal(
          /built this checkout through every Railway build step/u.test(build.stdout()),
          built
        );
        const lines = build
          .stderr()
          .split('\n')
          .filter((line) => line.startsWith('✗'));
        assert.equal(lines.length, built ? 1 : 2, build.stderr());
        if (!built) {
          assert.match(lines[0] ?? '', /^✗ could not start BuildKit from .* within \d+ seconds$/u);
        }
        assert.match(
          lines.at(-1) ?? '',
          /^✗ cleanup: could not remove BuildKit builder railpack-build-\d+: no output$/u
        );
        const docker = dockerCalls(fixture.dockerLog);
        const builder = docker[0]?.match(/^buildx create --name (railpack-build-\d+) /u)?.[1];
        assert.ok(builder, docker.join('\n'));
        // The removal ends only because this test stopped it.
        assert.deepEqual(docker.slice(-3), [
          `buildx rm --force ${builder}`,
          'rm hangs',
          'rm stopped',
        ]);
        assert.deepEqual(readdirSync(fixture.temporary), [], 'The build must remove its scratch');
      } finally {
        if (build?.child.pid !== undefined) {
          killGroup(build.child.pid);
        }
        rmSync(scratch, { recursive: true, force: true });
      }
    });
  }
}

test('a SIGINT its caller ignores stays ignored after TERM stops the bootstrap, so cleanup finishes', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'georoids-railpack-stopped-bootstrap-'));
  let build: StartedBuild | undefined;
  try {
    const fixture = buildFixture(scratch, [], ['bootstrap', 'rm']);
    build = startBuild(fixture, true);
    await until(
      () => dockerCalls(fixture.dockerLog).includes('bootstrap hangs'),
      'the bootstrap to hang'
    );
    build.child.kill('SIGTERM');
    await until(
      () => dockerCalls(fixture.dockerLog).includes('rm hangs'),
      'cleanup to wait on the builder removal'
    );
    // Stopping the bootstrap put the plain traps back, so the caller's ignored SIGINT is
    // still ignored here and cannot cut cleanup short.
    build.child.kill('SIGINT');
    process.kill(fixture.hangingPid('rm'), 'SIGTERM');
    await until(build.closed, 'the build to stop after TERM');
    assert.deepEqual(
      { code: build.child.exitCode, signal: build.child.signalCode },
      { code: 143, signal: null },
      build.stderr()
    );
    const lines = build
      .stderr()
      .split('\n')
      .filter((line) => line.startsWith('✗'));
    assert.equal(lines.length, 2, build.stderr());
    assert.equal(lines[0], '✗ TERM stopped the BuildKit bootstrap');
    assert.match(
      lines[1] ?? '',
      /^✗ cleanup: could not remove BuildKit builder railpack-build-\d+: no output$/u
    );
    assert.deepEqual(readdirSync(fixture.temporary), [], 'The build must remove its scratch');
  } finally {
    if (build?.child.pid !== undefined) {
      killGroup(build.child.pid);
    }
    rmSync(scratch, { recursive: true, force: true });
  }
});

for (const [interruption, signal, ignoredOnEntry, status] of [
  ['SIGINT', 'SIGINT', false, 130],
  ['SIGTERM', 'SIGTERM', false, 143],
  ['a SIGINT its caller ignores', 'SIGINT', true, 0],
] as const) {
  test(`${interruption} while Docker registers the builder still removes the builder it registered`, async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'georoids-railpack-register-interrupt-'));
    let build: StartedBuild | undefined;
    try {
      const fixture = buildFixture(scratch, [], ['create']);
      build = startBuild(fixture, ignoredOnEntry);
      await until(
        () => dockerCalls(fixture.dockerLog).includes('create hangs'),
        'registration to hang'
      );
      // Only the script is signalled, so registration succeeds once it is released here.
      build.child.kill(signal);
      process.kill(fixture.hangingPid('create'), 'SIGUSR1');
      await until(build.closed, `the build to stop after ${interruption}`);
      assert.deepEqual(
        { code: build.child.exitCode, signal: build.child.signalCode },
        { code: status, signal: null },
        build.stderr()
      );
      const docker = dockerCalls(fixture.dockerLog);
      const builder = docker[0]?.match(/^buildx create --name (railpack-build-\d+) /u)?.[1];
      assert.ok(builder, docker.join('\n'));
      assert.deepEqual(docker.slice(1, 3), ['create hangs', 'create released']);
      // An interrupted run builds nothing; a caller-ignored SIGINT changes nothing.
      assert.equal(
        docker.some((call) => call.startsWith('buildx build ')),
        status === 0,
        docker.join('\n')
      );
      assert.deepEqual(
        docker.filter((call) => call.startsWith('buildx rm ')),
        [`buildx rm --force ${builder}`]
      );
      assert.deepEqual(readdirSync(fixture.temporary), [], 'The build must remove its scratch');
    } finally {
      if (build?.child.pid !== undefined) {
        killGroup(build.child.pid);
      }
      rmSync(scratch, { recursive: true, force: true });
    }
  });
}
