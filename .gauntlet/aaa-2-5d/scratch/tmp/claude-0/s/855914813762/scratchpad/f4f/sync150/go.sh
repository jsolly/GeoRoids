#!/usr/bin/env bash
# The three-pilot sync check. The stack must have been started with netem; keep its record as proof.
set -uo pipefail
cd /home/user/wt-physics/.gauntlet/aaa-2-5d/harness
node stack.mjs status --client-port 4470 | tee /tmp/claude-0/s/855914813762/scratchpad/f4f/sync150/stack-status.json
node sync.mjs --client-port 4470 --out /tmp/claude-0/s/855914813762/scratchpad/f4f/sync150/d150 --seconds 60
code=$?
find / -name netem-stats.json -not -path '/proc/*' 2>/dev/null | while read -r file; do cat "$file" > /tmp/claude-0/s/855914813762/scratchpad/f4f/sync150/netem-stats.json; done
exit $code
