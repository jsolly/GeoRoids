#!/bin/bash
# go.sh OUT JOB... : time the bundles on a GitHub Mac
G=/tmp/claude-0/s/855914813762/scratchpad/join-r8/gb; O=$1; shift
cd /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness && node remote/remote.mjs play --checkout /home/user/wt-join-r5 --files $G --out $O --runner mac --minutes 25 -- bash both.sh "$@" > $O.log 2>&1
echo "rc $?" >> $O.log
