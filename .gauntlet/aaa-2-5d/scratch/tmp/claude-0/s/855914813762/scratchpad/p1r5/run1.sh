#!/usr/bin/env bash
# waits until the build is marked ready (max 5 min), then captures
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
cd /home/user/wt-p1-floor
export PLAYWRIGHT_BROWSERS_PATH=/tmp/claude-0/s/855914813762/scratchpad/pw
[ -f $D/ready1 ] || exit 3
for j in "lock desktop" "cruise desktop" "lock phone" "cruise phone" "turn desktop"; do
  set -- $j; timeout 400 node --import tsx $D/look.mts $1 $2 $D/n1-$1-$2 > $D/n1-$1-$2.log 2>&1
done
