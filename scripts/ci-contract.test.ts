import assert from 'node:assert/strict';
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { parse } from 'yaml';

type RecordValue = Record<string, unknown>;

const previewPollClock = `sleep() {
  local task_ci_sleep_status=0
  command sleep "$@" || task_ci_sleep_status=$?
  if [[ "$#" -eq 1 && "\${1-}" == 10 ]]; then
    SECONDS=$((SECONDS + 901))
  fi
  return "$task_ci_sleep_status"
}
`;

function isRecord(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function record(value: unknown): RecordValue {
  assert.ok(isRecord(value), 'Expected a mapping');
  return value;
}

function optionalString(value: unknown): string | undefined {
  assert.ok(value === undefined || typeof value === 'string', 'Expected a string');
  return value;
}

function strings(value: unknown): Record<string, string> {
  const entries = Object.entries(record(value));
  return Object.fromEntries(
    entries.map(([key, item]) => {
      assert.ok(typeof item === 'string', `Expected string value for ${key}`);
      return [key, item];
    })
  );
}

function stringArray(value: unknown): string[] {
  assert.ok(Array.isArray(value), 'Expected a list');
  return value.map((item: unknown) => {
    assert.ok(typeof item === 'string', 'Expected a string entry');
    return item;
  });
}

function requiredString(value: string | undefined): string {
  assert.ok(typeof value === 'string', 'Missing required string');
  return value;
}

function at<T>(items: T[], index: number): T {
  const value = items[index];
  assert.ok(value !== undefined, `Missing entry ${index}`);
  return value;
}

interface Step {
  name: string | undefined;
  id: string | undefined;
  uses: string | undefined;
  if: string | undefined;
  run: string | undefined;
  env: Record<string, string>;
  with: RecordValue;
  'continue-on-error': unknown;
}

interface Job {
  name: string | undefined;
  needs: string | string[] | undefined;
  if: string | undefined;
  steps: Step[];
  env: Record<string, string>;
  environment: unknown;
  concurrency: unknown;
  permissions: unknown;
  'runs-on': unknown;
  'timeout-minutes': unknown;
  'continue-on-error': unknown;
}

function workflow(value: unknown) {
  const workflowFields = record(value);
  return {
    ...workflowFields,
    on: Object.fromEntries(
      Object.entries(record(workflowFields['on'])).map(([name, event]) => [
        name,
        {
          types: isRecord(event) && event['types'] !== undefined ? stringArray(event['types']) : [],
        },
      ])
    ),
    jobs: Object.fromEntries(
      Object.entries(record(workflowFields['jobs'])).map(([name, entry]): [string, Job] => {
        const jobFields = record(entry);
        const needs = jobFields['needs'];
        const steps: unknown = jobFields['steps'];
        assert.ok(Array.isArray(steps), `${name} must have steps`);
        return [
          name,
          {
            ...jobFields,
            name: optionalString(jobFields['name']),
            needs: typeof needs === 'string' || needs === undefined ? needs : stringArray(needs),
            if: optionalString(jobFields['if']),
            env: strings(jobFields['env'] ?? {}),
            environment: jobFields['environment'],
            concurrency: jobFields['concurrency'],
            permissions: jobFields['permissions'],
            'runs-on': jobFields['runs-on'],
            'timeout-minutes': jobFields['timeout-minutes'],
            'continue-on-error': jobFields['continue-on-error'],
            steps: steps.map((stepValue: unknown): Step => {
              const data = record(stepValue);
              return {
                ...data,
                name: optionalString(data['name']),
                id: optionalString(data['id']),
                uses: optionalString(data['uses']),
                if: optionalString(data['if']),
                run: optionalString(data['run']),
                env: strings(data['env'] ?? {}),
                with: record(data['with'] ?? {}),
                'continue-on-error': data['continue-on-error'],
              };
            }),
          },
        ];
      })
    ),
    permissions: workflowFields['permissions'],
    concurrency: workflowFields['concurrency'],
  };
}

function requiredJob(value: ReturnType<typeof workflow>, name: string): Job {
  const selected = value.jobs[name];
  assert.ok(selected, `Missing job ${name}`);
  return selected;
}

function requiredStep(steps: Step[], index: number): Step {
  const selected = steps[index];
  assert.ok(selected, `Missing step ${index}`);
  return selected;
}

function manifestValue(source: string) {
  const data = record(JSON.parse(source));
  return { scripts: strings(data['scripts']), devDependencies: record(data['devDependencies']) };
}

interface PreviewOptions {
  apiFailure?: boolean;
  fork?: boolean;
  closed?: boolean;
  mismatch?: boolean;
  symlink?: boolean;
  uploadFailure?: boolean;
  stale?: boolean;
  healthFailure?: boolean;
  htmlFailure?: boolean;
  permissionFailure?: boolean;
  badHead?: boolean;
  comment?: string;
  author?: string;
  permission?: string;
}

function fixtureCall(source: string) {
  const data = record(JSON.parse(source));
  assert.ok(typeof data['command'] === 'string');
  return { command: data['command'], args: stringArray(data['args'] ?? []) };
}

const validationLanes = [
  'static-checks',
  'runner-contracts',
  'actions-contracts',
  'integration-tests',
  'wiki-media',
  'railpack-build',
  'unit-tests',
] as const;
// Every workflow pins each action to a full release commit, with that release as a comment on the
// same line, so no step runs through a tag that can be moved under it. Dependabot bumps the commit
// and its comment together in a reviewed pull request, so the commits are not listed here. A step's
// parsed uses: must name one of these actions exactly. GitHub resolves an action by its own
// normalization (case, empty or "." path segments, backslashes), so matching anything looser than
// the exact name would let some spelling reach an action nobody listed. To add an action, list it.
const pinnedActionNames = [
  'actions/checkout',
  'actions/setup-node',
  'actions/setup-python',
  'actions/upload-artifact',
  'jdx/mise-action',
];
const commitPin = /^(?<action>[^@]+)@(?<commit>[0-9a-f]{40})$/u;
const pinnedLine = /^(?:- )?uses: (?<uses>\S+) {2}# (?<release>v\d+(?:\.\d+){0,2})$/u;

// Every workflow file GitHub runs, by name, with its source. ci.yml must be among them, so a
// misread directory fails instead of checking nothing. Each file is read by its path: resolving a
// name as a URL would decode `%69` and drop a `?` or `#` suffix, and so read a different file.
function workflowSources(): [string, string][] {
  const workflows = fileURLToPath(new URL('../.github/workflows/', import.meta.url));
  const names = readdirSync(workflows).filter((name) => /\.ya?ml$/iu.test(name));
  assert.ok(names.includes('ci.yml'), 'the workflow directory must be read');
  return names.map((name) => [name, readFileSync(join(workflows, name), 'utf8')]);
}

// The uses: of every step in one workflow, as GitHub parses it. YAML has already decoded any quoting,
// escape or line continuation, so an exact match leaves no spelling to game. A job that calls a
// reusable workflow has no steps; the Railway credential test keeps those inside this repository.
function stepUses(source: string): string[] {
  return Object.values(record(record(parse(source))['jobs']))
    .flatMap((job) => {
      const steps = record(job)['steps'];
      return Array.isArray(steps) ? steps.map(record) : [];
    })
    .flatMap((step) => {
      const uses = optionalString(step['uses']);
      return uses === undefined ? [] : [uses];
    });
}

// The one pinned reference, such as `actions/checkout@<commit>`, that every workflow runs for an action.
function pinnedAction(action: string): string {
  const pins = new Set(
    workflowSources().flatMap(([, source]) =>
      stepUses(source).filter((uses) => uses.startsWith(`${action}@`))
    )
  );
  const [pin, ...others] = pins;
  assert.ok(pin !== undefined, `no workflow runs ${action}, so remove it from pinnedActionNames`);
  assert.equal(others.length, 0, `every workflow must run ${action} at one commit: ${[...pins]}`);
  return pin;
}

test('every workflow step runs a listed action pinned to one release commit', () => {
  const releases = new Map<string, Set<string>>();
  for (const [name, source] of workflowSources()) {
    const steps = stepUses(source);
    for (const uses of steps) {
      const pin = commitPin.exec(uses)?.groups;
      assert.ok(
        pin?.['action'] !== undefined && pinnedActionNames.includes(pin['action']),
        `${name} must pin each step to a listed action at a full commit: ${uses}`
      );
    }
    // Each step is one plain line that names its release, so Dependabot can bump both together.
    const lines = source
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => pinnedActionNames.some((action) => line.includes(`${action}@`)));
    const lineUses = lines.map((line) => {
      const match = pinnedLine.exec(line)?.groups;
      assert.ok(
        match?.['uses'] !== undefined && match['release'] !== undefined,
        `${name} must write each pinned step as one plain uses: line naming its release: ${line}`
      );
      releases.set(
        match['uses'],
        new Set([...(releases.get(match['uses']) ?? []), match['release']])
      );
      return match['uses'];
    });
    assert.deepEqual(
      lineUses.sort(),
      [...steps].sort(),
      `each step that runs an action must be one plain ${name} line`
    );
  }
  for (const [uses, names] of releases) {
    assert.equal(names.size, 1, `${uses} must name one release: ${[...names]}`);
  }
  // Dependabot bumps an action in every workflow at once, so each listed action runs at one
  // commit, and a listed action no workflow runs is a removed step's leftover.
  for (const action of pinnedActionNames) {
    pinnedAction(action);
  }
});

