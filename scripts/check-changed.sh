#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Static checks for a branch before publication: types, Astro/Svelte diagnostics, unused code and
# the game rules' determinism. The player scenarios need a build and Chromium, so CI's
# scenario-tests lane runs them; `npm run gate` runs the complete battery locally when CI is
# unavailable or a lane needs reproducing.
set -euo pipefail
cd "$(CDPATH='' cd -- "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
for check in check:ts check:frontend check:knip check:ts-prune check:members check:determinism; do
  echo "• $check"
  npm run --silent "$check"
done
echo "✓ static checks passed; CI runs the complete battery."
