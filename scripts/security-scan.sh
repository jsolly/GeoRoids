#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
set -euo pipefail
# Local and CI entry for the scanners that are not already the staged gitleaks check.
# Pre-commit calls `zizmor`. Pre-push calls `pre-push` and runs ranged gitleaks only.
# The full local gate calls semgrep, osv and checkov, plus gate_secrets_scan_unpushed.
# CI calls semgrep, osv and zizmor-online; CI's one Gitleaks range scan is in .github/workflows/ci.yml.
# Every mode but zizmor-online runs its scanner at the mise.lock version (gate_use_mise_tools); in CI
# the job's mise-action step installed it. Semgrep and Checkov are Python distributions, run at
# GATE_SEMGREP_VERSION and GATE_CHECKOV_VERSION through uvx. zizmor-online runs in a job that runs no
# action, so it downloads zizmor itself, from the URL and checksum mise.lock records.

here="${BASH_SOURCE[0]}"
[[ "$here" == */* ]] || here="./$here"
root="$(CDPATH='' cd -- "${here%/*}/.." && pwd -P)"
cd "$root"
# shellcheck source=/dev/null
source "$root/gate/gate-lib.sh"

# Put <tool>s first on PATH at their mise.lock versions, or stop with the fix.
use_tools() { # <tool>…
  ROOT="$root" gate_use_mise_tools "$@" || exit 1
}

# The zizmor-online job runs no action, so no mise-action step installs zizmor there. This installs
# the build mise.lock records for this Linux host into a scratch directory: only the official release
# archive of the locked version, checked against the lock's sha256. Each attempt stops after 120 s. No
# retry starts after 400 s, and a 429 or 503 Retry-After cannot stretch a wait past that, so a
# download ends within 400 + 4 + 120 s (the last backoff and attempt), about 9 minutes: inside the
# job's 15-minute limit. A stalled release download therefore fails with its URL instead of the job's
# timeout.
install_locked_zizmor() { # → sets zizmor_bin
  local platform target version url checksum archive
  case "$(uname -s) $(uname -m)" in
    'Linux x86_64') platform=linux-x64 target=x86_64-unknown-linux-gnu ;;
    'Linux aarch64' | 'Linux arm64') platform=linux-arm64 target=aarch64-unknown-linux-gnu ;;
    *) echo "✗ zizmor-online runs on Linux x64 or arm64, not $(uname -s) $(uname -m)" >&2; return 1 ;;
  esac
  read -r version url checksum < <(awk -v entry="[tools.zizmor.\"platforms.$platform\"]" '
    $0 == "[[tools.zizmor]]" { tool = 1; tools++; next }
    $0 == entry { inside = 1; seen++; next }
    /^\[/ { inside = 0; tool = 0 }
    tool && sub(/^version = "/, "") && sub(/"$/, "") { version = $0 }
    inside && sub(/^url = "/, "") && sub(/"$/, "") { url = $0 }
    inside && sub(/^checksum = "sha256:/, "") && sub(/"$/, "") { sum = $0 }
    END { if (tools == 1 && seen == 1) print version, url, sum }
  ' mise.lock) || true
  if [[ ! "${version:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
    "${url:-}" != "https://github.com/zizmorcore/zizmor/releases/download/v$version/zizmor-$target.tar.gz" ||
    ! "${checksum:-}" =~ ^[0-9a-f]{64}$ ]]; then
    echo "✗ mise.lock needs exactly one zizmor entry and one $platform build of it, whose url is the locked version's official release archive and whose checksum is sha256. Fix: restore that entry in mise.lock" >&2
    return 1
  fi
  scratch="$(mktemp -d)"
  archive="$scratch/zizmor.tar.gz"
  curl --fail --location --silent --show-error --retry 3 --retry-all-errors \
    --retry-max-time 400 --connect-timeout 10 --max-time 120 "$url" --output "$archive" ||
    { echo "✗ could not download $url" >&2; return 1; }
  echo "$checksum  $archive" | sha256sum --check --quiet ||
    { echo "✗ $url does not match mise.lock's checksum $checksum; nothing was run" >&2; return 1; }
  mkdir "$scratch/bin"
  tar -xzf "$archive" -C "$scratch/bin" zizmor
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

# checkov exits 0 when -f names a path that is not there, so a missing template or config is a
# failed scan rather than a pass. YAML syntax stays with yamllint; this framework is CloudFormation.
run_checkov() {
  local template="$root/config/aws/static-assets/template.json" config="$root/config/security/checkov.yml"
  use_tools uv
  if [[ ! -f "$template" ]]; then
    echo "✗ $template not found — Checkov exits 0 on a missing -f path, so a missing template is a failed scan" >&2
    return 1
  fi
  if [[ ! -f "$config" ]]; then
    echo "✗ $config not found — refuse to scan without the Checkov config" >&2
    return 1
  fi
  if ! command -v uvx >/dev/null 2>&1; then
    echo "✗ uvx is not on PATH. Fix: bash scripts/setup-agent-environment.sh, which installs mise and the mise.lock tools" >&2
    return 1
  fi
  echo "• checkov (cloudformation)"
  uvx --from "checkov==$GATE_CHECKOV_VERSION" checkov \
    --config-file "$config" \
    --framework cloudformation \
    -f "$template"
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
  semgrep) run_semgrep ;;
  osv) run_osv ;;
  checkov) run_checkov ;;
  pre-push) run_pre_push ;;
  *)
    echo "Usage: $0 {zizmor|zizmor-online|semgrep|osv|checkov|pre-push}" >&2
    exit 2
    ;;
esac
