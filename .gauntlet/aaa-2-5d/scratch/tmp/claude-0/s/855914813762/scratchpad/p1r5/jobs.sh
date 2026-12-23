#!/usr/bin/env bash
# jobs.sh <file>: each line "distdir out scene profile [every]"; read when the slot opens
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
while read -r d o s p e; do [ -n "$d" ] && { timeout 280 $D/shot.sh $d $o $s $p $e || echo "fail $o $s $p"; }; done < $1
