#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Railway's start command (deploy.startCommand in .railway/railway.ts): `bash scripts/railway-start.sh`
# in the app directory. It starts the server on the Node that Railpack installed for .nvmrc's exact
# version, straight from that install, never through a shim. Railpack's runtime image puts its version
# manager's shims first on PATH, so a bare `node` there runs the version manager at every container
# start. This script never looks node up on PATH and never runs the version manager. `exec` hands the process Railway started to Node, which
# then receives Railway's shutdown signals, as with the plain `node --import tsx server.ts`.
#
# Its one optional argument is the entry file, server.ts by default. The maintenance deployment
# (docs/cooperative-migration.md) starts with `bash scripts/railway-start.sh server/maintenance.ts`.
# Only those two entries are accepted, so the start command cannot run any other file.
#
# Any problem fails the start loudly and the new deployment fails its healthcheck. The service
# mounts the world volume, so Railway stops the running deployment before this one starts: a
# failed start leaves the game server down until John recovers it (.railway/README.md, Recovering
# from a failed start). installs is Railpack's fixed tool install directory (MISE_INSTALLS_DIR in
# its packages step). Railway cannot be pinned, so a Railway release that moves it fails here; CI's
# railpack-build lane fails a plan whose MISE_INSTALLS_DIR is not this line's value, so moving
# .railway/railway.ts's pin to that release fails CI until this line follows.
set -euo pipefail

installs=/mise/installs

fail() {
  echo "✗ railway-start: $1" >&2
  exit 1
}

(($# <= 1)) || fail "takes at most one argument, the entry file; it was given $#"
entry=${1-server.ts}
case "$entry" in
  server.ts | server/maintenance.ts) ;;
  *) fail "unknown entry '$entry'; Railway starts only server.ts (the default) or server/maintenance.ts" ;;
esac

[[ -f .nvmrc ]] || fail "no .nvmrc in $PWD; Railway's start command runs in the app directory, which holds the repository's .nvmrc"
version=$(<.nvmrc)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
  fail ".nvmrc must name one exact Node version (X.Y.Z), the one Railpack installs; it holds '$version'"
node="$installs/node/$version/bin/node"
home="$installs/node/$version"

[[ -e "$node" || -L "$node" ]] ||
  fail "Node $version is not installed at $node; Railpack installs .nvmrc's Node there (check the build log's Node package install step, and compare its 'using build driver railpack-v…' line with railpackVersion in .railway/railway.ts: Railway may have moved to a Railpack that installs elsewhere)"
# Resolve every link. A shim is a link to the version manager's binary, so a node reached through
# its shims resolves outside Node's install directory and is refused below; a link cycle fails here.
real=$(realpath -e -- "$node") || fail "$node cannot be resolved (a broken link or a link cycle)"
case "$real" in
  */mise/shims/*) fail "$node resolves to $real, in a shims directory; the server must run Node from its install, never through a shim" ;;
esac
real_home=$(realpath -e -- "$home") || fail "Node $version's install directory $home cannot be resolved"
case "$real" in
  "$real_home"/*) ;;
  *) fail "$node resolves to $real, outside Node $version's install directory $real_home (a shim resolves to the version manager's binary)" ;;
esac
[[ -f "$real" && -x "$real" ]] || fail "$node is not executable"
reported=$("$node" --version) || fail "$node --version failed"
[[ "$reported" == "v$version" ]] || fail "$node reports $reported, not v$version from .nvmrc"

echo "node v$version from $node"
exec "$node" --import tsx "$entry"
