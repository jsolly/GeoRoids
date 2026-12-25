#!/bin/bash
set -e
for take in slab1 slab2 slab3; do bash cold.sh; node trace-play.mjs desktop "$take" 4480; done
