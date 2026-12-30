# Persistent world operations

GeoRoids has one cooperative world with a 60,000-unit radius. It survives empty sessions and server restarts until someone changes `WORLD.generation`. That change resets saved progress on the next server start so a new expedition can begin. A UTC month boundary does not.

## Active regions

The server generates deterministic ore deposits in 2,000-unit sectors. It activates sectors around connected pilots and pauses distant sectors. Each client receives asteroids inside its minimap radar plus a small margin (`WORLD.asteroidInterestRadius`), nearby loot and projectile rows, the shared crew roster, and exploration changes. Harvested deposits regrow out of sight (see below). Saved worlds store a generation number; a mismatch resets the database instead of loading stale progress. `WorldStore` reads only the world row's generation before it resets, so an earlier generation's rows that no longer validate cannot stop the boot, and it logs `Saved world generation does not match; reset world`. A world row it cannot read a generation from still refuses to start; no automated test guards that refusal now, because a corrupt file is fault injection. Generation 3 is the snapshot-v4 world ([protocol](protocol/snapshot-v4.md#deployment)); `tests/server/veterans-return-to-a-fresh-v4-world.test.ts` starts a real server on a version-3 world file and checks that a returning pilot finds a fresh world and keeps points earned there through the next restart.

The local radar spans 3,600 units. Its 125-unit survey cells are permanent shared discoveries. Town Square is the only hearth that starts lit, and its ground is on every world's chart from the start. Dark furnace foundations stay on the universe map, and on the local radar while they are inside it. Lit hearths appear on the local radar after the crew reveals them. Built furnaces keep the Scout's name and the public id of the pilot who paid. They survive death, reconnects, and server restarts; changing `WORLD.generation` clears them on the next start. Scouts pay for a furnace with their own score. Every delivery contributor receives the same size-scaled material reward. The Town Square store sells placeholder receipts for banked points, gated by shared settlement level. Scouts passively explore farther and can scan a larger area. Scanned cargo records its Scout contributors until consumption.

## Deposit fields and regrowth

`server/world/depositLayout.ts` owns the deterministic layout. A continuous
two-scale value-noise field (`fieldRichness`) sets how many deposit slots each
sector owns, from `DEPOSIT_FIELD.VOID_DEPOSITS` in quiet voids to
`DEPOSIT_FIELD.PEAK_DEPOSITS` in rich field cores, and rejection sampling
places each slot along that field so clumps cross sector edges. Rich cores hold
more stationary rocks. Size, drift speed, spin, and outline vary per slot, and every rock but a
mirror rock spins fast enough to show a new face within about five seconds;
small rocks drift and spin faster and a few streak near the server speed limit.
Every property is a pure function of seed, sector, and slot index. The launch
neighborhood caps richness at `DEPOSIT_FIELD.LAUNCH_RICHNESS` inside
`LAUNCH_CALM_INNER`, blends to full strength by `LAUNCH_CALM_OUTER`, and has no
fast drifters, so new pilots start in a busy but survivable field, and every
deposit's edge starts at least `LAUNCH_CLEARANCE` from the launch point, so Town
Square stands clear in a pilot's first view, and no nearby deposit is laid out
drifting towards it (collisions and pilots can still send one in). Generated
deposits skip the eastern belt's footprint so its rows keep clear lanes.

A slot regrows when its ID exists nowhere: not awake, not in any dormant
sector (an in-memory ID index answers this without scanning world history).
Each awake sector restores `DEPOSIT_FIELD.REGROWTH_FRACTION` of its missing
slots (at least one) per `DEPOSIT_FIELD.REGROWTH_INTERVAL_MS`, so a stripped
field refills with a half-life of a few minutes. A sector that wakes
catches up on the intervals it slept through for slots out of sight; slots a
pilot can already see wait for the ordinary rate. Nothing regrows within a square
of half-width `DEPOSIT_FIELD.REGROWTH_HIDDEN_DISTANCE` around a pilot or
probe, which covers everything a pilot is sent. A restart is not a refill: time
before the process started does not count, so saved sectors resume regrowing
from startup.
The regrown rock is the slot's original deposit: same ID, position, size, and
material. A world saved under an older layout keeps its surviving rocks and
fills missing slots the same way, so layout changes need no migration or reset.
Split fragments are not slots and never regrow. Tumbling break fragments
(`fragment-N` rows) are never saved at all: checkpoints skip them, a sector
going to sleep drops them, and loading a saved sector that holds one fails
([break fragments](asteroid-interactions.md#break-fragments)).

Checkpoints send an awake sector every second when its set of rock IDs
changed (mined, regrown, or carried across an edge). Other asteroid state in
an unchanged sector (drift, spin, chip damage) is written every
`WORLD.driftFlushCheckpoints` checkpoints, so a hard crash can rewind rocks a
few seconds along their paths or undo a few seconds of chipping, but never
loses or duplicates a rock.

`server/world/WorldStore.ts` uses SQLite with WAL and full synchronous transactions, and the game loop never waits on it. The whole saved world is read once at startup and kept in memory; after that the loop only hands write batches to `server/world/WorkerWorldPersistence.ts`, whose worker thread owns the single writable connection (`server/world/worldStoreWorker.ts`). The integration runners' `:memory:` world cannot cross threads, so `openWorldPersistence` commits it inline instead. The database stores world seed, start time, generation, the server release that last wrote the world row, shared exploration, named furnaces, visited sector contents, and pilots (public id, last nickname, banked score, cargo, purchase receipts, silk, salvaged equipment, optional catalog hull paint, guest key digest, optional recent flight, and release stamps). A recent flight includes last-seen time, kit, pose, mass, and health. A hull without a finite pose, velocity and angle and a positive mass is never saved: the row keeps the last good flight whole, last-seen time, pose, health and regen timing included (or no flight), the rest of the row is still saved, and the error is logged once per pilot until its hull is sound again; a credential commit with such a hull is refused, undoing its arrival, and a resume never restores one. Existing saved mass and health remain persisted. Pickups no longer change mass or hull stats; saved mass and cargo do not affect movement, and no saved-data migration is needed. Returning to a recent flight releases contour lock; there is no stored charge or recharge timer. Each pilot row records which client and server releases first saved its guest key's digest, which releases last wrote that score, and the server times of those writes. Live score writes also stamp the connected client. Server-only score writes (offline delivery credit) stamp the current server release and omit a client release so later migration can tell a browser was not present. Persistence is write-behind: once a second while the world is running, everything that changed since the last flush (moved or mined deposits, scores, credentials, exploration, and named furnaces) leaves the loop as one batch and is committed in one transaction, so a batch is never half-applied. Asteroid drift, spin, and chip damage within a sector whose rock set did not change are the exception and follow the slower drift cadence described above. The final player's departure and graceful shutdown flush at once and write every awake sector in full; a departure inside a simulation frame (a stale connection dropped by the stale sweep, or a closed socket whose reconnect grace expires in the motion step) pauses the world only after that frame's last step, so the flush also holds everything that frame changed (a departure that leaves other pilots online neither pauses nor flushes, and a solo pilot whose expired-grace actor is replaced by the same pilot's rejoin is not a departure at all); a frame that throws is not written by the pause, but the crash path's shutdown flush still saves memory as that frame left it, unless a commit failure is latched or the writer does not drain, and except for a pilot withheld after a join or resume failed past undoing (see [pilot identity](#pilot-identity)); shutdown waits for the last commit before the process exits, within a fixed budget inside Railway's ten-second SIGTERM window (1.5 s for an in-flight commit to finish, 3.5 s for the worker to commit and close). A writer that cannot keep that budget forfeits the final flush; the skipped flush is logged, and if the writer thread never releases the database (a thread inside a native SQLite call cannot be interrupted, and a normal exit would wait for it) the process ends itself with SIGKILL once the logs are flushed, so a hung disk can never hold a restart hostage. A hard crash therefore loses at most about the last second of play (plus up to `WORLD.driftFlushCheckpoints` seconds of that asteroid drift and chipping), including a terminal break, delivery, or loot pickup that had not been flushed yet; on restart the world resumes from the last committed batch and the clients rebase to it.

Furnace IDs retain their historical `street-<ring>-<slot>` addresses so existing saved sites and pipe routes stay intact. Builder names and public IDs remain construction attribution; they do not affect rewards.

Older world rows without `civicModules` load with only Town Square burning. A leftover `townCredit` value is ignored and dropped on the next world write. A leftover `builtFurnaces` key is ignored and dropped on the next world write. A leftover `scoreSeason` key is ignored and dropped on the next world write. An illegal set of named furnaces fails startup rather than silently dropping them. A present `builderId` must be a short public pilot id; omitting it leaves an older unnamed furnace valid. Pilots may store `hullColor` only when it is a catalog paint hex. A non-string value rejects the pilot row. An unknown string is ignored. Purchased paint stays with the pilot across restarts. Building a furnace spends that Scout's score and changes memory only; the existing worker checkpoint writes the world row. A spatial index bounds local intake, spider-safety, and guidance lookups instead of scanning every saved structure.

Hazard hits eject recoverable cargo before damaging hull health. Death discards any remaining carried points without an extra stash and schedules another respawn; banked points, shared discoveries, deposits, furnaces, and already owned hull paint remain. A UTC month boundary does not clear them. Changing `WORLD.generation` resets sectors, pilots, economy, paint, and banked points on the next start.

The full-screen universe map shows shared exploration and revealed landmarks across the world. Detailed asteroid geometry stays near each pilot. Furnaces and exploration survive restarts. Point drops persist in the economy checkpoint with their original expiry time. Other loot and satellite pickups remain transient session objects, so their map markers expire when those objects disappear or the server restarts.

Asteroid boost couplings are stored with their deposit. Ignited couplings retain their original owner and resume guidance to the nearest furnace after restart. Their sectors stay awake until delivery. Guidance pauses when the world has no players. Legacy saved finite burns had no owner ID; the storage loader cancels only that propulsion, preserving the deposit and its momentum. Before retiring this legacy normalizer, John must record a read-only production scan with zero owner-less burns and confirm that the oldest retained Railway volume backup postdates the scan. After retirement, restoring a backup older than that scan requires the prior server release that still normalizes owner-less burns; the current loader keeps accepting those backups. New snapshots require an owner ID for ignited cargo, so deploy the server and client together and refresh older clients. Armed couplings lose their owner when the live attachment ends and clear before the next motion step; disconnect and removal clear them immediately.

Local development writes `.data/world.sqlite` by default. This directory and its journals are ignored by Git. `GEOROIDS_WORLD_PATH` overrides the location. Tests never open it: server instances they create are in-memory unless given a `worldPath`.

## Entity names

The world names what it makes from counters, never UUIDs, so a world started from one seed with
the same inputs names the same entities on every run. Rocks, saved point loot, AI Workers and
pilots take the next number of their kind from `server/core/WorldIds.ts` (`rock-17`, `points-4`,
`bot-2`, `pilot-3`; an AI Worker's saved hold is `bot-cargo-bot-2`). Those counters are saved
in the economy row, in the same transaction as the sectors, point loot and pilots that carry the
names, so a restart continues each counter and never gives a saved name twice; the row is
rewritten only when a name was given since the last checkpoint, and the world row with its
exploration grid is not resent for it. A row from before the counters has none, and starts them
at zero: its names are UUID-shaped and cannot meet a counted one. Generated deposits keep their
seed-derived `deposit-…` and belt rows their `belt-…` ids. Short-lived entities (lasers, probes,
satellite pickups, loot shards, spiders) are named by their manager's counter and start again
with the process, since none is saved and a reconnecting client resets its snapshot session.
A name is unique within the committed world and one process, not across a crash: when a process
stops before its last batch commits (a failed checkpoint stops the server), the next one continues
from the last committed counters and can give again a name only that lost batch carried. Nothing
saved holds such a name, and every client rejoins on a fresh keyframe.

## Pilot identity

A browser keeps one pilot through one guest key: 64 lowercase hex characters
in localStorage under `georoids-resume-token`. Before its first join the client
makes the key (`createGuestKey` in `shared/pilotResume.ts`, from
`crypto.getRandomValues`) and stores it, so a join lost on the wire is resumed
by the same key. The key never changes: the server neither rotates nor replaces
it, and every tab of the browser presents it. A page that holds a key keeps
it for every later join, Enter Universe and Play here included; if storage now
holds nothing or another key (cleared site data, or an older release's tab
during deploy skew storing the key its server made), the page writes its own
key back and logs that at info, so it never starts flying another pilot. Only
a page that has never held a key reads storage, or makes the browser's first
key. Where localStorage is unavailable (blocked storage, some private
modes), the key lives in memory for that page only: a reload or another tab
starts a new pilot, and the one it flew is unreachable from that browser.

The server stores only the key's SHA-256 digest, in the pilot row's
`tokenHash`, and keeps an in-memory digest-to-pilot index (`PilotLedger`), so
finding a pilot is one lookup; the raw key lives only in the live motion
session map. A join whose key names a live session or a saved row resumes that
pilot. A well-formed key that names nothing makes a new pilot under its digest
(written only once it has progress; see below),
with no "this pilot requires its private resume token"; only a cached older
client's join (no `pageSession`) is answered `sessionExpired` for such a key
(see deploy skew below). A malformed key or page session from a current client is refused loudly with an error and a
`join_rejected` warning. A keyless join, which only a cached older client sends,
gets a key the server makes, returned in `joined.resumeToken`. Saved rows load
unchanged, since their `tokenHash` is already a key's digest. Rows that share
one digest are copied data: the world still loads, `saved_pilots_share_guest_key`
is logged at error level with the pilot ids (never the digest), and the key
names none of them. A join presenting it is refused with an `error` whose
`refusal` is `saved-pilot` and `join_guest_key_shared` at error level, which
is the operator's alert, and makes no pilot, so no third row joins them; the
rows stay saved for a human to repair. If the server drops one of those rows
while running, the digest forgets it, and once one sharer remains the key
names that pilot again, logged as `saved_pilot_guest_key_unshared` with its
id. The browser keeps the key in storage
and the title says the saved pilot can't be loaded and to close other
GeoRoids tabs, then clear this site's data to start a new pilot while the saved
one is kept for repair (another open tab that has flown a pilot writes its key
back). The page
lets go of the key it held, so its next join reads storage afresh: once the
player clears site data, even without a reload, that join makes a new key
rather than writing the refused one back. A join that reuses a key whose live session's grace has expired but
that the frame has not swept yet sweeps it then; that pilot departs on the
next frame as it would have.

A new pilot is kept once it has progress. `PilotSessionLifecycle.join`, where
every new pilot is made (a current client's unknown key or a cached older
client's keyless join), keeps its row in memory only: no checkpoint writes it,
though its key names it as it names a saved pilot. Progress is anything its
player would lose. Its holdings count (`pilotHasProgress` in
`shared/pilotProgress.ts`): a banked score above zero, cargo in the hold, a
Town Square purchase receipt, a bought catalog hull paint, silk, or salvaged
equipment. So does any saved world record that names it: a rock's surveyors,
boost crew or mining history (survey and boost credit is a claim on that
rock's delivery points), a launched survey probe, which names its Scout on
whatever it scans, a downing, a hive's contributors, or a civic module's
builder. The id, key digest, callsign, ship kit, pose, velocity, health,
recent flight and release stamps are not, since a fresh pilot under the same
key starts the same way. The first capture that finds such holdings (a score
award, a pickup or purchase, or the once-a-second checkpoint's capture of every
live pilot) marks the row, and so does the event that writes the pilot's id
into a saved record (`PilotLedger.retain`, O(1), never a world scan); the next
once-a-second batch writes the row with its digest like any other change, and
from then on it is an ordinary saved pilot, whatever it later spends or loses.
A pilot online, or that left in the last two minutes, when the server shuts
down is kept too: the shutdown flush, off the game loop after the transports
close, saves every pilot still live or in its reconnect grace and every pilot
that departed unsaved inside its `PILOT_HOLDER_MEMORY_MS` holder window,
progress or not, so a deploy or restart keeps the ship its key was promised,
as it keeps a saved pilot's. That is at most the live seats plus the joins of
the last 124 seconds, once per shutdown; a pilot already past its window was
forgotten and is not saved. A pilot's first save stamps its credential and score provenance with
the release and time of that save and the client it last flew with, since
nothing saved its key's digest before. So the saved world never names an unsaved pilot, and points a record pays
later, such as a surveyed rock delivered after its surveyor left, always reach
a saved row and the settlement total. A pilot that departs without progress
(Leave, or a reconnect grace that runs out) stays in memory, never on disk,
for `PILOT_HOLDER_MEMORY_MS` (124 seconds): its key and page holder work as a
saved pilot's do, so a reconnect resumes the same pilot and pose, and another
page's automatic join cannot take it while the page that held it may return.
After that window `PilotSessionLifecycle.forgetLapsed`, an O(1)-amortized step
of every frame, forgets it: its in-memory row, digest-index entry and page
holder go, so its key names nothing and the next join under it makes a fresh
pilot, which loses nothing. Rows already on disk, empty ones included, are
never deleted, rewritten into something else, pruned or migrated: they load,
resume by key and are saved as before.

What this bounds, and what it does not: a visit that leaves without progress
writes no row, so joins with fresh keys that only fly and leave add nothing to
the saved world, and the pilots they leave in memory are bounded by the join
rate over 124 seconds; live seats stay capped by `MAX_PLAYERS` and the motion
session table. Any action that names a pilot in the world does save it: a
scan, a mining hit, a boost coupling, a launched probe, a downing, a hive
contribution or a built civic module. There is no rate cap on those, so a
client that joins under fresh keys and takes one such action each time still
adds one saved row per pilot. Being online, or having left in the last two
minutes, when the server shuts down saves a pilot too, at most the live seats
plus the joins of the last 124 seconds per shutdown.

The server assigns every new pilot's public id from the world's pilot counter
(`pilot-1`, `pilot-2`, ...; see [entity names](#entity-names)), so a browser
cannot choose another pilot's id. The one exception keeps cached older clients
working: their join's own id (`client-<uuid>`) is kept when no live or saved
pilot has it, because those clients accept only that id in `joined`; a keyless
older join whose id is taken is refused with "This pilot id is taken; refresh
GeoRoids", and one that asks for an id in a shape only the server mints
(`pilot-` and a number, or the `pilot-` and a UUID earlier servers saved) is
refused as "Player ID or name is missing or invalid", so it cannot take the id
of a pilot the server made and forgot.
A new pilot may not take a name another live pilot flies under.

A pilot flies on one connection at a time, and the last tab to press Play
wins. Each page load makes a random page session id (32 hex characters, in
memory only) and sends it with every join as `pageSession`; a player join also
sends `takeover: true`. A player join always takes the pilot: the socket that
held it is closed with code 4001 (`PILOT_MOVED_CLOSE_CODE`). An automatic join
(a reconnect) resumes only if its page holds the pilot, no page holds it, or
the holder's socket left at least `PILOT_HOLDER_MEMORY_MS` ago; otherwise it
is refused as `resumeRefused` with reason `elsewhere`. A held pilot (see
below) is refused as `restarting` first, so its reconnect keeps retrying
instead of stopping at Play here. That window, 124 s, outlasts the
holder's own slowest reconnect run: up to 6 s to see the link is dead plus up to
2 s until the next heartbeat poll notices (a hidden tab's throttled timers are
not covered), then
five attempts, each after its backoff delay (15.5 s in all) and each allowed a
10 s handshake and a 10 s join deadline; a test pins it within a second of
that run. So another tab's reconnect never takes the pilot while the last tab
to press Play is still trying to come back. Holders live in memory, so after a
restart the first join wins. A join does constant holder work: a holder gone
for the whole window is forgotten when it is read, and each join sweeps two
more entries, so the message path never walks every held pilot. A tab that gets 4001 or an `elsewhere` refusal
shows "Your pilot is playing in another tab." with a **Play here** button and
never reconnects on its own, so two tabs cannot take the pilot back and forth.
Nothing was lost, so it plays no connection-lost cue. It counts as a refused
join only when a join the player started was still waiting for its answer, and
as a refused recovery when it ends a reconnect run. An Enter Universe that ends
this way shows that banner alone, with no join error beside it.

A join or resume records the key's digest only as its last step (a new
pilot's row is written once it has progress). Credential
provenance (`credentialReleaseId`, `credentialClientReleaseId`,
`credentialIssuedAt`) records the releases and time that first saved the
current digest; a resume under the same key leaves it alone. While a new pilot
is unsaved, its `joined` says `unsaved: true` and carries no credential or
score provenance, and neither does the server's `player_joined` record; the
browser stores no credential or score release for it until a state it applies
shows the pilot saved, when it stores that server's release for both. One that fails or
is refused at any step leaves no half-made pilot online and saves nothing of the
attempt to the pilot's row, and the key still names the pilot. A refusal is
answered with `resumeRefused` and its typed reason, and the browser keeps its
key: on `capacity`, `conflict` or `restarting` an automatic reconnect keeps
retrying with backoff, and a join from the menu ends so Enter Universe can try
again; on `elsewhere` it stops and offers Play here. A run of reconnects whose
last attempt is refused ends the same way, with the saved-pilot message. A full
motion session table refuses a saved resume before its arrival admits, vacates
or places anything. A key never moves its pilot onto a socket carrying another
pilot, whether the live session or the saved row names it: that is a
`conflict`. A saved resume is exempt from the `MAX_PLAYERS` seat limit that
new pilots obey, so a pilot whose connection blips on a full server
reconnects. World changes the arrival made (sectors it admitted and regrew,
pickups it seeded) stay, and the pause checkpoint that follows may save them. A
rejoin that first retires the pilot's expired-grace actor has already saved
that actor's last flight (pose, last-seen time and so on), as any departure
does. A downing whose deadline passed while the pilot was away is settled as a
death only after the resume has saved its credential. Some double faults stop
the server on the next frame: an undo that itself fails, which can leave the
half-made actor registered; a settlement that fails after the resume saved its
credential; and a bleed-out or Give Up whose settlement fails part-way. Each
one puts the pilot's row (score, cargo, health, pose, key digest) and its
downing back as they were just before the arrival placed its actor (after any
vacated actor's departure), or before a live resume or the settlement, and
holds them there until the restart. The first such failure for a pilot wins.
Until the restart, a retry is refused (a resume with the retryable
`restarting` reason, so the browser keeps its key) and awards to that pilot add
nothing to its score or the settlement. The crash path's shutdown flush writes
that row rather than the actor, logs `world_flush_withheld_pilots` at error
level, and saves everything else as usual, so the key still brings the pilot
back after the restart.

There is no recovery code yet. Clearing site data, a private window that
forgets storage, blocked storage, or another browser or device starts a new
pilot, and the old one cannot be reached again from there; its row stays saved
under a digest nobody holds.

The key never rotating is a deliberate trade-off: a returning browser always
finds its pilot, and nothing can strand it by losing a rotated key. The cost
is that the key is a bearer credential for as long as the pilot exists.
Anyone who copies it (from localStorage, a synced profile, or a shared
machine) keeps that pilot for good, and a join they make with Enter Universe
or Play here takes the pilot over and closes the owner's tab with 4001. There
is no revocation short of an operator repair of the saved row; the server
cannot tell the two browsers apart. So the key stays out of every log,
diagnostic, debug report and performance receipt on both sides: the client's
reports redact both the stored key and the key the page holds, and the server
logs pilot ids, never keys or digests.

During a deploy the client and server can be different releases. A current
client on an older server: that server answers a key it never issued with
`sessionExpired`, so the client clears the old pilot's world, joins again
without a key under a fresh random join id (that server takes it as the new
pilot's id and refuses a reused one), and stores the key that server makes; it also stores any
different key that server returns on a saved resume, even from a server too
old for the shared atlas, whose join then fails, so the key still reaches the
pilot after a roll-forward. With such a key it stores `georoids-guest-key-issued`,
`{key, pilotId}`; another current tab flying that pilot adopts the stored key
instead of writing its own back, and a tab that has flown no pilot (its
joins went unanswered) reads the stored key rather than writing its own over
it, while a key with no matching record (an older
release's tab writes none) never moves a current tab off its pilot. A current
page that has flown a pilot the server had saved and is then joined as a
different one shows "Your
previous pilot could not be found; you're flying a new pilot." and logs
`pilot_replaced` at error level. The server decides: its `joined` and every
player row it sends carry `unsaved: true` until that pilot is saved, and the
page keeps the last word it applied, so a pilot saved only by a world record,
such as survey credit, counts, and so does a saved pilot whose socket dropped
after `joined` but before its first state. A pilot the server never saved is
not reported, since it lost nothing. An older server sends no marker and saves
every pilot, so every replacement is reported there. The server logs
`guest_key_new_pilot` at info, with the pilot id and the join's origin
(`takeover` or `automatic`) but never the key, whenever a current client's key
makes a new pilot. A first visit and a return after a pilot without progress
was forgotten both log it, so its count is routine and is no deploy-skew
signal; `pilot_replaced` is, with one exception right after the release that
added the marker: a tab still running the previous release's client does not
know it, so once its pilot without progress is forgotten and it rejoins as a
new one, it shows the banner and logs `pilot_replaced` though nothing was
lost. Those reports stop once such tabs reload. An older server ignores
`pageSession` and `takeover`, still closes a moved socket with 4001, and the
current client shows Play here for it. A cached older client on a current
server keeps working: its keyless first join keeps its id and gets a server-made
key, and its keyed join resumes. A key of its that names nothing (a stale one,
one from a world since reset, or a stored token that is not a guest key, such
as uppercase hex) is answered `sessionExpired`, as its own server did: it clears the key, makes a new client id and joins without a key, so no
pilot is made under an id it would reject. Its join is refused as `conflict`,
a reason it retries five times with backoff and then shows its rejoin banner,
while a current page holds the pilot: that page's socket is connected or left
less than `PILOT_HOLDER_MEMORY_MS` ago, so a current tab's brief drop keeps its
pilot, and an older tab's reconnect after a current page's 4001 is refused and
stops. An older client mints a new join id on every Enter Universe, so an older
holder never blocks it, connected or not, as on main: its own reload, kit
change or return from the menu resumes the pilot at once, even when its new
socket's join arrives before the old socket's close. Two older tabs alone
behave as on main. The production sanity pilot joins as a current client does;
the benchmark pilots send keyless joins with their own ids, which both
releases accept.

A recent healthy flight restores pose, for a saved pilot or one still in
memory; carrying
cargo also preserves field position beyond the usual grace period. Dead saved pilots get the normal respawn countdown. Existing `score`
values become banked points without a reset. Absent cargo and receipts default
to zero and an empty list. Old owned paint remains readable; lives are no longer
read or written. Unknown legacy JSON fields are harmless and no data is purged.

## Railway deployment and recovery

Production requires `GEOROIDS_WORLD_PATH=/data/world.sqlite` and the `world-data` volume mounted at `/data`. The tracked Railway definition records the 1 GB `iad` volume and one server replica; production settings are changed by hand, not by applying it. Before opening the database, `server.ts` requires Railway's `RAILWAY_VOLUME_MOUNT_PATH` and checks that the absolute database path belongs directly in that directory. It rejects a missing mount, a different directory, or an in-memory database.

Keep the database and its `-wal` and `-shm` files on that mounted volume. For a manual copy, stop the service cleanly first or use SQLite's backup API; copying only the live database file can omit committed WAL transactions. Restore to the same path before starting the server. Invalid saved data stops startup instead of regenerating progress silently. A failed commit, reported back from the worker, blocks new gameplay, makes `/health` return 503, and reaches the fatal shutdown path on the next simulation tick, even when the world is paused. Shutdown closes resources without retrying the unacknowledged world mutation; the restart loads the last committed state. `tests/server/a-failed-checkpoint-stops-the-server-without-changing-saved-world.test.ts` makes one save fail on a manual-loop world and checks that the saved rows are unchanged, `/health` and `/status` report the outage, a new join is refused and the next frame stops the server. `/health` also reports `world.loop` (discarded simulation debt, longest stall, stall count) and `world.persistence` (pending and committed batches, last commit time); a clock step blocked for 250 ms or more logs `game_loop_stalled`.

Do not run multiple server replicas against the same world. The game loop has one authoritative writer; changing replica count requires a different world ownership design.

For file-backed worlds, `/health` includes `world.persistence.volume`. The writer
samples available bytes, database bytes and WAL bytes before a write and every
30 seconds while idle; `sampledAt` records when those cached figures were read.
`pending` means the worker has not sampled yet, and `unavailable` means inspection
failed, with a filesystem error code and an error-level
`world_volume_inspection_failed` log. Neither means zero free space.

Below 384 MiB available, the sample reports `low` and logs `world_volume_low`
once per low-space episode. This gives 128 MiB of notice before the debug-report
store's 256 MiB reserve. Expand the volume or review non-world files for removal;
never remove the live database or its journals. The warning does not refuse a
world commit or make the deploy health check fail. Actual commit failures retain
the fatal behavior above. World connections auto-checkpoint the WAL at 256 pages
and retain at most 16 MiB after a checkpoint can reset it. Those settings do not
cap an active transaction or guarantee space while another reader holds the WAL.

## Volume backups

Railway's volume backups protect the `world-data` volume only while its schedules are on. Railway schedules are opt-in: keep Daily (kept about 6 days) and Weekly (kept about 27 days) selected in the Georoids service's Backups tab, and confirm them again after attaching or restoring a volume. Before any risky operation, such as a migration or a volume change, create a manual backup from the same tab and confirm it is listed there before you begin. Railway limits manual backups to 50% of the volume's total size, and the `world_volume_low` alert does not warn of that limit. The plan also caps each volume at 10 backups, scheduled ones included, and refuses a new one with "Plan limit of 10 backups per volume exceeded". If Railway refuses a backup for either limit, stop and ask John: he decides whether to expand the volume or delete an older backup, and a manual backup he kept without an expiry is never deleted. Wiping the volume deletes all of its backups, so they are not copies kept apart from the volume: before any wipe, keep a [manual copy](#railway-deployment-and-recovery) somewhere else, taken with the service stopped or through SQLite's backup API.

A restore mounts a new volume built from the backup and redeploys this service in the same project and environment, so restore only inside a maintenance window and verify the world afterwards. No Railway volume restore has been rehearsed yet.

## Asteroid belt recovery

The world row stores a finite `asteroidBelt` ledger with a generation and
absolute recovery deadline per belt location. Existing worlds receive the new
belt additively; ordinary deposits regrow through their own slots. Destroying a belt
host or carrying it away starts the configured five-minute timer. The deadline
continues through pauses, sleeping sectors and restarts; due deposits are
reconstructed in memory when the simulation reconciles the belt. Replacement
IDs include a generation, so old cargo remains independent of its replacement.
The final ten seconds are announced in snapshots as `beltRecovery` warnings.

Attached crawler health is stored as `beltCrawlerHealth`, with persistent
identities in the parallel `beltCrawlerIds` array. A pursuit hop or successful escape moves
ownership and remaining health to the destination before the animation starts,
so a restart cannot duplicate or heal the moving spider. Vacated native slots do not spawn replacement guards.
Transfers reuse dead occupant slots so repeated hops do not grow saved arrays. Sleeping sectors do not
trigger escape. Crawl positions and leap/lunge phases are transient; a reload
resumes the spider attached to its saved host.
Belt reconciliation examines only the fixed belt locations and nearby sectors,
never the saved world's full sector history, and uses the existing worker
checkpoint batch. The usual hard-crash write-behind loss window still applies.

## Scout rename

The former Surveyor kit is now Scout, including the `scout` network ID and
`scoutUtility` field. The startup rewrite of saved `surveyor` kit IDs has been
retired: every live row was rewritten long ago. A pilot row restored from an
older backup keeps its score, inventory and credentials; only its stored flight
pose is dropped, which was already past its 30-second return window. Client tool selection starts with shared defaults; old localStorage tool keys are ignored.

## Economy persistence

An additive `economy` row stores settlement balances, expiring mined cargo pickups and the
[entity name counters](#entity-names).
It commits atomically with pilots and consumed asteroid sectors in the existing
worker transaction. Cargo deposits and mined pickups therefore cannot be half
committed. Point-drop updates do not resend the explored world. Absolute expiry
timestamps prevent restarting the server from extending pickup lifetime. Old
worlds default to settlement level 1 with zero shared points/materials; existing
banks and furnaces are retained. Whole-database SQLite backups include this row.

Cargo transfers bank in small authoritative pulses while the pilot remains in a lit
intake. Each checkpoint commits the remaining hold, the credited bank and the
settlement together. Recoverable hit spills store their velocity and collection
lockout alongside their original ID, points and absolute expiry, so a restart
cannot turn a newly ejected spill into an immediate pickup. Old point rows without
motion resume at rest with no lockout. The live cumulative deposit counter is
presentation evidence only and restarts with the motion session; it is not bank
balance and spending cannot erase a completion effect.

## AI ship cargo recovery

AI Workers are transient server-owned hulls with no saved pilot account or private resume token. They stop when no pilot is connected and do not keep distant sectors awake. Their consumed cargo and settlement deposits use the existing atomic economy checkpoint. A checkpoint stores a worker's undeposited hold as recoverable loose points at its current position, so restarting restores the cargo without duplicating the worker. Removal also spills the hold before the next checkpoint. These recovery drops have the ordinary point-drop lifetime starting at that checkpoint; healthy carried cargo does not expire. No database migration or production reset is required.
