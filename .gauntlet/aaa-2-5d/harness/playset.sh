H=.gauntlet/aaa-2-5d/harness; mkdir -p pout
for c in desktop phone; do REMOTE_CASE=$c node --import ./$H/remote/undrawn-crew.mjs $H/capture.mjs --client-port 4310 --profiles $c --scenarios town-hangar --out pout/town-$c 2>&1 | grep -vE "frame |starting game" | tail -30; done
true
