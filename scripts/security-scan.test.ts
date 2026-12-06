import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { test } from 'vitest';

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

test('pre-push scans outgoing commits for secrets without dependency scanners or probes', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'georoids-pre-push-'));
  try {
    const root = join(scratch, 'checkout');
    const bin = join(scratch, 'bin');
    const runs = join(scratch, 'runs');
    const shellRuns = join(scratch, 'shell-runs');
    for (const directory of [bin, join(root, 'gate'), join(root, 'scripts')]) {
      mkdirSync(directory, { recursive: true });
    }
    const bash = selectSupportedBash(bin, shellRuns);
    for (const relative of ['gate/gate-lib.sh', 'scripts/security-scan.sh']) {
      copyFileSync(new URL(`../${relative}`, import.meta.url), join(root, relative));
    }
    const pin = readFileSync(join(root, 'gate/gate-lib.sh'), 'utf8').match(
      /^GATE_GITLEAKS_VERSION="?([^"\n]+)"?$/mu
    )?.[1];
    assert.ok(pin);
    writeFileSync(
      join(bin, 'gitleaks'),
      `#!/bin/sh
if [ "$1" = version ] || [ "$1" = --version ]; then echo '${pin}'; exit 0; fi
printf '%s\\n' "$*" >> "$RUNS"
exit "\${SECRET_EXIT:-0}"
`,
      { mode: 0o755 }
    );
    for (const tool of ['curl', 'semgrep', 'osv-scanner', 'mise']) {
      writeFileSync(join(bin, tool), '#!/bin/sh\necho unexpected-tool >&2\nexit 99\n', {
        mode: 0o755,
      });
    }
    const env = {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: join(scratch, 'home'),
      RUNS: runs,
      ...bash.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    };
    const git = (...args: string[]): string => {
      const result = spawnSync('git', args, { cwd: root, env, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', base);
    writeFileSync(join(root, 'change.txt'), 'change\n');
    git('add', 'change.txt');
    git('commit', '-qm', 'change');
    const tip = git('rev-parse', 'HEAD');
    const zero = '0'.repeat(40);
    const push = (input: string, extra: Record<string, string> = {}) =>
      spawnSync(bash.shell, ['scripts/security-scan.sh', 'pre-push'], {
        cwd: root,
        env: { ...env, ...extra },
        input,
        encoding: 'utf8',
      });
    const ref = (local: string, remote: string): string =>
      `refs/heads/fix ${local} refs/heads/fix ${remote}\n`;
    for (const remote of [base, zero]) {
      const result = push(ref(tip, remote));
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /gitleaks/u);
      assert.match(readFileSync(shellRuns, 'utf8'), /selected-bash/u);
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
    // Exercise root history with log.showRoot=false using the actual pinned scanner, resolved
    // exactly as the hooks resolve it: PATH when it is the pinned release (CI), else mise's
    // pinned install, else setup's verified toolchain copy, which cloud sessions keep off PATH.
    const scanner = spawnSync('bash', ['-c', '. gate/gate-lib.sh && gate_gitleaks_bin'], {
      encoding: 'utf8',
    });
    assert.equal(scanner.status, 0, scanner.stderr);
    assert.ok(isAbsolute(scanner.stdout.trim()));
    copyFileSync(scanner.stdout.trim(), join(bin, 'gitleaks'));
    const token = [
      'ghp',
      createHash('sha256').update('root history fixture').digest('hex').slice(0, 36),
    ].join('_');
    writeFileSync(join(root, 'root-secret.txt'), token);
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
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('a stalled scanner download in CI fails with its URL after bounded attempts', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'georoids-scanner-download-'));
  try {
    const root = join(scratch, 'checkout');
    const bin = join(scratch, 'bin');
    const temporary = join(scratch, 'tmp');
    const calls = join(scratch, 'curl-calls');
    const shellRuns = join(scratch, 'shell-runs');
    for (const directory of [bin, temporary, join(root, 'gate'), join(root, 'scripts')]) {
      mkdirSync(directory, { recursive: true });
    }
    const bash = selectSupportedBash(bin, shellRuns);
    for (const relative of ['gate/gate-lib.sh', 'scripts/security-scan.sh']) {
      copyFileSync(new URL(`../${relative}`, import.meta.url), join(root, relative));
    }
    // curl's own exit status for an attempt that reached --max-time.
    writeFileSync(
      join(bin, 'curl'),
      '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$CALLS"\necho "curl: (28) Operation timed out" >&2\nexit 28\n',
      { mode: 0o755 }
    );
    const env = {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: join(scratch, 'home'),
      TMPDIR: temporary,
      CALLS: calls,
      ...bash.env,
      GITHUB_ACTIONS: 'true',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    };
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root, env }).status, 0);
    const result = spawnSync(bash.shell, ['scripts/security-scan.sh', 'osv'], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(
      result.stderr,
      /✗ could not download https:\/\/github\.com\/google\/osv-scanner\/releases\/download\//u
    );
    const [call, ...others] = readFileSync(calls, 'utf8').trim().split('\n');
    assert.deepEqual(others, [], 'curl owns the retries, so the script calls it once');
    for (const bound of [
      '--retry 3 ',
      '--retry-max-time 400 ',
      '--connect-timeout 10 ',
      '--max-time 120 ',
    ]) {
      assert.ok(call?.includes(bound), `the download must pass ${bound.trim()}: ${call}`);
    }
    assert.deepEqual(readdirSync(temporary), [], 'A failed download must remove its scratch');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('CI audits workflows online and never falls back to an offline audit', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'georoids-zizmor-'));
  try {
    const root = join(scratch, 'checkout');
    const bin = join(scratch, 'bin');
    const runs = join(scratch, 'runs');
    const shellRuns = join(scratch, 'shell-runs');
    for (const directory of [bin, join(root, 'gate'), join(root, 'scripts')]) {
      mkdirSync(directory, { recursive: true });
    }
    const bash = selectSupportedBash(bin, shellRuns);
    for (const relative of ['gate/gate-lib.sh', 'scripts/security-scan.sh']) {
      copyFileSync(new URL(`../${relative}`, import.meta.url), join(root, relative));
    }
    const pin = readFileSync(join(root, 'gate/gate-lib.sh'), 'utf8').match(
      /^GATE_ZIZMOR_VERSION="?([^"\n]+)"?$/mu
    )?.[1];
    assert.ok(pin);
    // Records each audit's arguments and whether it could see a token, then exits as told.
    writeFileSync(
      join(bin, 'zizmor'),
      `#!/bin/sh
if [ "$1" = --version ]; then echo 'zizmor ${pin}'; exit 0; fi
printf 'token=%s args=%s\\n' "\${GH_TOKEN:+set}" "$*" >> "$RUNS"
exit "\${AUDIT_EXIT:-0}"
`,
      { mode: 0o755 }
    );
    for (const tool of ['curl', 'mise']) {
      writeFileSync(join(bin, tool), '#!/bin/sh\necho unexpected-tool >&2\nexit 99\n', {
        mode: 0o755,
      });
    }
    const env = {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: join(scratch, 'home'),
      RUNS: runs,
      ...bash.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    };
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root, env }).status, 0);
    const scan = (mode: string, extra: Record<string, string> = {}) => {
      rmSync(runs, { force: true });
      const result = spawnSync(bash.shell, ['scripts/security-scan.sh', mode], {
        cwd: root,
        env: { ...env, ...extra },
        encoding: 'utf8',
      });
      let audits: string[] = [];
      try {
        audits = readFileSync(runs, 'utf8').trim().split('\n');
      } catch {
        audits = [];
      }
      return { ...result, audits };
    };
    const config = `--config ${join(root, 'config/security/zizmor.yml')} ${root}`;

    // Pre-commit stays offline even when the environment holds a token.
    const local = scan('zizmor', { GH_TOKEN: 'fixture' });
    assert.equal(local.status, 0, local.stderr);
    assert.deepEqual(local.audits, [`token=set args=--offline ${config}`]);

    // CI audits every workflow even if a .gitignore entry names it, fails on a file zizmor cannot
    // parse, and talks only to github.com whatever GH_HOST says.
    const online = scan('zizmor-online', { GH_TOKEN: 'fixture', GH_HOST: 'elsewhere.example' });
    assert.equal(online.status, 0, online.stderr);
    assert.match(online.stdout, /zizmor \(online\)/u);
    assert.deepEqual(online.audits, [
      `token=set args=--collect=all --strict-collection --gh-hostname github.com ${config}`,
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
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
