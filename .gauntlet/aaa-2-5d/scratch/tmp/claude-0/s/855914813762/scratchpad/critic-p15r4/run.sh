export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers HARNESS_PLAYWRIGHT=/opt/node-tools
cd /tmp/claude-0/s/855914813762/scratchpad
for s in 1 2 3 4; do flock harness.lock timeout 540 node critic-p15r4/play.mjs $s > critic-p15r4/play-$s.log 2>&1; echo "stage $s exit $?"; done
