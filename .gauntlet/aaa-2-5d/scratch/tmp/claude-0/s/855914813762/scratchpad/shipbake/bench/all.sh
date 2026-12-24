#!/usr/bin/env bash
cd "$(dirname "$0")"
node live.mjs "$1"
[[ $1 == new ]] && node bench.mjs out/bench
exit 0
