#!/bin/bash
# The new checkout is up on 4480; a copy of it with the warm-up as it was goes up on 4490.
set -e
HERE=$PWD
OLD=$HOME/before-build
HARNESS=/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness
mkdir "$OLD"
(cd "$1" && tar --exclude=./node_modules --exclude=./.gauntlet --exclude=./dist --exclude=./.git -cf - .) | (cd "$OLD" && tar xf -)
ln -s "$(cd "$1/node_modules" && pwd -P)" "$OLD/node_modules"
cp "$HERE/hudWarmUp.before.ts" "$OLD/src/rendering/hud/hudWarmUp.ts"
node "$HARNESS/stack.mjs" start --checkout "$OLD" --client-port 4490
for profile in desktop phone; do
  for take in old1:4490 new1:4480 new2:4480 old2:4490; do
    bash cold.sh
    node trace-play.mjs "$profile" "${take%:*}" "${take#*:}"
  done
done
node "$HARNESS/stack.mjs" stop --client-port 4490
