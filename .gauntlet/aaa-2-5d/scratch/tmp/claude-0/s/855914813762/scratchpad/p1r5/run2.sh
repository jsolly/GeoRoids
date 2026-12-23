#!/usr/bin/env bash
S=/tmp/claude-0/s/855914813762/scratchpad; H=/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness
[ -f $S/p1r5/ready2 ] || exit 3
node $H/capture.mjs --client-port 4450 --out $S/p1r5/h2 --profiles desktop,phone --scenarios contour-lock,fly-cruise,rock-field > $S/p1r5/h2.log 2>&1
