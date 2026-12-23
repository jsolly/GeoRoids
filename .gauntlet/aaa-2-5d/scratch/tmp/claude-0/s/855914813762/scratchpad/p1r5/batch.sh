#!/usr/bin/env bash
# batch.sh <distdir> <outname> "scene profile [every]"...
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5; d=$1; o=$2; shift 2
for j in "$@"; do set -- $j; timeout 280 $D/shot.sh $d $o $1 $2 $3 || echo "fail $j"; done
