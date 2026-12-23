#!/bin/bash
export PATH=$(cd /home/user/wt-audio && mise where node)/bin:$PATH
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers HARNESS_PLAYWRIGHT=/opt/node-tools
cd /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness
node capture.mjs --client-port 4340 --out "$1" --profiles "$2" --scenarios "$3" --pilots 3
