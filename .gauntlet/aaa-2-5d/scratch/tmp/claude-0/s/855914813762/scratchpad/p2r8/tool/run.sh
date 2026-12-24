#!/usr/bin/env bash
# run.sh NAME SPEC... : draw spec sheets in the one browser slot. Queued rather than sent to GitHub: this task may not push.
cd /tmp/claude-0/s/855914813762/scratchpad/p2r8/tool
LIVE_SLOT_QUEUE=1 LIVE_SLOT_MINUTES=4 /tmp/claude-0/s/855914813762/scratchpad/live-slot.sh bash go.sh "$@" 2>&1
mv -f ./$1-*.png ../out/ 2>/dev/null
