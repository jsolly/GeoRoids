export LIVE_SLOT_MINUTES=10
L=/tmp/claude-0/s/855914813762/scratchpad/harness.lock; I=$(stat -c %i $L)
for i in $(seq 1 200); do
 n=$(grep -c -- "-> .*:$I " /proc/locks)
 if [ "$n" -lt 2 ]; then echo "slot attempt $(date +%T) waiting=$n"; flock $L node live.mjs; r=$?; echo exit $r; [ $r -ne 64 ] && break; fi
 sleep 15; done
