#!/bin/bash
set -e
bash cold.sh > /dev/null; node pipe.mjs; rm -f pipe-trace.json
