#!/usr/bin/env bash
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
RIDE=130 timeout 330 $D/shot.sh $D/distD E lock desktop 3 || echo fail c
timeout 250 $D/shot.sh $D/distD E cruise phone || echo fail p
