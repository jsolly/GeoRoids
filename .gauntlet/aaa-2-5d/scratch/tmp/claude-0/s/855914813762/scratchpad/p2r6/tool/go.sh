#!/usr/bin/env bash
# go.sh NAME SPEC...: draw each spec file with the worktree's renderer into NAME-<sheet>.png here
set -e
cd "$(dirname "$0")"
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
n=$1; shift
for s in "$@"; do node sheet.mjs "$s.json" "./$n"; done
