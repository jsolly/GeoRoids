# Agent operations

Read root `AGENTS.md` for controls. This guide owns commands, deployment procedures and module orientation. Commands run from the GeoRoids repository root; the primary laptop checkout is `/Users/johnsolly/code/GeoRoids`.

## Ship

Before each push, review fixes included, run `npm run check:changed`; CI is the required gate. [CI and local review](ci-and-local-review.md) owns what runs where.

After merging, confirm Vercel's production Git deployment is READY at <https://www.georoids.com>. Classify server inputs with the classifier's `--changed` mode using the actual base and merge SHAs from the ship receipt. If the graph requires a server deployment, independently confirm Railway's production Git deployment succeeded; client success alone is insufficient. If the deployment's log shows `✗ railway-start:`, production is down (the world volume means Railway stopped the previous deployment first): ask John to recover it at once with the fallback start command, then land the fix forward ([Recovering from a failed start](../.railway/README.md#recovering-from-a-failed-start)). Successful host deployments establish the release. Do not compare served metadata or search bundle text for a commit SHA. Railway auto-deploys main. If deployment is absent or red, inspect the actual trigger and staged platform changes before any pinned-commit fallback; never upload an arbitrary local tree as a production release.

Follow the repository-owned Production sanity workflow and inspect its exact-release receipt; optional personal release helpers are not prerequisites. The Production sanity receipt uses `releaseSha` and `requestId` to identify the checked-out scenario and verification request. The runner checks the build-generated `client-assets.json` module graph, gameplay entry reachability, declared asset availability, HTTP health and a genuine current-protocol WebSocket pilot, which joins as a current client does (a client-made guest key, `pageSession`, `takeover`) and whose `joined` must echo that key with a `pilot-` id; the snapshots, movement and accepted shot all come from that pilot. A server from before guest keys answers the join `sessionExpired`, which fails the sanity check with "Server predates guest keys: the server release is not live", because a sanity check that reached an older server has not proved the server release is live. The workflow runs automatically only on a successful Railway production `deployment_status` (Vercel and preview statuses also start it, and its `if:` skips them), so the automatic run follows the server deployment. A manual `workflow_dispatch` can run at any time, including before Railway finishes deploying the release, and then fails this way; re-run it once the Railway deployment has succeeded. The sanity pilot is named with the `Sanity` prefix. It banks, carries and buys nothing, so a run normally leaves no saved row (a shot that happens to hit a rock names the pilot in that rock's mining history, which saves it); the sanity check's healthy-persistence evidence is `/health` (worker mode, `failed: false`, zero loop stalls, volume diagnostics), which never depended on that row. Older-client admission is covered by unit and integration tests, not the sanity check. Preserve healthy persistent-worker state, zero game-loop stalls, protocol admission, authoritative snapshots, movement and a correlated accepted-shot acknowledgement. It does not compare client/server release metadata or certify browser rendering, keyboard/touch controls, graphics or audio.

Manual production sanity requires a full `PRODUCTION_SANITY_RELEASE_SHA` and unique `PRODUCTION_SANITY_REQUEST_ID` to select the scenario checkout and correlate its receipt. Use the workflow dispatch inputs `release_sha` and `request_id`. The production runner starts no local server. After a new Railway deployment, follow a fresh sanity check. Skipped, cancelled, missing, failed or timed-out sanity check remains unverified. Artifacts retain HTTP/assets and protocol observations, descriptive release metadata, accepted-shot evidence, persistence health and owned-pilot cleanup.

Each server-health observation retains only the volume status, sample time and
available free, database, WAL and warning byte counts. Missing, pending and
unavailable samples remain explicit, without invented zero counts or raw health
details. A successful gameplay sanity check alone does not establish available disk
capacity; inspect the recorded volume samples for that acceptance.

The first accepted snapshot adds one campaign observation with explicit
activation and summary availability, nearby hive count, cleared and commissioned
counts, and hazard phase, kind and time bounds. Hives are scoped to the receiving
pilot's interest range. No hive records, contributors, supply balances or campaign
arrays are retained. These facts do not verify storms, furnace delivery, crew
rescue or sac interactions; those features still need gameplay acceptance.

Open clients compare their embedded full build identity with static same-origin
`release.json`, served with `Cache-Control: no-store`. The game, debug page and
Wiki share a shell-owned notice, with no service worker. Successful checks require
JSON content type, the expected schema and a final same-origin URL; errors,
redirects, malformed data and offline responses never indicate an update. Two
matching observations confirm each different release, including rollbacks.

The foreground timer uses a thirty-second cadence with twenty-percent jitter,
chosen to surface game protocol releases promptly. Failures back off to at most
six minutes. Hidden/offline tabs stop the timer and abort pending requests;
visible return, focus and reconnect trigger coalesced, throttled checks. A failed
check preserves an already confirmed notice. Later dismisses only that target
in this document; Update available reopens it, and another confirmed release
announces again. There are no cross-tab reload messages.

Update and reload opens the session/unfinished-input confirmation. Cancel keeps
the flight and input; the game continues while the prompt is open. After consent,
a fresh online metadata check must still match the target before this tab reloads
once. A third release, failed check, blocked tab recovery storage or cancellation
keeps the page usable and offers retry. Application suspends polling, owns an
abort signal and is cancelled by dismissal, page hide or unmount, so late results
cannot overwrite a later attempt. A per-tab attempt marker detects stale HTML
after reload and explains manual retry; a newer loaded build clears the marker.
No update path clears unrelated storage or caches.

Migration: clients already running the prior automatic-refresh implementation
retain it until they load this release. The new implementation never reloads
from polling. Production deployment status and the canonical sanity check remain
separate release proof; the notice is a product feature.

Astro emits content-addressed JS/CSS and atomically published static documents at
`dist/index.html`, `dist/debug/index.html` and `dist/wiki/index.html`. The game
imports its runtime immediately on mount; the Wiki's chart code is in its initial
module graph. Audio is part of the game runtime (no third-party audio library);
client log forwarding still imports its chunk on
demand. Generated JS/CSS now uses `/_vercel/immutable/<salt-digest>/` URLs.
`scripts/build-vercel-output.mjs` emits Vercel's Build Output API static tree and
full SHA-256 immutable manifest. This CLI, `verify-retained-assets.mjs` and
`benchmark-build-receipt.mjs` are generated from their `.mts` sources with the pinned
TypeScript 7 CLI. After editing those sources or their typed graph dependency, run
`node scripts/generate-asset-boundaries.ts` and commit the output; `check:ts` typechecks the sources but no check compares the committed output with them.
The existing CLI paths and retained asset URLs stay stable. The same generator owns
`production-sanity-entry.mjs`, `production-sanity-network.mjs` and
`production-sanity-scenario.mjs` from their typed sources. The deployed sanity command,
scenario paths and dynamic loading of shared protocol code stay unchanged.

The provider serves these files across deployments
even when the current build omits them, including overlapping builds. No service
worker or previous-build cache is required; documents and release metadata stay current.

Retain availability for at least 30 days. The provider exposes no expiry field in
this manifest, so files may remain longer. Do not rotate `VERCEL_HASH_SALT`, remove
retention routing, delete historical deployments or promote outputs without retention
during this window. Supported rollbacks rebuild Git main with retention intact.
This protects asset loading, not compatibility with a newer server protocol.

All builds emit the native immutable manifest without fetching previous deployments.
Mutable public media is outside the generated-chunk contract.

To verify native retention across two completed production deployments, capture
the current canonical asset bytes before the next merge:

```sh
node scripts/verify-retained-assets.mjs capture /tmp/georoids-assets-before.json
```

After the newer Vercel Git deployment is READY, verify the original URLs:

```sh
node scripts/verify-retained-assets.mjs verify /tmp/georoids-assets-before.json /tmp/georoids-retention-proof.json
```

The checker requires at least one captured URL absent from the newer complete
`immutable-assets.json` output inventory, then verifies every original URL's size,
SHA-256 and content type with cache bypassed. Identical inventory reads bracket the
downloads; a deployment changing during verification fails. Capture likewise rejects
a changing document/module inventory. Keep the completed host deployment receipts
with this evidence. This proves initial cross-deployment availability, not the
passage of 30 days or browser rendering. The public inventory is generated from the
exact native manifest and served with `Cache-Control: no-store`.

The repo adapts the merged website-update contract from the retired `jsolly/dotagents`,
commit `f861d7c961a7bb1e6229d4565b7c787d91279e1c`, in these instructions and code tests;
there is no runtime/build dependency on that repository. Manual browser evidence
follows `tests/AGENTS.md`, rather than adding an automated browser suite. `/debug`
and `/wiki` also accept trailing slashes and retain query parameters; ordinary
document navigation needs no rewrite middleware or client router.

## Deploy

Two separate production deploy targets — client and server do not share a host. The opt-in [Railway preview](#railway-preview) is the one same-origin exception.

### Vercel (static client)

|                     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Project**         | `georoids` (`jsollys-projects`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Production URLs** | **Canonical:** <https://www.georoids.com>; **apex:** <https://georoids.com> (redirects to www); **Vercel default:** `https://georoids-jsollys-projects.vercel.app`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Build**           | `npm run build` → `dist/` for local/Railway serving, plus `.vercel/output/` with static files, routes and the shared immutable manifest for Vercel. Astro manages Vite.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Trigger**         | Merge to `main` after `npm run check:changed` and PR CI; Vercel GitHub integration. A pushed `preview/**` branch builds a Vercel Preview (`vercel.ts` `git.deploymentEnabled`: `main` and `preview/**` only; Fork Protection on); its stable branch URL tracks the latest push. Agents push one only when John asks (`/preview-link`). Vercel reads that rule from the pushed commit, so it is a convention, not an access control; the boundary is GitHub write access plus Fork Protection, so never scope a secret to Preview. The production server refuses in-game debug reports from Preview origins (do not widen its allowlist to `*.vercel.app`); give Preview feedback through the Vercel Toolbar, which Vercel adds to every Preview page. The Preview is client-only and joins the production server and world, so a server or `shared/` change needs the [Railway preview](#railway-preview). |
| **Local deploy**    | None — no `npm run deploy` or CLI deploy step in the release process                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

**Required Vercel production env vars:**

| Variable             | Purpose                                                                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_WEBSOCKET_URL` | WebSocket endpoint baked into the client at build time. Currently `wss://georoids-production-2403.up.railway.app/ws`. Must match the live Railway public URL + `/ws`. A separate Preview-scoped copy with the same value lets `preview/**` Previews join the production server. |

The full `VITE_COMMIT_SHA` is injected by `scripts/client-build.ts` through `config/app/astro.ts` at build time — do not set it on Vercel. Only that metadata value and the required `VITE_WEBSOCKET_URL` are exposed to client code. The commit is the first valid 40-character SHA from `VERCEL_GIT_COMMIT_SHA`, then `RAILWAY_GIT_COMMIT_SHA`, then local Git. Empty hosted values do not block the later fallbacks. When host and local Git metadata are unavailable or invalid, the build generates one opaque 40-character hexadecimal token shared by the client and `release.json`. Version metadata never blocks a build. Players see no build label; diagnostics and `release.json` carry the identity.

Local dev: `npm run dev` sets an empty `VITE_WEBSOCKET_URL` so `ConnectionManager` uses same-origin `/ws`. Astro's Vite configuration proxies `/ws`, `/logs` and `/debug-reports` to the configured local game-server port. Direct `astro dev --config config/app/astro.ts` runs can override the endpoint in `.env.local` (see `config/app/.env.example`). Report submissions allow the documented local origins; other tunnel origins are rejected; use a documented loopback origin or the configured Railway public domain for reporting.

### Railway (game server)

|                                 |                                                                                                                                                                                                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Config**                      | `.railway/railway.ts` (Railpack 0.46.1, start `bash scripts/railway-start.sh`, healthcheck `/health`) and `railpack.json`                                                                                                                                                                    |
| **Public URL**                  | `https://georoids-production-2403.up.railway.app` (WebSocket: `wss://georoids-production-2403.up.railway.app/ws`)                                                                                                                                                                            |
| **Deploy**                      | GitHub auto-deploy from `main` is enabled (API verified 2026-09-24; #704 deployed automatically). Confirm the production Git deployment succeeded. If no deployment arrives, inspect the trigger and use a pinned `commitSha` fallback only when it does not apply unrelated staged patches. |
| **Server release verification** | Use `scripts/server-release-inputs.mjs` to classify changes to `server/`, `shared/`, `setup/`, `.railway/`, `server.ts`, `shared-types.ts` and runtime/build manifests. It fails when any of those modules imports `src/`, so client-only changes never need a server release.               |

Railpack installs Node at `.nvmrc`'s exact version, installs dependencies and
runs `npm run build` during the build. `railpack.json` keeps `.mise.toml` and
`mise.lock` out of its build context, so Railway never reads the local tool
pins. The tracked [`.railway/railway.ts`](../.railway/railway.ts) start command,
`bash scripts/railway-start.sh`, runs `node --import tsx server.ts` on that
installed Node by its path, never through mise's shims, and `exec`s it so the
server owns shutdown signals. The maintenance deployment passes
`server/maintenance.ts` to the same script
([cooperative migration](cooperative-migration.md#keep-the-container-available-without-starting-gameplay)).
Restarts do not install packages or start the Astro development client. John sets the start command by hand in production and
`preview` ([Railway IaC](../.railway/README.md#node-and-the-start-command)).
The IaC package is a development-only dependency and the CLI must be at least
5.42.1. `build.railpackVersion` records a Railpack release production's build log has
named, bumped when convenient, and CI's `railpack-build` lane builds every PR
with it, so a change that breaks Railway's `mise install` or build fails before
merge.
Railway itself cannot be pinned and builds with its current release
([Railpack version](../.railway/README.md#railpack-version)). No workflow
changes production Railway settings. All production configuration stays
human-owned.

Railway stopped reading legacy `railway.json` files on **2026-12-01**.
`.railway/railway.ts` records production's settings in Railway's
[IaC format](https://docs.railway.com/infrastructure-as-code): it preserves the
two existing service variables and leaves generated Railway domains
platform-managed. Production settings are changed by hand in the dashboard, and
nothing applies this definition. Do not run `railway config apply` against
production: a first apply takes ownership of the service and its volume, as
[Railway production configuration](../.railway/README.md) explains. Railway's
verified restart defaults are `ON_FAILURE` with 10 retries and are omitted from
the definition because the platform importer omits these default values.

Sanity check: `curl -i https://georoids-production-2403.up.railway.app/health`. The player count is `world.players`, alongside `world.loop` and `world.persistence`; `/status` reads that same count. The server exposes `RAILWAY_GIT_COMMIT_SHA` in health JSON `releaseId` for diagnostics; host deployment status and gameplay sanity establish production verification.

The former `geoasteroids-production-2403.up.railway.app` hostname returns a Railway edge 404. Use the current `georoids-production-2403.up.railway.app` host for client configuration and verification.

### Railway preview

One shared Railway environment, `preview`, runs a pull request's server **and** serves its built client from the same origin, so the client's same-origin `/ws` reaches the matching server. Use it to play a change before merge. It is never release evidence.

|                      |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**          | An owner, member or collaborator with repository write access comments `/preview` (alone on the first non-empty line) on an open same-repo PR. The resolver checks the comment author's current repository permission through GitHub's API; `write` and `admin` pass, including maintain access reported as `write`. Missing, unreadable or lower permissions reject the request before deployment. Only the repository owner can dispatch `Railway Preview` with a PR number or rerun a request. Agents never comment `/preview` or dispatch `Railway Preview` unless John asks; his `/preview-link` counts, and [AGENTS.md](../AGENTS.md#preview-links) lists what it adds for Railway. |
| **Deploy**           | `.github/workflows/railway-preview.yml` resolves the request in a job without secrets, then checks out the PR head, refuses symlinks, removes `.railway/`, stamps `public/preview-release.txt` with the head SHA, and runs `railway up --environment preview`. It installs nothing from the PR and executes no PR code. The pinned Railway CLI runs through `npm exec` from `$RUNNER_TEMP`, so no PR `.npmrc` applies. The PR comment carries the URL and SHA. Rejections, failures, timeouts and cancellations also comment; a request still queued when a newer `/preview` arrives is superseded without a comment.                                                                     |
| **Slot**             | One environment: the latest `/preview` on any PR replaces the deploy. New commits do not redeploy until someone comments `/preview` again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Server mode**      | `GEOROIDS_PREVIEW_CLIENT=1` makes `server.ts` serve `dist/` through `server/staticClient.ts`; the exact server routes `/health`, `/status`, `/ws` and `/logs` keep precedence. The flag refuses to start unless `RAILWAY_ENVIRONMENT_NAME=preview`. `NODE_ENV` stays `production`, so rate limits stay on and test routes stay off, and the flag always disables the local playground. It is a deployment selector, like `GEOROIDS_LOCAL_PLAYGROUND`, rather than a second entrypoint, so preview and production share one startup, persistence guard and shutdown path.                                                                                                                  |
| **World**            | The environment's own `world-data` volume at `/data`. Treat it as disposable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Credentials**      | GitHub Environment `railway-preview` (deployment branches: `main`) holds `RAILWAY_TOKEN`, a Railway project token scoped to `preview`, plus `RAILWAY_PREVIEW_DOMAIN`. That token cannot deploy or configure production.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Release identity** | Upload deploys carry no Git metadata, so `/health` `releaseId` is `dev` and `release.json` holds a per-build token. `/preview-release.txt` names the deployed head SHA; the workflow waits for exactly that SHA.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

One-time setup is human-owned production configuration:

1. Duplicate production into an environment named `preview` without copying variable values into source. Confirm its volume id differs from production's `world-data`, and that it has a Railway-provided domain on port 8080.
2. In `preview` only, set `GEOROIDS_PREVIEW_CLIENT=1`, disconnect its automatic deploys from `main`, enable app sleeping, and set a 1 GB memory limit.
3. Keep Railway's PR Environments and Bot PR Environments toggles off.
4. Create the `preview`-scoped project token and the GitHub Environment secrets above.

Never point this workflow at production, apply `.railway/railway.ts` to `preview`, or use a workspace or account token for it. Preview `deployment_status` events start `production-sanity.yml`, which skips them because its `if:` requires the production environment URL.

## Debug report operations

The game server does not call Todoist. Railway and Vercel hold no Todoist API
key. `POST /debug-reports` still stores the report in SQLite. The report worker
then writes the stored bundle to stdout as one or more JSON lines. Railway
retains that stdout. A daily Grok Bot routine reads those lines through the
Railway connector and files each verified report into Todoist project
`jsolly/georoids` (`6hWp83X3jfHJpW8v`), section **Unverified client reports**
(`6hmMfqqQ4rwgJFGv`). The routine uses the bot's own Todoist connection. Do not
put a Todoist API token in Railway, Vercel, `config/app/.env.example`, or the
server environment. A live `TODOIST_API_TOKEN` or
`GEOROIDS_DEBUG_REPORTS_SECTION_ID` on the Railway service is leftover
configuration; John removes it in the dashboard. Agents do not apply
`.railway/railway.ts` to delete it.

`GEOROIDS_DEBUG_REPORTS_PATH` defaults beside `GEOROIDS_WORLD_PATH`, giving
`/data/debug-reports.sqlite` in production. It must be a separate database on
the mounted Railway volume. Include that file and its journals in volume
backup policy. `GEOROIDS_DEBUG_REPORTS_ENABLED=0` disables reporting without
changing gameplay. Local development uses ignored `.data/debug-reports.sqlite`.
Automated tests use explicit temporary stores, never the developer's queue.

Only the report worker parses, redacts, persists report bodies, and writes the
stdout records. The main server accepts at most two concurrent uploads and eight
worker requests, with a ten-second request deadline; shutdown waits two
seconds for the worker to stop. A server on the manual loop (the test scenarios)
has neither deadline, nor the handover deadline for a replacement worker, so no
report outcome depends on the machine's speed. New reports are limited
to 2 MiB. Each new attempt that reaches redaction durably spends one of three
per client address per hour and 30 globally per UTC day. Redaction failures and
later storage refusals still spend that attempt. An exact retry of an already
stored report does not. Parsing, which cleans each log record, runs before that reservation.

A diagnostic state string longer than 8,192 UTF-16 units is clipped and ends in
`…[truncated]`. A split Unicode word drops up to 128 kept units. A cut inside a
URI or address drops its whole non-whitespace span, including long local parts,
domains and URL userinfo; an incomplete double-quoted span is also removed.
Complete words, URLs and balanced quoted text at the cut are retained. Redaction
preserves the marker. Diagnostic object keys over 128 units are rejected rather
than clipped,
so distinct keys cannot collapse. A client log record over 8 KiB still rejects
the report. One sanitizer pass converts at most 2,048 URLs and 65,536 units of
URL input, bounding percent-encoding expansion as well as parse count. Later or
over-budget URLs become `[redacted-url-budget]`; malformed URLs inside the
budget become `[redacted-url]`. Redaction work is linear in the report's size.

An older saved report whose oversized text is now clipped can return HTTP 409
on resubmission because its stored identity differs. Keep that conflict check.
Recover the existing receipt through `GET /debug-reports/<id>` using its original
receipt capability in the Authorization Bearer header; do not change the identity
or retry with edited content.

These limits are independent of gameplay admission. Railway public HTTP
ingress supplies `X-Real-IP`; local development uses the socket address and
ignores forwarded address headers. Before release, verify that Railway replaces
client-supplied `X-Real-IP` values. Do not expose this reporting listener through
an untrusted internal proxy that can choose that header.

Verified against the live production ingress: the header probe on 2026-10-25 at
release `c487d041`, and the precondition below on 2026-10-26 at `d7d084e`.
`clientAddress` runs before the method and content-type checks, so a value that
cannot parse as an address is distinguishable without submitting a report — a
pass-through answers `503 Reporting ingress address is unavailable`, while `405
Unsupported report method or path` means no client-chosen value reached the
resolver.

```sh
curl -sS -H 'X-Real-IP: not-an-address' \
  https://georoids-production-2403.up.railway.app/debug-reports
```

A garbage value, the header sent twice, the header sent empty, and an
`X-Forwarded-For`-only spoof all answered 405, never the 503. The 503 fires on
anything that is not a bare valid IP, and Node joins duplicate headers into one
comma-separated string, so that result excludes pass-through, append, duplicate
survival and absence alike: the edge set the header itself in every case.

That branch only runs when `railwayIngress` is true, so measure it rather than
assume it. `GET /status` reports `"nodeEnv": "production"`, and `GET /health`
carries `debugReports`, which `server/debugReports/configuration.ts` only
produces when `RAILWAY_ENVIRONMENT_ID` is set. Both conjuncts hold.

Two gaps remain that this procedure cannot close: whether a well-formed
client-supplied value is overwritten rather than preserved, and the WebSocket
upgrade route. Distinguishing either needs an oracle revealing which address the
server resolved, and no public endpoint exposes one — adding such an endpoint
would publish the quantity a limiter keys on. Re-verify on any ingress or domain
change.

A worker failure (an uncaught error, an unexpected exit or a request past its
deadline) retires that thread with its cause logged, and reporting answers 503.
A later request starts one replacement and is itself refused as restarting; the
player's retry reaches the new thread. The replacement starts only after the old
thread has exited, because the store holds its database under an exclusive
SQLite lock until its thread is gone. At most three replacement threads start
in any rolling hour. Each is logged as `Replacing the debug report worker` and
counted when its thread starts. The logged number excludes starts that have
left the window while a handover waited. A late handover cannot fit a fourth
start into the hour. A spent budget is logged once with the time of the next possible attempt, and
reporting stays closed until then or until the service restarts. If the old
thread has not exited ten seconds after its replacement was requested, the
server logs that reporting stays closed until it does, `/health` reports the
worker as not stopped, and refusals stop promising a restart. A thread stuck
in a native SQLite call keeps reporting closed until it exits. If that call
never returns, only a process restart can recover reporting. When it does exit,
the server logs the late exit, starts and counts its waiting replacement, with
no further request needed. Queued reports resume delivery once a
replacement runs. If shutdown cannot stop the worker within two seconds, the
server logs that it may hold process exit.

Do not open the live report database with another SQLite client. The exclusive
lock refuses it, and an open `sqlite3` session also makes a pending replacement
fail with `database is locked`, which spends a replacement attempt. A copy of
the live file can tear mid-checkpoint, and the lock blocks SQLite's backup API.
Do not restore a Railway volume backup to inspect reports: a restore mounts
onto the production service and rolls back `world.sqlite` on the same volume.
The ways to reach the report database safely are to stop the service, or to
deploy `GEOROIDS_DEBUG_REPORTS_ENABLED=0` so the worker never opens the store.
The Railway CLI is not available, and the dashboard's Console tab works through
a running instance, so only the second leaves a way to copy the file. Deploy
that variable change from the staged-changes banner only when it is the only
staged change; a Redeploy does not apply staged changes. In the new
deployment's Console, confirm `echo "$GEOROIDS_DEBUG_REPORTS_ENABLED"` prints
`0`, then download the file from the Console's file browser, together with its
`-wal` file when one is present, because a stop that was not clean leaves
committed reports there. This download procedure has not been verified.
Restoring, stopping and
redeploying remain human-owned production steps; see
[persistent world operations](persistent-world.md#railway-deployment-and-recovery).

The report database has a 128 MiB main-file limit, a 16 MiB WAL safety limit,
and a 100 MiB or 200-report pending limit. New acceptance reserves at least
256 MiB free space for the world database. Full or unavailable storage rejects
new reports explicitly. Delivered payloads are reclaimed; minimal duplicate
and receipt records persist. Pending reports are never evicted.

`GET /health` includes aggregate `debugReports` counts, the oldest pending
timestamp and a safe delivery error. `pending` and `blocked` are null when the
depth is unknown rather than zero: before the worker's first report on a fresh
process, after a storage fault, and after a worker failure, which discards the
last measured depth because it can no longer be trusted. For those two counts,
null means unmeasured rather than drained, and only a number says the queue was
counted. `oldestPendingAt` is different: it is null when no undelivered report
is queued, which is the healthy steady state, and also null whenever the counts
are null, so it cannot be read as a depth signal on its own. Read the two counts
first, and the delivery error beside them when it is set. Reporting failure does not make gameplay
unhealthy. A missing Todoist credential is not a blocked report: new reports
are stored as `pending` and become `delivered` once every stdout line has been
written. A stdout write failure stays `pending` and retries with backoff and
jitter. `blocked` remains only for a stored bundle that fails its own integrity
check, which retries slowly until the row is repaired or emitted. Rows left
`blocked` by the old Todoist worker are emitted on the next successful pass and
then marked `delivered`. A caller can check only its own report state using the
receipt capability; there is no public report-content endpoint.

`GET /health` also exposes `debugReportPosts`, aggregate observation of exact
`POST /debug-reports` attempts, including rejected origins and invalid bodies.
Queries do not change the matched path; trailing-slash POSTs, receipt GETs and
preflight requests are excluded. Observation never changes a response or the
existing report quotas. It adds no disk writes, outbound requests or per-request
logs. Gameplay and player controls are unchanged, so no Wiki update is needed.

Counters reset on process restart; `startedAt` is epoch milliseconds. `requests`
counts starts; `outcomes` counts completed responses or aborted connections, so
in-flight requests explain any difference. `accepted` means HTTP 202, including
idempotent retries, not new stored reports or a finished stdout delivery.
`rateLimited` means an existing HTTP 429 response; the observer enforces nothing.

`ipMinuteBursts` counts source-IP/minute pairs across UTC-aligned fixed 60-second
windows since startup, including the active window. Each pair moves between
count bands as requests arrive. `peakRequestsPerIpMinute` records the maximum;
`requestsAboveSixtyPerIpMinute` counts tracked attempts after the sixtieth in a
window. Sixty is an observation marker, not an approved enforcement threshold.
Addresses never appear in the health response. Identity follows the report
handler: Railway uses its validated `X-Real-IP`; local requests use the socket
address and ignore forwarded headers. Existing ingress-trust limitations still
apply. `unattributedRequests` counts attempts without a valid identity.

At most 2,048 distinct addresses are tracked per minute. Additional addresses
contribute to request/outcome totals and `capacityExcludedRequests`, but not the
burst distribution. Existing tracked addresses continue counting. Any excluded
or unattributed attempts make burst measurements incomplete, not zero. Save
health snapshots with their `releaseId`, `startedAt` and capture time across a
representative traffic period; restarts lose unsaved observation history.
Counters are local to one process, not a distributed or per-Vercel-region limit.
Review shared-IP traffic and existing rejections before any enforcement proposal.

For release acceptance, submit one explicitly identified test report through
`/debug`. In Railway logs, select lines whose JSON `kind` is
`georoids-debug-report` and whose `reportId` is that submission. Reassemble
the bundle as [the log schema](#debug-report-log-schema) describes, and require
the UTF-8 byte length and SHA-256 to match `totalBytes` and `sha256`. The
player receipt should read `delivered`. The Todoist task appears after the
daily routine files it into **Unverified client reports**; filing is not part
of the server release. This live test is separate from the local scenario and
the normal production sanity check. Follow
[diagnostic review](diagnostics.md#review-reports-as-an-agent) for real reports.
Agents do not configure production credentials or deploy infrastructure.

### Debug report log schema

Each stdout record is one JSON object, one line, with a trailing newline. The
line, newline included, is at most 8192 bytes, the same cap as other structured
server logs (`LOG_LINE_MAX_BYTES`). `chunk` is standard base64 (with padding)
of a UTF-8 byte slice of the serialized bundle. Base64 needs no extra JSON
escaping, so a line is not truncated by a quote or newline inside the bundle.

| Field        | Meaning                                                                          |
| ------------ | -------------------------------------------------------------------------------- |
| `kind`       | Always `georoids-debug-report`.                                                  |
| `reportId`   | The submission id.                                                               |
| `partIndex`  | 1-based index of this slice.                                                     |
| `partCount`  | How many slices the bundle was split into.                                       |
| `totalBytes` | UTF-8 byte length of the full bundle.                                            |
| `sha256`     | Lowercase hex SHA-256 of those bytes.                                            |
| `receivedAt` | ISO-8601 UTC time the server stored the report.                                  |
| `releaseId`  | Server release that accepted the report (`dev` off Railway).                     |
| `excerpt`    | Task title: receipt token removed, whitespace collapsed, at most 100 characters. |
| `chunk`      | Base64 of this slice. Empty only when the bundle itself is empty.                |

Every part of one emission shares `reportId`, `partCount`, `totalBytes`,
`sha256`, `receivedAt`, `releaseId`, and `excerpt`. A crash after a partial
write leaves a prefix; the next process start emits the full set again and
only then marks the row `delivered`. The routine treats that as one report.

Reassembly, in order:

1. Keep lines with `kind` `georoids-debug-report`.
2. Group by `reportId`. Ignore an incomplete group until `partIndex` 1 through
   `partCount` are all present with no duplicates.
3. Require the shared header fields above to agree across the group.
4. Decode each `chunk` as base64 and concatenate in `partIndex` order.
5. Require the byte length to equal `totalBytes` and the SHA-256 to equal
   `sha256`. If two complete groups for one id disagree, file nothing for that
   id.
6. UTF-8 decode and `JSON.parse`. File one Todoist task per `reportId`.

The bundle is the JSON object the server hashed. Current reports use this shape:

```json
{
  "version": 1,
  "id": "<submission uuid>",
  "submittedAt": "<ISO-8601>",
  "receivedAt": "<ISO-8601>",
  "releaseId": "<40-hex sha or dev>",
  "excerpt": "<at most 100 characters>",
  "description": "<player text; the receipt token is replaced with *>",
  "diagnostics": { "state": {}, "recentLogs": [] },
  "serverHealth": {}
}
```

`description` is untrusted free text. `diagnostics` is the redacted snapshot.
A row stored before this schema still emits its original payload; the log
header carries `excerpt` and `releaseId` beside that older bundle. The daily
routine files the task only after the hash check. Use `excerpt` as the task
title, prefixed with the report id, and put `description`, `receivedAt`,
`releaseId`, `totalBytes`, and `sha256` in the task body. The destination is
**Unverified client reports** in `jsolly/georoids`. Historical Todoist tasks
that were filed by the old server still use
`scripts/read-debug-report.ts`.

## Commands

`Browser sanity` is an optional hosted look at the WebGL2 renderer in real
Chromium; it opens the game on its default WebGL2 renderer and fails unless
WebGL2 draws. Dispatch it from main with a full commit SHA when a renderer change
needs one ([Hosted browser sanity](../tests/AGENTS.md#hosted-browser-sanity)).
The workflow starts only an ephemeral local world; it does not deploy a preview
or operate on production data.

Use `npm run dev` for live rebuilding.

```shell
# Dev (Astro on :5173 + ws server on :3001 via concurrently)
npm run dev                # ./scripts/dev-server.sh
npm run dev:check          # status of dev servers
npm run dev:kill           # stop only this checkout's owned dev session

# Build / typecheck / lint
npm run build              # strict tsc + Astro build (compiles the Wiki) + built route/release/asset checks
npm run check:ts           # strict client/server/shared TypeScript
npm run check:frontend     # Astro and Svelte diagnostics; warnings fail
npm run check:format       # pinned Prettier checks Astro/Svelte formats
npm run check:lint         # Biome with config/quality/biome.settings.jsonc
npm run check:knip         # fail on unused files/exports/dependencies and config hints
npm run check:ts-prune     # fail on unconsumed TypeScript exports
npm run check:determinism  # fail on hidden randomness, wall-clock reads or timers in game rules
npm run check:md           # markdownlint-cli2
npm run check:yaml         # yamllint --strict
npm run check:actions      # actionlint + ShellCheck
npm run check:fix          # Biome write with config/quality/biome.settings.jsonc
npm run fix                # biome write + prettier write + tsc + benchmark tsc
npm run check:changed      # static checks before publication
npm run gate               # Checkov, then CI's static, Actions and scenario lanes locally; see docs/ci-and-local-review.md

# Scenario tests (see tests/AGENTS.md)
npm test                   # both suites; run npm run build && npm run browser:install first
npm run test:server        # the socket scenarios alone, no build needed

# Diagnostics / performance
npm run --silent logs -- --player <id>   # merged client/server timeline
npm run benchmark          # see benchmarks/README.md

```

Testing instructions, scenario-test commands and basic manual
browser sanity policy live in [tests/AGENTS.md](../tests/AGENTS.md).

## Architecture

### Two processes, one game

- **Client** (`src/`, served and built by Astro with Vite): rendering, input, prediction, HUD. Static game and debug routes share `src/components/GameDocument.astro` → `src/components/game/GameShell.svelte` → `src/runtime/gameRuntime.ts`, which composes an injected `EventLoop` and bootstraps `GameController` (singleton) which wires `GameStateManager`, `PlayerManager`, `InputManager`, `ConnectionManager`, `CollisionManager`.
- **Server** (`server.ts` → `server/`): authoritative game loop. `GameEngine` owns world state via `EntityManager`, `AsteroidManager`, deterministic `RNGService`. `AsteroidField` owns regional admission, fixture decoration and the field's status read; callers reach it and `AsteroidManager` as the engine's `asteroidField` and `asteroidManager` fields. A joining pilot's sectors are admitted once, when its arrival places the actor and reports it to the pause (`WorldPause.arrived`), which runs `ensureAmbientWorld`; `TownArrivals` then moves a ship on the town ring, and every respawn, to the nearest place there clear of ships, their courses and awake rocks. `GameStateBroadcaster` queries `asteroidManager.spatialIndex()`. Callers read loot through the engine's `lootManager` field and campaign activation through its `cooperative` field (`MessageHandler`'s join gate reads `cooperative.activated`); the join reply imports the terrain seed from `shared/terrainField`. `WorldDiscovery` reveals shared ground and records valuable loot in newly explored cells for abilities, probes and cooperative restoration. `ShipAbilityManager` owns the ability commands (E, utility selection and armed-boost release) and applies surveys; it reaches `ToolFlightManager.canTarget` through a typed deferred port because tool flights are constructed after it; `SurveyProbeManager` prunes attached hosts and emits recurring surveys before world movement. `ToolFlightManager` captures pre-motion target poses and resolves tool contact after world movement. `SatellitePickupField` advances human-owned hardware, equips a spare automatically and resolves automatic collection. `SatellitePickupManager` owns the pickup rows; callers read them through the engine's `satellitePickupManager` field, and tests, benchmarks and Wiki media park or copy one row with `scripts/harness/satellitePickups.ts`. `LaserCombat` owns loot detonation (consumes the drop and pushes small rocks); `SatellitePickupField` credits the satellite cargo bonus and drops what the hold cannot take. `CooperativeSupplyRestoration` owns the supply withdrawal command and shipment issuance, and `CrewRescueManager` owns the rescue crew commands (release, give up, revive); `MessageHandler` dispatches each owned `crewAction` directly to one of them. `ShipDamage` owns the single ship-death path (charge cancel, navigation and draft reset, wreck marker, armed-boost release, motion invalidation, satellite release, cargo discard, respawn and pilot capture); `CrewRescueManager` finalizes bleed-out and Give Up through it by a deferred port because it is constructed first; both release an armed boost through `ShipAbilityManager`, which is constructed before them. `PilotSessionLifecycle` owns the pilot join, registration and resume, the socket close that decides resume grace versus removal, the map/tool-picker overlay hold, and departure cleanup (rescue cooldown, transit arrival, final pilot capture, motion session, armed coupling and satellites); `GameEngine.removePlayer` runs it while the actor is still registered, then drops the registry entry and asks the pause to pause an empty world (`WorldPause.pauseIfEmpty`), so the last departure's checkpoint carries that capture. Every arrival runs as one unit inside `GameEngine.arrive`: `MessageHandler`'s plain join (`PilotSessionLifecycle.join`), a saved-pilot resume, and the sessionless `GameEngine.addPlayer` that tests and tools use. It refuses an in-frame arrival (`WorldPause.admitArrival`) before anything changes. A resume first vacates its pilot's expired-grace actor, if one is still registered, through the same removal without that pause check, so a solo pilot's rejoin neither pauses nor resumes the world. The arrival then places the actor (`WorldPause.arrived`), opens the motion session, and saves the credential's ledger row (`PilotLedger.recordRegistration`) as its last step; a saved downing is restored on the hull in memory only (`CrewRescueManager.restoreDowned`). If any step throws or the motion session is refused, one undo drops whatever the arrival registered under the id it claimed, without capturing it (`PilotSessionLifecycle.abandon`), and pauses the world if that emptied it, and a thrown error propagates unchanged; nothing of the attempt is saved and the key still names the pilot, though a rejoin's vacated expired-grace actor has already written its final capture, as any departure does. `MessageHandler` resumes the pilot a guest key names (`PilotSessionLifecycle.resume`, which reads the live sessions and `PilotLedger`'s digest index once, at one instant) and, when the resume answers `unmatched`, makes a new pilot under that key with a server-made id (`newPilotId`). A new pilot's ledger row stays in memory, unwritten, until it has progress: holdings (`pilotHasProgress` in `shared/pilotProgress.ts`), or a saved world record that names it, which saves it on the event that writes its id (`PilotLedger.retain`, called by survey, boost coupling, probe launch, mining-history, downing, hive-contributor and civic-build code). One that departs without progress stays in memory under its key and holder for `PILOT_HOLDER_MEMORY_MS`, then `PilotSessionLifecycle.forgetLapsed`, a frame step, forgets it (`PilotLedger.forgetUnsaved`); rows loaded from disk are never forgotten or pruned ([pilot identity](persistent-world.md#pilot-identity)). A refused resume reports a typed reason (`shared-types.ts`) as `resumeRefused`, which the client reads with `shared/pilotResume.ts` and answers by keeping its key: on `capacity`, `conflict` or `restarting` an automatic reconnect keeps backing off and a join from the menu ends so the next Enter Universe retries; on `elsewhere` it stops and offers Play here. `unmatched` stays inside the server. `PilotSessionLifecycle.resume` finds the key's pilot before judging the socket, so a key naming a pilot on a socket already carrying another one, a held pilot's included, is `conflict`; then the claim (`refuseClaim`: a player join always takes the pilot and closes the old socket with 4001, an automatic join only from the holding page, a pilot no page holds, or one whose holder left `PILOT_HOLDER_MEMORY_MS` ago, and an older client's unless a current page holds it, connected or gone within that window; an older holder never blocks one, connected or not, since an older client mints a new id each join) before the held-pilot refusal runs, and it refuses a saved resume as `capacity` before the arrival runs when the motion session table has no room (`PlayerMotionService.hasRoomFor`, which counts a session the pilot's own expired-grace actor holds as room); `register`'s refusal inside the arrival stays the backstop. An undo that itself throws is logged once and latched, so the next frame stops the server. A live resume, and a saved resume only after it has committed, settle a downing whose deadline passed while the pilot was away (`PilotSessionLifecycle.settleExpiredDowning`, `CrewRescueManager.finishIfExpired`), outside the undo; a settlement that throws has half-applied a real death, so it is latched the same way and rethrown; so is a bleed-out settled in the frame or a Give Up (`CrewRescueManager.settle`), whose restore point is taken just before it. All of these go through `PilotSessionLifecycle.withhold`, which latches (`WorldPause.latch`) and puts the pilot's saved row (token digest included, through `PilotLedger.withhold`) and its downing (`CooperativeCampaign.holdDowned`) back to the restore point taken before the arrival placed anything, or before the resume or settlement, and holds them there. The first hold on a pilot wins, so the latch, the row and the downing all come from the same failure. Captures and score awards skip that pilot (an award adds nothing to the settlement either), the campaign ignores later writes to its downing, a join or resume for it is refused before its arrival with `held_pilot_arrival_refused` logged at error level (a resume as the retryable `restarting` refusal, which `MessageHandler` sends as `resumeRefused` so the browser keeps its key; a new pilot's join as an error), and every later flush, the crash path's `WorldCheckpointer.shutdown` included, writes the restored row instead of the half-made or half-settled actor and logs `world_flush_withheld_pilots` at error level. So the key still resumes the pilot after the restart. `BotFleet` spills an AI ship's hold as loose points before it asks for that removal, including when the pause clears the fleet ahead of its checkpoint. `SpiderPopulationBudget` allocates shared terrain and belt capacity while reserving swarm slots; its five refresh sites stay around the original producers. `SpiderField` owns terrain and crawler frame inputs, local resource lookup, nest rewards and queued bites, plus the spider snapshot (terrain spiders, then belt crawlers) and the clear that drops both kinds and the queued bites; callers reach it and `TerrainSpiderManager` as the engine's `spiderField` and `spiderManager` fields. Combat drains those intents and checks each against live body and host state before applying damage. `WorldHazards` checks campaign activation, requests the shared population refresh and reads live actors before applying meteor damage. `GameEngine` declares its frame as ordered step lists: always steps (rescue, hazards) run after the failed-commit check and the tick, one pause check follows, then the active steps run in order. `WorldCheckpointer` owns world capture and submission: it reconciles the belt, captures pilots, builds the economy and world rows, hands one batch to `WorldPersistence`, and latches a failed commit so the next frame throws, paused or not. Its submitted marks mean handed to the writer, not durable. It also owns the coalesced flush, the idle wait and the shutdown flush; the engine keeps the once-a-second cadence. `WorldPause` owns whether the world is paused: when the last human leaves it runs the engine's declared pause steps in order (fleet spill, shots, feedback, spider suspension, pending bites, full flush, checkpoint), ignoring the nested AI-ship removals they cause, and marks the world paused only once every step has succeeded. A removal inside a frame only requests the pause: the frame finishes unpaused and the pause runs after its last step, so that checkpoint holds the whole frame and replaces that frame's cadence checkpoint. A frame that throws after requesting the pause latches it as a failed pause, so the pause does not write it; the crash path's shutdown flush still saves memory as that frame left it. A pause step that throws leaves the world unpaused and latches the failure too; either latch makes the next frame throw before its clock advances, which stops the server. Arrivals and departures are separate calls: `arrived` (a join or rejoin, always between frames; `GameEngine.arrive` calls `admitArrival` first, so an arrival inside a frame throws before anything is registered) resumes a paused world and re-ensures the ambient world, while `pauseIfEmpty` (every removal, and server startup) only ever pauses, so a departure inside a frame while pilots remain (a stale drop, a grace expiry, or the AI fleet retiring) admits no sectors there. The world starts unpaused, so startup with nobody connected runs the pause steps once. `readSavedWorld` (`server/world/`) reads the saved world exactly once at startup and wipes a world saved under another `WORLD.generation`; the engine constructor restores each owner from its result. The engine clears its world in one place, `prepareDiagnosticWorld`: the benchmark arrangement, which clears the ambient entities and resets the town and settlement but not the pilot ledger, regional field or pause. `HiveEncounters` selects the live human view, refreshes nearby hives at its original cadence and requests the shared budget before births. `RolyPolyManager` reads the live actor view and each hull radius at its frame slot, then owns wildlife admission, habitats and motion. `WebSocketCore` (`server/communication/`) routes messages through `MessageHandler`. `SnapshotProjection` builds the snapshot rows every recipient shares (the entity allow-list, campaign, map assets, pickups and spiders) and answers the local loot and atlas reads; its `wholeWorld()` adds every awake asteroid and all loot, so it is O(world) and serves only benchmarks and Wiki media. `GameStateBroadcaster` periodically pushes state: it filters those rows per recipient by interest and privacy and owns transport, baselines and flow control. `SnapshotLink` judges from a pilot's acknowledgments whether their link is full, so whether the next snapshot would only queue.
- **Two WebSocket paths on the same server**: `/ws` for gameplay, `/logs` for forwarded client logs (`ClientLogger` writes them to `logs/client.log`). HTTP routes on the same port: `/health`, `/status` (HTML or JSON depending on Accept/UA), `/debug-reports` and capability-protected report status, `/test-server-log` (development/test only).

The Svelte shell owns the start screen, preferences, phone tool picker, store, furnace travel, map controls, touch actions, field hints, network banners and diagnostics, including their responsive dialogs. It imports the browser-only runtime after mounting; initialization failure offers Retry and never queues Enter Universe. The command port delegates to gameplay operations, while frozen presentation values update at most ten times per second and semantic transitions publish immediately. Canvas dimensions and pixels remain engine-owned; a separate geometry callback places shell controls. TypeScript painters receive explicit canvas elements from Svelte; the shell owns DOM state and styles. Map and touch adapters own their scoped gestures, while bounded presentation snapshots carry only visible controls and diagnostic values. Teardown retires the runtime, subscriptions, listeners, timers, painters, and owned connections. No legacy migration hosts remain. Renderer unit suites share only a canvas and safe-area probe; DOM scenarios mount the real Svelte components.

Astro's Vite development server proxies `/ws`, `/logs` and `/debug-reports` to the owned local game-server port, normally `3001`, so the client connects through the Astro origin. The Wiki route is a separate Svelte-enhanced static manual and does not initialize the game; see [Wiki maintenance](wiki-maintenance.md).

Gameplay requires snapshot v4 and asteroid interactions. The client adds
`snapshotVersion=4` and `asteroidInteractions=1` to the WebSocket URL and sends both capabilities at join.
Unsupported clients receive HTTP 426 or an explicit join error; there are no
protocol opt-out flags or older-version bridge. Client and server deploy independently;
joining can be unavailable until both hosts publish matching versions. A browser
keeps one pilot through one private guest key that never rotates; see
[pilot identity](persistent-world.md#pilot-identity) and
[snapshot deployment](protocol/snapshot-v4.md#deployment).

### Server-authoritative model

Asteroids live on the server; clients render snapshots. Clients still simulate their local ship for responsiveness. `GameController` sends one pose from inside each simulation step, so a page that paints late sends every pose it flew and none it did not (`tests/game/flight.test.ts`); a page that is not simulating repeats its pose every ten seconds to keep its ship. `network/services/ConnectionManager.ts` owns outbound commands and inbound state. Shared message/payload types live in `shared-types.ts` (top level, imported by both client and server).

The server reads time for its rules from one clock, `GameEngine.getServerTime()` (a
`ServerClock` in `server/core/ServerClock.ts`): join throttles, reconnect grace, laser
lifetimes, belt recovery, motion credit, loop-stall health and message timestamps all read it.
On the realtime loop that clock is the wall time at startup plus monotonic elapsed time, so a
message's `timestamp`, a `pong` and a log stamp agree with the snapshots but do not follow a
wall-clock step the host takes while the process runs. Short-lived ids that are never saved
(`laser-N`, `probe-N`, `pickup-N`, `collection-N`) count from 1 again in each process.
`createServerInstance` runs on one of two loops. `loop: 'realtime'`, the production default,
drives the 60 Hz game loop and the 30 Hz broadcast with timers against the real clock.
`loop: 'manual'` starts neither timer (nor the connection-admission housekeeping timer) and
gives the engine a `SteppedServerClock`, optionally passed as `clock` so time runs on across
a restart: the world moves only through the returned `step(frames)`, which lets one game tick
of server time pass per frame, runs that frame (its once-a-second save included) and sends the
30 Hz broadcast after every second frame. Connection admission reads the same stepped clock on
that loop, so its per-address windows also span frames. The server scenarios run on it through
`testWorld({ seed, scene })` in `tests/server/server.helpers.ts`, and the browser scenarios'
world steps with the page's held clock
([tests/AGENTS.md](../tests/AGENTS.md#deterministic-scenarios-only)). On that loop the
broadcaster ages snapshot acknowledgements on the stepped clock too, so whether a pilot who has
not acknowledged is skipped or closed depends on frames stepped, never on how long stepping took;
and shutdown waits for its sockets, the world writer and the client log without a deadline,
leaving the test runner's hook timeout to bound a hang. Production keeps its realtime bounds (two
seconds for the transports, 1.5 for the writer to drain, 3.5 for it to close). The manual loop
also starts no world-writer stall watchdog and gives debug-report requests no deadline, and its
inbound message budget counts on the stepped clock (off on test servers anyway). A save on that
loop never waits on the disk's own timing: a once-a-second save that finds the writer still
committing throws instead of deferring to whenever the commit finishes, so the stepping side
(`TestWorld.step`) awaits `checkpointer.whenIdle()` around every frame and a file-backed world
saves on the same frames on every run.

Nothing else in the rules is hidden either. A world's random draws come from its seeded
`RNGService` (`createServerInstance({ seed })`; the manual loop throws without an integer seed,
and a saved world keeps the seed it was made with). The entities it makes are named by counters, never UUIDs:
rocks, saved point loot, bots and pilots by the world's `WorldIds` (`server/core/WorldIds.ts`:
`rock-17`, `points-4`, `bot-2`, `pilot-3`), whose counters ride in the economy row so a restart
continues them and never gives a saved name twice, and short-lived entities by their manager
(`laser-N`, `probe-N`, `pickup-N`, `collection-N`, `loot-N`, `spider-N`), which start again with
the process because a reconnecting client resets its snapshot session. Guest keys and page
sessions are the only random ids, and the browser makes them. The determinism check's rule set is
frozen (John, 2026-12-16): deliberate evasion of a static check is out of scope for review, and the
same-seed replay scenarios guard behavior; close a real gap with a scenario, not a new rule. `npm run check:determinism`
(`scripts/check-determinism.ts`) fails when `server/core`, `server/world`, `server/services`,
`server/communication`, `shared/` or `server/createServer.ts` (which owns the manual loop) reach `Math.random`, `Date.now`, `new Date`, `Date()`,
`performance.now` or `performance.timeOrigin`, `process.hrtime`, a value that differs between
processes or machines (`process.pid`, `os.hostname` and their kin), `randomUUID` or another
`crypto` random source, or a timer (`setTimeout`, `setInterval`, `setImmediate`), except the
counted uses on its allow-list: the realtime loop and clock themselves, the disk writer and
shutdown bounds, private resume keys, and reads that only feed metrics and logs. Each allowance
names the declaration its uses sit in (`GameEngine.advanceOneFrame`, `createServerInstance.admissionTime`),
so a metric's read moved into a rule, or a new read beside an allowed one, fails even when the
file's count is unchanged. It asks the
TypeScript checker what each call and property read resolves to, so an alias, a destructured
name, a bracket read or a `.js` file is caught like the plain spelling. It reads only those files,
so a value they import from any other module must be on its import allow-list (the logger,
metrics, `SERVER_RELEASE_ID`, the environment's configuration, debug reports and the HTTP routes
`createServer.ts` mounts); a helper elsewhere that read the clock would otherwise launder it into
a rule, and an import it cannot resolve is reported too. Casting `Math`, `Date`, `performance`, `crypto` or `globalThis`, or handing one to an
`any` or `unknown` value, fails too, since the checker then cannot see which member is read. The
check runs itself on an in-memory fixture that launders `Date.now` through an outside helper,
imports a module that does not exist, hides `Date` and `Math` behind casts and reads the process
id, and fails if any of those goes unreported.

`shared/` holds the gameplay rules both sides must agree on (ship flight, combat, asteroid materials/reflection, furnaces, economy, exploration, world interest radii in `shared/world.ts`). Client prediction and the server simulation import the same module, so change a rule there once rather than mirroring it in `src/` and `server/`.

The injected slice covers EventLoop lifecycle, PlayerManager's
network port, and each Ship's combat capability. GameController creates the
production PlayerManager with ConnectionManager's capabilities;
authoritative snapshot creation passes that same connection's capability through
the factory to Player and Ship. Later singleton access cannot rebind an instance.
Other UI, world, rendering, telemetry, audio and network singleton entrypoints remain;
the tested independent graphs do not represent two complete games or sockets.

### Key client modules

- `src/core/gameController.ts` — top-level lifecycle (`newGame`, `startGame`, `setupNetworkDisconnectionHandler`).
- `src/core/eventLoop.ts` — injected render/update loop with owned RAF and visibility/start listeners; `dispose()` cancels its work and removes those listeners. `src/runtime/gameRuntime.ts` owns browser startup and the production HUD callback.
- `src/entities/{player,ship,roid,laser,satellite,satellitePickup,loot}/` — entity classes and their managers/renderers. Ship motion and combat live in `Ship.ts` and its ship helpers.
- `src/physics/CollisionManager.ts` — client collision system; boundary checks live in `shared/boundary.ts`.
- `src/network/services/ConnectionManager.ts` — WS lifecycle, reconnection, message dispatch. A reopened socket re-joins on its own; `networkReconnected` fires, and the run's attempt count resets, only once that resumed join completes (`joined` and the pilot's first world), and a run of reconnects that runs out settles a pending menu join (`joinAndWaitForWorld`) as failed. Every join presents the browser's guest key and this page's session id; a player join (`joinAndWaitForWorld`) also sends `takeover`. `resumeRefused`, and an older server's `sessionExpired`, count only as answers to a join pending on the current socket (`unansweredJoin`); a stray one is logged and ignored. A stalled reconnect attempt (opened, no completed join within `JOIN_COMPLETION_TIMEOUT_MS`) retires its socket and the backoff continues; an exhausted run ends the transport, so the next connect is a first connection, and keeps the key and last refusal. Close code 4001 or an `elsewhere` refusal ends the run with the Play here banner and no reconnect.

- `src/rendering/{canvas,boundaryRenderer,hud/}` — canvas + HUD; `GameController.renderGame` calls `canvasManager.drawGame`.
- `src/rendering/scene/` — the lit world both renderers draw. `sceneBuilder.ts` fills one `SceneFrame` a frame; `spiderScene.ts` and `rolyPolyScene.ts` add the nest guards and roly-polys, whose models `meshes.ts` and `rolyPolyMesh.ts` build once.
- `src/rendering/stage/` — the title's 3D stage and launch; `src/rendering/hangar/` — the hangar and the hero models both draw (`hangar/hero/`). Each has a WebGL2 and a Canvas 2D backend.
- `src/input/{keybindings,mouse,touchControls,controlSources}.ts` — input sources; `reconcilePlayerInput` applies controls to the local ship.
- `shared/constants/gameplay.ts` — gameplay tuning both sides enforce (`GAME`, `SHIP`, `LASER`, `ROID`, deposits, pickups, snapshot colours).
- `src/constants/index.ts` — client presentation tuning (`VISUAL`, `PALETTE`, `TOUCH`, `AUDIO`) and `LOGGING`.

### Debug & logging

For client diagnostics, visit `/debug`; add `?log-level=debug` for verbose client
logs, or `?log-level=info` or `?log-level=warn` to select a quieter threshold.
The normal `/` page uses Info and never remembers debug mode.

Client logs forward over `/logs` to the server; both ends append to:

- `logs/client.log` — client-side (forwarded over WS)
- `logs/server.log` — server-side

Logs are structured JSONL. Use `npm run --silent logs -- --player <id>` to merge a player's client/server timeline. Browser warnings, errors and correlated lifecycle `STATE` records also reach Railway's searchable logs. See [docs/diagnostics.md](diagnostics.md) for correlation, filtering, loss counters and profiling the actual game loop.

## Local development

- **Test isolation:** each scenario file runs its own game server in a forked worker, at most four files at once ([tests/AGENTS.md](../tests/AGENTS.md)).
- **Manual measurement queue:** browser benchmark runner modes and direct frame measurements use one heavyweight FIFO slot in the common Git directory. Queue waits are visible and cancellable and precede execution deadlines. Failed ownership inspection preserves evidence; never delete a live allocator's lock.
- **Ports:** manual benchmark harnesses select distinct Astro client, server and proxy ports and support diagnostic `GEOROIDS_TEST_VITE_PORT`, `GEOROIDS_TEST_SERVER_PORT` and `GEOROIDS_TEST_PROXY_PORT` overrides. Their startup checks listener ownership and refuses occupied ports. Interactive development retains its defaults.
- **Node:** `package.json` requires `^26.0.0` (jsdom accepts Node 26 from 26.0.0); `.nvmrc` is `26.14.0`, the exact Node Railway installs and runs. Local setup and the gate accept any Node 26.
- **TypeScript:** code checks and server release classification use `scripts/typescript-cli.mjs` to select the TypeScript 7 native CLI. Astro, Svelte and unused-export tooling import the supported TypeScript 6 API through the `typescript` compatibility alias. Use the package scripts: both compiler packages expose `tsc`, so `node_modules/.bin/tsc` does not identify which compiler runs.
- **Environment:** `npm run dev` copies `config/app/.env.example` to `.env.local` when missing; the server loads it with `--env-file=.env.local`. A missing or unreadable example fails startup.
- **Canvas backend:** Only Wiki media uses the native `canvas` package; it needs Cairo, Pango, libjpeg, libgif and librsvg dev headers only when npm finds no prebuilt binary and builds it from source. Linux setup installs those headers with APT, or, without root or noninteractive sudo whose policy permits its exact APT command lines, stops before any package or tool step and names them, with the reason sudo refused each command line ([development](development.md)).
- **Playwright browsers:** `npm run browser:install` installs the Chromium the `e2e` scenario suite drives, and no system packages: GitHub's runner image and a desktop already have the libraries it loads. On a bare Linux machine, where Playwright stops at launch and names the missing ones, run `npx --no-install playwright install-deps chromium` once; it also adds fonts, whose absence gives no error, only substitute glyphs. Manual benchmarks install the browser they need with `npx --no-install playwright install chromium`. Preserve owned media and measurement outputs; these tools remain outside the gate.
- **Wiki media:** node-canvas and Python with the pin in `scripts/wiki-media-requirements.txt` render demonstrations. Setup prepares that Python and prints its `export WIKI_MEDIA_PYTHON=…` line; browser binaries are unnecessary.

### Cloud sessions

Claude Code cloud containers start on an image Node and without dependencies. The repo's SessionStart hook runs `.cursor/install-app.sh --session-hook`. It runs setup, which adds one guarded line to the session environment that puts mise's shims first on PATH, so later commands, hooks included, run on the `mise.lock` Node. It then makes `.nvmrc`'s Node mise's global default outside a checkout, trusts repository copies under `/tmp`, and exports `PLAYWRIGHT_BROWSERS_PATH` for the pinned Chromium ([tests/AGENTS.md](../tests/AGENTS.md)). When a session is rooted above the repository (multi-repo sessions, or a repository added mid-session), that hook does not run. Bootstrap from the repository root:

```shell
bash .cursor/install-app.sh                  # native libraries, mise.lock tools, npm ci, .env, Chromium
export PATH="<mise shims>:$PATH"             # paste the export PATH line setup prints
export PLAYWRIGHT_BROWSERS_PATH=<cache>      # and the line after it, for the e2e scenarios
node --version                               # .nvmrc's exact version
npm run check:changed
```

Without the hook, start every later command, `git commit` and `git push` included, with that `export PATH` line (or use `mise exec --`), then call `npm` directly ([development](development.md)).
Earlier setups wrote `~/.local/share/georoids-toolchain/env.sh` and a pinned-tools record under the Git directory; nothing reads either now, and both can be deleted.

**No Chromium in a Claude Duet thread.** Its container has no browser, and its fixed network settings refuse Playwright's download host, GitHub's artifact storage and the live site. Setup then warns that the e2e scenarios cannot launch Chromium. Go straight to a hosted run instead of looking for another download:

- **Player scenarios:** CI's `scenario-tests` lane plays them on every pull request.
- **WebGL2 renderer:** push the branch, then dispatch `Browser sanity` from `main` with that exact commit ([hosted browser sanity](../tests/AGENTS.md#hosted-browser-sanity)). The check's own scripts always come from `main`, apart from the controls module.
- **Evidence:** read the job log with `gh api repos/jsolly/GeoRoids/actions/jobs/<job id>/logs`; it holds the receipt and errors. The retained screenshots and videos cannot be downloaded there, so report them as not viewed.
- **Live site:** open it with the session's browser tools, not the shell.

For a brief manual sanity check ([tests/AGENTS.md](../tests/AGENTS.md#basic-manual-browser-sanity-check)):

1. Start `npm run dev` in the background, from a shell that ran the `export PATH` line.
2. Wait for `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5173/` to return `200` and `curl http://127.0.0.1:3001/health` to answer.
3. Open the affected route with the session's browser controls and exercise the changed control or a brief join/steer/fire flow. Check console and page errors. For layout changes, inspect desktop and mobile widths and attach both screenshots; report the routes, interactions, errors and observed result.
4. Drive Chromium with the repository's Playwright; without the hook, run the `export PLAYWRIGHT_BROWSERS_PATH` line first. Wait for the game canvas rather than a fixed delay. Report missing browser access as unverified. Personal skills may help with the check but are not a bootstrap requirement.
5. Stop with `npm run dev:kill`.

### Local playground

`npm run dev` automatically enables `GEOROIDS_LOCAL_PLAYGROUND=1` in development.
Each server startup places all three tool pickups and all six satellite hulls
near Town Square and lights three first-band furnaces without replacing saved
player-built furnaces. New pilots start with 5,000 banked points, which is progress, so they are saved at once; saved pilots
restored after a restart keep at least that amount. A live reconnect preserves
its current balance. Pickups use the ordinary collection and expiry rules.

Set `GEOROIDS_LOCAL_PLAYGROUND=0` before `npm run dev` to use the normal world.
Production never enables the preset, and the scenario suites' in-memory worlds
retain their scenario-owned fixtures.

### Services

| Service                                    | Port | Health / URL                                                            |
| ------------------------------------------ | ---- | ----------------------------------------------------------------------- |
| Astro (client + `/ws` and `/logs` proxies) | 5173 | `curl -s -o /dev/null -w '%{http_code}' http://localhost:5173/` → `200` |
| Game server (HTTP + WS)                    | 3001 | `curl http://localhost:3001/health`                                     |

Browser identity uses `crypto.randomUUID()` and requires HTTPS or a localhost secure context.

Start both with `npm run dev` (`./scripts/dev-server.sh`) for interactive development. The command refuses to attach to occupied ports; inspect the owner or choose isolated ports for the interactive session. The launcher keeps `astro dev --config config/app/astro.ts --ignore-lock` in the foreground under its recorded process tree and owns both services, including content-triggered Astro restarts. Status: `npm run dev:check`. Stop: `npm run dev:kill`, which signals only the process tree recorded for this checkout. Scenario tests create their own loopback servers. Manual benchmark harnesses own separate configured service pairs and refuse occupied ports.

Development-session ownership reads the target PID's working directory directly
from procfs with `readlink` on Linux and with `lsof` elsewhere. An inspection error
refuses signaling or metadata replacement; it never switches to another backend.

**Background dev:** `nohup npm run dev > /tmp/geo-dev.log 2>&1 &` works; tail `/tmp/geo-dev.log` for startup errors.

### Hello-world sanity check

For basic manual browser sanity-check instructions, read [tests/AGENTS.md](../tests/AGENTS.md#basic-manual-browser-sanity-check).
