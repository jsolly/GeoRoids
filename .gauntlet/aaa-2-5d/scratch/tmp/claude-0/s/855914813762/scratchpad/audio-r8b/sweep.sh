cd /tmp/claude-0/s/855914813762/scratchpad/audio-r8b/rt
for p in ${P:-desktop}; do TAG=-sw bash run.sh $p smash; (cd ..; python3 ladder.py rt/$p-sw/smash.wav | grep -v latch; python3 flat.py rt/$p-sw/smash.wav | tail -1;python3 pk.py rt/$p-sw/smash.wav | grep crack | cut -c40-170); done
