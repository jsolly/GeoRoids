#!/bin/bash
# The new checkout is up on 4480; a copy of it with the five files as they were goes up on 4490.
set -e
HERE=$PWD
WT=/home/user/wt-speed-draw
OLD=$HOME/before-build
mkdir "$OLD"
(cd "$WT" && tar --exclude=./node_modules --exclude=./.gauntlet --exclude=./dist --exclude=./.git -cf - .) | (cd "$OLD" && tar xf -)
ln -s "$(cd "$WT/node_modules" && pwd -P)" "$OLD/node_modules"
cp "$HERE/hangarController.before.ts" "$OLD/src/rendering/hangar/hangarController.ts"
cp "$HERE/occlusion.before.ts" "$OLD/src/rendering/hangar/hero/occlusion.ts"
cp "$HERE/glProgram.before.ts" "$OLD/src/rendering/hangar/hero/glProgram.ts"
cp "$HERE/stageSet.before.ts" "$OLD/src/rendering/hangar/hero/stageSet.ts"
cp "$HERE/hangarModel.before.ts" "$OLD/src/rendering/hangar/hangarModel.ts"
node "$WT/.gauntlet/aaa-2-5d/harness/stack.mjs" start --checkout "$OLD" --client-port 4490
for profile in desktop phone; do
  for take in old1:4490 new1:4480 new2:4480 old2:4490; do
    bash cold.sh
    node trace-play.mjs "$profile" "${take%:*}" "${take#*:}"
  done
done
node "$WT/.gauntlet/aaa-2-5d/harness/stack.mjs" stop --client-port 4490
