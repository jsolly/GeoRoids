#!/usr/bin/env bash
# fps.sh CASE THROTTLE SOLO_BLOCKS ALL_BLOCKS : 937f940 (base), 3c29af9 (join) and the head (mine), every order in turn.
set -u
HERE=$PWD; WT=$(realpath /home/user/wt-speed-terrain); H=$WT/.gauntlet/aaa-2-5d/harness; OUT=$HERE/out; mkdir -p "$OUT"
sudo mdutil -a -i off >/dev/null 2>&1
cp perf-chk.mjs "$H/perf-chk.mjs"
cd "$WT" || exit 1
ROOT=${RUNNER_TEMP:-$(dirname "$(pwd -P)")}/chktrees; mkdir -p "$ROOT" || exit 1
for n in base:937f940b1930905bd9ec30ec35d0f3e433732356 join:3c29af98d9ac8d45e2ec17740e289788c2c5f43a; do
  git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git "${n#*:}" && git worktree add -q --detach $ROOT/${n%:*} "${n#*:}" || exit 1
  cp -Rc node_modules $ROOT/${n%:*}/node_modules 2>/dev/null || cp -R node_modules $ROOT/${n%:*}/node_modules
done
node $H/stack.mjs start --checkout "$WT" --client-port 4470 >/dev/null || exit 1
node $H/stack.mjs start --checkout $ROOT/base --client-port 4430 >/dev/null || exit 1
node $H/stack.mjs start --checkout $ROOT/join --client-port 4450 >/dev/null || exit 1
sleep 20; sysctl -n machdep.cpu.brand_string hw.ncpu 2>/dev/null; uptime
orders=("base mine join" "join base mine" "mine join base" "base join mine" "mine base join" "join mine base")
port() { case $1 in base) echo 4430;; join) echo 4450;; mine) echo 4470;; esac; }
blocks() { # n label import
  for r in $(seq 1 "$1"); do for n in ${orders[$(((r - 1) % 6))]}; do echo -n "$2 $n $r "
    node $3 $H/perf-chk.mjs --client-port $(port $n) --case "$CASE" --throttle "$THR" --seconds 25 --out "$OUT/$2-$n-$r.json" 2>&1 | grep -E "^\| (desk|phone)|Error"; done; done
}
CASE=$1; THR=$2
blocks "$3" solo "--import $H/remote/undrawn-crew.mjs"
blocks "$4" all ""
PROFILE=1 blocks "${5:-0}" prof "--import $H/remote/undrawn-crew.mjs"
uptime; exit 0
