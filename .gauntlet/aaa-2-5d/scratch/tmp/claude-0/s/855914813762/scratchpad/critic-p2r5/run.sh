export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers HARNESS_PLAYWRIGHT=/opt/node-tools
for a in "desktop scout" "phone hauler"; do
 for i in $(seq 1 90); do
  flock /tmp/claude-0/s/855914813762/scratchpad/harness.lock timeout 580 node play.mjs $a > play-${a% *}.log 2>&1; rc=$?
  [ $rc = 64 ] || break; sleep 20
 done; echo "$a rc=$rc"
done
