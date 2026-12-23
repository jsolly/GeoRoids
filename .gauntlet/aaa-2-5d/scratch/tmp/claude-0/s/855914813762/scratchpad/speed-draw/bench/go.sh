#!/usr/bin/env bash
# go.sh RUNNER JOB [minutes]
B=/tmp/claude-0/s/855914813762/scratchpad/speed-draw/bench
mkdir -p $B/../r; rm -rf $B/../r/$2
cd /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness && node remote/remote.mjs play --checkout /home/user/GeoRoids --files $B,$B/jobs/$2.json --out $B/../r/$2 --runner $1 --minutes ${3:-15} -- node run.mjs $2 > $B/../r/$2.log 2>&1
cat $B/../r/$2/remote-logs/play.log
