#!/bin/bash
set -e
for take in fix1 fix2; do for profile in phone desktop; do bash cold.sh; node trace-play.mjs "$profile" "$take" 4480; done; done
