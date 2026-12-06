#!/usr/bin/env python3
"""Exercise this repository's hook trust with real Git and an isolated home."""
import importlib.util
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parent.parent
BUNDLE = ('config/agents/repository.json', 'gate/gate-lib.sh', 'gate/hooks/pre-commit',
          'gate/hooks/pre-push', '.git-hooks/pre-push',
          'scripts/repo-hooks.py', 'scripts/repo-python.sh', 'scripts/setup-agent-environment.sh')


def distinct_executables(name):
    """PATH entries for name, one path per resolved file, in PATH order.

    /bin and /usr/bin are often the same file. A later directory that resolves
    to a file already seen is not another program.
    """
    found = []
    seen = set()
    for directory in os.environ.get('PATH', '').split(os.pathsep):
        if not directory:
            continue
        candidate = Path(directory) / name
        try:
            if not candidate.is_file() or not os.access(candidate, os.X_OK):
                continue
            identity = candidate.resolve(strict=True)
        except OSError:
            continue
        if identity in seen:
            continue
        seen.add(identity)
        found.append(candidate)
    return found


def delegates_to_later_path_entry(candidate):
    """True when candidate does nothing but exec a later PATH entry of its own name.

    With PATH reduced to the candidate's directory, that lookup finds only itself.
    A stand-in then exits 127 (or waits, trying to re-exec itself). A real tool
    runs: rm reports a missing operand, bash reads EOF, mktemp uses TMPDIR.
    The probe passes no operands, so it cannot delete a fixture path.
    """
    with tempfile.TemporaryDirectory(prefix='fixture-tool-probe-') as scratch:
        env = os.environ.copy()
        env['PATH'] = str(candidate.parent)
        env['TMPDIR'] = scratch
        try:
            result = subprocess.run(
                [str(candidate)], env=env, stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=2, check=False)
        except (OSError, subprocess.TimeoutExpired):
            return True
    return result.returncode == 127


def real_executable(name):
    """The first PATH executable for name that still works as the only one on PATH.

    Fixture bins symlink every tool a script will call, then become that script's
    whole PATH. Linking a stand-in that execs "the next name on PATH" leaves the
    stand-in with nothing to exec. Keep search order, so a newer bash earlier on
    PATH is still chosen when it is a real bash; only the delegating stand-in is skipped.
    """
    candidates = distinct_executables(name)
    if not candidates:
        raise FileNotFoundError(f'{name}: no executable on PATH')
    for candidate in candidates[:-1]:
        if not delegates_to_later_path_entry(candidate):
            return str(candidate)
    return str(candidates[-1])


def link_real_executable(directory, name):
    (Path(directory) / name).symlink_to(real_executable(name))


