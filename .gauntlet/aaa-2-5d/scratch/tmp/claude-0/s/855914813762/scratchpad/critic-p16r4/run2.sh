export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
cd /tmp/claude-0/s/855914813762/scratchpad/critic-p16r4
go(){ for t in $(seq 1 40); do echo "== $* try $t $(date +%T)"; flock /tmp/claude-0/s/855914813762/scratchpad/harness.lock timeout 560 node scripts/$* > last.txt 2>&1; cat last.txt; grep -q "refused, not queued" last.txt || break; sleep 60; done; echo "ended $* $(date +%T)"; }
go ab.mjs; go inflight.mjs phone engine-vane
