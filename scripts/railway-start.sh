#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Railway's start command (deploy.startCommand in .railway/railway.ts): `bash scripts/railway-start.sh`
# in the app directory. It starts the server on the Node that Railpack installed for .nvmrc's exact
# version, straight from that install, never through mise. Railpack's runtime image puts mise's
# shims first on PATH, so a bare `node` there runs mise at every container start. This script never
# looks node up on PATH and never runs mise. `exec` hands the process Railway started to Node, which
# then receives Railway's shutdown signals, as with the plain `node --import tsx server.ts`.
#
# Any problem fails the start loudly: the new deployment then fails its healthcheck and Railway
# keeps the previous one live. installs is Railpack's fixed mise install directory (MISE_INSTALLS_DIR
# in its mise step); a Railpack release that moves it fails here, which is why .railway/railway.ts
# pins the Railpack version and CI's railpack-build lane builds with that release.
set -euo pipefail

installs=/mise/installs

fail() {
  echo "✗ railway-start: $1" >&2
  exit 1
}

[[ -f .nvmrc ]] || fail "no .nvmrc in $PWD; Railway's start command runs in the app directory, which holds the repository's .nvmrc"
version=$(<.nvmrc)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
  fail ".nvmrc must name one exact Node version (X.Y.Z), the one Railpack installs; it holds '$version'"
node="$installs/node/$version/bin/node"
home="$installs/node/$version"

# Walk the link chain by hand: a mise shim is itself a link to the mise binary, so the resolved path
# alone would not show that the chain passed through the shims directory.
hop=$node
for ((hops = 0; ; hops++)); do
  case "$hop" in
    */mise/shims | */mise/shims/*) fail "$node leads to $hop, in mise's shims directory; the server must run Node from its install, never through mise" ;;
  esac
  [[ -L "$hop" ]] || break
  ((hops < 40)) || fail "$node is a chain of more than 40 links"
  target=$(readlink -- "$hop")
  [[ "$target" == /* ]] || target="$(cd -P -- "$(dirname -- "$hop")" && pwd)/$target"
  hop=$(realpath -ms -- "$target")
done
[[ -e "$node" ]] ||
  fail "Node $version is not installed at $node; Railpack installs .nvmrc's Node there (check the build log's 'install mise packages: node' step and the pinned Railpack version)"
real=$(realpath -e -- "$node")
case "$real" in
  */mise/shims/*) fail "$node resolves to $real, in mise's shims directory" ;;
esac
real_home=$(realpath -e -- "$home")
case "$real" in
  "$real_home"/*) ;;
  *) fail "$node resolves to $real, outside Node $version's install directory $real_home" ;;
esac
[[ -f "$real" && -x "$real" ]] || fail "$node is not executable"
reported=$("$node" --version) || fail "$node --version failed"
[[ "$reported" == "v$version" ]] || fail "$node reports $reported, not v$version from .nvmrc"

echo "node v$version from $node"
exec "$node" --import tsx server.ts
