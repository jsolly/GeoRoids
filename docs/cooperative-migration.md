# Activate the cooperative campaign

The code ships inactive against an existing world. Ordinary startup reads the
optional schema; it never creates the campaign tables, backfills progress or
activates features. Tool travel tuning does not need this migration.

John owns all production migration, activation, configuration and recovery
operations. No production operation was run while preparing the original
change. Production's world was migrated and activated through this runbook in
the 2026-12-06 maintenance window. Review and test the exact server release and
this runbook first. Keep the existing
`GEOROIDS_WORLD_PATH=/data/world.sqlite`, volume at `/data`, and world generation 1.

## Review and local proof

The migration adds `cooperative_schema` and `cooperative_records` in a single
transaction. It fingerprints the existing world, sectors, economy and pilots
without exposing credential hashes. Apply requires that fingerprint and creates
a new SQLite backup including committed WAL state; the backup fingerprint must
match before schema changes begin. A second inspection is required before the
separate activation command. A stale fingerprint, partial schema, unsupported
version or malformed campaign record fails closed.

Local coverage lives in
`tests/unit/server/cooperative-migration-preserves-the-existing-world.test.ts`.
It exercises dry run, exact backup, inactive migration, repeated migration,
activation refusal, worker restart, old civic IDs and atomic pilot/campaign
rollback. Downed deadlines, supplies, completion and snapshot transport have
separate campaign scenario tests.

## Human production preflight

### Keep the container available without starting gameplay

The separate `server/maintenance.ts` entrypoint keeps an HTTP listener alive for
Railway Console access. It imports no game engine, world store or debug-report
writer. It does not open the world, create a database, run a migration,
activate a campaign or start gameplay. Database operations remain separate,
explicitly approved operator commands in the Console. It provides no HTTP
command endpoint.

After reviewing and publishing a release containing this entrypoint, John can
approve a maintenance deployment on the existing production service and volume.
Its exact start command is:

```sh
bash scripts/railway-start.sh server/maintenance.ts
```

