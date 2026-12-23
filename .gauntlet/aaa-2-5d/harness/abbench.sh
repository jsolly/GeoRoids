#!/usr/bin/env bash
# The same measurement on two builds, in turn, on one machine.
set -u
H=.gauntlet/aaa-2-5d/harness; ROOT=$PWD; mkdir -p pout
FULL=${BASE_SHA:?}
sudo mdutil -a -i off >/dev/null 2>&1
git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git "$FULL" && git worktree add -q --detach ../base "$FULL" || exit 1
cp -Rc node_modules ../base/node_modules 2>/dev/null || cp -R node_modules ../base/node_modules
node $H/stack.mjs start --checkout "$ROOT" --client-port 4310 >/dev/null || exit 1
node $H/stack.mjs start --checkout "$(cd ../base && pwd)" --client-port 4330 >/dev/null || exit 1
sleep 20; uptime
B="--import ./$H/remote/undrawn-crew.mjs"
U="--disable-frame-rate-limit --disable-gpu-vsync"
c=${REMOTE_CASE%%-*}
perf() { node $1 $H/perf.mjs --client-port "$2" --case "$c" --seconds 25 ${5:-} --out "$ROOT/pout/$3-$c-$4.json" 2>&1 | grep -E "^\| (desk|phone)|Error"; }
for r in 1 2 3 4; do
  if [ $((r % 2)) = 1 ]; then o="join:4310 base:4330"; else o="base:4330 join:4310"; fi
  for n in $o; do perf "" "${n#*:}" "std-${n%:*}" "$r"; done
  for n in $o; do perf "$B" "${n#*:}" "solo-${n%:*}" "$r" "--throttle 1"; done
done
for r in 1 2 3; do
  if [ $((r % 2)) = 1 ]; then o="join:4310 base:4330"; else o="base:4330 join:4310"; fi
  for n in $o; do
    ROUNDS=8 PERF_ARGS="$U" node $B $H/bench.mjs "${n#*:}" "$c" 1 rock-field "$ROOT/pout/bench-${n%:*}-$c-1-$r.json" 2>&1 | tail -1 | cut -c1-600
  done
done
true
