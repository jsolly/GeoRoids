# CI and local review

The automated validation battery uses code tests. Browser test suites, native
browser comparison assertions and automatic frame-work/constrained-client gates
are removed. Unit tests and complete server integration run locally before
publication; PR CI independently validates the integration inventory.
Dependabot cannot run the local gate, so its PRs also run the unit suite in CI.

## Required PR checks

`static-checks`, `runner-contracts`, `actions-contracts`, `integration-tests`,
`wiki-media` and `railpack-build` start concurrently.
Static checks cover lint policy, formatting, unused code, Markdown, YAML,
TypeScript, benchmark types, Wiki source review and the production build.
Runner contracts exercise owned process startup, admission, ports and cleanup.
Actions contracts run `npm run check:actions`. Its gate contract suite is the
longest single check, so it runs beside static checks instead of inside them,
with a 6-minute budget that fits the suite's own nested-run bounds.
Integration runs every test in `tests/integration/server/` through the repository runner. Wiki media verifies
the committed demonstration baseline on `ubuntu-24.04`, the x64 platform that owns
it, and uploads a regenerated candidate when it is stale
([Wiki maintenance](wiki-maintenance.md#generate-or-verify-gifs)). Railpack build
runs `scripts/railpack-build.sh` on `ubuntu-24.04`: the Railpack release pinned
as `railpackVersion` in `.railway/railway.ts` plans the checkout. The script
then checks the plan: the build context excludes `.mise.toml` and `mise.lock`,
no step copies either, Railpack's mise step copies only `.nvmrc`, installs
only Node at its exact version and installs it into the directory
`scripts/railway-start.sh`'s `installs=` line names, and the deploy runs
`.railway/railway.ts`'s start command. A digest-pinned BuildKit then runs that
plan through the release's digest-pinned frontend, from `mise install` through
`npm run build`, as Railway's production build does while Railway's current
release matches that pin; Railway itself cannot be pinned
([Railpack version](../.railway/README.md#railpack-version)). It uses no Railway credential and exports
no image. It does not reproduce Railway's BuildKit daemon, service variables or
build secrets, and the plan's builder and runtime images come by tag, as on
Railway. `scripts/railpack-build.test.ts` fails when the script's release or start
command differs from `.railway/railway.ts`, and drives each plan check with a
plan or a start script that breaks it. The lane downloads Railpack, pulls
BuildKit and Railpack's images, and installs tools and packages, so a network or
registry failure there is handled by re-running the failed jobs. A failure caused
by a new third-party image or tool release, such as a re-pushed builder tag, needs
an owner decision rather than a re-run. The other lanes run on arm64.

`unit-tests` starts beside them only on Dependabot PRs, the ones whose author is
`dependabot[bot]`. It runs `npm run test`, the gate's complete unit and
component suite, on arm64. Every other run skips it.

The required `ci` aggregate succeeds only when all six lanes succeed and, on
pull requests, the security aggregate succeeds too. On a Dependabot PR it also
needs `unit-tests` to succeed; on every other run it needs that lane skipped.
Failed, cancelled, skipped or absent required evidence cannot pass. Each validation lane performs
the range secrets scan before considering reusable exact-tree proof. The lanes'
copy reads the gitleaks archive URL and checksum for its runner architecture from
`mise.lock`, because the media and Railpack lanes run on x64; the `ci` job keeps the
canonical arm64 step. Lanes that need Node or uv install them with `jdx/mise-action`
from `.mise.toml` and `mise.lock` (no shims, no cache, mise's GitHub token cleared
right after), then `scripts/check-mise-installs.sh` records each tool's install
directory and fails unless the same tools resolve there at their locked versions.
Later steps never call mise. `railway-preview.yml` keeps `setup-node` from `.nvmrc`,
and the zizmor job runs no action.
Post-merge CI reuses successful PR evidence only for the identical Git tree and
matching lane. Missing proof reruns that lane; manual dispatch validates normally.
`unit-tests` skips both: the other lanes and `ci` scan the same range, and a
push, the only run that reuses proof, never starts it.
Dependabot PRs run the same lanes and `ci`, plus `unit-tests`; labels start no runs.

The PR security jobs live in `.github/workflows/ci.yml` alongside the six
validation lanes. The security group scans full history with the same pinned gitleaks
release, runs Semgrep `p/default --error` against the pull-request base, scans
`package-lock.json` with osv-scanner, and audits workflows with zizmor online.
The zizmor job hands the scanner its read-only job token, so it also checks each
pinned action commit against GitHub: that the commit is in the action's own
repository rather than a fork, that its release comment names it, and that no
known advisory covers it. The job runs no action: it fetches the pull request's
merge commit with git, so an action pinned to an impostor commit cannot run in
the job that audits it or change its verdict. The audit collects every workflow,
even one a `.gitignore` entry names, and asks only github.com, whatever
`GH_HOST` says. zizmor reads a file only when its name ends in a lowercase
`.yml` or `.yaml` extension after a stem, so the contract test rejects any other
spelling under `.github`, such as `x.YML` or a bare `.yml`. It reads each file by
its path, accepts only ASCII letters, digits, `.`, `_` and `-` in its name and
rejects a tracked symlink, so it always checks the same file zizmor audits. Without a token, or with zizmor's offline switches set,
`scripts/security-scan.sh zizmor-online` fails instead of auditing offline. The
CI contract test keeps zizmor's config, inline `zizmor: ignore` comments, ignore
rules on files under `.github`, an `actions.lock` file and extra job or workflow
settings from switching those checks off. Review still owns a hand-edited pin's
choice of release: the audit accepts any genuine release's current commit,
including an older one or a tag upstream has just moved. Pre-commit keeps the
offline audit, which needs no network.
The `security` job needs those four scanners and runs even after a scanner
fails. It fails unless every one succeeded. Required `ci` waits for it and
rejects any other result before the aggregate job's checkout. Both `ci` and
`security` retain their exact check names for required-check matching. Security scanners run
on every PR, including Dependabot; main pushes and manual runs retain the six
validation lanes without repeating PR scans. Security results are never reused
from exact-tree lane proofs. CI checkouts use the existing canonical v7.0.1 pin.
The lane secrets scans remain, and branch protection is unchanged.
The agent that opens a pull request arms native squash auto-merge on its
reviewed head, and GitHub merges once `ci` and `security` have succeeded. Hold
one by converting it to a draft or by running `gh pr merge --disable-auto`.

## Local review

Testing commands, deterministic setup, runner ownership, cleanup and evidence
reporting live in [tests/AGENTS.md](../tests/AGENTS.md). Publication
requires the complete `npm run gate`; a partial selection or hosted lane cannot
replace it. `scripts/gate-receipt.mjs` `STAGES` is the source of truth: repository setup and committing-tree fixtures, lint policy, lint, Knip, ts-prune, class members, Markdown, YAML, Actions, runner and dev-server contracts, TypeScript, Astro/Svelte diagnostics, frontend formatting, benchmark types, the complete unit/component suite, build, and complete server integration. Coverage reporting has no percentage merge threshold.

## Production verification

Production smoke uses HTTP and a genuine current-protocol WebSocket pilot. It
checks gameplay module reachability and declared bundle availability, current
protocol admission and snapshots, acknowledged
movement, an accepted shot and healthy world persistence. It does not launch a
browser or certify rendering, keyboard/touch controls, graphics or audio.
The local smoke scenario contracts use controlled clocks and transports with the
production protocol encoder/decoder. Host deployment status establishes the
release; descriptive metadata and bundle text do not gate verification. Follow
the scenario checkout/request receipt;
a skipped, failed, missing or timed-out smoke remains unverified. Unexpected application and transport errors reach the job log once with safe causes; parser diagnostics omit response and socket content. Public receipt and gameplay-artifact error strings remain bounded.

Wiki media generation uses node-canvas and Python with the pinned requirements in `scripts/wiki-media-requirements.txt`; it needs no browser.

## Exact validation receipts

A complete receipt is reusable only when source content, modes and symlinks, installed bytes, selected tool bytes, relevant execution inputs, stage definitions, retained artifact hashes and cleanup evidence match. The staged candidate must match the checked working tree; partial staging cannot inherit proof. Missing, failed, cancelled, malformed or damaged evidence requires fresh checks. Local receipts do not replace CI or production verification.

The gate executes the selected npm entry normally, including tool-manager shell
wrappers. Its actual lifecycle identifies the npm CLI and Node interpreter behind
that entry; their resolved paths and bytes enter the runtime fingerprint alongside
the wrapper. Replacing the underlying CLI invalidates prior validation evidence.

Manual and hook launches resolve their execution environment through the same built-in npm lifecycle before the code battery. Environment resolution uses the same ownership supervisor, with captured values kept in memory and verified descendant cleanup. The gate remains the authenticated direct child of its supervisor. The actual execution environment removes duplicate PATH entries, Git's hook-added helper prefix, the host module path `NODE_PATH` (so it cannot add host module directories to resolution) and three host REPL-only metadata variables. Other PATH entries keep their order; selected tools, npm configuration, hosted release SHAs, environment files and consumed symlink targets stay fingerprinted. Host-injected TLS trust and npm proxy settings (`NODE_USE_SYSTEM_CA`, `NODE_EXTRA_CA_CERTS`, `NPM_CONFIG_USERCONFIG`, `npm_config_https_proxy`) stay in execution and are digested by value, and the selected npm user config also by bytes; the extra-CA bundle's bytes are not, because the proxy rotates it and no validation stage uses Node TLS. Unknown execution controls still disable reuse. No fingerprint-only exception substitutes for this actual environment.

A commit of already verified source changes the release stamp. If a fully validated complete candidate has identical source, installation and runtime, only the build runs again for the new HEAD. Code stages retain their original artifacts and a hashed complete donor receipt; output labels them reused. The build remains HEAD-bound, and corrupt provenance, changed inputs, failed builds or unproven cleanup cannot certify the new HEAD. Non-build validation must operate on the checked source and controlled fixtures, not the checkout's commit label. Literal-only graph proofs are not donors for this HEAD transition.

A newer code attempt invalidates older passes for the same source, installation and runtime before checks start. Failed or interrupted attempts retain their diagnostics and require fresh code validation; an unrelated attempt cannot erase that barrier. Build-only failures retain the code proof but always rebuild on retry.

Caller overrides and unsupported external installed-directory links remain conservative reuse boundaries. A fleet documentation fast path is never a complete-battery receipt.
