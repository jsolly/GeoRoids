#!/bin/bash
set -e
for take in pad-1 soft-1 now-1 pad-2 soft-2 pad-3 soft-3; do bash cold.sh > /dev/null; node key.mjs "$take"; done
