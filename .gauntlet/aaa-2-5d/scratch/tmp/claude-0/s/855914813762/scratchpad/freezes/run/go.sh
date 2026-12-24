#!/bin/bash
set -e
for run in 1 2; do node trace-play.mjs "$1" "$2$run" 4480; done
