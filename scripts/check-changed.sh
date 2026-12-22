#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Static checks for a branch before publication: component formatting, strict YAML (CI's
# yamllint), types, Astro/Svelte diagnostics, unused code and the game rules' determinism. Every
# stage runs, so one run reports every failure. The player scenarios and the WebGL2 shader check need Chromium, so CI's
# scenario-tests lane runs them; `npm run gate` runs CI's static, Actions and scenario lanes
# locally (docs/ci-and-local-review.md).
set -euo pipefail
cd "$(CDPATH='' cd -- "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
failed=()
for check in check:format check:yaml check:ts check:frontend check:knip check:ts-prune check:determinism; do
  echo "• $check"
  npm run --silent "$check" || failed+=("$check")
done
if ((${#failed[@]})); then
  echo "✗ check:changed: ${#failed[@]} failed: ${failed[*]}. Fix each, then rerun." >&2
  exit 1
fi
echo "✓ static checks passed; CI runs the complete battery."
