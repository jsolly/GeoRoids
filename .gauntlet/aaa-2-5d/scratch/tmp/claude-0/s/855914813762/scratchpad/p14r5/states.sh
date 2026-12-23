#!/usr/bin/env bash
cd /tmp/claude-0/s/855914813762/scratchpad/p14r5
LIVE_SLOT_MINUTES=6 ../live-slot.sh node /tmp/claude-0/s/855914813762/scratchpad/p14r5/states.mjs "$1" "/tmp/claude-0/s/855914813762/scratchpad/p14r5/$2" > "states-$2.log" 2>&1
