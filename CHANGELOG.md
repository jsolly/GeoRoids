# Changelog

## 2026-12-06

- AGENTS.md now says the Railway CLI is not available. Agents use the Railway MCP connector, and anything it cannot do goes to John as steps in the Railway dashboard, never a `railway` command or a terminal `ssh` into a container. The co-op upgrade runbook now uses the dashboard's Console tab instead of `railway ssh`. It checks that the Console connects before gameplay goes down, deploys a start-command change from the staged-changes banner only when nothing else is staged, and downloads receipts from the Console's file browser. The debug-report notes no longer suggest `railway volume files download`.
- Moved the Railpack version in `.railway/railway.ts` and CI's `railpack-build` lane from 0.43.0 to 0.45.0, with the 0.45.0 archive's SHA-256 (it matches upstream's `checksums.txt`) and the 0.45.0 frontend image digest. Production already builds with 0.45.0, so CI now builds every pull request the way production does. Railway cannot pin Railpack: the Build settings have no version field, and Railway support says no variable or config file reliably controls it. So the docs no longer say John sets it by hand. The repository records the release production's build log last named, and deploy verification compares that log line with it; when Railway moves to a newer release, a pull request moves the pin.
- Moved the Vercel config types package `@vercel/config` from 0.14.1 to 0.15.1. It now installs zod 4.6.7 instead of zod 3.25.76, which had a High advisory (GHSA-mrhx-c7xc-m3w5) fixed only in zod 4. So osv-scanner no longer needs to skip that advisory. `vercel.ts` imports only the `VercelConfig` type, and the package's own compiler prints the same config before and after.

## 2026-12-05

- CI's zizmor audit now runs online with the job's read-only token. It fails a pinned action commit that is not in the action's own repository (an impostor from a fork), a release comment that does not name its commit, and an action version with a known advisory. The zizmor job runs no action and fetches the pull request with git, so an `actions/checkout` pinned to an impostor commit cannot run in the job that audits it or change its verdict. The audit collects every workflow, even one a `.gitignore` entry names, and asks only github.com. Without a token, the scan fails rather than quietly auditing offline. Pre-commit keeps the offline audit. The CI contract test fails if zizmor's config disables or ignores these online audits; if a file under `.github` carries an inline `zizmor: ignore` comment, matches an ignore rule, is a symlink, has a name zizmor would skip (`x.YML`, a bare `.yml`) or uses anything but ASCII letters, digits, `.`, `_` and `-` in its name; if an `actions.lock` file would make zizmor skip the release-comment check; or if the zizmor job or workflow gains settings that could change what the audit reads or which server it asks. The test reads each file by its path, so it checks the same file zizmor audits. Review still owns a hand-edited pin's choice of release, because the audit accepts any genuine release's current commit, including an older one or a tag upstream has just moved.
- osv-scanner skips GHSA-3924-r96c-gp9w, a Low advisory in minimatch 11.0.9, until 2026-12-08. Only the ts-prune gate tool reaches that copy, and no runtime code does. The fixed 11.0.10 is still inside the seven-day release age `.npmrc` applies, so the lockfile cannot take it before 2026-12-07. On 2026-12-08 the exception expires and the scan fails again unless minimatch has moved. `docs/development.md` (Dependency release age) now sets the rule for such a skip: every `npm ls` path to the package must run through a lint, check or test tool that no runtime code (client, server, workers and their shared modules) imports, and anything else goes to John. The re2js exception is gone, because markdownlint now installs re2js 2.9.1. The zod exception's reason now names its fix, an @vercel/config 0.15.1 upgrade.
- Dependabot now proposes GitHub Actions updates: one weekly pull request, at least seven days after a release, moves each action's commit and its release comment in every workflow. The CI contract test no longer lists the commits themselves. It requires each step to name a listed action, spelled exactly, at a full commit with its release on the same line, and every workflow to run one commit per action, so a Dependabot bump passes and a partial or hand-spelled one fails. The test checks a pin's shape, not where its commit came from, so a pin change Dependabot did not write must name each commit's upstream release tag for its reviewer to confirm. zizmor's cooldown exception now covers only the npm entry, so the actions entry's seven days are checked.
- Pinned every action in every workflow to a release commit. `setup-uv` and `setup-python` in `ci.yml`, and checkout, setup-node and upload-artifact in `coverage.yml`, `production-smoke.yml` and `railway-preview.yml`, now name the commit their tag runs today. `browser-smoke.yml` moved from checkout v7.0.0 to the v7.0.1 every other workflow uses. The CI contract test checks every workflow file against one list of pins and rejects a pin no workflow runs. zizmor's `unpinned-uses` audit has no exceptions left.
- Unit tests now run on jsdom 31, which draws `<canvas>` with `@napi-rs/canvas` (prebuilt, no system libraries) instead of Cairo. Only the Wiki media generator still draws with the native `canvas` package, which is still installed, so Cairo and Pango are needed only when npm finds no prebuilt `canvas` binary and builds it from source.

## 2026-12-04

- Added a `unit-tests` CI lane that runs only on Dependabot pull requests, which cannot run the local gate. Required `ci` needs it to succeed there and to be skipped on every other run, so a dependency bump that breaks unit tests can no longer show green `ci`.
- Pinned every `actions/setup-node` in `ci.yml` to the v6.5.0 release commit `browser-smoke.yml` already uses, so no lane runs setup-node through a tag its owner can move. The CI contract test now requires that pin, as it already did for checkout and upload-artifact. It allows only the exact actions `ci.yml` runs, checked on each step's parsed value, so no spelling of a pinned action can reach a movable tag, and each pin's comment names its exact release. `setup-uv` and `setup-python` in `ci.yml` still use movable tags.

## 2026-11-30

- Added [changing gameplay](docs/gameplay-changes.md), the repository-owned guide for gameplay, controls, multiplayer, saved-world and performance changes. It replaces the personal `game-engine` skill, which dotagents retires; stale parts (browser test lanes, `MockPlayerInput`) were dropped and rules other docs already own are linked rather than copied.

## 2026-11-22

- Removed the `auto-merge.yml` workflow, its `AUTO_MERGE_TOKEN` use, its contract test and the throwaway auto-merge probe note. Each agent now arms native squash auto-merge on its own reviewed pull request, and GitHub merges it on green required checks.

## 2026-11-17

- Retired the thirteen-asset `_astro` migration inventory, bootstrap downloads,
  aliases and their exclusive seed, registry-response and corrupt-migration tests.
  Migration commit `3a475f8d2d92cbe024c669b93bf48732cd78484a` reached production
  on 2026-10-15 at 15:11:20 UTC, recorded by
  [deployment 7096452167](https://api.github.com/repos/jsolly/GeoRoids/deployments/7096452167/statuses).
  Its minimum 30-day window ended on 2026-11-14 at 15:11:20 UTC. On November 17,
  all thirteen original aliases, immutable migration entries and pinned source
  URLs returned HTTP 410. Production builds no longer depend on those expired URLs.
  Current salted immutable assets, complete SHA-256 inventories and retained-URL
  size/checksum verification keep their existing 30-day retention contract.
