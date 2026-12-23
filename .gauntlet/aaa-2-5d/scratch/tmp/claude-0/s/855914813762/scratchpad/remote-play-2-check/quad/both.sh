#!/usr/bin/env bash
node fly.mjs tool
if [ -d "$HOME/.cache/capture/browsers" ] && [ "$(uname)" = Linux ]; then PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/capture/browsers" node fly.mjs stock; fi