test('CI preserves seven mandatory validation lanes and failure propagation', () => {
  const root = new URL('../', import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
  const ci = workflow(parse(read('.github/workflows/ci.yml')));
  const coverage = workflow(parse(read('.github/workflows/coverage.yml')));
  const required = requiredJob(ci, 'ci');
  assert.ok(Array.isArray(required.needs));
  assert.deepEqual(required.needs, [...validationLanes, 'security']);
  // The required check runs whenever its lanes run, Dependabot PRs included, and fails when any
  // of its steps fails. Labels start no runs.
  assert.equal(ci.on['pull_request']?.types.includes('labeled'), false);
  assert.equal(required.if, 'always()');
  assert.equal(required.name, 'ci');
  assert.equal(required['continue-on-error'], undefined, 'ci must fail when it fails');
  assert.deepEqual(
    required.steps
      .filter((step) => step['continue-on-error'] !== undefined || step.if !== undefined)
      .map((step) => step.name ?? step.uses),
    ['Require pull request security scans']
  );
  for (const name of validationLanes) {
    assert.equal(
      requiredJob(ci, name).needs,
      undefined,
      `${name} must start without waiting for another lane`
    );
    assert.equal(
      requiredJob(ci, name)['timeout-minutes'],
      new Map([
        ['actions-contracts', 6],
        ['railpack-build', 10],
        ['unit-tests', 15],
      ]).get(name) ?? 4
    );
    // The committed Wiki media baseline belongs to linux-x64, and Railway builds the server on
    // x64; every other lane runs on arm64.
    assert.equal(
      requiredJob(ci, name)['runs-on'],
      ['wiki-media', 'railpack-build'].includes(name) ? 'ubuntu-24.04' : 'ubuntu-24.04-arm'
    );
    assert.equal(requiredJob(ci, name).if, undefined);
    assert.equal(requiredJob(ci, name).name, name);
    // Only the reusable-tree lookup may fail without failing its lane.
    assert.equal(
      requiredJob(ci, name)['continue-on-error'],
      undefined,
      `${name} must fail when it fails`
    );
    assert.deepEqual(
      requiredJob(ci, name)
        .steps.filter((step) => step['continue-on-error'] !== undefined)
        .map((step) => step.id),
      ['verified-tree']
    );
  }
  // The reusable-tree decision follows the checkout in each independently validated lane.
  for (const name of validationLanes) {
    const steps = requiredJob(ci, name).steps;
    assert.equal(requiredStep(steps, 0).uses, pinnedAction('actions/checkout'));
    assert.equal(requiredStep(steps, 0).with['persist-credentials'], false);
    assert.equal(requiredStep(steps, 1).id, 'verified-tree');
    assert.equal(requiredStep(steps, 1).run, 'bash scripts/ci-verified-tree.sh');
    assert.equal(
      steps.some((step) => step.name === 'Secrets scan (range)'),
      false,
      `${name}: CI's one Gitleaks range scan runs in the required ci job`
    );
    const proof = steps.find((step) => step.name === 'Record validated PR tree');
    assert.ok(proof);
    assert.equal(proof.uses, pinnedAction('actions/upload-artifact'));
    assert.equal(
      proof.with['name'],
      `ci-tree-v1-\${{ github.job }}-\${{ steps.verified-tree.outputs.tree }}-\${{ github.run_attempt }}`
    );
    assert.equal(proof.with['path'], `\${{ runner.temp }}/ci-tree-\${{ github.job }}.txt`);
    assert.match(requiredString(proof.if), /success\(\)/u);
  }
  assert.deepEqual(Object.keys(coverage.on), ['workflow_dispatch']);
  assert.equal(manifestValue(read('package.json')).scripts['gate'], 'bash gate/run.sh');
  // Commits run only the fast checks; the complete battery is the gate entry's alone.
  assert.match(read('gate/run.sh'), /^node scripts\/gate\.mjs$/mu);
  assert.doesNotMatch(
    read('.git-hooks/pre-commit'),
    /^(?:node scripts\/gate\.mjs|bash gate\/run\.sh|npm run gate)/mu
  );
  assert.doesNotMatch(read('scripts/gate.mjs'), /pre-commit|npm.*gate/u);
  assert.equal(
    manifestValue(read('package.json')).scripts['test:review'],
    'bash scripts/test-review.sh'
  );

  // CI's one Gitleaks scan: the required ci job, on pull requests and on main, reads what the change
  // adds. The runner's architecture selects mise.lock's gitleaks build, whose archive checksum it checks.
  assert.equal(required['runs-on'], 'ubuntu-24.04-arm');
  const scans = Object.entries(ci.jobs).flatMap(([name, job]) =>
    job.steps.filter((step) => /\bgitleaks\b/u.test(step.run ?? '')).map(() => name)
  );
  assert.deepEqual(scans, ['ci'], 'exactly one CI step runs gitleaks');
  const scanIndex = required.steps.findIndex((step) => step.name === 'Secrets scan (range)');
  assert.equal(required.steps[scanIndex - 1]?.uses, pinnedAction('actions/checkout'));
  assert.equal(required.steps[scanIndex - 1]?.with['fetch-depth'], 0);
  const scan = requiredString(required.steps[scanIndex]?.run);
  assert.match(scan, /^ {2}ARM64\) gitleaks_platform=linux-arm64 gitleaks_arch=arm64 ;;$/mu);
  assert.match(scan, /^ {2}X64\) gitleaks_platform=linux-x64 gitleaks_arch=x64 ;;$/mu);
  assert.match(
    scan,
    /^echo "\$checksum {2}\$tmp\/gitleaks\.tar\.gz" \| \/usr\/bin\/sha256sum --check$/mu
  );
  assert.match(scan, /--text/u);
  assert.match(scan, /--diff-merges=remerge/u);
  assert.doesNotMatch(scan, /[0-9a-f]{64}|releases\/download\/v[0-9]|GATE_GITLEAKS/u);
  // Each download attempt is bounded, no retry starts after 100 s, and a server's Retry-After
  // cannot stretch a wait past that, so the download ends inside the job's 4-minute limit.
  assert.match(
    scan,
    /^curl --fail --location --silent --show-error --retry 2 --retry-all-errors \\\n {2}--retry-max-time 100 --connect-timeout 10 --max-time 45 \\\n {2}"\$url" --output "\$tmp\/gitleaks\.tar\.gz"$/mu
  );

  // Moving a check between lanes must neither remove nor duplicate a validation.
  const commandsByLane = {
    'static-checks': [
      'npm run check:repo-setup',
      'npm run check:python',
      'npm run check:lint-policy',
      'npm run check:lint',
      'npm run check:knip',
      'npm run check:ts-prune',
      'npm run check:members',
      'npm run check:md',
      'npm run check:yaml',
      'npm run check:ts',
      'npm run check:frontend',
      'npm run check:format',
      'npm run check:benchmarks',
      'npm run build',
    ],
    'runner-contracts': ['npm run check:test-runner', 'npm run check:dev-server'],
    'actions-contracts': ['npm run check:actions'],
    'integration-tests': [],
    'unit-tests': ['npm run test'],
    'wiki-media': [
      'npm run wiki:media:check',
      'npm run wiki:media -- --output "$RUNNER_TEMP/wiki-media-baseline"',
    ],
    'railpack-build': [],
  } satisfies Record<string, string[]>;
  assert.deepEqual(
    [...validationLanes].sort((left, right) => left.localeCompare(right)),
    Object.keys(commandsByLane).sort((left, right) => left.localeCompare(right))
  );
  const commands: string[] = [];
  for (const [name, expected] of Object.entries(commandsByLane)) {
    const checks = requiredJob(ci, name).steps.filter(
      (step): step is Step & { run: string } =>
        typeof step.run === 'string' && /^npm run /u.test(step.run)
    );
    assert.deepEqual(
      checks.map((step) => step.run),
      expected,
      `${name}: command inventory`
    );
    commands.push(...checks.map((step) => step.run));
    // A moved check must still run on every full validation, except the media
    // candidate that is deliberately rendered only after baseline verification fails.
    for (const command of checks) {
      assert.equal(
        command.if,
        command.run === commandsByLane['wiki-media'][1]
          ? "failure() && steps.wiki-media.outcome == 'failure'"
          : "steps.verified-tree.outputs.run_full != 'false'",
        `${name}: ${command.run}`
      );
    }
  }
  assert.equal(new Set(commands).size, commands.length, 'No command may run in two lanes');

  // The replacement lane executes the complete default code inventory and binds
  // retained reports to its source/runtime/cleanup receipt before it can pass.
  const integrationSteps = requiredJob(ci, 'integration-tests').steps;
  const integration = integrationSteps.find(
    (step) => step.name === 'Run complete code integration inventory'
  );
  assert.ok(integration);
  assert.equal(integration.if, "steps.verified-tree.outputs.run_full != 'false'");
  assert.equal(
    integration.env['GEOROIDS_CODE_INTEGRATION_RECEIPT'],
    `\${{ github.workspace }}/.performance/ci-code-integration/runner.json`
  );
  assert.match(
    requiredString(integration.run),
    /GEOROIDS_TEST_MAX_DURATION_SECONDS=150 \.\/scripts\/test-runner\.sh \\\n\s+--reporter=verbose 2>&1 \| tee \.performance\/ci-code-integration\/test-run\.log/u
  );
  assert.match(
    requiredString(integration.run),
    /validateCodeIntegrationReceipt\(process\.env\.GEOROIDS_CODE_INTEGRATION_RECEIPT\)/u
  );
  assert.doesNotMatch(
    requiredString(integration.run),
    /tests\/integration\/|--exclude|--shard|testNamePattern/u
  );
  const integrationUpload = integrationSteps.find(
    (step) => step.name === 'Upload code integration artifacts'
  );
  assert.ok(integrationUpload);
  assert.equal(integrationUpload.with['path'], '.performance/ci-code-integration');
  assert.equal(integrationUpload.with['include-hidden-files'], true);
  assert.equal(integrationUpload.with['if-no-files-found'], 'error');
  assert.match(requiredString(integrationUpload.if), /always\(\)/u);
  for (const job of Object.values(ci.jobs)) {
    for (const step of job.steps) {
      assert.doesNotMatch(
        step.run ?? '',
        /playwright install|chromium|webkit|tests\/integration\/browser/u
      );
    }
  }
  const manifest = manifestValue(read('package.json'));
  // Manual measurements are explicit user entrypoints, never hidden validation.
  const manualMeasurement =
    /playwright|puppeteer|--benchmark-(?:client|load)|benchmark:(?:realtime|load)|measure-frame-work/u;
  for (const [name, command] of Object.entries(manifest.scripts)) {
    if (/^(?:test(?::|$)|check:|gate$|fix$)/u.test(name)) {
      assert.doesNotMatch(command, manualMeasurement, `${name} must remain code-only validation`);
      // Wiki media belongs to linux-x64 and its CI lane; local validation must pass on macOS too.
      assert.doesNotMatch(
        command,
        /wiki:media|wiki-media\.ts/u,
        `${name} must not render Wiki media`
      );
    }
  }
  for (const file of ['.github/workflows/ci.yml', '.github/workflows/production-sanity.yml']) {
    const candidate = workflow(parse(read(file)));
    for (const job of Object.values(candidate.jobs)) {
      for (const step of job.steps) {
        assert.doesNotMatch(
          step.run ?? '',
          manualMeasurement,
          `${file} must not invoke manual measurements`
        );
      }
    }
  }
  assert.equal(manifest.scripts['test:integration'], './scripts/test-runner.sh --reporter=verbose');
  assert.equal(manifest.scripts['test:all'], 'npm run test && npm run test:integration');
  assert.equal(
    manifest.scripts['check:test-runner'],
    'node scripts/validation-admission.mjs contracts -- bash scripts/test-runner-contract.sh'
  );
  assert.match(
    read('scripts/test-runner-contract.sh'),
    /^exec node node_modules\/vitest\/vitest\.mjs run --config config\/testing\/tooling\.ts --project runner$/mu
  );
  assert.equal(
    manifest.scripts['check:actions'],
    'vitest run --config config/testing/tooling.ts --project actions --project sanity && bash scripts/check-actions.sh'
  );
  assert.equal(
    manifest.scripts['sanity:production'],
    'node --import tsx scripts/production-sanity-entry.mjs'
  );
  assert.equal(
    manifest.scripts['sanity:scenario-contract'],
    'vitest run --config config/testing/tooling.ts --project sanity'
  );
  assert.equal(
    manifest.scripts['check:repo-setup'],
    'uvx --from pytest==9.0.2 pytest -c config/testing/pytest.ini --rootdir=.'
  );
  // Deployment builders provide Node; Python analysis belongs to provisioned CI/gates.
  assert.equal(manifest.scripts['check:wiki'], 'tsx scripts/wiki-check.ts');
  assert.equal(manifest.scripts['check:python'], 'bash scripts/check-python-types.sh');
  assert.doesNotMatch(requiredString(manifest.scripts['build']), /\bcheck:python\b/u);
  assert.ok(
    manifest.devDependencies['playwright'],
    'Manual browser benchmarks and frame measurements still need Playwright'
  );
  assert.equal(
    manifest.scripts['benchmark:realtime'],
    './scripts/test-runner.sh --benchmark-client'
  );
  assert.equal(manifest.scripts['benchmark:load'], './scripts/test-runner.sh --benchmark-load');
  for (const command of Object.keys(manifest.scripts)) {
    assert.doesNotMatch(command, /^test:integration:(?:browser|sharded)/u);
  }
  const production = workflow(parse(read('.github/workflows/production-sanity.yml')));
  assert.doesNotMatch(
    read('.github/workflows/production-sanity.yml'),
    /playwright install|chromium|webkit/u
  );
  const releaseGuard = requiredJob(production, 'sanity').steps.find(
    (step) => step.name === 'Verify the release belongs to main'
  )?.run;
  assert.equal(
    releaseGuard,
    '[[ "$PRODUCTION_SANITY_RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]] || exit 1\ngit merge-base --is-ancestor "$PRODUCTION_SANITY_RELEASE_SHA" origin/main\n'
  );
  assert.equal(requiredStep(requiredJob(production, 'sanity').steps, 0).with['fetch-depth'], 0);
  assert.match(
    requiredString(requiredJob(production, 'sanity').if),
    /github\.event\.deployment\.ref == 'main'/u
  );
  assert.match(
    requiredString(requiredJob(production, 'sanity').if),
    /github\.event\.deployment\.ref == 'refs\/heads\/main'/u
  );
  assert.match(
    requiredString(requiredJob(production, 'sanity').if),
    /github\.event\.deployment\.ref == github\.event\.deployment\.sha/u
  );
  assert.ok(
    requiredString(requiredJob(production, 'sanity').if).includes(
      "github.event.deployment_status.environment_url == 'https://railway.com/project/08a7b6ee-af66-4c58-a21e-700d5468ee14?environmentId=94d3de2f-4bb0-4051-8975-a30190c2fffa'"
    )
  );
  const productionCommands = requiredJob(production, 'sanity')
    .steps.map((step) => step.run)
    .filter(Boolean);
  assert.deepEqual(productionCommands, [
    releaseGuard,
    'echo "MISE_GITHUB_TOKEN=" >> "$GITHUB_ENV"',
    'npm ci',
    'npm run sanity:scenario-contract',
    'npm run sanity:production',
  ]);

  // The opt-in Railway preview deploys only to the `preview` environment with an environment-scoped
  // project token that reaches one step, never runs PR code on the runner, and never touches
  // production configuration. Only real /preview requests join the single deploy slot.
  const previewSource = read('.github/workflows/railway-preview.yml');
  const preview = workflow(parse(previewSource));
  assert.deepEqual(Object.keys(preview.on), ['issue_comment', 'workflow_dispatch']);
  assert.deepEqual(preview.on['issue_comment']?.types, ['created']);
  assert.deepEqual(preview.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.equal(preview.concurrency, undefined, 'skipped comment runs must not join the slot');
  assert.deepEqual(Object.keys(preview.jobs), ['resolve', 'preview']);
  const previewResolve = requiredJob(preview, 'resolve');
  const previewJob = requiredJob(preview, 'preview');
  assert.match(
    requiredString(previewResolve.if),
    /^\(github\.run_attempt == 1 \|\| github\.triggering_actor == github\.repository_owner\) &&/u,
    'a re-run re-resolves the PR head, so only the owner may re-run'
  );
  assert.match(
    requiredString(previewResolve.if),
    /github\.event_name == 'workflow_dispatch' && github\.actor == github\.repository_owner/u
  );
  assert.match(requiredString(previewResolve.if), /github\.event\.comment\.user\.type == 'User'/u);
  assert.match(requiredString(previewResolve.if), /author_association == 'OWNER'/u);
  assert.match(requiredString(previewResolve.if), /author_association == 'MEMBER'/u);
  assert.match(requiredString(previewResolve.if), /author_association == 'COLLABORATOR'/u);
  assert.doesNotMatch(requiredString(previewResolve.if), /CONTRIBUTOR/u);
  assert.equal(previewResolve.env['COMMENT_AUTHOR'], `\${{ github.event.comment.user.login }}`);
  assert.doesNotMatch(requiredString(requiredStep(previewResolve.steps, 1).run), /\$\{\{/u);
  assert.equal(previewResolve.environment, undefined);
  assert.doesNotMatch(JSON.stringify(previewResolve), /secrets\./u);
  assert.deepEqual(
    previewResolve.steps.filter((step) => step.uses).map((step) => [step.uses, step.with]),
    [[pinnedAction('actions/checkout'), { 'persist-credentials': false }]]
  );
  assert.match(
    requiredString(requiredStep(previewResolve.steps, 1).run),
    /\| bash scripts\/vercel-preview-comment\.sh/u
  );
  assert.match(
    requiredString(requiredStep(previewResolve.steps, 1).run),
    /head_repo" != "\$REPO"/u
  );
  assert.equal(previewJob.needs, 'resolve');
  assert.equal(
    previewJob.if,
    `\${{ (github.run_attempt == 1 || github.triggering_actor == github.repository_owner) && needs.resolve.outputs.skip == 'false' }}`,
    "a re-run of the deploy job alone is the owner's too"
  );
  assert.equal(
    requiredStep(previewResolve.steps, previewResolve.steps.length - 1).if,
    `\${{ (failure() || cancelled()) && steps.pr.outputs.pr_number != '' }}`
  );
  assert.equal(previewJob.environment, 'railway-preview');
  assert.deepEqual(previewJob.concurrency, {
    group: 'railway-preview',
    'cancel-in-progress': false,
  });
  const rawPreviewJob = record(record(record(parse(previewSource))['jobs'])['preview']);
  assert.ok(rawPreviewJob['env'] !== undefined);
  assert.doesNotMatch(JSON.stringify(previewJob.env), /secrets\./u);
  assert.deepEqual(
    previewJob.steps.map((step) => step.uses ?? step.name),
    [
      pinnedAction('actions/setup-node'),
      pinnedAction('actions/checkout'),
      'Deploy the PR head to the Railway preview environment',
      'Report a failed preview deploy',
    ]
  );
  const [previewNode, previewCheckout, previewDeploy, previewReport] = previewJob.steps;
  assert.ok(previewNode && previewCheckout && previewDeploy && previewReport);
  assert.deepEqual(previewNode.with, { 'node-version': 26, 'package-manager-cache': false });
  assert.deepEqual(previewCheckout.with, {
    ref: `\${{ needs.resolve.outputs.head_sha }}`,
    'persist-credentials': false,
  });
  assert.equal(previewDeploy.env['RAILWAY_TOKEN'], `\${{ secrets.RAILWAY_TOKEN }}`);
  assert.equal(previewReport.if, `\${{ failure() || cancelled() }}`);
  assert.doesNotMatch(JSON.stringify(previewReport), /secrets\.|RAILWAY_/u);
  const previewRun = requiredString(previewDeploy.run);
  assert.doesNotMatch(
    previewRun,
    /npm (?:ci|install|run)\b|npx |\b(?:node|tsx|sh|bash|source|make) |(?:^|\s)\.\/|scripts\//mu,
    'the token-bearing step executes nothing from the PR tree'
  );
  assert.deepEqual(previewRun.match(/\brailway [a-z]+/gu), ['railway up']);
  assert.match(
    previewRun,
    /cd "\$RUNNER_TEMP"\n\s+timeout 900 npm exec --yes --package=@railway\/cli@5\.50\.2 -- \\\n\s+railway up /u
  );
  assert.deepEqual(previewRun.match(/(?:--environment|-e) \S+/gu), ['--environment preview']);
  const upload = previewRun.indexOf('railway up ');
  for (const [guard, reason] of [
    ['[[ "$(git rev-parse HEAD)" != "$HEAD_SHA" ]]', 'upload only the resolved head'],
    ['find "$GITHUB_WORKSPACE" -type l -print -quit', 'refuse symlinks before uploading'],
    ['rm -rf "$GITHUB_WORKSPACE/.railway"', 'the production IaC never travels with a preview'],
    [
      `printf '%s\\n' "$HEAD_SHA" >"$GITHUB_WORKSPACE/public/preview-release.txt"`,
      'stamp the uploaded commit',
    ],
  ]) {
    assert.ok(guard !== undefined && reason !== undefined);
    const index = previewRun.indexOf(guard);
    assert.ok(index >= 0 && index < upload, reason);
  }
  assert.match(previewRun, /"\$\{origin\}\/preview-release\.txt"/u);
  assert.match(previewRun, /\[\[ "\$served" == "\$HEAD_SHA" \]\]/u);
  assert.doesNotMatch(previewSource, /config apply|--include-variables|94d3de2f/u);

  // Execute the actual preview shell with isolated provider boundaries. Advancing
  // Bash's clock at its polling sleep exercises the real timeout without waiting.
  const previewFixture = mkdtempSync(join(realpathSync(tmpdir()), 'georoids-preview-workflow-'));
  try {
    const requestedSha = 'a'.repeat(40);
    const cli = `#!${process.execPath}\n${read('scripts/fixtures/preview-workflow-command.ts')}`;
    const runPreview = (name: string, overrides: PreviewOptions = {}) => {
      const directory = join(previewFixture, name);
      const workspace = join(directory, 'workspace');
      const bin = join(directory, 'bin');
      const temporary = join(directory, 'runner');
      for (const path of [bin, temporary, join(workspace, 'public'), join(workspace, '.railway')]) {
        mkdirSync(path, { recursive: true });
      }
      mkdirSync(join(workspace, 'scripts'));
      writeFileSync(
        join(workspace, 'scripts/vercel-preview-comment.sh'),
        read('scripts/vercel-preview-comment.sh')
      );
      writeFileSync(join(workspace, '.railway/production.txt'), 'must not upload');
      if (overrides.symlink === true) {
        symlinkSync(join(temporary, 'outside'), join(workspace, 'link'));
      }
      const commandSource = join(directory, 'command.ts');
      writeFileSync(commandSource, cli, { mode: 0o755 });
      for (const command of ['gh', 'jq', 'git', 'timeout', 'npm', 'curl', 'sleep']) {
        symlinkSync(commandSource, join(bin, command));
      }
      const callsFile = join(directory, 'calls.jsonl');
      const output = join(directory, 'outputs');
      writeFileSync(callsFile, '');
      writeFileSync(output, '');
      const pr = {
        state: overrides.closed === true ? 'closed' : 'open',
        head: {
          sha: overrides.badHead === true ? 'main' : requestedSha,
          ref: 'codex/preview-test',
          repo: { full_name: overrides.fork === true ? 'other/GeoRoids' : 'jsolly/GeoRoids' },
        },
      };
      const env = {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([key]) => !key.startsWith('GIT_') && key !== 'BASH_ENV'
          )
        ),
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        PATH: `${bin}:${process.env['PATH']}`,
        GH_TOKEN: 'fixture',
        RAILWAY_TOKEN: 'fixture',
        REPO: 'jsolly/GeoRoids',
        RUN_URL: 'https://github.com/jsolly/GeoRoids/actions/runs/1',
        EVENT_NAME: overrides.comment === undefined ? 'workflow_dispatch' : 'issue_comment',
        COMMENT_BODY: overrides.comment ?? '',
        COMMENT_AUTHOR: overrides.author ?? 'solly-agent',
        ISSUE_NUMBER: '814',
        DISPATCH_PR: '814',
        RUNNER_TEMP: temporary,
        GITHUB_WORKSPACE: workspace,
        GITHUB_OUTPUT: output,
        PR_NUMBER: '814',
        HEAD_SHA: requestedSha,
        HEAD_REF: pr.head.ref,
        RAILWAY_PROJECT_ID: previewDeploy.env['RAILWAY_PROJECT_ID'],
        RAILWAY_SERVICE_ID: previewDeploy.env['RAILWAY_SERVICE_ID'],
        RAILWAY_PREVIEW_DOMAIN: 'georoids-preview-9313.up.railway.app',
        FIXTURE_CALLS: callsFile,
        FIXTURE_PR: JSON.stringify(pr),
        FIXTURE_CHECKOUT_SHA: overrides.mismatch === true ? 'b'.repeat(40) : requestedSha,
        FIXTURE_SERVED_SHA: overrides.stale === true ? 'c'.repeat(40) : requestedSha,
        FIXTURE_API_FAIL: overrides.apiFailure === true ? '1' : '0',
        FIXTURE_PERMISSION: overrides.permission ?? 'write',
        FIXTURE_PERMISSION_FAIL: overrides.permissionFailure === true ? '1' : '0',
        FIXTURE_UPLOAD_FAIL: overrides.uploadFailure === true ? '1' : '0',
        FIXTURE_HEALTH_FAIL: overrides.healthFailure === true ? '1' : '0',
        FIXTURE_HTML_FAIL: overrides.htmlFailure === true ? '1' : '0',
      };
      const execute = (source: string) =>
        spawnSync('bash', ['-c', previewPollClock + source], {
          cwd: workspace,
          env,
          encoding: 'utf8',
          timeout: 10000,
        });
      const resolveStep = previewResolve.steps.find((step) => step.id === 'pr');
      assert.ok(resolveStep);
      const resolve = execute(requiredString(resolveStep.run));
      assert.equal(resolve.error, undefined, `${name}: resolve fixture failed to execute`);
      const resolved = Object.fromEntries(
        readFileSync(output, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => line.split('='))
      );
      let deploy: SpawnSyncReturns<string> | undefined;
      if (resolve.status === 0 && resolved.skip === 'false') {
        assert.equal(resolved.head_sha, requestedSha);
        deploy = execute(previewRun);
        assert.equal(deploy.error, undefined, `${name}: deploy fixture failed to execute`);
        if (deploy.status !== 0) {
          assert.equal(execute(requiredString(previewReport.run)).status, 0);
        }
      } else if (resolve.status !== 0) {
        assert.equal(
          execute(
            requiredString(requiredStep(previewResolve.steps, previewResolve.steps.length - 1).run)
          ).status,
          0
        );
      }
      const calls = readFileSync(callsFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(fixtureCall);
      return { resolve, resolved, deploy, calls, workspace, temporary };
    };
    const failureCases: [string, PreviewOptions, number][] = [
      ['unreadable-pr', { apiFailure: true }, 0],
      ['fork', { fork: true }, 0],
      ['closed-pr', { closed: true }, 0],
      ['wrong-checkout', { mismatch: true }, 0],
      ['symlink', { symlink: true }, 0],
      ['failed-upload', { uploadFailure: true }, 1],
      ['stale-deployment', { stale: true }, 1],
      ['unhealthy-deployment', { healthFailure: true }, 1],
      ['missing-client', { htmlFailure: true }, 1],
    ];
    for (const [name, options, uploads] of failureCases) {
      const result = runPreview(name, options);
      assert.notEqual(result.deploy?.status ?? result.resolve.status, 0, `${name} must reject`);
      assert.equal(
        result.calls.filter((call) => call.command === 'npm').length,
        uploads,
        `${name}: upload admission`
      );
      const comments = result.calls.filter(
        (call) => call.command === 'gh' && call.args[0] === 'pr'
      );
      assert.equal(comments.length, 1, `${name}: report the failure`);
      assert.doesNotMatch(
        requiredString(at(comments, 0).args.at(-1)),
        /^Preview for /u,
        `${name}: never report success`
      );
    }
    for (const permission of ['write', 'admin']) {
      const result = runPreview(`comment-${permission}`, { comment: '/preview', permission });
      assert.equal(result.resolve.status, 0, result.resolve.stderr);
      assert.ok(result.deploy);
      assert.equal(result.deploy.status, 0, result.deploy.stderr);
      assert.equal(
        at(result.calls, 0).args[3],
        'repos/jsolly/GeoRoids/collaborators/solly-agent/permission'
      );
      assert.equal(at(result.calls, 1).args[1], 'repos/jsolly/GeoRoids/pulls/814');
    }
    const deniedCases: [string, PreviewOptions][] = [
      ...['read', 'triage', 'none', '', 'null', '{"permission":"write"}', 'write\nadmin'].map(
        (permission, index): [string, PreviewOptions] => [
          `denied-permission-${index}`,
          { permission },
        ]
      ),
      ['permission-api-error', { permissionFailure: true }],
      ['invalid-author', { author: '../solly-agent' }],
      ['comment-fork', { fork: true }],
      ['comment-closed', { closed: true }],
      ['comment-bad-head', { badHead: true }],
    ];
    for (const [name, options] of deniedCases) {
      const result = runPreview(name, { comment: '/preview', ...options });
      assert.notEqual(result.resolve.status, 0, `${name} must reject`);
      assert.equal(result.resolved.skip, undefined, `${name} must not authorize deployment`);
      assert.equal(result.resolved.head_sha, undefined, `${name} must not release a head`);
      assert.equal(result.deploy, undefined, `${name} must not start the secret-bearing job`);
      assert.equal(
        result.calls.some((call) => call.command === 'npm'),
        false
      );
    }
    for (const [index, comment] of [
      'please /preview',
      '/preview now',
      '/preview-extra',
      'quoted\n/preview',
    ].entries()) {
      const result = runPreview(`non-request-${index}`, { comment });
      assert.equal(result.resolve.status, 0, result.resolve.stderr);
      assert.equal(result.resolved.skip, 'true');
      assert.equal(result.deploy, undefined);
      assert.deepEqual(result.calls, [], 'non-requests must not reach GitHub or Railway');
    }
    const success = runPreview('matching-deployment');
    assert.ok(success.deploy);
    assert.equal(success.deploy.status, 0, success.deploy.stderr);
    const uploads = success.calls.filter((call) => call.command === 'npm');
    assert.equal(uploads.length, 1);
    assert.deepEqual(at(uploads, 0).args, [
      'exec',
      '--yes',
      '--package=@railway/cli@5.50.2',
      '--',
      'railway',
      'up',
      success.workspace,
      '--path-as-root',
      '--ci',
      '--project',
      previewDeploy.env['RAILWAY_PROJECT_ID'],
      '--service',
      previewDeploy.env['RAILWAY_SERVICE_ID'],
      '--environment',
      'preview',
      '--message',
      `preview PR 814 codex/preview-test ${requestedSha}`,
    ]);
    const comments = success.calls.filter((call) => call.command === 'gh' && call.args[0] === 'pr');
    assert.equal(comments.length, 1);
    assert.match(
      requiredString(at(comments, 0).args.at(-1)),
      new RegExp(`^Preview for .*${requestedSha}`, 'u')
    );
  } finally {
    rmSync(previewFixture, { recursive: true, force: true });
  }

  // Execute the actual integration pipeline with coded runner/tee/receipt outcomes.
  // No app service or gameplay workload is started by these shell fixtures.
  const fixture = mkdtempSync(join(tmpdir(), 'georoids-ci-pipeline-'));
  try {
    mkdirSync(join(fixture, 'scripts'));
    mkdirSync(join(fixture, 'bin'));
    mkdirSync(join(fixture, '.performance/ci-code-integration'), { recursive: true });
    writeFileSync(
      join(fixture, 'scripts/test-runner.sh'),
      '#!/bin/sh\nprintf "coded integration output\\n"\nexit "$CODED_RUNNER_EXIT"\n',
      { mode: 0o755 }
    );
    writeFileSync(
      join(fixture, 'bin/tee'),
      '#!/bin/sh\ncat > "$1"\ncat "$1"\nexit "$CODED_TEE_EXIT"\n',
      { mode: 0o755 }
    );
    const called = join(fixture, 'receipt-called');
    writeFileSync(
      join(fixture, 'bin/node'),
      '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CODED_RECEIPT_CALLED"\nexit "$CODED_RECEIPT_EXIT"\n',
      { mode: 0o755 }
    );
    for (const runnerExit of [0, 7]) {
      for (const teeExit of [0, 8]) {
        for (const receiptExit of [0, 9]) {
          rmSync(called, { force: true });
          const result: SpawnSyncReturns<string> = spawnSync(
            'bash',
            ['-c', requiredString(integration.run)],
            {
              cwd: fixture,
              env: {
                ...process.env,
                PATH: `${join(fixture, 'bin')}:${process.env['PATH']}`,
                CODED_RUNNER_EXIT: String(runnerExit),
                CODED_TEE_EXIT: String(teeExit),
                CODED_RECEIPT_EXIT: String(receiptExit),
                CODED_RECEIPT_CALLED: called,
                GEOROIDS_CODE_INTEGRATION_RECEIPT: join(
                  fixture,
                  '.performance/ci-code-integration/runner.json'
                ),
              },
              encoding: 'utf8',
            }
          );
          assert.equal(result.error, undefined);
          assert.equal(result.status === 0, runnerExit === 0 && teeExit === 0 && receiptExit === 0);
          if (runnerExit === 0 && teeExit === 0) {
            assert.match(readFileSync(called, 'utf8'), /validateCodeIntegrationReceipt/u);
          } else {
            assert.equal(existsSync(called), false);
          }
        }
      }
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }

  // The media lane verifies the committed baseline. Only after that check fails does it render a
  // candidate outside the checkout and upload it for review; CI never writes the committed assets.
  assert.equal(manifest.scripts['wiki:media:check'], 'tsx scripts/wiki-media.ts --verify');
  assert.equal(manifest.scripts['wiki:media'], 'tsx scripts/wiki-media.ts');
  const mediaSteps = requiredJob(ci, 'wiki-media').steps;
  assert.deepEqual(
    mediaSteps.filter((step) => /^npm run /u.test(step.run ?? '')).map((step) => step.run),
    commandsByLane['wiki-media']
  );
  const mediaCheck = mediaSteps.find((step) => step.run === 'npm run wiki:media:check');
  assert.ok(mediaCheck);
  assert.equal(mediaCheck.id, 'wiki-media');
  assert.equal(mediaCheck.if, "steps.verified-tree.outputs.run_full != 'false'");
  const mediaCandidate = mediaSteps.filter(
    (step) => step.if === "failure() && steps.wiki-media.outcome == 'failure'"
  );
  assert.deepEqual(
    mediaCandidate.map((step) => step.run ?? step.uses),
    [
      'npm run wiki:media -- --output "$RUNNER_TEMP/wiki-media-baseline"',
      pinnedAction('actions/upload-artifact'),
    ]
  );
  assert.equal(at(mediaCandidate, 1).with['path'], `\${{ runner.temp }}/wiki-media-baseline`);

  // Execute the actual aggregate step for all 16384 GitHub dependency outcomes.
  const aggregate = required.steps.find(
    (step) => step.name === 'Require all seven validation lanes to pass'
  );
  assert.ok(aggregate);
  const laneResults = {
    STATIC_RESULT: 'static-checks',
    RUNNER_RESULT: 'runner-contracts',
    ACTIONS_RESULT: 'actions-contracts',
    INTEGRATION_RESULT: 'integration-tests',
    UNIT_RESULT: 'unit-tests',
    WIKI_MEDIA_RESULT: 'wiki-media',
    RAILPACK_RESULT: 'railpack-build',
  };
  for (const [variable, lane] of Object.entries(laneResults)) {
    assert.equal(aggregate.env[variable], `\${{ needs.${lane}.result }}`);
  }
  const outcomes = ['success', 'failure', 'cancelled', 'skipped'];
  const combinations = Object.keys(laneResults).reduce<Record<string, string>[]>(
    (rows, variable) =>
      rows.flatMap((row) => outcomes.map((outcome) => ({ ...row, [variable]: outcome }))),
    [{}]
  );
  assert.equal(combinations.length, 16384);
  // Keep every actual-script execution isolated without restarting Bash for each row.
  // A child start marker prevents a failed fork from counting as an expected rejection.
  const script = combinations
    .map((results, index) => {
      const variables = Object.entries(results)
        .map(([key, value]) => {
          assert.match(key, /^[A-Z_]+$/u);
          return `export ${key}='${value.replaceAll("'", "'\\''")}'`;
        })
        .join('\n');
      return `(
  printf 'S\\t${index}\\n' >&3
  exec 3>&-
${variables}
${requiredString(aggregate.run)}
) </dev/null
task_ci_aggregate_status=$?
printf 'E\\t${index}\\t%s\\n' "$task_ci_aggregate_status" >&3
`;
    })
    .join('\n');
  const aggregateResult: SpawnSyncReturns<string> = spawnSync('bash', ['-s'], {
    input: script,
    env: process.env,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(aggregateResult.error, undefined);
  assert.equal(aggregateResult.signal, null);
  assert.equal(aggregateResult.status, 0, aggregateResult.stderr);
  const outcomesOutput = aggregateResult.output[3];
  assert.ok(typeof outcomesOutput === 'string');
  const records = outcomesOutput.split('\n');
  assert.equal(records.pop(), '');
  assert.equal(records.length, combinations.length * 2);
  for (const [index, results] of combinations.entries()) {
    assert.equal(records[index * 2], `S\t${index}`);
    const completed = records[index * 2 + 1];
    assert.ok(completed);
    const match = completed.match(/^E\t(\d+)\t(\d+)$/u);
    assert.ok(match);
    assert.equal(Number(match[1]), index);
    assert.equal(
      Number(match[2]),
      Object.values(results).every((outcome) => outcome === 'success') ? 0 : 1
    );
  }

  process.stdout.write(
    'CI contracts passed: seven parallel lanes, exact command coverage, fail-closed aggregation, mandatory local tests, and failure propagation.\n'
  );
});

test('every pull request and main push runs the complete unit suite in CI', () => {
  const root = new URL('../', import.meta.url);
  const ci = workflow(parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8')));
  // Commits run only fast checks, so the unit suite runs here on every event, beside the other lanes.
  const unit = requiredJob(ci, 'unit-tests');
  assert.equal(unit.if, undefined);
  assert.deepEqual(
    unit.steps.map((step) => step.run ?? step.uses),
    [
      pinnedAction('actions/checkout'),
      'bash scripts/ci-verified-tree.sh',
      pinnedAction('jdx/mise-action'),
      'echo "MISE_GITHUB_TOKEN=" >> "$GITHUB_ENV"',
      'npm ci',
      'npm run test',
      pinnedAction('actions/upload-artifact'),
    ]
  );
  assert.deepEqual(requiredStep(unit.steps, 2).with, {
    version: '2026.9.12',
    add_shims_to_path: false,
    cache: false,
    install_args: 'node',
  });
  for (const step of unit.steps.slice(2, 6)) {
    assert.equal(step.if, "steps.verified-tree.outputs.run_full != 'false'");
  }
  // The gate's unit stage runs this same script: the unit and component projects, admitted.
  assert.equal(
    manifestValue(readFileSync(new URL('package.json', root), 'utf8')).scripts['test'],
    'node scripts/validation-admission.mjs unit -- vitest run --config config/testing/vitest.ts --project unit --project components'
  );
});

test('the preview poll clock delegates every sleep, advances only ten-second polls and preserves failures', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'georoids-preview-clock-'));
  try {
    const bin = join(root, 'bin');
    const calls = join(root, 'calls');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'sleep'),
      `#!/usr/bin/env bash\nprintf '%s|%s\\n' "$#" "$*" >> "$FIXTURE_CALLS"\nexit "\${FIXTURE_SLEEP_EXIT:-0}"\n`,
      { mode: 0o755 }
    );
    const result = spawnSync(
      'bash',
      [
        '-c',
        `${previewPollClock}
set -euo pipefail
# Unsetting SECONDS makes it an ordinary integer for deterministic boundary checks.
unset SECONDS
SECONDS=40
sleep 9
printf '%s\\n' "$SECONDS"
sleep 10 extra
printf '%s\\n' "$SECONDS"
sleep 10
printf '%s\\n' "$SECONDS"
export FIXTURE_SLEEP_EXIT=7
task_ci_sleep_result=0
sleep 10 || task_ci_sleep_result=$?
printf '%s %s\\n' "$SECONDS" "$task_ci_sleep_result"
`,
      ],
      {
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'BASH_ENV')),
          PATH: `${bin}:${process.env['PATH']}`,
          FIXTURE_CALLS: calls,
        },
        encoding: 'utf8',
      }
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '40\n40\n941\n1842 7\n');
    assert.equal(readFileSync(calls, 'utf8'), '1|9\n2|10 extra\n1|10\n1|10\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('required PR CI rejects every unsuccessful security result without caching scanners', () => {
  const root = new URL('../', import.meta.url);
  const ci = workflow(parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8')));
  const required = requiredJob(ci, 'ci');
  const security = requiredJob(ci, 'security');
  const scanners = {
    SEMGREP_RESULT: 'semgrep',
    OSV_RESULT: 'osv-scanner',
    ZIZMOR_RESULT: 'zizmor',
  } as const;
  assert.deepEqual(security.needs, Object.values(scanners));
  assert.equal(security.if, "always() && github.event_name == 'pull_request'");
  assert.equal(security['continue-on-error'], undefined);
  assert.deepEqual(security.permissions, { contents: 'read' });
  for (const name of Object.values(scanners)) {
    const scanner = requiredJob(ci, name);
    assert.equal(scanner.if, "github.event_name == 'pull_request'");
    assert.deepEqual(scanner.permissions, { contents: 'read' });
    assert.equal(scanner['continue-on-error'], undefined);
    for (const step of scanner.steps) {
      assert.equal(step.if, undefined, `${name} steps must not skip their scan`);
      assert.equal(step['continue-on-error'], undefined, `${name} failures must propagate`);
    }
    assert.equal(
      scanner.steps.some((step) => step.id === 'verified-tree'),
      false
    );
  }
  // zizmor's checks that a pinned commit belongs to its action and matches its release comment
  // call the GitHub API, so the audit runs online with the job's read-only token. The job runs no
  // action, because one pinned to an impostor commit would run before the audit that must reject
  // it: it fetches the pull request's merge commit with git, without a token.
  const zizmor = requiredJob(ci, 'zizmor').steps;
  assert.deepEqual(
    zizmor.map((step) => step.uses),
    [undefined, undefined],
    'the zizmor job must run no action before its audit'
  );
  assert.deepEqual(
    zizmor.map((step) => step.run),
    [
      [
        'set -euo pipefail',
        'git init -q .',
        'git fetch -q --depth=1 --no-tags "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY.git" "$GITHUB_SHA"',
        'git checkout -q --detach FETCH_HEAD',
        'test "$(git rev-parse HEAD)" = "$GITHUB_SHA"',
        '',
      ].join('\n'),
      'bash scripts/security-scan.sh zizmor-online',
    ]
  );
  assert.deepEqual(requiredStep(zizmor, 0).env, {}, 'the zizmor fetch needs no token');
  assert.deepEqual(requiredStep(zizmor, 1).env, {
    GH_TOKEN: `\${{ github.token }}`,
  });
  // Nothing around those two steps may change what the audit reads or which server it asks: no
  // workflow- or job-level env (GH_HOST, a proxy), defaults, container or services.
  const rawCi = record(parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8')));
  for (const key of ['env', 'defaults']) {
    assert.equal(Object.hasOwn(rawCi, key), false, `ci.yml must not set a workflow-level ${key}`);
  }
  const rawZizmor = record(record(rawCi['jobs'])['zizmor']);
  assert.deepEqual(
    Object.keys(rawZizmor),
    ['permissions', 'if', 'name', 'runs-on', 'timeout-minutes', 'steps'],
    'the zizmor job holds only its trigger, permissions, runner and two steps'
  );
  assert.equal(
    rawZizmor['runs-on'],
    'ubuntu-24.04',
    'the zizmor job runs on the pinned GitHub-hosted ubuntu-24.04 runner'
  );
  const rawZizmorSteps: unknown = rawZizmor['steps'];
  assert.ok(Array.isArray(rawZizmorSteps));
  assert.deepEqual(
    rawZizmorSteps.map((step: unknown) => Object.keys(record(step))),
    [
      ['name', 'run'],
      ['name', 'env', 'run'],
    ],
    'the zizmor steps hold only their names, commands and the audit token'
  );
  // The same pull request that edits a pin must not be able to switch those checks off. zizmor
  // skips an audit the config disables or ignores for a workflow, drops a finding that a
  // `# zizmor: ignore[...]` comment on any line of its step names, and skips the release-comment
  // check for every step an actions.lock file covers. An inline ignore sits on the line it excuses
  // and names its rules; none may name one of the online pin audits.
  const onlineAudits = [
    'impostor-commit',
    'ref-version-mismatch',
    'ref-confusion',
    'known-vulnerable-actions',
  ];
  const githubDirectory = fileURLToPath(new URL('.github/', root));
  const githubYaml = readdirSync(githubDirectory, { encoding: 'utf8', recursive: true }).filter(
    (name) => /\.ya?ml$/iu.test(name)
  );
  assert.ok(githubYaml.includes('workflows/ci.yml'), 'the .github tree must be read');
  for (const name of githubYaml) {
    // Plain names keep the file this test reads and the file zizmor audits the same one: no
    // escape, control, space or look-alike character can make the two disagree.
    assert.match(
      name,
      /^[\w.-]+(?:\/[\w.-]+)*$/u,
      `${JSON.stringify(`.github/${name}`)} must be named with ASCII letters, digits, '.', '_' and '-' only`
    );
    // zizmor collects a file only when its name ends in a lowercase .yml or .yaml extension after
    // a non-empty stem, so `x.YML` or a bare `.yml` would escape the audit while the checks in this
    // file still read it.
    assert.ok(
      ['.yml', '.yaml'].includes(extname(name)),
      `.github/${name} must be named with a lowercase .yml or .yaml extension after its stem`
    );
    for (const ignore of readFileSync(join(githubDirectory, name), 'utf8').matchAll(
      /zizmor:\s*ignore(?<rules>\[[^\]\n]*\])?/giu
    )) {
      const rules = ignore.groups?.['rules'];
      assert.ok(rules, `.github/${name}: an inline zizmor ignore must name its rules`);
      for (const rule of rules.slice(1, -1).split(',')) {
        assert.equal(
          onlineAudits.includes(rule.trim().toLowerCase()),
          false,
          `.github/${name} must not ignore ${rule.trim()}, which checks each pinned commit online`
        );
      }
    }
  }
  const zizmorConfig = record(
    parse(readFileSync(new URL('config/security/zizmor.yml', root), 'utf8'))
  );
  assert.deepEqual(Object.keys(zizmorConfig), ['rules'], 'zizmor.yml holds only rule exceptions');
  const zizmorRules = record(zizmorConfig['rules']);
  for (const audit of onlineAudits) {
    assert.equal(
      Object.hasOwn(zizmorRules, audit),
      false,
      `zizmor.yml must not configure ${audit}, which checks each pinned commit online`
    );
  }
  assert.equal(
    existsSync(new URL('.github/workflows/actions.lock', root)),
    false,
    'an actions.lock file would make zizmor skip the release-comment check for the steps it lists'
  );
  // zizmor's default collection also skips a file a .gitignore entry names, which GitHub still
  // runs. zizmor-online collects everything anyway, and no tracked file under .github is ignored.
  const ignoredGithubFiles = spawnSync(
    'git',
    ['ls-files', '--cached', '--ignored', '--exclude-standard', '--', '.github'],
    { cwd: root, encoding: 'utf8' }
  );
  assert.equal(ignoredGithubFiles.status, 0, ignoredGithubFiles.stderr);
  assert.equal(
    ignoredGithubFiles.stdout,
    '',
    'no tracked file under .github may match an ignore rule, or zizmor would skip it'
  );
  // Node follows a symlinked directory and zizmor does not, so a linked .github/workflows would
  // pass every check above while zizmor audited none of its workflows. No tracked entry under
  // .github may be a symlink (git mode 120000). The symlink check comes first: a linked directory
  // also hides ci.yml from the index, and its failure should name the link.
  const githubEntries = spawnSync('git', ['ls-files', '--stage', '--', '.github'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(githubEntries.status, 0, githubEntries.stderr);
  assert.deepEqual(
    githubEntries.stdout.split('\n').filter((entry) => entry.startsWith('120000 ')),
    [],
    'no tracked entry under .github may be a symlink: zizmor does not follow a linked directory'
  );
  assert.match(githubEntries.stdout, /\t\.github\/workflows\/ci\.yml$/mu, 'the index must be read');

  const guard = requiredStep(required.steps, 0);
  assert.equal(guard.name, 'Require pull request security scans');
  assert.equal(guard.if, "github.event_name == 'pull_request'");
  assert.equal(guard['continue-on-error'], undefined);
  assert.deepEqual(guard.env, { SECURITY: `\${{ needs.security.result }}` });
  const outcomes = ['success', 'failure', 'cancelled', 'skipped', '', 'unknown'];
  for (const outcome of outcomes) {
    const result = spawnSync('bash', ['-c', requiredString(guard.run)], {
      env: { ...process.env, SECURITY: outcome },
      encoding: 'utf8',
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status === 0, outcome === 'success');
  }

  const aggregate = requiredStep(security.steps, 0);
  assert.equal(aggregate.if, undefined);
  assert.equal(aggregate['continue-on-error'], undefined);
  const successful = Object.fromEntries(Object.keys(scanners).map((name) => [name, 'success']));
  for (const [variable, scanner] of Object.entries(scanners)) {
    assert.equal(aggregate.env[variable], `\${{ needs.${scanner}.result }}`);
    for (const outcome of outcomes) {
      const result = spawnSync('bash', ['-c', requiredString(aggregate.run)], {
        env: { ...process.env, ...successful, [variable]: outcome },
        encoding: 'utf8',
      });
      assert.equal(result.error, undefined);
      assert.equal(result.status === 0, outcome === 'success');
    }
  }
});

// Every string a parsed workflow holds, keys included, after YAML has resolved its
// quoting, escapes and line folding.
function workflowStrings(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') {
    found.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      workflowStrings(item, found);
    }
  } else if (isRecord(value)) {
    // A tagged node (`!!omap`, `!!set`, `!!binary`) parses to a Map, Set or Buffer
    // whose entries this walk cannot see, and a `<<` merge hides a job's fields from
    // the Environment check, so a workflow may hold neither.
    const prototype: unknown = Object.getPrototypeOf(value);
    assert.ok(
      prototype === Object.prototype || prototype === null,
      'a workflow may only hold plain YAML mappings, sequences and scalars'
    );
    for (const [key, item] of Object.entries(value)) {
      assert.notEqual(key, '<<', 'a workflow may not merge mappings with <<');
      found.push(key);
      workflowStrings(item, found);
    }
  }
  return found;
}

// The body of each `${{ … }}` in a string. A `}}` inside a single-quoted
// expression literal does not close the expression.
function expressionBodies(text: string): string[] {
  const bodies: string[] = [];
  for (let start = text.indexOf('${{'); start !== -1; start = text.indexOf('${{', start)) {
    let end = start + 3;
    for (let quoted = false; end < text.length; end++) {
      if (text[end] === "'") {
        quoted = !quoted;
      } else if (!quoted && text.startsWith('}}', end)) {
        break;
      }
    }
    bodies.push(text.slice(start + 3, end));
    start = end;
  }
  return bodies;
}

// A single-quoted expression literal is text; it reaches no context.
const expressionLiteral = /'(?:[^']|'')*'/gu;

