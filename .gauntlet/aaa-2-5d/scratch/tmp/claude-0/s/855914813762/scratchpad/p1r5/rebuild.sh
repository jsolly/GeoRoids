#!/usr/bin/env bash
# rebuild.sh <distname>: build the worktree and publish it as p1r5/<distname>
set -e
D=/tmp/claude-0/s/855914813762/scratchpad/p1r5
cd /home/user/wt-p1-floor
npm run build > $D/build.log 2>&1 || { tail -20 $D/build.log; exit 1; }
rm -rf "$D/$1.new"; cp -r dist "$D/$1.new"; rm -rf "${D:?}/$1"; mv "$D/$1.new" "$D/$1"; echo built $1 $(date +%T)
