#!/usr/bin/env bash
# go.sh OUT JOB.json...
set -e
D=/tmp/claude-0/s/855914813762/scratchpad
cd $D/p16still
mkdir -p out
bash bundle.sh
node still.mjs "$@" 2>&1 | grep -v 'GPU stall' | cut -c1-600
