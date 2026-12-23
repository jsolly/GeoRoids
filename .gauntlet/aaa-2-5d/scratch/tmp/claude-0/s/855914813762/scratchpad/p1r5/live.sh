#!/usr/bin/env bash
export PLAYWRIGHT_BROWSERS_PATH=/tmp/claude-0/s/855914813762/scratchpad/pw
cd /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness
timeout 400 node capture.mjs --client-port 4450 --out /tmp/claude-0/s/855914813762/scratchpad/p1r5/hc --profiles desktop,phone --scenarios contour-lock,fly-cruise
timeout 90 node perf.mjs --client-port 4450 --case desktop --seconds 20 --runs 1 --out /tmp/claude-0/s/855914813762/scratchpad/p1r5/perf.json
