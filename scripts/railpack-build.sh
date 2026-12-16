#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Build a checkout the way Railway builds the production server, so a change that
# breaks Railpack fails CI instead of the deploy (#929's mise.lock broke its
# tool install step). Railpack plans the checkout and chooses the files each step
# copies; BuildKit then runs every step of that plan through the same release's
# frontend: its Node install, `npm install` and `npm run build`. The image is not
# exported.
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
# frontend and BuildKit images are pinned by digest. Railpack's plan names its own
# builder and runtime images by tag, exactly as on Railway. Not reproduced:
# Railway's BuildKit daemon, its service variables and build secrets. No Railway
# credential is read.
#
# Usage: bash scripts/railpack-build.sh [checkout]   (Linux x86_64, Docker Buildx)
set -euo pipefail

RAILPACK_VERSION=0.46.1
RAILPACK_SHA256=3430e5a918f53b8a55aa3a9ee7f8265c1438947ecc587bc7491397cf1d372a60
RAILPACK_FRONTEND=ghcr.io/railwayapp/railpack-frontend:v0.46.1@sha256:b496b103f716c43992c61bb525411f505942136811c336b30329421a038a59ef
# BuildKit comes from mirror.gcr.io, Google's public Docker Hub mirror, not Docker Hub itself:
# hosted runners send Docker Hub credentials it rejects, and anonymous pulls share a per-IP limit.
# The digest is Docker Hub's moby/buildkit v0.34.1, so the pull verifies the same image.
BUILDKIT_IMAGE=mirror.gcr.io/moby/buildkit:v0.34.1@sha256:99368f3e46177c6405b9740e4461d91cee004128daeecca78d4ceac50ec1da5c
START_COMMAND='bash scripts/railway-start.sh'
BOOTSTRAP_SECONDS=180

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
app=$(cd "${1:-.}" && pwd)
work=$(mktemp -d)
builder="railpack-build-$$"
builder_owned=
# Cleanup keeps the first failure's exit status and message. A cleanup failure is
# reported after it, and fails a build that otherwise passed.
cleanup() {
  local status=$? removal problem
  local -a problems=()
  # Bash runs a pending trap even inside this EXIT trap, as soon as the interrupted
  # command returns, so the plain `exit` traps would stop cleanup halfway and leave the
  # scratch directory behind with the builder unreported. INT and TERM now let it finish.
  trap : INT TERM
  if [[ -n "$builder_owned" ]] && ! removal=$(docker buildx rm --force "$builder" 2>&1); then
    problems+=("could not remove BuildKit builder $builder: ${removal:-no output}")
  fi
  if ! rm -rf "$work"; then
    problems+=("could not remove the scratch directory $work")
  fi
  for problem in "${problems[@]}"; do
    echo "✗ cleanup: $problem" >&2
    if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
      echo "::error title=Railway server build cleanup::$problem"
    fi
  done
  if ((status == 0 && ${#problems[@]} > 0)); then
    status=1
  fi
  exit "$status"
}
trap cleanup EXIT
# INT and TERM end the run through cleanup with 130 and 143. Only registration, the
# bootstrap and cleanup replace these traps; registration and the bootstrap put them
# back with plain_traps. None resets one with `trap -`: for INT, that makes this
# non-interactive Bash re-enable a signal ignored on entry, as in a background run.
# Setting a trap leaves such a signal ignored, so a caller that ignores one keeps
# ignoring it.
plain_traps() {
  trap 'exit 130' INT
  trap 'exit 143' TERM
}
plain_traps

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

# Registering the builder starts nothing and succeeds only when the name is free,
# so from then on it is this run's to remove. Bash runs a signal's trap only once
# Docker returns, so an INT or TERM that lands during registration waits until this
# run has recorded the builder as its own: exiting first would leave a registered
# builder that cleanup does not know to remove. Bootstrap pulls the BuildKit image
# and starts its container; a failed or timed-out bootstrap leaves the builder
# registered, and cleanup removes it.
pending_signal=
registration_status=0
trap 'pending_signal=130' INT
trap 'pending_signal=143' TERM
docker buildx create --name "$builder" --driver docker-container \
  --driver-opt "image=$BUILDKIT_IMAGE" >/dev/null ||
  registration_status=$?
if ((registration_status == 0)); then
  builder_owned=1
fi
plain_traps
[[ -z "$pending_signal" ]] || exit "$pending_signal"
((registration_status == 0)) || fail "could not register the BuildKit builder $builder"
# timeout runs the bootstrap in a process group of its own, so that it can stop Docker and
# everything Docker started, which also keeps a terminal's Ctrl-C from reaching it. So wait
# for it here: an INT or TERM to this script stops the bootstrap through timeout (TERM, then
# KILL after 10 seconds), fails the build, and cleanup still removes the builder.
# The bootstrap's traps go in before the fork and give way to the plain ones before the
# result is judged, so they cover the bootstrap's whole life and never a failure's
# cleanup. A signal that lands before the fork finds no $! and only fails the build.
stop_bootstrap() { # <signal> <exit status>
  plain_traps
  if [[ -n "${!:-}" ]]; then
    kill -TERM "$!" 2>/dev/null || true
    wait "$!" || true
  fi
  echo "✗ $1 stopped the BuildKit bootstrap" >&2
  exit "$2"
}
trap 'stop_bootstrap INT 130' INT
trap 'stop_bootstrap TERM 143' TERM
timeout --kill-after=10 "$BOOTSTRAP_SECONDS" docker buildx inspect --bootstrap "$builder" >/dev/null &
bootstrap_status=0
wait "$!" || bootstrap_status=$?
plain_traps
((bootstrap_status == 0)) ||
  fail "could not start BuildKit from $BUILDKIT_IMAGE within $BOOTSTRAP_SECONDS seconds"
docker buildx build --builder "$builder" \
  --build-arg "BUILDKIT_SYNTAX=$RAILPACK_FRONTEND" \
  --file "$work/railpack-plan.json" \
  --output type=cacheonly \
  --progress plain \
  "$app" ||
  fail "Railpack $RAILPACK_VERSION could not build this checkout. When the first failing step above is a Railpack build step, Railway's production server deploy fails the same way; a Node version change (.nvmrc) usually fails Railpack's Node install step."
echo "✓ Railpack $RAILPACK_VERSION built this checkout through every Railway build step"
