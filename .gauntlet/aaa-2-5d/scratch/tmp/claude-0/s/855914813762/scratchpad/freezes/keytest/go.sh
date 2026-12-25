#!/bin/bash
set -e
for take in now-1 fix-1 now-2 fix-2 now-3 fix-3; do bash cold.sh > /dev/null; node key.mjs "$take"; done
