export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
S=/tmp/claude-0/s/855914813762/scratchpad
for i in $(seq 1 100); do
 flock $S/harness.lock bash -c "cd $S/crit-hud5; timeout 300 node play.mjs desktop > pd.log 2>&1; timeout 285 node play.mjs phone > pp.log 2>&1" > $S/crit-hud5/q.log 2>&1; r=$?
 grep -q "jobs already wait" $S/crit-hud5/q.log || break; sleep 20; done; echo "exit $r"
