#!/bin/bash
# On the throwaway Mac: forget the shaders macOS kept from the take before, as on a pilot's first game.
[ "$(uname)" = Darwin ] || { echo "cold.sh is for the throwaway Mac only"; exit 1; }
cache=$(getconf DARWIN_USER_CACHE_DIR)
find "$cache" -maxdepth 4 -name 'com.apple.metal*' -prune -print -exec rm -rf {} +
