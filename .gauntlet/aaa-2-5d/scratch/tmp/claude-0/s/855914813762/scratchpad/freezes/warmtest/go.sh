#!/bin/bash
set -e
bash cold.sh > /dev/null; TRY=1 node warm.mjs desktop try 4480
bash cold.sh > /dev/null; node warm.mjs desktop plain 4480
