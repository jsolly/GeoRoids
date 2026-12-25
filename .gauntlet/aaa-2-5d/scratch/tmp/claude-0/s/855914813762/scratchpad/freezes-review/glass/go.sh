#!/bin/bash
set -e
for take in glass-1 same-1 glass-2 same-2 glass-3 same-3; do bash cold.sh > /dev/null; node glass.mjs "$take"; done