// `secrets.NAME` is the only way to reach a secret by name. Any other use of the
// context (an index, a `*` filter, a dump, grouping or `||`) can reach every
// secret without naming one, so a name check cannot see it. GitHub refuses the
// context in an `if` condition, so a condition written without `${{ }}` cannot
// reach one.
const unnamedSecretAccess = /(?<![\w.-])secrets\b(?!\s*\.\s*[A-Za-z_][\w-]*)/iu;

function reachesUnnamedSecret(parsed: unknown): boolean {
  return workflowStrings(parsed)
    .flatMap((text) => expressionBodies(text))
    .some((expression) => unnamedSecretAccess.test(expression.replace(expressionLiteral, "''")));
}

// Secret and variable names are case-insensitive in GitHub expressions. The parsed
// strings catch a name spelled with YAML escapes; the source catches comments.
const retiredCredential = /railway-production-config|RAILWAY_CONFIG_(?:TOKEN|APPLY_ENABLED)/iu;

function namesRetiredCredential(source: string, parsed: unknown): boolean {
  return [source, ...workflowStrings(parsed)].some((text) => retiredCredential.test(text));
}

const probeJob = (lines: string) => `jobs:\n  probe:\n    runs-on: ubuntu-24.04\n${lines}`;
const probeStep = (line: string) => probeJob(`    steps:\n      - run: ${line}\n`);
const probeEnv = (key: string) =>
  probeJob(`    env:\n      "${key}": x\n    steps:\n      - run: echo\n`);

