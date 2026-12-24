#!/usr/bin/env bash
# two.sh PROFILE SCENARIOS QUERY : the same scenes on f96af65c (4430) and this checkout (4470).
set -u
HERE=$PWD; WT=$(realpath /home/user/wt-join-r5); H=$WT/.gauntlet/aaa-2-5d/harness; export PLAY_QUERY="${3:-}"
cd "$WT" || exit 1
ROOT=${RUNNER_TEMP:?}/trees; mkdir -p "$ROOT"
git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git f96af65c121b9257394e0cddf098f9f70cda27ba && git worktree add -q --detach $ROOT/base f96af65c121b9257394e0cddf098f9f70cda27ba || exit 1
cp -Rc node_modules $ROOT/base/node_modules 2>/dev/null || cp -R node_modules $ROOT/base/node_modules
node $H/stack.mjs start --checkout $ROOT/base --client-port 4430 >/dev/null || exit 1
for s in ${2//,/ }; do for p in base:4430 join:4470; do
  node --import $H/remote/undrawn-crew.mjs $H/capture.mjs --client-port ${p#*:} --profiles "$1" --scenarios "$s" --max-clip-s 30 --out "$HERE/out-${p%:*}"
done; done
exit 0
