#!/bin/bash
# r.sh bundle once, then run each quoted argument set in parallel
D=/tmp/claude-0/s/855914813762/scratchpad/p16r5
cd $D
node $D/b.mjs $D/render.ts $D/bundle.mjs || exit 1
i=0; for a in "$@"; do node $D/bundle.mjs $a & i=$((i+1)); [ $((i%4)) = 0 ] && wait; done; wait
