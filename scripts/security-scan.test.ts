import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { platform as hostPlatform, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const lockedVersion = (tool: string): string => {
  // Line by line, not a RegExp built from the tool name (Semgrep detect-non-literal-regexp).
  const lines = readFileSync(join(REPO, 'mise.lock'), 'utf8').split('\n');
  const header = lines.indexOf(`[[tools.${tool}]]`);
  const version =
    header === -1 ? undefined : lines[header + 1]?.match(/^version = "([^"]+)"$/u)?.[1];
  assert.ok(version, `mise.lock pins ${tool}`);
  return version;
};

/**
 * Puts the invoking environment's Bash >= 5 first on a fixture's isolated system PATH, as
 * `bash`, recording each run. macOS keeps a supported Bash outside that PATH, where
 * /bin/bash is 3.2 and the scripts refuse to run.
 */
function selectSupportedBash(bin: string, runs: string) {
  const detected = spawnSync(
    'bash',
    ['-c', '(( BASH_VERSINFO[0] >= 5 )) && printf \'%s\\n\' "$BASH"'],
    { encoding: 'utf8' }
  );
  assert.equal(detected.status, 0, 'The invoking environment must provide Bash >= 5');
  const supported = detected.stdout.trim();
  assert.ok(isAbsolute(supported));
  const shell = join(bin, 'bash');
  writeFileSync(
    shell,
    '#!/bin/sh\nprintf \'selected-bash\\n\' >> "$SHELL_RUNS"\nexec "$SUPPORTED_BASH" "$@"\n',
    { mode: 0o755 }
  );
  return { shell, env: { SHELL_RUNS: runs, SUPPORTED_BASH: supported } };
}

/**
 * A Git checkout of the scanner entry with the repository's pins, and a fixture tools directory on
 * PATH, as mise-action or an activated mise puts the locked tools there. No `mise` is on PATH, so
 * the scanners resolve from PATH alone. Unless a test plants its own, a `curl` and a `semgrep` on
 * PATH fail loudly if anything runs them.
 */
function fixture(prefix: string) {
  const scratch = mkdtempSync(join(tmpdir(), prefix));
  const root = join(scratch, 'checkout');
  const bin = join(scratch, 'bin');
  const tools = join(scratch, 'tools');
  const shellRuns = join(scratch, 'shell-runs');
  for (const directory of [bin, tools, join(root, 'gate'), join(root, 'scripts')]) {
    mkdirSync(directory, { recursive: true });
  }
  const bash = selectSupportedBash(bin, shellRuns);
  for (const relative of [
    'gate/gate-lib.sh',
    'scripts/security-scan.sh',
    '.mise.toml',
    'mise.lock',
    '.nvmrc',
  ]) {
    copyFileSync(join(REPO, relative), join(root, relative));
  }
  for (const tool of ['curl', 'semgrep']) {
    writeFileSync(join(bin, tool), `#!/bin/sh\necho "unexpected ${tool} $*" >&2\nexit 99\n`, {
      mode: 0o755,
    });
  }
  const env = {
    PATH: `${bin}:${tools}:/usr/bin:/bin`,
    HOME: join(scratch, 'home'),
    ...bash.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root, env }).status, 0);
  /** Write <tool>'s fixture executable into the tools directory on PATH. */
  const tool = (name: string, script: string): string => {
    const path = join(tools, name);
    writeFileSync(path, script, { mode: 0o755 });
    return path;
  };
  const scan = (mode: string, extra: Record<string, string> = {}, input = '') =>
    spawnSync(bash.shell, ['scripts/security-scan.sh', mode], {
      cwd: root,
      env: { ...env, ...extra },
      input,
      encoding: 'utf8',
    });
  const cleanup = () => rmSync(scratch, { recursive: true, force: true });
  return { scratch, root, bin, env, shellRuns, tool, scan, cleanup };
}

