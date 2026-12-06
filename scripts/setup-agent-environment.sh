#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
set -euo pipefail
session_hook=false
case "$#:$*" in
  0:) ;;
  1:--session-hook) session_hook=true ;;
  *) echo "Usage: $0 [--session-hook]" >&2; exit 2 ;;
esac
# Builtins only until gate_refuse_mise_shims: nothing found on PATH, git included, runs before it, and
# loading gate-lib runs nothing.
here="${BASH_SOURCE[0]}"
[[ "$here" == */* ]] || here="./$here"
root="$(CDPATH='' cd -- "${here%/*}/.." && pwd -P)"
cd "$root"
[[ -f package-lock.json ]] || { echo 'package-lock.json is required for repository setup.' >&2; exit 1; }
[[ ! -L node_modules ]] || { echo 'node_modules must belong to this checkout; symlinked dependencies are refused.' >&2; exit 1; }
# shellcheck source=/dev/null
source gate/gate-lib.sh
# The gate refuses a shims directory on PATH, by name or as the same directory as mise's own; stop
# before running anything else, hooks included.
gate_refuse_mise_shims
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

# mise runs only here, at install time. Every mise call that loads a config writes
# $MISE_STATE_DIR/tracked-configs, so hooks, gates and scripts never call it: they run each tool from
# the install directory recorded below (gate_use_pinned_tools in gate/gate-lib.sh).
# A tool's name and version come from .mise.toml and mise.lock, which a pull request can change, so
# every line here prints them escaped: TOML strings can hold C1 controls such as U+009B (CSI).
pin_label() { # <tool> <version>
  printf '%q@%q' "$1" "$2"
}

# What to do about a pinned tool's install that setup refused, after "Fix: ": delete mise's version root
# for it, so a rerun reinstalls it, when <path> lies inside that root; otherwise nothing setup can name
# is safe to delete. A root that is a link (mise link) is removed as a link: deleting through it would
# delete the install it points to.
reinstall_fix() { # <tool> <version> <path>
  local installs="${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}/installs"
  local own="$installs/$1/$2"
  if [[ -L "$own" ]] && [[ "$3" == "$own" || "$3" == "$own"/* ]]; then
    printf 'remove the link %q (not its target), then rerun bash scripts/setup-agent-environment.sh, which reinstalls %s' "$own" "$(pin_label "$1" "$2")"
  elif [[ "$3" == "$own" || "$3" == "$own"/* ]]; then
    printf 'delete %q, then rerun bash scripts/setup-agent-environment.sh, which reinstalls %s' "$own" "$(pin_label "$1" "$2")"
  else
    printf '%q is outside %q, the %s install directory under the data directory setup reads (MISE_DATA_DIR, else XDG_DATA_HOME/mise, else ~/.local/share/mise); set MISE_DATA_DIR to the data directory mise installs into, then rerun bash scripts/setup-agent-environment.sh' "$3" "$own" "$(pin_label "$1" "$2")"
  fi
}

record_pinned_tools() (
  local platform tool version label paths dir found shown fix dir_fix record_fix
  local -a tools listed recorded=() dirs=()
  local -A seen=()
  case "$(uname -s) $(uname -m)" in
    'Linux x86_64') platform=linux-x64 ;;
    'Linux aarch64' | 'Linux arm64') platform=linux-arm64 ;;
    'Darwin arm64') platform=macos-arm64 ;;
    *) echo "✗ setup has no platform for $(uname -s) $(uname -m). Fix: run setup on linux-x64, linux-arm64 or macos-arm64; to support this platform, add it to this case in scripts/setup-agent-environment.sh, to lockfile_platforms in .mise.toml (then mise lock) and to gate__verify_gitleaks_bin's GATE_GITLEAKS_BIN_SHA256_* hashes in gate/gate-lib.sh" >&2; exit 1 ;;
  esac
  # Every tool .mise.toml names, bare or quoted, from its [tools] table, in that order.
  mapfile -t tools < <(awk '
    /^\[/ { inside = ($0 == "[tools]"); next }
    inside && match($0, /^("[^"]+"|[A-Za-z0-9_.:\/-]+)[ \t]*=/) {
      key = substr($0, 1, RLENGTH); sub(/[ \t]*=$/, "", key); gsub(/"/, "", key); print key
    }' .mise.toml)
  ((${#tools[@]} > 0)) || { printf '✗ .mise.toml names no tools. Fix: list each pinned tool as name = "version" under a [tools] header in .mise.toml (git -C %q diff -- .mise.toml shows local edits)\n' "$root" >&2; exit 1; }
  for tool in "${tools[@]}"; do
    # A tool with no lock entry fails here; one without this platform's build was not installed.
    version="$(gate__locked_version "$root" "$tool")"
    label="$(pin_label "$tool" "$version")"
    if ! grep -qxF -e "[tools.$tool.\"platforms.$platform\"]" -e "[tools.\"$tool\".\"platforms.$platform\"]" mise.lock; then
      printf '• %q %q: mise.lock has no %s build; not installed on this host\n' "$tool" "$version" "$platform"
      continue
    fi
    paths="$(mise bin-paths "$tool")"
    mapfile -t listed <<<"$paths"
    found=""
    # Each directory is checked before anything in it runs.
    for dir in "${listed[@]}"; do
      # A missing directory is a broken install, which a reinstall repairs; a name no PATH can carry, or
      # a shims directory, comes from the data directory.
      if [[ "$dir" != /* || ! -d "$dir" ]]; then
        dir_fix="($label, as mise bin-paths printed it). Fix: $(reinstall_fix "$tool" "$version" "$dir")"
      else
        dir_fix="($label, as mise bin-paths printed it). Fix: point MISE_DATA_DIR at a plain absolute directory that is not a shims directory, then rerun bash scripts/setup-agent-environment.sh"
      fi
      gate__check_pinned_dir "$dir" "$dir_fix" || exit 1
      [[ ! -x "$dir/$tool" ]] || found="$dir/$tool"
      [[ -n "${seen[$dir]:-}" ]] || { seen[$dir]=1; dirs+=("$dir"); }
    done
    if [[ -z "$found" ]]; then
      printf -v shown ' %q' "${listed[@]}"
      printf '✗ no executable %q in the %s install directories:%s. Fix: %s\n' "$tool" "$label" "$shown" "$(reinstall_fix "$tool" "$version" "${listed[0]}")" >&2
      exit 1
    fi
    fix="$(reinstall_fix "$tool" "$version" "$found")"
    # gitleaks is also checked against gate-lib's release hashes: while they disagree with the pin, a
    # reinstall only reinstalls the same refused release.
    [[ "$tool" != gitleaks ]] ||
      fix="first make the gitleaks pin in .mise.toml and mise.lock agree with GATE_GITLEAKS_VERSION and its GATE_GITLEAKS_BIN_SHA256_* hashes in gate/gate-lib.sh; if they already agree, $fix"
    gate__require_locked_version "$root" "$tool" "$found" "(the $label install). Fix: $fix" || exit 1
    recorded+=("$tool")
  done
  # An empty record would put nothing first on PATH while setup reported success.
  ((${#dirs[@]} > 0)) || { echo "✗ no pinned tool in mise.lock has a $platform build, so there is nothing to record. Fix: add $platform to lockfile_platforms in .mise.toml, run 'mise lock', then rerun setup" >&2; exit 1; }
  # Each tool checked above in its own directory must also be the one the gate finds with the whole
  # record first on PATH; setup refuses, and removes, a record the gate would refuse. Its refusals end
  # with this fix, not the default one that reruns setup. The copy the gate would run sits in another
  # tool's install directory, so deleting either tool's version root is not known to remove it.
  record_fix="(in the record setup just wrote). Fix: remove the tool copy named on the refusal line from the install directory that holds it, then rerun bash scripts/setup-agent-environment.sh"
  gate_record_pinned_tools "$root" "$record_fix" "${recorded[@]}" -- "${dirs[@]}" || exit 1
)

# Claude Code sources $CLAUDE_ENV_FILE before each later Bash command of the session, so setup adds
# one guarded line there that puts the recorded pinned tools first on PATH: no shims, no mise call.
register_session_env() { # <pinned PATH prefix>
  local line
  [[ -n "${CLAUDE_ENV_FILE:-}" ]] || return 0
  # shellcheck disable=SC2016  # $PATH expands when the line runs, not here
  line="$(printf 'case ":$PATH:" in *":%s:"*) ;; *) export PATH="%s:$PATH" ;; esac' "$1" "$1")"
  grep -qxF -e "$line" "$CLAUDE_ENV_FILE" 2>/dev/null && return 0
  printf '%s\n' "$line" >>"$CLAUDE_ENV_FILE"
  echo "Appended the pinned-tools PATH line to $CLAUDE_ENV_FILE."
}

# A successful npm ci binds the dependency tree to its inputs and runtime.
# npm's hidden lock alone does not prove that the current tree still matches it.
# Verification reads the runtime identity from the recorded Node installation (the caller ran
# gate_use_pinned_tools node first) and leaves the complete npm ls tree check to the write: a new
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
        raise ValueError(f'the recorded node is at an unexpected path: {node}')
    prefix = node.resolve(strict=True).parents[1]
    # The npm on PATH must be the one bundled with this Node; its manifest carries npm --version.
    npm = shutil.which('npm')
    if npm is None or prefix not in Path(npm).resolve(strict=True).parents:
        raise ValueError(f'npm ({npm}) does not belong to the recorded Node installation {prefix}')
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
  # A cached cloud environment keeps hooks installed from the bundle reviewed when it
  # was built. Reinstall only that stale case; install refuses a bundle not yet trusted.
  hooks_rc=0
  hooks_out="$(bash scripts/repo-python.sh scripts/repo-hooks.py verify --root "$root" 2>&1)" || hooks_rc=$?
  if ((hooks_rc == 0)); then
    printf '%s\n' "$hooks_out"
  elif [[ "$hooks_out" == 'repo-hooks: Installed bundle is stale; run reviewed repository setup' ]]; then
    echo 'Installed hooks predate the trusted current bundle; reinstalling them' >&2
    # Cloud environments check out the session commit without updating origin/main,
    # so refresh that trust anchor before install compares the bundle against it.
    # A session hook must never wait on a credential, passphrase or host-key prompt;
    # a user's own SSH command or core.sshCommand still takes precedence.
    ssh_command="${GIT_SSH_COMMAND:-$(git config --get core.sshCommand || echo 'ssh -o BatchMode=yes -o ConnectTimeout=20')}"
    GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="$ssh_command" \
      git -c credential.interactive=false -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=20 \
      fetch --quiet --no-tags --no-write-fetch-head --no-auto-maintenance origin \
      '+refs/heads/main:refs/remotes/origin/main' ||
      echo 'Could not refresh origin/main; install compares against the local copy' >&2
    bash scripts/repo-python.sh scripts/repo-hooks.py install --root "$root"
  else
    printf '%s\n' "$hooks_out" >&2
    exit "$hooks_rc"
  fi
  # The tools this checkout's record names, as the gate will find them; a stale or missing record
  # needs the explicit setup below, which installs them.
  if ! ROOT="$root" gate_use_pinned_tools node uv || ! dependency_receipt verify; then
    echo "Stop this checkout's services with npm run dev:kill, then run bash scripts/setup-agent-environment.sh explicitly to repair the pinned tools and dependencies." >&2
    exit 1
  fi
  [[ -e .env ]] || touch .env
  register_session_env "$GATE_PINNED_PATH"
  echo 'Repository environment ready; existing dependencies verified without reinstalling.'
  exit 0
fi

# Installation validates the complete reviewed bundle before writing hook state.
# It runs no dependency lifecycle script. Unreviewed setup cannot upgrade hooks.
# Hooks go first: registration is complete on its own, and a checkout whose setup stops
# below still gates every commit (which then fails closed) instead of committing ungated.
bash scripts/repo-python.sh scripts/repo-hooks.py install --root "$root"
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
      echo '  Hooks are registered; no package or tool was downloaded or installed. Supported paths:'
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
record_pinned_tools
# From here on, setup runs the tools as everything else does: from the record, never through mise.
# Setup itself runs node and uv, so .mise.toml must pin both with a build for this platform.
ROOT="$root" gate_use_pinned_tools --hint "(setup runs node and uv from the record it just wrote). Fix: pin node and uv in .mise.toml and mise.lock, each with a build for this platform, then rerun bash scripts/setup-agent-environment.sh" node uv || exit 1
pinned_path="$GATE_PINNED_PATH"
# A failed repair must never leave an old success receipt behind.
rm -f node_modules/.georoids-setup.json
npm ci
dependency_receipt write
# The local server's --env-file requires a file; never replace existing settings.
[[ -e .env ]] || touch .env
bash scripts/repo-python.sh scripts/repo-hooks.py verify --root "$root"
register_session_env "$pinned_path"
echo 'Repository environment ready; no private configuration repository is required.'
echo 'Put the pinned tools first on PATH in each new shell:'
# shellcheck disable=SC2016  # the printed line keeps $PATH for the shell that runs it
printf 'export PATH="%s:$PATH"\n' "$pinned_path"
