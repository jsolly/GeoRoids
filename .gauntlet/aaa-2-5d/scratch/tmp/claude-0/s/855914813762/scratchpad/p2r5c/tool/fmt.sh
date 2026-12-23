#!/bin/bash
# The repo's own Biome settings, only on files this worktree has changed.
cd /home/user/wt-p2-ships
npx biome format --config-path=config/quality/biome.settings.jsonc --write $(git diff --name-only --diff-filter=d -- src tests; git ls-files -o --exclude-standard -- src tests) 2>&1 | tail -1
npx tsc --noEmit -p . | head; git diff --shortstat
