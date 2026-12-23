#!/bin/bash
H=/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs
node $H stop --checkout /home/user/wt-p16-hangar --client-port 4500 2>&1 | tail -2
cd /home/user/wt-p16-hangar && node $H start --checkout /home/user/wt-p16-hangar --client-port 4500 --mode built --live-minutes 240 2>&1 | tail -3