test('a workflow reaches each secret only by name, in every spelling', () => {
  const unnamed = [
    probeStep(`echo '\${{ secrets['X'] }}'`),
    probeStep(`echo '\${{ SECRETS['x'] }}'`),
    probeStep(`echo '\${{ toJSON(secrets) }}'`),
    probeStep(`echo '\${{ toJSON(secrets.*) }}'`),
    probeStep(`echo '\${{ join(secrets.*, ' ') }}'`),
    probeStep(`echo '\${{ toJSON((secrets)) }}'`),
    probeStep(`echo '\${{ toJSON(secrets || '') }}'`),
    probeStep(`echo '\${{ format('}}', toJSON(secrets)) }}'`),
    probeStep(`"echo \${{ secr\\x65ts['X'] }}"`),
    probeEnv(`\${{ toJSON(secrets) }}`),
  ];
  for (const source of unnamed) {
    assert.ok(
      reachesUnnamedSecret(parse(source)),
      `unnamed secret access must be rejected:\n${source}`
    );
  }
  const named = [
    probeStep(`echo '\${{ secrets.RAILWAY_TOKEN }}'`),
    probeStep('echo needs secrets RAILWAY_TOKEN'),
    probeStep(`echo '\${{ inputs.secrets }}'`),
    probeStep(`echo '\${{ hashFiles('config/secrets/**') }}'`),
    'jobs:\n  probe:\n    uses: ./.github/workflows/ci.yml\n    secrets: inherit\n',
  ];
  for (const source of named) {
    assert.ok(!reachesUnnamedSecret(parse(source)), `a named secret must be allowed:\n${source}`);
  }
});

