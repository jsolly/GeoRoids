#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Build a checkout the way Railway builds the production server, so a change that
# breaks Railpack fails CI instead of the deploy (#929's mise.lock broke its
# tool install step). Railpack plans the checkout and chooses the files each step
# copies; BuildKit then runs every step of that plan through the same release's
# frontend: its Node install, `npm install` and `npm run build`. The image loads into
# the local image store untagged.
#
# Before building, the plan itself is checked: railpack.json keeps .mise.toml and mise.lock
# out of the build context, so no step copies either and Railpack's packages step installs only
# Node, at .nvmrc's exact version, into the installs directory scripts/railway-start.sh runs
# it from, and the deploy runs START_COMMAND. The repository's
# .mise.toml pins local development tools only; Railway must never read it.
#
# RAILPACK_VERSION must equal build.railpackVersion in .railway/railway.ts, and
# START_COMMAND its deploy.startCommand; keep them in step by hand. Railway cannot
# be pinned and builds with its current release, so the pin is a release
# production has used, bumped when convenient (.railway/README.md). The release archive is checked against its pinned SHA-256, and the
# frontend image is pinned by digest. Railpack's plan names its own
# builder and runtime images by tag, exactly as on Railway. Not reproduced:
# Railway's BuildKit daemon, its service variables and build secrets. No Railway
# credential is read.
#
# The build runs on Docker's built-in BuildKit (buildx's `default` builder), so no
# BuildKit image is pulled: anonymous pulls from Docker Hub and from Google's mirror
# of it both hit shared rate limits on hosted runners (#1088, #1107). Every image
# the build reads comes from ghcr.io. Railpack's plans merge layers (BuildKit's mergeop),
# which Docker's built-in BuildKit runs only on the containerd image store; CI turns
# that store on before this script runs, and the script stops first without it.
#
# Usage: bash scripts/railpack-build.sh [checkout]   (Linux x86_64, Docker Buildx)
set -euo pipefail

RAILPACK_VERSION=0.46.1
RAILPACK_SHA256=3430e5a918f53b8a55aa3a9ee7f8265c1438947ecc587bc7491397cf1d372a60
RAILPACK_FRONTEND=ghcr.io/railwayapp/railpack-frontend:v0.46.1@sha256:b496b103f716c43992c61bb525411f505942136811c336b30329421a038a59ef
START_COMMAND='bash scripts/railway-start.sh'

fail() {
  echo "✗ $1" >&2
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "::error title=Railway server build::$1"
  fi
  exit 1
}

# Railway's builder runs the x86_64 release; another platform would test a different binary.
if [[ "$(uname -s):$(uname -m)" != Linux:x86_64 ]]; then
  fail "Railpack builds run on Linux x86_64, as Railway does; this host is $(uname -s) $(uname -m)"
fi
# Docker reports the containerd image store as a `driver-type` of io.containerd.snapshotter.v1.
storage=$(docker info --format '{{json .DriverStatus}}') || fail "Docker is not running; Railpack builds with Docker's built-in BuildKit"
if [[ "$storage" != *io.containerd.snapshotter.v1* ]]; then
  fail "Docker's containerd image store is off, and Railpack's plans need it (BuildKit's mergeop). Turn it on: set \"features\": {\"containerd-snapshotter\": true} in /etc/docker/daemon.json and restart Docker"
fi
app=$(cd "${1:-.}" && pwd)
work=$(mktemp -d)
# Cleanup keeps the first failure's exit status and message. A cleanup failure is
# reported after it, and fails a build that otherwise passed.
cleanup() {
  local status=$?
  # Bash runs a pending trap even inside this EXIT trap, as soon as the interrupted
  # command returns, so the `exit` traps would stop cleanup halfway. INT and TERM now
  # let it finish.
  trap : INT TERM
  if ! rm -rf "$work"; then
    echo "✗ cleanup: could not remove the scratch directory $work" >&2
    if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
      echo "::error title=Railway server build cleanup::could not remove the scratch directory $work"
    fi
    ((status != 0)) || status=1
  fi
  exit "$status"
}
trap cleanup EXIT
# INT and TERM end the run through cleanup with 130 and 143. Neither is reset with
# `trap -`: for INT, that makes this non-interactive Bash re-enable a signal ignored on
# entry, as in a background run.
trap 'exit 130' INT
trap 'exit 143' TERM

archive="railpack-v$RAILPACK_VERSION-x86_64-unknown-linux-musl.tar.gz"
url="https://github.com/railwayapp/railpack/releases/download/v$RAILPACK_VERSION/$archive"
# --retry-max-time stops curl from starting a retry after 200 s, so a Retry-After header
# cannot stretch the download: it ends within 200 + 4 + 120 s, about 5.5 minutes, so a
# failing download still reports its URL inside the CI lane's 10-minute limit. When every
# attempt stalls for the full --max-time, only two of the four attempts fit.
curl --fail --location --silent --show-error --retry 3 --retry-all-errors \
  --retry-max-time 200 --connect-timeout 10 --max-time 120 \
  "$url" --output "$work/railpack.tar.gz" ||
  fail "could not download Railpack $RAILPACK_VERSION from $url"
