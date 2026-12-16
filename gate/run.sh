#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# The complete battery (`npm run gate`). CI runs its validation lanes and is the required gate. This
# entry also runs Checkov, which CI does not. Run it locally when CI is unavailable or a lane needs
# reproducing. Commits run only the fast checks in .git-hooks/pre-commit, and
# `npm run check:changed` runs the static checks for the paths a branch changed.
set -euo pipefail
_repo_owned_gate_root="$(CDPATH='' cd -- "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# shellcheck source=/dev/null
source "$_repo_owned_gate_root/gate/gate-lib.sh"
ROOT="$_repo_owned_gate_root"
cd "$ROOT"
gate_use_mise_tools node uv

echo "▶ gate (GeoRoids)"
run_step "bash floor" gate_check_bash_floor 'scripts/process-tree.sh' '.cursor/*'   # non-Cursor Bash entrypoints refuse Bash < 5
# Checkov scans the CloudFormation template. This repository has no Terraform.
bash scripts/check-checkov.sh
# One complete repo-owned battery. Keep queue admission progress visible while it runs.
node scripts/gate.mjs
echo "✓ gate passed; deployment follows merge."
