#!/usr/bin/env bash
set -u
H=.gauntlet/aaa-2-5d/harness; ROOT=$PWD; mkdir -p pout
FULL=${BASE_SHA:?}
sudo mdutil -a -i off >/dev/null 2>&1; sudo launchctl disable system/com.apple.metadata.mds >/dev/null 2>&1
git fetch -q --depth 1 https://github.com/jsolly/GeoRoids.git "$FULL" && git worktree add -q --detach ../base "$FULL" || exit 1
cp -Rc node_modules ../base/node_modules 2>/dev/null || cp -R node_modules ../base/node_modules
for d in . ../base; do sed -i.bak 's/vite: { ...vite, plugins/vite: { ...vite, build: { ...vite.build, minify: false }, plugins/' $d/config/app/astro.ts; grep -c 'minify: false' $d/config/app/astro.ts; done
node $H/stack.mjs start --checkout "$ROOT" --client-port 4310 >/dev/null || exit 1
node $H/stack.mjs start --checkout "$(cd ../base && pwd)" --client-port 4330 >/dev/null || exit 1
sleep 20; uptime; ps -Ao pcpu,comm -r | head -12
B="--import ./$H/remote/undrawn-crew.mjs"
U="--disable-frame-rate-limit --disable-gpu-vsync"
c=$REMOTE_CASE
if [ "$c" = try ]; then for n in join:4310 base:4330; do PERF_ARGS="$U" node $B $H/bench.mjs "${n#*:}" desktop 1 rock-field "$ROOT/pout/bench-${n%:*}.json"; done; exit 0; fi
for r in 1 2; do
  for n in join:4310 base:4330; do
    PERF_QUERY="?performance=1" PROFILE=1 node $B $H/perf.mjs --client-port "${n#*:}" --case "$c" --throttle 1 --seconds 25 --out "$ROOT/pout/prof-${n%:*}-$c-$r.json" 2>&1 | grep -E "^\| (desk|phone)|Error"
    PERF_ARGS="$U" node $B $H/bench.mjs "${n#*:}" "$c" 1 rock-field "$ROOT/pout/bench-${n%:*}-$c-1-$r.json" 2>&1 | tail -1 | cut -c1-1500
  done
done
true
