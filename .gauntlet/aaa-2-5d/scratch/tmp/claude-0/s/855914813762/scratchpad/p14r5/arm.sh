#!/usr/bin/env bash
# arm.sh OUT CASES [extra stepped args]
H=/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness; S=/tmp/claude-0/s/855914813762/scratchpad/p14r5
cd "$H" && exec node remote/remote.mjs run --harness "$H" --checkout /home/user/wt-p14-hud --out "$S/$1" --collect sout --runner arm --minutes 40 --each "$2" -- 'node .gauntlet/aaa-2-5d/harness/stepped.mjs --checkout . --out sout --profiles ${REMOTE_CASE%%-*} --scenarios ${REMOTE_CASE#*-} --settle 4' > "$S/$1.log" 2>&1
