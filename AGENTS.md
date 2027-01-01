# AGENTS.md

## Ship

Ship profile: `vercel-static`.

**Integration: branch → reviewed PR → merge on green `CI / ci`.** The agent that opens a pull request owns it: it opens ready work as non-draft and arms native squash auto-merge on the reviewed head with its own session (`gh pr merge <n> --auto --squash --match-head-commit <sha>`, per the `/ship` skill), and GitHub merges it once the required checks pass. The merge is attributed to the agent's account, so push workflows start normally. Hold one by converting it to a draft or running `gh pr merge --disable-auto`. Follow [local release instructions](docs/development.md). Agents never push to `main`, change rulesets, or admin-merge.

Before a push, run `npm run check:changed`; it includes the determinism check (`check:determinism`: no hidden randomness, wall-clock read or timer in the game rules beyond its per-call-site allow-list; scope and sources in [architecture](docs/agent-operations.md#architecture)). CI is the required gate; `npm run gate` runs its static, Actions and scenario lanes locally, and the scenario lane compiles and links every WebGL2 program the renderer builds (`check:shaders`). [CI and local review](docs/ci-and-local-review.md) owns what runs where.

Deploy: Vercel Git at <https://www.georoids.com> plus Railway Git at <https://georoids-production-2403.up.railway.app>. Classify server inputs with `scripts/server-release-inputs.mjs` from the merged checkout; its server/shared/setup/manifest inputs determine which Railway release needs verification, and it fails if server code imports `src/`. A successful client deployment cannot prove the server deployed. Successful production Git deployments establish the release. Do not gate builds or production sanity on served release metadata, bundle SHA searches or server SHA ancestry. Follow the canonical sanity check receipt through asset availability, genuine join, snapshots, movement, accepted firing and healthy persistence. Production sanity uses HTTP/assets and WebSocket protocol evidence; it does not certify browser rendering, keyboard/touch controls, graphics or audio. Skipped, cancelled, failed or missing sanity checks are unverified.

Before deployment operations, read [agent operations](docs/agent-operations.md). Never apply unrelated staged Railway patches; fallback deploys must name the exact merged SHA. World persistence requires the production `world-data` volume mounted at `/data` and `GEOROIDS_WORLD_PATH=/data/world.sqlite`, both set by hand in Railway; confirm both before server deployment. The game loop never waits for disk writes. Production configuration and destructive data changes remain human-owned. Railway cannot pin Railpack, so production builds with Railway's current release; CI's `railpack-build` lane builds with the release `.railway/railway.ts` pins, which is bumped when convenient ([Railpack version](.railway/README.md#railpack-version)). No workflow changes production Railway settings.

## Project

GeoRoids — a cooperative open-world multiplayer spaceship game (surveying, asteroid towing, shared furnace deliveries). Astro static pages with Svelte 5 and shadcn-svelte interfaces plus a TypeScript canvas engine (`src/`) talking to a Node WebSocket server (`server.ts` + `server/`) over `ws://`, with rules both sides share in `shared/`. Play the client at <https://www.georoids.com>; the authoritative server runs on Railway (see Deploy). Node `^26.0.0`.

`AGENTS.md` (plus `tests/AGENTS.md`) is the only agent instruction file. Claude Code 2.1.277+ reads it natively; do not add a `CLAUDE.md`, `.claude/CLAUDE.md`, or `CLAUDE.local.md`, because any of them makes Claude Code ignore `AGENTS.md`.

## Frontend stack

Astro owns static `/`, `/debug` and `/wiki` documents and manages Vite. Svelte 5
and committed shadcn-svelte primitives own page and DOM interfaces. TypeScript
owns world rendering, geometry, simulation and multiplayer. The world follows the
[art canon](georoids-art/style-guide.md): flat-plane top-down play with lit,
faceted objects, drawn by a WebGL2 renderer and a Canvas 2D twin that share one
shading model. Keep ordinary document navigation, relative
imports and imports from defining modules. Preserve the committed Svelte/shadcn-svelte components and accessible controls.

## Deploy

Astro static client and authoritative WebSocket server deploy independently from `main`. Before configuration or release work, read [deployment operations](docs/agent-operations.md#deploy) and [world operations](docs/persistent-world.md). Never use the retired geoasteroids hostnames. The Railway CLI is not available: John does not use it, so agents never hand him a `railway` command or a terminal `ssh` into a Railway container. Agents read and change Railway only through the Railway MCP connector, within the human-owned limits above; anything else goes to John as steps in the Railway dashboard in a browser. CI's preview workflow runs its own pinned CLI and is unaffected. **Vercel Previews only for `preview/` branches.** Production Git deploys stay on `main`. Vercel's Git integration builds a Preview for a pushed branch named `preview/**` (`vercel.ts` `git.deploymentEnabled`: `main` and `preview/**` true; `*`, `*/*`, `*/*/*`, `*/*/*/*`, `**` false); every other same-repo branch builds nothing, and Fork Protection holds fork PRs for approval that agents never give. Vercel reads that rule from the pushed commit, so it is a convention, not an access control: the boundary is GitHub write access plus Fork Protection, and no secret is ever scoped to the Preview environment. The branch's stable Vercel URL tracks its latest push. Agents create or push a `preview/` branch only when John asks: `/preview-link` to create or update it, `/ship` to ship it. A Vercel Preview is the client only: its Preview-scoped `VITE_WEBSOCKET_URL` joins the production Railway server and world, so it previews client changes and is not a server preview. To play a server or `shared/` change before merge, an owner, member or collaborator with repository write access can use a `/preview` PR comment to deploy that PR's head to the single shared Railway `preview` environment, where the game server also serves the built client ([Railway preview](docs/agent-operations.md#railway-preview)). Agents never comment `/preview` or dispatch `Railway Preview` unless John asks; his `/preview-link` counts as asking (see [Preview links](#preview-links)). A preview is not release evidence. `railway-preview.yml` is this repo's deliberate full-stack exception to the fleet's no-preview-workflow rule (completion-matrix row 11), and `scripts/vercel-preview-comment.sh` is its `/preview` matcher, not retired fleet scripts: keep them. Vercel Previews come only from `preview/**` branches.

### Preview links

In this repo `/preview-link` means both previews, because the Vercel one joins the production server and cannot show a server or `shared/` change. The skill still owns everything Vercel: the `preview/` branch, the push, matching the deployment, the alias and its browser check. After it does that, the agent also:

1. Opens a **draft** pull request from the `preview/` branch to `main` (or reuses the open one). Draft is the hold: it cannot auto-merge, and `/ship` later marks the same PR ready. This is the one exception to the skill's "no PR".
2. Comments `/preview` alone on the first line of that PR, then the Claude Code footer; only a newly created comment triggers the workflow, so add nothing by edit that must redeploy.
3. Waits for the `Railway Preview` run and its reply comment, which names the preview URL and the deployed head SHA, and confirms `/preview-release.txt` at that URL serves exactly the pushed head.
4. Verifies the Railway URL in a browser the same way as the Vercel one, including whatever server behaviour the change touched.
5. Repeats steps 2–4 after every later push to the branch, because the Railway preview never follows new commits on its own.

Report both links, and say which one exercises the server. The Railway `preview` environment is one shared slot with a disposable world: the newest `/preview` on any PR replaces it, and it never proves a production data change such as a saved-world cleanup.

## Commands

Testing instructions, suite ownership, runner isolation and manual browser sanity-check policy live in [tests/AGENTS.md](tests/AGENTS.md). Read [commands](docs/agent-operations.md#commands) before operating local services.

## Architecture

Astro serves and builds the static client with Vite; the Node WebSocket server owns authoritative world state. Shared gameplay rules live once under `shared/`; import them on both sides. Gameplay requires snapshot v4 and asteroid interactions; unsupported clients must reject, with no protocol opt-outs. Reconnects use private resume tokens. Read [architecture and diagnostics](docs/agent-operations.md#architecture) for module ownership and debugging. Before changing gameplay, physics, controls, rendering, multiplayer, saved-world or frame-pacing behavior, read [changing gameplay](docs/gameplay-changes.md).

## Tests

Read [tests/AGENTS.md](tests/AGENTS.md) for all testing instructions.

## Project conventions

- **Keep the Wiki current when features change.** When adding, changing, or removing a feature, review the in-game Wiki at `/wiki/` and update affected controls, behavior, setup, and troubleshooting pages in the same work. Follow [manual maintenance](docs/wiki-maintenance.md); no check enforces this, so review must. Remove obsolete instructions and verify links. If no Wiki page is affected, record that explicitly in the change verification. Demonstration media belong to linux-x64; when a change moves them, regenerate the baseline there and commit it after inspection ([Generate GIFs](docs/wiki-maintenance.md#generate-gifs)).

- **Keep the Wiki brief.** Write two or three short sentences per feature: what to do, what happens, and the essential limitation. Put useful gameplay GIFs beside the explanation. Link to the owning topic instead of repeating instructions; keep exact values and detailed rules in the expandable reference. Preserve this field-guide format when adding features.

- **No barrel files / re-exports** — import from the defining module.
- **Relative paths only** — no `@`-style aliases.
- **No CDN for app assets** — never load runtime CSS or JS from CDNs. Prefer npm, local files, or same-origin Vite/Railway builds.
- **Biome** checks all authored formats it supports, including JavaScript/TypeScript, JSON/JSONC, CSS, HTML, SVG and Markdown (`config/quality/biome.settings.jsonc`), but not the Wiki pages in `content/wiki/`, whose YAML front matter its Markdown formatter breaks. It respects `.gitignore` and excludes the generated npm lockfile. Pinned Prettier formats Astro/Svelte documents (`check:format`); `astro check` and `svelte-check` run framework diagnostics. Knip and ts-prune cover unused code; Markdownlint, Yamllint, actionlint, and ShellCheck cover their respective files. Every enabled lint diagnostic must fail its check, including Knip hints and ShellCheck info/style findings.
- **Debug output.** Lint bans only `console.log`. Debug with `console.debug` (always allowed) or an uncommitted `console.log`, and delete debug lines before committing. Never commit someone else's in-progress debug edit to satisfy a hook.
- **Production managers use `getInstance()`** (`GameController`, `PlayerManager`, `CollisionManager`, etc.). `GameController` supplies PlayerManager's complete network capabilities at creation; later access cannot rebind them. CollisionManager flashes local collision feedback, reports contact to its caller, and takes no capabilities. `src/runtime/gameRuntime.ts` owns production EventLoop wiring and disposal. The Svelte shell owns its mount lifetime.
- **The 60 Hz game loop never touches the disk or does O(world) work.** The saved world is read once at startup and lives in memory; changes leave the loop once a second as a batch through `WorldPersistence` (`server/world/`); unchanged-membership asteroid sectors persist drift every `WORLD.driftFlushCheckpoints` checkpoints. Do not add SQLite calls, `fs` calls, or per-saved-sector scans to `advanceOneFrame` or the message handlers; no automated test guards this, so review must. The work half is the same kind of rule: an ordinary frame owes the asteroid belt exactly one motion pass, and only two frames may cost more: the once-a-second frame — 7 belt copies in production, where `AsteroidField.advanceRegions` and `WorldCheckpointer.checkpoint` both land — and the frame the last pilot leaves, which pays once for the pause checkpoint (4 copies), never on top of the once-a-second cost. The rock-on-rock contact pass considers only the rocks in its active body set (`shared/physics/activeBodies.ts`), which must stay near the moving rocks and never grow toward belt size. No automated test counts belt passes, copies or active-set size either, so review must. Inside the frame, reach a rare case through a tracked set or `spatialIndex()`, not `getAllAsteroids()`. See [belt passes per frame](docs/performance/belt-passes-per-frame.md).
- **`WORLD.generation` erases saved worlds.** A server that starts with a changed value wipes its saved world, production included, so never change it as a test reset ([saved world](docs/gameplay-changes.md#saved-world)). For a fresh local world, point `GEOROIDS_WORLD_PATH` at another file or `:memory:`.
- **Snapshots and terrain work stay local.** Snapshots send each player only nearby world entities (loot, projectiles, and other players' pickups within `WORLD.interestRadius`; asteroids within the smaller `WORLD.asteroidInterestRadius` radar circle, widened to the interest square while that pilot's Mineral Scan zooms the camera out; a player's own pickups always ship) (`shared/world.ts`; applied in `server/services/GameStateBroadcaster.ts`, with sectors waking at `WORLD.interestRadius` in `server/world/RegionalAsteroidField.ts`), and the client builds contours in local patches (`src/physics/terrain/terrainSession.ts`). Never broadcast or rebuild the whole world. `tests/server/player-motion-cross-real-sockets.test.ts` checks that a joining pilot's first snapshot holds only asteroids within `WORLD.asteroidInterestRadius`; no automated test guards regional asteroid queries, contour patches, per-player filtering of loot, projectiles and non-owned pickup rows, own-pickup visibility or stored-inventory privacy.
- **Unused code.** Knip owns unused files and exports, ts-prune owns unused exports in the `scripts/` runners Knip stops checking (`config/typescript/prune.jsonc`), and Biome's `noUnusedPrivateClassMembers` owns unused private class members. Do not add another `.d.mts` beside a `.mjs`: it keeps the implementation out of ts-prune's program.
- **Generated scripts.** The `scripts/*.mjs` files that have a `.mts` source, and `scripts/client-asset-graph.js`, are generated. Edit the source, run `node scripts/generate-asset-boundaries.ts` and commit the output; no check catches a stale copy.
- **Shared types** go in `shared-types.ts` at repo root, not duplicated per side.
- **Conventional Commits** (`feat`, `fix`, `chore`, `refactor`, `test`, `perf`, `docs`) with a scope (e.g. `feat(network): ...`).

## Local development

Node 26 matches `.nvmrc`. Never attach to another checkout's services or kill listeners by port alone. Use `npm run dev`, `dev:check`, and `dev:kill` for this checkout's interactive session. The dev game server does not reload: after changing `server.ts`, `server/`, `shared/`, `shared-types.ts` or `setup/`, run `dev:kill`, then `dev`. Before provisioning native dependencies or running a sanity check, read [local development](docs/agent-operations.md#local-development). Before `npm run gate`, `npm run dev`, `git commit` or `git push` in a Claude Code cloud session whose SessionStart hook did not run, run `bash .cursor/install-app.sh`, then start each command with the `export PATH` line it prints ([cloud sessions](docs/agent-operations.md#cloud-sessions)).

## Local UI verification

Start `npm run dev`; verify at origin `http://127.0.0.1:5173/` (routes `/`, `/debug`, `/wiki`) with no auth, following the basic manual browser sanity check in [tests/AGENTS.md](tests/AGENTS.md#basic-manual-browser-sanity-check). A `/preview` URL is verified the same way at its preview origin. Personal skills are optional helpers.

## Dependabot CI

Dependabot opens one monthly pull request per ecosystem (npm and the pinned
GitHub Actions), a separate monthly one for Biome, and grouped security updates
as soon as an advisory lands ([dependabot.yml](.github/dependabot.yml)). To add
an action, pin it to a release commit with the release named in a trailing
comment, as the existing pins are. Review owns a hand-edited pin's commit and
release comment. Dependabot PRs auto-merge once `ci` passes
(`dependabot-auto-merge.yml`). Agents still don't rebase or re-run them by hand:
that saves CI minutes.

## Configuration

Move optional top-level tracked settings into `config/<domain>/` or their owner;
keep existing nested configuration with its component. Test configuration may live
under `tests/`. Give each setting one owner and retain minimal native adapters. See [configuration guidance](config/README.md)
for active native exceptions and path/scope verification. Commands select the
canonical owners directly; the native TypeScript entries retain required
framework/loader discovery and Svelte diagnostic scope. This repository owns them.

## Repository ownership

This repo maintains its executable helpers, agent instructions and workflow
contracts. Changes in another repo do not automatically rewrite this one. A
cross-repository migration needs the user's explicit scope, independent review,
and a separate verified PR in each affected repository.

## Git hooks

This repo owns `gate/gate-lib.sh` and `.git-hooks/`. Setup sets
`core.hooksPath` to the relative `.git-hooks`, so Git runs each checkout's
hooks straight from its own working tree, linked worktrees included. Pre-commit
fixes formatting in fully staged files and restages them. Local agents are
trusted: there is no hook snapshot, digest or approval step. See
[development and release](docs/development.md#git-hooks).

## Agent environment

Use this repository's AGENTS.md and [development guide](docs/development.md).
Run its `scripts/setup-agent-environment.sh` for the `mise.lock` tools and hooks.
Offline asset tools (headless Blender, sound analysis, ffmpeg and ImageMagick) are opt-in through
`scripts/setup-asset-tools.sh`; see [asset pipeline](docs/asset-pipeline.md).
No private configuration repo, external instruction import or global skill is
required. Optional personal skills do not change this repository's authority.
