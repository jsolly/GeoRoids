#!/usr/bin/env bash
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
timeout 280 $D/shot.sh $D/distC R mine desktop || echo fail
