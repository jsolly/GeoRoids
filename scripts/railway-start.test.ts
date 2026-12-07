import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'vitest';

const script = readFileSync(new URL('railway-start.sh', import.meta.url), 'utf8');
// Railpack installs mise tools under this fixed directory; fixtures put their own in its place.
const pinnedInstalls = '\ninstalls=/mise/installs\n';

type Launch = {
  status: number | null;
  stdout: string;
  stderr: string;
  /** The PID, working directory and arguments the installed Node ran with, if it ran. */
  launched: { pid: number; cwd: string; args: string } | undefined;
  /** Every node or mise stand-in on PATH or in the shims directory that ran. */
  markers: string[];
  node: string;
  /** The PID of the bash that ran the start command. */
  pid: number;
};

type Fixture = {
  /** The text of .nvmrc, or null for none. */
  nvmrc?: string | null;
  /** The version directory Node is installed under, or null for no install. */
  installed?: string | null;
  /** What the installed Node reports for --version; null makes --version exit non-zero. */
  reports?: string | null;
  /**
   * Replace the installed Node with a link: to a shim, to a shim that links to mise, or to the
   * node on PATH, or to itself; or make the whole version directory a link into the shims directory.
   */
  link?: 'shim' | 'shim-to-mise' | 'elsewhere' | 'version-directory' | 'cycle';
  executable?: boolean;
  /** The start command's arguments after the script, none for Railway's ordinary start. */
  entryArgs?: string[];
};

const marker = (directory: string, name: string) =>
  `#!/bin/sh\n: > "${directory}/${name}"\nexit 99\n`;

/**
 * Runs a copy of scripts/railway-start.sh the way Railway runs the start command
 * (`bash scripts/railway-start.sh` in the app directory), with its installs directory
 * replaced by a fixture's. A node and a mise stand-in sit first on PATH and in a mise
 * shims directory that is also on PATH; each leaves a marker if it ever runs.
 */
