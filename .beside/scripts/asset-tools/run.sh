#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Runs Python under one of the asset-tool venvs scripts/setup-asset-tools.sh installs
# (docs/asset-pipeline.md). The scripts/models/ builds and the gauntlet harness go through it.
# Usage: bash scripts/asset-tools/run.sh <blender|sound> <script.py | -c code> [args…]
set -Eeuo pipefail

if (($# < 2)); then
  echo 'Usage: bash scripts/asset-tools/run.sh <blender|sound> <script.py | -c code> [args…]' >&2
  exit 2
fi
tool="$1"
shift
case "$tool" in
  blender | sound) ;;
  *) echo "✗ unknown asset tool '$tool': use blender or sound" >&2; exit 2 ;;
esac

here="${BASH_SOURCE[0]}"
[[ "$here" == */* ]] || here="./$here"
root="$(CDPATH='' cd -- "${here%/*}/../.." && pwd -P)"
venv="${XDG_CACHE_HOME:-$HOME/.cache}/georoids-asset-tools/$tool-venv"
requirements="$root/scripts/asset-tools/$tool-requirements.txt"

if [[ ! -x "$venv/bin/python" || ! -f "$venv/.georoids-installed" ]]; then
  echo "✗ the $tool asset tools are not installed in $venv. Run: bash scripts/setup-asset-tools.sh --$tool" >&2
  exit 1
fi
if command -v sha256sum >/dev/null 2>&1; then
  digest="$(sha256sum -- "$requirements" | cut -d ' ' -f 1)"
else
  digest="$(shasum -a 256 -- "$requirements" | cut -d ' ' -f 1)"
fi
installed="$(<"$venv/.georoids-installed")"
if [[ "${installed%% *}" != "$digest" ]]; then
  echo "✗ the $tool venv in $venv predates $requirements. Run: bash scripts/setup-asset-tools.sh --$tool" >&2
  exit 1
fi
exec "$venv/bin/python" "$@"
