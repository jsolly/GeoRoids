#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# The complete local battery (`npm run gate`): Checkov, which only this entry runs, then CI's
# static-checks, actions-contracts and scenario-tests steps in CI's order. Every stage runs and
# streams its output, and the run ends with one list of the failed stages.
# docs/ci-and-local-review.md owns what runs where.
set -uo pipefail
ROOT="$(CDPATH='' cd -- "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# shellcheck source=/dev/null
source "$ROOT/gate/gate-lib.sh"
cd "$ROOT" || exit 1
gate_use_mise_tools node uv || exit 1

failed=()
stage() { # <label> <command>…
  local label="$1"
  shift
  echo "▶ $label"
  "$@" || failed+=("$label")
}

stage "bash floor" gate_check_bash_floor 'scripts/process-tree.sh' '.cursor/*'
# Checkov scans the CloudFormation template. This repository has no Terraform.
stage "checkov" bash scripts/check-checkov.sh
for script in check:python check:lint check:knip check:ts-prune check:determinism check:md check:yaml \
  check:ts check:frontend check:format check:benchmarks check:actions check:shaders build test; do
  stage "$script" npm run --silent "$script"
done

if ((${#failed[@]})); then
  echo "✗ gate: ${#failed[@]} failed: ${failed[*]}. Fix each, then rerun." >&2
  exit 1
fi
echo "✓ gate passed"
