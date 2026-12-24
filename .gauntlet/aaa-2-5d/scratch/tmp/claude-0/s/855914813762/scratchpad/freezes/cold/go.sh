#!/bin/bash
set -e
for take in 1 2; do for profile in phone desktop; do bash cold.sh; node trace-play.mjs "$profile" "$1$take" 4480; done; done
