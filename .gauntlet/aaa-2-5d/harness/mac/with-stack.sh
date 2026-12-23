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
export HARNESS_STATE_ROOT="${HARNESS_STATE_ROOT:-${TMPDIR:-/tmp}/mac-stack}"
node "$here/../stack.mjs" start --client-port 4310 --mode "$mode" >/dev/null || exit 1
if [[ "$(uname -s)" == Darwin ]]; then
  # A fresh runner is still indexing its disk and finishing its own start: both take cores.
  # Its background chores (photos, widgets, updates) also wake at random, so they are held still
  # until the films are done.
  chores='/(mds|mds_stores|mdworker|mdworker_shared|mdbulkimport|CacheDeleteExtension|deleted|axassetsd|mobileassetd|storagekitd|amsengagementd|mapssyncd|duetexpertd|softwareupdated|photolibraryd|photoanalysisd|mediaanalysisd|triald|nbagent|analyticsagent|tipsd|AddressBookSourceSync|AddressBookManager|intelligenceplatformd|privatecloudcomputed|cloudd|chronod|contactsd|WeatherWidget|NewsToday2|suggestd|knowledge-agent|siriknowledged|assistantd|biomesyncd|appstoreagent|backgroundassets.user|XProtect.*)( |$)'
  sudo mdutil -a -i off >/dev/null 2>&1
  pgrep -f 'provjobd|mdworker|mdbulkimport|mds' | xargs sudo renice -n 20 -p >/dev/null 2>&1
  # The `screen` recorder films a window, so the whole window has to fit on the screen.
  MAC_TOOLS="$(mktemp -d)"
  export MAC_TOOLS
  swiftc -O "$here/screen-film.swift" -o "$MAC_TOOLS/screen-film" || exit 1
  swift "$here/display.swift" 1920 1080
  # The Dock keeps windows from reaching the bottom of the screen.
  defaults write com.apple.dock autohide -bool true && killall Dock
  pgrep -x 'WindowServer|replayd' | xargs sudo renice -n -20 -p >/dev/null 2>&1
  if [[ "${HOLD_CHORES:-yes}" == yes ]]; then
    while true; do
      sudo pkill -STOP -f "$chores"
      sleep 2
    done &
    holder=$!
  fi
  sleep "${SETTLE_S:-90}"
fi
failed=0
for command in "$@"; do
  echo "=== $command"
  bash -c "$command" || failed=1
done
if [[ -n "${holder:-}" ]]; then
  kill "$holder"
  sudo pkill -CONT -f "$chores"
fi
logs="$(node "$here/../stack.mjs" stop --client-port 4310 | sed -n 's/.*"logs": "\(.*\)".*/\1/p')"
[[ -d "$logs" && -n "${MAC_OUT:-}" ]] && cp -R "$logs" "$MAC_OUT/stack-logs"
exit "$failed"
