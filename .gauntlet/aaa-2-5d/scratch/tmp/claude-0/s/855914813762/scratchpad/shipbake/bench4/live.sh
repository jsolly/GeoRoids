#!/usr/bin/env bash
cd "$(dirname "$0")"
node live.mjs new
node bench.mjs out/bench
