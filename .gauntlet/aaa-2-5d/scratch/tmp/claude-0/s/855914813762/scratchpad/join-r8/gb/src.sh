#!/bin/bash
# src.sh REV NAME : the sources of a revision, beside this folder, and their bundle
set -e
G=/tmp/claude-0/s/855914813762/scratchpad/join-r8
mkdir -p $G/src-$2; cd /home/user/wt-join-r5
if [ "$1" = WORK ]; then tar cf - src shared shared-types.ts package.json tsconfig.json tsconfig.frontend.json setup config 2>/dev/null | tar xf - -C $G/src-$2; else git archive $1 src shared shared-types.ts package.json tsconfig.json tsconfig.frontend.json setup config | tar xf - -C $G/src-$2; fi
ln -sfn /home/user/wt-join-r5/node_modules $G/src-$2/node_modules
cd $G/gb && node build.mjs $G/src-$2 $2
