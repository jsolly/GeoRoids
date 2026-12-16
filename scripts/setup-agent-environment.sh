#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
set -euo pipefail
session_hook=false
case "$#:$*" in
  0:) ;;
  1:--session-hook) session_hook=true ;;
  *) echo "Usage: $0 [--session-hook]" >&2; exit 2 ;;
esac
here="${BASH_SOURCE[0]}"
[[ "$here" == */* ]] || here="./$here"
root="$(CDPATH='' cd -- "${here%/*}/.." && pwd -P)"
cd "$root"
[[ -f package-lock.json ]] || { echo 'package-lock.json is required for repository setup.' >&2; exit 1; }
[[ ! -L node_modules ]] || { echo 'node_modules must belong to this checkout; symlinked dependencies are refused.' >&2; exit 1; }
# shellcheck source=/dev/null
source gate/gate-lib.sh
# When PATH has no mise, install_public_mise renames its verified download to mise_staged and runs
# mise_install, as root when this user cannot write mise_destination. Setup asks sudo about that
# exact command line before any download, so the staged path is fixed and sudoers can name it.
mise_destination='/usr/local/bin/mise'
mise_staged="$HOME/.cache/georoids-setup/verified-mise"
mise_install=(install -m 0755 "$mise_staged" "$mise_destination")
# The prefix for commands that need root, set once before any package or tool step: empty as
# root, sudo -n when sudo's policy permits each such command line. Without either, setup has
# refused by then.
as_root=()

# A fresh Linux cloud image may not have the public tool manager. Install only
# this pinned, checksum-verified upstream binary; never pipe a remote script to a shell.
install_public_mise() (
  existing="$(command -v mise 2>/dev/null || true)"
  if [[ -n "$existing" && -x "$existing" ]]; then
    "$existing" --version >/dev/null
    exit 0
  fi
  local_version=2026.9.12
  destination="$mise_destination"
  case "$(uname -s) $(uname -m)" in
    'Linux x86_64') asset="mise-v${local_version}-linux-x64"; expected=e79ae57945034903aee8aa2ea66b4c7ca9cd4f4edd5a8a78a589cbae6d0f428a ;;
    'Linux aarch64' | 'Linux arm64') asset="mise-v${local_version}-linux-arm64"; expected=f344c6961190ed2f68e595ed7cb4f03c36c17812bd608886bec799a3082180ff ;;
    *) echo 'Install mise on this host, then rerun repository setup. See docs/development.md.' >&2; exit 1 ;;
  esac
  [[ ! -e "$destination" && ! -L "$destination" ]] || { echo 'A mise destination already exists outside PATH; inspect it before setup.' >&2; exit 1; }
  # Downloaded and verified beside mise_staged, so the rename below puts it there whole.
  mkdir -p "$(dirname "$mise_staged")"
  scratch="$(mktemp -d "$(dirname "$mise_staged")/mise-download.XXXXXX")"
  trap 'rm -rf "$scratch"; rm -f "$mise_staged"' EXIT
  curl --fail --silent --show-error --location --retry 3 \
    "https://github.com/jdx/mise/releases/download/v${local_version}/${asset}" -o "$scratch/mise"
  bash "$root/scripts/repo-python.sh" -c \
    'import hashlib, pathlib, sys; actual = hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest(); sys.exit(0 if actual == sys.argv[2] else "Downloaded mise checksum does not match the repository pin")' \
    "$scratch/mise" "$expected"
  chmod 0755 "$scratch/mise"
  "$scratch/mise" --version >/dev/null
  mv -f "$scratch/mise" "$mise_staged"
  # The command line setup asked sudo about, which installs from mise_staged.
  if [[ -w "$(dirname "$destination")" ]]; then
    "${mise_install[@]}"
  else
    "${as_root[@]}" "${mise_install[@]}"
  fi
  command -v mise >/dev/null || { echo "mise was installed in $(dirname "$destination"); put that directory on PATH before retrying setup." >&2; exit 1; }
)

# mise's shims directory. Shims run each tool at the version the current checkout's .mise.toml and
# mise.lock pin, so a new shell that puts it first on PATH runs the locked tools.
mise_shims="${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}/shims"

# Claude Code sources $CLAUDE_ENV_FILE before each later Bash command of the session, so setup adds
# one guarded line there that puts mise's shims first on PATH.
register_session_env() {
  local line lines=()
  [[ -n "${CLAUDE_ENV_FILE:-}" ]] || return 0
  # shellcheck disable=SC2016  # $PATH expands when the line runs, not here
  lines+=("$(printf 'case ":$PATH:" in *":%s:"*) ;; *) export PATH="%s:$PATH" ;; esac' "$mise_shims" "$mise_shims")")
  [[ -z "$wiki_media_python" ]] || lines+=("$(printf 'export WIKI_MEDIA_PYTHON=%q' "$wiki_media_python")")
  for line in "${lines[@]}"; do
    grep -qxF -e "$line" "$CLAUDE_ENV_FILE" 2>/dev/null && continue
    printf '%s\n' "$line" >>"$CLAUDE_ENV_FILE"
    echo "Appended '$line' to $CLAUDE_ENV_FILE."
  done
}

# Git runs .git-hooks straight from each checkout's working tree: a relative hooksPath resolves against
# the tree running the hook, so every linked worktree runs its own. A worktree-scoped value (Claude desktop
# writes one) gets the same setting.
use_tracked_hooks() {
  local line worktree scoped
  git config --local core.hooksPath .git-hooks
  while IFS= read -r line; do
    [[ "$line" == worktree\ * ]] || continue
    worktree="${line#worktree }"
    scoped="$(git -C "$worktree" config --show-scope --get core.hooksPath 2>/dev/null)" || continue
    [[ "$scoped" != worktree$'\t'* ]] || git -C "$worktree" config --worktree core.hooksPath .git-hooks
  done < <(git worktree list --porcelain)
}

# The pinned Pillow Python that scripts/wiki-media.ts encodes GIFs with (WIKI_MEDIA_PYTHON): one
# virtual environment per requirements file, shared by this user's checkouts, made with the
# mise.lock uv from the hash-pinned wheels in scripts/wiki-media-requirements.txt. It appears at
# its final path only once complete. Each step returns on failure, because a caller's || turns
# off errexit inside it.
wiki_media_python=''
prepare_wiki_media_python() {
  local digest venv staging base
  digest="$(git hash-object scripts/wiki-media-requirements.txt)" || return 1
  venv="${XDG_CACHE_HOME:-$HOME/.cache}/georoids-setup/wiki-media-python-${digest:0:16}"
  wiki_media_python="$venv/bin/python"
  [[ -x "$wiki_media_python" ]] && return 0
  base="$(bash scripts/repo-python.sh -c 'import sys; print(sys.executable)')" || return 1
  staging="$venv.partial"
  rm -rf "$staging" && mkdir -p "${venv%/*}" || return 1
  uv venv --quiet --no-python-downloads --python "$base" "$staging" || return 1
  uv pip install --quiet --python "$staging/bin/python" --require-hashes --only-binary :all: \
    -r scripts/wiki-media-requirements.txt || return 1
  mv "$staging" "$venv" || return 1
  echo "Prepared the Wiki media Python at $wiki_media_python."
}

# A successful npm ci binds the dependency tree to its inputs and runtime.
# npm's hidden lock alone does not prove that the current tree still matches it.
# Verification reads the runtime identity from mise.lock's Node installation (the caller ran
# gate_use_mise_tools node first) and leaves the complete npm ls tree check to the write: a new
# cloud session's disk is slow, and starting node and npm pages in thousands of blocks.
dependency_receipt() { # <verify|write>
  local node
  node="$(type -P node)" || { echo 'Dependency setup verification failed: node is not on PATH' >&2; return 1; }
  bash scripts/repo-python.sh - "$1" "$node" <<'PYTHON'
import hashlib
import json
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys

receipt = Path('node_modules/.georoids-setup.json')

def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def node_runtime(prefix):
    # Same value as node -p [process.version, process.versions.modules, process.platform, process.arch].
    # Identity comes from the installation's header and this host, so a damaged node
    # binary or one built for another architecture under emulation is not detected.
    header = (prefix / 'include/node/node_version.h').read_text()
    def define(name):
        return re.search(rf'^#define {name} (\d+)$', header, re.M).group(1)
    version = 'v' + '.'.join(define(f'NODE_{part}_VERSION') for part in ('MAJOR', 'MINOR', 'PATCH'))
    system = {'Linux': 'linux', 'Darwin': 'darwin'}[platform.system()]
    arch = {'x86_64': 'x64', 'aarch64': 'arm64', 'arm64': 'arm64'}[platform.machine()]
    return json.dumps([version, define('NODE_MODULE_VERSION'), system, arch], separators=(',', ':'))

try:
    inputs = {name: digest(name) for name in (
        'package.json', 'package-lock.json', '.npmrc', '.mise.toml', 'mise.lock', '.nvmrc')}
    hidden_lock = Path('node_modules/.package-lock.json')
    packages = json.loads(hidden_lock.read_text())['packages']
    manifests = {}
    for name in packages:
        path = Path(name)
        if not path.parts or path.parts[0] != 'node_modules' or '..' in path.parts:
            raise ValueError('Invalid installed package path')
        manifests[name] = digest(path / 'package.json')
    node = Path(sys.argv[2])
    if not node.is_absolute() or node.name != 'node' or node.parent.name != 'bin':
        raise ValueError(f'the mise.lock node is at an unexpected path: {node}')
    prefix = node.resolve(strict=True).parents[1]
    # The npm on PATH must be the one bundled with this Node; its manifest carries npm --version.
    npm = shutil.which('npm')
    if npm is None or prefix not in Path(npm).resolve(strict=True).parents:
        raise ValueError(f'npm ({npm}) does not belong to the mise.lock Node installation {prefix}')
    npm_version = json.loads((prefix / 'lib/node_modules/npm/package.json').read_text())['version']
    current = {'version': 2, 'inputs': inputs, 'runtime': node_runtime(prefix), 'npm': npm_version,
               'installedLock': digest(hidden_lock), 'manifests': manifests}
    if sys.argv[1] == 'verify' and json.loads(receipt.read_text()) != current:
        raise ValueError('Dependency inputs, runtime or installed packages changed')
    if sys.argv[1] == 'write':
        subprocess.run([npm, 'ls', '--all', '--include=dev', '--include=optional', '--include=peer'],
                       check=True, stdout=subprocess.DEVNULL)
        receipt.write_text(json.dumps(current, sort_keys=True) + '\n')
except (OSError, ValueError, KeyError, TypeError, AttributeError, IndexError, RuntimeError,
        subprocess.CalledProcessError) as error:
    print(f'Dependency setup verification failed: {error}', file=sys.stderr)
    sys.exit(1)
PYTHON
}

# A warm hook must not reinstall dependencies or tools beneath a running service.
# An old or incomplete tree needs a deliberate repair after its services stop.
if $session_hook && [[ -e node_modules || -L node_modules ]]; then
  use_tracked_hooks
  # The mise.lock tools, as the gate will find them; a missing tool needs the explicit setup below,
  # which installs it.
  if ! ROOT="$root" gate_use_mise_tools node uv || ! dependency_receipt verify; then
    echo "Stop this checkout's services with npm run dev:kill, then run bash scripts/setup-agent-environment.sh explicitly to repair the mise tools and dependencies." >&2
    exit 1
  fi
  [[ -e .env ]] || touch .env
  # Wiki media is optional work, so a failed download warns instead of failing the session.
  prepare_wiki_media_python || {
    wiki_media_python=''
    echo 'Could not prepare the Wiki media Python; run bash scripts/setup-agent-environment.sh before npm run wiki:media.' >&2
  }
  register_session_env
  echo 'Repository environment ready; existing dependencies verified without reinstalling.'
  exit 0
fi

# Hooks go first: a checkout whose setup stops below still gates every commit (which then fails
# closed) instead of committing ungated.
use_tracked_hooks
# Privilege is decided once, here, before any package, download or tool step. Two steps can need
# root: APT, when pkg-config cannot find the canvas build libraries, and installing mise, when
# PATH has none and this user cannot write its destination. Without root, or sudo whose policy
# permits each exact command line those steps run, setup refuses with one message naming all of
# them, so no APT, tool or dependency work is left half done.
# The canvas package builds against these; docs/development.md names the same list.
native_packages=(libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev libpixman-1-dev build-essential pkg-config python3)
# Each command line root runs is one array, asked about and then run, so the two cannot differ.
apt_update=(apt-get update -qq)
apt_install=(apt-get install -y --no-install-recommends "${native_packages[@]}")
need_apt=false
need_mise=false
if [[ "$(uname -s)" == Linux ]]; then
  pkg-config --exists cairo pangocairo librsvg-2.0 pixman-1 2>/dev/null || need_apt=true
  # install_public_mise's own test for an existing mise, then for the destination it writes.
  existing_mise="$(command -v mise 2>/dev/null || true)"
  [[ -n "$existing_mise" && -x "$existing_mise" ]] || [[ -w "$(dirname "$mise_destination")" ]] || need_mise=true
fi
# Adds a command line root would run to the refusal's steps. Without running it, sudo -l exits 0
# only when sudo's policy permits that exact command line, so sudoers limited to these lines
# qualify. When sudo refuses, its reason goes under the line: no matching rule, no rule at all, a
# password or terminal it needs, a broken sudoers file or a missing command each need a different
# remedy. sudo prints each of those but the first: a user with some rule is told only by status 1.
ask_sudo() { # <name of the command line's array>
  local -n argv="$1"
  local reason status=0
  steps+="      ${argv[*]}"$'\n'
  $has_sudo || return 0
  reason="$(sudo -n -l "${argv[@]}" 2>&1 >/dev/null)" || status=$?
  ((status != 0)) || return 0
  sudo_permits_each=false
  if [[ -z "$reason" ]]; then
    reason="sudo exited $status without a message"
    ((status != 1)) || reason='no sudoers rule permits it (sudo exited 1 without a message)'
  fi
  steps+="        sudo -n -l refused it: ${reason//$'\n'/$'\n'          }"$'\n'
}
if { $need_apt || $need_mise; } && [[ "$(id -u)" != 0 ]]; then
  has_sudo=false
  if command -v sudo >/dev/null 2>&1; then has_sudo=true; fi
  sudo_permits_each=$has_sudo
  steps=''
  if $need_apt; then
    steps+='  - apt-get: pkg-config finds no Cairo, Pango, librsvg or pixman, the native canvas build libraries. As root, setup runs:'$'\n'
    ask_sudo apt_update
    ask_sudo apt_install
  fi
  if $need_mise; then
    steps+="  - install: PATH has no mise, and this user cannot write $(dirname "$mise_destination"), where setup puts it. As root, setup runs:"$'\n'
    ask_sudo mise_install
    # The refusal offers sudoers rules as a remedy, so it must say this one cannot be narrow.
    steps+="        Even the exact rule for this line is as good as root (docs/development.md says why):"$'\n'
    steps+="        grant it only to a user you would trust with root, or preprovision mise."$'\n'
  fi
  if ! $sudo_permits_each; then
    {
      if $has_sudo; then
        echo '✗ Setup needs root for each step below, but this user is not root, and sudo -n -l does not permit every command line named.'
      else
        echo '✗ Setup needs root for each step below, but this user is not root and has no sudo.'
      fi
      printf '%s' "$steps"
      provide=()
      if $need_apt; then provide+=('those packages'); fi
      if $need_mise; then provide+=('mise on PATH'); fi
      echo '  Git runs the tracked hooks; no package or tool was downloaded or installed. Supported paths:'
      echo '  rerun this setup as root, give this user sudoers rules for exactly the command lines above,'
      echo "  or preprovision the image or the cloud environment's setup script with ${provide[0]}${provide[1]:+ and ${provide[1]}};"
      echo '  then rerun bash scripts/setup-agent-environment.sh.'
      echo '  See docs/development.md.'
    } >&2
    exit 1
  fi
  as_root=(sudo -n)
fi
if $need_apt; then
  "${as_root[@]}" "${apt_update[@]}"
  "${as_root[@]}" "${apt_install[@]}"
fi
install_public_mise
mise trust "$root/.mise.toml"
mise install --locked
# Setup itself runs node and uv at their mise.lock versions, as the gate does.
ROOT="$root" gate_use_mise_tools node uv
# A failed repair must never leave an old success receipt behind.
rm -f node_modules/.georoids-setup.json
npm ci
dependency_receipt write
# The local server's --env-file requires a file; never replace existing settings.
[[ -e .env ]] || touch .env
# Installs run lifecycle scripts; fail loudly if one pointed Git at other hooks.
hooks_path="$(git config --local --get core.hooksPath || true)"
[[ "$hooks_path" == .git-hooks ]] || { printf '✗ core.hooksPath is %q after the installs, not .git-hooks: a lifecycle script changed it. Fix: remove that script, then rerun bash scripts/setup-agent-environment.sh\n' "$hooks_path" >&2; exit 1; }
prepare_wiki_media_python || { echo '✗ could not prepare the Wiki media Python from scripts/wiki-media-requirements.txt' >&2; exit 1; }
register_session_env
echo 'Repository environment ready; no private configuration repository is required.'
echo "Activate mise in your shell (mise activate), or put its shims first on PATH in each new shell,"
echo "and export the Wiki media Python for npm run wiki:media:"
printf 'export WIKI_MEDIA_PYTHON=%q\n' "$wiki_media_python"
# shellcheck disable=SC2016  # the printed line keeps $PATH for the shell that runs it
printf 'export PATH="%s:$PATH"\n' "$mise_shims"