def write_executable(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    path.chmod(0o755)


class HookTrust(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name).resolve()
        self.root = self.scratch / 'repo'
        self.home = self.scratch / 'home'
        self.root.mkdir()
        self.home.mkdir()
        config = self.home / 'fixture.gitconfig'
        config.write_text('[maintenance]\n    auto = false\n')
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(('GIT_', 'PYTHON'))}
        self.env.update(HOME=str(self.home), GIT_CONFIG_GLOBAL=str(config), GIT_CONFIG_NOSYSTEM='1',
                        GIT_AUTHOR_NAME='fixture', GIT_AUTHOR_EMAIL='fixture@example.invalid',
                        GIT_COMMITTER_NAME='fixture', GIT_COMMITTER_EMAIL='fixture@example.invalid')
        self.git('init', '-q', '-b', 'main')
        for name in BUNDLE:
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(SOURCE / name, target)
        slug = json.loads((self.root / 'config/agents/repository.json').read_text())['repo']
        self.git('remote', 'add', 'origin', 'https://github.com/' + slug + '.git')
        (self.root / '.git-hooks').mkdir(exist_ok=True)
        floor = (SOURCE / '.git-hooks/pre-commit').read_text().splitlines()[1]
        hook = self.root / '.git-hooks/pre-commit'
        hook.write_text('#!/usr/bin/env bash\n' + floor + '''
set -euo pipefail
owner="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
source "$owner/gate/gate-lib.sh"
gate_enter_committing_tree "${BASH_SOURCE[0]}"
printf 'fixture-root=%s\\n' "$ROOT"
gate_gitleaks_bin() { printf '%s\\n' "$ROOT/tools/fixture-gitleaks"; }
gate_secrets_scan_staged
''')
        hook.chmod(0o755)
        tools = self.root / 'tools'
        tools.mkdir()
        scanner = tools / 'fixture-gitleaks'
        scanner.write_text('''#!/usr/bin/env bash
if git diff --cached --text | grep -q REPO_FIXTURE_SECRET; then
  echo fixture-secret-found >&2
  exit 1
fi
''')
        scanner.chmod(0o755)
        (self.root / 'content.txt').write_text('safe baseline\n')
        self.git('add', '-A')
        self.git('commit', '-qm', 'fixture baseline')
        self.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
        self.tool('install', check=True)
        self.hooks = Path(self.git('config', '--get', 'core.hooksPath').stdout.strip())
        self.installed = self.hooks.parent / 'scripts/repo-hooks.py'

    def test_dispatcher_registers_only_pre_commit_and_pre_push(self):
        self.assertEqual(sorted(path.name for path in self.hooks.iterdir()), ['pre-commit', 'pre-push'])
        self.assertEqual((self.hooks / 'pre-push').read_bytes(), (self.root / 'gate/hooks/pre-push').read_bytes())
        self.assertNotEqual((self.hooks / 'pre-push').read_bytes(), (self.root / '.git-hooks/pre-push').read_bytes())

    def test_cursor_wrapper_forwards_only_to_the_installed_dispatcher(self):
        wrapper = self.scratch / 'cursor-wrapper'
        wrapper.mkdir()
        (wrapper / '.cursor-original-hooks-path').write_text(str(self.hooks) + '\n')
        self.git('config', '--local', 'core.hooksPath', str(wrapper))
        result = self.dispatch()
        self.assertEqual(result.returncode, 0, result.stderr)
        (wrapper / '.cursor-original-hooks-path').write_text(str(self.scratch / 'missing-hooks') + '\n')
        result = self.dispatch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('hooksPath', result.stderr)

    def git(self, *args, root=None, check=True):
        return subprocess.run(['git', '-C', str(root or self.root), *args], env=self.env,
                              text=True, capture_output=True, check=check)

    def tool(self, command, *args, installed=False, check=False):
        path = self.installed if installed else self.root / 'scripts/repo-hooks.py'
        return subprocess.run([sys.executable, '-I', str(path), command, '--root', str(self.root), *args],
                              cwd=self.root, env=self.env, text=True, capture_output=True, check=check)

    def dispatch(self, root=None):
        return subprocess.run([str(self.hooks / 'pre-commit')], cwd=root or self.root,
                              env=self.env, text=True, capture_output=True)

    def test_fresh_home_and_linked_worktree_run_the_committing_tree(self):
        self.assertFalse((self.home / 'code/dotagents').exists())
        result = self.dispatch()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('fixture-root=' + str(self.root), result.stdout)
        linked = self.scratch / 'linked'
        self.git('worktree', 'add', '-qb', 'linked', str(linked))
        result = self.dispatch(linked)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('fixture-root=' + str(linked), result.stdout)

    def test_unreviewed_library_is_not_executed_or_installed(self):
        lib = self.root / 'gate/gate-lib.sh'
        marker = self.scratch / 'untrusted-executed'
        lib.write_text('touch "' + str(marker) + '"\n' + lib.read_text())
        before = self.git('config', '--get', 'core.hooksPath').stdout
        self.assertNotEqual(self.dispatch().returncode, 0)
        self.assertNotEqual(self.tool('install', installed=True).returncode, 0)
        self.assertFalse(marker.exists())
        self.assertEqual(before, self.git('config', '--get', 'core.hooksPath').stdout)

    def test_exact_bundle_approval_can_be_revoked(self):
        hook = self.root / '.git-hooks/pre-commit'
        hook.write_text(hook.read_text() + '\necho reviewed-change\n')
        digest = self.tool('digest', installed=True, check=True).stdout.strip()
        self.tool('approve', '--digest', digest, installed=True, check=True)
        self.assertEqual(self.dispatch().returncode, 0)
        self.git('config', '--local', '--unset-all', 'repo.trustedGateBundle')
        self.assertNotEqual(self.dispatch().returncode, 0)

    def test_origin_and_symlink_changes_refuse_valid_bundle(self):
        self.assertEqual(self.dispatch().returncode, 0)
        self.git('remote', 'set-url', 'origin', 'https://github.com/foreign/fixture.git')
        self.assertNotEqual(self.dispatch().returncode, 0)
        slug = json.loads((self.root / 'config/agents/repository.json').read_text())['repo']
        self.git('remote', 'set-url', 'origin', 'https://github.com/' + slug + '.git')
        self.assertEqual(self.dispatch().returncode, 0)
        hook = self.root / '.git-hooks/pre-commit'
        outside = self.scratch / 'outside-hook'
        outside.write_bytes(hook.read_bytes())
        outside.chmod(0o755)
        hook.unlink()
        hook.symlink_to(outside)
        self.assertNotEqual(self.dispatch().returncode, 0)

    def test_actual_commits_scan_both_temporary_index_forms(self):
        for options in [('-a',), ('--', 'content.txt')]:
            with self.subTest(options=options):
                (self.root / 'content.txt').write_text('REPO_FIXTURE_SECRET\n')
                result = self.git('commit', '-m', 'must refuse', *options, check=False)
                self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertIn('fixture-secret-found', result.stderr)
                (self.root / 'content.txt').write_text('safe updated ' + str(options) + '\n')
                result = self.git('commit', '-m', 'safe commit', *options, check=False)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


    def legacy_upgrade_fixture(self):
        """Install the frozen real pre-migration helper, then prepare a new candidate."""
        candidate = (self.root / 'scripts/repo-hooks.py').read_bytes()
        marker = self.root / 'config/agents/repository.json'
        original_marker = marker.read_bytes()
        slug = json.loads(original_marker)['repo']
        legacy = self.root / '.repo-independent.json'
        # The frozen helper's allowlist has no pre-push entry. Write that manifest
        # explicitly; renaming today's manifest would fail its equality check.
        legacy_files = {
            '.git-hooks/pre-commit': 493,
            'gate/gate-lib.sh': 420,
            'gate/hooks/pre-commit': 493,
            'scripts/repo-hooks.py': 493,
            'scripts/repo-python.sh': 493,
            'scripts/setup-agent-environment.sh': 493,
        }
        marker.unlink()
        legacy.write_text(json.dumps({'version': 1, 'repo': slug, 'files': legacy_files}) + '\n')
        (self.root / 'scripts/repo-hooks.py').write_bytes((SOURCE / 'scripts/fixtures/repo-hooks-legacy.py').read_bytes())
        self.git('add', '-A')
        self.git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'reviewed old format')
        self.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
        self.tool('install', check=True)
        self.hooks = Path(self.git('config', '--get', 'core.hooksPath').stdout.strip())
        self.installed = self.hooks.parent / 'scripts/repo-hooks.py'
        legacy.unlink()
        marker.write_bytes(original_marker)
        (self.root / 'scripts/repo-hooks.py').write_bytes(candidate)
        return self.tool('digest', check=True).stdout.strip()

    def test_actual_legacy_installation_upgrades_by_exact_reviewed_approval(self):
        digest = self.legacy_upgrade_fixture()
        self.assertNotEqual(self.tool('approve', '--digest', digest).returncode, 0)
        self.assertNotEqual(self.tool('install').returncode, 0)
        self.assertNotEqual(self.tool('approve-upgrade', '--digest', '0' * 64).returncode, 0)
        self.tool('approve-upgrade', '--digest', digest, check=True)
        self.tool('approve-upgrade', '--digest', digest, check=True)
        values = self.git('config', '--get-all', 'repo.trustedGateBundle').stdout.splitlines()
        self.assertEqual(values.count(digest), 1)
        self.tool('install', check=True)
        self.tool('verify', check=True)
        self.tool('approve-upgrade', '--digest', digest, check=True)
        self.hooks = Path(self.git('config', '--get', 'core.hooksPath').stdout.strip())
        self.assertEqual(self.dispatch().returncode, 0)

    def test_upgrade_reauthorizes_old_snapshot_and_preserves_failed_approval(self):
        digest = self.legacy_upgrade_fixture()
        self.git('update-ref', '-d', 'refs/remotes/origin/main')
        result = self.tool('approve-upgrade', '--digest', digest)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Legacy installed bundle is not', result.stderr)
        self.assertNotEqual(self.git('config', '--get-all', 'repo.trustedGateBundle', check=False).returncode, 0)
        old_digest = self.hooks.parent.name
        self.git('config', '--local', '--add', 'repo.trustedGateBundle', old_digest)
        self.tool('approve-upgrade', '--digest', digest, check=True)
        self.tool('install', check=True)

    def test_upgrade_refuses_snapshot_metadata_dispatcher_and_bundle_tamper(self):
        digest = self.legacy_upgrade_fixture()
        version = self.hooks.parent
        for rel in ('installation.json', 'hooks/pre-commit', 'gate/gate-lib.sh'):
            with self.subTest(path=rel):
                path = version / rel
                original = path.read_bytes()
                path.write_bytes(original + b'\n# tamper\n')
                self.assertNotEqual(self.tool('approve-upgrade', '--digest', digest).returncode, 0)
                path.write_bytes(original)
        self.git('remote', 'set-url', 'origin', 'https://github.com/other/fixture.git')
        self.assertNotEqual(self.tool('approve-upgrade', '--digest', digest).returncode, 0)

    def test_legacy_upgrade_refuses_unsafe_modes_without_changing_trust(self):
        digest = self.legacy_upgrade_fixture()
        version = self.hooks.parent
        self.git('config', '--local', '--add', 'repo.trustedGateBundle', version.name)
        config = self.root / '.git/config'
        before_config = config.read_bytes()
        before_approvals = self.git('config', '--get-all', 'repo.trustedGateBundle').stdout
        before_hooks = self.git('config', '--get', 'core.hooksPath').stdout
        cases = (('.repo-independent.json', 0o755),
                 ('installation.json', 0o666),
                 ('hooks/pre-commit', 0o744))
        for rel, unsafe_mode in cases:
            with self.subTest(path=rel, mode=oct(unsafe_mode)):
                path = version / rel
                original_mode = stat.S_IMODE(path.stat().st_mode)
                original_bytes = path.read_bytes()
                try:
                    path.chmod(unsafe_mode)
                    result = self.tool('approve-upgrade', '--digest', digest)
                    self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
                    self.assertEqual(config.read_bytes(), before_config)
                    self.assertEqual(self.git('config', '--get-all', 'repo.trustedGateBundle').stdout,
                                     before_approvals)
                    self.assertEqual(self.git('config', '--get', 'core.hooksPath').stdout, before_hooks)
                    self.assertEqual(path.read_bytes(), original_bytes)
                finally:
                    path.chmod(original_mode)
        # Each independent mode mutation is restored; the valid snapshot still upgrades.
        self.tool('approve-upgrade', '--digest', digest, check=True)
        self.tool('install', check=True)
        self.tool('verify', check=True)

    def test_existing_destination_with_extra_hook_is_refused_before_reconfiguration(self):
        digest = self.legacy_upgrade_fixture()
        self.tool('approve-upgrade', '--digest', digest, check=True)
        before = self.git('config', '--get', 'core.hooksPath').stdout
        spec = importlib.util.spec_from_file_location('candidate_hooks', self.root / 'scripts/repo-hooks.py')
        candidate = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(candidate)
        _, common, slug = candidate.context(self.root)
        actual_digest, payload = candidate.bundle(self.root, slug)
        self.assertEqual(actual_digest, digest)
        destination = candidate.snapshot(common / 'repo-hooks/versions', digest, payload, slug)
        extra = destination / 'hooks/post-checkout'
        extra.write_text('#!/bin/sh\ntouch "' + str(self.root / 'unreviewed-hook-ran') + '"\n')
        extra.chmod(0o755)
        result = self.tool('install')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Unexpected hook', result.stderr)
        self.assertEqual(self.git('config', '--get', 'core.hooksPath').stdout, before)
        self.git('checkout', '-q', '--detach', 'HEAD')
        self.assertFalse((self.root / 'unreviewed-hook-ran').exists())

    def test_current_layout_refuses_old_missing_and_symlinked_manifest_owners(self):
        marker = self.root / 'config/agents/repository.json'
        original = marker.read_bytes()
        marker.unlink()
        result = self.tool('digest')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Missing config/agents/repository.json', result.stderr)
        marker.write_bytes(original)
        retired = self.root / '.repo-independent.json'
        retired.symlink_to('missing')
        self.assertNotEqual(self.tool('digest').returncode, 0)
        retired.unlink()
        marker.unlink(); marker.symlink_to(self.root / 'outside-manifest')
        self.assertNotEqual(self.tool('digest').returncode, 0)

    def test_protected_new_source_installs_over_old_snapshot_without_approval(self):
        self.legacy_upgrade_fixture()
        self.git('add', '-A')
        self.git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'reviewed new format')
        self.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
        self.tool('install', check=True)
        self.tool('verify', check=True)
        self.assertNotEqual(self.git('config', '--get-all', 'repo.trustedGateBundle', check=False).returncode, 0)

    def test_install_metadata_is_private_under_each_supported_umask(self):
        hook = self.root / '.git-hooks/pre-commit'
        for mask in (0o000, 0o022, 0o077):
            with self.subTest(umask=oct(mask)):
                hook.write_text(hook.read_text() + '\n# fresh snapshot for umask ' + oct(mask) + '\n')
                digest = self.tool('digest', check=True).stdout.strip()
                self.git('config', '--local', '--add', 'repo.trustedGateBundle', digest)
                for _ in range(2):
                    result = subprocess.run([sys.executable, '-I', str(self.root / 'scripts/repo-hooks.py'),
                                             'install', '--root', str(self.root)], cwd=self.root,
                                            env=self.env, capture_output=True, text=True, umask=mask)
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                    self.tool('verify', check=True)
                configured = subprocess.check_output(['git', '-C', str(self.root), 'config', '--local',
                                                      '--get', 'core.hooksPath'], env=self.env, text=True).strip()
                metadata = Path(configured).parent / 'installation.json'
                self.assertEqual(stat.S_IMODE(metadata.stat().st_mode), 0o600)

    def test_install_rejects_invalid_fresh_snapshot_before_registration(self):
        spec = importlib.util.spec_from_file_location('fixture_current_hooks', self.root / 'scripts/repo-hooks.py')
        current = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(current)
        root, common, slug = current.context(self.root)
        original_snapshot = current.snapshot
        hook = self.root / '.git-hooks/pre-commit'
        for failure in ('unsafe-mode', 'malformed-json'):
            with self.subTest(failure=failure):
                hook.write_text(hook.read_text() + '\n# new snapshot failure ' + failure + '\n')
                digest, payload = current.bundle(root, slug)
                self.git('config', '--local', '--add', 'repo.trustedGateBundle', digest)
                config = common / 'config'
                before = config.read_bytes()

                def corrupt_publication(parent, selected_digest, selected_payload, selected_slug):
                    version = original_snapshot(parent, selected_digest, selected_payload, selected_slug)
                    metadata = version / 'installation.json'
                    if failure == 'unsafe-mode':
                        metadata.chmod(0o666)
                    else:
                        metadata.write_text('{invalid-json')
                    return version

                with patch.object(current, 'snapshot', side_effect=corrupt_publication):
                    with self.assertRaises(ValueError):
                        current.install(root, common, slug, digest, payload)
                self.assertEqual(config.read_bytes(), before)

    def test_pre_push_forwards_the_remote_and_the_ref_list(self):
        hook = self.root / '.git-hooks/pre-push'
        hook.write_text('#!/usr/bin/env bash\nprintf "push-args=%s\\n" "$*"\ncat\n')
        hook.chmod(0o755)
        digest = self.tool('digest', check=True).stdout.strip()
        self.tool('approve', '--digest', digest, check=True)
        self.tool('install', check=True)
        self.hooks = Path(self.git('config', '--get', 'core.hooksPath').stdout.strip())
        result = subprocess.run(
            [str(self.hooks / 'pre-push'), 'origin', 'https://example.invalid/geo.git'],
            input='refs/heads/topic aaaa refs/heads/topic bbbb\n',
            cwd=self.root, env=self.env, text=True, capture_output=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('push-args=origin https://example.invalid/geo.git', result.stdout)
        self.assertIn('refs/heads/topic aaaa refs/heads/topic bbbb', result.stdout)




class PublicMiseBootstrap(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name).resolve()
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        (self.root / 'scripts').mkdir()
        shutil.copy2(SOURCE / 'scripts/repo-python.sh', self.root / 'scripts/repo-python.sh')
        for name in ('bash', 'chmod', 'cp', 'dirname', 'install', 'mkdir', 'mktemp', 'mv', 'rm'):
            link_real_executable(self.bin, name)
        (self.bin / 'python3').symlink_to(sys.executable)
        self.staging = self.root / '.cache/georoids-setup'
        self.executions = self.root / 'executed'
        self.downloads = self.root / 'downloads'
        self.payload = self.root / 'downloaded-payload'
        self.payload.write_text('#!/usr/bin/env bash\nprintf "verified-run\\n" >> "$BOOTSTRAP_EXECUTIONS"\nprintf "mise fixture\\n"\n')
        self.script(self.bin / 'uname', '#!/usr/bin/env bash\nif [[ "$1" == -s ]]; then echo "${FIXTURE_SYSTEM:-Linux}"; else echo "${FIXTURE_ARCH:-x86_64}"; fi\n')
        self.script(self.bin / 'curl', '''#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$BOOTSTRAP_DOWNLOADS"
[[ "${FIXTURE_DOWNLOAD_FAIL:-0}" != 1 ]] || exit 7
while [[ "$1" != -o ]]; do shift; done
cp "$BOOTSTRAP_PAYLOAD" "$2"
''')
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(('GIT_', 'PYTHON'))}
        self.env.update(HOME=str(self.root), PATH=str(self.bin),
                        BOOTSTRAP_EXECUTIONS=str(self.executions), BOOTSTRAP_DOWNLOADS=str(self.downloads),
                        BOOTSTRAP_PAYLOAD=str(self.payload))

    @staticmethod
    def script(path, text):
        path.write_text(text)
        path.chmod(0o755)

    def provision(self, *, checksum=None, extra=None):
        import hashlib
        text = (SOURCE / 'scripts/setup-agent-environment.sh').read_text()
        # Setup's own lines from mise_destination through mise_install, with this fixture's bin as
        # the destination; HOME is the fixture root, so the staged download stays inside it.
        self.assertEqual(text.count("\nmise_destination='/usr/local/bin/mise'\n"), 1)
        start = text.index("\nmise_destination='/usr/local/bin/mise'\n")
        variables = text[start:text.index('\n', text.index('\nmise_install=(', start) + 1)]
        self.assertEqual(variables.count('\n'), 3, variables)
        variables = variables.replace("'/usr/local/bin/mise'", "'" + str(self.bin / 'mise') + "'")
        start = text.index('install_public_mise() (')
        body = text[start:text.index('\n)\n', start) + 3]
        # The function installs with setup's command line and root prefix.
        body = f'{variables}\nas_root=()\n{body}'
        digest = checksum or hashlib.sha256(self.payload.read_bytes()).hexdigest()
        for pinned in ('e79ae57945034903aee8aa2ea66b4c7ca9cd4f4edd5a8a78a589cbae6d0f428a',
                       'f344c6961190ed2f68e595ed7cb4f03c36c17812bd608886bec799a3082180ff'):
            self.assertEqual(body.count(pinned), 1)
            body = body.replace(pinned, digest)
        command = 'set -euo pipefail\nroot="$1"\n' + body + '\ninstall_public_mise\n'
        return subprocess.run([str(self.bin / 'bash'), '-c', command, 'fixture', str(self.root)],
                              cwd=self.root, env={**self.env, **(extra or {})},
                              text=True, capture_output=True)

    def test_verified_download_installs_once_without_global_config(self):
        result = self.provision()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.bin / 'mise').read_bytes(), self.payload.read_bytes())
        self.assertEqual(stat.S_IMODE((self.bin / 'mise').stat().st_mode), 0o755)
        self.assertTrue(self.executions.exists())
        # Neither the staged download nor its scratch directory outlives the install.
        self.assertEqual(list(self.staging.iterdir()), [])
        result = self.provision()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(self.downloads.read_text().splitlines()), 1)
        self.assertFalse((self.root / '.config/mise/config.toml').exists())

    def test_bad_checksum_never_executes_or_installs_download(self):
        result = self.provision(checksum='0' * 64)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('checksum', result.stderr)
        self.assertFalse(self.executions.exists())
        self.assertFalse((self.bin / 'mise').exists())
        # The unverified download never reaches the staged path, and its scratch directory is gone.
        self.assertEqual(list(self.staging.iterdir()), [])

    def test_failed_download_does_not_install(self):
        result = self.provision(extra={'FIXTURE_DOWNLOAD_FAIL': '1'})
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.executions.exists())
        self.assertFalse((self.bin / 'mise').exists())
        self.assertEqual(list(self.staging.iterdir()), [])

    def test_unrunnable_verified_binary_is_not_installed(self):
        self.payload.write_text('#!/usr/bin/env bash\nexit 19\n')
        result = self.provision()
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.bin / 'mise').exists())

    def test_arm64_uses_its_pinned_release_asset(self):
        result = self.provision(extra={'FIXTURE_ARCH': 'aarch64'})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('mise-v2026.9.12-linux-arm64', self.downloads.read_text())

    def test_unsupported_host_refuses_without_downloading(self):
        result = self.provision(extra={'FIXTURE_SYSTEM': 'Darwin'})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Install mise', result.stderr)
        self.assertFalse(self.downloads.exists())
        self.assertFalse((self.bin / 'mise').exists())

    def test_existing_nonexecutable_destination_is_preserved(self):
        destination = self.bin / 'mise'
        destination.write_text('existing useful content\n')
        destination.chmod(0o600)
        result = self.provision()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(destination.read_text(), 'existing useful content\n')
        self.assertFalse(self.downloads.exists())


