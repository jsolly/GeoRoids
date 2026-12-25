#!/usr/bin/env bash
cd "$(dirname "$0")"
node /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/sync.mjs --client-port 4490 --seconds 60 --world-renderer webgl2 --out /tmp/claude-0/s/855914813762/scratchpad/join-r8-rules/y150/out > run.log 2>&1
code=$?
echo "exit $code" >> run.log
tail -80 run.log
exit $code
