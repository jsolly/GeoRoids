#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Runs on the GitHub Mac: the checkout's npm packages, its Playwright's Chromium (the full
# browser and the headless shell) and ffmpeg. The workflow caches all but ffmpeg's own install.
set -euo pipefail
cache="$HOME/.cache/capture"
export PLAYWRIGHT_BROWSERS_PATH="$cache/browsers"
echo "PLAYWRIGHT_BROWSERS_PATH=$PLAYWRIGHT_BROWSERS_PATH" >>"$GITHUB_ENV"
mkdir -p "$cache"
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_CACHE="$cache/brew"
if [[ "${CACHE_HIT:-}" != true ]]; then
  npm ci --no-audit --no-fund
  node node_modules/playwright/cli.js install chromium ffmpeg
fi
command -v ffmpeg >/dev/null || brew install --quiet ffmpeg
