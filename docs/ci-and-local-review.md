# CI and local review

This document owns what runs where. Before a push, run `npm run check:changed`.
CI is the required gate. `npm run gate` runs CI's static, Actions and scenario
lanes locally when CI is unavailable or a lane needs reproducing. The automated tests are the two
player-scenario suites in [tests/AGENTS.md](../tests/AGENTS.md).

## Where each check runs

| Where                                                                                  | Runs                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pre-commit`                                                                           | staged Markdown and the Bash floor; then Biome and, for Astro/Svelte components, Prettier fix each fully staged file and restage it, and Biome lint (`check:lint`) and `check:format` fail on what remains. Merge, rebase and cherry-pick commits run it too               |
| `pre-merge-commit`                                                                     | the pre-commit checks, without fixing, on a clean `git merge` result (Git has already written the merge's tree); when it refuses the merge, `git commit` completes it with pre-commit's fixes                                                                              |
| `npm run check:changed`                                                                | `check:format`, `check:yaml` (CI's strict yamllint), `check:ts`, `check:frontend`, `check:knip`, `check:ts-prune` and `check:determinism`, every stage even after one fails; no tests and no shader check                                                                  |
| CI, required on every pull request and run on every push to `main` and manual dispatch | the four validation lanes below                                                                                                                                                                                                                                            |
| `npm run gate`                                                                         | the Bash floor and Checkov on `config/aws/static-assets/template.json` (`scripts/check-checkov.sh`), then the steps of CI's `static-checks`, `actions-contracts` and `scenario-tests` lanes in CI's order; every stage runs and the run ends with one list of the failures |
| `Browser sanity`, optional                                                             | the default WebGL2 world renderer (failing unless it draws) in hosted Chromium, on dispatch and daily when `main` moved ([hosted browser sanity](../tests/AGENTS.md#hosted-browser-sanity))                                                                                |
| `Production sanity`, after a production deployment                                     | the release check below                                                                                                                                                                                                                                                    |
| `dependabot-auto-merge`, on Dependabot pull requests                                   | reads the PR with `dependabot/fetch-metadata` and arms native squash auto-merge; required `ci` still decides whether it merges                                                                                                                                             |

No hook, gate or CI lane runs a security scanner. GitHub secret scanning with
push protection blocks pushed secrets, and Dependabot alerts and security
updates cover vulnerable dependencies. Checkov runs only in `npm run gate`,
because this repository has a CloudFormation template and no Terraform. Trivy
stays excluded (CVE-2026-33634).

## Required PR checks

`static-checks`, `actions-contracts`, `scenario-tests` and `railpack-build`
start concurrently.
Static checks cover Python types, lint, formatting, unused code, the game rules'
determinism, Markdown, YAML, TypeScript, Astro/Svelte diagnostics and benchmark types.
Actions contracts run `npm run check:actions` (actionlint and ShellCheck).
Scenario tests run on five machines: one runs the server suite, and four share the browser
suite's files, so few browsers compete for one machine's CPUs and a slow runner still finishes each
scenario at least 20 s inside its time limit. `config/testing/vitest.ts` deals the files out by
size, largest first, so a new file joins the machine with the least to play. Each browser machine first installs Chromium and runs
`npm run check:shaders` and `npm run build` (which compiles and validates the Wiki). Railpack build
runs `scripts/railpack-build.sh` on `ubuntu-24.04`: the Railpack release pinned
as `railpackVersion` in `.railway/railway.ts` plans the checkout. The script
then checks the plan: the build context excludes `.mise.toml` and `mise.lock`,
no step copies either, Railpack's mise step copies only `.nvmrc`, installs
only Node at its exact version and installs it into the directory
`scripts/railway-start.sh`'s `installs=` line names, and the deploy runs
`.railway/railway.ts`'s start command. Docker's built-in BuildKit (buildx's
`default` builder, on the containerd image store, which the lane turns on
because Railpack's plans merge layers) then runs that plan through the release's digest-pinned
frontend, from `mise install` through `npm run build`, as Railway's production
build does while Railway's current release matches that pin; Railway itself
cannot be pinned ([Railpack version](../.railway/README.md#railpack-version)).
It uses no Railway credential and pushes no image; the result loads into the
runner's image store untagged. It does not reproduce Railway's BuildKit daemon, service variables or
build secrets, and the plan's builder and runtime images come by tag, as on
Railway. No automated test now checks that the script's release and start
command match `.railway/railway.ts` or that each plan check fails on a plan
that breaks it; keep them in step by hand. The lane pulls no BuildKit image:
anonymous pulls from Docker Hub and from Google's mirror of it both hit shared
rate limits on hosted runners. It downloads Railpack, pulls Railpack's images
from ghcr.io, and installs tools and packages, so a network or
registry failure there is handled by re-running the failed jobs. A failure caused
by a new third-party image or tool release, such as a re-pushed builder tag, needs
an owner decision rather than a re-run. The browser scenarios run on x64 too, where Chromium draws
each frame in about 60% of the time arm64 takes; the other lanes run on arm64.

The required `ci` aggregate succeeds only when all four lanes succeed.
Failed, cancelled, skipped or absent required evidence cannot pass. Lanes that
need Node or uv install them with `jdx/mise-action` from `.mise.toml` and
`mise.lock` (no shims, no cache, mise's GitHub token cleared right after).
`railway-preview.yml` keeps `setup-node` from `.nvmrc`.
Every push to `main` and every manual run validates all four lanes again.
Dependabot PRs run the same lanes and `ci`; labels start no runs.
`dependabot-auto-merge.yml` arms native squash auto-merge on each one, so they
merge once `ci` passes. Agents still don't rebase or re-run them by hand: that
saves CI minutes.

Review owns a hand-edited action pin's commit and release comment. CI checkouts
use the existing canonical v7.0.1 pin. Branch protection requires only `ci`.
Merging follows [Ship](../AGENTS.md#ship).

## Local review

Testing commands and suite rules live in [tests/AGENTS.md](../tests/AGENTS.md).
`npm run gate` (`gate/run.sh`) is a plain sequential runner that streams each
stage's output: the Bash floor and Checkov, then Python types, lint, Knip,
ts-prune, determinism, Markdown, YAML, TypeScript, Astro/Svelte diagnostics,
frontend formatting, benchmark types, Actions, the WebGL2 shader check
(`check:shaders`, which compiles and links every program the renderer builds in
headless Chromium), build and both scenario suites. It reuses
nothing from an earlier run. It does not run the `railpack-build` lane; run
`scripts/railpack-build.sh` to reproduce that. There is no coverage reporting.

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
