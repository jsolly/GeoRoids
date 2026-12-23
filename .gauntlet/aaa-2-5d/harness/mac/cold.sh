#!/usr/bin/env bash
# Forget every compiled Metal pipeline, so the next browser starts as on a player's first visit.
shopt -s nullglob
cache="$(getconf DARWIN_USER_CACHE_DIR)"
found=("$cache"*/com.apple.metal* "$cache"com.apple.metal*)
echo "cold: removing ${#found[@]} Metal caches"
((${#found[@]})) && rm -rf "${found[@]}"
exit 0
