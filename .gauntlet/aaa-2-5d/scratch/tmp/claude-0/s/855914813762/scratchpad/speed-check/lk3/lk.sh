#!/usr/bin/env bash
set -u
HERE=$PWD; WT=$(realpath /home/user/wt-speed-terrain); H=$WT/.gauntlet/aaa-2-5d/harness
cp lk.mjs "$H/lk.mjs"; mkdir -p out; cd "$WT" || exit 1
ROOT=${RUNNER_TEMP:-/tmp}/chktrees; mkdir -p "$ROOT"
git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git 3c29af98d9ac8d45e2ec17740e289788c2c5f43a && git worktree add -q --detach $ROOT/join 3c29af98d9ac8d45e2ec17740e289788c2c5f43a || exit 1
cp -R node_modules $ROOT/join/node_modules
node $H/stack.mjs start --checkout $ROOT/join --mode dev --client-port 4450 >/dev/null || exit 1
node $H/stack.mjs start --checkout "$WT" --mode dev --client-port 4470 >/dev/null || exit 1
for pr in $1; do for r in $2; do for n in join:4450 mine:4470; do
  timeout 400 node $H/lk.mjs ${n#*:} ${n%:*} $pr $r $HERE/out || echo "FAILED $n $pr $r"; done; done; done
exit 0
