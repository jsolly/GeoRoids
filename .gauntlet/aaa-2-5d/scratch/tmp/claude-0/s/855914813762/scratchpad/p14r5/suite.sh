#!/usr/bin/env bash
S=/tmp/claude-0/s/855914813762/scratchpad/p14r5
exec /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/remote/test-suite.sh /home/user/wt-p14-hud "$S/$1" > "$S/$1.log" 2>&1
