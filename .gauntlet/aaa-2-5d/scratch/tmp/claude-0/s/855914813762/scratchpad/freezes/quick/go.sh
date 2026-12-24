#!/bin/bash
set -e
for ms in 60 500 1200; do for p in desktop phone; do bash cold.sh >/dev/null; node quick.mjs $p after$ms 4480 $ms; done; done
