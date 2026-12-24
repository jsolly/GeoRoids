#!/usr/bin/env bash
# ab.sh PROFILE THROTTLE PAIRS : f96af65c (base) and this checkout (join) in turn on one machine.
set -u
HERE=$PWD; WT=$(realpath /home/user/wt-join-r5); H=$WT/.gauntlet/aaa-2-5d/harness; mkdir -p "$HERE/out"
sudo mdutil -a -i off >/dev/null 2>&1; sudo launchctl disable system/com.apple.metadata.mds >/dev/null 2>&1
cd "$WT" || exit 1
ROOT=${RUNNER_TEMP:?}/abtrees; mkdir -p "$ROOT"
git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git f96af65c121b9257394e0cddf098f9f70cda27ba && git worktree add -q --detach $ROOT/base f96af65c121b9257394e0cddf098f9f70cda27ba || exit 1
cp -Rc node_modules $ROOT/base/node_modules 2>/dev/null || cp -R node_modules $ROOT/base/node_modules
git -C $ROOT/base log -1 --format=%H
node $H/stack.mjs start --checkout $ROOT/base --client-port 4430 >/dev/null || exit 1
sleep ${4:-20}; uptime
take() { node --import $H/remote/undrawn-crew.mjs "$HERE/take.mjs" $2 $PROFILE "$HERE/out/$PROFILE-$1-$3.json" $THROTTLE 2>&1 | tail -3; }
PROFILE=$1; THROTTLE=$2
for n in $(seq 1 "$3"); do
  if [ $((n % 2)) = 1 ]; then take base 4430 $n; take join 4470 $n; else take join 4470 $n; take base 4430 $n; fi
done
[ -n "${5:-}" ] && { cd "$HERE/gb" && node run.mjs cmp; }
exit 0
