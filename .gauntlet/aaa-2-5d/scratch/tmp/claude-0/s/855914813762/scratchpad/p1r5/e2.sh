#!/usr/bin/env bash
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
timeout 200 $D/shot.sh $D/distD E cruise desktop 3 || echo fail c
RIDE=90 timeout 190 $D/shot.sh $D/distD E lock phone || echo fail p
timeout 190 $D/shot.sh $D/distD E mine desktop || echo fail m