class SessionBootstrap(unittest.TestCase):
    """Run the complete setup script with isolated install/provisioning boundaries.

    mise answers only setup's install-time calls (trust, install --locked, bin-paths and the
    --version check of an existing mise); anything else exits 99, as a runtime mise call must never
    happen. Setup records the install directories mise names and runs every tool from them."""
    NODE = '24.16.0'
    UV = '0.12.22'

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name).resolve()
        scripts = self.root / 'scripts'
        scripts.mkdir()
        for name in ('setup-agent-environment.sh', 'repo-python.sh'):
            shutil.copy2(SOURCE / 'scripts' / name, scripts / name)
        (self.root / 'gate').mkdir()
        shutil.copy2(SOURCE / 'gate/gate-lib.sh', self.root / 'gate/gate-lib.sh')
        (self.root / '.git').mkdir()
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        # apt-get and sudo are stand-ins here, never the host's: a macOS or non-Debian host has neither.
        host_executable = real_executable

        def no_privileged_host_tools(name):
            if name in ('apt-get', 'sudo'):
                raise FileNotFoundError(f'{name}: setup fixtures stand in for it rather than use the host')
            return host_executable(name)
        self.enterContext(patch.dict(globals(), real_executable=no_privileged_host_tools))
        for name in ('bash', 'dirname', 'touch', 'rm', 'mkdir', 'mktemp', 'mv', 'cat', 'env', 'awk', 'grep'):
            link_real_executable(self.bin, name)
        (self.bin / 'python3').symlink_to(sys.executable)
        self.log = self.root / 'commands.jsonl'
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith(('GIT_', 'PYTHON', 'MISE_', 'npm_', 'NPM_', 'CLAUDE_', 'XDG_'))}
        # Setup's downloads and other temporary files stay inside this fixture's directory.
        (self.root / 'tmp').mkdir()
        self.env.update(HOME=str(self.root), PATH=str(self.bin), SETUP_LOG=str(self.log), TMPDIR=str(self.root / 'tmp'),
                        FIXTURE_GIT_COMMON=str(self.root / '.git'))
        for name, value in {'.mise.toml': self.mise_toml(('node', 'uv')), 'mise.lock': self.mise_lock(),
                            '.nvmrc': self.NODE + '\n', '.npmrc': 'yes=false\n',
                            'package.json': '{"name":"fixture","version":"1.0.0"}\n',
                            'package-lock.json': '{"lockfileVersion":3}\n'}.items():
            (self.root / name).write_text(value)
        self.write_script(scripts / 'repo-hooks.py', '''import os, sys
with open(os.environ['SETUP_LOG'], 'a') as log:
    log.write(__import__('json').dumps(['hooks', *sys.argv[1:]]) + '\\n')
if sys.argv[1] == 'verify' and os.environ.get('HOOK_VERIFY_ERROR'):
    sys.exit('repo-hooks: ' + os.environ['HOOK_VERIFY_ERROR'])
sys.exit(int(os.environ.get('HOOK_FAILURE', '0')))
''')
        self.write_script(self.bin / 'uname', '#!/usr/bin/env bash\nif [[ "$1" == -m ]]; then echo x86_64; else echo Linux; fi\n')
        self.write_script(self.bin / 'pkg-config', '#!/usr/bin/env bash\nexit 0\n')
        self.write_script(self.bin / 'mise', '''#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ['SETUP_LOG'], 'a') as log:
    log.write(json.dumps(['mise', *args]) + '\\n')
if args == ['--version']:
    print('2026.9.12 linux-x64')
elif args[:1] == ['trust'] or args == ['install', '--locked']:
    pass
elif args[:1] == ['bin-paths'] and len(args) == 2:
    print(json.loads(os.environ['FIXTURE_BIN_PATHS'])[args[1]])
else:
    sys.exit(99)
''')
        # gate-lib finds the pinned-tools record under the common Git directory; nothing else in
        # setup's fixture asks git anything but the stale-bundle refresh, so only that is logged.
        self.write_script(self.bin / 'git', '''#!/usr/bin/env python3
import json, os, sys
if 'rev-parse' in sys.argv and sys.argv[-1] == '--git-common-dir':
    print(os.environ['FIXTURE_GIT_COMMON'])
    sys.exit(0)
with open(os.environ['SETUP_LOG'], 'a') as log:
    log.write(json.dumps(['git', *sys.argv[1:]]) + '\\n')
    if sys.argv[1:3] != ['config', '--get']:
        log.write(json.dumps(['git-env', os.environ.get('GIT_TERMINAL_PROMPT'), os.environ.get('GIT_SSH_COMMAND')]) + '\\n')
if sys.argv[1:3] == ['config', '--get']:
    configured = os.environ.get('FIXTURE_SSH_CONFIG')
    print(configured or '', end='')
    sys.exit(0 if configured else 1)
sys.exit(int(os.environ.get('GIT_FAILURE', '0')))
''')
        # mise installs node, with its npm, in one installation prefix, and uv in its own directory.
        self.node = self.root / 'node-install'
        (self.node / 'include/node').mkdir(parents=True)
        (self.node / 'lib/node_modules/npm').mkdir(parents=True)
        (self.node / 'bin').mkdir()
        self.write_script(self.node / 'bin/node', f'#!/usr/bin/env bash\n[[ "$1" != --version ]] || echo v{self.NODE}\n')
        self.write_node_version(24, 16, 0)
        (self.node / 'lib/node_modules/npm/package.json').write_text('{"version":"11.12.0"}\n')
        self.uv = self.root / 'uv-install'
        self.write_script(self.uv / 'uv', f'#!/usr/bin/env bash\necho "uv {self.UV} (fixture)"\n')
        self.write_script(self.uv / 'uvx', '#!/usr/bin/env bash\nexit 0\n')
        self.bin_paths = {'node': self.node / 'bin', 'uv': self.uv}
        self.env['FIXTURE_BIN_PATHS'] = json.dumps({tool: str(path) for tool, path in self.bin_paths.items()})
        self.write_script(self.node / 'bin/npm', self.NPM)

    NPM = '''#!/usr/bin/env python3
import json, os, pathlib, sys
with open(os.environ['SETUP_LOG'], 'a') as log:
    log.write(json.dumps(['npm', *sys.argv[1:]]) + '\\n')
if sys.argv[1] == '--version':
    print('11.12.0')
elif sys.argv[1] == 'ci':
    if os.environ.get('INSTALL_FAILURE'):
        sys.exit(23)
    packages = {}
    for name in ('node_modules/fixture', 'node_modules/fixture/node_modules/transitive'):
        path = pathlib.Path(name)
        path.mkdir(parents=True, exist_ok=True)
        (path / 'package.json').write_text('{"version":"1.0.0"}\\n')
        packages[name] = {'version': '1.0.0'}
    pathlib.Path('node_modules/.package-lock.json').write_text(json.dumps({'packages': packages}))
elif sys.argv[1] == 'ls':
    sys.exit(int(os.environ.get('TREE_FAILURE', '0')))
else:
    sys.exit('Unexpected npm operation')
'''

    def mise_toml(self, tools):
        versions = {'node': self.NODE, 'uv': self.UV}
        return '[tools]\n' + ''.join(f'{tool} = "{versions[tool]}"\n' for tool in tools)

    def mise_lock(self):
        return '\n'.join(f'[[tools.{tool}]]\nversion = "{version}"\nbackend = "core:{tool}"\n\n'
                         f'[tools.{tool}."platforms.linux-x64"]\nurl = "https://example.invalid/{tool}"\n'
                         for tool, version in (('node', self.NODE), ('uv', self.UV)))

    @staticmethod
    def write_script(path, text):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        path.chmod(0o755)

    def write_node_version(self, major, minor, patch):
        (self.node / 'include/node/node_version.h').write_text(
            f'#define NODE_MAJOR_VERSION {major}\n#define NODE_MINOR_VERSION {minor}\n'
            f'#define NODE_PATCH_VERSION {patch}\n#define NODE_MODULE_VERSION NODE_EMBEDDER_MODULE_VERSION\n'
            '#define NODE_MODULE_VERSION 137\n')

    def setup(self, *args, extra=None):
        return subprocess.run([str(self.bin / 'bash'), 'scripts/setup-agent-environment.sh', *args],
                              cwd=self.root, env={**self.env, **(extra or {})}, text=True, capture_output=True)

    def assert_ready(self, result):
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def commands(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()]

    def mise_calls(self):
        """What setup asked mise, apart from the version check of an existing mise."""
        return [c[1:] for c in self.commands() if c[0] == 'mise' and c[1:] != ['--version']]

    def tree(self):
        return {str(p.relative_to(self.root)): (p.read_bytes(), p.stat().st_mtime_ns)
                for p in (self.root / 'node_modules').rglob('*') if p.is_file()}

    def record(self):
        """The pinned-tools record path for the fixture's current .mise.toml and mise.lock."""
        digest = hashlib.sha256((self.root / '.mise.toml').read_bytes() + (self.root / 'mise.lock').read_bytes()).hexdigest()
        return self.root / '.git/pinned-tools' / digest

    def pinned_path(self):
        return f'{self.node / "bin"}:{self.uv}'

    def session_line(self):
        prefix = self.pinned_path()
        return f'case ":$PATH:" in *":{prefix}:"*) ;; *) export PATH="{prefix}:$PATH" ;; esac\n'

    def gate(self, *tools):
        """The gate's own check (gate_use_pinned_tools) of tools against the fixture's record."""
        return subprocess.run([str(self.bin / 'bash'), '-c', 'source gate/gate-lib.sh && gate_use_pinned_tools "$@"',
                               'gate', *tools], cwd=self.root, env=self.env, text=True, capture_output=True)

    def test_fresh_hook_installs_and_unchanged_resume_preserves_dependencies(self):
        (self.root / '.env').write_text('fixture setting\n')
        self.assert_ready(self.setup('--session-hook'))
        receipt = self.root / 'node_modules/.georoids-setup.json'
        self.assertTrue(receipt.is_file())
        tree_check = ['npm', 'ls', '--all', '--include=dev', '--include=optional', '--include=peer']
        self.assertIn(tree_check, self.commands())
        self.assertEqual(json.loads(receipt.read_text())['runtime'], json.dumps(
            ['v24.16.0', '137', platform.system().lower(),
             {'x86_64': 'x64', 'aarch64': 'arm64', 'arm64': 'arm64'}[platform.machine()]], separators=(',', ':')))
        self.assertEqual(json.loads(receipt.read_text())['npm'], '11.12.0')
        before = self.tree()
        self.log.write_text('')
        self.assert_ready(self.setup('--session-hook'))
        self.assertEqual(self.tree(), before)
        self.assertEqual((self.root / '.env').read_text(), 'fixture setting\n')
        # A warm resume compares the receipt and the record without starting npm, the tree check or mise.
        self.assertEqual([c for c in self.commands() if c[0] in ('npm', 'mise')], [])
        # A current installed bundle never touches the network.
        self.assertNotIn('git', [c[0] for c in self.commands()])
        self.assertEqual(self.commands()[0][0:2], ['hooks', 'verify'])

    def test_fresh_setup_runs_mise_only_to_install_and_prints_one_path_line(self):
        for run in range(2):
            with self.subTest(run=run):
                self.log.write_text('')
                result = self.setup()
                self.assert_ready(result)
                self.assertEqual(self.mise_calls(), [['trust', str(self.root / '.mise.toml')], ['install', '--locked'],
                                                     ['bin-paths', 'node'], ['bin-paths', 'uv']])
                self.assertIn(['npm', 'ci'], self.commands())
                self.assertEqual(result.stdout.splitlines()[-1], f'export PATH="{self.pinned_path()}:$PATH"')
                self.assertEqual(result.stdout.count('export PATH='), 1)
        # One directory per line, in .mise.toml order, private to this user.
        self.assertEqual(self.record().read_text(), f'{self.node / "bin"}\n{self.uv}\n')
        self.assertEqual(stat.S_IMODE(self.record().stat().st_mode), 0o600)
        # The gate, from a plain shell, finds the same tools through the record alone.
        gate = self.gate('node', 'uv')
        self.assertEqual(gate.returncode, 0, gate.stderr)
        self.assertIn('• pinned tools: node uv (mise.lock versions)', gate.stderr)

    def test_session_hook_adds_the_guarded_path_line_to_the_claude_session_once(self):
        session_env = self.root / 'claude-session-env'
        session_env.write_text('export EXISTING=1\n')
        extra = {'CLAUDE_ENV_FILE': str(session_env)}
        self.assert_ready(self.setup('--session-hook', extra=extra))
        self.assert_ready(self.setup('--session-hook', extra=extra))
        self.assertEqual(session_env.read_text(), 'export EXISTING=1\n' + self.session_line())
        # A later session resumes warm with its own empty env file, which gets the line once too.
        warm_env = self.root / 'claude-warm-session-env'
        warm_env.write_text('')
        result = self.setup('--session-hook', extra={'CLAUDE_ENV_FILE': str(warm_env)})
        self.assert_ready(result)
        self.assertIn('verified without reinstalling', result.stdout)
        self.assertEqual(warm_env.read_text(), self.session_line())
        # The line puts the record first once, however often a shell sources it.
        sourced = subprocess.run([str(self.bin / 'bash'), '-c', f'. {warm_env}; . {warm_env}; printf %s "$PATH"'],
                                 env=self.env, text=True, capture_output=True)
        self.assertEqual(sourced.stdout, f'{self.pinned_path()}:{self.env["PATH"]}')

    def test_warm_session_with_a_stale_or_refused_record_fails_without_installing(self):
        self.assert_ready(self.setup())
        before = self.tree()
        session_env = self.root / 'claude-session-env'
        session_env.write_text('')
        other_node = self.root / 'other-node/bin'
        self.write_script(other_node / 'node', '#!/usr/bin/env bash\necho v24.17.0\n')
        record = self.record()
        written = record.read_text()
        cases = {
            'missing': (lambda: record.unlink(), 'no record for the current .mise.toml and mise.lock'),
            'other node': (lambda: record.write_text(f'{other_node}\n{self.uv}\n'),
                           f'{other_node}/node reports node 24.17.0, but mise.lock pins node {self.NODE}'),
            'shims': (lambda: record.write_text(f'{self.root}/data/mise/shims\n'),
                      'is a shims directory'),
        }
        (self.root / 'data/mise/shims').mkdir(parents=True)
        for name, (change, message) in cases.items():
            with self.subTest(record=name):
                change()
                self.log.write_text('')
                result = self.setup('--session-hook', extra={'CLAUDE_ENV_FILE': str(session_env)})
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                self.assertIn(message, result.stderr)
                self.assertIn('npm run dev:kill, then run bash scripts/setup-agent-environment.sh explicitly', result.stderr)
                self.assertNotIn('Repository environment ready', result.stdout)
                self.assertEqual(session_env.read_text(), '')
                # The hooks were still verified, and a warm resume still runs no git, mise or npm.
                self.assertEqual(self.commands()[0][:2], ['hooks', 'verify'])
                self.assertEqual([c for c in self.commands() if c[0] in ('git', 'mise', 'npm')], [])
                self.assertEqual(self.tree(), before)
                record.write_text(written)
        # Explicit setup repairs a missing record, and the warm hook then registers it.
        record.unlink()
        self.assert_ready(self.setup())
        self.assertEqual(record.read_text(), written)
        self.assert_ready(self.setup('--session-hook', extra={'CLAUDE_ENV_FILE': str(session_env)}))
        self.assertEqual(session_env.read_text(), self.session_line())

    def test_setup_refuses_and_removes_a_record_the_gate_would_refuse(self):
        # Each tool passes in its own install directory, but uv's also holds another node and is
        # recorded first, so the gate would run that node.
        (self.root / '.mise.toml').write_text(self.mise_toml(('uv', 'node')))
        self.write_script(self.uv / 'node', '#!/usr/bin/env bash\necho v20.0.0\n')
        session_env = self.root / 'claude-session-env'
        result = self.setup(extra={'CLAUDE_ENV_FILE': str(session_env)})
        self.assertNotEqual(result.returncode, 0)
        # Setup is already running: each refusal names what to change before it runs again.
        fix = ('(in the record setup just wrote). Fix: remove the tool copy named on the refusal line from the '
               'install directory that holds it, then rerun bash scripts/setup-agent-environment.sh')
        self.assertIn(f'{self.uv}/node reports node 20.0.0, but mise.lock pins node {self.NODE}. {fix}\n', result.stderr)
        self.assertIn(f'removed the record the gate would refuse for the reason above. {fix}\n', result.stderr)
        self.assertNotIn('Fix: bash scripts/setup-agent-environment.sh', result.stderr)
        self.assertFalse(self.record().exists())
        self.assertFalse(session_env.exists())
        self.assertNotIn(['npm', 'ci'], self.commands())
        self.assertNotIn('export PATH=', result.stdout)

    def test_setup_refuses_an_nvmrc_that_is_not_mise_locks_node_before_npm_runs(self):
        # Railway installs .nvmrc's Node, so the gate tests that Node only while the two agree.
        for nvmrc in ('24\n', '24.17.0\n', 'v24.16.0\n'):
            with self.subTest(nvmrc=nvmrc):
                (self.root / '.nvmrc').write_text(nvmrc)
                self.log.write_text('')
                result = self.setup()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f".nvmrc, Railway's exact Node pin, holds {nvmrc.strip()}, but mise.lock pins node {self.NODE}",
                              result.stderr)
                self.assertFalse(self.record().exists())
                self.assertNotIn(['npm', 'ci'], self.commands())

    def test_setup_refuses_an_install_directory_mise_names_before_anything_in_it_runs(self):
        ran = self.root / 'ran.log'
        for name, directory in (('shims', self.root / 'data/mise/shims'), ('colon', self.root / 'node:install/bin'),
                                ('relative', Path('relative/bin'))):
            with self.subTest(directory=name):
                if directory.is_absolute():
                    self.write_script(directory / 'node', f'#!/usr/bin/env bash\necho ran >> {ran}\necho v{self.NODE}\n')
                paths = {'node': str(directory), 'uv': str(self.uv)}
                self.log.write_text('')
                result = self.setup(extra={'FIXTURE_BIN_PATHS': json.dumps(paths)})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f'install directory {directory}', result.stderr)
                self.assertIn('(node@24.16.0, as mise bin-paths printed it)', result.stderr)
                self.assertFalse(ran.exists())
                self.assertFalse(self.record().exists())
                self.assertNotIn(['npm', 'ci'], self.commands())

    def q(self, value):
        """`value` as the fixture's Bash prints it with printf %q."""
        return subprocess.run([str(self.bin / 'bash'), '-c', 'printf %q "$1"', '_', value], env=self.env,
                              capture_output=True, check=True).stdout.decode('utf-8', 'surrogateescape')

    def setup_bytes(self, extra=None):
        """Setup's exit code, stdout and stderr, decoded from bytes so a carriage return stays one."""
        result = subprocess.run([str(self.bin / 'bash'), 'scripts/setup-agent-environment.sh'], cwd=self.root,
                                env={**self.env, **(extra or {})}, capture_output=True)
        return (result.returncode, result.stdout.decode('utf-8', 'surrogateescape'),
                result.stderr.decode('utf-8', 'surrogateescape'))

    def no_record(self):
        """Setup wrote no pinned-tools record, under any name."""
        return not any((self.root / '.git/pinned-tools').glob('*'))

    def test_setup_prints_a_tool_without_this_platforms_build_escaped(self):
        # A tool .mise.toml names and mise.lock pins with no build for this platform is skipped with a
        # bullet. Its name and version come from those files, so a control character in either prints
        # escaped and cannot rewrite the line.
        name, version = 'x\x1b[2K\rok', '1\x1b[2K\r2'
        (self.root / '.mise.toml').write_text(self.mise_toml(('node', 'uv')) + f'"{name}" = "1"\n')
        (self.root / 'mise.lock').write_text(self.mise_lock() + f'\n[[tools."{name}"]]\nversion = "{version}"\n')
        code, stdout, stderr = self.setup_bytes()
        self.assertEqual(code, 0, stdout + stderr)
        self.assertIn(f'• {self.q(name)} {self.q(version)}: mise.lock has no linux-x64 build; not installed on '
                      'this host', stdout.split('\n'))
        self.assertNotIn('\x1b', stdout)
        self.assertNotIn('\r', stdout)

    def test_setup_refusals_print_a_locked_version_escaped(self):
        # TOML strings may hold C1 controls, so a version such as 0.12.22<U+009B>2K parses and could reach
        # setup's refusals once mise installed it. Each one names the tool and version escaped.
        lock = self.mise_lock()
        for name in ('elsewhere', 'missing', 'linked', 'empty', 'nvmrc'):
            with self.subTest(name):
                tool, pinned = ('node', self.NODE) if name == 'nvmrc' else ('uv', self.UV)
                version = pinned + '\u009b2K'
                label = f'{tool}@{self.q(version)}'
                (self.root / 'mise.lock').write_text(
                    lock.replace(f'version = "{pinned}"', f'version = "{version}"'), encoding='utf-8')
                data = self.root / f'data-{name}'
                own = data / 'installs' / tool / version
                paths = {'node': str(self.node / 'bin'), 'uv': str(self.uv)}
                extra = {'MISE_DATA_DIR': str(data)}
                if name == 'elsewhere':
                    # The uv mise lists reports 0.12.22 and lies outside the locked version's root.
                    expected = (f'but mise.lock pins uv {self.q(version)}. (the {label} install). Fix: '
                                f'{self.q(str(self.uv / "uv"))} is outside {self.q(str(own))}, the {label} install '
                                'directory under the data directory setup reads')
                elif name == 'missing':
                    # A listed absolute directory under the locked version's root that does not exist.
                    paths['uv'] = str(own / 'bin')
                    expected = (f'({label}, as mise bin-paths printed it). Fix: delete {self.q(str(own))}, then rerun '
                                f'bash scripts/setup-agent-environment.sh, which reinstalls {label}')
                elif name == 'linked':
                    # The same, where the version root is a link mise link made.
                    target = data / 'target'
                    target.mkdir(parents=True)
                    own.parent.mkdir(parents=True)
                    own.symlink_to(target)
                    paths['uv'] = str(own / '.mise-bins')
                    expected = (f'({label}, as mise bin-paths printed it). Fix: remove the link {self.q(str(own))} '
                                '(not its target), then rerun bash scripts/setup-agent-environment.sh, which '
                                f'reinstalls {label}')
                elif name == 'empty':
                    # A listed directory outside the root that holds no uv.
                    empty = data / 'empty'
                    empty.mkdir(parents=True)
                    paths['uv'] = str(empty)
                    expected = (f'✗ no executable uv in the {label} install directories: {self.q(str(empty))}. '
                                f'Fix: {self.q(str(empty))} is outside {self.q(str(own))}, the {label} install '
                                'directory')
                else:
                    # Railway's .nvmrc must name mise.lock's node, which is refused escaped with its fix.
                    expected = (f".nvmrc, Railway's exact Node pin, holds {self.NODE}, but mise.lock pins node "
                                f'{self.q(version)}. Fix: write {self.q(version)} to .nvmrc')
                extra['FIXTURE_BIN_PATHS'] = json.dumps(paths)
                code, stdout, stderr = self.setup_bytes(extra)
                self.assertNotEqual(code, 0, stdout)
                self.assertIn(expected, stderr)
                self.assertNotIn('\u009b', stderr)
                self.assertTrue(self.no_record(), name)

    def test_setup_refusals_print_a_tool_name_escaped(self):
        # A tool's name comes from .mise.toml, so a control character in it prints escaped on each refusal
        # that names it: no lock entry, no executable, and no version check for it.
        tool = 'x\x1b[2K\rok'
        toml, lock = self.mise_toml(('node', 'uv')), self.mise_lock()
        for name in ('unlocked', 'no executable', 'no version check'):
            with self.subTest(name):
                escaped = self.q(tool)
                (self.root / '.mise.toml').write_text(toml + f'"{tool}" = "1"\n')
                (self.root / 'mise.lock').write_text(lock)
                # The listed directory lies outside the tool's own install directory, whose name holds the
                # control characters and would be refused first.
                listed = self.root / f'listed-{name.replace(" ", "-")}'
                listed.mkdir()
                paths = {'node': str(self.node / 'bin'), 'uv': str(self.uv), tool: str(listed)}
                if name == 'unlocked':
                    expected = f'✗ pinned tools: mise.lock must hold exactly one entry for {escaped} (found: none). '
                else:
                    (self.root / 'mise.lock').write_text(
                        lock + f'\n[[tools."{tool}"]]\nversion = "1"\n\n'
                        f'[tools."{tool}"."platforms.linux-x64"]\nurl = "https://example.invalid/x"\n')
                    if name == 'no executable':
                        expected = f'✗ no executable {escaped} in the {escaped}@1 install directories: '
                    else:
                        self.write_script(listed / tool, '#!/usr/bin/env bash\necho 1\n')
                        expected = (f'✗ pinned tools: no version check for {escaped}. Fix: add a pattern for '
                                    f'{escaped} to gate__reported_version in gate/gate-lib.sh')
                code, stdout, stderr = self.setup_bytes({'FIXTURE_BIN_PATHS': json.dumps(paths)})
                self.assertNotEqual(code, 0, stdout)
                self.assertIn(expected, stderr)
                self.assertNotIn('\x1b', stderr)
                self.assertNotIn('\r', stderr)
                self.assertTrue(self.no_record(), name)

    def install_uv_under_data(self, data=None):
        """Move the fixture's uv (and its uvx) into mise's version root under a data directory, as mise
        installs it, and point MISE_DATA_DIR and mise bin-paths at it. Returns the version root and the
        directory bin-paths names."""
        data = data or self.root / 'data'
        version_root = data / 'installs' / 'uv' / self.UV
        bin_dir = version_root / '.mise-bins'
        bin_dir.mkdir(parents=True)
        for name in ('uv', 'uvx'):
            (self.uv / name).rename(bin_dir / name)
        self.env['MISE_DATA_DIR'] = str(data)
        self.env['FIXTURE_BIN_PATHS'] = json.dumps({'node': str(self.node / 'bin'), 'uv': str(bin_dir)})
        return version_root, bin_dir

    def test_each_setup_refusal_names_a_fix_other_than_rerunning_setup(self):
        rerun = 'then rerun bash scripts/setup-agent-environment.sh'
        stale_uv = '#!/usr/bin/env bash\necho "uv 0.12.21 (fixture)"\n'

        def unsupported_host():
            self.write_script(self.bin / 'uname', '#!/usr/bin/env bash\n[[ "$1" == -s ]] && echo FreeBSD || echo amd64\n')
            return ('✗ setup has no platform for FreeBSD amd64. Fix: run setup on linux-x64, linux-arm64 or '
                    'macos-arm64; to support this platform, add it to this case in scripts/setup-agent-environment.sh, '
                    "to lockfile_platforms in .mise.toml (then mise lock) and to gate__verify_gitleaks_bin's "
                    'GATE_GITLEAKS_BIN_SHA256_* hashes in gate/gate-lib.sh')

        def no_tools():
            # A copy of the checkout whose name holds a space, which the Fix: prints escaped.
            spaced = self.root / 'a repo'
            spaced.mkdir()
            for name in ('scripts', 'gate'):
                shutil.copytree(self.root / name, spaced / name, symlinks=True)
            for name in ('mise.lock', '.nvmrc', '.npmrc', 'package.json', 'package-lock.json'):
                shutil.copy2(self.root / name, spaced / name)
            (spaced / '.mise.toml').write_text('[tools]\n')
            self.cwd = spaced
            escaped = str(spaced).replace(' ', '\\ ')
            return ('✗ .mise.toml names no tools. Fix: list each pinned tool as name = "version" under a [tools] '
                    f'header in .mise.toml (git -C {escaped} diff -- .mise.toml shows local edits)')

        def no_platform_build():
            (self.root / 'mise.lock').write_text(''.join(
                f'[[tools.{tool}]]\nversion = "{version}"\nbackend = "core:{tool}"\n\n'
                for tool, version in (('node', self.NODE), ('uv', self.UV))))
            return ('✗ no pinned tool in mise.lock has a linux-x64 build, so there is nothing to record. Fix: add '
                    "linux-x64 to lockfile_platforms in .mise.toml, run 'mise lock', then rerun setup")

        def unfit_directory():
            evil = self.root / 'evil:'
            evil.mkdir()
            self.env['FIXTURE_BIN_PATHS'] = json.dumps({'node': str(self.node / 'bin'), 'uv': str(evil)})
            return (f'✗ pinned tools: install directory {evil} holds a character PATH or the export line cannot '
                    'carry. (uv@0.12.22, as mise bin-paths printed it). Fix: point MISE_DATA_DIR at a plain absolute '
                    f'directory that is not a shims directory, {rerun}')

        def missing_bin_directory():
            # mise bin-paths names a directory the install lacks: a broken install, which a reinstall repairs.
            version_root, _ = self.install_uv_under_data()
            missing = version_root / 'gone'
            self.env['FIXTURE_BIN_PATHS'] = json.dumps({'node': str(self.node / 'bin'), 'uv': str(missing)})
            return (f'✗ pinned tools: install directory {missing} is not an existing absolute directory. '
                    f'(uv@0.12.22, as mise bin-paths printed it). Fix: delete {version_root}, {rerun}, '
                    'which reinstalls uv@0.12.22')

        def no_executable():
            version_root, bin_dir = self.install_uv_under_data()
            (bin_dir / 'uv').unlink()
            return (f'✗ no executable uv in the uv@0.12.22 install directories: {bin_dir}. Fix: delete '
                    f'{version_root}, {rerun}, which reinstalls uv@0.12.22')

        def no_executable_in_spaced_directory():
            version_root, _ = self.install_uv_under_data()
            spaced = version_root / 'b in'
            spaced.mkdir()
            self.env['FIXTURE_BIN_PATHS'] = json.dumps({'node': str(self.node / 'bin'), 'uv': str(spaced)})
            escaped = str(spaced).replace(' ', '\\ ')
            return (f'✗ no executable uv in the uv@0.12.22 install directories: {escaped}. Fix: delete '
                    f'{version_root}, {rerun}, which reinstalls uv@0.12.22')

        def wrong_version():
            version_root, bin_dir = self.install_uv_under_data()
            (bin_dir / 'uv').write_text(stale_uv)
            return (f'✗ pinned tools: {bin_dir}/uv reports uv 0.12.21, but mise.lock pins uv 0.12.22. '
                    f'(the uv@0.12.22 install). Fix: delete {version_root}, {rerun}, which reinstalls uv@0.12.22')

        def missing_uvx():
            version_root, bin_dir = self.install_uv_under_data()
            (bin_dir / 'uvx').unlink()
            return (f'✗ pinned tools: no executable uvx beside {bin_dir}/uv in its install directory. '
                    f'(the uv@0.12.22 install). Fix: delete {version_root}, {rerun}, which reinstalls uv@0.12.22')

        def shadowed_uvx():
            # node's install directory, recorded first, holds another uvx, which uvx would run.
            self.write_script(self.node / 'bin/uvx', '#!/usr/bin/env bash\nexit 0\n')
            return (f"✗ pinned tools: uvx resolves to {self.node / 'bin/uvx'}, not to {self.uv / 'uvx'} beside the "
                    'recorded uv. (in the record setup just wrote). Fix: remove the tool copy named on the refusal '
                    f'line from the install directory that holds it, {rerun}')

        def linked_root():
            # mise link made the version root a link to an install elsewhere: remove the link, never delete
            # through it.
            version_root, bin_dir = self.install_uv_under_data()
            target = self.root / 'linked-uv'
            version_root.rename(target)
            version_root.symlink_to(target)
            (bin_dir / 'uv').write_text(stale_uv)
            return (f'(the uv@0.12.22 install). Fix: remove the link {version_root} (not its target), {rerun}, '
                    'which reinstalls uv@0.12.22')

        def outside_installs():
            # mise installed into a data directory other than the one setup reads: nothing safe to delete.
            _, bin_dir = self.install_uv_under_data()
            (bin_dir / 'uv').write_text(stale_uv)
            other = self.root / 'other data'
            self.env['MISE_DATA_DIR'] = str(other)
            escaped = str(other).replace(' ', '\\ ')
            return (f'(the uv@0.12.22 install). Fix: {bin_dir}/uv is outside {escaped}/installs/uv/0.12.22, the '
                    'uv@0.12.22 install directory under the data directory setup reads (MISE_DATA_DIR, else '
                    'XDG_DATA_HOME/mise, else ~/.local/share/mise); set MISE_DATA_DIR to the data directory mise '
                    f'installs into, {rerun}')

        def unwritable_record():
            records = self.record().parent
            records.write_text('not a directory\n')
            return (f'✗ pinned tools: cannot write {self.record()}. Fix: make {records} a writable directory, '
                    'then rerun the command that printed this')

        def gitleaks_mismatch():
            # A gitleaks that reports the pinned release but is not its bytes: while the pin and gate-lib's
            # hashes disagree, a reinstall only brings the same refused release back, so that comes first.
            data = self.root / 'data'
            version_root = data / 'installs' / 'gitleaks' / '8.24.2'
            self.write_script(version_root / 'gitleaks', '#!/usr/bin/env bash\necho 8.24.2\n')
            (self.root / '.mise.toml').write_text(self.mise_toml(('node', 'uv')) + 'gitleaks = "8.24.2"\n')
            with (self.root / 'mise.lock').open('a') as lock:
                lock.write('\n[[tools.gitleaks]]\nversion = "8.24.2"\nbackend = "aqua:gitleaks/gitleaks"\n\n'
                           '[tools.gitleaks."platforms.linux-x64"]\nurl = "https://example.invalid/gitleaks"\n')
            self.env['MISE_DATA_DIR'] = str(data)
            self.env['FIXTURE_BIN_PATHS'] = json.dumps({'node': str(self.node / 'bin'), 'uv': str(self.uv),
                                                        'gitleaks': str(version_root)})
            return ('release binary. (the gitleaks@8.24.2 install). Fix: first make the gitleaks pin in .mise.toml '
                    'and mise.lock agree with GATE_GITLEAKS_VERSION and its GATE_GITLEAKS_BIN_SHA256_* hashes in '
                    f'gate/gate-lib.sh; if they already agree, delete {version_root}, {rerun}, which reinstalls '
                    'gitleaks@8.24.2')

        def without_node():
            # Setup runs node and uv itself, so a .mise.toml without node fails after recording uv.
            (self.root / '.mise.toml').write_text(self.mise_toml(('uv',)))
            return ('✗ pinned tools: node is not in any recorded directory or on PATH. (setup runs node and uv from '
                    'the record it just wrote). Fix: pin node and uv in .mise.toml and mise.lock, each with a build '
                    f'for this platform, {rerun}')

        for refuse in (unsupported_host, no_tools, no_platform_build, unfit_directory, missing_bin_directory,
                       no_executable, no_executable_in_spaced_directory, wrong_version, missing_uvx, shadowed_uvx,
                       linked_root, outside_installs, unwritable_record, gitleaks_mismatch, without_node):
            with self.subTest(refusal=refuse.__name__):
                self.setUp()
                self.cwd = self.root
                session_env = self.root / 'claude-session-env'
                fix = refuse()
                result = subprocess.run([str(self.bin / 'bash'), 'scripts/setup-agent-environment.sh'],
                                        cwd=self.cwd, env={**self.env, 'CLAUDE_ENV_FILE': str(session_env)},
                                        text=True, capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                # Each Fix: in full, to the end of its line.
                self.assertIn(f'{fix}\n', result.stderr)
                self.assertNotIn('Fix: bash scripts/setup-agent-environment.sh', result.stderr)
                if refuse is linked_root:
                    self.assertNotIn('Fix: delete', result.stderr)
                self.assertFalse(session_env.exists())
                self.assertNotIn(['npm', 'ci'], self.commands())
                self.assertNotIn('export PATH=', result.stdout)

    def test_setup_refuses_shims_and_tilde_entries_before_anything_on_path_runs(self):
        ran = self.root / 'ran.log'
        # Every command setup could find first is a logging stub, git included; none may run.
        stub = f'#!/bin/sh\necho "$0 $*" >> "{ran}"\nexit 99\n'
        shims = self.root / 'data/mise/shims'
        own_data = self.root / '.mise'
        stubs = self.root / 'stubs'
        for directory in (shims, own_data / 'shims', stubs):
            for name in ('git', 'env', 'dirname', 'cat', 'python3', 'uname', 'mise', 'curl', 'mktemp', 'grep', 'awk',
                         'pkg-config', 'npm', 'node'):
                self.write_script(directory / name, stub)
        link = self.root / 'tools-link'
        link.symlink_to(shims)
        own = {'MISE_DATA_DIR': str(own_data)}
        cases = [(str(shims), f'PATH holds the shims directory {shims}', {}),
                 (str(link), f'PATH holds the shims directory {link}', {}),
                 (str(own_data / 'shims'), f'PATH holds the shims directory {own_data / "shims"}', own),
                 (f'/tmp/a\nb:{shims}', f'PATH holds the shims directory {shims}', {}),
                 ('~/.mise/shims', 'PATH entry \\~/.mise/shims starts with ~, which only Bash expands', own)]
        for entry, message, extra in cases:
            for args in ((), ('--session-hook',)):
                with self.subTest(entry=entry, args=args):
                    result = self.setup(*args, extra={'PATH': f'{entry}:{stubs}', **extra})
                    self.assertNotEqual(result.returncode, 0, entry)
                    self.assertIn(message, result.stderr)
                    self.assertNotIn('command not found', result.stderr)
        self.assertFalse(ran.exists())
        self.assertFalse(self.log.exists())

    def downloads(self):
        return [c for c in self.commands() if c[0] == 'curl']


    def serve(self, served):
        """A curl that logs each URL and copies the file in served with its basename to -o."""
        self.write_script(self.bin / 'curl', '''#!/usr/bin/env python3
import json, os, shutil, sys
url = next(a for a in sys.argv[1:] if a.startswith('https://'))
with open(os.environ['SETUP_LOG'], 'a') as log:
    log.write(json.dumps(['curl', url]) + '\\n')
source = os.path.join(os.environ['FIXTURE_SERVED'], url.rsplit('/', 1)[1])
if not os.path.exists(source):
    sys.exit(22)
shutil.copy(source, sys.argv[sys.argv.index('-o') + 1])
''')
        self.env['FIXTURE_SERVED'] = str(served)


    NATIVE_PACKAGES = ['libcairo2-dev', 'libpango1.0-dev', 'libjpeg-dev', 'libgif-dev', 'librsvg2-dev',
                       'libpixman-1-dev', 'build-essential', 'pkg-config', 'python3']

    # The command lines setup runs as root, and asks sudo about first, when the libraries are missing.
    APT = [['apt-get', 'update', '-qq'], ['apt-get', 'install', '-y', '--no-install-recommends', *NATIVE_PACKAGES]]
    MISE_ASSET = 'mise-v2026.9.12-linux-x64'

    def run_as(self, uid):
        self.write_script(self.bin / 'id', f'#!/usr/bin/env bash\n[[ "$*" == -u ]] && echo {uid}\n')

    def log_stand_in(self, name):
        """A command that logs what it was asked and changes nothing."""
        self.write_script(self.bin / name, '''#!/usr/bin/env python3
import json, os, sys
with open(os.environ['SETUP_LOG'], 'a') as log:
    log.write(json.dumps([os.path.basename(sys.argv[0]), *sys.argv[1:]]) + '\\n')
''')

    def lack_native_libraries(self, uid):
        """A Linux host whose pkg-config finds no Cairo/Pango/librsvg/pixman, run by user uid.

        apt-get logs what it was asked and changes nothing, so pkg-config keeps failing after it."""
        self.write_script(self.bin / 'pkg-config', '#!/usr/bin/env bash\nexit 1\n')
        self.run_as(uid)
        self.log_stand_in('apt-get')

    def lack_mise(self):
        """PATH has no mise, and the user cannot write the directory setup would install it in.

        The copied setup installs mise in local-bin, which does not exist yet, so the write check
        fails even for a root test runner; local-bin is last on PATH. The fixture's mise moves to
        a served pinned release, whose digest the copy pins in place of the real one."""
        served = self.root / 'served'
        served.mkdir(exist_ok=True)
        self.served_mise = served / self.MISE_ASSET
        (self.bin / 'mise').rename(self.served_mise)
        script = self.root / 'scripts/setup-agent-environment.sh'
        text = script.read_text()
        self.mise_destination = self.root / 'local-bin/mise'
        for pinned, replacement in (("'/usr/local/bin/mise'", f"'{self.mise_destination}'"),
                                    ('e79ae57945034903aee8aa2ea66b4c7ca9cd4f4edd5a8a78a589cbae6d0f428a',
                                     hashlib.sha256(self.served_mise.read_bytes()).hexdigest())):
            self.assertEqual(text.count(pinned), 1, pinned)
            text = text.replace(pinned, replacement)
        script.write_text(text)
        for name in ('chmod', 'install'):
            if not (self.bin / name).exists():
                link_real_executable(self.bin, name)
        self.serve(served)
        self.env['PATH'] += ':' + str(self.mise_destination.parent)

    @staticmethod
    def setup_mise_paths():
        """The staged file's name and the install destination, read from setup's own assignments."""
        text = (SOURCE / 'scripts/setup-agent-environment.sh').read_text()
        staged = re.findall(r'^mise_staged="\$HOME/\.cache/georoids-setup/([^"/]+)"$', text, re.MULTILINE)
        destination = re.findall(r"^mise_destination='([^']+)'$", text, re.MULTILINE)
        assert len(staged) == 1 and len(destination) == 1, (staged, destination)
        return staged[0], destination[0]

    def mise_install(self):
        """The command line that installs the verified mise, from its fixed path under HOME."""
        staged = self.root / '.cache/georoids-setup' / self.setup_mise_paths()[0]
        return ['install', '-m', '0755', str(staged), str(self.mise_destination)]

    def sudo(self, *, allow, failure=None, status=1):
        """A noninteractive sudo whose sudoers permits this user only the command lines in allow.

        As in sudoers, a rule of one word permits that command with any arguments, and a longer
        rule permits exactly that command line. sudo -n -l answers from these rules and runs
        nothing: as sudo's display_cmnd does, it exits 1 without a word for a command line no
        rule permits, and a user with no rule at all is told they may not run sudo, as sudo's
        log_denial does when listing needs no password. Under sudoers' default listpw=any, sudo
        -n instead says a password is required, which failure covers. sudo -n runs a permitted
        command line and refuses any other with its run-mode message. A command missing from
        PATH is refused as sudo does. failure, when not None, is what sudo prints before it
        consults any rule, as when it needs a password or a terminal or its sudoers is broken,
        and status is the status it then exits with.
        An allowed install stands in for root's write access by first creating its destination's
        directory, which the fixture's user cannot write. An allowed command the fixture does not
        already provide is a logging stand-in, never the host's binary."""
        for rule in allow:
            if not (self.bin / rule[0]).exists():
                self.log_stand_in(rule[0])
        self.write_script(self.bin / 'sudo', '''#!/usr/bin/env python3
import json, os, shutil, sys
RULES, FAILURE, STATUS = %r, %r, %r
with open(os.environ['SETUP_LOG'], 'a') as log:
    log.write(json.dumps(['sudo', *sys.argv[1:]]) + '\\n')
assert sys.argv[1] == '-n', 'sudo would prompt'
listing = sys.argv[2] == '-l'
command = sys.argv[3:] if listing else sys.argv[2:]
if FAILURE is not None:
    sys.stderr.write(FAILURE and FAILURE + '\\n')
    sys.exit(STATUS)
if not RULES:
    sys.exit('Sorry, user fixture may not run sudo on fixture.')
path = shutil.which(command[0])
if path is None:
    sys.exit(f'sudo: {command[0]}: command not found')
if not any(rule == command or rule == [command[0]] for rule in RULES):
    if listing:
        sys.exit(1)
    sys.exit(f"Sorry, user fixture is not allowed to execute '{' '.join(command)}' as root on fixture.")
if listing:
    print(path, *command[1:])
    sys.exit(0)
if command[0] == 'install':
    os.makedirs(os.path.dirname(command[-1]), exist_ok=True)
os.execv(path, command)
''' % ([list(rule) for rule in allow], failure, status))

    # What setup prints under a command line sudo -n -l refused without a word, as sudo does when
    # this user has rules but none permits that line, and what sudo says to a user with no rule
    # when listing needs no password.
    NO_RULE = 'no sudoers rule permits it (sudo exited 1 without a message)'
    NO_SUDO_RIGHTS = 'Sorry, user fixture may not run sudo on fixture.'

    def listing_refusal(self, allow):
        """What setup reports under a command line no rule in allow permits."""
        return self.NO_RULE if allow else self.NO_SUDO_RIGHTS

    def assert_refused_before_any_package_or_tool_step(self, result, *, sudo_probes, apt, mise, reasons=None):
        """Hooks were registered; nothing after them ran, and one message names all that needs root.

        reasons maps each command line sudo refused, joined by spaces, to the message sudo gave."""
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertEqual([c[:2] for c in self.commands() if c[0] == 'hooks'], [['hooks', 'install']])
        # sudo -n -l runs nothing, so no command that needs root, and no download or tool, ran.
        self.assertEqual([c for c in self.commands() if c[0] in ('apt-get', 'install', 'true', 'mise', 'npm', 'curl')], [])
        self.assertEqual([c for c in self.commands() if c[0] == 'sudo'], sudo_probes)
        self.assertFalse((self.root / 'node_modules').exists())
        self.assertFalse((self.root / '.git/pinned-tools').exists())
        self.assertFalse((self.root / '.cache/georoids-setup').exists())
        self.assertFalse((self.root / 'local-bin').exists())
        # Bash's own error for a missing command, as when setup ran sudo where there is none.
        self.assertNotRegex(result.stderr, r'line \d+: [^:\n]+: command not found')
        no_sudo = '✗ Setup needs root for each step below, but this user is not root and has no sudo.\n'
        refused = ('✗ Setup needs root for each step below, but this user is not root, '
                   'and sudo -n -l does not permit every command line named.\n')
        header, other = (no_sudo, refused) if sudo_probes == [] else (refused, no_sudo)
        self.assertIn(header, result.stderr)
        self.assertNotIn(other, result.stderr)
        named = [*(self.APT if apt else []), *([self.mise_install()] if mise else [])]
        reasons = reasons or {}
        for line in named:
            joined = ' '.join(line)
            self.assertIn(f'      {joined}\n', result.stderr)
            # sudo's own reason goes under the command line it refused, and under no other.
            if joined in reasons:
                indented = reasons[joined].replace('\n', '\n          ')
                self.assertIn(f'      {joined}\n        sudo -n -l refused it: {indented}\n', result.stderr)
            else:
                self.assertNotIn(f'      {joined}\n        sudo -n -l refused it:', result.stderr)
        self.assertLessEqual(set(reasons), {' '.join(line) for line in named})
        (self.assertIn if apt else self.assertNotIn)('pkg-config finds no Cairo', result.stderr)
        (self.assertIn if mise else self.assertNotIn)('PATH has no mise', result.stderr)
        # A sudoers rule is one of the remedies offered, and the rule for installing mise grants root.
        (self.assertIn if mise else self.assertNotIn)(
            '        Even the exact rule for this line is as good as root (docs/development.md says why):\n'
            '        grant it only to a user you would trust with root, or preprovision mise.\n', result.stderr)
        provide = ' and '.join([*(['those packages'] if apt else []), *(['mise on PATH'] if mise else [])])
        self.assertIn('no package or tool was downloaded or installed', result.stderr)
        self.assertIn('rerun this setup as root, give this user sudoers rules for exactly the command lines above,\n'
                      f"  or preprovision the image or the cloud environment's setup script with {provide};\n"
                      '  then rerun bash scripts/setup-agent-environment.sh.', result.stderr)

    def test_unprivileged_user_without_usable_sudo_refuses_before_any_package_step(self):
        self.lack_native_libraries(1000)
        probes = [['sudo', '-n', '-l', *line] for line in self.APT]
        # A sudo that runs only true would have passed a sudo -n true probe, then refused apt-get.
        for allow in (None, (), (('true',),)):
            if allow is not None:
                self.sudo(allow=allow)
            for args in ((), ('--session-hook',)):
                with self.subTest(sudo=allow, args=args):
                    self.log.write_text('')
                    self.assert_refused_before_any_package_or_tool_step(
                        self.setup(*args), apt=True, mise=False, sudo_probes=[] if allow is None else probes,
                        reasons=None if allow is None else {' '.join(line): self.listing_refusal(allow) for line in self.APT})

    def test_missing_mise_that_the_user_cannot_install_refuses_before_any_download(self):
        # The image was preprovisioned with the APT packages, so only mise needs root.
        self.lack_mise()
        self.run_as(1000)
        line = self.mise_install()
        # Rules for true, for all of apt-get, and for installing mise from another path permit none of it.
        elsewhere = ('install', '-m', '0755', str(self.root / 'tmp/mise'), str(self.mise_destination))
        for allow in (None, (), (('true',), ('apt-get',), elsewhere)):
            if allow is not None:
                self.sudo(allow=allow)
            for args in ((), ('--session-hook',)):
                with self.subTest(sudo=allow, args=args):
                    self.log.write_text('')
                    self.assert_refused_before_any_package_or_tool_step(
                        self.setup(*args), apt=False, mise=True,
                        sudo_probes=[] if allow is None else [['sudo', '-n', '-l', *line]],
                        reasons=None if allow is None else {' '.join(line): self.listing_refusal(allow)})

    def test_one_refusal_names_the_native_libraries_and_mise_together(self):
        self.lack_mise()
        self.lack_native_libraries(1000)
        lines = [*self.APT, self.mise_install()]
        # Every command line is asked about, so the refusal gives sudo's reason for each one it refuses.
        for allow, refused in ((None, []), ((('apt-get',),), lines[2:]), ((('install',),), lines[:2])):
            if allow is not None:
                self.sudo(allow=allow)
            with self.subTest(sudo=allow):
                self.log.write_text('')
                self.assert_refused_before_any_package_or_tool_step(
                    self.setup(), apt=True, mise=True,
                    sudo_probes=[] if allow is None else [['sudo', '-n', '-l', *line] for line in lines],
                    reasons={' '.join(line): self.NO_RULE for line in refused})

    def test_sudoers_rules_for_other_apt_command_lines_are_refused_as_unpermitted(self):
        self.lack_native_libraries(1000)
        # Rules for an update without -qq and an install of one package are not the lines setup runs.
        self.sudo(allow=(('apt-get', 'update'), ('apt-get', 'install', '-y', '--no-install-recommends', 'libcairo2-dev')))
        self.assert_refused_before_any_package_or_tool_step(
            self.setup(), apt=True, mise=False, sudo_probes=[['sudo', '-n', '-l', *line] for line in self.APT],
            reasons={' '.join(line): self.NO_RULE for line in self.APT})

    def test_the_development_guide_names_each_command_line_setup_asks_sudo_about(self):
        # Its sudoers recipe qualifies only while it names the lines setup runs, which the tests
        # above pin: APT's two lines, and the install of the staged download to its destination,
        # both read from setup's own assignments.
        guide = (SOURCE / 'docs/development.md').read_text().splitlines()
        for line in self.APT:
            self.assertIn(' '.join(line), guide)
        # The fixture's own install line, which the refusal tests check against setup's probe, at
        # setup's real destination and with the guide's placeholder for the home directory.
        staged, destination = self.setup_mise_paths()
        self.mise_destination = Path(destination)
        line = self.mise_install()
        self.assertEqual(line[-2], str(self.root / '.cache/georoids-setup' / staged))
        line[-2] = f'<home>/.cache/georoids-setup/{staged}'
        self.assertIn(' '.join(line), guide)
        # The root recipe for preprovisioning installs the same packages.
        self.assertIn('apt-get update && apt-get install -y --no-install-recommends ' + ' '.join(self.NATIVE_PACKAGES), guide)

    def test_a_failed_sudo_probe_shows_sudos_own_error_under_each_command_line(self):
        self.lack_native_libraries(1000)
        probes = [['sudo', '-n', '-l', *line] for line in self.APT]
        # Even sudoers that permit setup's exact command lines cannot help when sudo fails first.
        for failure in ('sudo: a password is required', 'sudo: sorry, you must have a tty to run sudo',
                        'sudo: parse error in /etc/sudoers near line 3\nsudo: no valid sudoers sources found, quitting'):
            self.sudo(allow=self.APT, failure=failure)
            with self.subTest(failure=failure):
                self.log.write_text('')
                self.assert_refused_before_any_package_or_tool_step(
                    self.setup(), apt=True, mise=False, sudo_probes=probes,
                    reasons={' '.join(line): failure for line in self.APT})
        # A sudo that fails without a word, with a status other than sudo -l's denial, has it named.
        self.sudo(allow=self.APT, failure='', status=2)
        self.log.write_text('')
        self.assert_refused_before_any_package_or_tool_step(
            self.setup(), apt=True, mise=False, sudo_probes=probes,
            reasons={' '.join(line): 'sudo exited 2 without a message' for line in self.APT})
        # With no apt-get on the host, sudo cannot find the command it was asked about.
        self.sudo(allow=self.APT)
        (self.bin / 'apt-get').unlink()
        self.log.write_text('')
        self.assert_refused_before_any_package_or_tool_step(
            self.setup(), apt=True, mise=False, sudo_probes=probes,
            reasons={' '.join(line): 'sudo: apt-get: command not found' for line in self.APT})

    def test_root_or_noninteractive_sudo_installs_the_native_libraries_and_setup_continues(self):
        self.lack_native_libraries(0)
        self.assert_ready(self.setup())
        self.assertEqual([c for c in self.commands() if c[0] == 'apt-get'], self.APT)
        self.assertIn(['npm', 'ci'], self.commands())
        # Sudoers that permit exactly setup's two APT command lines qualify: setup asks sudo about
        # each without running it, then runs those same lines, and never asks about true.
        self.sudo(allow=self.APT)
        self.lack_native_libraries(1000)
        self.log.write_text('')
        self.assert_ready(self.setup())
        self.assertEqual([c for c in self.commands() if c[0] == 'sudo'],
                         [*(['sudo', '-n', '-l', *line] for line in self.APT), *(['sudo', '-n', *line] for line in self.APT)])
        self.assertEqual([c for c in self.commands() if c[0] == 'apt-get'], self.APT)
        self.assertIn(['npm', 'ci'], self.commands())

    def test_noninteractive_sudo_that_may_run_install_puts_the_verified_mise_on_path(self):
        self.lack_mise()
        self.run_as(1000)
        line = self.mise_install()
        # A sudoers rule for exactly this command line qualifies, and setup runs that same line.
        self.sudo(allow=(line,))
        self.assert_ready(self.setup())
        self.assertEqual([c for c in self.commands() if c[0] == 'sudo'], [['sudo', '-n', '-l', *line], ['sudo', '-n', *line]])
        self.assertEqual(self.downloads(), [['curl', f'https://github.com/jdx/mise/releases/download/v2026.9.12/{self.MISE_ASSET}']])
        self.assertEqual(self.mise_destination.read_bytes(), self.served_mise.read_bytes())
        self.assertIn(['npm', 'ci'], self.commands())
        # The staged download and its scratch directory are gone, and nothing used the fixture's TMPDIR.
        self.assertEqual(list((self.root / '.cache/georoids-setup').iterdir()), [])
        self.assertEqual(list((self.root / 'tmp').iterdir()), [])

    def test_changed_inputs_refuse_then_explicit_setup_repairs(self):
        self.assert_ready(self.setup('--session-hook'))
        for name in ('package-lock.json', 'package.json', '.mise.toml', 'mise.lock', '.npmrc', '.nvmrc'):
            with self.subTest(name=name):
                path = self.root / name
                path.write_text(path.read_text() + '\n')
                before = self.tree()
                self.log.write_text('')
                result = self.setup('--session-hook')
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('npm run dev:kill', result.stderr)
                self.assertEqual(self.tree(), before)
                self.assertNotIn(['npm', 'ci'], self.commands())
                self.assert_ready(self.setup())
                self.assertIn(['npm', 'ci'], self.commands())
                self.assert_ready(self.setup('--session-hook'))

    def test_incomplete_or_changed_installed_tree_refuses_without_reinstall(self):
        self.assert_ready(self.setup())
        changes = [
            ('node_modules/.georoids-setup.json', None),
            ('node_modules/.georoids-setup.json', '{'),
            ('node_modules/.package-lock.json', None),
            ('node_modules/fixture/node_modules/transitive/package.json', None),
            ('node_modules/fixture/node_modules/transitive/package.json', '{"version":"1.0.1"}'),
        ]
        for name, replacement in changes:
            with self.subTest(name=name, replacement=replacement):
                path = self.root / name
                if replacement is None:
                    path.unlink()
                else:
                    path.write_text(replacement)
                before = self.tree()
                self.log.write_text('')
                result = self.setup('--session-hook')
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.tree(), before)
                self.assertNotIn(['npm', 'ci'], self.commands())
                self.assert_ready(self.setup())

    def test_changed_runtime_or_foreign_npm_refuses_warm_resume(self):
        self.assert_ready(self.setup())
        before = self.tree()
        npm_manifest = self.node / 'lib/node_modules/npm/package.json'
        changes = {
            'node version': lambda: self.write_node_version(24, 17, 0),
            'npm version': lambda: npm_manifest.write_text('{"version":"11.13.0"}\n'),
            'missing runtime header': lambda: (self.node / 'include/node/node_version.h').unlink(),
        }
        for name, change in changes.items():
            with self.subTest(change=name):
                change()
                self.log.write_text('')
                result = self.setup('--session-hook')
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('npm run dev:kill', result.stderr)
                self.assertEqual(self.tree(), before)
                self.assertNotIn(['npm', 'ci'], self.commands())
                self.write_node_version(24, 16, 0)
                npm_manifest.write_text('{"version":"11.12.0"}\n')
                self.assert_ready(self.setup('--session-hook'))
        # Without the recorded Node's own npm, PATH's next npm does not belong to that installation.
        own_npm = self.node / 'bin/npm'
        own_npm.unlink()
        self.write_script(self.bin / 'npm', self.NPM)
        result = self.setup('--session-hook')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f'npm ({self.bin / "npm"}) does not belong to the recorded Node installation {self.node}', result.stderr)
        self.assertEqual(self.tree(), before)
        (self.bin / 'npm').unlink()
        self.write_script(own_npm, self.NPM)
        self.assert_ready(self.setup('--session-hook'))
        # A node that mise installed outside a bin directory is refused before npm ci is trusted.
        elsewhere = self.root / 'node-root'
        elsewhere.symlink_to(self.node / 'bin')
        paths = json.dumps({'node': str(elsewhere), 'uv': str(self.uv)})
        result = self.setup(extra={'FIXTURE_BIN_PATHS': paths})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f'the recorded node is at an unexpected path: {elsewhere}/node', result.stderr)
        self.assertFalse((self.root / 'node_modules/.georoids-setup.json').exists())

    def test_failed_explicit_repair_invalidates_receipt_and_failure_propagates(self):
        self.assert_ready(self.setup())
        result = self.setup(extra={'INSTALL_FAILURE': '1'})
        self.assertEqual(result.returncode, 23)
        self.assertFalse((self.root / 'node_modules/.georoids-setup.json').exists())
        self.log.write_text('')
        self.assertNotEqual(self.setup('--session-hook').returncode, 0)
        self.assertNotIn(['npm', 'ci'], self.commands())
        self.assert_ready(self.setup())
        self.assert_ready(self.setup('--session-hook'))

    def test_failed_fresh_install_or_postinstall_validation_never_gets_receipt(self):
        for extra in ({'INSTALL_FAILURE': '1'}, {'TREE_FAILURE': '1'}):
            with self.subTest(extra=extra):
                result = self.setup('--session-hook', extra=extra)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((self.root / 'node_modules/.georoids-setup.json').exists())

    def test_invalid_arguments_fail_before_hooks_or_provisioning(self):
        for args in (('--unknown',), ('--session-hook', '--session-hook'), ('--session-hook=1',)):
            with self.subTest(args=args):
                result = self.setup(*args)
                self.assertEqual(result.returncode, 2)
                self.assertIn('Usage:', result.stderr)
                self.assertFalse(self.log.exists())
                self.assertFalse((self.root / 'node_modules').exists())

    def test_missing_lockfile_or_shared_dependency_tree_fails_before_provisioning(self):
        lock = self.root / 'package-lock.json'
        lock.unlink()
        self.assertNotEqual(self.setup('--session-hook').returncode, 0)
        self.assertFalse(self.log.exists())
        lock.write_text('{"lockfileVersion":3}\n')
        shared = self.root / 'shared-dependencies'
        shared.mkdir()
        sentinel = shared / '.georoids-setup.json'
        sentinel.write_text('another checkout receipt\n')
        (self.root / 'node_modules').symlink_to(shared)
        for args in ((), ('--session-hook',)):
            self.assertNotEqual(self.setup(*args).returncode, 0)
            self.assertFalse(self.log.exists())
            self.assertEqual(sentinel.read_text(), 'another checkout receipt\n')

    def test_untrusted_hook_bundle_fails_before_provisioning(self):
        result = self.setup('--session-hook', extra={'HOOK_FAILURE': '17'})
        self.assertEqual(result.returncode, 17)
        self.assertEqual(len(self.commands()), 1)
        self.assertFalse((self.root / 'node_modules').exists())

    def test_warm_resume_reinstalls_only_a_stale_trusted_bundle(self):
        self.assert_ready(self.setup())
        before = self.tree()
        message = 'Installed bundle is stale; run reviewed repository setup'
        # Setup matches this exact verify message; rewording it must update both.
        self.assertIn(f"raise ValueError('{message}')", (SOURCE / 'scripts/repo-hooks.py').read_text())
        stale = {'HOOK_VERIFY_ERROR': message}
        self.log.write_text('')
        self.assert_ready(self.setup('--session-hook', extra=stale))
        # The trust anchor is refreshed from origin before the trust-gated install.
        refresh = ['git', '-c', 'credential.interactive=false', '-c', 'http.lowSpeedLimit=1000',
                   '-c', 'http.lowSpeedTime=20', 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head',
                   '--no-auto-maintenance', 'origin', '+refs/heads/main:refs/remotes/origin/main']
        batch_ssh = 'ssh -o BatchMode=yes -o ConnectTimeout=20'

        def sequence():
            return [c if c[0] in ('git', 'git-env') else c[:2] for c in self.commands()
                    if c[0] in ('hooks', 'git', 'git-env') and c[1:3] != ['config', '--get']]

        self.assertEqual(sequence(), [['hooks', 'verify'], refresh, ['git-env', '0', batch_ssh], ['hooks', 'install']])
        self.assertNotIn(['npm', 'ci'], self.commands())
        self.assertEqual(self.tree(), before)
        # A user's own SSH command still wins over the non-interactive default.
        for extra, expected in (({'FIXTURE_SSH_CONFIG': 'ssh -i key'}, 'ssh -i key'),
                                ({'GIT_SSH_COMMAND': 'ssh -F cfg'}, 'ssh -F cfg')):
            with self.subTest(ssh=expected):
                self.log.write_text('')
                self.assert_ready(self.setup('--session-hook', extra={**stale, **extra}))
                self.assertIn(['git-env', '0', expected], self.commands())
        # An unreachable origin still reaches install, which compares against the local copy.
        self.log.write_text('')
        result = self.setup('--session-hook', extra={**stale, 'GIT_FAILURE': '128'})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Could not refresh origin/main', result.stderr)
        self.assertEqual(sequence(), [['hooks', 'verify'], refresh, ['git-env', '0', batch_ssh], ['hooks', 'install']])
        # Install still enforces trust: an untrusted current bundle fails the hook.
        result = self.setup('--session-hook', extra={**stale, 'HOOK_FAILURE': '17'})
        self.assertEqual(result.returncode, 17)
        self.assertEqual(self.tree(), before)
        # Any other verify failure, including a path that merely contains the
        # stale phrase, keeps failing without an install attempt.
        for error in ('Current source bundle is not trusted',
                      "[Errno 2] No such file or directory: '/x/versions/Installed bundle is stale/installation.json'"):
            with self.subTest(error=error):
                self.log.write_text('')
                result = self.setup('--session-hook', extra={'HOOK_VERIFY_ERROR': error})
                self.assertEqual(result.returncode, 1)
                self.assertIn(error, result.stderr)
                self.assertNotIn('install', [c[1] for c in self.commands() if c[0] == 'hooks'])
                self.assertNotIn('git', [c[0] for c in self.commands()])
                self.assertEqual(self.tree(), before)


