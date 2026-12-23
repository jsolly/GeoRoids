#!/usr/bin/env bash
# One Mac job of the check: verify-job.sh desk|rest, from the checkout's root.
set -Euo pipefail
export HARNESS_DIR
v() { node "$HARNESS_DIR/verify.mjs" "$@" --out times; }
rc=0
case $1 in
  desk)
    bash "$HARNESS_DIR/verify-builds.sh" plain p1 p12 all
    v smash --variants plain,p1,p12,all --takes 4 || rc=1 ;;
  rest)
    bash "$HARNESS_DIR/verify-builds.sh" plain p3 all
    v ring --variants plain,plain+hidden,p3,plain+warm --takes 4 || rc=1
    v look --variants plain,p3 || rc=1
    mkdir -p times/phone
    node "$HARNESS_DIR/verify.mjs" smash --scene phone/smash-crew --variants plain,all --takes 3 --out times/phone || rc=1 ;;
esac
exit $rc
