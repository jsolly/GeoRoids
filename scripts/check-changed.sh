#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Pre-push checks scaled to the change: types, Astro/Svelte diagnostics, the Wiki review, unused
# code and the unit/component tests whose import graph reaches a file changed since the base
# (default origin/main; Vitest reruns the whole suite when package.json, a test configuration, the
# Svelte compiler configuration or the test setup file changes).
# CI runs the complete battery in parallel lanes and is required to merge; `npm run gate` runs that
# same battery locally when CI is unavailable or a lane needs reproducing.
set -euo pipefail
cd "$(CDPATH='' cd -- "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
base="${1:-origin/main}"
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || {
  echo "✗ check:changed: base '$base' is not a commit. Fix: git fetch origin main, or pass a base ref." >&2
  exit 1
}
for check in check:ts check:frontend check:wiki check:knip check:ts-prune check:members; do
  echo "• $check"
  npm run --silent "$check"
done
echo "• unit and component tests affected since $base"
# `npm run test` owns the unit/component projects and the checkout's validation admission.
npm run --silent test -- --changed "$base" --passWithNoTests
echo "✓ affected checks passed; CI runs the complete battery."
