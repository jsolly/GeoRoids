H=.gauntlet/aaa-2-5d/harness
node --import ./$H/remote/undrawn-crew.mjs $H/capture.mjs --client-port 4310 --profiles $REMOTE_CASE --scenarios town-hangar --out pout/town 2>&1 | grep -vE "frame |starting game" | tail -6
true
