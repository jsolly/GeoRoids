#!/bin/bash
# go.sh JOB... : rebuild the working tree and picture it beside round 7
cd /tmp/claude-0/s/855914813762/scratchpad/p1r8/gb; export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
[ -f bundle-base.js ] && [ build.mjs -ot bundle-base.js ] || node build.mjs $PWD/../src-base2 base
node build.mjs /home/user/wt-p1-floor new
for j in "$@"; do timeout 500 flock ../../harness.lock node run.mjs $j 2>&1 | grep -v "flock\|live-slot\|old 2D\|BLACK"; done
