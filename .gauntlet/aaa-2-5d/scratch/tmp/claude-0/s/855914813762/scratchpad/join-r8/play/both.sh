#!/bin/bash
cd "$(dirname "$0")"
for p in desktop phone; do node play.mjs $p; done
