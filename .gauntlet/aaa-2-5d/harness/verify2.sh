#!/usr/bin/env bash
# Throwaway check of the staging fix. $1 = case.
set -u
ROOT=$PWD; H=$HARNESS_DIR; O=$ROOT/vout; mkdir -p "$O"; PORT=4400; fails=0
up() { PORT=$((PORT+10)); node "$1/stack.mjs" start --checkout "$ROOT" --client-port $PORT || exit 9; }
down() { node "$1/stack.mjs" stop --client-port $PORT; }
take() { local d=$1 l=$2; shift 2; local t=$SECONDS
  node --import "$d/remote/undrawn-crew.mjs" "$d/capture.mjs" --client-port $PORT --out "$O/$l" "$@" >"$O/$l.log" 2>&1; local s=$?
  echo "=== $l exit $s in $((SECONDS-t)) s"; tail -45 "$O/$l.log"; [ $s = 0 ] || fails=$((fails+1)); }
case $1 in
  play-*) up "$H"; take "$H" "$1" --profiles "${1#play-}" --scenarios fly-cruise,fly-turns,fly-hauler,contour-lock,mine,mine-damage,rock-field,tow,deliver,smash,take-damage,hud-busy,hud-crew,town-square,tow-crew,deliver-crew,smash-crew,take-damage-crew,title-screen,hangar,hangar-inventory,hud-spawn-field
    down "$H"
    if [ "$1" = play-desktop ]; then D="$H-oldring"; cp -r "$H" "$D"
      for f in "$D"/old--*.mjs; do cp "$f" "$D/${f##*old--}"; done; cp "$H/scenarios.mjs" "$D/scenarios.mjs"
      up "$D"; for i in 1 2 3 4 5; do take "$D" "oldring-$i" --scenarios fly-turns --profiles desktop; done; down "$D"; fi;;
  steprock) D="$H-rock"; cp -r "$H" "$D"
    cat >> "$D/scenarios.mjs" <<'JS'
{ const s = scenarios['fly-turns']; const was = s.stage; s.stage = (layout) => { const scene = was(layout);
  return { ...scene, rocks: [...scene.rocks, { name: 'planted', material: 'metal', size: 30, at: { ...scene.wingmen[1] } }] }; }; }
JS
    t=$SECONDS; node "$D/stepped.mjs" --checkout "$ROOT" --out "$O/rock" --profiles desktop,phone --scenarios fly-turns --clip-seconds 1; echo "planted stepped exit $? in $((SECONDS-t)) s"
    node "$H/stepped.mjs" --checkout "$ROOT" --out "$O/clean" --profiles phone,wide --scenarios fly-turns --clip-seconds 1; fails=$?; echo "clean stepped exit $fails";;
esac
echo "failed commands: $fails"; [ $fails = 0 ]
