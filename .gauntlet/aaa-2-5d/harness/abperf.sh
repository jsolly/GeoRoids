#!/usr/bin/env bash
# abperf.sh: the same measurement on two builds, in turn, on one machine.
set -u
H=.gauntlet/aaa-2-5d/harness; ROOT=$PWD; mkdir -p pout
BASE=937f940; FULL=${BASE_SHA:?}
git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git "$FULL" && git worktree add -q --detach ../base "$FULL" || exit 1
cp -Rc node_modules ../base/node_modules 2>/dev/null || cp -R node_modules ../base/node_modules
node $H/stack.mjs start --checkout "$ROOT" --client-port 4310 >/dev/null || exit 1
node $H/stack.mjs start --checkout "$(cd ../base && pwd)" --client-port 4330 >/dev/null || exit 1
one() { # name port case extra-node-args...
  local n=$1 p=$2 c=$3; shift 3
  node "$@" $H/perf.mjs --client-port "$p" --case "$c" --seconds 25 ${THR:-} --out "$ROOT/pout/$n.json" 2>&1 | grep -E "^\| (desk|phone)|failed|Error"
}
case $REMOTE_CASE in
  capped-*) c=${REMOTE_CASE#capped-}
    for r in 1 2 3; do echo "join $r"; one join-$c-$r 4310 $c; echo "base $r"; one base-$c-$r 4330 $c; done ;;
  uncapped-*) c=${REMOTE_CASE#uncapped-}
    export PERF_ARGS="--disable-frame-rate-limit --disable-gpu-vsync" PERF_QUERY="?performance=1&renderDpr=2" THR="--throttle 1"
    for r in 1 2 3; do echo "join $r"; one join-$c-$r 4310 $c --import ./$H/remote/undrawn-crew.mjs; echo "base $r"; one base-$c-$r 4330 $c --import ./$H/remote/undrawn-crew.mjs; done ;;
esac
