# CI and local review

The automated tests are the two player-scenario suites in
[tests/AGENTS.md](../tests/AGENTS.md). Native browser comparison assertions and
automatic frame-work/constrained-client gates are removed. Before a push,
`npm run check:changed` runs the static checks; CI runs the complete battery,
both scenario suites included, and is required to merge. `npm run gate`
reproduces that battery locally.

## Required PR checks

`static-checks`, `actions-contracts`, `scenario-tests` and `railpack-build`
start concurrently.
Static checks cover Python types, lint, formatting, unused code, the game rules'
determinism, Markdown, YAML, TypeScript, Astro/Svelte diagnostics and benchmark types.
Actions contracts run `npm run check:actions` (actionlint and ShellCheck).
Scenario tests install Chromium, run `npm run check:shaders` and `npm run build`,
then run `npm test`, both suites. Railpack build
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
Railway. No automated test now checks that the script's release and start
command match `.railway/railway.ts` or that each plan check fails on a plan
that breaks it; keep them in step by hand. The lane downloads Railpack, pulls
BuildKit and Railpack's images, and installs tools and packages, so a network or
registry failure there is handled by re-running the failed jobs. A failure caused
by a new third-party image or tool release, such as a re-pushed builder tag, needs
an owner decision rather than a re-run. The other lanes run on arm64.

The required `ci` aggregate succeeds only when all four lanes succeed.
Failed, cancelled, skipped or absent required evidence cannot pass. Lanes that
need Node or uv install them with `jdx/mise-action` from `.mise.toml` and
`mise.lock` (no shims, no cache, mise's GitHub token cleared right after).
`railway-preview.yml` keeps `setup-node` from `.nvmrc`.
Every push to `main` and every manual run validates all four lanes again.
Dependabot PRs run the same lanes and `ci`; labels start no runs.

CI runs no security scanner. GitHub secret scanning with push protection blocks
pushed secrets, and Dependabot alerts and security updates cover vulnerable
dependencies. Review owns a hand-edited action pin's commit and release comment.
CI checkouts use the existing canonical v7.0.1 pin. Branch protection requires
only `ci`.
The agent that opens a pull request arms native squash auto-merge on its
reviewed head, and GitHub merges once `ci` has succeeded. Hold one by converting
it to a draft or by running `gh pr merge --disable-auto`.

## Local review

Testing commands and suite rules live in [tests/AGENTS.md](../tests/AGENTS.md). Publication
requires `npm run check:changed` locally and every CI lane; `npm run gate`
reproduces the complete battery locally. Before that battery, `gate/run.sh` runs
Checkov on the CloudFormation template. Pre-commit stays offline;
[Git hooks](development.md#git-hooks) names each stage. `scripts/gate-receipt.mjs`
`STAGES` is the source of truth for the battery after Checkov: Python types, lint, Knip, ts-prune, class members, determinism, Markdown, YAML, Actions, TypeScript, Astro/Svelte diagnostics, frontend formatting, benchmark types, the WebGL2 shader check (`check:shaders`, which compiles and links every program the renderer builds in headless Chromium), build, and both scenario suites. There is no coverage reporting.

## Production verification

Production sanity uses HTTP and a genuine current-protocol WebSocket pilot. It
checks gameplay module reachability and declared bundle availability, current
protocol admission and snapshots, acknowledged
movement, an accepted shot and healthy world persistence. It does not launch a
browser or certify rendering, keyboard/touch controls, graphics or audio.
It uses the production protocol encoder/decoder. Host deployment status establishes the
release; descriptive metadata and bundle text do not gate verification. Follow
the scenario checkout/request receipt;
a skipped, failed, missing or timed-out sanity check remains unverified. Unexpected application and transport errors reach the job log once with safe causes; parser diagnostics omit response and socket content. Public receipt and gameplay-artifact error strings remain bounded.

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

Caller overrides and unsupported external installed-directory links remain conservative reuse boundaries.
