S=/tmp/claude-0/s/855914813762/scratchpad
for p in desktop phone; do for i in $(seq 1 80); do
 flock $S/harness.lock node $S/crit-hud5/play.mjs $p > $S/crit-hud5/play-$p.log 2>&1; r=$?
 grep -q "jobs already wait" $S/crit-hud5/play-$p.log || break; sleep 25; done; echo "$p exit $r"; done
