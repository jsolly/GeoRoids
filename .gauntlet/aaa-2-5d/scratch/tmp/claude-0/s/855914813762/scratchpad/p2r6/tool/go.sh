#!/usr/bin/env bash
# go.sh NAME SPEC...: draw each spec file (big.json, ring.json, move.json, mix.json, seq.json, play.json) into NAME-<sheet>.png here
set -e
cd "$(dirname "$0")"
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
n=$1; shift
for s in "$@"; do node sheet.mjs "$s.json" "./$n"; done