test('a workflow never names the retired production Railway credential, in any spelling', () => {
  const retired = [
    probeStep(`"echo \${{ secrets.RAILWAY_CONFIG_TOK\\x45N }}"`),
    probeEnv('RAILWAY_CONFIG_APPLY_\\x45NABLED'),
    probeStep('echo  # railway-production-config'),
    probeStep(`"echo \${{ secrets.railway_config_tok\\x65n }}"`),
    probeStep('echo  # Railway-Production-Config'),
  ];
  for (const source of retired) {
    assert.ok(
      namesRetiredCredential(source, parse(source)),
      `the retired credential must be rejected:\n${source}`
    );
  }
  const current = probeStep(`echo '\${{ secrets.RAILWAY_TOKEN }}'`);
  assert.ok(!namesRetiredCredential(current, parse(current)));
});

test('a workflow holds only plain YAML, so no tag or merge hides a field from these checks', () => {
  const hidden = [
    probeJob(`    steps: !!omap\n      - run: echo \${{ toJSON(secrets) }}\n`),
    probeJob(`    env: !!set\n      ? \${{ toJSON(secrets) }}\n    steps:\n      - run: echo\n`),
    probeStep('!!binary cmFpbHdheQ=='),
    probeJob('    <<: { environment: production }\n    steps:\n      - run: echo\n'),
  ];
  for (const source of hidden) {
    assert.throws(() => workflowStrings(parse(source)), assert.AssertionError, source);
  }
});

