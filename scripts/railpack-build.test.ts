import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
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
  assert.deepEqual(service.variables?.['TODOIST_API_TOKEN'], { type: 'preserve' });
});

test('CI builds with the Railpack release and start command Railway production uses', async () => {
  const service = await productionService();
  const script = read('scripts/railpack-build.sh');
  const version = scriptSetting(script, 'RAILPACK_VERSION');

  // Railway builds production with build.railpackVersion; the lane must run that same release.
  assert.match(service.build?.railpackVersion ?? '', /^\d+\.\d+\.\d+$/u);
  assert.equal(
    version,
    service.build?.railpackVersion,
    'scripts/railpack-build.sh RAILPACK_VERSION must equal build.railpackVersion in .railway/railway.ts'
  );
  assert.equal(scriptSetting(script, 'START_COMMAND'), service.deploy?.startCommand);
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

type BuildRun = { status: number | null; stdout: string; stderr: string; docker: string[] };

/**
 * Runs the build script against stand-ins for the release download, Railpack and
 * Docker, so the builder lifecycle is observed without a network or a daemon.
 * `failing` names the Docker steps that fail: create, bootstrap, build or rm.
 */
function runBuild(failing: readonly string[]): BuildRun {
  const scratch = mkdtempSync(join(tmpdir(), 'georoids-railpack-build-'));
  try {
    const bin = join(scratch, 'bin');
    const temporary = join(scratch, 'tmp');
    const dockerLog = join(scratch, 'docker.log');
    mkdirSync(bin);
    mkdirSync(temporary);
    const version = scriptSetting(read('scripts/railpack-build.sh'), 'RAILPACK_VERSION');
    const tools: Record<string, string> = {
      uname: 'case "$1" in -s) echo Linux ;; -m) echo x86_64 ;; esac\n',
      // Writes the requested output; the archive check and extraction are stand-ins too.
      curl: 'while [ $# -gt 0 ]; do [ "$1" = --output ] && printf archive > "$2"; shift; done\n',
      sha256sum: 'cat >/dev/null\n',
      tar: `while [ $# -gt 0 ]; do [ "$1" = -C ] && dir="$2"; shift; done
printf '#!/bin/sh\\n[ "$1" = --version ] && echo "railpack version ${version}"\\nexit 0\\n' > "$dir/railpack"
chmod +x "$dir/railpack"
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
`,
    };
    for (const [name, body] of Object.entries(tools)) {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}`, { mode: 0o755 });
    }
    const result = spawnSync(
      'bash',
      [fileURLToPath(new URL('railpack-build.sh', import.meta.url)), scratch],
      {
        encoding: 'utf8',
        env: {
          PATH: `${bin}:${process.env['PATH'] ?? ''}`,
          TMPDIR: temporary,
          DOCKER_LOG: dockerLog,
          FAILING: failing.join(' '),
        },
      }
    );
    assert.deepEqual(readdirSync(temporary), [], 'The build must remove its scratch directory');
    let docker: string[] = [];
    try {
      docker = readFileSync(dockerLog, 'utf8').trim().split('\n');
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
    }
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, docker };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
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
