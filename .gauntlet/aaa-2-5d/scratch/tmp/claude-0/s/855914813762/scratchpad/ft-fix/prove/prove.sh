#!/bin/bash
H=/home/user/wt-mac-capture/.gauntlet/aaa-2-5d/harness
ls -ld "$H" "$H/perf.mjs" "$H/stack.mjs" "$H/frame-times.mjs" "$H/harness.sh"
echo "== stack status through the link"; node "$H/stack.mjs" status --client-port 4470 | head -8; echo "exit ${PIPESTATUS[0]}"
echo "== perf.mjs through the link"; node "$H/perf.mjs" --client-port 4470 --case both --pilots 1 --seconds 15 --headed --out "$PWD/perf.json"; echo "exit $?"
echo "== harness.sh perf through the link"; bash "$H/harness.sh" perf --client-port 4470 --case desktop --pilots 1 --seconds 8 --headed --out "$PWD/perf-sh.json"; echo "exit $?"
echo "== stack stop through the link"; node "$H/stack.mjs" stop --client-port 4470; echo "exit $?"
node "$H/stack.mjs" status --client-port 4470 | head -8