test('no workflow reaches a production Railway credential', () => {
  for (const [name, source] of workflowSources()) {
    const parsed: unknown = parse(source);
    assert.ok(!reachesUnnamedSecret(parsed), `${name} must reach each secret as secrets.NAME`);
    assert.ok(
      !namesRetiredCredential(source, parsed),
      `${name} must not use the retired production Railway token; revoke it instead`
    );
    // A name check misses an Environment chosen by expression or a job handed to
    // another repository's workflow, so every job must name a literal Environment
    // from this list and may only call this repository's own reusable workflows.
    for (const [job, entry] of Object.entries(record(record(parsed)['jobs']))) {
      const fields = record(entry);
      const environment = fields['environment'];
      const environmentName = isRecord(environment) ? environment['name'] : environment;
      assert.ok(
        environmentName === undefined || environmentName === 'railway-preview',
        `${name} job ${job} may only use the railway-preview Environment`
      );
      const reusable = fields['uses'];
      assert.ok(
        reusable === undefined ||
          (typeof reusable === 'string' && reusable.startsWith('./.github/workflows/')),
        `${name} job ${job} may only call a reusable workflow from this repository`
      );
    }
  }
});

test('every mise-action step installs locked tools uncached, then clears its token', () => {
  let count = 0;
  for (const [name, source] of workflowSources()) {
    for (const [jobName, job] of Object.entries(record(record(parse(source))['jobs']))) {
      const steps = record(job)['steps'];
      if (!Array.isArray(steps)) {
        continue;
      }
      for (const [index, step] of steps.map(record).entries()) {
        if (!String(step['uses'] ?? '').startsWith('jdx/mise-action@')) {
          continue;
        }
        count += 1;
        const where = `${name} ${jobName} step ${index}`;
        const settings = record(step['with'] ?? {});
        assert.equal(settings['version'], '2026.9.12', where);
        assert.equal(settings['cache'], false, `${where}: a restored tool cache is unverified`);
        assert.equal(settings['add_shims_to_path'], false, where);
        assert.match(String(settings['install_args'] ?? ''), /^[a-z-]+(?: [a-z-]+)*$/u, where);
        assert.equal(
          record(steps[index + 1])['run'],
          'echo "MISE_GITHUB_TOKEN=" >> "$GITHUB_ENV"',
          `${where}: the next step must clear MISE_GITHUB_TOKEN`
        );
      }
    }
  }
  // Five validation lanes need tools (railpack-build needs none), plus the unit lane, the Semgrep
  // and OSV scans, coverage and both sanity checks.
  assert.equal(count, 11);
});

