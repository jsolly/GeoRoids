#!/usr/bin/env python3
"""Exercise this repository's setup and committing-tree hooks with real Git and an isolated home."""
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


class CommittingTree(unittest.TestCase):
    """Git runs .git-hooks from the working tree; each checkout's hooks gate that checkout."""

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name).resolve()
        self.root = self.scratch / 'repo'
        self.root.mkdir()
        config = self.scratch / 'fixture.gitconfig'
        config.write_text('[maintenance]\n    auto = false\n')
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(('GIT_', 'PYTHON'))}
        self.env.update(HOME=str(self.scratch), GIT_CONFIG_GLOBAL=str(config), GIT_CONFIG_NOSYSTEM='1',
                        GIT_AUTHOR_NAME='fixture', GIT_AUTHOR_EMAIL='fixture@example.invalid',
                        GIT_COMMITTER_NAME='fixture', GIT_COMMITTER_EMAIL='fixture@example.invalid')
        self.git('init', '-q', '-b', 'main')
        (self.root / 'gate').mkdir()
        shutil.copy2(SOURCE / 'gate/gate-lib.sh', self.root / 'gate/gate-lib.sh')
        floor = (SOURCE / '.git-hooks/pre-commit').read_text().splitlines()[1]
        (self.root / '.git-hooks').mkdir()
        # Each hook reports the tree it gates, its arguments and the refs Git gave it on stdin.
        for hook in ('pre-commit', 'pre-push'):
            write_executable(self.root / '.git-hooks' / hook, '#!/usr/bin/env bash\n' + floor + '''
set -euo pipefail
here="${BASH_SOURCE[0]}"
source "${here%/*}/../gate/gate-lib.sh"
gate_enter_committing_tree "${BASH_SOURCE[0]}" "$@"
printf 'root=%s\\n' "$ROOT"
printf 'args=%s\\n' "$*"
if [[ "${BASH_SOURCE[0]##*/}" == pre-push ]]; then while read -r line; do printf 'ref=%s\\n' "$line"; done; fi
''')
        (self.root / 'content.txt').write_text('baseline\n')
        self.git('add', '-A')
        self.git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'fixture baseline')
        self.git('config', '--local', 'core.hooksPath', '.git-hooks')

    def git(self, *args, root=None, check=True):
        return subprocess.run(['git', '-C', str(root or self.root), *args], env=self.env,
                              text=True, capture_output=True, check=check)

    def commit(self, root):
        (root / 'content.txt').write_text(f'changed in {root.name}\n')
        return self.git('commit', '-qam', 'change', root=root)

    def test_each_checkout_commits_through_its_own_hook(self):
        result = self.commit(self.root)
        self.assertIn(f'root={self.root}', result.stdout + result.stderr)
        linked = self.scratch / 'linked'
        self.git('worktree', 'add', '-qb', 'linked', str(linked))
        result = self.commit(linked)
        self.assertIn(f'root={linked}', result.stdout + result.stderr)

    def test_the_primary_absolute_hooks_path_hands_over_to_the_linked_worktree_hook(self):
        # Claude desktop writes the primary's hooksPath, made absolute, into each linked worktree.
        linked = self.scratch / 'linked-absolute'
        self.git('worktree', 'add', '-qb', 'linked-absolute', str(linked))
        (linked / '.git-hooks/pre-push').write_text((linked / '.git-hooks/pre-push').read_text() + 'echo linked-own-hook\n')
        refs = 'refs/heads/x ' + 'a' * 40 + ' refs/heads/x ' + '0' * 40 + '\n'
        result = subprocess.run([str(self.root / '.git-hooks/pre-push'), 'origin', 'url'], cwd=linked, env=self.env,
                                text=True, capture_output=True, input=refs)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, f'root={linked}\nargs=origin url\nref={refs.strip()}\nlinked-own-hook\n')

    def test_a_tree_without_the_hook_fails_loudly(self):
        other = self.scratch / 'other'
        other.mkdir()
        self.git('init', '-q', root=other)
        result = subprocess.run([str(self.root / '.git-hooks/pre-commit')], cwd=other, env=self.env,
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stderr, f'✗ {other} has no executable .git-hooks/pre-commit to gate its own tree\n')

    def test_the_tracked_pre_push_hands_its_arguments_to_the_committing_tree(self):
        text = (SOURCE / '.git-hooks/pre-push').read_text()
        self.assertIn('gate_enter_committing_tree "${BASH_SOURCE[0]}" "$@"', text)
        self.assertIn('scripts/security-scan.sh" pre-push', text)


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

    mise answers setup's calls (trust, install --locked, the --version check of an existing mise,
    ls --current --missing and env --shell bash); anything else exits 99. Its env puts the fixture's
    install directories first on PATH, as mise env does."""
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
elif args[:3] == ['ls', '--current', '--missing']:
    print(os.environ.get('FIXTURE_MISSING', ''), end='')
elif args == ['env', '--shell', 'bash']:
    paths = ':'.join(json.loads(os.environ['FIXTURE_BIN_PATHS']).values())
    print(f'export PATH="{paths}:$PATH"')
else:
    sys.exit(99)
''')
        # Setup's git calls point core.hooksPath at the tracked .git-hooks; this stand-in logs them and
        # keeps that one value.
        self.write_script(self.bin / 'git', '''#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if 'rev-parse' in args and args[-1] == '--git-common-dir':
    print(os.environ['FIXTURE_GIT_COMMON'])
    sys.exit(0)
with open(os.environ['SETUP_LOG'], 'a') as log:
    log.write(json.dumps(['git', *args]) + '\\n')
hooks = os.path.join(os.environ['FIXTURE_GIT_COMMON'], 'fixture-hooks-path')
if args == ['config', '--local', 'core.hooksPath', '.git-hooks']:
    with open(hooks, 'w') as stream:
        stream.write('.git-hooks')
elif args == ['config', '--local', '--get', 'core.hooksPath']:
    if not os.path.exists(hooks):
        sys.exit(1)
    print(open(hooks).read())
elif args == ['worktree', 'list', '--porcelain']:
    print('worktree ' + os.getcwd())
    for linked in json.loads(os.environ.get('FIXTURE_WORKTREES', '[]')):
        print('worktree ' + linked)
elif args[2:] == ['config', '--show-scope', '--get', 'core.hooksPath']:
    scoped = json.loads(os.environ.get('FIXTURE_WORKTREE_SCOPED', '[]'))
    print(('worktree' if args[1] in scoped else 'local') + '\\t.git-hooks')
elif args[2:] == ['config', '--worktree', 'core.hooksPath', '.git-hooks']:
    pass
else:
    sys.exit('Unexpected git operation')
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
    if os.environ.get('INSTALL_HOOKS_PATH'):
        (pathlib.Path(os.environ['FIXTURE_GIT_COMMON']) / 'fixture-hooks-path').write_text(os.environ['INSTALL_HOOKS_PATH'])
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

    def shims(self):
        """mise's shims directory under the fixture's HOME, with no MISE_DATA_DIR or XDG_DATA_HOME."""
        return self.root / '.local/share/mise/shims'

    def session_line(self):
        shims = self.shims()
        return f'case ":$PATH:" in *":{shims}:"*) ;; *) export PATH="{shims}:$PATH" ;; esac\n'

    def gate(self, *tools):
        """The gate's own tool step (gate_use_mise_tools) for tools."""
        return subprocess.run([str(self.bin / 'bash'), '-c', 'source gate/gate-lib.sh && gate_use_mise_tools "$@"',
                               'gate', *tools], cwd=self.root, env=self.env, text=True, capture_output=True)

    # What every run asks mise before it runs node or uv: whether either is missing, then its env.
    TOOL_CALLS = [['ls', '--current', '--missing', 'node', 'uv'], ['env', '--shell', 'bash']]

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
        # A warm resume compares the receipt without starting npm or the tree check, or installing a tool.
        self.assertEqual([c for c in self.commands() if c[0] == 'npm'], [])
        self.assertEqual(self.mise_calls(), self.TOOL_CALLS)
        # A warm resume's only git calls point core.hooksPath at the tracked hooks; nothing is fetched.
        self.assertEqual([c for c in self.commands() if c[0] == 'git'], self.hooks_path_calls(self.root))

    def test_fresh_setup_runs_mise_only_to_install_and_prints_one_path_line(self):
        for run in range(2):
            with self.subTest(run=run):
                self.log.write_text('')
                result = self.setup()
                self.assert_ready(result)
                self.assertEqual(self.mise_calls(), [['trust', str(self.root / '.mise.toml')], ['install', '--locked'],
                                                     *self.TOOL_CALLS])
                self.assertIn(['npm', 'ci'], self.commands())
                self.assertEqual(result.stdout.splitlines()[-1], f'export PATH="{self.shims()}:$PATH"')
                self.assertEqual(result.stdout.count('export PATH='), 1)
        # The gate, from a plain shell, finds the same tools through mise.
        gate = self.gate('node', 'uv')
        self.assertEqual(gate.returncode, 0, gate.stderr)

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
        # The line puts mise's shims first once, however often a shell sources it.
        sourced = subprocess.run([str(self.bin / 'bash'), '-c', f'. {warm_env}; . {warm_env}; printf %s "$PATH"'],
                                 env=self.env, text=True, capture_output=True)
        self.assertEqual(sourced.stdout, f'{self.shims()}:{self.env["PATH"]}')

    def test_warm_session_with_a_missing_tool_fails_without_installing(self):
        self.assert_ready(self.setup())
        before = self.tree()
        session_env = self.root / 'claude-session-env'
        session_env.write_text('')
        self.log.write_text('')
        # mise.lock pins a tool this host has not installed: the warm hook stops; it never installs.
        result = self.setup('--session-hook', extra={'CLAUDE_ENV_FILE': str(session_env),
                                                     'FIXTURE_MISSING': f'node  {self.NODE}\n'})
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn(f'✗ mise.lock pins these tools, but they are not installed:\nnode  {self.NODE}\n', result.stderr)
        self.assertIn('npm run dev:kill, then run bash scripts/setup-agent-environment.sh explicitly', result.stderr)
        self.assertNotIn('Repository environment ready', result.stdout)
        self.assertEqual(session_env.read_text(), '')
        self.assertEqual(self.commands()[:3], self.hooks_path_calls(self.root))
        self.assertEqual(self.mise_calls(), self.TOOL_CALLS[:1])
        self.assertEqual([c for c in self.commands() if c[0] == 'npm'], [])
        self.assertEqual(self.tree(), before)
        # Explicit setup installs the locked tools, and the warm hook then registers the session line.
        self.log.write_text('')
        self.assert_ready(self.setup())
        self.assertIn(['install', '--locked'], self.mise_calls())
        self.assert_ready(self.setup('--session-hook', extra={'CLAUDE_ENV_FILE': str(session_env)}))
        self.assertEqual(session_env.read_text(), self.session_line())

    def test_a_tool_mise_does_not_put_on_path_stops_setup_before_npm_runs(self):
        # A .mise.toml without uv: setup runs uv itself, so it stops with setup's fix before npm ci.
        self.env['FIXTURE_BIN_PATHS'] = json.dumps({'node': str(self.node / 'bin')})
        session_env = self.root / 'claude-session-env'
        result = self.setup(extra={'CLAUDE_ENV_FILE': str(session_env)})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('✗ uv is not on PATH. Fix: bash scripts/setup-agent-environment.sh, which installs mise and the '
                      'mise.lock tools\n', result.stderr)
        self.assertFalse(session_env.exists())
        self.assertNotIn(['npm', 'ci'], self.commands())
        self.assertNotIn('export PATH=', result.stdout)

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
        """Git runs the tracked hooks; nothing after that ran, and one message names all that needs root.

        reasons maps each command line sudo refused, joined by spaces, to the message sudo gave."""
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertEqual([c for c in self.commands() if c[0] == 'git'], self.hooks_path_calls(self.root))
        # sudo -n -l runs nothing, so no command that needs root, and no download or tool, ran.
        self.assertEqual([c for c in self.commands() if c[0] in ('apt-get', 'install', 'true', 'mise', 'npm', 'curl')], [])
        self.assertEqual([c for c in self.commands() if c[0] == 'sudo'], sudo_probes)
        self.assertFalse((self.root / 'node_modules').exists())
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
        # Without the mise.lock Node's own npm, PATH's next npm does not belong to that installation.
        own_npm = self.node / 'bin/npm'
        own_npm.unlink()
        self.write_script(self.bin / 'npm', self.NPM)
        result = self.setup('--session-hook')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f'npm ({self.bin / "npm"}) does not belong to the mise.lock Node installation {self.node}', result.stderr)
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
        self.assertIn(f'the mise.lock node is at an unexpected path: {elsewhere}/node', result.stderr)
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

    def test_each_run_points_git_at_the_tracked_hooks_in_every_worktree(self):
        linked = str(self.root / 'linked')
        scoped = {'FIXTURE_WORKTREES': json.dumps([linked]), 'FIXTURE_WORKTREE_SCOPED': json.dumps([linked])}
        for args in ((), ('--session-hook',)):
            with self.subTest(args=args):
                self.log.write_text('')
                self.assert_ready(self.setup(*args, extra=scoped))
                calls = [c for c in self.commands() if c[0] == 'git']
                self.assertEqual(calls[:5], [
                    *self.hooks_path_calls(self.root),
                    ['git', '-C', linked, 'config', '--show-scope', '--get', 'core.hooksPath'],
                    ['git', '-C', linked, 'config', '--worktree', 'core.hooksPath', '.git-hooks']])
                self.assertEqual((self.root / '.git/fixture-hooks-path').read_text(), '.git-hooks')

    def test_an_install_that_changes_hooks_path_fails_loudly(self):
        result = self.setup(extra={'INSTALL_HOOKS_PATH': '/elsewhere/hooks'})
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn('✗ core.hooksPath is /elsewhere/hooks after the installs, not .git-hooks: a lifecycle script changed it.',
                      result.stderr)
        self.assertNotIn('Repository environment ready', result.stdout)

    @staticmethod
    def hooks_path_calls(root):
        return [['git', 'config', '--local', 'core.hooksPath', '.git-hooks'],
                ['git', 'worktree', 'list', '--porcelain'],
                ['git', '-C', str(root), 'config', '--show-scope', '--get', 'core.hooksPath']]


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
