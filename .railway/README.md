# Railway production configuration

`.railway/railway.ts` records production's reviewed settings. Railway's Git
integration deploys server code from `main`; merging this definition does not
change service configuration, and nothing applies it. The preview workflow
removes `.railway/` before uploading code and must never receive this
production definition or any production Railway token.

| Resource                    | Exact ID                               |
| --------------------------- | -------------------------------------- |
| Project                     | `08a7b6ee-af66-4c58-a21e-700d5468ee14` |
| Production environment      | `94d3de2f-4bb0-4051-8975-a30190c2fffa` |
| Server service (`Georoids`) | `4e2cb2a2-c1e2-41a8-a970-3f60659c2524` |

## Railpack version

Railway cannot pin Railpack. The service's Build settings have no version
field, and Railway support said on 2026-09-26 that no setting reliably controls
the release a build runs: not `RAILPACK_VERSION`, Config as Code or
Infrastructure as Code ([Central Station thread](https://station.railway.com/questions/railpack-version-is-ignored-on-both-cli-2c312ff4)).
Production builds with Railway's current release, and each deployment's build
log names it: `using build driver railpack-v0.46.1`.

`build.railpackVersion` records a release production's build log has named,
`0.46.1`, and `scripts/railpack-build.sh` uses the same release, so the
`railpack-build` CI lane builds every pull request the way production built
then. Move the two together. Bump the pin when convenient, to the release a
recent production build log names, in a reviewed pull request; no deployment
step requires it. Take the release archive's SHA-256 from that release's
`checksums.txt` and the `railpack-frontend` image's index digest from `ghcr.io`.

## Node and the start command

Railpack never reads the repository's mise configuration. `railpack.json`
excludes `.mise.toml`, `mise.lock` and `.mise/` from the build context, so
Railpack copies none of them and tells its `mise install` to ignore them. They
pin local development tools only. Railpack then reads `.nvmrc` and installs
only Node, at that exact version. Any `exclude` list replaces Railpack's default
`node_modules` exclusion, so `railpack.json` lists `node_modules` too. Keep
build exclusions there; a `.dockerignore` would merge into the same list.

Railpack's runtime image puts mise's shims first on `PATH`, so a bare `node`
start command runs mise at every container start. The start command is
`bash scripts/railway-start.sh`. It reads `.nvmrc`, runs
`/mise/installs/node/<version>/bin/node` (Railpack's install directory), checks
that it resolves inside that version's install directory (a mise shim, a link
to the mise binary, does not) and not into mise's shims, and that it reports
that version, prints
`node v<version> from <path>`, and `exec`s `node --import tsx server.ts`. Its
one optional argument names another entry: the maintenance deployment starts
with `bash scripts/railway-start.sh server/maintenance.ts`
([cooperative migration](../docs/cooperative-migration.md#keep-the-container-available-without-starting-gameplay)),
and any entry but `server.ts` or `server/maintenance.ts` fails the start. It
never looks `node` up on `PATH` and never runs mise. Any problem fails the start
loudly, and the deployment fails its healthcheck. The service mounts the
`world-data` volume, and Railway never runs two deployments of a service with a
volume attached: it stops the running one before the new one starts
([Railway volumes](https://docs.railway.com/reference/volumes)). So a failed
start leaves the game server down until John recovers it
([Recovering from a failed start](#recovering-from-a-failed-start)). A Railpack release that moves its install
directory fails the same way. Railway cannot be pinned
([Railpack version](#railpack-version)), so such a release is caught at the
first server deploy after Railway moves, as an outage. Moving the pin to it then
fails the `railpack-build` lane, which refuses any plan whose mise step installs
anywhere but the start script's `installs=` directory, until the start script
follows. A deployment whose log shows `✗ railway-start:` is that outage.
Bump `.nvmrc` only to a Node release at least 14 days old: Railpack's mise may refuse younger releases (`minimum_release_age`),
and the `railpack-build` lane would then fail first.

John sets the start command by hand in the `Georoids` service's Deploy
settings, in production and in `preview`. Until then Railway runs the previous
`node --import tsx server.ts`, which still works because the image keeps mise's
shims. To go back, set that command again; a deployment rollback alone keeps
the new start command, which the next merge then uses.

### Recovering from a failed start

A start that fails with `Invalid cooperative record project:deep-scanner` is
a saved-world problem, not this one: see
[A leftover Deep Scanner row](../docs/cooperative-migration.md#a-leftover-deep-scanner-row).

A deployment whose log shows `✗ railway-start:` has left production down. The
recovery has to outlast later merges: Railway auto-deploys every push to
`main`, and each deploy uses the service's current start command, so a rollback
alone is undone by the next merge of any pull request.

1. John sets the `Georoids` service's Settings, Deploy, Custom Start Command to
   `node --import tsx server.ts`, which starts through mise's shims and still
   works, and deploys it from the staged-changes banner when the banner lists
   that change alone. Every later deploy, of any merge, then starts the same
   way until step 3. If the banner lists anything else, John does not deploy
   it to bring play back: he settles that work with its owner first (each
   staged change can be discarded on its own), and production stays down
   until the start command deploys alone.
2. An agent lands the fix to `scripts/railway-start.sh` through a reviewed
   pull request.
3. Once that fix has deployed, John restores `bash scripts/railway-start.sh`
   the same way and checks that the next deployment logs
   `node v<version> from /mise/installs/…`.

### An older server on a newer world

A server older than `WORLD.generation` 3 exits at start with
`Saved sector … asteroid … is invalid` when it opens a generation-3 world, so
reverting that release, or rolling the deployment back, leaves production down
until the world file changes too. Land the revert on `main` first: Railway
deploys every push to `main`, and a generation-3 server erases an older world as
soon as it opens it. John then does one of these in the Railway dashboard, with
the older server deployed:

- Restore a `world-data` volume backup from before the generation-3 deploy. That
  brings the old world back.
- Set `GEOROIDS_WORLD_PATH` to a new file directly under `/data`, such as
  `/data/world-1.sqlite`. That starts a new world and keeps the other file.

## Human-owned world configuration

The `world-data` volume mounts at `/data` on one `iad` replica, and
`GEOROIDS_WORLD_PATH` points to `/data/world.sqlite`. Startup verifies Railway's
mount path before opening the database. Daily and weekly volume backups remain
human-owned. Railway's verified restart defaults are `ON_FAILURE` with 10
retries and are omitted because the importer omits them.

All production configuration is human-owned and changed by hand in the
Railway dashboard. Do not run `railway config apply` against production. A
first apply records `*` ownership of the declared `Georoids` service and
`world-data` volume even when it changes no setting. Reverting the source does
not release that ownership, and no Railway CLI command does either: CLI
5.74.0's `config partials release` and `transfer` reject `*`. Later
whole-project plans can propose deleting resources the definition omits, so
decide the owner model and prove a release procedure before any apply. Applying the definition is a separate decision
for John, made only after reviewing an ownership-only plan and the complete
live graph, and preserving unrelated staged work. The definition does not
declare `TODOIST_API_TOKEN`. The game server must not hold a Todoist API key;
Railway and Vercel stay without one. Railway's planner treats an omitted
service variable as a deletion request, so applying this definition would
propose deleting a live `TODOIST_API_TOKEN` along with any other undeclared
service variable. That apply remains a human decision. John deletes a live
`TODOIST_API_TOKEN` or `GEOROIDS_DEBUG_REPORTS_SECTION_ID` in the Railway
dashboard when he wants the service to match this source; an agent does not
apply the definition to drop them.
Follow [world operations](../docs/persistent-world.md) before volume,
database, replica or recovery changes.

## Retired automation

The manual version-pin and ownership-plan workflows were removed on
2026-12-04. They read a production-scoped Railway project token from the
`RAILWAY_CONFIG_TOKEN` secret in the GitHub Environment
`railway-production-config`, and nothing in this repository uses either now.
Revoking that token in Railway and deleting the Environment are human-owned.
No workflow may name that Environment or its secret again; no automated test
catches one that does now.
