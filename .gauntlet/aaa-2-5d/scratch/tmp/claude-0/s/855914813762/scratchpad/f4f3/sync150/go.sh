#!/bin/bash
cd /home/user/wt-physics/.gauntlet/aaa-2-5d/harness
for take in 1 2; do
  node sync.mjs --client-port 4470 --out /tmp/claude-0/s/855914813762/scratchpad/f4f3/sync150/d150-$take --seconds 60; echo "take $take exit $?"
done
find / -name '*.log' -path '*server*' -not -path '/proc/*' 2>/dev/null | while read -r f; do grep -hE 'motion_|_rejected|Invalid or stale' "$f"; done | tail -40
