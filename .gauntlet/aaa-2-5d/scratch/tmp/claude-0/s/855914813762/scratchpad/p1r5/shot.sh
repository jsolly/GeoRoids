#!/usr/bin/env bash
# shot.sh <distdir> <outname> <scene> <profile> [every]
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
cd /home/user/wt-p1-floor
export PLAYWRIGHT_BROWSERS_PATH=/tmp/claude-0/s/855914813762/scratchpad/pw DIST=$1/
exec node --import tsx $D/look2.mts $3 $4 $D/$2-$3-$4 $5 > $D/$2-$3-$4.log 2>&1
