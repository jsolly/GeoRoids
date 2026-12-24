#!/usr/bin/env bash
# all.sh : both screens, every scene.
W=title-screen,fly-turns,contour-lock,mine,hud-busy,hud-haul,hangar
bash go.sh desktop $W; bash go.sh phone $W
