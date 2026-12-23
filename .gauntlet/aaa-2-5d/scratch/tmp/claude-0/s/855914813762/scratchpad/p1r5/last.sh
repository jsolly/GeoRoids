#!/usr/bin/env bash
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
timeout 250 $D/shot.sh $D/distB C mine desktop || echo fail mine
TWIN=1 CREW=1 RIDE=70 timeout 280 $D/shot.sh $D/distB T lock desktop || echo fail twin
