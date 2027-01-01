#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Cloud-session setup: the repository setup, which takes the same arguments (Claude Code's
# SessionStart hook passes --session-hook), then what a cloud container needs beyond it. Every step
# is idempotent.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
bash "$root/scripts/setup-agent-environment.sh" "$@"
cd "$root"
# shellcheck source=/dev/null
source gate/gate-lib.sh
ROOT="$root" gate_use_mise_tools node

# Outside a checkout mise runs its global Node, the image's 22: make that .nvmrc's Node. Reviewers
# copy the repository under /tmp, and mise refuses an untrusted copy's .mise.toml.
node_version="$(<.nvmrc)"
(cd / && mise use --global --quiet "node@$node_version")
mise settings set trusted_config_paths /tmp

# The Chromium headless shell the pinned Playwright drives, in a cache this user's checkouts share.
# The image's /opt/pw-browsers holds another revision. When the download host refuses, the image's
# build stands in under the pinned revision's name; CI still runs the pinned build.
browsers="${XDG_CACHE_HOME:-$HOME/.cache}/georoids-setup/playwright-browsers"
revision="$(node -p "require('./node_modules/playwright-core/browsers.json').browsers.find((b) => b.name === 'chromium-headless-shell').revision")"
pinned="$browsers/chromium_headless_shell-$revision"
# An earlier stand-in: try the download again.
[[ ! -L "$pinned" ]] || rm "$pinned"
if ! PLAYWRIGHT_BROWSERS_PATH="$browsers" node_modules/.bin/playwright install --only-shell chromium >/dev/null; then
  image="$(compgen -G '/opt/pw-browsers/chromium_headless_shell-*' | sort -V | tail -1)" || true
  if [[ -z "$image" ]]; then
    echo "⚠ could not download Chromium headless shell $revision, and the image has none: the e2e scenarios cannot launch Chromium here. Use a hosted run: docs/agent-operations.md, Cloud sessions." >&2
    exit 0
  fi
  rm -rf "$pinned"
  ln -s "$image" "$pinned"
  echo "⚠ could not download Chromium headless shell $revision; $image stands in for it."
fi
export_line="$(printf 'export PLAYWRIGHT_BROWSERS_PATH=%q' "$browsers")"
if [[ -n "${CLAUDE_ENV_FILE:-}" ]] && ! grep -qxF -e "$export_line" "$CLAUDE_ENV_FILE" 2>/dev/null; then
  printf '%s\n' "$export_line" >>"$CLAUDE_ENV_FILE"
fi
echo "$export_line"
