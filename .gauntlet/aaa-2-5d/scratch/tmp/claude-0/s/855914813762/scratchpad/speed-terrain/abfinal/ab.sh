#!/usr/bin/env bash
# ab.sh TAKES PROFILES: 937f940 (base), 3c29af9 (join) and this checkout (mine) in turn on one machine.
set -u
HERE=$PWD; WT=$(realpath /home/user/wt-speed-terrain); H=$WT/.gauntlet/aaa-2-5d/harness; OUT=$HERE/out; mkdir -p "$OUT"
sudo mdutil -a -i off >/dev/null 2>&1; sudo launchctl disable system/com.apple.metadata.mds >/dev/null 2>&1
cp perf-prof.mjs "$H/perf-prof.mjs"
cd "$WT" || exit 1
ROOT=${RUNNER_TEMP:-$(dirname "$(pwd -P)")}/abtrees; mkdir -p "$ROOT" || exit 1; echo "trees in $ROOT"
for n in base:937f940b1930905bd9ec30ec35d0f3e433732356 join:3c29af98d9ac8d45e2ec17740e289788c2c5f43a; do
  git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git "${n#*:}" && git worktree add -q --detach $ROOT/${n%:*} "${n#*:}" || exit 1
  cp -Rc node_modules $ROOT/${n%:*}/node_modules 2>/dev/null || cp -R node_modules $ROOT/${n%:*}/node_modules
done
node $H/stack.mjs start --checkout "$WT" --client-port 4470 >/dev/null || exit 1
node $H/stack.mjs start --checkout $ROOT/base --client-port 4430 >/dev/null || exit 1
node $H/stack.mjs start --checkout $ROOT/join --client-port 4450 >/dev/null || exit 1
for p in 4430 4450 4470; do node $H/stack.mjs status --client-port $p | grep -q clientUrl || { echo "no stack on $p"; node $H/stack.mjs status --client-port $p; }; done
sleep 20; uptime
take() { # name port n profile
  PROFILE=$4 node --import $H/remote/undrawn-crew.mjs $H/perf-prof.mjs --client-port $2 --case desktop --throttle 1 --seconds 25 --out "$OUT/$5-$1-$3.json" 2>&1 | grep -E "^\| desk|Error"
}
all=(base:4430 mine:4470 join:4450)
turns() { # takes label profile
  for r in $(seq 1 "$1"); do for i in 0 1 2; do n=${all[$(((r + i) % 3))]}; echo -n "$2 ${n%:*} $r "; take ${n%:*} ${n#*:} $r "$3" "$2"; done; done
}
turns "$1" solo ''
turns "$2" prof 1
exit 0
