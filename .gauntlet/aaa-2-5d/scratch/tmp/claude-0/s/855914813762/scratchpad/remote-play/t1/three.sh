#!/usr/bin/env bash
D=/tmp/claude-0/s/855914813762/scratchpad/remote-play/t1
echo "bash $BASH_VERSION on $(uname -sm), cwd $PWD, args $*"
LIVE_SLOT_MINUTES=6 ../../live-slot.sh bash -c 'echo slot ok'
/tmp/claude-0/s/855914813762/scratchpad/gate-slot.sh echo gate ok
flock /tmp/claude-0/s/855914813762/scratchpad/harness.lock echo flock ok
ls -d /home/user/* /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness /opt/pw-browsers/ /opt/node-tools/node_modules/playwright /tmp/claude-0/s/855914813762/scratchpad/pw/
date +%T; stat -c %s three.sh
timeout 2 sleep 9; echo "timeout $?"
mkdir -p $D/deep/out; echo in > "$D/deep/out/a:b.txt"; echo out > /tmp/loose.txt
echo tree > /home/user/wt-remote-play/stray.txt; echo '{"changed":1}' > $D/data.json
grep -c . data.json; node deep/pic.mjs
exit 3
