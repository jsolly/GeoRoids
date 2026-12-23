#!/bin/bash
export PATH=$(cd / && mise where node)/bin:$PATH
cd /home/user/wt-audio; P=$1; shift; O=/tmp/claude-0/s/855914813762/scratchpad/audio-r8b/rt/$P${TAG:-}
for s in "$@"; do rm -f $O/$s.wav; for k in 1 2 3 4 5 6 7 8; do npx tsx /tmp/claude-0/s/855914813762/scratchpad/audio-r8b/rt/sim.mts $P $s $O > $O.log 2>&1; [ -f $O/$s.wav ] && break; done; [ -f $O/$s.wav ] || { echo FAIL $s; tail -9 $O.log; }; done
