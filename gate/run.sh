#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# The complete battery (`npm run gate`). CI runs its validation lanes, its gitleaks range and the
# Semgrep, OSV-Scanner and zizmor scans, and is the required gate. This entry also runs Checkov,
# which CI does not. Run it locally when CI is unavailable or a lane needs reproducing. Commits run
# only the fast checks in .git-hooks/pre-commit, and `npm run check:changed` runs the pre-push checks.
set -euo pipefail
_repo_owned_gate_root="$(CDPATH='' cd -- "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# shellcheck source=/dev/null
source "$_repo_owned_gate_root/gate/gate-lib.sh"
ROOT="$_repo_owned_gate_root"
cd "$ROOT"
gate_use_mise_tools node uv zizmor gitleaks osv-scanner

echo "▶ gate (GeoRoids)"
run_step "bash floor" gate_check_bash_floor 'scripts/process-tree.sh' '.cursor/*'   # non-Cursor Bash entrypoints refuse Bash < 5
bash scripts/security-scan.sh zizmor
# Semgrep and OSV-Scanner fail closed without semgrep.dev or api.osv.dev, so they stay off
# pre-commit and pre-push. The range is the pull-request selection CI already uses.
# Checkov scans the CloudFormation template. This repository has no Terraform.
run_step "gitleaks (range)" gate_secrets_scan_unpushed
bash scripts/security-scan.sh semgrep
bash scripts/security-scan.sh osv
bash scripts/security-scan.sh checkov
# One complete repo-owned battery. Keep queue admission and review progress visible while it runs.
node scripts/gate.mjs
echo "✓ gate passed; deployment follows merge."
