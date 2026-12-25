#!/usr/bin/env bash
cd "$(dirname "$0")"
node /tmp/claude-0/s/855914813762/scratchpad/join-r8-rules/hx/harness/sync.mjs --client-port 4490 --seconds 60 --out /tmp/claude-0/s/855914813762/scratchpad/join-r8-rules/lx-new/out > run.log 2>&1
code=$?
echo "exit $code" >> run.log
grep TITLES run.log; tail -70 run.log
exit $code
