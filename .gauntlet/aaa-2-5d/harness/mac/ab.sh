#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Start this checkout's stack, run each argument as a command beside it (a failed one does not
# stop the next), stop the stack and keep its logs.
#
#   bash with-stack.sh [--mode dev] 'node record.mjs --out "$MAC_OUT/a"' ...
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
mode=built
if [[ "${1:-}" == --mode ]]; then
  mode="$2"
  shift 2
fi
# ab.sh VARIANTS -- commands: VARIANTS is a list of name=patch[,patch], each built and served beside
# the plain build: port 4310 is the plain one, 4321, 4322, ... the variants in order.
variants=()
while (($#)) && [[ "$1" != -- ]]; do variants+=("$1"); shift; done
shift
export HARNESS_STATE_ROOT="${HARNESS_STATE_ROOT:-${TMPDIR:-/tmp}/mac-stack}"
node "$here/../stack.mjs" start --client-port 4310 --mode "$mode" >/dev/null || exit 1
root="$(cd "$here/../../../.." && pwd)"
port=4320
servers=()
for variant in "${variants[@]}"; do
  port=$((port + 1))
  dist="$HARNESS_STATE_ROOT/variant-${variant%%=*}"
  IFS=, read -ra patches <<<"${variant#*=}"
  for patch in "${patches[@]}"; do git -C "$root" apply "$here/$patch" || exit 1; done
  (cd "$root" && ASTRO_TELEMETRY_DISABLED=1 VITE_WEBSOCKET_URL='' node_modules/.bin/astro build --config config/app/astro.ts --outDir "$dist" >"$dist.log" 2>&1) || { tail -30 "$dist.log"; exit 1; }
  for ((i = ${#patches[@]} - 1; i >= 0; i--)); do git -C "$root" apply -R "$here/${patches[i]}" || exit 1; done
  node "$here/../serve.mjs" --root "$dist" --port "$port" --upstream 127.0.0.1:4311 >/dev/null 2>&1 &
  servers+=($!)
  echo "variant ${variant} on $port: $(cd "$dist" && find . -name '*.js' -type f | sort | xargs shasum | shasum | cut -c1-12)"
done
if [[ "$(uname -s)" == Darwin ]]; then
  # A fresh runner is still indexing its disk and finishing its own start: both take cores.
  sudo mdutil -a -i off >/dev/null 2>&1
  pgrep -f 'provjobd|mdworker|mdbulkimport|mds' | xargs sudo renice -n 20 -p >/dev/null 2>&1
  # The `screen` recorder films a window, so the whole window has to fit on the screen.
  MAC_TOOLS="$(mktemp -d)"
  export MAC_TOOLS
  swiftc -O "$here/screen-film.swift" -o "$MAC_TOOLS/screen-film" || exit 1
  swiftc -O "$here/cpu-sampler.swift" -o "$MAC_TOOLS/cpu-sampler" || exit 1
  swift "$here/display.swift" 1920 1080
  # The Dock keeps windows from reaching the bottom of the screen.
  defaults write com.apple.dock autohide -bool true && killall Dock
  pgrep -x 'WindowServer|replayd' | xargs sudo renice -n -20 -p >/dev/null 2>&1
  # After 30 s of quiet takes held 46 to 58 pictures a second, after 90 s 47 to 60.
  sleep "${SETTLE_S:-90}"
fi
failed=0
for command in "$@"; do
  echo "=== $command"
  bash -c "$command" || failed=1
done
kill "${servers[@]}" 2>/dev/null
logs="$(node "$here/../stack.mjs" stop --client-port 4310 | sed -n 's/.*"logs": "\(.*\)".*/\1/p')"
[[ -d "$logs" && -n "${MAC_OUT:-}" ]] && cp -R "$logs" "$MAC_OUT/stack-logs"
exit "$failed"