class DelegatingCommandStandIn(unittest.TestCase):
    """Fixture bins keep a real rm when the caller PATH leads with a delegating stand-in.

    The stand-in execs the next rm on PATH and exits 127 when that PATH has no
    other rm. Symlinking the stand-in into an isolated fixture PATH is that case.
    """

    STAND_IN = '''#!/bin/sh
resolve() {
  /usr/bin/readlink -f "$1" 2>/dev/null || /bin/readlink -f "$1"
}
self=$(resolve "$0")
IFS=:
for dir in $PATH; do
  [ -n "$dir" ] || continue
  cand=$dir/rm
  [ -x "$cand" ] && [ ! -d "$cand" ] || continue
  [ "$(resolve "$cand")" = "$self" ] && continue
  exec "$cand" "$@"
done
echo "rm: command not found" >&2
exit 127
'''

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.saved_path = os.environ['PATH']
        self.addCleanup(self.restore_path)
        stand_in_dir = Path(scratch.name) / 'lead'
        self.stand_in = stand_in_dir / 'rm'
        write_executable(self.stand_in, self.STAND_IN)
        os.environ['PATH'] = str(stand_in_dir) + os.pathsep + self.saved_path

    def restore_path(self):
        os.environ['PATH'] = self.saved_path

    def exercise(self, case, method):
        try:
            case.setUp()
            linked = (case.bin / 'rm').resolve()
            self.assertNotEqual(linked, self.stand_in.resolve())
            doomed = case.root / 'doomed'
            doomed.mkdir()
            result = subprocess.run([str(case.bin / 'rm'), '-rf', str(doomed)],
                                    env=case.env, text=True, capture_output=True, check=False)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse(doomed.exists())
            getattr(case, method)()
        finally:
            case.doCleanups()

    def test_mise_and_session_bootstrap_still_run(self):
        self.exercise(PublicMiseBootstrap('test_verified_download_installs_once_without_global_config'),
                      'test_verified_download_installs_once_without_global_config')
        self.exercise(SessionBootstrap('test_fresh_setup_runs_mise_only_to_install_and_prints_one_path_line'),
                      'test_fresh_setup_runs_mise_only_to_install_and_prints_one_path_line')


