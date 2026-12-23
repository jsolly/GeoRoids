#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Launcher for the GeoRoids judging harness.
#   harness.sh stack start|stop|status [...]   harness.sh capture [...]
#   harness.sh blind images|clips [...]        harness.sh perf [...]
#   harness.sh netem [...]                     harness.sh remote capture|run|fetch [...]
#   harness.sh baseline [--client-port N] [--checkout DIR] [--out DIR]
# See README.md beside this file.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
command -v node >/dev/null || { echo "node is not on PATH (run the export PATH line from .cursor/install-app.sh)" >&2; exit 1; }
command -v ffmpeg >/dev/null || { echo "ffmpeg is required" >&2; exit 1; }

tool="${1:-help}"
shift || true
case "$tool" in
  remote)
    exec node "$HERE/remote/remote.mjs" "$@"
    ;;
  stack|capture|blind|perf|netem)
    exec node "$HERE/$tool.mjs" "$@"
    ;;
  baseline)
    # Full baseline: frames + clips for every scenario at desktop and phone, then both
    # perf cases. Stops the stack it started even on failure.
    port=4310
    out="$HERE/../harness-out/baseline"
    checkout=()
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --client-port) port="$2"; shift 2 ;;
        --out) out="$2"; shift 2 ;;
        --checkout) checkout=(--checkout "$2"); shift 2 ;;
        *) echo "unknown baseline option: $1" >&2; exit 64 ;;
      esac
    done
    node "$HERE/stack.mjs" start --client-port "$port" "${checkout[@]}"
    trap 'node "$HERE/stack.mjs" stop --client-port "$port" >/dev/null' EXIT
    node "$HERE/capture.mjs" --client-port "$port" --out "$out"
    node "$HERE/perf.mjs" --client-port "$port" --case both --out "$out/perf.json"
    ;;
  help|-h|--help)
    sed -n "3,8p" "$0"
    ;;
  *)
    echo "unknown tool: $tool" >&2
    exit 64
    ;;
esac
