#!/bin/bash
cd "$(dirname "$0")" && node /home/user/wt-physics/.gauntlet/aaa-2-5d/harness/sync.mjs --client-port 4320 --out "$PWD/out" --seconds 60