class PytestSubtestReporting(unittest.TestCase):
    def test_two_failing_subcases_both_execute_report_and_clean_up(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'pytest.ini').write_text('[pytest]\n')
            fixture = root / 'test_subtest_contract.py'
            fixture.write_text(r'''import unittest
from pathlib import Path

class SubtestFailures(unittest.TestCase):
    def test_both_failures(self):
        events = Path(__file__).with_name('events.txt')
        def record(event):
            with events.open('a') as stream:
                stream.write(event + '\n')
        self.addCleanup(record, 'cleanup')
        for label in ('first', 'second'):
            with self.subTest(label=label):
                record(label)
                self.fail('failure-' + label)
        record('continued')
''')
            environment = {key: value for key, value in os.environ.items()
                           if not key.startswith('PYTEST_')}
            environment['PYTEST_DISABLE_PLUGIN_AUTOLOAD'] = '1'
            result = subprocess.run([
                sys.executable, '-I', '-m', 'pytest', '-q', '--noconftest',
                '-c', str(root / 'pytest.ini'), '--rootdir', str(root), str(fixture),
            ], cwd=root, env=environment, text=True, capture_output=True, check=False)
            output = result.stdout + result.stderr
            self.assertEqual(result.returncode, 1, output)
            self.assertEqual((root / 'events.txt').read_text().splitlines(),
                             ['first', 'second', 'continued', 'cleanup'])
            self.assertIn('failure-first', output)
            self.assertIn('failure-second', output)
            failures = [line for line in output.splitlines() if line.startswith('SUBFAILED')]
            self.assertEqual(len(failures), 2, output)
            self.assertIn("label='first'", failures[0])
            self.assertIn("label='second'", failures[1])
