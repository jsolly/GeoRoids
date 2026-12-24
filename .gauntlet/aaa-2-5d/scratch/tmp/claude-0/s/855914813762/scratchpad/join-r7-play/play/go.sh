#!/usr/bin/env bash
# go.sh PROFILE SCENARIOS [canvas]
if [ "$3" = canvas ]; then
  sed -e "s#from '\./#from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/#" -e 's#?performance=1&renderDpr#?worldRenderer=canvas2d\&performance=1\&renderDpr#' /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/capture.mjs > cap-canvas.mjs
  node cap-canvas.mjs --client-port 4470 --profiles "$1" --scenarios "$2" --max-clip-s 25 --out "$PWD/out-canvas"
else
  node /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/capture.mjs --client-port 4470 --profiles "$1" --scenarios "$2" --max-clip-s 25 --out "$PWD/out-$1"
fi
