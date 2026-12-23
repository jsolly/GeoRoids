#!/usr/bin/env bash
# Throwaway check of the staging fix. $1 = case.
set -u
ROOT=$PWD; H=$HARNESS_DIR; O=$ROOT/vout; mkdir -p "$O"
PORT=4400; fails=0
undrawn=(--import "$H/remote/undrawn-crew.mjs")
variant() { # name: a full copy of the harness beside the real one
  D="$H-$1"; cp -r "$H" "$D"; undrawn=(--import "$D/remote/undrawn-crew.mjs"); }
up() { PORT=$((PORT+10)); node "$1/stack.mjs" start --checkout "$ROOT" --client-port $PORT || exit 9; }
down() { node "$1/stack.mjs" stop --client-port $PORT; }
take() { # dir label args... : one capture, its time and result
  local d=$1 l=$2; shift 2; local t=$SECONDS
  node "${undrawn[@]}" "$d/capture.mjs" --client-port $PORT --out "$O/$l" "$@" >"$O/$l.log" 2>&1; local s=$?
  echo "=== $l exit $s in $((SECONDS-t)) s"
  grep -E '\| (desktop|phone|wide) \||failed:|^ *(desktop|phone|wide) ' "$O/$l.log"
  [ $s = 0 ] || fails=$((fails+1)); }
plant() { # append to scenarios.mjs in $1: a rock of $3 at gap $4 from pilot index 0..2, in scenario $2
cat >> "$1/scenarios.mjs" <<JS
{ const s = scenarios['$2']; const was = s.stage; s.stage = (layout) => { const scene = was(layout);
  const at = [scene.observer, ...(scene.wingmen ?? [])][$5];
  return { ...scene, rocks: [...scene.rocks, { name: 'planted-$5', material: 'metal', size: $3, at: { x: at.x + $4, y: at.y } }] }; }; }
JS
}
case $1 in
  turns) up "$H"
    for i in 1 2 3 4 5 6 7 8 9 10; do take "$H" "stage-$i" --stage-only --scenarios fly-turns --profiles desktop; done
    for i in 1 2 3; do take "$H" "more-$i" --stage-only --scenarios fly-turns --profiles phone,wide; done
    for i in 1 2 3; do take "$H" "rec-$i" --scenarios fly-turns --profiles desktop; done
    down "$H";;
  all-*) up "$H"; take "$H" "$1" --stage-only --profiles "${1#all-}"; down "$H";;
  linux) up "$H"
    for i in 1 2 3 4; do take "$H" "linux-$i" --stage-only --scenarios fly-turns --profiles desktop; done; down "$H";;
  break) # planted rocks, then the fix undone in steps, then the whole old harness
    variant planted; plant "$D" mine 30 0 0; plant "$D" fly-cruise 30 0 1; plant "$D" contour-lock 30 60 2
    up "$D"; take "$D" planted-stage --stage-only --scenarios mine,fly-cruise,contour-lock --profiles desktop,phone
    take "$D" planted-record --scenarios mine --profiles desktop; down "$D"
    variant late; plant "$D" mine 30 20 0; plant "$D" fly-cruise 30 20 1; plant "$D" contour-lock 30 60 2
    perl -0pi -e 's/(function requireClearOfRocks\(hulls, rocks\) \{)/$1 return;/' "$D/stage-server.mjs"
    up "$D"; take "$D" late-stage --stage-only --scenarios mine,fly-cruise,contour-lock --profiles desktop; down "$D"
    variant noring; perl -0pi -e 's/\.map\(\(rock\) => clearOfCrew\(rock, centre, spots\)\)//' "$D/scenarios.mjs"
    up "$D"; take "$D" noring --stage-only --scenarios fly-turns --profiles desktop; down "$D"
    perl -0pi -e 's/(function requireClearOfRocks\(hulls, rocks\) \{)/$1 return;/' "$D/stage-server.mjs"
    up "$D"; for i in 1 2 3; do take "$D" "nocheck-$i" --stage-only --scenarios fly-turns --profiles desktop; done; down "$D"
    variant old; for f in "$D"/old--*.mjs; do cp "$f" "$D/${f##*old--}"; done
    up "$D"; for i in 1 2 3 4 5; do take "$D" "old-$i" --scenarios fly-turns --profiles desktop; done; down "$D";;
  step-*) D="$H-step"; cp -r "$H" "$D"
    perl -0pi -e 's/(ctx\.stage = await session\.stage\(scene, origin\);)/$1\n      report.rest = await session.watchRest(scene);/' "$D/stepped.mjs"
    grep -q 'report.rest' "$D/stepped.mjs" || exit 8
    node "$D/stepped.mjs" --checkout "$ROOT" --out "$O" --profiles desktop --scenarios fly-turns --clip-seconds 3; fails=$?
    node -e 'for(const r of JSON.parse(require("fs").readFileSync(process.argv[1])))console.log(r.scenario,r.profile,r.error??"no error",JSON.stringify(r.rest),JSON.stringify(r.clip?.motion),JSON.stringify(r.clip?.decoded))' "$O/stepped.json";;
  tools) up "$H"; node "$H/bounds.mjs" --client-port $PORT --out "$O/bounds" --backends webgl2; echo "bounds exit $?"
    node "$H/sync.mjs" --client-port $PORT --out "$O/sync" --seconds 60 --world-renderer webgl2; echo "sync exit $?"; down "$H";;
esac
echo "failed commands: $fails"
