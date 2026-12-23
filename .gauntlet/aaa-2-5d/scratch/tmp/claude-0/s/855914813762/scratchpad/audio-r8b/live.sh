#!/bin/bash
# live.sh <out> <profiles> <scenarios>: real-time capture against my own stack on 4348
export PATH=$(cd /home/user/wt-audio && mise where node)/bin:$PATH
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers HARNESS_PLAYWRIGHT=/opt/node-tools
cd /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness
echo "start $(date +%T)"
node capture.mjs --client-port 4348 --out "$1" --profiles "$2" --scenarios "$3" --pilots 3
echo "end $(date +%T)"
