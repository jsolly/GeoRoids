#!/bin/bash
# go.sh PROFILE TAKE...: the new checkout is up on 4480; a copy of it with the *.before files put back goes up on 4490.
set -e
HERE=$PWD; WT=/tmp/claude-0/s/855914813762/scratchpad/freezes/fit-tree; H=/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness; OLD=$HOME/before-build
profile=$1; shift
if [[ " $* " == *" old"* ]]; then
  mkdir "$OLD"
  (cd "$WT" && tar --exclude=./node_modules --exclude=./.gauntlet --exclude=./dist --exclude=./.git -cf - .) | (cd "$OLD" && tar xf -)
  ln -s "$(cd "$WT/node_modules" && pwd -P)" "$OLD/node_modules"
  for f in before__*; do g=${f#before__}; g=${g%.txt.json}; cp "$f" "$OLD/${g//__//}"; done
  node "$H/stack.mjs" start --checkout "$OLD" --client-port 4490
fi
for tag in "$@"; do
  port=4480; [[ $tag == old* ]] && port=4490
  bash cold.sh > /dev/null
  node trace-play.mjs "$profile" "$tag" "$port"
done
