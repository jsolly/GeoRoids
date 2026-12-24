#!/usr/bin/env bash
# first use of the tool key: the head, and the head with only the old ring put back
set -u
HERE=$PWD; WT=$(realpath /home/user/wt-speed-terrain); H=$WT/.gauntlet/aaa-2-5d/harness; cp rg.mjs "$H/rg.mjs"; cd "$WT" || exit 1
sudo mdutil -a -i off >/dev/null 2>&1
ROOT=${RUNNER_TEMP:-/tmp}/chktrees; mkdir -p "$ROOT"
for n in base:937f940b1930905bd9ec30ec35d0f3e433732356 join:3c29af98d9ac8d45e2ec17740e289788c2c5f43a; do git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git "${n#*:}" && git worktree add -q --detach $ROOT/${n%:*} "${n#*:}" || exit 1; ln -s "$WT/node_modules" $ROOT/${n%:*}/node_modules; done
git worktree add -q --detach $ROOT/oldring HEAD || exit 1; cp $HERE/oldring.html $ROOT/oldring/src/components/game/ActionControls.svelte; cp -Rc node_modules $ROOT/oldring/node_modules 2>/dev/null || cp -R node_modules $ROOT/oldring/node_modules
echo "== one patch"; for r in 1 2 3; do for n in $ROOT/base $ROOT/join "$WT"; do ./node_modules/.bin/tsx $HERE/bench.mts $n 100; done; done
node $H/stack.mjs start --checkout "$WT" --client-port 4470 >/dev/null || exit 1
node $H/stack.mjs start --checkout $ROOT/oldring --client-port 4450 >/dev/null || exit 1
sleep 15
for r in 1 2 3 4 5 6; do o="4470:svg 4450:old"; [ $((r % 2)) = 0 ] && o="4450:old 4470:svg"; for n in $o; do node $H/rg.mjs ${n%:*} ${n#*:}; done; done
exit 0
