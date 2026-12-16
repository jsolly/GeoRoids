#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Static checks for a branch before publication: component formatting, types, Astro/Svelte
# diagnostics, the Wiki review against the base (default origin/main) and unused code. Every stage
# runs, so one run reports every failure. The player scenarios need a build and Chromium, so CI's
# scenario-tests lane runs them; `npm run gate` runs the complete battery locally when CI is
# unavailable or a lane needs reproducing.
set -euo pipefail
cd "$(CDPATH='' cd -- "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
base="${1:-origin/main}"
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || {
  echo "✗ check:changed: base '$base' is not a commit. Fix: git fetch origin main, or pass a base ref." >&2
  exit 1
}
failed=()
for check in check:format check:ts check:frontend check:wiki check:knip check:ts-prune check:members; do
  echo "• $check"
  npm run --silent "$check" || failed+=("$check")
done
if ((${#failed[@]})); then
  echo "✗ check:changed: ${#failed[@]} failed: ${failed[*]}. Fix each, then rerun." >&2
  exit 1
fi
echo "✓ static checks passed; CI runs the complete battery."
