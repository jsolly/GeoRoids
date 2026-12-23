#!/usr/bin/env bash
# playset.sh: one case = profile-set; captures the named scenes.
H=.gauntlet/aaa-2-5d/harness
case $REMOTE_CASE in
  desktop-a) P=desktop S=title-screen,fly-cruise,mine-damage,contour-lock,hud-dodge,hud-rescue,deliver-crew ;;
  desktop-b) P=desktop S=title-hangar-launch,flight-hangar,everything,hud-spawn-field,town-square,hud-rescue,smash-crew,hud-downed ;;
  phone-a) P=phone S=title-screen,fly-cruise,mine-damage,contour-lock,hud-dodge,hud-rescue,deliver-crew ;;
  phone-b) P=phone S=title-hangar-launch,flight-hangar,everything,hud-spawn-field,town-square,smash-crew ;;
  landscape) P=landscape S=title-hangar-launch,fly-cruise,mine-damage,contour-lock,hud-dodge,everything ;;
  canvas) P=desktop S=title-hangar-launch,fly-cruise,mine-damage,contour-lock,hud-dodge,hud-rescue,deliver-crew,everything; export PLAY_QUERY="&worldRenderer=canvas2d" ;;
  phone-c) P=phone S=flight-hangar,hud-rescue,hud-downed ;;
  phone-d) P=phone S=flight-hangar,hud-rescue; T=3 ;;
  desktop-d) P=desktop S=flight-hangar,hud-rescue; T=2 ;;
  try) P=desktop S=title-hangar-launch,flight-hangar ;;
esac
for n in $(seq ${T:-1}); do
for s in ${S//,/ }; do
  node --import ./$H/remote/undrawn-crew.mjs $H/capture.mjs --client-port 4310 --profiles $P --scenarios $s --out pout/$n-$s 2>&1 | grep -vE "frame |starting game" | tail -6
done
done
find pout -name '*.mp4' -size +12M -delete
true
