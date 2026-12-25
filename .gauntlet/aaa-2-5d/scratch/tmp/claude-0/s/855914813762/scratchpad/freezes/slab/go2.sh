#!/bin/bash
set -e
for take in icon1 icon2; do bash cold.sh; node trace-play.mjs desktop "$take" 4480; done
