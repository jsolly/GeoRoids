#!/bin/bash
# step.sh <out> <profiles> <scenarios> [extra]
export PATH=$(cd /home/user/wt-audio && mise where node)/bin:$PATH
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers HARNESS_PLAYWRIGHT=/opt/node-tools
cd /home/user/wt-audio/.gauntlet/aaa-2-5d/harness
O=/tmp/claude-0/s/855914813762/scratchpad/audio-r8b/final P=desktop,phone S=mine,smash,tow; set --
echo "start $(date +%T)"
node stepped.mjs --checkout /home/user/wt-audio --port 4342 --out "$O" --profiles "$P" --scenarios "$S" --pilots 3 "$@"
echo "end $(date +%T)"
