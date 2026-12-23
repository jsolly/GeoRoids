export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
cd /tmp/claude-0/s/855914813762/scratchpad/critic-p16r4
for a in "hangar.mjs desktop engine-torch" "hangar.mjs phone engine-torch" "fly.mjs desktop engine-torch" "fly.mjs desktop engine-vane" "fly.mjs phone engine-vane"; do
 echo "== $a $(date +%T)"; flock /tmp/claude-0/s/855914813762/scratchpad/harness.lock timeout 560 node scripts/$a 2>&1 | cut -c1-200; echo "ended $(date +%T)"; done
