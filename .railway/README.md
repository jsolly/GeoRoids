# Railway production configuration

`.railway/railway.ts` records production's reviewed settings. Railway's Git
integration deploys server code from `main`; merging this definition does not
change service configuration, and nothing applies it. The preview workflow
removes `.railway/` before uploading code and must never receive this
production definition or any production Railway token.

| Resource | Exact ID |
| --- | --- |
| Project | `08a7b6ee-af66-4c58-a21e-700d5468ee14` |
| Production environment | `94d3de2f-4bb0-4051-8975-a30190c2fffa` |
| Server service (`Georoids`) | `4e2cb2a2-c1e2-41a8-a970-3f60659c2524` |

## Railpack version

The build pins Railpack at `0.45.0`. Move `build.railpackVersion` and
`scripts/railpack-build.sh` together. The `railpack-build` CI lane checks the
same version. John sets the version by hand in the `Georoids` service's Build
settings in the Railway dashboard; no workflow changes production Railway
settings. The service's Build settings and the next deployment's build log
establish which version production actually uses. To move the pin, take the
release archive's SHA-256 from that release's `checksums.txt` and the
`railpack-frontend` image's index digest from `ghcr.io`, then set the same
version in the dashboard once the change is on `main`.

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
live graph, and preserving unrelated staged work. The definition preserves the intentionally configured `TODOIST_API_TOKEN` without
copying its value; Railway's planner treats an omitted service variable as a
deletion request, so human-owned credentials must remain explicitly preserved.
Follow [world operations](../docs/persistent-world.md) before volume,
database, replica or recovery changes.

## Retired automation

The manual version-pin and ownership-plan workflows were removed on
2026-12-04. They read a production-scoped Railway project token from the
`RAILWAY_CONFIG_TOKEN` secret in the GitHub Environment
`railway-production-config`, and nothing in this repository uses either now.
Revoking that token in Railway and deleting the Environment are human-owned.
No workflow may name that Environment or its secret again;
`scripts/ci-contract.test.ts` fails if one does.