test('mise.lock pins exactly one entry per tool at its exact .mise.toml version, and installs lock', () => {
  const root = new URL('../', import.meta.url);
  const toml = readFileSync(new URL('.mise.toml', root), 'utf8');
  const lockText = readFileSync(new URL('mise.lock', root), 'utf8');
  const section = toml.split('\n[tools]\n')[1]?.split('\n[')[0] ?? '';
  const tools = [...section.matchAll(/^([a-z][a-z0-9-]*) = "([^"]+)"$/gmu)].map(
    (match) => [match[1] ?? '', match[2] ?? ''] as const
  );
  assert.deepEqual(
    tools.map(([name]) => name),
    ['node', 'gitleaks', 'uv', 'zizmor', 'osv-scanner']
  );
  for (const [name, version] of tools) {
    assert.match(version, /^[0-9]+\.[0-9]+\.[0-9]+$/u, name);
    const entries = [
      ...lockText.matchAll(
        new RegExp(`^\\[\\[tools\\.${name}\\]\\]\\nversion = "([^"]+)"$`, 'gmu')
      ),
    ];
    assert.deepEqual(
      entries.map((match) => match[1]),
      [version],
      name
    );
  }
  assert.match(toml, /^locked = true$/mu);
  // mise refuses an osv-scanner provenance.slsa subtable while the registry names no signer.
  assert.ok(lockText.includes('[[tools.osv-scanner]]'));
  assert.equal(/provenance\.slsa/u.test(lockText), false);
});
