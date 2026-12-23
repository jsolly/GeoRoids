#!/usr/bin/env bash
if ((BASH_VERSINFO[0] < 5)); then echo old bash; exit 1; fi
set -u
echo "machine $(uname -sm) cwd $PWD args $*"
mkdir -p shots; date > "shots/when at noon.txt"; : > shots/empty.txt
exec /tmp/claude-0/s/855914813762/scratchpad/live-slot.sh node one.mjs "$@"
