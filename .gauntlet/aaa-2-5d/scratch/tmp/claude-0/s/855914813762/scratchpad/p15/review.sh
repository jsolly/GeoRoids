#!/bin/bash
# usage: review.sh <extra args...>
cd /home/user/wt-p15-title
SRC="index.css src/components/game/GameShell.svelte src/components/game/Preferences.svelte src/components/game/ShipPicker.svelte src/components/game/StartScreen.svelte src/constants/index.ts src/rendering/titleTerrain.ts src/runtime/gameRuntime.ts src/ui/spawnFlyIn.ts src/components/game/TitleWordmark.svelte src/rendering/stage/canvasStageRenderer.ts src/rendering/stage/glStageRenderer.ts src/rendering/stage/stageCamera.ts src/rendering/stage/stageGeometry.ts src/rendering/stage/stageScene.ts src/rendering/stage/titleStage.ts"
args=()
for s in $SRC; do args+=(--source "$s"); done
for o in src/rendering/titleTerrain.ts=hud-network src/components/game/ShipPicker.svelte=field-manual src/components/game/TitleWordmark.svelte=hud-network src/rendering/stage/canvasStageRenderer.ts=field-manual src/rendering/stage/glStageRenderer.ts=field-manual src/rendering/stage/stageCamera.ts=field-manual src/rendering/stage/stageGeometry.ts=field-manual src/rendering/stage/stageScene.ts=field-manual src/rendering/stage/titleStage.ts=field-manual; do args+=(--owner "$o"); done
npx tsx scripts/wiki-check.ts --accept "${args[@]}" "$@"
