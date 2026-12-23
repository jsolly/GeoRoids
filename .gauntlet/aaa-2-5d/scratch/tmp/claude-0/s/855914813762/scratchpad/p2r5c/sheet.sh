#!/usr/bin/env bash
# sheet.sh SPEC OUT: draws ships offline with the worktree's renderer
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
exec /tmp/claude-0/s/855914813762/scratchpad/live-slot.sh node /tmp/claude-0/s/855914813762/scratchpad/p2r5c/tool/sheet.mjs "$1" "$2"
