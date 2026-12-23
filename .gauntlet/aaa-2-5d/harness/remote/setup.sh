#!/usr/bin/env bash
# Runs on the GitHub runner: the checkout's npm packages, its Playwright's Chromium and ffmpeg.
# The workflow caches node_modules, the browsers and the downloaded .deb files, so a warm run
# only unpacks the .deb files.
set -euo pipefail
debs="$PWD/../debs"
if [[ "${CACHE_HIT:-}" != true ]]; then
  mkdir -p "$debs/partial"
  printf 'Dir::Cache::archives "%s";\nAPT::Keep-Downloaded-Packages "true";\n' "$(realpath "$debs")" |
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
