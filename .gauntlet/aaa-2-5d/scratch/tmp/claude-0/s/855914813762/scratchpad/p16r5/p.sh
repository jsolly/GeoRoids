#!/bin/bash
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
exec flock /tmp/claude-0/s/855914813762/scratchpad/harness.lock timeout 900 node /tmp/claude-0/s/855914813762/scratchpad/p16r5/probe.mjs "$@"
