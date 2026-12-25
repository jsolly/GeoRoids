#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
set -euo pipefail
# Checkov over the static-assets CloudFormation template, run by the full local gate (gate/run.sh).
# Checkov is a Python distribution run at GATE_CHECKOV_VERSION (gate/gate-lib.sh) through uvx.

here="${BASH_SOURCE[0]}"
[[ "$here" == */* ]] || here="./$here"
root="$(CDPATH='' cd -- "${here%/*}/.." && pwd -P)"
cd "$root"
# shellcheck source=/dev/null
source "$root/gate/gate-lib.sh"
ROOT="$root" gate_use_mise_tools uv || exit 1

# checkov exits 0 when -f names a path that is not there, so a missing template or config is a
# failed scan rather than a pass. YAML syntax stays with yamllint; this framework is CloudFormation.
template="$root/config/aws/static-assets/template.json"
config="$root/config/security/checkov.yml"
if [[ ! -f "$template" ]]; then
  echo "✗ $template not found — Checkov exits 0 on a missing -f path, so a missing template is a failed scan" >&2
  exit 1
fi
if [[ ! -f "$config" ]]; then
  echo "✗ $config not found — refuse to scan without the Checkov config" >&2
  exit 1
fi
if ! command -v uvx >/dev/null 2>&1; then
  echo "✗ uvx is not on PATH. Fix: bash scripts/setup-agent-environment.sh, which installs mise and the mise.lock tools" >&2
  exit 1
fi
echo "• checkov (cloudformation)"
uvx --from "checkov==$GATE_CHECKOV_VERSION" checkov \
  --config-file "$config" \
  --framework cloudformation \
  -f "$template"