test('pre-push scans outgoing commits with gitleaks, without dependency scanners or probes', () => {
  const f = fixture('georoids-pre-push-');
  try {
    const runs = join(f.scratch, 'runs');
    const git = (...args: string[]): string => {
      const result = spawnSync('git', args, { cwd: f.root, env: f.env, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git('add', '.');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', base);
    writeFileSync(join(f.root, 'change.txt'), 'change\n');
    git('add', 'change.txt');
    git('commit', '-qm', 'change');
    const tip = git('rev-parse', 'HEAD');
    const zero = '0'.repeat(40);
    const push = (input: string, extra: Record<string, string> = {}) =>
      f.scan('pre-push', extra, input);
    const ref = (local: string, remote: string): string =>
      `refs/heads/fix ${local} refs/heads/fix ${remote}\n`;

    // Without gitleaks on PATH, the scan stops with setup's fix and runs nothing.
    const missing = push(ref(tip, base));
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /gitleaks is not on PATH/u);
    assert.match(missing.stderr, /Fix: bash scripts\/setup-agent-environment\.sh/u);
    assert.equal(existsSync(runs), false);
    const gitleaks = f.tool(
      'gitleaks',
      `#!/bin/sh
printf '%s\\n' "$*" >> "${runs}"
exit "\${SECRET_EXIT:-0}"
`
    );

    for (const remote of [base, zero]) {
      const result = push(ref(tip, remote));
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /gitleaks/u);
      assert.match(readFileSync(f.shellRuns, 'utf8'), /selected-bash/u);
      assert.match(readFileSync(runs, 'utf8'), new RegExp(`--log-opts[= ].*${tip}`, 'u'));
    }
    assert.notEqual(push(ref(tip, base), { SECRET_EXIT: '1' }).status, 0);
    rmSync(runs);
    for (const input of ['', ref(zero, base), ref(tip, tip)]) {
      const result = push(input);
      assert.equal(result.status, 0, result.stderr);
    }
    assert.throws(() => readFileSync(runs));
    assert.notEqual(push(ref('not-a-sha', base)).status, 0);

    // Exercise root history with log.showRoot=false using the actual scanner: the mise.lock gitleaks
    // the invoking environment runs (CI's actions lane installs it; locally, the gate puts it on PATH).
    const scanner = spawnSync('bash', ['-c', 'command -v gitleaks'], { encoding: 'utf8' });
    assert.equal(scanner.status, 0, 'the invoking environment must provide the mise.lock gitleaks');
    assert.ok(isAbsolute(scanner.stdout.trim()));
    const installed = spawnSync(scanner.stdout.trim(), ['version'], { encoding: 'utf8' });
    assert.equal(installed.stdout.trim().replace(/^v/u, ''), lockedVersion('gitleaks'));
    copyFileSync(scanner.stdout.trim(), gitleaks);
    const token = [
      'ghp',
      createHash('sha256').update('root history fixture').digest('hex').slice(0, 36),
    ].join('_');
    writeFileSync(join(f.root, 'root-secret.txt'), token);
    git('add', 'root-secret.txt');
    git('commit', '-qm', 'leaking tree');
    const leakingTree = git('rev-parse', 'HEAD^{tree}');
    const orphan = git('commit-tree', leakingTree, '-m', 'root secret');
    const removed = git(
      'commit-tree',
      git('rev-parse', `${tip}^{tree}`),
      '-p',
      orphan,
      '-m',
      'removed'
    );
    git('config', 'log.showRoot', 'false');
    const blockedRoot = push(ref(removed, zero));
    assert.notEqual(blockedRoot.status, 0, blockedRoot.stderr);
    assert.match(blockedRoot.stdout + blockedRoot.stderr, /leaks found/u);
    assert.ok(!(blockedRoot.stdout + blockedRoot.stderr).includes(token));
    git('update-ref', '-d', 'refs/remotes/origin/main');
    assert.notEqual(push(ref(tip, zero)).status, 0);
  } finally {
    f.cleanup();
  }
});

test('CI scans dependencies with osv-scanner and code with semgrep through uvx', () => {
  const f = fixture('georoids-scanners-');
  try {
    const runs = join(f.scratch, 'runs');
    f.tool(
      'osv-scanner',
      `#!/bin/sh
printf 'osv %s\\n' "$*" >> "${runs}"
`
    );
    f.tool('uv', `#!/bin/sh\necho 'uv fixture'\n`);
    f.tool('uvx', `#!/bin/sh\nprintf 'uvx %s\\n' "$*" >> "${runs}"\n`);
    const commit = (...args: string[]) =>
      spawnSync('git', args, { cwd: f.root, env: f.env, encoding: 'utf8' });
    assert.equal(commit('add', '.').status, 0);
    assert.equal(commit('commit', '-qm', 'base').status, 0);
    const base = commit('rev-parse', 'HEAD').stdout.trim();

    const osv = f.scan('osv');
    assert.equal(osv.status, 0, osv.stderr);
    const semgrep = f.scan('semgrep', { SECURITY_BASE_SHA: base });
    assert.equal(semgrep.status, 0, semgrep.stderr);
    const semgrepVersion = readFileSync(join(REPO, 'gate/gate-lib.sh'), 'utf8').match(
      /^GATE_SEMGREP_VERSION=([0-9.]+)$/mu
    )?.[1];
    assert.ok(semgrepVersion);
    assert.deepEqual(readFileSync(runs, 'utf8').trim().split('\n'), [
      `osv scan source --lockfile ${f.root}/package-lock.json --config ${f.root}/config/security/osv-scanner.toml`,
      `uvx --from semgrep==${semgrepVersion} semgrep scan --config p/default --error --metrics=off --disable-version-check --baseline-commit ${base} ${f.root}`,
    ]);
    // A scanner missing from PATH stops the scan with setup's fix.
    rmSync(join(f.scratch, 'tools/osv-scanner'));
    rmSync(runs);
    const missing = f.scan('osv');
    assert.notEqual(missing.status, 0);
    assert.match(
      missing.stderr,
      /osv-scanner is not on PATH\. Fix: bash scripts\/setup-agent-environment\.sh/u
    );
    assert.equal(existsSync(runs), false);
  } finally {
    f.cleanup();
  }
});

/** mise.lock's platform and zizmor's release target for this Linux host. */
function zizmorPlatform(): { platform: string; target: string } {
  const machine = spawnSync('uname', ['-m'], { encoding: 'utf8' }).stdout.trim();
  const platform = machine === 'x86_64' ? 'linux-x64' : 'linux-arm64';
  const target = machine === 'x86_64' ? 'x86_64-unknown-linux-gnu' : 'aarch64-unknown-linux-gnu';
  return { platform, target };
}

// zizmor-online runs on GitHub's Linux runners and downloads mise.lock's build for the host.
test.skipIf(hostPlatform() !== 'linux')(
  'a stalled zizmor download in CI fails with its URL after bounded attempts, and only the locked release is fetched',
  () => {
    const f = fixture('georoids-scanner-download-');
    try {
      const temporary = join(f.scratch, 'tmp');
      const calls = join(f.scratch, 'curl-calls');
      mkdirSync(temporary);
      // curl's own exit status for an attempt that reached --max-time.
      writeFileSync(
        join(f.bin, 'curl'),
        `#!/bin/sh\nprintf '%s\\n' "$*" >> "${calls}"\necho "curl: (28) Operation timed out" >&2\nexit 28\n`,
        { mode: 0o755 }
      );
      const { target } = zizmorPlatform();
      const version = lockedVersion('zizmor');
      const url = `https://github.com/zizmorcore/zizmor/releases/download/v${version}/zizmor-${target}.tar.gz`;
      const result = f.scan('zizmor-online', { GH_TOKEN: 'fixture', TMPDIR: temporary });
      assert.notEqual(result.status, 0);
      assert.match(
        result.stderr,
        new RegExp(`✗ could not download ${url.replaceAll('.', '\\.')}`, 'u')
      );
      const [call, ...others] = readFileSync(calls, 'utf8').trim().split('\n');
      assert.deepEqual(others, [], 'curl owns the retries, so the script calls it once');
      assert.ok(call, 'curl was never called');
      assert.ok(call.includes(url), call);
      for (const bound of [
        '--retry 3 ',
        '--retry-max-time 400 ',
        '--connect-timeout 10 ',
        '--max-time 120 ',
      ]) {
        assert.ok(call.includes(bound), `the download must pass ${bound.trim()}: ${call}`);
      }
      assert.deepEqual(readdirSync(temporary), [], 'A failed download must remove its scratch');

      // A lock entry naming any other URL is refused before anything is downloaded.
      rmSync(calls);
      const lock = join(f.root, 'mise.lock');
      const original = readFileSync(lock, 'utf8');
      for (const other of [
        url.replace(`/v${version}/`, '/v1.0.0/'),
        url.replace('https://github.com/', 'https://github.com.attacker.example/'),
        `https://github.com/zizmorcore/zizmor/releases/download/../../../../attacker/x/releases/download/v${version}/zizmor-${target}.tar.gz`,
      ]) {
        writeFileSync(lock, original.replace(`url = "${url}"`, `url = "${other}"`));
        const refused = f.scan('zizmor-online', { GH_TOKEN: 'fixture', TMPDIR: temporary });
        assert.notEqual(refused.status, 0, other);
        assert.match(
          refused.stderr,
          /✗ mise\.lock needs exactly one zizmor entry and one linux-/u,
          other
        );
        assert.equal(existsSync(calls), false, other);
      }
    } finally {
      f.cleanup();
    }
  }
);

test.skipIf(hostPlatform() !== 'linux')(
  'CI audits workflows online with the locked zizmor download and never falls back to an offline audit',
  () => {
    const f = fixture('georoids-zizmor-');
    try {
      const runs = join(f.scratch, 'runs');
      const version = lockedVersion('zizmor');
      // Records each audit's arguments and whether it could see a token, then exits as told.
      const audit = `#!/bin/sh
if [ "$1" = --version ]; then echo 'zizmor ${version}'; exit 0; fi
printf '%s token=%s args=%s\\n' "$WHICH" "\${GH_TOKEN:+set}" "$*" >> "${runs}"
exit "\${AUDIT_EXIT:-0}"
`;
      f.tool('zizmor', audit.replace('"$WHICH"', 'installed'));
      // The release archive the download serves, its checksum written into the fixture's mise.lock.
      const release = join(f.scratch, 'release');
      mkdirSync(release);
      writeFileSync(join(release, 'zizmor'), audit.replace('"$WHICH"', 'downloaded'), {
        mode: 0o755,
      });
      const archive = join(f.scratch, 'zizmor.tar.gz');
      const tar = spawnSync('tar', ['-czf', archive, '-C', release, 'zizmor'], {
        encoding: 'utf8',
      });
      assert.equal(tar.status, 0, tar.stderr);
      const { platform } = zizmorPlatform();
      const lock = join(f.root, 'mise.lock');
      const entry = `[tools.zizmor."platforms.${platform}"]\n`;
      const [before, after] = readFileSync(lock, 'utf8').split(entry);
      assert.ok(before !== undefined && after !== undefined);
      writeFileSync(
        lock,
        `${before}${entry}${after.replace(/^checksum = "sha256:[0-9a-f]{64}"$/mu, `checksum = "sha256:${sha256(readFileSync(archive))}"`)}`
      );
      writeFileSync(
        join(f.bin, 'curl'),
        `#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = --output ] && cp "${archive}" "$2"; shift; done\n`,
        { mode: 0o755 }
      );
      const scan = (mode: string, extra: Record<string, string> = {}) => {
        rmSync(runs, { force: true });
        const result = f.scan(mode, extra);
        const audits = existsSync(runs) ? readFileSync(runs, 'utf8').trim().split('\n') : [];
        return { ...result, audits };
      };
      const config = `--config ${join(f.root, 'config/security/zizmor.yml')} ${f.root}`;

      // Pre-commit runs the installed zizmor offline even when the environment holds a token.
      const local = scan('zizmor', { GH_TOKEN: 'fixture' });
      assert.equal(local.status, 0, local.stderr);
      assert.deepEqual(local.audits, [`installed token=set args=--offline ${config}`]);

      // CI runs the downloaded release, audits every workflow even if a .gitignore entry names it,
      // fails on a file zizmor cannot parse, and talks only to github.com whatever GH_HOST says.
      const online = scan('zizmor-online', { GH_TOKEN: 'fixture', GH_HOST: 'elsewhere.example' });
      assert.equal(online.status, 0, online.stderr);
      assert.match(online.stdout, /zizmor \(online\)/u);
      assert.deepEqual(online.audits, [
        `downloaded token=set args=--collect=all --strict-collection --gh-hostname github.com ${config}`,
      ]);

      // A finding fails the scan.
      assert.notEqual(scan('zizmor-online', { GH_TOKEN: 'fixture', AUDIT_EXIT: '13' }).status, 0);

      // Without a token zizmor would quietly audit offline, so the scan refuses to start.
      for (const token of [{}, { GH_TOKEN: '' }]) {
        const refused = scan('zizmor-online', token);
        assert.notEqual(refused.status, 0);
        assert.match(refused.stderr, /zizmor-online needs GH_TOKEN/u);
        assert.deepEqual(refused.audits, []);
      }
      // zizmor's own switches would drop the online audits while still passing.
      for (const name of ['ZIZMOR_OFFLINE', 'ZIZMOR_NO_ONLINE_AUDITS']) {
        const refused = scan('zizmor-online', { GH_TOKEN: 'fixture', [name]: '1' });
        assert.notEqual(refused.status, 0, name);
        assert.match(refused.stderr, /refuses ZIZMOR_OFFLINE and ZIZMOR_NO_ONLINE_AUDITS/u);
        assert.deepEqual(refused.audits, [], name);
      }

      // An archive whose bytes are not mise.lock's checksum is never extracted or run.
      writeFileSync(archive, 'tampered');
      const tampered = scan('zizmor-online', { GH_TOKEN: 'fixture' });
      assert.notEqual(tampered.status, 0);
      assert.match(tampered.stderr, /does not match mise\.lock's checksum/u);
      assert.deepEqual(tampered.audits, []);
    } finally {
      f.cleanup();
    }
  }
);

test('the full gate scans commits beyond origin/main and fails closed when that ref is missing', () => {
  const f = fixture('georoids-unpushed-');
  try {
    const runs = join(f.scratch, 'runs');
    const git = (...args: string[]): string => {
      const result = spawnSync('git', args, { cwd: f.root, env: f.env, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    const scan = () =>
      spawnSync(
        'bash',
        ['-c', 'source gate/gate-lib.sh; ROOT="$PWD"; gate_secrets_scan_unpushed'],
        {
          cwd: f.root,
          env: f.env,
          encoding: 'utf8',
        }
      );
    git('add', '.');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', base);
    f.tool(
      'gitleaks',
      `#!/bin/sh
printf '%s\\n' "$*" >> "${runs}"
exit 0
`
    );
    const empty = scan();
    assert.equal(empty.status, 0, empty.stderr);
    assert.match(
      readFileSync(runs, 'utf8'),
      /--log-opts=--root --text --diff-merges=remerge --no-color --no-textconv refs\/remotes\/origin\/main\.\.HEAD/u
    );
    git('update-ref', '-d', 'refs/remotes/origin/main');
    const logged = readFileSync(runs, 'utf8');
    const missing = scan();
    assert.equal(missing.status, 3, missing.stderr);
    assert.match(missing.stderr, /refs\/remotes\/origin\/main/u);
    assert.equal(readFileSync(runs, 'utf8'), logged, 'a missing base must not start gitleaks');

    git('update-ref', 'refs/remotes/origin/main', base);
    const scanner = spawnSync('bash', ['-c', 'command -v gitleaks'], { encoding: 'utf8' });
    assert.equal(scanner.status, 0, 'the invoking environment must provide the mise.lock gitleaks');
    copyFileSync(scanner.stdout.trim(), join(f.scratch, 'tools/gitleaks'));
    const token = [
      'ghp',
      createHash('sha256').update('unpushed range').digest('hex').slice(0, 36),
    ].join('_');
    writeFileSync(join(f.root, 'leak.txt'), `${token}\n`);
    git('add', 'leak.txt');
    git('commit', '-qm', 'leak');
    const blocked = scan();
    assert.notEqual(blocked.status, 0, blocked.stderr);
    assert.match(blocked.stdout + blocked.stderr, /leaks found/u);
    assert.equal((blocked.stdout + blocked.stderr).includes(token), false);
  } finally {
    f.cleanup();
  }
});

test('Checkov scans the CloudFormation template and refuses a missing template', () => {
  const f = fixture('georoids-checkov-');
  try {
    const runs = join(f.scratch, 'runs');
    f.tool('uv', '#!/bin/sh\nexit 0\n');
    f.tool('uvx', `#!/bin/sh\nprintf 'uvx %s\\n' "$*" >> "${runs}"\n`);
    const missing = f.scan('checkov');
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /template\.json not found/u);
    assert.equal(existsSync(runs), false);

    mkdirSync(join(f.root, 'config/aws/static-assets'), { recursive: true });
    mkdirSync(join(f.root, 'config/security'), { recursive: true });
    copyFileSync(
      join(REPO, 'config/aws/static-assets/template.json'),
      join(f.root, 'config/aws/static-assets/template.json')
    );
    copyFileSync(
      join(REPO, 'config/security/checkov.yml'),
      join(f.root, 'config/security/checkov.yml')
    );
    const version = readFileSync(join(REPO, 'gate/gate-lib.sh'), 'utf8').match(
      /^GATE_CHECKOV_VERSION=([0-9.]+)$/mu
    )?.[1];
    assert.ok(version);
    const scanned = f.scan('checkov');
    assert.equal(scanned.status, 0, scanned.stderr);
    assert.match(scanned.stdout, /checkov \(cloudformation\)/u);
    assert.equal(
      readFileSync(runs, 'utf8').trim(),
      `uvx --from checkov==${version} checkov --config-file ${f.root}/config/security/checkov.yml --framework cloudformation -f ${f.root}/config/aws/static-assets/template.json`
    );
  } finally {
    f.cleanup();
  }
});

test('places the scanners on the approved stages', () => {
  const read = (path: string) => readFileSync(join(REPO, path), 'utf8');
  const precommit = read('.git-hooks/pre-commit');
  const prepush = read('.git-hooks/pre-push');
  const run = read('gate/run.sh');
  const lib = read('gate/gate-lib.sh');
  const scan = read('scripts/security-scan.sh');
  const ci = read('.github/workflows/ci.yml');
  const begin = lib.slice(lib.indexOf('gate_begin_commit()'), lib.indexOf('\nrun_step()'));
  const pushing = scan.slice(scan.indexOf('run_pre_push()'), scan.indexOf('\ncase '));
  assert.match(precommit, /gate_begin_commit "GeoRoids"/u);
  assert.match(begin, /gate_secrets_scan_staged/u);
  assert.match(
    lib,
    /gitleaks git --no-banner --no-color --redact --verbose --pre-commit --staged/u
  );
  assert.doesNotMatch(begin, /semgrep|osv-scanner|checkov|gate_secrets_scan_unpushed/u);
  assert.match(pushing, /gate_secrets_scan_log/u);
  assert.doesNotMatch(pushing, /semgrep|osv-scanner|checkov/u);
  assert.doesNotMatch(prepush, /semgrep|osv-scanner|checkov/u);
  assert.match(run, /run_step "gitleaks \(range\)" gate_secrets_scan_unpushed/u);
  assert.match(run, /bash scripts\/security-scan\.sh semgrep/u);
  assert.match(run, /bash scripts\/security-scan\.sh osv/u);
  assert.match(run, /bash scripts\/security-scan\.sh checkov/u);
  assert.match(lib, /gate_secrets_scan_log "refs\/remotes\/origin\/main\.\.HEAD"/u);
  assert.match(ci, /bash scripts\/security-scan\.sh semgrep/u);
  assert.match(ci, /bash scripts\/security-scan\.sh osv/u);
  assert.doesNotMatch(ci, /checkov/u);
  assert.doesNotMatch([precommit, prepush, run, lib, scan, ci].join('\n').toLowerCase(), /trivy/u);
});
