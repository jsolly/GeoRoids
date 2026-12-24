#!/usr/bin/env bash
cd "$(dirname "$0")"
H=/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness
node $H/perf.mjs --client-port 4470 --case desktop --seconds 20 --runs 2 --out "$PWD/desktop.json"
node $H/perf.mjs --client-port 4470 --case phone --throttle 1 --seconds 20 --runs 2 --out "$PWD/phone.json"
