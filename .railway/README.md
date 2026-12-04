# Railway production configuration

`.railway/railway.ts` describes production. Railway's Git integration deploys
server code from `main`; merging this definition alone does not apply service
configuration. The preview workflow removes `.railway/` before uploading code
and must never receive this production definition or its token.

| Resource | Exact ID |
| --- | --- |
| Project | `08a7b6ee-af66-4c58-a21e-700d5468ee14` |
| Production environment | `94d3de2f-4bb0-4051-8975-a30190c2fffa` |
| Server service (`Georoids`) | `4e2cb2a2-c1e2-41a8-a970-3f60659c2524` |

## Railpack version

The build pins Railpack at `0.43.0`. Move `build.railpackVersion` and
`scripts/railpack-build.sh` together. The `railpack-build` CI lane checks the
same version. John sets the version by hand in the `Georoids` service's Build
settings in the Railway dashboard; no workflow changes production Railway
settings. The service's Build settings and the next deployment's build log
establish which version production actually uses.

## Human-owned world configuration

The `world-data` volume mounts at `/data` on one `iad` replica, and
`GEOROIDS_WORLD_PATH` points to `/data/world.sqlite`. Startup verifies Railway's
mount path before opening the database. Daily and weekly volume backups remain
human-owned. Railway's verified restart defaults are `ON_FAILURE` with 10
retries and are omitted because the importer omits them.

All production configuration is human-owned. Review the complete live graph
before a separate manual apply and preserve unrelated staged work. The
definition preserves the intentionally configured `TODOIST_API_TOKEN` without
copying its value; Railway's planner treats an omitted service variable as a
deletion request, so human-owned credentials must remain explicitly preserved.
Follow [world operations](../docs/persistent-world.md) before volume,
database, replica or recovery changes.