function launch({
  nvmrc = '26.14.0\n',
  installed = '26.14.0',
  reports = 'v26.14.0',
  link,
  executable = true,
  entryArgs = [],
}: Fixture = {}): Launch {
  const scratch = mkdtempSync(join(tmpdir(), 'georoids-railway-start-'));
  try {
    const app = join(scratch, 'app');
    const installs = join(scratch, 'mise', 'installs');
    const shims = join(scratch, 'mise', 'shims');
    const onPath = join(scratch, 'path');
    const markers = join(scratch, 'markers');
    const record = join(scratch, 'launched');
    for (const directory of [join(app, 'scripts'), installs, shims, onPath, markers]) {
      mkdirSync(directory, { recursive: true });
    }
    assert.equal(
      script.split(pinnedInstalls).length,
      2,
      'scripts/railway-start.sh must set installs=/mise/installs exactly once'
    );
    writeFileSync(
      join(app, 'scripts', 'railway-start.sh'),
      script.replace(pinnedInstalls, `\ninstalls='${installs}'\n`)
    );
    writeFileSync(join(app, 'server.ts'), '');
    mkdirSync(join(app, 'server'));
    writeFileSync(join(app, 'server', 'maintenance.ts'), '');
    writeFileSync(join(app, 'other.ts'), '');
    if (nvmrc !== null) {
      writeFileSync(join(app, '.nvmrc'), nvmrc);
    }
    writeFileSync(join(onPath, 'node'), marker(markers, 'path-node'), {
      mode: 0o755,
    });
    writeFileSync(join(onPath, 'mise'), marker(markers, 'path-mise'), {
      mode: 0o755,
    });
    writeFileSync(join(shims, 'mise'), marker(markers, 'shims-mise'), {
      mode: 0o755,
    });
    if (link === 'shim-to-mise') {
      // mise's real shims are links to the mise binary.
      symlinkSync(join(onPath, 'mise'), join(shims, 'node'));
    } else {
      writeFileSync(join(shims, 'node'), marker(markers, 'shims-node'), {
        mode: 0o755,
      });
    }
    const node = join(installs, 'node', installed ?? '26.14.0', 'bin', 'node');
    if (installed !== null && link === 'version-directory') {
      mkdirSync(join(shims, 'bin'));
      writeFileSync(join(shims, 'bin', 'node'), marker(markers, 'shims-bin-node'), { mode: 0o755 });
      mkdirSync(join(installs, 'node'));
      symlinkSync('../../shims', join(installs, 'node', installed));
    } else if (installed !== null) {
      mkdirSync(join(installs, 'node', installed, 'bin'), { recursive: true });
      if (link === 'elsewhere') {
        symlinkSync(join(onPath, 'node'), node);
      } else if (link === 'cycle') {
        symlinkSync('node', node);
      } else if (link) {
        symlinkSync('../../../../shims/node', node);
      } else {
        writeFileSync(
          node,
          `#!/bin/sh
if [ "$1" = --version ]; then ${reports === null ? 'exit 3' : `echo '${reports}'; exit 0`}; fi
printf '%s\\n' "$$" "$PWD" "$*" > '${record}'
`,
          { mode: 0o755 }
        );
        if (executable === false) {
          chmodSync(node, 0o644);
        }
      }
    }
    const result = spawnSync('bash', ['scripts/railway-start.sh', ...entryArgs], {
      cwd: app,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${onPath}:${shims}:${process.env['PATH'] ?? ''}`,
      },
      timeout: 10_000,
      killSignal: 'SIGKILL',
    });
    assert.equal(result.error, undefined);
    assert.equal(
      result.signal,
      null,
      'the start script must finish on its own, not by the test timeout'
    );
    let launched: Launch['launched'];
    if (existsSync(record)) {
      const [pid, cwd, args] = readFileSync(record, 'utf8').split('\n');
      launched = { pid: Number(pid), cwd: cwd ?? '', args: args ?? '' };
    }
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      launched,
      markers: readdirSync(markers).sort(),
      node,
      pid: result.pid,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** A start that failed loudly before running anything. */
function assertRefused(run: Launch, reason: RegExp): void {
  assert.equal(run.status, 1, run.stdout + run.stderr);
  // The refusal is the last line; a failed realpath prints its own reason first.
  assert.match(run.stderr, /(?:^|\n)✗ railway-start: [^\n]+\n$/u);
  assert.match(run.stderr, reason);
  assert.equal(run.stdout, '');
  assert.equal(run.launched, undefined, 'a refused start must not run the server');
  assert.deepEqual(run.markers, [], 'a refused start must run no node or mise from PATH');
}

test('the start runs the installed Node in place of the script, never a node or mise on PATH', () => {
  const run = launch();
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  assert.equal(run.stdout, `node v26.14.0 from ${run.node}\n`);
  assert.ok(run.launched, 'the installed Node must start the server');
  // exec: the server is the process Railway started and signals, as with a bare node command.
  assert.equal(run.launched.pid, run.pid, 'the server must replace the start script');
  assert.equal(run.launched.args, '--import tsx server.ts');
  assert.match(run.launched.cwd, /\/app$/u);
  assert.deepEqual(run.markers, []);
});

test('the maintenance start runs its entry on the installed Node in place of the script', () => {
  const run = launch({ entryArgs: ['server/maintenance.ts'] });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  assert.equal(run.stdout, `node v26.14.0 from ${run.node}\n`);
  assert.ok(run.launched, 'the installed Node must start the maintenance entry');
  assert.equal(run.launched.pid, run.pid, 'the maintenance server must replace the start script');
  assert.equal(run.launched.args, '--import tsx server/maintenance.ts');
  assert.deepEqual(run.markers, []);
});

test('an explicit server.ts entry starts the game server as the default does', () => {
  const run = launch({ entryArgs: ['server.ts'] });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.launched?.args, '--import tsx server.ts');
  assert.deepEqual(run.markers, []);
});

for (const entry of ['other.ts', './server.ts', 'server/maintenance', '', '--eval=1']) {
  test(`an entry outside the allow-list (${JSON.stringify(entry)}) fails the start`, () => {
    assertRefused(
      launch({ entryArgs: [entry] }),
      /unknown entry '.*'; Railway starts only server\.ts \(the default\) or server\/maintenance\.ts/u
    );
  });
}

test('more than one argument fails the start', () => {
  assertRefused(
    launch({ entryArgs: ['server/maintenance.ts', 'server.ts'] }),
    /takes at most one argument, the entry file; it was given 2/u
  );
});

test('a missing Node install fails the start', () => {
  assertRefused(
    launch({ installed: null }),
    /Node 26\.14\.0 is not installed at .*\/mise\/installs\/node\/26\.14\.0\/bin\/node/u
  );
});

test('a Node install that cannot run fails the start', () => {
  assertRefused(launch({ executable: false }), /is not executable/u);
});

test('a Node whose --version fails fails the start', () => {
  assertRefused(launch({ reports: null }), /--version failed/u);
});

test('a Node that reports another version fails the start', () => {
  assertRefused(launch({ reports: 'v26.13.1' }), /reports v26\.13\.1, not v26\.14\.0/u);
});

for (const nvmrc of ['26\n', '26.14\n', 'v26.14.0\n', 'lts/*\n', '26.14.0\r\n', ' 26.14.0\n', '']) {
  test(`a non-exact .nvmrc (${JSON.stringify(nvmrc)}) fails the start`, () => {
    assertRefused(launch({ nvmrc }), /\.nvmrc must name one exact Node version/u);
  });
}

test('a missing .nvmrc fails the start', () => {
  assertRefused(launch({ nvmrc: null }), /no \.nvmrc/u);
});

for (const link of ['shim', 'version-directory'] as const) {
  test(`an install that links into mise's shims (${link}) fails the start`, () => {
    assertRefused(launch({ link }), /in a shims directory/u);
  });
}

test('an install that links to a mise shim, itself a link to mise, fails the start', () => {
  assertRefused(
    launch({ link: 'shim-to-mise' }),
    /resolves to .*\/path\/mise, outside Node 26\.14\.0's install directory/u
  );
});

test('an install that links to a Node outside its install directory fails the start', () => {
  assertRefused(
    launch({ link: 'elsewhere' }),
    /resolves to .*\/path\/node, outside Node 26\.14\.0's install directory/u
  );
});

test('an install that is a link cycle fails the start', () => {
  assertRefused(launch({ link: 'cycle' }), /cannot be resolved \(a broken link or a link cycle\)/u);
});

test("the repository's .nvmrc names the exact Node version Railway runs", () => {
  const nvmrc = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8');
  assert.match(nvmrc, /^\d+\.\d+\.\d+\n$/u, 'scripts/railway-start.sh refuses any other .nvmrc');
});

// Railway never reads the development tool pins: Railpack installs only .nvmrc's Node.
test(".nvmrc, Railway's Node, is exactly mise.lock's node", () => {
  const nvmrc = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8');
  const locked = readFileSync(new URL('../mise.lock', import.meta.url), 'utf8').match(
    /^\[\[tools\.node\]\]\nversion = "([^"]+)"$/mu
  )?.[1];
  assert.match(nvmrc, /^[0-9]+\.[0-9]+\.[0-9]+\n$/u);
  assert.equal(nvmrc.trim(), locked);
});

