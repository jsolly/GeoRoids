#!/usr/bin/env bash
# Run the whole test suite of one checkout on GitHub, split over nine machines (about 3 minutes
# once they start), instead of queueing it on this 4-core one.
#
#   remote/test-suite.sh CHECKOUT OUT
#
# Uncommitted edits are sent too, and become public. Exit 0 means every part passed; each part's
# report is OUT/<part>/results.json.
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
set -Eeuo pipefail

checkout=$(realpath "${1:?usage: test-suite.sh CHECKOUT OUT}")
out=${2:?usage: test-suite.sh CHECKOUT OUT}
harness=$(realpath "$(dirname "$0")/..")

parts=wiki,server-1,server-2,server-3
for file in "$checkout"/tests/game/*.test.ts; do
  parts="$(basename "$file" .test.ts),$parts"
done

# shellcheck disable=SC2016 # expands on the runner
run_part='mkdir -p results
run="npx vitest run --config config/testing/vitest.ts --reporter=default --reporter=json --outputFile.json=results/results.json"
case $REMOTE_CASE in
  server-*) export TEST_SUITE=server; $run --shard=${REMOTE_CASE#server-}/3 ;;
  wiki) export TEST_SUITE=e2e; npm run build && $run tests/wiki ;;
  *) export TEST_SUITE=e2e; npm run build && $run tests/game/$REMOTE_CASE.test.ts ;;
esac'

exec node "$harness/remote/remote.mjs" run --harness "$harness" --checkout "$checkout" \
  --runner x64 --minutes 40 --each "$parts" --out "$out" --collect results "${@:3}" -- "$run_part"
