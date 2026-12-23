#!/usr/bin/env bash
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
failed=0
for command in "$@"; do
  echo "=== $command"
  bash -c "$command" || failed=1
done
logs="$(node "$here/../stack.mjs" stop --client-port 4310 | sed -n 's/.*"logs": "\(.*\)".*/\1/p')"
[[ -d "$logs" && -n "${MAC_OUT:-}" ]] && cp -R "$logs" "$MAC_OUT/stack-logs"
exit "$failed"
