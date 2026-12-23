#!/usr/bin/env bash
# ab.sh CASE PAIRS: the live game with and without the drawing change, in turn, on one machine.
set -u
WT=/home/user/wt-speed-draw; H=/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness; HERE=$PWD; mkdir -p pout
R=$(cd $WT && pwd -P); B=$(dirname "$R")/wt-before; cp -Rc "$R" "$B" 2>/dev/null || cp -R "$R" "$B" || exit 1
node -e "
import('$HERE/before-src.mjs').then(({ before }) => { const fs = require('fs');
  for (const [f, s] of Object.entries(before)) { const p = '$B/' + f; if (s === null) fs.rmSync(p, { force: true }); else fs.writeFileSync(p, s); } });"
rm -rf $B/node_modules/.vite
cd $H; [ -n "${3:-}" ] && EXTRA="--import ./remote/undrawn-crew.mjs"; node stack.mjs start --checkout $B --client-port 4490 || exit 1
one() { node ${EXTRA:-} perf.mjs --client-port $2 --case $3 --seconds 25 --out $HERE/pout/$1.json 2>&1 | grep -E "^\| (desk|phone)|failed|Error" | sed "s/^/$1 /"; }
for r in $(seq 1 $2); do one before-$1-$r 4490 $1; one after-$1-$r 4470 $1; done