That is the game server's own start script given the maintenance entry. It runs
`node --import tsx server/maintenance.ts` on the Node that Railpack installed for
`.nvmrc`, `/mise/installs/node/<version>/bin/node`, never through mise's shims,
and `exec`s it, so its log starts with `node v<version> from /mise/installs/…`.
The script accepts only `server.ts` and `server/maintenance.ts`; any other
argument fails the start loudly. A failed start is an outage, not a kept
previous deployment. During the window, the fallback for a failed maintenance
start is the previous `node --import tsx server/maintenance.ts`; the README's
[Recovering from a failed start](../.railway/README.md#recovering-from-a-failed-start)
restarts gameplay instead, which ends the window.

This is a proposed production configuration handoff, not a command to run beside
the existing game process. Keep one replica and the existing `/data` mount and
world generation. A deployment's Redeploy reuses that deployment's settings, so
it cannot enter maintenance. Do not use a pre-deploy hook: Railway does not
mount the volume during pre-deploy. Take the steps below in order.

1. The project also holds the preview environment, whose Georoids service,
   `/data` volume and world variables match production's. Check that the
   dashboard's environment selector reads `production`. While the game server
   still runs, open the service's Console tab and run
   `echo "$RAILWAY_ENVIRONMENT_NAME $RAILWAY_ENVIRONMENT_ID"`. It must print
   `production 94d3de2f-4bb0-4051-8975-a30190c2fffa`. If the service has no
   Console tab, the Console will not connect, or it prints anything else,
   stop before gameplay goes down. Turning on a Railway feature flag is John's
   choice.
2. Establish the maintenance window and stop live play.
3. Create a manual backup in the Georoids service's Backups tab and wait until
   it is listed. Railway refuses one past the plan's 10 backups per volume,
   scheduled ones included ("Plan limit of 10 backups per volume exceeded"),
   or past 50% of the volume's size. On either refusal, stop and ask John: he
   decides whether to expand the volume or delete an older backup, and a
   manual backup he kept without an expiry is never deleted
   ([volume backups](persistent-world.md#volume-backups)).
4. Confirm the dashboard shows no staged changes. John notes the Custom Start
   Command's current value (it may be empty); both set-back steps below restore
   exactly that value. John then sets the start command in the Georoids service's Settings, Deploy, Custom Start Command,
   confirming that the field saves. Railway stages the change, and the
   staged-changes banner deploys everything staged in the environment, so
   John deploys from it only when it lists this start command alone. An agent
   helping only reads the same list through the Railway connector's staged
   changes; it never deploys or accepts staged changes. If anything unrelated
   is staged, set the field back to the value it held before this step
   (normally `deploy.startCommand` in `.railway/railway.ts`) so the next deploy of that work cannot enter
   maintenance, preserve the unrelated work, reopen live play and ask John.

Verify the previous game instance completed its graceful final checkpoint,
released its writer and terminated before accepting the new maintenance instance
as exclusive access. A failed/skipped final flush is a stop condition. Railway's
attached-volume deployment exclusivity helps prevent overlapping instances, but
neither a zero-player pause nor a successful health check proves the old writer
closed. Do not suspend or kill a live writer as a shortcut.

`GET /health` and `HEAD /health` return 200 for container readiness. The JSON body
explicitly says `status: "maintenance"`, `gameplayAvailable: false` and
`worldOpened: false`, with the release ID. Every other HTTP request and every
WebSocket upgrade returns 503. The response never echoes request data. Canonical
gameplay smoke is expected to fail during this window; readiness is not gameplay
or persistence health. Coordinate that expected outage without silently disabling
alerts or changing workflows.

Open the maintenance instance's Console and verify its release and volume using
the preflight below. The ready event records the actual port but does not claim
the volume exists or is correct. The Console shell has no `node` on its PATH
(seen on 2026-12-06); the Console checks below put the running server's own
`node` first for that shell only, without changing production PATH or guessing
an install path. Inspection, backup, apply and activation remain separate steps
with their original approval and receipt requirements.

After separately approved activation, John sets the Custom Start Command back
to the value it held before maintenance, normally the start command recorded
as `deploy.startCommand` in `.railway/railway.ts` (`bash scripts/railway-start.sh`),
and deploys it from the
staged-changes banner under the same single-change rule. A restart or Redeploy keeps the
maintenance start command and does not restore gameplay. Verify the new
ordinary game instance, genuine active campaign join and healthy subsequent
persistence before ending maintenance.

Local verification uses disposable databases and real loopback connections. It
does not establish actual Railway graceful replacement, Console access, backup,
migration, activation or recovery on the production volume. No in-game Wiki rule,
control or demonstration changes: this is operator-only startup tooling.

### Verify the existing production target

The verified production target is project
`08a7b6ee-af66-4c58-a21e-700d5468ee14`, environment
`94d3de2f-4bb0-4051-8975-a30190c2fffa`, service
`4e2cb2a2-c1e2-41a8-a970-3f60659c2524`. An isolated shared
[preview environment](agent-operations.md#railway-preview) now exists; the
commands below target production only. Preview success does not authorize
production migration or activation.
The Console opened in `/app` on 2026-12-06; the preflight below still prints
the working directory, so check it rather than assume it.

The Railway CLI is not available, so the shell is the dashboard's
[Console tab](https://railway.com/changelog/2026-05-29-cli-volumes) on that
production service, never `railway ssh`. Confirm the Console reached the
maintenance deployment: `$RAILWAY_DEPLOYMENT_ID` matches production's Active
deployment and `/proc/1/cmdline` names `server/maintenance.ts` (the start
script `exec`s Node, so PID 1 is
`/mise/installs/node/<version>/bin/node --import tsx server/maintenance.ts`).
Then put that
process's `node` first on this shell's PATH. This must print `node:` and a
path; `STOP` means PID 1 is not `node` or cannot be read, so stop:

```sh
exe=$(readlink -f /proc/1/exe) && [ "${exe##*/}" = node ] && export PATH="${exe%/*}:$PATH" && [ "$(command -v node)" = "$exe" ] && echo "node: $exe" || echo "STOP: PID 1 is not node"
```

Treat Console
output as unlogged and a disconnect as losing what was on screen. So each
command below writes its receipt to a file under `/data` and its exit status to
a matching `.exit` file; download both from the Console's file browser rather
than copying them from the screen. If the Console disconnects during a command,
do not rerun it. Reconnect and repeat the deployment check, the PATH line and
the environment check.
Check that no migration process is still running; this must print nothing:
`grep -sl 'migrate-cooperative-[w]orld' /proc/[0-9]*/cmdline`. Then read that
step's `.exit` file; a missing one means the outcome is unknown.
Read the world's state with
`node --import tsx scripts/migrate-cooperative-world.ts inspect /data/world.sqlite; echo "exit=$?"`,
which writes no file, then stop and decide the next step with John.

In that Console, this read-only preflight prints the actual working directory
and refuses a service other than production's Georoids, missing release files
or a mismatched volume path:

```sh
node -e 'const fs=require("node:fs"), e=process.env; if(e.RAILWAY_PROJECT_ID!=="08a7b6ee-af66-4c58-a21e-700d5468ee14" || e.RAILWAY_ENVIRONMENT_ID!=="94d3de2f-4bb0-4051-8975-a30190c2fffa" || e.RAILWAY_SERVICE_ID!=="4e2cb2a2-c1e2-41a8-a970-3f60659c2524") throw new Error("Not the production Georoids service"); console.log(process.cwd()); fs.accessSync("scripts/migrate-cooperative-world.ts"); fs.accessSync("server/world/cooperativeSchema.ts"); fs.accessSync("/data/world.sqlite"); if(process.env.GEOROIDS_WORLD_PATH!=="/data/world.sqlite" || process.env.RAILWAY_VOLUME_MOUNT_PATH!=="/data") throw new Error("Unexpected world volume"); console.log(require.resolve("tsx"))'
```

If preflight fails, stop. Resolve release packaging or the actual application
root before continuing. The remaining commands run in that verified remote
application directory. Arrange a maintenance window without live play and retain
the platform volume backup as well as the SQLite backup below. Concurrent world
writes invalidate the receipt and require a fresh inspection, never a bypass.

## Inspect, apply, inspect, activate

Read-only inspection; its output contains a legacy fingerprint, not pilot data:

```sh
node --import tsx scripts/migrate-cooperative-world.ts dry-run /data/world.sqlite > /data/cooperative-inspection.json; echo "exit=$?" | tee /data/cooperative-inspection.exit
```

Apply the reviewed additive migration using that exact receipt. The backup name
must be unused; `VACUUM INTO` refuses an existing file. Keep the receipt and backup
as release evidence:

```sh
node --import tsx scripts/migrate-cooperative-world.ts apply /data/world.sqlite "$(node -p 'JSON.parse(require("node:fs").readFileSync("/data/cooperative-inspection.json","utf8")).legacyDigest')" /data/world-before-cooperative-v1.sqlite > /data/cooperative-applied.json 2>&1; echo "exit=$?" | tee /data/cooperative-applied.exit
```

Inspect the resulting inactive schema and preserve its current fingerprint:

```sh
node --import tsx scripts/migrate-cooperative-world.ts inspect /data/world.sqlite > /data/cooperative-migrated.json; echo "exit=$?" | tee /data/cooperative-migrated.exit
```

After reviewing `schemaVersion: 1`, `activated: false` and
`legacyRowsPreserved: true`, activate using the new receipt:

```sh
node --import tsx scripts/migrate-cooperative-world.ts activate /data/world.sqlite "$(node -p 'JSON.parse(require("node:fs").readFileSync("/data/cooperative-migrated.json","utf8")).legacyDigest')" > /data/cooperative-activated.json 2>&1; echo "exit=$?" | tee /data/cooperative-activated.exit
```

Return to the game server by restoring its start command as described above;
the server reads activation state only at startup. Verify a fresh genuine join
with snapshot v3, asteroid interactions and cooperative capability 1; observe
campaign state, accepted movement/firing and healthy write-behind persistence. Client deployment alone cannot prove server activation.

## Retire the Deep Scanner row

The Deep Scanner project is retired: Town Square deliveries now stock Town
Square's supply ledger, and the outer hive frontier is open from the start. The
saved world validator no longer knows the `project` record kind, and ordinary
startup neither tolerates nor deletes it. A world that still holds the
`project:deep-scanner` row in `cooperative_records` therefore fails to load:
`readCooperativeWorld` throws `Invalid cooperative record project:deep-scanner`
while the game engine is constructed, before the server listens, so the
deployment fails its healthcheck and, because the service has a volume, the
game server stays down
([Recovering from a failed start](../.railway/README.md#recovering-from-a-failed-start)).
`tests/unit/server/cooperative-migration-preserves-the-existing-world.test.ts`
pins that refusal and the deletion below.

John deletes the row before the release without the project starts gameplay.
Railway deploys `main` on merge, so the order is:

1. Enter maintenance on the current release exactly as
   [Keep the container available without starting gameplay](#keep-the-container-available-without-starting-gameplay)
   describes, including the volume backup in the Backups tab and the check
   that the previous game instance completed its final checkpoint. A live
   game server rewrites the row on the next Town Square delivery, so never
   delete it beside one.
2. In the maintenance instance's Console, repeat the deployment, environment
   and PATH checks from
   [Verify the existing production target](#verify-the-existing-production-target),
   then run each command below in turn. Each writes its receipt and exit
   status under `/data`; stop on any nonzero exit.

   Read the row (read-only; expect one row):

   ```sh
   node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/data/world.sqlite",{readOnly:true});console.log(JSON.stringify(db.prepare("SELECT id,json FROM cooperative_records WHERE id = ?").all("project:deep-scanner")));db.close()' > /data/deep-scanner-row.json; echo "exit=$?" | tee /data/deep-scanner-row.exit
   ```

   Back up the whole world, including committed WAL content. `VACUUM INTO`
   refuses an existing file, so a rerun cannot overwrite the first backup:

   ```sh
   node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/data/world.sqlite");db.prepare("VACUUM INTO ?").run("/data/world-before-deep-scanner-retirement.sqlite");const copy=new DatabaseSync("/data/world-before-deep-scanner-retirement.sqlite",{readOnly:true});console.log(JSON.stringify({backupRows:copy.prepare("SELECT COUNT(*) AS n FROM cooperative_records").get().n,liveRows:db.prepare("SELECT COUNT(*) AS n FROM cooperative_records").get().n,integrity:copy.prepare("PRAGMA integrity_check").get().integrity_check}));copy.close();db.close()' > /data/deep-scanner-backup.json 2>&1; echo "exit=$?" | tee /data/deep-scanner-backup.exit
   ```

   Expect equal `backupRows` and `liveRows` and `integrity: "ok"`. Then
   delete the one row; the statement is
   `DELETE FROM cooperative_records WHERE id = 'project:deep-scanner';`:

   ```sh
   node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/data/world.sqlite");const r=db.prepare("DELETE FROM cooperative_records WHERE id = ?").run("project:deep-scanner");console.log(JSON.stringify({deleted:r.changes,remaining:db.prepare("SELECT COUNT(*) AS n FROM cooperative_records WHERE id LIKE ?").get("project:%").n}));db.close()' > /data/deep-scanner-retired.json 2>&1; echo "exit=$?" | tee /data/deep-scanner-retired.exit
   ```

   Expect `deleted: 1` and `remaining: 0`. A rerun reports `deleted: 0`.
3. Merge the release. Its deployment keeps the maintenance start command, so
   it does not open the world. In its Console, after the same checks, run
   `node --import tsx scripts/migrate-cooperative-world.ts inspect /data/world.sqlite; echo "exit=$?"`;
   the new validator reads every campaign row, so `exit=0` with
   `activated: true` shows the world will load.
4. Restore the game start command as that section describes and verify a
   genuine campaign join, movement, firing and healthy persistence.

Deleting the row discards only the project's delivered-ore total. It never
fed supply stock, so Town Square's supply ledger, hives, restoration and
pilot banks are unchanged. Keep the backup until the release is verified;
restoring it would need the previous release, because this one refuses the
row.

## Recovery and permanence

Campaign rows and changed pilots/asteroids share the existing checkpoint
transaction. Queen clearance, sac completion and restoration are permanent;
downed deadlines use server epoch time, while births count only active
simulation frames. A hard crash retains the last committed
checkpoint, consistent with the existing world contract.

If verification fails, stop live play and follow the human-owned volume recovery
procedure in [persistent world operations](persistent-world.md#railway-deployment-and-recovery)
and [volume backups](persistent-world.md#volume-backups).
Never copy a SQLite main file over a live writer or discard WAL/SHM files while
it is running. Restoring the pre-migration backup loses subsequent play, so it
requires an explicit recovery decision; do not silently reset or downgrade the
world. Merely reverting client code cannot safely run old clients against an
activated campaign server: the server refuses clients lacking its capability.
