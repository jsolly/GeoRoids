#!/usr/bin/env bash
# Runs on the GitHub runner: the checkout's npm packages, its Playwright's Chromium and ffmpeg.
# The workflow caches node_modules, the browsers and the ffmpeg packages, so a warm run only
# installs those packages from disk.
set -euo pipefail
cache="$HOME/.cache/capture"
export PLAYWRIGHT_BROWSERS_PATH="$cache/browsers"
echo "PLAYWRIGHT_BROWSERS_PATH=$PLAYWRIGHT_BROWSERS_PATH" >>"$GITHUB_ENV"
mkdir -p "$cache"

if [[ "$(uname -s)" == Darwin ]]; then
  export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_CACHE="$cache/brew"
  if [[ "${CACHE_HIT:-}" != true ]]; then
    npm ci --no-audit --no-fund
    node node_modules/playwright/cli.js install chromium ffmpeg
  fi
  command -v ffmpeg >/dev/null || brew install --quiet ffmpeg
  # The headless shell draws WebGL in software unless told to use the Mac's graphics card. A
  # wrapper tells it for every script that starts it, whatever flags the script passes.
  while IFS= read -r shell; do
    [[ -e "$shell.real" ]] && continue
    mv "$shell" "$shell.real"
    # shellcheck disable=SC2016 # the wrapper expands these, not this script
    printf '#!/bin/bash\nexec "$0.real" "$@" --use-angle=metal\n' >"$shell"
    chmod +x "$shell"
  done < <(find "$PLAYWRIGHT_BROWSERS_PATH" -type f -name chrome-headless-shell)
  exit 0
fi

debs="$cache/debs"
if [[ "${CACHE_HIT:-}" != true ]]; then
  mkdir -p "$debs/partial"
  printf 'Dir::Cache::archives "%s";\nAPT::Keep-Downloaded-Packages "true";\n' "$debs" |
    sudo tee /etc/apt/apt.conf.d/99capture >/dev/null
  npm ci --no-audit --no-fund
  node node_modules/playwright/cli.js install --with-deps chromium ffmpeg
  sudo apt-get install -y -qq --no-install-recommends ffmpeg >/dev/null
  sudo rm -rf "$debs/partial" "$debs/lock"
  sudo chown -R "$USER" "$debs"
  exit 0
fi
shopt -s nullglob
packages=("$debs"/*.deb)
if ((${#packages[@]})); then
  sudo dpkg --force-unsafe-io -i "${packages[@]}" >/dev/null
fi
