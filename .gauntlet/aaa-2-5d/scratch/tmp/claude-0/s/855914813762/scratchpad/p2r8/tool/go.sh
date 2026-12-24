#!/usr/bin/env bash
# go.sh NAME SPEC...: draw level.json act.json head.json twin.json start.json fire.json weave.json small.json mid.json small2.json bank.json into NAME-<sheet>.png r8.json r8twin.json
set -e
cd "$(dirname "$0")"
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
n=$1; shift
for s in "$@"; do node sheet.mjs "$s.json" "./$n"; done
