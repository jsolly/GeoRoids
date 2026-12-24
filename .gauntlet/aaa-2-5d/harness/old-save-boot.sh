#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# old-save-boot.sh OLD_COMMIT [NEW_CHECKOUT]
# Save a world with the server at OLD_COMMIT (the live preview), then start NEW_CHECKOUT's server on
# that save twice. Fails when the new server refuses the old save, as Railway did on 2026-12-23.
set -Eeuo pipefail
old=$1
new=$(cd "${2:-.}" && pwd)
root=$(git -C "$new" rev-parse --show-toplevel)
work=$(mktemp -d)
tree="$work/tree"
cleanup() {
  git -C "$root" worktree remove --force "$tree" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
git -C "$root" worktree add -q --detach "$tree" "$old"
cp -al "$root/node_modules" "$tree/node_modules"
port=$((20000 + RANDOM % 10000))

boot() {
  local checkout=$1 label=$2 pid healthy=0
  (cd "$checkout" && exec env PORT="$port" NODE_ENV=production RAILWAY_VOLUME_MOUNT_PATH="$work" \
    GEOROIDS_WORLD_PATH="$work/world.sqlite" node --import tsx server.ts) >"$work/log" 2>&1 &
  pid=$!
  for _ in {1..60}; do
    if curl -sf -m 2 "http://127.0.0.1:$port/health" >/dev/null; then
      healthy=1
      break
    fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.5
  done
  if ((healthy)); then
    sleep 3
    kill -TERM "$pid"
    wait "$pid" || true
    echo "ok    $label"
    return
  fi
  echo "FAIL  $label: the server never became healthy" >&2
  tail -30 "$work/log" >&2
  kill -TERM "$pid" 2>/dev/null || true
  return 1
}

boot "$tree" "old server $old saves a world"
sectors=$(node -e "const {DatabaseSync}=require('node:sqlite');console.log(new DatabaseSync(process.argv[1]).prepare('SELECT count(*) n FROM sectors').get().n)" "$work/world.sqlite")
((sectors > 0)) || { echo "FAIL  the old server saved no rocks, so this proves nothing" >&2; exit 1; }
boot "$new" "new server on the old save ($sectors sectors)"
boot "$new" "new server again"
