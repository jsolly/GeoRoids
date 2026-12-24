#!/usr/bin/env bash
# all.sh STEP... : profile:scenarios[:canvas] or live[:canvas]
for s in "$@"; do IFS=: read -r a b c <<<"$s"
 if [ "$a" = live ]; then if [ "$b" = canvas ]; then node live.mjs '?worldRenderer=canvas2d'; else node live.mjs; fi; else bash go.sh "$a" "$b" "$c"; fi
done
