#!/bin/bash
set -e
bash cold.sh > /dev/null
node sweep.mjs "$1" "$2" "${@:3}"
