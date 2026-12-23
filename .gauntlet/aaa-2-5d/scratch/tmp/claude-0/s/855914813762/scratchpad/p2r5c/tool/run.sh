#!/usr/bin/env bash
cd /tmp/claude-0/s/855914813762/scratchpad/p2r5/tool
PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers exec /tmp/claude-0/s/855914813762/scratchpad/gate-slot.sh node sheet.mjs "$1" "$2"
