#!/usr/bin/env bash
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
timeout 280 $D/shot.sh $D/distD D cruise desktop 2 || echo fail c
timeout 280 $D/shot.sh $D/distD D cruise phone || echo fail p
