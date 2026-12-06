#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
set -euo pipefail
# Local and CI entry for the scanners that are not already the staged gitleaks check.
# Pre-commit calls `zizmor`. Pre-push calls `pre-push`. CI calls history, semgrep, osv, and
# zizmor-online.
# Pre-push runs ranged gitleaks only. Semgrep and osv-scanner remain required in CI.
# Every mode but zizmor-online takes its scanner from the pinned-tools record (gate_use_pinned_tools):
# repository setup writes it locally, and in CI scripts/check-mise-installs.sh writes it after the job's
# mise-action step. Semgrep is a Python distribution, run at GATE_SEMGREP_VERSION through the pinned
# uv's uvx. zizmor-online runs in a job that runs no action, so it downloads zizmor itself, from the
# URL and checksum mise.lock records.

# Builtins only until gate_refuse_mise_shims (in gate_use_pinned_tools or below).
here="${BASH_SOURCE[0]}"
[[ "$here" == */* ]] || here="./$here"
root="$(CDPATH='' cd -- "${here%/*}/.." && pwd -P)"
cd "$root"
# shellcheck source=/dev/null
source "$root/gate/gate-lib.sh"

# Put the recorded <tool>s first on PATH at their mise.lock versions, or stop with the fix.
use_tools() { # <tool>…
  ROOT="$root" gate_use_pinned_tools "$@" || exit 1
}

# The zizmor-online job runs no action, so no mise-action step installs zizmor there. This installs
# the build mise.lock records for this Linux host into a scratch directory: only the official release
# archive of the locked version, checked against the lock's sha256 with the system's sha256sum, and
# the extracted binary must report that version. Each attempt stops after 120 s. No retry starts after
# 400 s, and a 429 or 503 Retry-After cannot stretch a wait past that, so a download ends within
# 400 + 4 + 120 s (the last backoff and attempt), about 9 minutes: inside the job's 15-minute limit. A
# stalled release download therefore fails with its URL instead of the job's timeout.
install_locked_zizmor() { # → sets zizmor_bin
  local platform target version url checksum archive
  case "$(uname -s) $(uname -m)" in
    'Linux x86_64') platform=linux-x64 target=x86_64-unknown-linux-gnu ;;
    'Linux aarch64' | 'Linux arm64') platform=linux-arm64 target=aarch64-unknown-linux-gnu ;;
    *) echo "✗ zizmor-online runs on Linux x64 or arm64, not $(uname -s) $(uname -m)" >&2; return 1 ;;
  esac
  version="$(gate__locked_version "$root" zizmor "Fix: restore zizmor's one entry in mise.lock in a local clone, commit it, then rerun this job")" || return 1
  read -r url checksum < <(awk -v entry="[tools.zizmor.\"platforms.$platform\"]" '
    $0 == entry { inside = 1; seen++; next }
    /^\[/ { inside = 0 }
    inside && sub(/^url = "/, "") && sub(/"$/, "") { url = $0 }
    inside && sub(/^checksum = "sha256:/, "") && sub(/"$/, "") { sum = $0 }
    END { if (seen == 1) print url, sum }
  ' mise.lock) || true
  if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
    "${url:-}" != "https://github.com/zizmorcore/zizmor/releases/download/v$version/zizmor-$target.tar.gz" ||
    ! "${checksum:-}" =~ ^[0-9a-f]{64}$ ]]; then
    echo "✗ mise.lock needs exactly one zizmor $platform build whose url is the locked version's official release archive and whose checksum is sha256. Fix: restore that entry in mise.lock" >&2
    return 1
  fi
  scratch="$(mktemp -d)"
  archive="$scratch/zizmor.tar.gz"
  curl --fail --location --silent --show-error --retry 3 --retry-all-errors \
    --retry-max-time 400 --connect-timeout 10 --max-time 120 "$url" --output "$archive" ||
    { echo "✗ could not download $url" >&2; return 1; }
  [[ "$(gate__sha256_stdin <"$archive")" == "$checksum" ]] ||
    { echo "✗ $url does not match mise.lock's checksum $checksum; nothing was run" >&2; return 1; }
  mkdir "$scratch/bin"
  tar -xzf "$archive" -C "$scratch/bin" zizmor
  gate__check_pinned_dir "$scratch/bin" "(the zizmor download). Fix: give the job a TMPDIR that is a plain absolute directory with no control, colon or other PATH-breaking character, then rerun this job" || return 1
  gate__require_locked_version "$root" zizmor "$scratch/bin/zizmor" "(the zizmor download). Fix: the archive matched mise.lock's checksum, so the lock entry records a release that is not zizmor $version: point its url and checksum at the official v$version release archive in a local clone, commit it, then rerun this job" || return 1
  zizmor_bin="$scratch/bin/zizmor"
}
scratch=""
trap '[[ -z "$scratch" ]] || rm -rf "$scratch"' EXIT

run_zizmor() {
  use_tools zizmor
  echo "• zizmor (offline)"
  zizmor --offline --config "$root/config/security/zizmor.yml" "$root"
}

# CI's audit adds the checks that need the GitHub API: that each pinned commit is in the action's
# own repository rather than a fork, that its release comment names it, and that no known
# advisory covers it. zizmor runs online when it finds GH_TOKEN, GITHUB_TOKEN or
# ZIZMOR_GITHUB_TOKEN and no offline switch, and without one it skips those audits and still
# passes. So this entry requires GH_TOKEN, as CI sets it, and refuses the offline switches.
# --collect=all audits a workflow even when a .gitignore entry names it, which GitHub still runs.
# CI's fetch holds only tracked files, so nothing else enters. --strict-collection fails on a file
# zizmor cannot parse instead of skipping it, and --gh-hostname keeps GH_HOST from sending the
# token and the API questions to another server.
run_zizmor_online() {
  local zizmor_bin
  # This job runs no action, so a shims directory on PATH comes from the runner or an earlier step.
  gate_refuse_mise_shims "Fix: drop the step or runner setting that puts a shims directory on PATH, then rerun this job" || exit 1
  if [[ -z "${GH_TOKEN:-}" ]]; then
    echo "✗ zizmor-online needs GH_TOKEN for its GitHub API audits" >&2
    return 1
  fi
  if [[ -n "${ZIZMOR_OFFLINE:-}" || -n "${ZIZMOR_NO_ONLINE_AUDITS:-}" ]]; then
    echo "✗ zizmor-online refuses ZIZMOR_OFFLINE and ZIZMOR_NO_ONLINE_AUDITS" >&2
    return 1
  fi
  install_locked_zizmor || exit 1
  echo "• zizmor (online)"
  "$zizmor_bin" --collect=all --strict-collection --gh-hostname github.com \
    --config "$root/config/security/zizmor.yml" "$root"
}

run_semgrep() {
  local base
  use_tools uv
  base="${SECURITY_BASE_SHA:-}"
  if [[ -z "$base" ]]; then
    if ! git rev-parse --verify --quiet refs/remotes/origin/main >/dev/null; then
      echo "✗ semgrep needs refs/remotes/origin/main or SECURITY_BASE_SHA" >&2
      return 1
    fi
    base="$(git merge-base HEAD refs/remotes/origin/main)"
  fi
  git cat-file -e "${base}^{commit}"
  echo "• semgrep (p/default, baseline ${base})"
  uvx --from "semgrep==$GATE_SEMGREP_VERSION" semgrep scan --config p/default --error --metrics=off --disable-version-check --baseline-commit "$base" "$root"
}

run_osv() {
  use_tools osv-scanner
  echo "• osv-scanner (package-lock.json)"
  osv-scanner scan source --lockfile "$root/package-lock.json" --config "$root/config/security/osv-scanner.toml"
}

run_cursor_push() {
  local count
  use_tools gitleaks
  if ! git rev-parse --verify --quiet refs/remotes/origin/main >/dev/null; then
    echo "✗ gitleaks push scan needs refs/remotes/origin/main" >&2
    return 1
  fi
  count="$(git rev-list --count refs/remotes/origin/main..HEAD)"
  if [[ "$count" == 0 ]]; then
    echo "• gitleaks (origin/main..HEAD empty)"
    return 0
  fi
  echo "• gitleaks (origin/main..HEAD)"
  gate_secrets_scan_log "refs/remotes/origin/main..HEAD"
}

run_pre_push() {
  local local_ref local_sha remote_sha range count
  use_tools gitleaks
  while read -r local_ref local_sha _remote_ref remote_sha; do
    [[ -n "$local_ref" ]] || continue
    if [[ "$local_sha" =~ ^0+$ ]]; then
      continue
    fi
    if [[ ! "$local_sha" =~ ^[0-9a-fA-F]{40,64}$ || ! "$remote_sha" =~ ^[0-9a-fA-F]{40,64}$ ]]; then
      echo "✗ pre-push received a revision that is not a commit id" >&2
      return 1
    fi
    if [[ "$remote_sha" =~ ^0+$ ]]; then
      if ! git rev-parse --verify --quiet refs/remotes/origin/main >/dev/null; then
        echo "✗ a new branch needs refs/remotes/origin/main for the gitleaks range" >&2
        return 1
      fi
      range="refs/remotes/origin/main..${local_sha}"
    else
      range="${remote_sha}..${local_sha}"
    fi
    count="$(git rev-list --count "$range")"
    if [[ "$count" == 0 ]]; then
      continue
    fi
    echo "• gitleaks (${range})"
    gate_secrets_scan_log "$range"
  done
}

case "${1:-}" in
  zizmor) run_zizmor ;;
  zizmor-online) run_zizmor_online ;;
  history)
    use_tools gitleaks
    echo "• gitleaks (full history)"
    gate_secrets_scan_log
    ;;
  semgrep) run_semgrep ;;
  osv) run_osv ;;
  cursor-push) run_cursor_push ;;
  pre-push) run_pre_push ;;
  *)
    echo "Usage: $0 {zizmor|zizmor-online|history|semgrep|osv|cursor-push|pre-push}" >&2
    exit 2
    ;;
esac
