#!/usr/bin/env bash
# The three-pilot sync check at 150 ms one way and 2% loss.
set -uo pipefail
cd /home/user/wt-physics/.gauntlet/aaa-2-5d/harness
node sync.mjs --client-port 4470 --out /tmp/claude-0/s/855914813762/scratchpad/f4f/sync/d150 --seconds 60
