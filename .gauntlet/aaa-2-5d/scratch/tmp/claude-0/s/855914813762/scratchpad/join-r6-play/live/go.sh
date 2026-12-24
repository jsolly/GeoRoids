#!/usr/bin/env bash
# go.sh PROFILE SCENARIOS OUTNAME [QUERY] : live capture on the stack at 4470, crew undrawn.
export PLAY_QUERY="${4:-}"
H=/home/user/wt-join-r5/.gauntlet/aaa-2-5d/harness
for s in ${2//,/ }; do
  node --import $H/remote/undrawn-crew.mjs $H/capture.mjs --client-port 4470 --profiles "$1" --scenarios "$s" --max-clip-s 30 ${GOV:+--render-dpr governed} --out "$PWD/$3"
done
exit 0
