# Changelog

## 2026-12-06

- Railway's build no longer reads the repository's mise configuration. `railpack.json` excludes `.mise.toml`, `mise.lock` and `.mise/` from Railpack's build context (and lists `node_modules`, because any exclude list replaces Railpack's default), so Railpack installs only Node, at the exact version in `.nvmrc`, now `26.14.0`, the version production already ran. The local tool pins no longer reach Railway, so a later `mise.lock` cannot break the server build as #929's did.
- Added `scripts/railway-start.sh`, Railway's new start command (`bash scripts/railway-start.sh`). It runs `node --import tsx server.ts` on `/mise/installs/node/<.nvmrc version>/bin/node` and `exec`s it, so the server never starts through mise's shims, which Railpack puts first on the runtime `PATH`. It refuses a non-exact `.nvmrc`, a missing install, a Node that reports another version and any path into mise's shims, so a broken start fails the healthcheck and the previous deployment stays live. Scenario tests run a copy of the script against stand-in installs, with a `node` and a `mise` first on `PATH` that must never run. John sets the start command by hand in the `Georoids` service's production and `preview` settings; until then the old command keeps working.
- Moved the Railpack pin from 0.43.0 to 0.45.0, the release production has built with since its version was left unset. `scripts/railpack-build.sh` downloads 0.45.0 by its published SHA-256 and frontend digest and now checks Railpack's plan before building: both mise files are excluded and copied by no step, the mise step copies only `.nvmrc` and installs only Node at its version, and the deploy runs the recorded start command. `scripts/server-release-inputs.mjs` counts `railpack.json`, `.dockerignore` and the start script as server inputs and keeps the mise files for historical diffs.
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
