import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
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
import { dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, it } from 'vitest';
import { parse } from 'yaml';

/**
 * mise writes $MISE_STATE_DIR/tracked-configs on every call that loads a config, shims included,
 * and review windows fingerprint that state. So the gate's pinned tools come from the install
 * directories setup records (gate_use_pinned_tools, gate/run-pinned.sh), never from mise.
 * Every fixture here puts a `mise` first on PATH that writes that state and exits 99.
 */
const REPO = fileURLToPath(new URL('../', import.meta.url));
const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The caller's environment without Git state a hook may have exported. */
const GIT_FREE_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))
);
/** GIT_FREE_ENV without the caller's Git configuration, for fixture repositories. */
const GIT_ENV = { ...GIT_FREE_ENV, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

/** A Bash >= 5 by absolute path, so the PATH under test never chooses the shell. */
const BASH = (() => {
  const found = spawnSync('bash', ['-c', '(( BASH_VERSINFO[0] >= 5 )) && printf "%s" "$BASH"'], {
    encoding: 'utf8',
  });
  if (found.status !== 0 || !isAbsolute(found.stdout)) {
    throw new Error('The invoking environment must provide Bash >= 5');
  }
  return found.stdout;
})();

const ESC = String.fromCharCode(27);
/** A name that would clear the terminal line and return to its start if it reached the log raw. */
const CONTROL_NAME = `x${ESC}[2K\rok`;
// How printf %q writes CONTROL_NAME's control characters.
const ESCAPED_CONTROL = '\\E[2K\\r';
const NODE_VERSION = '26.14.0';
const UV_VERSION = '0.12.22';
const GITLEAKS_VERSION = '8.24.2';
const MISE_TOML = `[tools]\nnode = "${NODE_VERSION}"\nuv = "${UV_VERSION}"\n`;
const MISE_LOCK = [
  '[[tools.node]]',
  `version = "${NODE_VERSION}"`,
  'backend = "core:node"',
  '',
  '[[tools.uv]]',
  `version = "${UV_VERSION}"`,
  'backend = "aqua:astral-sh/uv"',
  '',
].join('\n');
const GITLEAKS_TOML = `${MISE_TOML}gitleaks = "${GITLEAKS_VERSION}"\n`;
const GITLEAKS_LOCK = `${MISE_LOCK}[[tools.gitleaks]]\nversion = "${GITLEAKS_VERSION}"\nbackend = "aqua:gitleaks/gitleaks"\n`;
const MISE_STUB = [
  '#!/usr/bin/env bash',
  'mkdir -p "$MISE_STATE_DIR/tracked-configs"',
  'echo "$0 $*" > "$MISE_STATE_DIR/tracked-configs/$$"',
  'exit 99',
  '',
].join('\n');

function tool(path: string, output: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/usr/bin/env bash\necho '${output}'\n`, { mode: 0o755 });
}

const digestOf = (toml: string, lock: string): string =>
  createHash('sha256').update(`${toml}${lock}`).digest('hex');

/** The repository files each fixture checkout holds, so its entry points run as they do here. */
const FIXTURE_FILES = [
  'gate/gate-lib.sh',
  'gate/run-pinned.sh',
  'gate/hooks/pre-commit',
  'scripts/check-mise-installs.sh',
  'scripts/security-scan.sh',
  'scripts/cursor-gitleaks-gate.sh',
  '.git-hooks/pre-commit',
  '.git-hooks/pre-push',
];

/** A checkout with .mise.toml, mise.lock, .nvmrc and the setup record naming the fixture's install directories. */
function fixture({ uvVersion = UV_VERSION, recordNode = true, nvmrc = `${NODE_VERSION}\n` } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'no-runtime-mise-')));
  scratch.push(root);
  const repo = join(root, 'repo');
  for (const file of FIXTURE_FILES) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    cpSync(join(REPO, file), join(repo, file));
  }
  writeFileSync(join(repo, '.mise.toml'), MISE_TOML);
  writeFileSync(join(repo, 'mise.lock'), MISE_LOCK);
  writeFileSync(join(repo, '.nvmrc'), nvmrc);
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: GIT_ENV });
    if (r.status !== 0) {
      throw new Error(r.stderr);
    }
  };
  spawnSync('git', ['init', '-q', repo], { encoding: 'utf8', env: GIT_ENV });
  // A commit, so the hooks and scans that read HEAD reach their tool check.
  git(
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'fixture'
  );
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const uvDir = join(root, `installs/uv/${UV_VERSION}/.mise-bins`);
  const nodeDir = join(root, `installs/node/${NODE_VERSION}/bin`);
  tool(join(uvDir, 'uv'), `uv ${uvVersion} (fixture 2026-01-01)`);
  // uv's install holds its uvx, which semgrep and the npm scripts run.
  tool(join(uvDir, 'uvx'), 'uvx fixture');
  tool(join(nodeDir, 'node'), `v${NODE_VERSION}`);
  mkdirSync(join(repo, '.git/pinned-tools'));
  const record = join(repo, '.git/pinned-tools', digestOf(MISE_TOML, MISE_LOCK));
  writeFileSync(record, `${[uvDir, ...(recordNode ? [nodeDir] : [])].join('\n')}\n`);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  symlinkSync(BASH, join(bin, 'bash'));
  writeFileSync(join(bin, 'mise'), MISE_STUB, { mode: 0o755 });
  const state = join(root, 'state');
  mkdirSync(state);
  return { root, repo, bin, state, uvDir, nodeDir, record };
}
type Fixture = ReturnType<typeof fixture>;

function run(
  f: Fixture,
  args: string[],
  path = `${f.bin}:/usr/bin:/bin`,
  extra: Record<string, string> = {},
  input = ''
) {
  const r = spawnSync(BASH, args, {
    cwd: f.repo,
    encoding: 'utf8',
    input,
    env: {
      HOME: f.root,
      LANG: 'C.UTF-8',
      PATH: path,
      MISE_STATE_DIR: f.state,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      ...extra,
    },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const useTools = (f: Fixture, path?: string, extra?: Record<string, string>) =>
  run(
    f,
    [
      '-c',
      'source gate/gate-lib.sh && gate_use_pinned_tools uv node && command -v uv node',
      'fixture',
    ],
    path,
    extra
  );
const runPinned = (f: Fixture, path?: string, extra?: Record<string, string>) =>
  run(f, ['gate/run-pinned.sh', 'uv', '--', 'uv', '--version'], path, extra);

/** A shims directory holding a uv shim that, like mise, writes its state if it ever runs. */
function plantShims(dir: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'uv'), MISE_STUB, { mode: 0o755 });
  return dir;
}

/** Put gitleaks in .mise.toml and mise.lock, and record <dirs> for those pins. */
function pinGitleaks(f: Fixture, dirs: string[]): void {
  writeFileSync(join(f.repo, '.mise.toml'), GITLEAKS_TOML);
  writeFileSync(join(f.repo, 'mise.lock'), GITLEAKS_LOCK);
  writeFileSync(
    join(f.repo, '.git/pinned-tools', digestOf(GITLEAKS_TOML, GITLEAKS_LOCK)),
    `${dirs.join('\n')}\n`
  );
}

/** How printf %q writes a path whose only special character is a space. */
const escapedSpaces = (path: string): string => path.replaceAll(' ', '\\ ');
/** The fix the gate's own refusals name. */
const SETUP_FIX = 'Fix: bash scripts/setup-agent-environment.sh';

const assertIncludes = (text: string, part: string, label = part): void =>
  assert.ok(text.includes(part), `${label}\n--- got ---\n${text}`);
/** No raw carriage return or escape byte reaches the output: printf %q writes them inside $'...'. */
const assertNoRawControl = (text: string): void => {
  assert.equal(text.includes('\r'), false, JSON.stringify(text));
  assert.equal(text.includes(ESC), false, JSON.stringify(text));
};

describe('pinned tools run without mise', () => {
  it('gate_use_pinned_tools and run-pinned.sh run the recorded tools and leave mise state untouched', () => {
    const f = fixture();
    const lib = useTools(f);
    assert.equal(lib.status, 0, lib.stderr);
    assert.deepEqual(lib.stdout.split('\n').filter(Boolean), [
      join(f.uvDir, 'uv'),
      join(f.nodeDir, 'node'),
    ]);
    const wrapped = run(f, [
      'gate/run-pinned.sh',
      'uv',
      'node',
      '--',
      BASH,
      '-c',
      'uv --version && node --version',
    ]);
    assert.equal(wrapped.status, 0, wrapped.stderr);
    assert.equal(wrapped.stdout, `uv ${UV_VERSION} (fixture 2026-01-01)\nv${NODE_VERSION}\n`);
    assert.equal(run(f, ['gate/run-pinned.sh', 'uv']).status, 2);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it("refuses a shims directory reached by name, through a link, ., .. or extra slashes, and mise's own by identity", () => {
    const f = fixture();
    const shims = plantShims(join(f.root, 'data/mise/shims'));
    const link = join(f.root, 'tools-link');
    symlinkSync(shims, link);
    mkdirSync(join(f.root, 'data/mise/other'));
    // mise's own shims directory under MISE_DATA_DIR, which no …/mise/shims name gives away.
    const ownData = join(f.root, '.mise');
    const own = plantShims(join(ownData, 'shims'));
    const ownLink = join(f.root, 'own-link');
    symlinkSync(own, ownLink);
    const cases: [string, Record<string, string>][] = [
      [shims, {}],
      [link, {}],
      [`${link}/`, {}],
      [`${shims}/.`, {}],
      [`${f.root}/data/mise/other/../shims`, {}],
      [`${f.root}//data//mise//shims//`, {}],
      // Not yet created: refused by its name alone.
      [`${f.root}//absent//mise//shims//`, {}],
      [own, { MISE_DATA_DIR: ownData }],
      [ownLink, { MISE_DATA_DIR: ownData }],
    ];
    for (const [entry, extra] of cases) {
      const path = `${entry}:${f.bin}:/usr/bin:/bin`;
      for (const r of [useTools(f, path, extra), runPinned(f, path, extra)]) {
        assert.notEqual(r.status, 0, entry);
        assertIncludes(r.stderr, `PATH holds the shims directory ${entry}`);
        assertIncludes(
          r.stderr,
          '  Fix: remove it from PATH (drop the shims activation from your shell profile, or the line that adds it), then use the export PATH line repository setup printed.\n'
        );
      }
    }
    // Without MISE_DATA_DIR naming it, mise's own directory is not refused for its name alone.
    assert.equal(useTools(f, `${own}:${f.bin}:/usr/bin:/bin`).status, 0);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses a PATH entry or record line that starts with ~, which only Bash expands', () => {
    const f = fixture();
    const ownData = join(f.root, '.mise');
    plantShims(join(ownData, 'shims'));
    symlinkSync(plantShims(join(f.root, 'data/mise/shims')), join(f.root, 'tools-link'));
    // HOME is the fixture root, so Bash would find each shim through these entries (~/bin holds the mise stub).
    const home = { MISE_DATA_DIR: ownData };
    for (const entry of ['~/.mise/shims', '~/tools-link', '~/bin']) {
      const path = `${entry}:${f.bin}:/usr/bin:/bin`;
      for (const r of [useTools(f, path, home), runPinned(f, path, home)]) {
        assert.notEqual(r.status, 0, entry);
        assertIncludes(
          r.stderr,
          `✗ PATH entry \\${entry} starts with ~, which only Bash expands, so it cannot be checked for a shims directory.`
        );
        assertIncludes(r.stderr, '  Fix: write each such PATH entry as an absolute path.\n');
      }
    }
    appendFileSync(f.record, '~/bin\n');
    const recorded = useTools(f);
    assert.notEqual(recorded.status, 0);
    assertIncludes(
      recorded.stderr,
      '✗ pinned tools: install directory \\~/bin is not an existing absolute directory. Fix: bash scripts/setup-agent-environment.sh'
    );
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('reads a PATH entry holding a newline as one entry, so a shims entry after it is still refused', () => {
    const f = fixture();
    const shims = plantShims(join(f.root, 'data/mise/shims'));
    const r = useTools(f, `/tmp/a\nb:${shims}:${f.bin}:/usr/bin:/bin`);
    assert.notEqual(r.status, 0);
    assertIncludes(r.stderr, `PATH holds the shims directory ${shims}`);
    const kept = run(
      f,
      [
        '-c',
        'source gate/gate-lib.sh && gate_use_pinned_tools uv && printf "%s" "$PATH"',
        'fixture',
      ],
      `${f.bin}:/tmp/a\nb:/usr/bin:/bin`
    );
    assert.equal(kept.status, 0, kept.stderr);
    assert.ok(kept.stdout.startsWith(`${f.uvDir}:${f.nodeDir}:`), kept.stdout);
    assert.ok(kept.stdout.endsWith(`${f.bin}:/tmp/a\nb:/usr/bin:/bin`), kept.stdout);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses a recorded directory that is a shims directory, by name or through a link', () => {
    for (const named of [true, false]) {
      const f = fixture();
      const shims = plantShims(join(f.root, 'data/mise/shims'));
      const recorded = named ? shims : join(f.root, 'pinned-link');
      if (!named) {
        symlinkSync(shims, recorded);
      }
      appendFileSync(f.record, `${recorded}\n`);
      const r = useTools(f);
      assert.notEqual(r.status, 0);
      assertIncludes(
        r.stderr,
        `✗ pinned tools: install directory ${recorded} is a shims directory, whose tools run the version manager. Fix: bash scripts/setup-agent-environment.sh`
      );
      assert.deepEqual(readdirSync(f.state), []);
    }
  });

  it('refuses a recorded directory whose name holds a control character, and prints the name escaped', () => {
    // A carriage return survives in the record and in the export line setup prints, and an escape
    // sequence could rewrite the terminal line that refuses it. Absolute names reach the
    // control-character refusal; a relative one the absolute-directory refusal, and a shims name the
    // shims refusal, which escape the name too.
    for (const [name, absolute, why] of [
      ['evil\r', true, 'holds a character PATH or the export line cannot carry'],
      [CONTROL_NAME, true, 'holds a character PATH or the export line cannot carry'],
      [CONTROL_NAME, false, 'is not an existing absolute directory'],
      [
        `${CONTROL_NAME}/mise/shims`,
        true,
        'is a shims directory, whose tools run the version manager',
      ],
    ] as const) {
      const f = fixture();
      const evil = absolute ? join(f.root, name) : name;
      if (absolute) {
        mkdirSync(evil, { recursive: true });
      }
      appendFileSync(f.record, `${evil}\n`);
      const r = useTools(f);
      const label = JSON.stringify(evil);
      assert.notEqual(r.status, 0, label);
      assertIncludes(r.stderr, "✗ pinned tools: install directory $'", label);
      assertIncludes(r.stderr, `${why}. Fix: bash scripts/setup-agent-environment.sh`, label);
      assertNoRawControl(r.stderr);
      assert.deepEqual(readdirSync(f.state), []);
    }
  });

  it('prints a tool found outside the recorded directories escaped', () => {
    const f = fixture({ recordNode: false });
    const dir = join(f.root, CONTROL_NAME);
    tool(join(dir, 'node'), `v${NODE_VERSION}`);
    const r = useTools(f, `${dir}:${f.bin}:/usr/bin:/bin`);
    assert.notEqual(r.status, 0);
    assertIncludes(r.stderr, "✗ pinned tools: node resolves to $'");
    assertIncludes(r.stderr, 'outside the recorded pinned directories');
    assertNoRawControl(r.stderr);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('prints a tool that reports another version, a gitleaks whose bytes are not the pinned release, and PATH entries it refuses, escaped', () => {
    const f = fixture();
    const gitleaks = join(f.root, CONTROL_NAME, 'gitleaks');
    tool(gitleaks, `v${GITLEAKS_VERSION}`);
    const verified = run(f, [
      '-c',
      'source gate/gate-lib.sh && gate__verify_gitleaks_bin "$1"',
      'fixture',
      gitleaks,
    ]);
    // A uv that reports a version mise.lock does not pin, in a directory with that name.
    const stale = join(f.root, CONTROL_NAME, 'stale');
    tool(join(stale, 'uv'), 'uv 0.12.21 (fixture 2026-01-01)');
    const reported = run(f, [
      '-c',
      'source gate/gate-lib.sh && gate__require_locked_version . uv "$1"',
      'fixture',
      join(stale, 'uv'),
    ]);
    const shims = plantShims(join(f.root, CONTROL_NAME, 'mise/shims'));
    for (const [r, refusal, route] of [
      [verified, "✗ gitleaks checksum mismatch for $'", 'it is not the official'],
      [reported, "✗ pinned tools: $'", `reports uv 0.12.21, but mise.lock pins uv ${UV_VERSION}`],
      [
        useTools(f, `~${CONTROL_NAME}:${f.bin}:/usr/bin:/bin`),
        `✗ PATH entry $'~x${ESCAPED_CONTROL}ok'`,
        'starts with ~, which only Bash expands',
      ],
      [
        useTools(f, `${shims}:${f.bin}:/usr/bin:/bin`),
        "✗ PATH holds the shims directory $'",
        'Tools run from their install directories, never through a shim.',
      ],
    ] as const) {
      assert.notEqual(r.status, 0, r.stderr);
      assertIncludes(r.stderr, refusal);
      assertIncludes(r.stderr, route);
      assertNoRawControl(r.stderr);
    }
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('loading gate-lib runs nothing found on PATH', () => {
    const f = fixture();
    const stubs = join(f.root, 'stubs');
    mkdirSync(stubs);
    const log = join(f.root, 'ran.log');
    for (const name of [
      'git',
      'env',
      'dirname',
      'basename',
      'cat',
      'awk',
      'sed',
      'grep',
      'mktemp',
      'uname',
      'readlink',
      'realpath',
      'python3',
      'node',
      'uv',
      'mise',
    ]) {
      writeFileSync(join(stubs, name), `#!${BASH}\necho "${name} $*" >> "${log}"\nexit 99\n`, {
        mode: 0o755,
      });
    }
    const r = run(
      f,
      ['-c', 'source gate/gate-lib.sh && echo "loaded $GATE_HOOKS_DIR."', 'fixture'],
      stubs
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'loaded .\n');
    // An unstubbed command fails too: its "command not found" would be on stderr.
    assert.equal(r.stderr, '');
    assert.equal(existsSync(log), false);
  });

  it('an exported CDPATH with a decoy cannot move run-pinned.sh, check-mise-installs.sh or the installed pre-commit', () => {
    const f = fixture();
    const decoy = join(f.root, 'decoy');
    const marker = join(f.root, 'decoy.log');
    for (const dir of ['gate', 'scripts', 'bundle/hooks', 'bundle/scripts']) {
      mkdirSync(join(decoy, dir), { recursive: true });
    }
    writeFileSync(join(decoy, 'bundle/scripts/repo-python.sh'), `echo decoy >> "${marker}"\n`);
    const extra = { CDPATH: `${decoy}:.` };
    const pinned = runPinned(f, undefined, extra);
    assert.equal(pinned.status, 0, pinned.stderr);
    assert.equal(pinned.stdout, `uv ${UV_VERSION} (fixture 2026-01-01)\n`);
    const checked = run(
      f,
      ['scripts/check-mise-installs.sh', 'uv'],
      `${f.uvDir}:${f.bin}:/usr/bin:/bin`,
      { ...extra, MISE_DATA_DIR: f.root }
    );
    assert.equal(checked.status, 0, checked.stderr);
    // The installed hook runs its own bundle's dispatcher, here by a relative path.
    const bundle = join(f.repo, 'bundle');
    mkdirSync(join(bundle, 'hooks'), { recursive: true });
    mkdirSync(join(bundle, 'scripts'));
    const dispatched = join(f.root, 'dispatch.log');
    writeFileSync(join(bundle, 'scripts/repo-python.sh'), `echo "$*" >> "${dispatched}"\n`);
    cpSync(join(f.repo, 'gate/hooks/pre-commit'), join(bundle, 'hooks/pre-commit'));
    const hook = run(f, ['bundle/hooks/pre-commit'], undefined, extra);
    assert.equal(hook.status, 0, hook.stderr);
    assert.equal(readFileSync(dispatched, 'utf8'), `${bundle}/scripts/repo-hooks.py dispatch\n`);
    assert.equal(existsSync(marker), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses when the pins changed since setup recorded the tools, naming setup', () => {
    const f = fixture();
    const changed = `${MISE_TOML}# a changed pin\n`;
    writeFileSync(join(f.repo, '.mise.toml'), changed);
    const record = join(f.repo, '.git/pinned-tools', digestOf(changed, MISE_LOCK));
    for (const r of [useTools(f), runPinned(f)]) {
      assert.notEqual(r.status, 0);
      assertIncludes(
        r.stderr,
        `✗ pinned tools: no record for the current .mise.toml and mise.lock (${record}). The pins changed since setup, or setup never ran in this clone.\n  ${SETUP_FIX}\n`
      );
    }
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses a tool that resolves outside the recorded directories, printing its path escaped', () => {
    const f = fixture({ recordNode: false });
    const other = join(f.root, 'else where');
    tool(join(other, 'node'), `v${NODE_VERSION}`);
    const r = useTools(f, `${other}:${f.bin}:/usr/bin:/bin`);
    assert.notEqual(r.status, 0);
    assertIncludes(
      r.stderr,
      `✗ pinned tools: node resolves to ${escapedSpaces(join(other, 'node'))}, outside the recorded pinned directories. ${SETUP_FIX}\n`
    );
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('prints the record and checkout paths its refusals name escaped, each with its Fix:', () => {
    const f = fixture();
    // A checkout whose name holds a space, with the fixture's pins and an empty record for them.
    const spaced = join(f.root, 'a repo');
    cpSync(f.repo, spaced, { recursive: true });
    const record = join(spaced, '.git/pinned-tools', digestOf(MISE_TOML, MISE_LOCK));
    writeFileSync(record, '');
    const inSpaced = (call: string) =>
      run(f, ['-c', `source gate/gate-lib.sh && ${call}`, 'fixture', spaced]);
    const empty = inSpaced('ROOT="$1" gate_use_pinned_tools uv');
    assert.notEqual(empty.status, 0);
    assertIncludes(
      empty.stderr,
      `✗ pinned tools: record ${escapedSpaces(record)} is empty. ${SETUP_FIX}\n`
    );
    rmSync(record);
    const absent = inSpaced('ROOT="$1" gate_use_pinned_tools uv');
    assert.notEqual(absent.status, 0);
    assertIncludes(
      absent.stderr,
      `✗ pinned tools: no record for the current .mise.toml and mise.lock (${escapedSpaces(record)}). The pins changed since setup, or setup never ran in this clone.\n  ${SETUP_FIX}\n`
    );
    rmSync(join(spaced, '.git'), { recursive: true });
    const unversioned = inSpaced('gate_pinned_tools_record "$1"');
    assert.notEqual(unversioned.status, 0);
    assertIncludes(
      unversioned.stderr,
      `✗ pinned tools: ${escapedSpaces(spaced)} is not a Git checkout, so it has no pinned-tools record. Fix: run this from a clone of the repository\n`
    );
    rmSync(join(spaced, '.mise.toml'));
    const missing = inSpaced('gate_pinned_tools_record "$1"');
    assert.notEqual(missing.status, 0);
    assertIncludes(
      missing.stderr,
      `✗ pinned tools: ${escapedSpaces(spaced)}/.mise.toml is missing. Fix: git -C ${escapedSpaces(spaced)} checkout -- .mise.toml\n`
    );
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses a record call missing its root, hint, tools or directories before recording anything, the root included', () => {
    const usage =
      "Fix: call it as gate_record_pinned_tools <root> <hint> <tool>… -- <dir>…, with a hint that holds the caller's Fix:, at least one tool and at least one install directory\n";
    const write =
      '✗ pinned tools: nothing to record. Fix: call it as gate_write_pinned_tools_record <root> <dir>…, with at least one install directory\n';
    const calls: [string, string][] = [
      ['gate_record_pinned_tools "$PWD"', usage],
      ['gate_record_pinned_tools "$PWD" "" uv -- "$UV_DIR"', usage],
      ['gate_record_pinned_tools "" "$HINT" uv -- "$UV_DIR"', usage],
      ['gate_record_pinned_tools "$PWD" uv -- "$UV_DIR"', usage],
      ['gate_record_pinned_tools "$PWD" "$HINT" -- "$UV_DIR"', usage],
      ['gate_record_pinned_tools "$PWD" "$HINT" uv --', usage],
      ['gate_record_pinned_tools "$PWD" "$HINT" uv node --', usage],
      ['gate_record_pinned_tools "$PWD" "$HINT" uv node "$UV_DIR"', usage],
      // The old form, without a hint: neither its first tool nor its first directory passes as one.
      ['gate_record_pinned_tools "$PWD" uv node -- "$UV_DIR" "$NODE_DIR"', usage],
      ['gate_record_pinned_tools "$PWD" "$UV_DIR" uv -- "$UV_DIR" "$NODE_DIR"', usage],
      ['gate_record_pinned_tools "$PWD" uv -- "$UV_DIR" "$NODE_DIR"', usage],
      ['gate_write_pinned_tools_record "$PWD"', write],
      ['gate_write_pinned_tools_record "" "$UV_DIR"', write],
    ];
    for (const [call, fix] of calls) {
      const f = fixture();
      rmSync(f.record);
      const r = run(f, ['-c', `source gate/gate-lib.sh && ${call}`, 'fixture'], undefined, {
        UV_DIR: f.uvDir,
        NODE_DIR: f.nodeDir,
        HINT: '(a caller). Fix: its own fix',
      });
      assert.notEqual(r.status, 0, call);
      assertIncludes(r.stderr, fix, call);
      assert.deepEqual(readdirSync(dirname(f.record)), [], call);
    }
    // The same arguments with a hint record, and the gate's check of the record ends with that hint.
    const f = fixture({ uvVersion: '0.12.21' });
    rmSync(f.record);
    const hinted = run(
      f,
      [
        '-c',
        'source gate/gate-lib.sh && gate_record_pinned_tools "$PWD" "$HINT" uv node -- "$UV_DIR" "$NODE_DIR"',
        'fixture',
      ],
      undefined,
      { UV_DIR: f.uvDir, NODE_DIR: f.nodeDir, HINT: '(a caller). Fix: its own fix' }
    );
    assert.notEqual(hinted.status, 0);
    assertIncludes(
      hinted.stderr,
      `✗ pinned tools: ${join(f.uvDir, 'uv')} reports uv 0.12.21, but mise.lock pins uv ${UV_VERSION}. (a caller). Fix: its own fix\n`
    );
    assertIncludes(
      hinted.stderr,
      '✗ pinned tools: removed the record the gate would refuse for the reason above. (a caller). Fix: its own fix\n'
    );
    assert.equal(hinted.stderr.includes(SETUP_FIX), false, hinted.stderr);
    assert.deepEqual(readdirSync(dirname(f.record)), []);
    // A directory the caller should have refused is refused again, naming the caller's missed check.
    const evil = join(f.root, 'evil:');
    mkdirSync(evil);
    const unchecked = run(
      f,
      [
        '-c',
        'source gate/gate-lib.sh && gate_record_pinned_tools "$PWD" "$HINT" uv -- "$EVIL"',
        'fixture',
      ],
      undefined,
      { EVIL: evil, HINT: '(a caller). Fix: its own fix' }
    );
    assert.notEqual(unchecked.status, 0);
    assertIncludes(
      unchecked.stderr,
      `✗ pinned tools: install directory ${evil} holds a character PATH or the export line cannot carry. Fix: check each install directory with gate__check_pinned_dir and the caller's own fix before gate_record_pinned_tools records it\n`
    );
    assert.deepEqual(readdirSync(dirname(f.record)), []);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses a --hint that holds no Fix:, so a tool name cannot pass as the hint and skip its check', () => {
    const f = fixture({ uvVersion: '0.12.21' });
    for (const args of ['--hint uv node', '--hint', '--hint "" uv']) {
      const r = run(f, [
        '-c',
        `source gate/gate-lib.sh && gate_use_pinned_tools ${args} && echo used`,
        'fixture',
      ]);
      assert.notEqual(r.status, 0, args);
      assertIncludes(
        r.stderr,
        "✗ pinned tools: gate_use_pinned_tools --hint needs a hint holding a Fix:. Fix: call it as gate_use_pinned_tools --hint '<context>. Fix: <what to do>' <tool>…\n",
        args
      );
      assert.equal(r.stdout.includes('used'), false, args);
    }
    // A hint holding a Fix: is taken, and the tools after it are checked.
    const r = run(f, [
      '-c',
      'source gate/gate-lib.sh && gate_use_pinned_tools --hint "(a caller). Fix: its own fix" uv',
      'fixture',
    ]);
    assert.notEqual(r.status, 0);
    assertIncludes(r.stderr, `but mise.lock pins uv ${UV_VERSION}. (a caller). Fix: its own fix\n`);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses a uv whose uvx is missing, or a uvx PATH finds anywhere but beside the recorded uv, before running either', () => {
    const ran = (f: Fixture) => join(f.root, 'uvx-ran');
    /** A uvx that logs if it ever runs. */
    const plantUvx = (f: Fixture, dir: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'uvx'), `#!/usr/bin/env bash\necho "$*" >> '${ran(f)}'\n`, {
        mode: 0o755,
      });
    };
    const entries = (f: Fixture, path?: string) => [
      run(f, ['-c', 'source gate/gate-lib.sh && gate_use_pinned_tools uv', 'fixture'], path),
      run(f, ['gate/run-pinned.sh', 'uv', '--', 'uvx', '--version'], path),
      run(f, ['scripts/security-scan.sh', 'semgrep'], path, { SECURITY_BASE_SHA: 'HEAD' }),
    ];
    // uv's install lacks its uvx, and a uvx outside the record is on PATH.
    const missing = fixture();
    rmSync(join(missing.uvDir, 'uvx'));
    const outside = join(missing.root, 'outside');
    plantUvx(missing, outside);
    for (const r of entries(missing, `${missing.bin}:${outside}:/usr/bin:/bin`)) {
      assert.notEqual(r.status, 0, r.stderr);
      assertIncludes(
        r.stderr,
        `✗ pinned tools: no executable uvx beside ${join(missing.uvDir, 'uv')} in its install directory. ${SETUP_FIX}\n`
      );
    }
    assert.equal(existsSync(ran(missing)), false);
    assert.deepEqual(readdirSync(missing.state), []);
    // uv's install holds its uvx, but another recorded directory, first on PATH, holds another.
    const shadowed = fixture();
    plantUvx(shadowed, shadowed.nodeDir);
    writeFileSync(shadowed.record, `${shadowed.nodeDir}\n${shadowed.uvDir}\n`);
    for (const r of entries(shadowed)) {
      assert.notEqual(r.status, 0, r.stderr);
      assertIncludes(
        r.stderr,
        `✗ pinned tools: uvx resolves to ${join(shadowed.nodeDir, 'uvx')}, not to ${join(shadowed.uvDir, 'uvx')} beside the recorded uv. ${SETUP_FIX}\n`
      );
    }
    assert.equal(existsSync(ran(shadowed)), false);
    assert.deepEqual(readdirSync(shadowed.state), []);
  });

  it('names a Fix: for gitleaks on a platform with no pinned hash, for a blank hash and for a missing gitleaks', () => {
    const f = fixture();
    const uname = join(f.root, 'uname-stub');
    writeFileSync(uname, '#!/usr/bin/env bash\n[[ "$1" == -s ]] && echo FreeBSD || echo amd64\n', {
      mode: 0o755,
    });
    const platform = run(
      f,
      [
        '-c',
        'source gate/gate-lib.sh && gate__system_tool() { printf "%s" "$UNAME_STUB"; } && gate__verify_gitleaks_bin /bin/true',
        'fixture',
      ],
      undefined,
      { UNAME_STUB: uname }
    );
    assert.notEqual(platform.status, 0);
    assertIncludes(
      platform.stderr,
      '✗ gitleaks binary verification is unsupported on FreeBSD/amd64. Fix: run the gate on linux-x64, linux-arm64 or macos-arm64, the platforms GATE_GITLEAKS_BIN_SHA256_* and mise.lock cover\n'
    );
    const blank = run(f, [
      '-c',
      'source gate/gate-lib.sh && GATE_GITLEAKS_BIN_SHA256_DARWIN_ARM64= GATE_GITLEAKS_BIN_SHA256_LINUX_X64= GATE_GITLEAKS_BIN_SHA256_LINUX_ARM64= && gate__verify_gitleaks_bin /bin/true',
      'fixture',
    ]);
    assert.notEqual(blank.status, 0);
    assertIncludes(blank.stderr, '✗ gitleaks binary checksum is missing or invalid for ');
    assertIncludes(
      blank.stderr,
      `Fix: set its GATE_GITLEAKS_BIN_SHA256_* in gate/gate-lib.sh to the SHA-256 of the gitleaks binary extracted from the checksum-verified official v${GITLEAKS_VERSION} release archive, never of a binary already on this machine\n`
    );
    const absent = run(f, ['-c', 'source gate/gate-lib.sh && gate_gitleaks_bin', 'fixture']);
    assert.notEqual(absent.status, 0);
    assertIncludes(
      absent.stderr,
      '✗ gitleaks is not on PATH. Fix: call gate_use_pinned_tools gitleaks before gate_gitleaks_bin\n'
    );
  });

  it('ends a gitleaks byte refusal with the hint gate__require_locked_version is given, and the setup fix without one', () => {
    const f = fixture();
    writeFileSync(join(f.repo, '.mise.toml'), GITLEAKS_TOML);
    writeFileSync(join(f.repo, 'mise.lock'), GITLEAKS_LOCK);
    const bin = join(f.root, 'fake/gitleaks');
    tool(bin, GITLEAKS_VERSION);
    const requireLocked = (hint: string) =>
      run(f, [
        '-c',
        `source gate/gate-lib.sh && gate__require_locked_version . gitleaks "$1" ${hint}`,
        'fixture',
        bin,
      ]);
    const hinted = requireLocked('"Fix: the caller\'s own fix"');
    assert.notEqual(hinted.status, 0);
    assertIncludes(hinted.stderr, `gitleaks checksum mismatch for ${bin} (`);
    assertIncludes(hinted.stderr, "release binary. Fix: the caller's own fix\n");
    assert.equal(hinted.stderr.includes('setup-agent-environment'), false, hinted.stderr);
    const plain = requireLocked('');
    assert.notEqual(plain.status, 0);
    assertIncludes(
      plain.stderr,
      'release binary. Fix: run reviewed scripts/setup-agent-environment.sh to install repo-pinned gitleaks, then put the export PATH line it prints first on PATH\n'
    );
  });

  it("refuses a recorded tool that reports a version other than mise.lock's", () => {
    const f = fixture({ uvVersion: '0.12.21' });
    for (const r of [useTools(f), runPinned(f)]) {
      assert.notEqual(r.status, 0);
      assertIncludes(r.stderr, `reports uv 0.12.21, but mise.lock pins uv ${UV_VERSION}`);
    }
    assert.deepEqual(readdirSync(f.state), []);
  });

  it("refuses node, before running it, unless .nvmrc (Railway's Node) is exactly mise.lock's node", () => {
    for (const nvmrc of ['26\n', '26.13.1\n', '', `v${NODE_VERSION}\n`, ` ${NODE_VERSION}\n`]) {
      const f = fixture({ nvmrc });
      if (nvmrc === '') {
        rmSync(join(f.repo, '.nvmrc'));
      }
      const ran = join(f.root, 'node-ran');
      writeFileSync(
        join(f.nodeDir, 'node'),
        `#!/usr/bin/env bash\necho ran >> '${ran}'\necho 'v${NODE_VERSION}'\n`,
        { mode: 0o755 }
      );
      const r = useTools(f);
      const label = JSON.stringify(nvmrc);
      assert.notEqual(r.status, 0, label);
      assertIncludes(r.stderr, "✗ pinned tools: .nvmrc, Railway's exact Node pin, holds", label);
      assertIncludes(
        r.stderr,
        `but mise.lock pins node ${NODE_VERSION}. Fix: write ${NODE_VERSION} to .nvmrc, or bump node in .mise.toml, .nvmrc and mise.lock together`,
        label
      );
      assert.equal(existsSync(ran), false, label);
      assert.deepEqual(readdirSync(f.state), []);
    }
    // uv alone never reads .nvmrc.
    const f = fixture({ nvmrc: '26\n' });
    assert.equal(runPinned(f).status, 0);
  });

  it('refuses a mise.lock without exactly one entry for a tool, naming the pin-maintenance command', () => {
    const f = fixture();
    const r = run(f, [
      '-c',
      'source gate/gate-lib.sh && gate__locked_version . gitleaks',
      'fixture',
    ]);
    assert.notEqual(r.status, 0);
    assertIncludes(
      r.stderr,
      "✗ pinned tools: mise.lock must hold exactly one entry for gitleaks (found: none). Fix: edit the pin in .mise.toml, run 'mise lock', then rerun repository setup"
    );
    writeFileSync(join(f.repo, 'mise.lock'), `${MISE_LOCK}${MISE_LOCK}`);
    const twice = run(f, ['-c', 'source gate/gate-lib.sh && gate__locked_version . uv', 'fixture']);
    assert.notEqual(twice.status, 0);
    assertIncludes(twice.stderr, 'mise.lock must hold exactly one entry for uv');
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('keeps an empty PATH entry as it is, without looking it up among the recorded directories', () => {
    const f = fixture();
    // set -u, as every hook and script runs: a lookup of the empty key would abort the shell.
    const r = run(
      f,
      [
        '-c',
        'set -euo pipefail; source gate/gate-lib.sh; gate_use_pinned_tools uv; printf "%s" "$PATH"',
        'fixture',
      ],
      `${f.bin}::/usr/bin:/bin`
    );
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.startsWith(`${f.uvDir}:${f.nodeDir}:`), r.stdout);
    assert.ok(r.stdout.endsWith(`${f.bin}::/usr/bin:/bin`), r.stdout);
  });

  it("refuses a recorded directory whose name holds a ':', which would put the current directory on PATH", () => {
    const f = fixture();
    const evil = join(f.root, 'evil:');
    mkdirSync(evil);
    appendFileSync(f.record, `${evil}\n`);
    const r = useTools(f);
    assert.notEqual(r.status, 0);
    assertIncludes(
      r.stderr,
      `✗ pinned tools: install directory ${evil} holds a character PATH or the export line cannot carry. Fix: bash scripts/setup-agent-environment.sh`
    );
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses a recorded gitleaks whose bytes are not the pinned release, without running it', () => {
    const f = fixture();
    // Reports the pinned version, so only the byte check can refuse it; it logs if it ever runs.
    const ran = join(f.root, 'gitleaks-ran');
    const gitleaksDir = join(f.root, `installs/gitleaks/${GITLEAKS_VERSION}`);
    mkdirSync(gitleaksDir, { recursive: true });
    writeFileSync(
      join(gitleaksDir, 'gitleaks'),
      `#!/usr/bin/env bash\necho "$*" >> '${ran}'\necho '${GITLEAKS_VERSION}'\n`,
      { mode: 0o755 }
    );
    pinGitleaks(f, [f.uvDir, f.nodeDir, gitleaksDir]);
    const pinned = run(f, [
      '-c',
      'source gate/gate-lib.sh && gate_use_pinned_tools gitleaks',
      'fixture',
    ]);
    assert.notEqual(pinned.status, 0);
    assertIncludes(
      pinned.stderr,
      `gitleaks checksum mismatch for ${join(gitleaksDir, 'gitleaks')}`
    );
    const lookup = run(
      f,
      ['-c', 'source gate/gate-lib.sh && gate_gitleaks_bin', 'fixture'],
      `${gitleaksDir}:${f.bin}:/usr/bin:/bin`
    );
    assert.notEqual(lookup.status, 0);
    assertIncludes(
      lookup.stderr,
      `gitleaks checksum mismatch for ${join(gitleaksDir, 'gitleaks')}`
    );
    assert.equal(existsSync(ran), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it("hashes gitleaks with the system's sha256sum, shasum and uname, never ones planted beside it in a recorded directory", () => {
    const f = fixture();
    const expected = readFileSync(join(REPO, 'gate/gate-lib.sh'), 'utf8').match(
      /^GATE_GITLEAKS_BIN_SHA256_LINUX_X64=([0-9a-f]{64})$/mu
    )?.[1];
    assert.ok(expected);
    // The recorded directory holds a fake gitleaks that reports the pinned version, and a hasher
    // and uname that would vouch for it: Linux/x86_64 and that platform's pinned hash.
    const ran = join(f.root, 'planted-ran');
    const dir = join(f.root, `installs/gitleaks/${GITLEAKS_VERSION}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'gitleaks'),
      `#!/usr/bin/env bash\necho "gitleaks $*" >> '${ran}'\necho '${GITLEAKS_VERSION}'\n`,
      { mode: 0o755 }
    );
    for (const [name, output] of [
      ['sha256sum', `${expected}  -`],
      ['shasum', `${expected}  -`],
      ['uname', `$([[ "$1" == -s ]] && echo Linux || echo x86_64)`],
    ] as const) {
      writeFileSync(
        join(dir, name),
        `#!/usr/bin/env bash\necho "${name} $*" >> '${ran}'\necho "${output}"\n`,
        { mode: 0o755 }
      );
    }
    pinGitleaks(f, [f.uvDir, f.nodeDir, dir]);
    const mismatch = `gitleaks checksum mismatch for ${join(dir, 'gitleaks')}`;
    const pinned = run(f, [
      '-c',
      'source gate/gate-lib.sh && gate_use_pinned_tools gitleaks',
      'fixture',
    ]);
    assert.notEqual(pinned.status, 0);
    assertIncludes(pinned.stderr, mismatch);
    const lookup = run(
      f,
      ['-c', 'source gate/gate-lib.sh && gate_gitleaks_bin', 'fixture'],
      `${dir}:${f.bin}:/usr/bin:/bin`
    );
    assert.notEqual(lookup.status, 0);
    assertIncludes(lookup.stderr, mismatch);
    assert.equal(existsSync(ran), false);
    assert.deepEqual(readdirSync(f.state), []);
  });
});

describe('entry points take their tools from the pinned-tools record', () => {
  const ENTRY_POINTS: [string, string[]][] = [
    // The local gate, before its staged secrets scan.
    ['the pre-commit gate', ['.git-hooks/pre-commit']],
    // The push hook, which runs the ranged secrets scan.
    ['the pre-push hook', ['.git-hooks/pre-push']],
    ['the pre-push scan', ['scripts/security-scan.sh', 'pre-push']],
    ['the offline zizmor audit', ['scripts/security-scan.sh', 'zizmor']],
    ['the Cursor push scan', ['scripts/security-scan.sh', 'cursor-push']],
    ['the history scan', ['scripts/security-scan.sh', 'history']],
    ['the dependency scan', ['scripts/security-scan.sh', 'osv']],
    ['the Semgrep scan', ['scripts/security-scan.sh', 'semgrep']],
    ['an npm script', ['gate/run-pinned.sh', 'uv', '--', 'uv', '--version']],
  ];
  /** The Cursor gate answers with permission JSON and exits 0, so it is checked by its answer. */
  const cursorGate = (f: Fixture, command: string, path?: string) => {
    const r = run(f, ['scripts/cursor-gitleaks-gate.sh'], path, {}, JSON.stringify({ command }));
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout) as Record<string, string>;
  };

  it('each refuses when the pins changed since setup, before running any step, and leaves mise state untouched', () => {
    for (const [label, args] of ENTRY_POINTS) {
      const f = fixture();
      writeFileSync(join(f.repo, 'mise.lock'), `${MISE_LOCK}# a changed pin\n`);
      const r = run(f, args);
      assert.notEqual(r.status, 0, label);
      assertIncludes(r.stderr, 'no record for the current .mise.toml and mise.lock', label);
      assertIncludes(r.stderr, 'Fix: bash scripts/setup-agent-environment.sh', label);
      assert.equal(r.stdout.includes('• '), false, `${label}: ${r.stdout}`);
      assert.deepEqual(readdirSync(f.state), [], label);
    }
    for (const command of ['git commit -m x', 'git push']) {
      const f = fixture();
      writeFileSync(join(f.repo, 'mise.lock'), `${MISE_LOCK}# a changed pin\n`);
      const answer = cursorGate(f, command);
      assert.equal(answer['permission'], 'deny', command);
      assertIncludes(
        answer['agent_message'] ?? '',
        'no record for the current .mise.toml and mise.lock'
      );
      assert.deepEqual(readdirSync(f.state), [], command);
    }
  });

  it('each refuses a shims directory on PATH before running any step', () => {
    for (const [label, args] of ENTRY_POINTS) {
      const f = fixture();
      const shims = plantShims(join(f.root, 'data/mise/shims'));
      const r = run(f, args, `${shims}:${f.bin}:/usr/bin:/bin`);
      assert.notEqual(r.status, 0, label);
      assertIncludes(r.stderr, `PATH holds the shims directory ${shims}`, label);
      assert.deepEqual(readdirSync(f.state), [], label);
    }
    for (const command of ['git commit -m x', 'git push', 'ls']) {
      const f = fixture();
      const shims = plantShims(join(f.root, 'data/mise/shims'));
      const answer = cursorGate(f, command, `${shims}:${f.bin}:/usr/bin:/bin`);
      assert.equal(answer['permission'], 'deny', command);
      assertIncludes(answer['user_message'] ?? '', 'PATH holds a shims directory', command);
      assert.deepEqual(readdirSync(f.state), [], command);
    }
  });
});

describe("CI's check that mise-action's tools run from mise's install directories", () => {
  const check = (f: Fixture, tools: string[], path: string, extra: Record<string, string> = {}) =>
    run(f, ['scripts/check-mise-installs.sh', ...tools], path, { MISE_DATA_DIR: f.root, ...extra });
  // The fixes CI's refusals name: each for the job, never repository setup.
  const STEP = "(installed by this job's mise-action step)";
  const UV_FIX = `${STEP}. Fix: if .mise.toml or mise.lock moved uv's pin, rerun this job; otherwise the installed uv is not the locked release with its uvx: find which earlier step replaced or changed it`;
  const DIR_FIX = `${STEP}. Fix: give the job a MISE_DATA_DIR that is a plain absolute directory with no control, colon or other PATH-breaking character, then rerun this job`;
  const RECORD_FIX = `${STEP}. Fix: keep each tool only in its own install directory: no step before this check may add a tool to another tool's install directory on mise-action's PATH`;
  const SHIMS_FIX =
    'Fix: give each mise-action step add_shims_to_path: false, and drop any earlier step that puts a shims directory on PATH, then rerun this job';
  const LOCK_FIX =
    "Fix: edit the pin in .mise.toml and run 'mise lock' in a local clone, commit both files, then rerun this job";
  const absentFix = (name: string) =>
    `Fix: add ${name} to the install_args of the job's mise-action step before this check, with add_shims_to_path: false`;

  it('passes each tool under the installs directory at its mise.lock version and records their directories', () => {
    const f = fixture();
    rmSync(f.record);
    const r = check(f, ['uv', 'node'], `${f.uvDir}:${f.nodeDir}:${f.bin}:/usr/bin:/bin`);
    assert.equal(r.status, 0, r.stderr);
    assertIncludes(r.stdout, `✓ uv ${UV_VERSION}: ${join(f.uvDir, 'uv')}`);
    assertIncludes(r.stdout, `✓ node ${NODE_VERSION}: ${join(f.nodeDir, 'node')}`);
    assert.equal(readFileSync(f.record, 'utf8'), `${f.uvDir}\n${f.nodeDir}\n`);
    // The gate then runs exactly those tools.
    assert.equal(useTools(f, `${f.bin}:/usr/bin:/bin`).status, 0);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it("fails the job and removes the record when a tool resolves from another tool's install directory", () => {
    // The gate accepts any recorded directory at the locked version, so a node in uv's install
    // directory, ahead of node's own, passes it: only CI's own-directory check refuses it.
    const f = fixture();
    rmSync(f.record);
    tool(join(f.uvDir, 'node'), `v${NODE_VERSION}`);
    const r = check(f, ['uv', 'node'], `${f.uvDir}:${f.nodeDir}:${f.bin}:/usr/bin:/bin`);
    assert.equal(r.status, 1, r.stderr);
    assertIncludes(
      r.stderr,
      `✗ node resolves to ${join(f.uvDir, 'node')} with the record first on PATH, not to the node install in ${join(f.root, 'installs/node', NODE_VERSION)}; removed the record. Fix: keep node only in its own install directory: no earlier step may add a node to another tool's install directory on mise-action's PATH\n`
    );
    assert.equal(existsSync(f.record), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('fails the job with the CI fix, not the setup fix, when the record it wrote would run another copy', () => {
    // node passes in its own directory, but uv's, recorded first, holds a node at another version: the
    // gate would run that one. Likewise a uvx in node's directory, recorded first, ahead of uv's own.
    const node = fixture();
    rmSync(node.record);
    tool(join(node.uvDir, 'node'), 'v20.0.0');
    const uvx = fixture();
    rmSync(uvx.record);
    tool(join(uvx.nodeDir, 'uvx'), 'uvx elsewhere');
    for (const [f, tools, path, refusal] of [
      [
        node,
        ['uv', 'node'],
        `${node.uvDir}:${node.nodeDir}:${node.bin}:/usr/bin:/bin`,
        `✗ pinned tools: ${join(node.uvDir, 'node')} reports node 20.0.0, but mise.lock pins node ${NODE_VERSION}. ${RECORD_FIX}\n`,
      ],
      [
        uvx,
        ['node', 'uv'],
        `${uvx.nodeDir}:${uvx.uvDir}:${uvx.bin}:/usr/bin:/bin`,
        `✗ pinned tools: uvx resolves to ${join(uvx.nodeDir, 'uvx')}, not to ${join(uvx.uvDir, 'uvx')} beside the recorded uv. ${RECORD_FIX}\n`,
      ],
    ] as const) {
      const r = check(f, [...tools], path);
      assert.equal(r.status, 1, r.stderr);
      assertIncludes(r.stderr, refusal);
      assertIncludes(
        r.stderr,
        `✗ pinned tools: removed the record the gate would refuse for the reason above. ${RECORD_FIX}\n`
      );
      assert.equal(r.stderr.includes('setup'), false, r.stderr);
      assert.equal(existsSync(f.record), false);
      assert.deepEqual(readdirSync(f.state), []);
    }
  });

  it('fails the job, naming the directory to make writable, escaped, when it cannot write the record', () => {
    const f = fixture();
    rmSync(f.record);
    // A copy of the checkout whose name holds a space, with no writable record directory.
    const spaced = join(f.root, 'a repo');
    cpSync(f.repo, spaced, { recursive: true });
    for (const repo of [f.repo, spaced]) {
      const records = join(repo, '.git/pinned-tools');
      rmSync(records, { recursive: true });
      writeFileSync(records, 'not a directory\n');
      const r = run(
        f,
        [join(repo, 'scripts/check-mise-installs.sh'), 'uv', 'node'],
        `${f.uvDir}:${f.nodeDir}:${f.bin}:/usr/bin:/bin`,
        { MISE_DATA_DIR: f.root }
      );
      assert.equal(r.status, 1, r.stderr);
      const record = join(records, digestOf(MISE_TOML, MISE_LOCK));
      assertIncludes(
        r.stderr,
        `✗ pinned tools: cannot write ${escapedSpaces(record)}. Fix: make ${escapedSpaces(records)} a writable directory, then rerun the command that printed this\n`
      );
      assert.equal(r.stderr.includes('setup'), false, r.stderr);
    }
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('hands later steps the record order through GITHUB_PATH', () => {
    const f = fixture();
    rmSync(f.record);
    const githubPath = join(f.root, 'github-path');
    writeFileSync(githubPath, '');
    // As mise-action may leave PATH: node's directory first, then a runner-image node, then uv's.
    const runnerImage = join(f.root, 'runner-image');
    tool(join(runnerImage, 'node'), 'v20.0.0');
    const actionPath = `${f.nodeDir}:${runnerImage}:${f.uvDir}:${f.bin}:/usr/bin:/bin`;
    const r = check(f, ['uv', 'node'], actionPath, { GITHUB_PATH: githubPath });
    assert.equal(r.status, 0, r.stderr);
    const recorded = [f.uvDir, f.nodeDir];
    assert.equal(readFileSync(f.record, 'utf8'), `${recorded.join('\n')}\n`);
    // The runner puts each GITHUB_PATH line ahead of the ones before it.
    const lines = readFileSync(githubPath, 'utf8').split('\n').filter(Boolean);
    assert.deepEqual([...lines].reverse(), recorded);
    const later = run(
      f,
      ['-c', 'command -v uv node', 'fixture'],
      `${lines.join(':')}:${actionPath}`
    );
    assert.equal(later.stdout, `${join(f.uvDir, 'uv')}\n${join(f.nodeDir, 'node')}\n`);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('fails the job, recording nothing, for a tool from elsewhere, a version mise.lock does not pin, a missing tool or a shims directory', () => {
    const f = fixture({ uvVersion: '0.12.21' });
    rmSync(f.record);
    const other = join(f.root, 'runner-image');
    tool(join(other, 'node'), `v${NODE_VERSION}`);
    const absent = `✗ node: no PATH entry inside the node ${NODE_VERSION} install directory ${join(f.root, 'installs/node', NODE_VERSION)} holds it after mise-action installed it. ${absentFix('node')}\n`;
    const preinstalled = check(f, ['node'], `${other}:${f.bin}:/usr/bin:/bin`);
    assert.equal(preinstalled.status, 1);
    assertIncludes(preinstalled.stderr, absent);
    const wrong = check(f, ['uv'], `${f.uvDir}:${f.bin}:/usr/bin:/bin`);
    assert.equal(wrong.status, 1);
    assertIncludes(
      wrong.stderr,
      `✗ pinned tools: ${join(f.uvDir, 'uv')} reports uv 0.12.21, but mise.lock pins uv ${UV_VERSION}. ${UV_FIX}\n`
    );
    const missing = check(f, ['node'], `${f.bin}:/usr/bin:/bin`);
    assert.equal(missing.status, 1);
    assertIncludes(missing.stderr, absent);
    const unlocked = check(f, ['gitleaks'], `${f.bin}:/usr/bin:/bin`);
    assert.equal(unlocked.status, 1);
    assertIncludes(
      unlocked.stderr,
      `✗ pinned tools: mise.lock must hold exactly one entry for gitleaks (found: none). ${LOCK_FIX}\n`
    );
    const shims = plantShims(join(f.root, 'data/mise/shims'));
    const shimmed = check(f, ['node'], `${shims}:${f.nodeDir}:${f.bin}:/usr/bin:/bin`);
    assert.equal(shimmed.status, 1);
    assertIncludes(shimmed.stderr, `PATH holds the shims directory ${shims}`);
    assertIncludes(shimmed.stderr, `  ${SHIMS_FIX}\n`);
    assert.equal(check(f, [], `${f.bin}:/usr/bin:/bin`).status, 2);
    assert.equal(existsSync(f.record), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('fails the job, recording nothing, when an install directory name holds a newline or a carriage return, and prints it escaped', () => {
    const f = fixture();
    rmSync(f.record);
    // A newline would split the directory across two record (and GITHUB_PATH) lines; the runner
    // also splits GITHUB_PATH lines on a carriage return.
    for (const separator of ['\n', '\r']) {
      const split = join(f.root, `installs/uv/${UV_VERSION}/bin${separator}${f.root}`);
      tool(join(split, 'uv'), `uv ${UV_VERSION} (fixture 2026-01-01)`);
      const r = check(f, ['uv'], `${split}:${f.bin}:/usr/bin:/bin`);
      assert.equal(r.status, 1);
      const refusal = r.stderr.split('\n').find((line) => line.includes('install directory'));
      assert.ok(
        refusal?.startsWith("✗ pinned tools: install directory $'"),
        JSON.stringify(r.stderr)
      );
      assertIncludes(
        refusal ?? '',
        `holds a character PATH or the export line cannot carry. ${DIR_FIX}`
      );
      assert.ok(refusal?.endsWith(DIR_FIX), JSON.stringify(r.stderr));
      assertNoRawControl(r.stderr);
      assert.equal(existsSync(f.record), false);
    }
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('refuses an install directory whose name holds a control character before running anything in it, and prints the name escaped', () => {
    const f = fixture();
    rmSync(f.record);
    // Under the installs directory, a uv that reports the locked version, and one Bash cannot
    // execute, which would make Bash print its own diagnostic, naming the path raw, if it ever ran.
    const named = join(f.root, `installs/uv/${UV_VERSION}/${CONTROL_NAME}`);
    tool(join(named, 'uv'), `uv ${UV_VERSION} (fixture 2026-01-01)`);
    const ran = join(f.root, 'uv-ran');
    const broken = join(f.root, `installs/uv/${UV_VERSION}/broken-${CONTROL_NAME}`);
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, 'uv'), `#!/nonexistent-interp\necho ran >> '${ran}'\n`, {
      mode: 0o755,
    });
    for (const dir of [named, broken]) {
      const r = check(f, ['uv'], `${dir}:${f.bin}:/usr/bin:/bin`);
      assert.equal(r.status, 1, r.stderr);
      assertIncludes(r.stderr, "✗ pinned tools: install directory $'");
      assertIncludes(
        r.stderr,
        `holds a character PATH or the export line cannot carry. ${DIR_FIX}\n`
      );
      assertNoRawControl(r.stderr);
      assert.equal(existsSync(f.record), false);
    }
    assert.equal(existsSync(ran), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('prints a tool whose version report differs, fails or cannot be read, and an installs directory it refuses, escaped', () => {
    const f = fixture();
    rmSync(f.record);
    // Each tool's own name holds the control characters, in a directory whose name holds none, so
    // gate__require_locked_version is called directly, past the directory check.
    const clean = join(f.root, 'clean');
    const stale = join(clean, `stale-${CONTROL_NAME}`);
    tool(stale, 'uv 0.12.21 (fixture 2026-01-01)');
    const failing = join(clean, `failing-${CONTROL_NAME}`);
    writeFileSync(failing, '#!/usr/bin/env bash\nexit 3\n', { mode: 0o755 });
    // Its report holds the control characters too, and prints escaped as well.
    const garbled = join(clean, `garbled-${CONTROL_NAME}`);
    tool(garbled, `uv${ESC}[2K\r`);
    const lib = (call: string, bin: string) =>
      run(f, ['-c', `source gate/gate-lib.sh && ${call} "$1"`, 'fixture', bin]);
    // Outside the installs directory MISE_DATA_DIR names, which the refusal names escaped.
    const elsewhere = join(f.root, CONTROL_NAME);
    tool(join(elsewhere, 'uv'), `uv ${UV_VERSION} (fixture 2026-01-01)`);
    for (const [r, refusal, route] of [
      [
        lib('gate__require_locked_version . uv', stale),
        "✗ pinned tools: $'",
        `reports uv 0.12.21, but mise.lock pins uv ${UV_VERSION}`,
      ],
      [
        lib('gate__require_locked_version . uv', failing),
        "✗ pinned tools: $'",
        "' --version failed",
      ],
      [
        lib('gate__require_locked_version . uv', garbled),
        "✗ pinned tools: cannot read a version from $'",
        `--version: $'uv${ESCAPED_CONTROL}'`,
      ],
      [
        check(f, ['uv'], `${elsewhere}:${f.bin}:/usr/bin:/bin`, {
          MISE_DATA_DIR: join(f.root, `data-${CONTROL_NAME}`),
        }),
        `✗ uv: no PATH entry inside the uv ${UV_VERSION} install directory $'`,
        'holds it after mise-action installed it',
      ],
    ] as const) {
      assert.notEqual(r.status, 0, r.stderr);
      assertIncludes(r.stderr, refusal);
      assertIncludes(r.stderr, route);
      assertNoRawControl(r.stderr);
    }
    assert.equal(existsSync(f.record), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it("prints the paths it names escaped when a tool resolves from another tool's install directory", () => {
    // A control character never gets this far (each recorded directory is checked first), but a
    // space does, and printf %q escapes it as it would any other character a shell reads specially.
    const f = fixture();
    rmSync(f.record);
    const data = join(f.root, 'data dir');
    const uvDir = join(data, `installs/uv/${UV_VERSION}/.mise-bins`);
    const nodeDir = join(data, `installs/node/${NODE_VERSION}/bin`);
    tool(join(uvDir, 'uv'), `uv ${UV_VERSION} (fixture 2026-01-01)`);
    tool(join(uvDir, 'uvx'), 'uvx fixture');
    tool(join(uvDir, 'node'), `v${NODE_VERSION}`);
    tool(join(nodeDir, 'node'), `v${NODE_VERSION}`);
    const r = check(f, ['uv', 'node'], `${uvDir}:${nodeDir}:${f.bin}:/usr/bin:/bin`, {
      MISE_DATA_DIR: data,
    });
    assert.equal(r.status, 1, r.stderr);
    const escaped = (path: string) => path.replaceAll(' ', '\\ ');
    assertIncludes(
      r.stderr,
      `✗ node resolves to ${escaped(join(uvDir, 'node'))} with the record first on PATH, not to the node install in ${escaped(join(data, 'installs/node', NODE_VERSION))}; removed the record. Fix: keep node only in its own install directory: no earlier step may add a node to another tool's install directory on mise-action's PATH\n`
    );
    assert.equal(existsSync(f.record), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('prints a mise.lock version escaped, so a control character in the lock cannot disguise the refusal', () => {
    const locked = `${UV_VERSION}${ESC}[2K\rok`;
    /** `locked` as Bash's printf %q writes it. */
    const escaped = `$'${UV_VERSION}${ESCAPED_CONTROL}ok'`;
    const f = fixture();
    rmSync(f.record);
    writeFileSync(
      join(f.repo, 'mise.lock'),
      MISE_LOCK.replace(`version = "${UV_VERSION}"`, `version = "${locked}"`)
    );
    // No PATH entry lies inside the install directory named for the lock's version.
    const absent = check(f, ['uv'], `${f.uvDir}:${f.bin}:/usr/bin:/bin`);
    // And a uv whose report differs from the lock's version is refused by gate-lib for it.
    const reported = run(f, [
      '-c',
      'source gate/gate-lib.sh && gate__require_locked_version . uv "$1"',
      'fixture',
      join(f.uvDir, 'uv'),
    ]);
    for (const [r, refusal] of [
      [
        absent,
        `✗ uv: no PATH entry inside the uv ${escaped} install directory $'${join(f.root, 'installs/uv', UV_VERSION)}${ESCAPED_CONTROL}ok' holds it`,
      ],
      [reported, `reports uv ${UV_VERSION}, but mise.lock pins uv ${escaped}. ${SETUP_FIX}`],
    ] as const) {
      assert.equal(r.status, 1, r.stderr);
      assertIncludes(r.stderr, refusal);
      assertNoRawControl(r.stderr);
    }
    // The rewritten lock names another record path; neither check writes any record.
    assert.deepEqual(readdirSync(join(f.repo, '.git/pinned-tools')), []);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it("prints the versions of a tool's extra mise.lock entries escaped, so a control character in one cannot disguise the refusal", () => {
    const csi = String.fromCharCode(0x9b);
    const locked = `${UV_VERSION}${ESC}[2K\rok${csi}`;
    /** Both versions as Bash's printf %q writes them, one per line. */
    const found = `$'${UV_VERSION}\\n${UV_VERSION}${ESCAPED_CONTROL}ok\\302\\233'`;
    const f = fixture();
    rmSync(f.record);
    writeFileSync(join(f.repo, 'mise.lock'), `${MISE_LOCK}\n[[tools.uv]]\nversion = "${locked}"\n`);
    // CI's check and gate-lib's lookup each refuse the second entry.
    const checked = check(f, ['uv'], `${f.uvDir}:${f.bin}:/usr/bin:/bin`);
    const looked = run(f, [
      '-c',
      'source gate/gate-lib.sh && gate__locked_version . uv',
      'fixture',
    ]);
    for (const [r, fix] of [
      [checked, LOCK_FIX],
      [looked, "Fix: edit the pin in .mise.toml, run 'mise lock', then rerun repository setup"],
    ] as const) {
      assert.equal(r.status, 1, r.stderr);
      assertIncludes(
        r.stderr,
        `✗ pinned tools: mise.lock must hold exactly one entry for uv (found: ${found}). ${fix}\n`
      );
      assertNoRawControl(r.stderr);
      assert.equal(r.stderr.includes(csi), false, JSON.stringify(r.stderr));
    }
    assert.deepEqual(readdirSync(join(f.repo, '.git/pinned-tools')), []);
    assert.deepEqual(readdirSync(f.state), []);
  });
});

describe("CI's check names a fix for the job, never repository setup or the install_args advice for a release it finds", () => {
  const check = (f: Fixture, tools: string[], path: string, extra: Record<string, string> = {}) =>
    run(f, ['scripts/check-mise-installs.sh', ...tools], path, { MISE_DATA_DIR: f.root, ...extra });
  const STEP = "(installed by this job's mise-action step)";

  it('fails the job with the CI fix when a tool reports another version or its version command fails', () => {
    const f = fixture();
    rmSync(f.record);
    const fix = `${STEP}. Fix: if .mise.toml or mise.lock moved this tool's pin, rerun this job; otherwise the installed release is not the locked one: find which earlier step replaced it`;
    tool(join(f.nodeDir, 'node'), 'v20.0.0');
    const wrong = check(f, ['node'], `${f.nodeDir}:${f.bin}:/usr/bin:/bin`);
    assert.equal(wrong.status, 1);
    assertIncludes(
      wrong.stderr,
      `✗ pinned tools: ${join(f.nodeDir, 'node')} reports node 20.0.0, but mise.lock pins node ${NODE_VERSION}. ${fix}\n`
    );
    writeFileSync(join(f.nodeDir, 'node'), '#!/usr/bin/env bash\nexit 3\n', { mode: 0o755 });
    const failing = check(f, ['node'], `${f.nodeDir}:${f.bin}:/usr/bin:/bin`);
    assert.equal(failing.status, 1);
    assertIncludes(
      failing.stderr,
      `✗ pinned tools: ${join(f.nodeDir, 'node')} --version failed. ${fix}\n`
    );
    for (const r of [wrong, failing]) {
      assert.equal(r.stderr.includes('setup'), false, r.stderr);
      assert.equal(r.stderr.includes('install_args'), false, r.stderr);
    }
    assert.equal(existsSync(f.record), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it("fails the job with uv's fix when uv's install lacks its uvx", () => {
    const f = fixture();
    rmSync(f.record);
    rmSync(join(f.uvDir, 'uvx'));
    const r = check(f, ['uv'], `${f.uvDir}:${f.bin}:/usr/bin:/bin`);
    assert.equal(r.status, 1);
    assertIncludes(
      r.stderr,
      `✗ pinned tools: no executable uvx beside ${join(f.uvDir, 'uv')} in its install directory. ${STEP}. Fix: if .mise.toml or mise.lock moved uv's pin, rerun this job; otherwise the installed uv is not the locked release with its uvx: find which earlier step replaced or changed it\n`
    );
    assert.equal(r.stderr.includes('install_args'), false, r.stderr);
    assert.equal(existsSync(f.record), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it("fails the job with gitleaks' own fix, not the install_args advice, for a gitleaks whose bytes are not the pinned release", () => {
    const f = fixture();
    rmSync(f.record);
    writeFileSync(join(f.repo, '.mise.toml'), GITLEAKS_TOML);
    writeFileSync(join(f.repo, 'mise.lock'), GITLEAKS_LOCK);
    // Reports the pinned version, so only the byte check refuses it; it logs if it ever runs.
    const ran = join(f.root, 'gitleaks-ran');
    const dir = join(f.root, `installs/gitleaks/${GITLEAKS_VERSION}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'gitleaks'),
      `#!/usr/bin/env bash\necho "$*" >> '${ran}'\necho '${GITLEAKS_VERSION}'\n`,
      { mode: 0o755 }
    );
    const r = check(f, ['gitleaks'], `${dir}:${f.bin}:/usr/bin:/bin`);
    assert.equal(r.status, 1, r.stderr);
    assertIncludes(r.stderr, `✗ gitleaks checksum mismatch for ${join(dir, 'gitleaks')} (`);
    assertIncludes(
      r.stderr,
      `release binary. ${STEP}. Fix: keep gitleaks' pin in .mise.toml and mise.lock in step with GATE_GITLEAKS_VERSION and its GATE_GITLEAKS_BIN_SHA256_* hashes in gate/gate-lib.sh; if they already agree, treat this binary as untrusted and find which earlier step replaced it\n`
    );
    assert.equal(r.stderr.includes('install_args'), false, r.stderr);
    assert.equal(r.stderr.includes('setup'), false, r.stderr);
    assert.equal(existsSync(ran), false);
    assert.equal(existsSync(f.record), false);
    assert.deepEqual(readdirSync(f.state), []);
  });

  it('never tells CI to run repository setup, whichever refusal it prints', () => {
    const scenarios: [string, (f: Fixture) => ReturnType<typeof run>][] = [
      [
        'a shims directory',
        (f) =>
          check(
            f,
            ['uv'],
            `${plantShims(join(f.root, 'data/mise/shims'))}:${f.uvDir}:${f.bin}:/usr/bin:/bin`
          ),
      ],
      ['a ~ PATH entry', (f) => check(f, ['uv'], `~/bin:${f.uvDir}:${f.bin}:/usr/bin:/bin`)],
      ['a tool mise.lock does not pin', (f) => check(f, ['gitleaks'], `${f.bin}:/usr/bin:/bin`)],
      ['a missing tool', (f) => check(f, ['node'], `${f.bin}:/usr/bin:/bin`)],
      [
        'a wrong version',
        (f) => {
          tool(join(f.uvDir, 'uv'), 'uv 0.12.21 (fixture 2026-01-01)');
          return check(f, ['uv'], `${f.uvDir}:${f.bin}:/usr/bin:/bin`);
        },
      ],
      [
        'a missing uvx',
        (f) => {
          rmSync(join(f.uvDir, 'uvx'));
          return check(f, ['uv'], `${f.uvDir}:${f.bin}:/usr/bin:/bin`);
        },
      ],
      [
        'an unfit directory',
        (f) => {
          const split = join(f.root, `installs/uv/${UV_VERSION}/bin\n${f.root}`);
          tool(join(split, 'uv'), `uv ${UV_VERSION} (fixture 2026-01-01)`);
          return check(f, ['uv'], `${split}:${f.bin}:/usr/bin:/bin`);
        },
      ],
      [
        "another tool's copy",
        (f) => {
          tool(join(f.uvDir, 'node'), 'v20.0.0');
          return check(f, ['uv', 'node'], `${f.uvDir}:${f.nodeDir}:${f.bin}:/usr/bin:/bin`);
        },
      ],
      [
        'a node .nvmrc does not name',
        (f) => {
          writeFileSync(join(f.repo, '.nvmrc'), '26\n');
          return check(f, ['node'], `${f.nodeDir}:${f.bin}:/usr/bin:/bin`);
        },
      ],
    ];
    for (const [label, refuse] of scenarios) {
      const f = fixture();
      rmSync(f.record);
      const r = refuse(f);
      assert.notEqual(r.status, 0, label);
      assertIncludes(r.stderr, 'Fix:', label);
      assert.ok(!/setup/u.test(r.stderr), `${label}\n${r.stderr}`);
      assert.deepEqual(readdirSync(f.state), [], label);
    }
  });
});

type Source = { where: string; text: string };

/** The one runtime file that runs the version manager. */
const SETUP = 'scripts/setup-agent-environment.sh';

/** Tracked files the scan skips, each for a reason. An exclusion that no longer matches a tracked file fails the test. */
const EXCLUDED: { pattern: RegExp; label: string; reason: string }[] = [
  {
    pattern: /\.test\.(?:ts|mjs)$/u,
    label: '**/*.test.ts, **/*.test.mjs',
    reason:
      'Vitest suites, which plant mise stubs, shims paths and Railpack plans on purpose; their helpers and fixtures are scanned',
  },
  {
    pattern: /^scripts\/test-repo-hooks\.py$/u,
    label: 'scripts/test-repo-hooks.py',
    reason:
      'the repo-hooks and setup unittest suite, which plants mise stubs and shims paths on purpose',
  },
  {
    pattern: /\.md$/u,
    label: '**/*.md',
    reason:
      'documentation (.railway/*.md included), the CHANGELOG and READMEs: prose that names the version manager, never run',
  },
  { pattern: /^mise\.lock$/u, label: 'mise.lock', reason: "the version manager's own lock file" },
  { pattern: /^\.mise\.toml$/u, label: '.mise.toml', reason: "the version manager's own pin file" },
  {
    pattern: /^scripts\/setup-agent-environment\.sh$/u,
    label: SETUP,
    reason: 'repository setup, the one file that runs the version manager',
  },
];

/** Every tracked file (and every untracked one not ignored) that still exists. */
function trackedFiles(): string[] {
  const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: REPO,
    encoding: 'utf8',
    env: GIT_FREE_ENV,
  });
  if (listed.status !== 0) {
    throw new Error(listed.stderr);
  }
  return listed.stdout.split('\n').filter((file) => file && existsSync(join(REPO, file)));
}

/** Each listed text file, whole, outside EXCLUDED. Binary files, which hold a NUL byte, are skipped. */
function runtimeSources(files: string[]): Source[] {
  return files
    .filter((file) => !EXCLUDED.some(({ pattern }) => pattern.test(file)))
    .map((file) => ({ file, bytes: readFileSync(join(REPO, file)) }))
    .filter(({ bytes }) => !bytes.includes(0))
    .map(({ file, bytes }) => ({ where: file, text: bytes.toString('utf8') }));
}

/** The word mise, case-sensitive. Fail-closed: however a call is spelled, it has to name mise. A hyphen
 * before it joins a longer name (check-mise-installs) only after a letter, digit, `_` or `.`; after
 * anything else (`${MISE_BIN:-mise}`) it is the word. */
const MISE_WORD = /(?<![A-Za-z0-9_.]|[A-Za-z0-9_.]-)mise(?![A-Za-z0-9_-])/u;
/** Forms that name mise without calling it, removed from a line before MISE_WORD applies. A shims path
 * is not one of them: a shim runs mise. */
const NON_CALL_FORMS = [
  /mise\.lock/gu,
  /\.mise\.toml/gu,
  /(?:jdx\/)?mise-action/gu,
  /\bMISE_\w*/gu,
];
const CLEAR_TOKEN_STEP = "- name: Clear mise's GitHub token";
/** Runtime lines that must name mise and do not call it, matched exactly (trimmed). Keep it short:
 * reword a message rather than list it. An entry that no longer matches a line fails the test. */
const ALLOWED: { file: string; line: string; reason: string }[] = [
  {
    file: 'scripts/check-mise-installs.sh',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion, matched as literal text.
    line: 'installs="${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}/installs"',
    reason:
      "the version manager's default data directory, under which CI's check requires each installed tool: a path, not a call",
  },
  {
    file: 'gate/gate-lib.sh',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion, matched as literal text.
    line: 'own="${MISE_DATA_DIR:-${XDG_DATA_HOME:-${HOME:-}/.local/share}/mise}/shims"',
    reason:
      "gate__is_shims_dir names the version manager's own shims directory so it can refuse it: a path, not a call",
  },
  {
    file: 'gate/gate-lib.sh',
    line: '[[ "$dir" == */mise/shims || "$dir" == mise/shims || "$dir" == "$(gate__trimmed_path "$own")" ]] && return 0',
    reason:
      'gate__is_shims_dir matches a shims directory by name so it can refuse it: a pattern that stops a shim, not a call',
  },
  {
    file: 'gate/gate-lib.sh',
    line: '[[ "$physical" == */mise/shims ]] && return 0',
    reason:
      'gate__is_shims_dir matches a link or ./.. path to a shims directory by its resolved name: a pattern, not a call',
  },
  {
    file: 'gate/gate-lib.sh',
    line: `local versions hint="\${3:-Fix: edit the pin in .mise.toml, run 'mise lock', then rerun repository setup}"`,
    reason:
      "the lock refusal's default fix names the exact pin-maintenance command a person runs to regenerate mise.lock: a message, not a call",
  },
  {
    file: 'scripts/check-mise-installs.sh',
    line: `lock_fix="Fix: edit the pin in .mise.toml and run 'mise lock' in a local clone, commit both files, then rerun this job"`,
    reason:
      "CI's lock refusal names the same pin-maintenance command, run in a clone, not in the job: a message, not a call",
  },
  {
    file: 'scripts/railpack-build.sh',
    line: "package_steps = [step for step in steps if step.get('name') == 'packages:mise']",
    reason:
      "the name of Railpack's own Node install step in the plan it checks: a plan key, not a call",
  },
  {
    file: 'scripts/railway-start.sh',
    line: 'installs=/mise/installs',
    reason:
      "Railpack's fixed install directory in the Railway image, where Node runs from: a path, not a call",
  },
  {
    file: 'scripts/railway-start.sh',
    line: '*/mise/shims/*) fail "$node resolves to $real, in a shims directory; the server must run Node from its install, never through a shim" ;;',
    reason:
      "refuses a node that resolves into the Railway image's shims directory: a pattern that stops a shim",
  },
  ...[
    '.github/workflows/ci.yml',
    '.github/workflows/coverage.yml',
    '.github/workflows/production-smoke.yml',
    '.github/workflows/browser-smoke.yml',
  ].map((file) => ({
    file,
    line: CLEAR_TOKEN_STEP,
    reason:
      'the step name right after each mise-action step that clears the token it exports: a label, not a call',
  })),
];

function namesMise(line: string): boolean {
  return MISE_WORD.test(NON_CALL_FORMS.reduce((rest, form) => rest.replace(form, ''), line));
}

/** Each line, outside the allowlist, that names mise; and the allowlist entries no line matched. */
function offenders(sources: Source[]): { found: string[]; stale: string[] } {
  const used = new Set<(typeof ALLOWED)[number]>();
  const found: string[] = [];
  for (const { where, text } of sources) {
    for (const line of text.split('\n')) {
      if (!namesMise(line)) {
        continue;
      }
      const allowed = ALLOWED.find((a) => a.file === where && a.line === line.trim());
      if (allowed === undefined) {
        found.push(`${where}: ${line.trim()}`);
      } else {
        used.add(allowed);
      }
    }
  }
  const stale = ALLOWED.filter((a) => !used.has(a)).map((a) => `${a.file}: ${a.line}`);
  return { found, stale };
}

describe('only repository setup names mise in tracked text', () => {
  it('fails on any line that names mise, however it would call it, and passes the non-call forms', () => {
    const planted: Source[] = [
      { where: 'scripts/security-scan.sh', text: 'mise where gitleaks@8.24.2' },
      { where: 'gate/gate-lib.sh', text: 'dir="$(cd / && mise where "uv@0.12.22")"' },
      { where: 'scripts/build.ts', text: 'spawnSync("bash", ["-c", "mise ls"]);' },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion, matched as literal text.
      { where: 'scripts/railpack-build.sh', text: '"${MISE_BIN:-mise}" ls' },
      { where: '.github/workflows/ci.yml', text: '        run: mise exec -- npm run gate' },
      { where: '.github/workflows/ci.yml', text: '        shell: mise x -- bash {0}' },
      { where: '.claude/settings.json', text: 'bash scripts/x.sh; mise which node' },
      { where: 'gate/gate-lib.sh', text: '# then mise exec -- node' },
      { where: 'scripts/railway-start.sh', text: 'export PATH="/mise/shims:$PATH"' },
      { where: '.codex/environments/environment.toml', text: 'script = "mise install"' },
      { where: 'package.json', text: '"check:yaml": "mise exec -- uvx yamllint@1.38.0"' },
      // An allowed line is allowed only in its own file.
      { where: 'scripts/security-scan.sh', text: CLEAR_TOKEN_STEP },
    ];
    for (const source of planted) {
      assert.deepEqual(
        offenders([source]).found,
        [`${source.where}: ${source.text.trim()}`],
        source.text
      );
    }
    for (const text of [
      'cat mise.lock',
      'sed -n p .mise.toml',
      '- uses: jdx/mise-action@b44d12e7d0d8ee7461bb893e1b1993500433185b  # v5.2.7',
      'echo "$MISE_DATA_DIR"',
      'gate_refuse_mise_shims || exit 1',
      'run: bash scripts/check-mise-installs.sh uv',
      'promise',
    ]) {
      assert.deepEqual(offenders([{ where: 'scripts/security-scan.sh', text }]).found, [], text);
    }
  });

  it('keeps mise out of every tracked text file outside the exclusions, and each exclusion and allowance still matches', () => {
    const files = trackedFiles();
    assert.deepEqual(
      EXCLUDED.filter(({ pattern }) => !files.some((file) => pattern.test(file))).map(
        (e) => e.label
      ),
      []
    );
    const scanned = runtimeSources(files);
    const where = scanned.map((s) => s.where);
    for (const entry of [
      '.git-hooks/pre-commit',
      '.git-hooks/pre-push',
      'gate/gate-lib.sh',
      'gate/run-pinned.sh',
      'gate/hooks/pre-commit',
      'gate/hooks/pre-push',
      'scripts/check-mise-installs.sh',
      'scripts/security-scan.sh',
      'scripts/cursor-gitleaks-gate.sh',
      'scripts/repo-hooks.py',
      'scripts/repo-python.sh',
      'scripts/ci-verified-tree.sh',
      'scripts/railpack-build.sh',
      'scripts/railway-start.sh',
      '.railway/railway.ts',
      'railpack.json',
      'package.json',
      '.github/workflows/ci.yml',
      '.github/workflows/coverage.yml',
      '.github/workflows/production-smoke.yml',
      '.github/workflows/browser-smoke.yml',
      '.github/workflows/railway-preview.yml',
      '.codex/environments/environment.toml',
      '.cursor/environment.json',
      '.cursor/hooks.json',
      '.cursor/install-app.sh',
      '.claude/settings.json',
    ]) {
      assert.ok(where.includes(entry), entry);
    }
    assert.ok(!where.includes(SETUP));
    const { found, stale } = offenders(scanned);
    assert.deepEqual(found, []);
    assert.deepEqual(stale, []);
  });
});

const WORKFLOWS = join(REPO, '.github/workflows');
const workflowFiles = (): string[] =>
  readdirSync(WORKFLOWS)
    .filter((name) => /\.ya?ml$/u.test(name))
    .map((name) => join('.github/workflows', name));
const indentOf = (line = ''): number => line.length - line.trimStart().length;

/** The step starting at lines[start] (its `- ` line) with its body, and the index after it. */
function stepAt(lines: string[], start: number): { body: string[]; end: number } {
  const indent = indentOf(lines[start]);
  let end = start + 1;
  while (end < lines.length && (lines[end]?.trim() === '' || indentOf(lines[end]) > indent)) {
    end++;
  }
  return { body: lines.slice(start, end), end };
}

/** The next step's lines after <from>, skipping comments at the step level. */
function nextStep(lines: string[], from: number): { body: string[]; end: number } {
  let i = from;
  while (i < lines.length && lines[i]?.trim().startsWith('#')) {
    i++;
  }
  return i < lines.length && lines[i]?.trim().startsWith('- ')
    ? stepAt(lines, i)
    : { body: [], end: i };
}

/** A mise-action `uses:` key, whether it opens its step (`- uses:`) or follows another key. */
const MISE_ACTION_USES = /^\s*(?:-\s+)?uses:\s*jdx\/mise-action@/u;

/** The index of the `- ` line that opens the step holding lines[at]. */
function stepStart(lines: string[], at: number): number {
  let i = at;
  while (
    i > 0 &&
    !(lines[i]?.trim().startsWith('- ') && (i === at || indentOf(lines[i]) < indentOf(lines[at])))
  ) {
    i--;
  }
  return i;
}

const CHECK_RUN = 'run: bash scripts/check-mise-installs.sh ';

/** Every mise-action step must pin mise, add no shims and run uncached, then clear the token, then
 * check exactly the installs it made. */
function miseActionProblems(where: string, text: string): string[] {
  const lines = text.split('\n');
  const problems: string[] = [];
  lines.forEach((line, i) => {
    if (!MISE_ACTION_USES.test(line)) {
      return;
    }
    const at = `${where}:${i + 1}`;
    const step = stepAt(lines, stepStart(lines, i));
    const keys = step.body.map((l) => l.trim());
    if (!keys.includes('cache: false')) {
      problems.push(`${at}: no cache: false`);
    }
    if (!keys.includes('add_shims_to_path: false')) {
      problems.push(`${at}: no add_shims_to_path: false`);
    }
    if (!keys.includes('version: 2026.9.12')) {
      problems.push(`${at}: no version: 2026.9.12`);
    }
    // The clear and the check run exactly when mise-action does: a check without its install fails a
    // skipped job, and an install without its clear leaves the token for later steps.
    const condition = (stepKeys: string[]) => stepKeys.find((k) => k.startsWith('if:')) ?? '';
    const clear = nextStep(lines, step.end);
    const clearKeys = clear.body.map((l) => l.trim());
    if (condition(clearKeys) !== condition(keys)) {
      problems.push(`${at}: the token clear does not carry the mise-action step's if:`);
    }
    if (
      clearKeys[0] !== CLEAR_TOKEN_STEP ||
      !clearKeys.includes('run: echo "MISE_GITHUB_TOKEN=" >> "$GITHUB_ENV"')
    ) {
      problems.push(`${at}: the next step does not clear MISE_GITHUB_TOKEN`);
    }
    const checkStep = nextStep(lines, clear.end);
    const check = checkStep.body.map((l) => l.trim());
    const checkRun = check.find((l) => l.startsWith(CHECK_RUN));
    if (check[0] !== '- name: Pinned tools resolve to their install directories' || !checkRun) {
      problems.push(`${at}: the token clear is not followed by check-mise-installs.sh`);
    } else if (condition(check) !== condition(keys)) {
      problems.push(`${at}: check-mise-installs.sh does not carry the mise-action step's if:`);
    }
    const installed = (keys.find((k) => k.startsWith('install_args:')) ?? 'install_args:')
      .slice('install_args:'.length)
      .trim();
    if (!installed) {
      problems.push(`${at}: no install_args`);
    }
    if (checkRun && checkRun.slice(CHECK_RUN.length).trim() !== installed) {
      problems.push(`${at}: check-mise-installs.sh does not check exactly the install_args`);
    }
    // The check runs where the action installed: the same working directory.
    const workdir = (prefix: string, body: string[]) =>
      body
        .map((l) => l.trim())
        .find((l) => l.startsWith(prefix))
        ?.slice(prefix.length) ?? '.';
    if (
      workdir('working_directory: ', step.body) !== workdir('working-directory: ', checkStep.body)
    ) {
      problems.push(`${at}: check-mise-installs.sh runs in another directory than mise-action`);
    }
  });
  return problems;
}

/** A parsed workflow's jobs, each with its steps' uses: values. */
function jobUses(where: string): Record<string, string[]> {
  const jobs = (
    parse(readFileSync(join(REPO, where), 'utf8')) as {
      jobs: Record<string, { steps?: { uses?: string }[] }>;
    }
  ).jobs;
  return Object.fromEntries(
    Object.entries(jobs).map(([name, job]) => [
      name,
      (job.steps ?? []).flatMap((step) => (step.uses === undefined ? [] : [step.uses])),
    ])
  );
}

describe('CI workflows', () => {
  it('run every mise-action step pinned, without shims, uncached, then clear its token, then check the installs', () => {
    let steps = 0;
    for (const where of workflowFiles()) {
      const text = readFileSync(join(REPO, where), 'utf8');
      steps += text.split('\n').filter((l) => MISE_ACTION_USES.test(l)).length;
      assert.deepEqual(miseActionProblems(where, text), [], where);
    }
    // Five validation lanes need tools (railpack-build needs none), plus the unit lane, three
    // security scans, coverage and both smokes.
    assert.equal(steps, 12, `found ${steps} mise-action steps`);
    const planted = [
      '    steps:',
      '      - uses: jdx/mise-action@b44d12e7d0d8ee7461bb893e1b1993500433185b  # v5.2.7',
      '        with:',
      '          add_shims_to_path: false',
      '      - run: npm ci',
      '      - name: Install osv',
      '        uses: jdx/mise-action@b44d12e7d0d8ee7461bb893e1b1993500433185b  # v5.2.7',
      '        with:',
      '          version: 2026.9.12',
      '          cache: false',
      '      - run: osv-scanner --version',
      '',
    ].join('\n');
    assert.deepEqual(miseActionProblems('planted.yml', planted), [
      'planted.yml:2: no cache: false',
      'planted.yml:2: no version: 2026.9.12',
      'planted.yml:2: the next step does not clear MISE_GITHUB_TOKEN',
      'planted.yml:2: the token clear is not followed by check-mise-installs.sh',
      'planted.yml:2: no install_args',
      'planted.yml:7: no add_shims_to_path: false',
      'planted.yml:7: the next step does not clear MISE_GITHUB_TOKEN',
      'planted.yml:7: the token clear is not followed by check-mise-installs.sh',
      'planted.yml:7: no install_args',
    ]);
    const checked = (
      installArgs: string,
      checkArgs: string,
      workdirs: [string, string] = ['', ''],
      options: { shims?: string; install?: string; clear?: string; check?: string } = {}
    ) => {
      const { shims = 'false', install = '' } = options;
      const { clear = install, check = install } = options;
      return miseActionProblems(
        'planted.yml',
        [
          'jobs:',
          '  build:',
          '    steps:',
          '      - uses: jdx/mise-action@b44d12e7d0d8ee7461bb893e1b1993500433185b  # v5.2.7',
          ...(install !== '' ? [`        ${install}`] : []),
          '        with:',
          '          version: 2026.9.12',
          ...(shims !== '' ? [`          add_shims_to_path: ${shims}`] : []),
          '          cache: false',
          ...(workdirs[0] ? [`          working_directory: ${workdirs[0]}`] : []),
          `          install_args: ${installArgs}`,
          `      ${CLEAR_TOKEN_STEP}`,
          ...(clear !== '' ? [`        ${clear}`] : []),
          '        run: echo "MISE_GITHUB_TOKEN=" >> "$GITHUB_ENV"',
          '      - name: Pinned tools resolve to their install directories',
          ...(check !== '' ? [`        ${check}`] : []),
          ...(workdirs[1] ? [`        working-directory: ${workdirs[1]}`] : []),
          `        ${CHECK_RUN}${checkArgs}`,
          '      - run: npm ci',
          '',
        ].join('\n')
      );
    };
    const full = "if: steps.verified-tree.outputs.run_full != 'false'";
    assert.deepEqual(checked('node uv', 'node uv'), []);
    assert.deepEqual(checked('node uv', 'node uv', ['', ''], { install: full }), []);
    assert.deepEqual(checked('node', 'node', ['verification', 'verification']), []);
    assert.deepEqual(checked('node uv', 'node'), [
      'planted.yml:4: check-mise-installs.sh does not check exactly the install_args',
    ]);
    assert.deepEqual(checked('node', 'node', ['verification', '']), [
      'planted.yml:4: check-mise-installs.sh runs in another directory than mise-action',
    ]);
    assert.deepEqual(checked('node uv', 'node uv', ['', ''], { shims: '' }), [
      'planted.yml:4: no add_shims_to_path: false',
    ]);
    assert.deepEqual(checked('node uv', 'node uv', ['', ''], { shims: 'true' }), [
      'planted.yml:4: no add_shims_to_path: false',
    ]);
    // The token clear and the check carry exactly the mise-action step's if:, or none when it has none.
    assert.deepEqual(checked('node uv', 'node uv', ['', ''], { install: full, check: '' }), [
      "planted.yml:4: check-mise-installs.sh does not carry the mise-action step's if:",
    ]);
    assert.deepEqual(checked('node uv', 'node uv', ['', ''], { install: full, clear: '' }), [
      "planted.yml:4: the token clear does not carry the mise-action step's if:",
    ]);
    assert.deepEqual(checked('node uv', 'node uv', ['', ''], { check: full }), [
      "planted.yml:4: check-mise-installs.sh does not carry the mise-action step's if:",
    ]);
  });

  it('keep mise-action out of the zizmor job and the token-bearing Railway preview', () => {
    const ci = jobUses('.github/workflows/ci.yml');
    assert.deepEqual(ci['zizmor'], [], 'the zizmor job runs no action at all');
    assert.ok(
      Object.values(ci)
        .flat()
        .some((uses) => uses.startsWith('jdx/mise-action@'))
    );
    const preview = Object.values(jobUses('.github/workflows/railway-preview.yml')).flat();
    assert.ok(preview.length > 0, 'the preview workflow must be read');
    assert.equal(
      preview.some((uses) => uses.startsWith('jdx/mise-action@')),
      false,
      'railway-preview.yml keeps actions/setup-node, its listed exception'
    );
  });

  describe('the range secrets scan downloads the gitleaks release mise.lock pins for its runner', () => {
    const ci = readFileSync(join(WORKFLOWS, 'ci.yml'), 'utf8').split('\n');
    const at = ci.findIndex((l) => l.trim() === '- name: Secrets scan (range)');
    const step = stepAt(ci, at).body;
    const runAt = step.findIndex((l) => l.trim() === 'run: &secrets-scan |');
    const script = step
      .slice(runAt + 1)
      .map((l) => l.slice(indentOf(step[runAt]) + 2))
      .join('\n');
    // The lines that read the pins, up to the download; and through the install.
    const reader = script.slice(0, script.indexOf('tmp=$(mktemp -d)'));
    const installer = script.slice(0, script.indexOf('if [[ "$GITHUB_REF" != refs/heads/main ]]'));
    const lockText = readFileSync(join(REPO, 'mise.lock'), 'utf8');
    const gateLib = readFileSync(join(REPO, 'gate/gate-lib.sh'), 'utf8');
    const ARCHES = [
      { runner: 'ARM64', platform: 'linux-arm64', arch: 'arm64', binary: 'LINUX_ARM64' },
      { runner: 'X64', platform: 'linux-x64', arch: 'x64', binary: 'LINUX_X64' },
    ] as const;
    const entryOf = (platform: string) => `[tools.gitleaks."platforms.${platform}"]\n`;
    const sectionOf = (platform: string) =>
      lockText.split(entryOf(platform))[1]?.split('\n\n')[0] ?? '';
    const urlOf = (platform: string) => sectionOf(platform).match(/^url = "([^"]+)"$/mu)?.[1] ?? '';
    const sumOf = (platform: string) =>
      sectionOf(platform).match(/^checksum = "sha256:([0-9a-f]{64})"$/mu)?.[1] ?? '';
    // Line by line, not a RegExp built from the binary name (Semgrep detect-non-literal-regexp).
    const binaryLine = (binary: string) =>
      gateLib
        .split('\n')
        .find(
          (line) =>
            line.startsWith(`GATE_GITLEAKS_BIN_SHA256_${binary}=`) &&
            /^[A-Z0-9_]+=[0-9a-f]{64}$/u.test(line)
        ) ?? '';
    const workdir = (lock: string, lib: string) => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ci-gitleaks-lock-')));
      scratch.push(dir);
      writeFileSync(join(dir, 'mise.lock'), lock);
      mkdirSync(join(dir, 'gate'));
      writeFileSync(join(dir, 'gate/gate-lib.sh'), lib);
      return dir;
    };
    const read = (runner: string, lock: string, lib = gateLib) =>
      spawnSync(
        BASH,
        ['-eo', 'pipefail', '-c', `${reader}\nprintf '%s %s %s' "$url" "$checksum" "$binary"`],
        {
          cwd: workdir(lock, lib),
          encoding: 'utf8',
          env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', RUNNER_ARCH: runner },
        }
      );
    const refusal = (platform: string) =>
      `✗ mise.lock needs exactly one gitleaks entry and one ${platform} build of it, whose url is that version's official release archive and whose checksum is sha256`;

    it('hard-codes no release, url or checksum, and every job that runs it is on an ARM64 or X64 runner', () => {
      assert.equal(/[0-9a-f]{64}|releases\/download\/v[0-9]/u.test(script), false, script);
      const jobs = (
        parse(ci.join('\n')) as {
          jobs: Record<string, { 'runs-on': string; steps: { run?: string }[] }>;
        }
      ).jobs;
      const scanning = Object.values(jobs).filter((job) =>
        job.steps.some((s) => s.run === `${script.trimEnd()}\n`)
      );
      assert.equal(scanning.length, 7, 'the six validation lanes and the ci aggregate');
      for (const job of scanning) {
        assert.ok(['ubuntu-24.04-arm', 'ubuntu-24.04'].includes(job['runs-on']), job['runs-on']);
      }
    });

    it("reads the same url and checksum as mise.lock's gitleaks build for the runner, and gate-lib's binary hash", () => {
      for (const { runner, platform, binary } of ARCHES) {
        const url = urlOf(platform);
        assert.ok(
          url.startsWith('https://github.com/gitleaks/gitleaks/releases/download/'),
          platform
        );
        assert.ok(sumOf(platform), platform);
        const r = read(runner, lockText);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout, `${url} ${sumOf(platform)} ${binaryLine(binary).split('=')[1]}`);
      }
      const other = read('RISCV64', lockText);
      assert.equal(other.status, 1);
      assertIncludes(other.stdout, 'no pinned gitleaks build for runner architecture RISCV64');
    });

    it('fails loudly when the entry is missing, duplicated or lacks a checksum', () => {
      for (const { runner, platform } of ARCHES) {
        const entry = entryOf(platform);
        const section = sectionOf(platform);
        for (const lock of [
          lockText.replace(entry, '[tools.gitleaks."platforms.linux-riscv"]\n'),
          lockText.replace(entry, `${entry}${section}\n\n${entry}`),
          lockText.replace(`${entry}${section.split('\n')[0]}\n`, entry),
          lockText.replace(
            '[[tools.gitleaks]]\n',
            '[[tools.gitleaks]]\nversion = "8"\n[[tools.gitleaks]]\n'
          ),
        ]) {
          assert.notEqual(lock, lockText);
          const r = read(runner, lock);
          assert.equal(r.status, 1, r.stdout);
          assertIncludes(r.stderr, refusal(platform));
        }
      }
    });

    it("refuses a url other than the locked version's official release archive for the runner", () => {
      const version = lockText.match(/^\[\[tools\.gitleaks\]\]\nversion = "([^"]+)"$/mu)?.[1];
      assert.ok(version);
      for (const { runner, platform, arch } of ARCHES) {
        const url = urlOf(platform);
        assert.ok(url.includes(`/v${version}/`));
        for (const other of [
          // curl normalises the dot-segments, which then reach another repository's release.
          `https://github.com/gitleaks/gitleaks/releases/download/../../../../attacker/tools/releases/download/v${version}/gitleaks_${version}_linux_${arch}.tar.gz`,
          url.replace(`/v${version}/`, '/v8.24.1/').replace(`_${version}_`, '_8.24.1_'),
          url.replace(`/v${version}/`, '/v8.24.1/'),
          url.replace(`linux_${arch}`, arch === 'x64' ? 'linux_arm64' : 'linux_x64'),
          `${url}?`,
          url.replace('https://github.com/', 'https://github.com.attacker.example/'),
        ]) {
          assert.notEqual(other, url);
          const r = read(runner, lockText.replace(`url = "${url}"`, `url = "${other}"`));
          assert.equal(r.status, 1, other);
          assertIncludes(r.stderr, refusal(platform), other);
        }
      }
    });

    it("fails loudly when gate-lib has no single binary hash for the runner's platform", () => {
      for (const { runner, binary } of ARCHES) {
        const line = binaryLine(binary);
        assert.ok(line, binary);
        for (const lib of [
          gateLib.replace(line, ''),
          gateLib.replace(line, `${line}\n${line}`),
          gateLib.replace(line, `${line.slice(0, -1)}`),
        ]) {
          assert.notEqual(lib, gateLib);
          const r = read(runner, lockText, lib);
          assert.equal(r.status, 1, r.stdout);
          assertIncludes(
            r.stderr,
            `✗ gate/gate-lib.sh needs exactly one GATE_GITLEAKS_BIN_SHA256_${binary} sha256`
          );
        }
      }
    });

    // The step checks with the runner's /usr/bin/sha256sum, which a macOS host does not have.
    it.skipIf(!existsSync('/usr/bin/sha256sum'))(
      "installs the downloaded gitleaks only when its bytes match gate-lib's binary hash",
      () => {
        const src = realpathSync(mkdtempSync(join(tmpdir(), 'ci-gitleaks-archive-')));
        scratch.push(src);
        writeFileSync(join(src, 'gitleaks'), '#!/bin/sh\necho fixture gitleaks\n', { mode: 0o755 });
        const archive = join(src, 'gitleaks.tar.gz');
        const tar = spawnSync('tar', ['-czf', archive, '-C', src, 'gitleaks'], {
          encoding: 'utf8',
        });
        assert.equal(tar.status, 0, tar.stderr);
        const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
        const stubs = join(src, 'stubs');
        mkdirSync(stubs);
        const installed = join(src, 'installed.log');
        const fetched = join(src, 'fetched.log');
        // curl hands back the fixture archive; sudo only logs what it would install.
        writeFileSync(
          join(stubs, 'curl'),
          `#!${BASH}\nprintf '%s\\n' "$*" >> "${fetched}"\nwhile (($#)); do [[ "$1" == --output ]] && cp "${archive}" "$2"; shift; done\n`,
          { mode: 0o755 }
        );
        writeFileSync(join(stubs, 'sudo'), `#!${BASH}\necho "$*" >> "${installed}"\n`, {
          mode: 0o755,
        });
        for (const { runner, platform, binary } of ARCHES) {
          rmSync(installed, { force: true });
          rmSync(fetched, { force: true });
          const lock = lockText.replace(`sha256:${sumOf(platform)}`, `sha256:${sha(archive)}`);
          const install = (hash: string) => {
            const dir = workdir(
              lock,
              gateLib.replace(binaryLine(binary), `GATE_GITLEAKS_BIN_SHA256_${binary}=${hash}`)
            );
            return spawnSync(BASH, ['-eo', 'pipefail', '-c', installer], {
              cwd: dir,
              encoding: 'utf8',
              env: {
                PATH: `${stubs}:/usr/bin:/bin`,
                LANG: 'C.UTF-8',
                TMPDIR: dir,
                RUNNER_ARCH: runner,
              },
            });
          };
          const mismatch = install('0'.repeat(64));
          assert.notEqual(mismatch.status, 0);
          assertIncludes(mismatch.stdout + mismatch.stderr, 'FAILED');
          assert.equal(existsSync(installed), false);
          const match = install(sha(join(src, 'gitleaks')));
          assert.equal(match.status, 0, match.stderr);
          assert.match(
            readFileSync(installed, 'utf8'),
            /^install -m 755 \S+\/gitleaks \/usr\/local\/bin\/gitleaks\n$/u
          );
          // Each download is bounded, and fetches mise.lock's url for the runner.
          const calls = readFileSync(fetched, 'utf8').trim().split('\n');
          assert.equal(calls.length, 2);
          for (const call of calls) {
            assert.ok(call.includes(urlOf(platform)), call);
            for (const bound of [
              '--retry 2 ',
              '--retry-max-time 100 ',
              '--connect-timeout 10 ',
              '--max-time 45 ',
            ]) {
              assert.ok(call.includes(bound), `${bound}: ${call}`);
            }
          }
        }
      }
    );
  });
});

describe('npm scripts', () => {
  const scripts: Record<string, string> = (
    JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    }
  ).scripts;
  /** A command that runs a pinned tool other than node by name. */
  const PINNED_TOOL = /(?:^|[\s;&|(])(?:uvx?|gitleaks|zizmor|osv-scanner)\s/u;
  const WRAPPED = /^bash gate\/run-pinned\.sh [a-z -]+ -- /u;

  it('run every pinned tool, and every check that runs one, through gate/run-pinned.sh', () => {
    const expected: Record<string, string> = {
      'check:yaml': 'uv',
      'check:repo-hooks': 'uv',
      'check:python': 'uv',
    };
    for (const [name, tools] of Object.entries(expected)) {
      assert.ok(
        scripts[name]?.startsWith(`bash gate/run-pinned.sh ${tools} -- `),
        `${name}: ${scripts[name]}`
      );
    }
    const unwrapped = Object.entries(scripts)
      .filter(([, command]) => PINNED_TOOL.test(command) && !WRAPPED.test(command))
      .map(([name, command]) => `${name}: ${command}`);
    assert.deepEqual(unwrapped, []);
  });
});

describe('pins', () => {
  const lockText = readFileSync(join(REPO, 'mise.lock'), 'utf8');
  const tomlTools = (): [string, string][] => {
    const toml = readFileSync(join(REPO, '.mise.toml'), 'utf8');
    const section = toml.split('\n[tools]\n')[1]?.split('\n[')[0] ?? '';
    return [...section.matchAll(/^([a-z][a-z0-9-]*) = "([^"]+)"$/gmu)].map(
      (m) => [m[1] ?? '', m[2] ?? ''] as [string, string]
    );
  };

  it('lock exactly one entry, at its exact .mise.toml version, for every tool, and lock installs', () => {
    const tools = tomlTools();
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
        entries.map((m) => m[1]),
        [version],
        name
      );
    }
    assert.match(readFileSync(join(REPO, '.mise.toml'), 'utf8'), /^locked = true$/mu);
  });

  it("keep the gate library's gitleaks version, whose binary hashes it pins, at .mise.toml's gitleaks", () => {
    const lib = readFileSync(join(REPO, 'gate/gate-lib.sh'), 'utf8');
    const pinned = [...lib.matchAll(/^GATE_GITLEAKS_VERSION=([0-9.]+)$/gmu)].map((m) => m[1]);
    assert.deepEqual(pinned, [tomlTools().find(([name]) => name === 'gitleaks')?.[1]]);
  });

  it('hold no osv-scanner provenance.slsa subtable, which mise refuses while the registry names no signer', () => {
    assert.ok(lockText.includes('[[tools.osv-scanner]]'));
    assert.equal(/provenance\.slsa/u.test(lockText), false);
  });
});

describe('Railway never reads the development tool pins', () => {
  it(".nvmrc, Railway's Node, is exactly mise.lock's node", () => {
    const nvmrc = readFileSync(join(REPO, '.nvmrc'), 'utf8');
    const locked = readFileSync(join(REPO, 'mise.lock'), 'utf8').match(
      /^\[\[tools\.node\]\]\nversion = "([^"]+)"$/mu
    )?.[1];
    assert.match(nvmrc, /^[0-9]+\.[0-9]+\.[0-9]+\n$/u);
    assert.equal(nvmrc.trim(), locked);
  });

  it('railpack.json excludes .mise.toml and mise.lock, and no other tracked config would give Railpack a tool pin', () => {
    const railpack = JSON.parse(readFileSync(join(REPO, 'railpack.json'), 'utf8')) as {
      exclude: string[];
    };
    for (const path of ['.mise.toml', 'mise.lock', '.mise']) {
      assert.ok(railpack.exclude.includes(path), path);
    }
    // The files Railpack's version manager reads from the app root, besides .nvmrc: other config
    // names and local or environment variants, .tool-versions, .node-version and its config directories.
    const TOOL_CONFIG =
      /^(?:\.?mise(?:\.[\w-]+)*\.toml|\.tool-versions|\.node-version|\.config\/mise.*|\.?mise\/.+|\.mise\/.+)$/u;
    const visible = trackedFiles().filter(
      (file) => TOOL_CONFIG.test(file) && !railpack.exclude.includes(file)
    );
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
});
