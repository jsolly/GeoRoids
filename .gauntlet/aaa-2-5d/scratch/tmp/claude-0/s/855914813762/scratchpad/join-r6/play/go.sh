#!/usr/bin/env bash
# go.sh PROFILE SCENARIOS : the harness's own live capture, three pilots, on the stack at 4470.
node /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/capture.mjs --client-port 4470 --profiles "$1" --scenarios "$2" --max-clip-s 25 --out "$PWD/out-$1"
