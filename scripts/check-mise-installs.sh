#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# CI runs this after each mise-action step and its token clear, with that step's install_args. The step
# adds each tool's install directory to PATH (export_path) and no shims (add_shims_to_path: false);
# this proves every named tool is installed in its own directory under the version manager's installs
# directory at exactly its mise.lock version, not a shim or a tool the runner image preinstalls. Any
# other result fails the job. Each directory is checked before anything in it runs.
# It then records those install directories in the pinned-tools record, in the order given, and checks
# the record as the gate will, as repository setup does locally, so the job's npm scripts and scans
# run them through gate_use_pinned_tools like any clone. mise-action's PATH order need not be the
# record's, so under GitHub Actions it also writes the recorded directories to $GITHUB_PATH, in reverse
# because the runner puts each line it reads ahead of the ones before it: every later step finds each
# command in its own install directory first, `npm ci` included.
#   check-mise-installs.sh <tool>…   mise.lock names: node, uv, gitleaks, zizmor, osv-scanner
set -euo pipefail
here="${BASH_SOURCE[0]}"
[[ "$here" == */* ]] || here="./$here"
ROOT="$(CDPATH='' cd -- "${here%/*}/.." && pwd -P)"
cd "$ROOT"
(($# > 0)) || { echo "usage: check-mise-installs.sh <tool>…" >&2; exit 2; }
# shellcheck source=/dev/null
source "$ROOT/gate/gate-lib.sh"
# Every refusal below names a fix for this job: CI never runs repository setup.
gate_refuse_mise_shims "Fix: give each mise-action step add_shims_to_path: false, and drop any earlier step that puts a shims directory on PATH, then rerun this job" || exit 1

# The version manager's own default data directory: MISE_DATA_DIR, else under XDG_DATA_HOME, else ~/.local/share.
installs="${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}/installs"
# A tool's version refusal ends with this; the workflow contract test already requires each
# mise-action step's install_args, add_shims_to_path: false and cache: false.
ci_fix="(installed by this job's mise-action step). Fix: if .mise.toml or mise.lock moved this tool's pin, rerun this job; otherwise the installed release is not the locked one: find which earlier step replaced it"
# A refused directory's name comes from the job's data directory.
dir_fix="(installed by this job's mise-action step). Fix: give the job a MISE_DATA_DIR that is a plain absolute directory with no control, colon or other PATH-breaking character, then rerun this job"
# uv's install must also hold its uvx.
uv_fix="(installed by this job's mise-action step). Fix: if .mise.toml or mise.lock moved uv's pin, rerun this job; otherwise the installed uv is not the locked release with its uvx: find which earlier step replaced or changed it"
# gitleaks is also checked against gate-lib's release hashes, so its refusal names them.
gitleaks_fix="(installed by this job's mise-action step). Fix: keep gitleaks' pin in .mise.toml and mise.lock in step with GATE_GITLEAKS_VERSION and its GATE_GITLEAKS_BIN_SHA256_* hashes in gate/gate-lib.sh; if they already agree, treat this binary as untrusted and find which earlier step replaced it"
lock_fix="Fix: edit the pin in .mise.toml and run 'mise lock' in a local clone, commit both files, then rerun this job"
tools=("$@")
IFS=: read -r -d '' -a entries < <(printf '%s\0' "$PATH") || true
failed=0
dirs=()
declare -A seen=()
for tool in "${tools[@]}"; do
  want="$(gate__locked_version "$ROOT" "$tool" "$lock_fix")" || { failed=1; continue; }
  own="$installs/$tool/$want"
  # The first PATH entry inside this tool's own install directory that holds its command. `type -P`
  # could answer from another tool's directory first.
  dir=""
  for entry in "${entries[@]}"; do
    if [[ ("$entry" == "$own" || "$entry" == "$own"/*) && -f "$entry/$tool" && -x "$entry/$tool" ]]; then
      dir="$entry"
      break
    fi
  done
  [[ -n "$dir" ]] || {
    # The locked version comes from mise.lock, which a pull request can change, so it prints escaped.
    printf "✗ %s: no PATH entry inside the %s %q install directory %q holds it after mise-action installed it. Fix: add %s to the install_args of the job's mise-action step before this check, with add_shims_to_path: false\n" "$tool" "$tool" "$want" "$own" "$tool" >&2
    failed=1
    continue
  }
  # The directory first: a name holding a control character is refused escaped, before running the
  # tool could make the shell print it raw.
  gate__check_pinned_dir "$dir" "$dir_fix" || { failed=1; continue; }
  case "$tool" in
    gitleaks) hint="$gitleaks_fix" ;;
    uv) hint="$uv_fix" ;;
    *) hint="$ci_fix" ;;
  esac
  gate__require_locked_version "$ROOT" "$tool" "$dir/$tool" "$hint" || { failed=1; continue; }
  [[ -n "${seen[$dir]:-}" ]] || { seen[$dir]=1; dirs+=("$dir"); }
  echo "✓ $tool $want: $dir/$tool"
done
((failed == 0)) || exit 1

# Each tool passed above in its own directory, so the gate can refuse the record only for a tool another
# tool's directory, recorded first, also holds.
record_fix="(installed by this job's mise-action step). Fix: keep each tool only in its own install directory: no step before this check may add a tool to another tool's install directory on mise-action's PATH"
gate_record_pinned_tools "$ROOT" "$record_fix" "${tools[@]}" -- "${dirs[@]}" || exit 1
record="$(gate_pinned_tools_record "$ROOT")"
# With the record first on PATH, each command must now resolve in its own install directory: the
# gate's check above accepts any recorded directory at the locked version.
ROOT="$ROOT" gate_use_pinned_tools --hint "$record_fix"
for tool in "${tools[@]}"; do
  own="$installs/$tool/$(gate__locked_version "$ROOT" "$tool" "$lock_fix")"
  bin="$(type -P "$tool")" || bin=""
  if [[ "$bin" != "$own"/* ]]; then
    rm -f -- "$record"
    printf "✗ %s resolves to %q with the record first on PATH, not to the %s install in %q; removed the record. Fix: keep %s only in its own install directory: no earlier step may add a %s to another tool's install directory on mise-action's PATH\n" "$tool" "${bin:-nothing}" "$tool" "$own" "$tool" "$tool" >&2
    exit 1
  fi
done
if [[ -n "${GITHUB_PATH:-}" ]]; then
  for ((i = ${#dirs[@]} - 1; i >= 0; i--)); do
    printf '%s\n' "${dirs[i]}" >>"$GITHUB_PATH"
  done
  echo "✓ later steps find the recorded directories first on PATH, in the record's order"
fi
echo "✓ recorded the pinned tools in $record"