test('railpack.json excludes .mise.toml and mise.lock, and no other tracked config would give Railpack a tool pin', () => {
  const railpack = JSON.parse(
    readFileSync(new URL('../railpack.json', import.meta.url), 'utf8')
  ) as { exclude: string[] };
  for (const path of ['.mise.toml', 'mise.lock', '.mise']) {
    assert.ok(railpack.exclude.includes(path), path);
  }
  // The files Railpack's version manager reads from the app root, besides .nvmrc: other config
  // names and local or environment variants, .tool-versions, .node-version and its config directories.
  const TOOL_CONFIG =
    /^(?:\.?mise(?:\.[\w-]+)*\.toml|\.tool-versions|\.node-version|\.config\/mise.*|\.?mise\/.+|\.mise\/.+)$/u;
  const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  });
  assert.equal(listed.status, 0, listed.stderr);
  const visible = listed.stdout
    .split('\n')
    .filter((file) => file && TOOL_CONFIG.test(file) && !railpack.exclude.includes(file));
  assert.deepEqual(visible, []);
  // Proof the pattern sees the names it must.
  for (const name of [
    'mise.toml',
    '.mise.local.toml',
    'mise.production.toml',
    '.tool-versions',
    '.node-version',
    '.config/mise.toml',
    '.config/mise/config.toml',
    'mise/config.toml',
  ]) {
    assert.ok(TOOL_CONFIG.test(name), name);
  }
});