sha256sum --check --status <<<"$RAILPACK_SHA256  $work/railpack.tar.gz" ||
  fail "$url does not match its pinned SHA-256; verify the upstream release before changing the pin"
tar -xzf "$work/railpack.tar.gz" -C "$work" railpack
version=$("$work/railpack" --version)
[[ "$version" == "railpack version $RAILPACK_VERSION" ]] ||
  fail "the pinned archive reports '$version', not Railpack $RAILPACK_VERSION"

"$work/railpack" prepare "$app" \
  --plan-out "$work/railpack-plan.json" \
  --info-out "$work/railpack-info.json" \
  --start-cmd "$START_COMMAND" ||
  fail "Railpack $RAILPACK_VERSION could not plan this checkout (see its output above)"
python3 -I - "$work/railpack-plan.json" "$app/.nvmrc" "$START_COMMAND" "$app/scripts/railway-start.sh" <<'PLAN' ||
import json
import re
import sys
import tomllib

plan_file, nvmrc_file, start_command, start_script = sys.argv[1:]
with open(plan_file, encoding='utf-8') as handle:
    plan = json.load(handle)
with open(nvmrc_file, encoding='utf-8') as handle:
    node = handle.read().strip()
with open(start_script, encoding='utf-8') as handle:
    installs = re.findall(r'^installs=(\S+)$', handle.read(), re.MULTILINE)
hidden = ('.mise.toml', 'mise.lock')
problems = [
    f'the build context does not exclude {name}; list it in railpack.json "exclude"'
    for name in hidden
    if name not in (plan.get('exclude') or [])
]


def mise_config(path):
    path = path.removeprefix('./').rstrip('/')
    return path in hidden or path == '.mise' or path.startswith('.mise/')


steps = plan.get('steps') or []
for step in steps:
    sources = [command['src'] for command in step.get('commands') or [] if 'src' in command]
    sources += [
        path
        for layer in step.get('inputs') or []
        if layer.get('local')
        for path in layer.get('include') or []
    ]
    problems += [f"step {step.get('name')} copies {path}" for path in sources if mise_config(path)]
package_steps = [step for step in steps if step.get('name') == 'packages:mise']
if len(package_steps) == 1:
    [package_step] = package_steps
    copied = [command['src'] for command in package_step.get('commands') or [] if 'src' in command]
    if copied != ['.nvmrc']:
        problems.append(f'the packages step copies {copied}, not only .nvmrc')
    try:
        tools = tomllib.loads(package_step['assets']['generated-mise-toml']).get('tools')
    except (KeyError, TypeError, tomllib.TOMLDecodeError) as error:
        tools = f'an unreadable config ({error!r})'
    if tools != {'node': node}:
        problems.append(f'the generated tool config installs {tools}, not only node {node} from .nvmrc')
    # scripts/railway-start.sh runs Node from this directory; a Railpack that moves it breaks the start.
    moved = (package_step.get('variables') or {}).get('MISE_INSTALLS_DIR')
    if len(installs) != 1:
        problems.append(f'scripts/railway-start.sh sets installs= {len(installs)} times, not once')
    elif moved != installs[0]:
        problems.append(
            f'the packages step installs into {moved!r}, not {installs[0]!r} where scripts/railway-start.sh runs Node'
        )
else:
    problems.append(f'the plan has {len(package_steps)} packages steps, not one')
deployed = (plan.get('deploy') or {}).get('startCommand')
if deployed != start_command:
    problems.append(f'the deploy starts {deployed!r}, not {start_command!r}')
for problem in problems:
    print(f'✗ Railpack plan: {problem}', file=sys.stderr)
sys.exit(1 if problems else 0)
PLAN
  fail "Railpack $RAILPACK_VERSION planned a build that reads .mise.toml or mise.lock, installs Node where scripts/railway-start.sh does not look, or does not start with START_COMMAND (see above)"

# The default builder's only outputs are images and files, so the result loads into the local
# image store untagged; `docker image prune` removes it. The log tells a failed Railpack build step,
# which BuildKit reports as a process that did not complete, from Docker or BuildKit refusing the
# build (a disabled feature, an image it could not pull), which the checkout did not cause.
if ! docker buildx build --builder default \
  --build-arg "BUILDKIT_SYNTAX=$RAILPACK_FRONTEND" \
  --file "$work/railpack-plan.json" \
  --progress plain \
  "$app" 2>&1 | tee "$work/build.log"; then
  if grep -q 'failed to solve: process "' "$work/build.log"; then
    fail "Railpack $RAILPACK_VERSION could not build this checkout: a Railpack build step failed (the first ERROR above). Railway's production server deploy fails the same way; a Node version change (.nvmrc) usually fails Railpack's Node install step."
  fi
  fail "Docker or BuildKit on this machine stopped the build outside any Railpack build step (the first ERROR above), so the checkout is not what failed. Fix the machine's Docker or the image it could not reach, then rerun."
fi
echo "✓ Railpack $RAILPACK_VERSION built this checkout through every Railway build step"
