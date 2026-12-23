#!/usr/bin/env bash
H=.gauntlet/aaa-2-5d/harness
case $REMOTE_CASE in
  desktop) P=desktop S=title-hangar-launch,fly-cruise,fly-turns,mine-damage,contour-lock,hud-dodge,hud-rescue,deliver-crew,flight-hangar,everything ;;
  phone) P=phone S=title-hangar-launch,fly-cruise,fly-turns,mine-damage,contour-lock,hud-dodge,hud-rescue,deliver-crew,flight-hangar,everything ;;
  landscape) P=landscape S=title-hangar-launch,fly-cruise,mine-damage,contour-lock,hud-dodge,hud-rescue,flight-hangar ;;
  canvas) P=desktop S=title-hangar-launch,fly-cruise,mine-damage,contour-lock,hud-dodge,hud-rescue,deliver-crew,flight-hangar; export PLAY_QUERY="&worldRenderer=canvas2d" ;;
esac
for s in ${S//,/ }; do
  node --import ./$H/remote/undrawn-crew.mjs $H/capture.mjs --client-port 4310 --profiles $P --scenarios $s --out pout/$s 2>&1 | grep -vE "frame |starting game" | tail -6
done
find pout -name '*.mp4' -size +12M -delete
true
