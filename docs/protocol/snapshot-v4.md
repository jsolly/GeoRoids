# Snapshots v4

Gameplay uses snapshot v4 with reflective asteroid support. Every join must offer
`snapshotVersion:4`, `asteroidInteractions:1`, and `explorationVersion:1`; the server acknowledges all three
and echoes the browser's private guest key (or a key it made for a keyless
join) before the client starts play. Missing or
unsupported capabilities fail explicitly. There is no full-state `gameState`
transport, disabled-offer build, or legacy-client mode.

## Deployment

Merge through the CI-gated PR flow. Vercel publishes the client through Git and
Railway publishes the server independently. Version 4 stamps every frame with the
simulation tick and puts tow cable state on the ship row, with a clean break: no
version-3 decoder, negotiation bridge, rollout flag or protocol rollback mode
remains. Diagnostic log envelopes and player-motion epochs keep their existing schemas.
Campaign persistence uses a separately reviewed additive migration.

Version 4 ships with a world reset. `WORLD.generation` is 3 (`shared/world.ts`);
a server that finds a saved world of any other generation discards every saved
sector, the economy, every saved pilot and any cooperative records, logs
`Saved world generation does not match; reset world` at warning level, and
starts a fresh generation-3 world with its own seed. `WorldStore` reads only the
world row's `generation` before it does this, so rows written by a version-3
server that no longer validate cannot stop the boot; a world row that is not
JSON, not an object or has a non-integer generation still refuses to start
rather than replace progress it cannot identify. A second boot finds generation 3
and keeps the world. Wiping production's saved world is a destructive data
change and needs the owner's go-ahead before this server deploys. The reset makes
no backup of its own.

There is no going back on the same file. A server from before generation 3 refuses
to start on a generation-3 world: it checks every saved sector before it reads the
generation, and the rocks' contour heights have changed. To run an older server
again, follow
[An older server on a newer world](../../.railway/README.md#an-older-server-on-a-newer-world).

Publish the matching client and server revisions close together. Either deployment
order has a temporary mismatch window: a version-3 tab cannot join a version-4
server, and a version-4 client cannot join a version-3 server. Refreshing obtains
the current client; it cannot finish a pending server deployment. The release
watcher notices a changed client manifest and reloads a stale tab only after
the player consents.
A matching new client that met an older server may need Enter Universe again once
both deployments finish. Pilot resume credentials are retained. A version
mismatch fails explicitly rather than starting gameplay with incomplete or
incompatible state.

Gameplay WebSocket URLs must include `snapshotVersion=4`,
`asteroidInteractions=1`, and `explorationVersion=1`. Missing or unsupported offers receive HTTP 426 before
upgrade. The join message is validated again, so URL parameters alone do not
grant access. The client rejects an unsupported server acknowledgment. The log
WebSocket remains a separate version-1 diagnostic protocol.

Verify the actual client and server release IDs after both hosts publish, then
prove two-player snapshots, movement, accepted firing and private-token reconnect
through the canonical production sanity check. One host's successful deployment cannot
prove that the other published. See [release operations](../agent-operations.md#deploy).

Player rows carry `contourLock: {height, direction}` while following a contour.
`height` is a fixed visible terrain level (a multiple of `CONTOUR_INTERVAL`, 0.064) and `direction` is
`1` or `-1`.
Omission means unlocked. Lock state is transient and is not persisted.

## Wire contract

The envelope is `{type:"snapshot",data:<frame>,timestamp}`. A frame carries
`version:4`, positive integer `sequence`, integer `tick` at least 0, and either:

- `kind:"keyframe", state:<complete LiveGameSnapshot>`.
- `kind:"delta", baseline:<previous sequence>, patch:{set?,clear?,collections?,objects?}`.

`tick` is the authoritative simulation frame the state describes (60 per second),
and the decoded state's `gameTime` must equal it, so `gameTime` is an integer
tick count rather than seconds. The decoder rejects, as a malformed frame, one
whose `tick` is missing, fractional or negative, or differs from the decoded
`gameTime` (`Snapshot tick does not match its state`), and a delta whose `tick`
is lower than its baseline's (`Snapshot tick moved backwards`). A keyframe may
start a new timeline, as after a server restart. A page left open through the
restart sees the tick count back, on whichever socket, and drops what it holds in
the old timeline's ticks (`ConnectionManager.startNewTimeline`); after a reconnect
to a server that ran on it keeps them. A rejected frame takes the ordinary
recovery path below, and its rejection log carries the received tick.

Ship rows carry `towCable: {targetId, restLength}` while a Hauler's tow cable
holds a rock, and `null` otherwise. `targetId` always equals the row's
`harpoonTargetId`; `restLength` is the positive slack length, in world units,
past which the cable pulls the rock. The cable lives on the authoritative actor
row, not in a side table, so every snapshot, the client's ship and a resumed
session see the same cable, and any path that clears the latch clears it.
A keyframe or delta that leaves a cable naming another rock, a cable with no
latch, or a cable whose `restLength` is not a finite positive number is refused
whole (`Incomplete or invalid public snapshot DTO`). No automated test guards
that refusal now: a malformed frame is fault injection, which the scenario
suites do not write.

Ship rows carry `abilityCooldownFrames`, the frames left of the one recharge all
of a ship's tools share, beside `abilityRechargeFrames`, its whole length. The
tool that started the recharge sets both (`startAbilityRecharge` in
`shared/shipAbilities.ts`), and a tool switch, a refit or a resume leaves both
alone, so a meter divides one by the other and never asks which tool is equipped
now.

Every `useAbility`, `setHaulerUtility` and `setScoutUtility` carries a
`toolSequence`: 1, 2, 3 on each joined socket. The pilot's row names the last one
the server read as `toolAck` (0 after a join), whether the command did anything or
was refused. The browser starts the recharge the moment a tool is used: it plays the
press on a copy of the ship with the server's own rule (`activateAbilityOnHost`), so a
Hauler's press that recalls a line, lets cargo go or finds no rock in reach starts none.
The copy holds what the presses not yet answered leave behind (`Ship.unansweredTools`), so
a shot fired straight after a release starts its recharge as any other does.
A row that names an older command than its last was sent before the server heard it, and
the browser leaves its tool timers alone (`src/network/services/ToolReconciliation.ts`).
A change of tool lets the outgoing line and its cargo go at once, and a press that
releases cargo lets it go at once, so the line and latch on a row that names an older
command than the last of these are left alone too. A line or a rock a press takes hold of
shows once the server says so. An
`abilityUsed` report, which names no command, never moves the pilot's own line.
Every later row is authority: a refused shot gives the tool back with the first one.
The browser reads a row's timers as they will stand at the tick its next command is
read. A shot that travels slower than the last ones is heard later than the browser
reckoned, so its recharge ends later: the meter then closes a little slower from where
it stands, to be full when the server's recharge is over, and never steps back.
`tests/game/tools.test.ts` plays all of this at 80 ms each way, and a connection that
slows to 200 ms as a tool is used.

A pilot's own row carries `playerMotion: {epoch, mode, ack, kick?}`.
`kick` is the running total `{count, x, y}` of the velocity kicks the server
gave that hull in the current epoch (a hull bump or a surge ring); the browser
adds whatever part it has not applied yet to its predicted velocity and keeps
its position, so a kick never opens an epoch and a lost or repeated snapshot
cannot apply it twice. Each pose says how many of those kicks its hull has felt
(`kicked`, absent for none, refused above the row's own `count`). From the first
pose that felt a kick the hull may fly as fast as that kick makes the velocity
the server held before it, decaying once for every pose after it, as the hull
does for every step it flies; steps a hung page drops unflown decay nothing. The
server never guesses from a pose's speed that a kick has landed, however long the
page hung before it felt one. Until then a further blow meets the hull at the
velocity its waiting kicks will give it, so blows on a hung page do not each
throw it from the same standstill. A new epoch starts the total over and is
reserved for true teleports (respawn, rescue, furnace travel, a contour bridge), a blow that
ends a rail ride, and refused poses.

`mode` says who moves the hull. In `free` its browser does. `handoff` is the
start of a new epoch: the browser places its hull once, on the row that opens
the epoch, and flies on from there at once; the first pose the server accepts
makes the mode `free`, and the browser copies nothing when it hears so. In
`carried` the server moves the hull along a contour bridge or a furnace pipe,
the browser copies every row, and no pose is sent or read. Poses that left the
browser before it heard of a new epoch are dropped without counting as a
rejection. The server waits for the answer as long as it takes: the row stands in
every snapshot, so a page that hung needs no second epoch.

A page that hung across the news of a new epoch still owes steps, and the ones
due by the opening row's tick are not the pilot's to fly: the server was moving
or placing the hull then. The browser holds the hull where the row put it through
those, sends no pose for them, and flies the rest from there at once
(`NetClock.owedSince`). The step due now it always flies, on a page that never
missed a frame too, so its first poses can be up to a lead ahead of the server.

The server's account matches. An epoch that puts the hull somewhere new or gives
it back (the end of a furnace ride or a contour bridge, a blow that ends one, a
respawn, a new socket) starts the account over with the free-flight lead of
`PLAYER_MOTION.poseLeadFrames` steps, plus what passes from then. An epoch that stops
a hull in flight, on a refused pose, keeps the travel the pilot has
earned and not flown, no more and no less, so refused poses mint none.

Travel is credited in simulation steps, each worth what the pose that spends it
may fly in one, so steps held back in free flight carry a hull along the faster
rail it has locked since.

Every pose is sent by the one step that flew it, so a pose on a contour rail is
judged as one step. It must stand exactly its own velocity on from the last pose;
that velocity must head the way the rail's guidance takes a hull from there at the
speed it flew; and a hull off its rail (`CONTOUR_LOCK.railTolerance`) must come no
further from the rail's height than it was at the pose before. How far off the
rail it still is proves nothing, since the same height is a longer way across
flatter ground; how far away a rail may be taken, or hopped to, is settled once,
where the pose before left the hull. A pose that repeats the place and velocity of
the last flew no step: a hidden tab sends one to say its pilot is still there, so
it uses up none of the travel the pilot is owed and fades no throw. A shot goes
out with the pose of its step and adds none of its own.

Each `update` pose may carry `motionTick`, the server tick the browser flew it
for by its snapshot clock (`src/network/prediction/netClock.ts`); the server
checks the pose against its rocks as they stand on exactly that tick, and
refuses a negative or fractional value. Most poses are read between two frames
and flown for the next, so their rocks are carried one tick on; a late pose has
each run back along the course it was on at that tick (`RockPasts.courseOn`),
since the one it is on now, followed back past the turn that began it, would put
it where it never was; and a pose read earlier still, as when the trip has just
got shorter, has them carried on, at most the 150 ms jitter window. What a late
blow changed is added to wherever its rock is now, as if it had been carrying the
rock off since that tick, though for at most `SHIP_CONTACT.MAX_REWIND_TICKS` (the
60 steps a page that paints late may owe), so no rock leaps further than that
(`carryBlow` in `shared/physics/rockStep.ts`). One tick
matters: a rock drifting across a hull's path is a few px somewhere else by
then. A knocked rock sheds speed every tick, so it is run back with that drag
undone (`driftRock` in `shared/physics/rockStep.ts`): the blow is the one the
browser felt, never one from the slower rock it has become. A rock that has
since settled at its drift ceiling no longer says how fast it came, but the
course it settled from does. A browser measuring its clock afresh,
as a tab shown again does, stamps the ticks of its old measure until a snapshot
replaces it, then keeps the trip it knew until a pose is acknowledged. The
browser runs a rock whose snapshot is newer than the step it is flying back to
that step the same way, and keeps the courses its snapshots showed the rock on
for the poses the server has yet to read (`RockMotion.noteCourse`). Ship-on-rock contact for a hull its browser flies is
read from these poses (`ContactCombat.poseContact`): the browser resolves the
contact with the shared core, names each rock it bounced off since its last pose
in `bounced` (ids in the order it met them, at most `SHIP_CONTACT.MAX_BOUNCES`) and keeps flying, the
server repeats it against its own rock with the shared `resolvePoseContact`
(`shared/physics/shipContact.ts`), at the hull's fitted mass, and only the speed
the server itself computes for that bounce widens the pose envelope. Every
contact is resolved from the velocity the server accepted before the pose, never
from the velocity the pose reports, which is the pilot's own claim. A pose still
on its rail is the exception: a rail takes a blow on the step after it, so that
pose's velocity is the one it flew to the rock with, checked against the step it
covered, and its contacts widen no envelope (`velocityAtRocks`). A pose that
names a rock is the contact its browser resolved, and counts within
`SHIP_CONTACT.POSE_SKIN` of that rock, since the browser predicted it a few px
off. The server never infers a bounce from a changed velocity: brakes, a turn
and a tow cable all slow a hull beside a rock it never touches. A pose inside a
rock it does not name, still closing on it, met a rock its browser missed, and
the change the rock made to that earlier velocity reaches the hull as a `kick`,
which ends a contour ride too: the browser lets go of the rail when it feels one,
and its poses are honestly on the rail until then. A browser that has the rock a
few px off strikes another side of it than the server does, so a named bounce allows the fastest speed any side of the
server's rock could give that hull (`fastestBounce` in
`server/core/ContactCombat.ts`), which also covers a rock that carries the hull
along and leaves the server's own contact nothing to resolve. Two rocks met in one
step each throw the hull, so every rock named after the first may add what a hull
running straight at it takes of that rock's speed. A browser also
meets a rock on the course it knew until word of what turned it, a hull, another
rock, a break, a loot blast, a cable or a boost, arrives, so a named bounce is
judged against every course the page may have the rock on (`RockPasts.coursesAt` in
`server/core/RockPasts.ts`), run to the pose's tick: any it left at most
`MAX_CATCH_UP_TICKS` before, however long the link held the pose, and none it
took up more than that after, which would put the rock where it never was. The
server takes a pose's tick as at most `PLAYER_MOTION.poseLeadFrames` ahead of its
own, and no further back than the steps its pilot is behind
(`ContactCombat.flownFor`,
`tests/server/the-server-never-fights-an-honest-pilot.test.ts`), so a forged tick
neither reaches a rock that is not there nor costs the server time. Nor do
bounces add up: from their first touch until they have been apart for a while,
one rock can give a hull no more than twice the rock's own speed on top of the
speed it came with. A pose can also come before the server has run its tick, when
another rock may yet strike the one it bounced off on that very tick. If its
bounce looks too fast, it waits, with the poses behind it, until the tick has run
and is judged then (`PlayerMotionService.settleEarlyPoses`). A bounce
that leaves the hull no faster than its own flight could needs no allowance and
earns none: the browser flies it on under the terrain's limit. So a
pose that overlaps a rock while claiming a speed its earlier velocity could not
have reached is refused like any over-speed pose. The browser pushes only its
own hull out of an overlap, as the server never pushes the rock for it, and when
it carries a snapshot forward it repeats the same `resolvePoseContact` for every
pose that snapshot's `ack` has not read yet, so the rammer draws the rock where
the server is about to put it. A pose claiming a bounce off a rock the server
does not have, or faster than the server's bounce, fails the velocity check like
any over-speed pose
(`tests/server/rams-under-latency-keep-every-pilot-in-step.test.ts`). The server
ages the knockback a pose flies under by the poses the browser has numbered
since it began, one for each step it flew and decayed, never by `motionTick`. A
bounce comes at the end of its step, so the next step flies it whole and it
fades from there; a page that opens an epoch or comes back on a new socket flies
on from the row's velocity the same way. Pose ticks would not do: a browser that
has just measured its latency stamps its next step many ticks on. A lost segment
holds every pose behind it, so that count may trail server time for as long as a
link can hold them; displacement credit still runs on server time. The numbers are
only the page's word, so the travel a pose shows counts too: a hull that moved as
far as sixty steps of its fading throw could carry it has spent sixty steps of
server time, and the throw fades by them however few numbers the poses used
(`stepsToFly` in `server/core/PlayerMotionService.ts`). An honest pose never
travels further than its own steps, bar the little a rock pushes a hull that leans
on it, which the lead covers. Poses still waiting for their tick when a pilot's
socket closes, or when they come back on a new one, are dropped: the hull coasts, and
the new page flies on, from the row, not from them.
Steps of server time that no pose has been flown for yet are how far the pilot's
page and link are behind, at most the 6 s a live link can hold their poses
(`CONNECTION_STALE_TIMEOUT_MS`). They stay spendable until poses fly them,
however many holds, slow catch-ups and bursts those come in, and time alone never
takes them away. Every pose uses up its own step of them whether the hull moved
or not, so a pilot who hovers has none to spend on a jump; nor can a silence be
spent on one, since one pose alone spends at most the lead and the 60 steps a page
flies at once after a stall
(`tests/server/player-motion-cross-real-sockets.test.ts`, and the saved replay
of a pilot riding a current through lost segments).

Physical contacts reach clients beside snapshots, not in them. Each 30 Hz
broadcast drains `GameEngine.impacts` and sends a pilot one
`{type:"impacts",data:{impacts:ImpactEvent[]}}` message holding the contacts
inside its interest square since the last broadcast. An `ImpactEvent`
(`shared-types.ts`) carries the contact `position`, the unit `normal` from the
first body to the second, the normal `impulse`, the larger speed change either
body felt (`speed`, px per tick) and `kinds`, a pair of `rock`, `cargo` or
`ship`. Towed cargo that smashed itself and what it hit adds `smash: true`; a
smash is always sent and outranks every other contact in the backlog. A meteor that
burst on a hull adds `meteor: true` (`meteorImpact`, `shared/physics/impact.ts`). Contacts
too gentle to see (`IMPACT.EVENT_SPEED`) are never queued, and when more than
`IMPACT.EVENT_BACKLOG` land between broadcasts the strongest are kept.
`readImpacts` (`shared/physics/impact.ts`) validates the batch; the client warns
and drops a batch with any malformed entry.

A tow cable that takes hold or snaps reaches every pilot within the interest
square of its cargo as `{type:"towEvent",data:TowEvent}` in the same broadcast.
A `TowEvent` (`shared-types.ts`) carries `kind` (`attach` or `snap`), the
Hauler's `hostId`, the `cargoId`, the cargo's `position` and the cable's
`tension` that tick (for a snap, the tension it was asked for past its cap).
`readTowEvent` (`shared/physics/towSpring.ts`) validates it; the client flashes
a fresh cable taut on its Hauler and plays `tow-snap` where a cable snapped.

Top-level `set` replaces a value; `clear` deletes named optional fields. An
omitted field is unchanged, and omitted operation lists are empty. Unknown
valid JSON fields still use ordinary replacement patches. Complete empty
arrays represent complete empty collections.

## Shared atlas channel

The moving-world DTO excludes `exploration`. A reserved legacy exploration field
in either a keyframe or reconstructed delta is rejected. An optional `atlas`
field beside `state` or `patch` carries at most 8192 bytes and 64 tile fragments.
It shares that snapshot's sequence, byte credit, applied acknowledgment, timeout,
and recovery reserve. No URL, join flag, or client setting selects a legacy atlas.
Pure complete-world codec diagnostics require explicit diagnostic decoder mode.

The map owns immutable tile strings, stable slot identities and a bounded numeric
revision index. Broadcasts read changed tiles directly, including MapAssets cell
visibility; they never ask for the complete atlas. Legacy persistence keeps its
existing complete snapshot and writer. Persistence acceptance never consumes
network progress.

Atlas segments identify an epoch and socket transfer. Each pass captures its
starting revision and end slot, reads current monotonic tile values, then completes
only through that starting revision. Mutations behind its cursor and appended
tiles therefore remain due in the next pass. Exact stored IDs survive bounded
fragments, including accepted leading-zero addresses. They are never normalized.
The supported atlas content budget remains one MiB, inherited from the previous
complete keyframe's effective wire ceiling. Receiver content plus its one partial
ID is charged to that budget. Transactional staging retains at most one bounded
incoming segment and its replacement partial string; it never clones a full atlas.

World resync after visibility return retains acknowledged atlas knowledge. An
explicit `snapshotResync` body `{atlas:"reset"}` additionally requests a baseline.
A new physical socket or joined acknowledgment resets client atlas authority even
if the process-local epoch number repeats. Reset or replacement changes the map
epoch. Stale callbacks and ACKs cannot install a newer transfer's cursor.

The client validates both world and atlas candidates before advancing its decoder
baseline, then ACKs after consumers apply them. Replayed fragments compare exact
ID bytes and completed same-epoch tiles merge monotonically. Until the first
segment lands, the client's chart is `OPENING_CHART`, Town Square's ground alone. A partial initial
chart displays "Chart syncing" until its baseline completes. The moving world and
local prediction do not wait for full chart completion.

### Coordinated code release

This capability changed compatibility while snapshot version stayed 3. The
matching Railway server and Vercel client deploy independently from the same main
merge; that release path does not guarantee their ordering. Verify both actual
releases and assess the intermediate protocol skew.
Old clients receive HTTP 426 before actor creation on the new server. A new client
rejects an old server's missing acknowledgment rather than accepting a broken
first frame. Existing tabs use the consent-based update notice. Refresh cannot
complete the other host's pending deployment; Enter Universe may need another attempt
once both hosts support the capability. This code release does not activate or
migrate the exploration database.

During accidental new-client/old-server skew, a joined response without the
atlas acknowledgment is rejected: the browser gains no gameplay readiness,
applies no world state and sends no applied ACK, and the join fails. The one
thing it can change is the guest key: when the pre-atlas server's joined names
a different key for the pending socket, the browser stores that key (with its
issued-key record) before failing, so a rolled-back server's rotated key still
reaches the pilot after the roll-forward. A supported server's joined for the currently pending socket may
name a different key, which the browser stores; malformed fields, unsolicited
responses and retired sockets cannot replace the key. The server assigns the
pilot's public id, so the client accepts the id `joined` names.

Surge rocks need no coordinated release, capability or snapshot version. The
asteroid row carries an additive `surge: true` key, validated as exactly `true`;
row and saved-sector validators check only the keys they list, so a reader that
predates it ignores the key, and either deploy order is safe. An old client draws
the rock as an ordinary one. An old server loading a newer save keeps the key
but releases no ring when the rock breaks. Nearby pilots on a new server also
receive a `surgeRing` event; an old client's envelope check accepts it and its
message switch logs and drops the unknown type, so that pilot sees no ring but
still takes the push as a motion kick, like a hull bump. A new
client on an old server never receives the marker or the event. Keep the marker
out of `phenomenon`: that validator rejects an unknown `kind`, so an old reader
would refuse the whole frame and the saved sector.

Break fragments need no coordinated release either. A fragment is an ordinary
`asteroids` row named `fragment-N` with an additive `fragment` key
(`{ expiresAt, size }`: the server tick it vanishes on and its full radius),
and `asteroidDestroy` gains an additive `debris` object (the broken rock's
`velocity`, `spin`, `size` and optional `material`) that the new client
validates and an old one ignores. An old client draws a fragment as a small
barren rock that drifts without settling until the server removes it, and
draws its break burst still; a new client on an old server never receives
either key. No save ever holds a fragment, so neither deploy order touches
saved worlds; a saved sector that holds one is rejected
([asteroid interactions](../asteroid-interactions.md#break-fragments)).

Every complete world includes finite `serverTime`, `civicModules`, `spiderField`,
and `beltRecovery`. Empty collections are explicit; deleting one of these fields
with a delta `clear` rejects that frame and requests a complete keyframe. Current
servers already emit all four, so this validation change adds no capability flag
or snapshot version. Cached spider fields remain immutable during rounding.

A keyed collection patch may contain `add` (complete rows), `update`, `motion`,
`remove` and `order`. Updates and removals address the zero-based row index in that
recipient's immediate baseline, rather than repeating the row ID. Explicit
`order` lists contain the complete resulting order: baseline indices refer
to surviving baseline rows, and `baseline.length + addIndex` refers to a newly
added row. Updates and removals cannot refer to additions. Without `order`, surviving baseline rows
retain their order and additions append in their offered order. References
expire on the next sequence; there is no retained ID dictionary or history.

General updates are `[baselineIndex,set,clear?]`. An asteroid update containing
only changed position, rotation or velocity may instead use
`[baselineIndex,mask,...values]`: bit 1 carries position x/y, bit 2 rotation,
and bit 4 velocity x/y, in that order. Without bit 8, values are absolute
selected-precision numbers. Bit 8 makes every offered component a signed safe
integer delta in four-decimal units (factor 10,000). It requires at least one
field bit; it never adds a component. The previous and current values must each
round-trip exactly through a safe scaled integer, and their difference must
also be safe. The encoder uses relative motion only when the complete tuple's
JSON UTF-8 byte size is strictly smaller, including the two-digit mask; ties
keep absolute motion. Other asteroid changes, including
optional field deletion, retain the general update shape.

Only `objects.spiderField` supports a nested object patch, with the same optional
`set`, `clear` and keyed `collections` operations for `spiders` and `nests`;
any other collection target is rejected. Spider motion-only updates use
position bit 1 and angle bit 2; bit 8 uses the same relative integer
representation and exact size choice. Other changed fields retain general
updates. Spider and nest membership,
order and unchanged fields survive exactly; the decoded application still
receives the complete `spiderField` DTO. No distant spider, discovered nest,
map knowledge or furnace pulse is dropped to reduce bytes.

`motion` is a canonical base64 stream of relative asteroid or spider updates.
Each record starts with an unsigned varint of `gap * 32 + mask`, where the gap
counts untouched baseline ordinals after the previous packed record, starting
at -1. Masks 9–15 retain the relative component order above; spiders permit
only 9–11. Signed safe integers use a sign bit and six magnitude bits in the
first byte, then seven magnitude bits per continuation byte. No integer is
doubled or truncated to 32 bits. EOF ends the stream. Generic and absolute
updates remain in `update`; one touched-row set rejects overlapping operations.

For asteroids only, mask bit 16 marks exact residuals against a compression
reference. The reference uses the accepted positive integer game-time difference,
the baseline velocity for position and angular velocity for rotation. Each
reference delta is `round((oldValue + rate * ticks) * 10000) - oldScaledValue`;
velocity reference deltas are zero. Every intermediate and reconstructed integer
must remain finite and safe. The decoder restores the actual relative deltas
before applying them; it never infers an unoffered simulation result. Invalid
contexts, extra baseline vector fields and unsafe arithmetic cannot use this
mode. A packed record uses prediction only if its complete byte length shrinks,
and a collection uses packing only if its entire JSON UTF-8 representation
shrinks. Base64 spelling, padding bits and shortest varints are validated before
bounded reconstruction; negative zero, truncation and overlong integers reject
the frame atomically.

Decoding requires the exact sequence/baseline, valid integer references,
unique touched rows, nonconflicting field operations, immutable row IDs and a
complete order permutation. Motion masks have fixed valid bits and exact tuple
lengths; numeric values must be finite. Relative deltas must be safe integers,
their corresponding baseline components must be exact P4 values with safe
scaled integers, and each integer sum must be safe. Decoding adds integers
first and divides by 10,000, never adding floating-point offsets. Non-P4 or
unsafe baselines, extra vector fields and larger relative tuples retain
absolute or general updates without losing fields. Existing safe-key, nesting and complete
DTO validation still apply. A malformed patch cannot mutate or advance the
retained baseline. The client requests a keyframe; a valid delta against the
unchanged baseline may still apply. Removed remotes,
asteroids, loot, EO satellites, projectiles and pickups disappear.

Hauler snapshots include optional `haulerUtility` (`resource_tap`,
`boost_coupling`, or `tow_cable`; missing means tow cable). Loot kind `tap` is a Resource Tap
canister. Harpoon attachments persist until release, delivery, target removal, death or
excessive cable separation. An explicit null target clears the client's cached
latch. Reconnection uses authoritative attachment state and never replays an
ability request.

Scout snapshots include optional `scoutUtility` (`mineral_scan` or
`survey_probe`; missing means mineral scan). The retired token `build_furnace`
is rejected on the wire. Near a dark furnace lot within approach range, `useAbility` builds that
furnace instead of launching the equipped scan or probe. Clients never submit a
probe pose, target, health, or expiry.
An asteroid's optional `probe` stores its beacon ID, owner, health, maximum
health, attachment and expiry times in epoch milliseconds, and its local angle
and radial offset. The client derives the moving beacon pose from the host.
An explicit null or absence in a complete asteroid row clears the beacon.
The server owns attachment, damage, scan pulses, expiry, and replacement.

`civicModules` lists lit furnaces with `builderName` and an optional
`builderId`. That id is the public pilot who paid; older unnamed furnaces omit
it. Attribution does not change delivery rewards. `buyStoreItem` accepts the
socket owner's id and catalog `offerId`. The server checks living state,
Town Square proximity, settlement level, bank balance, and existing receipt.
Success returns `townStoreResult` with a notice, banked `score`, and `purchases`.
Repeated purchases spend nothing. Placeholder offers grant no gameplay effect.
Old owned hull colors remain readable, but paint and life purchases are retired.

Entities carry `cargo`, banked `score`, and `purchases`; there is no lives field.
World snapshots include `settlement` with level, points and four resource balances.
Asteroids may contain `ore` (null means barren); older rows derive it from a stable
ID hash. Point loot has kind `points` and a point quantity. Furnace refinement
credits resources once per rock and personal rewards once per distinct contributor.

The codec preserves all public JSON fields recursively. Future keyed arrays automatically participate in delta
encoding and other fields replace safely. Exhaustive shared DTO validator maps
make additions to the shared world/entity/asteroid/loot/EO/pickup/projectile DTOs
require corresponding validation. `ServerGameSnapshot` extends the core
`ServerGameState` with `playerProjectiles`. Projectile IDs equal their stable `shotId`,
so an event and subsequent keyframe repair one shot instead of creating two.
Keyframes restore active shots after reconnect without replaying old events.
All six EO pickup types, asteroid
shape/material/health, kits, E cooldowns, cable targets, survey contributors and
shared exploration tiles use the shared DTO contract. Public state must be finite JSON;
unsupported values fail loudly and close the negotiated socket instead of
silently dropping state. Unknown valid JSON fields remain intact.

A player row carries the additive key `unsaved: true` while the server has not
saved that pilot (it has no progress yet; see
[pilot identity](../persistent-world.md#pilot-identity)), validated as exactly
`true` and omitted otherwise. The server reads it from the pilot ledger in
O(1) per row, and the delta drops the key when the pilot is saved; it never
comes back for that pilot. `joined` carries the same key for an unsaved
pilot, so a page knows before its first state. The page that flew a pilot
reports a later `joined` naming another one ("previous pilot could not be
found", `pilot_replaced`) only if the last `joined` or row it applied for that
pilot lacked the key. Like `surge`, it
needs no capability or version: an older client ignores it, and an older
server, which saves every pilot, never sends it, so its replacements are all
reported.

Before encoding, the server rounds selected kinematics in its detached wire
world to four decimal places: asteroid position, velocity and rotation; loot
position; satellite pickup position, velocity and angle; spider position and
angle; and projectile position and velocity. Integers and values
above the safe multiplication cutoff remain exact. Every player field
remains exact, as do resources, timers,
counters, asteroid geometry/spin rate and unknown fields. This changes neither
server simulation nor collision authority. Encoder baselines retain the rounded
wire world so unchanged rounded values need no delta field.

## Baselines and recovery

Baselines and application credit are keyed by actual sockets in a WeakMap.
A new physical connection starts at sequence 1; same-socket rejoin preserves
the sent sequence frontier and outstanding credit, advances a local baseline
generation and demands a keyframe. During a same-socket rejoin, the client
continues decoding the old session until the ordered `joined` acknowledgment,
so snapshots already in flight do not trigger a false protocol error. An old
successful callback still accounts for its sent sequence and bytes, but cannot
install its baseline in the new generation. The first state is full. Subsequent
states use deltas until recovery requires a full frame or a full frame is smaller.

Baselines advance only in a successful WebSocket send callback. This acknowledges
the local transport write, **not remote application receipt**. After successful
world application the client sends `{type:"snapshotAck",data:{sequence}}`.
The cumulative acknowledgment retires only that currently owning socket's sent
frames. A receipt racing the send callback is retained without releasing credit
until the transport succeeds. Future, regressing and superseded-owner receipts
cannot change credit; a duplicate applied receipt is harmless.

A pilot is sent every snapshot their link can carry, and no more. The server
reads which from the acknowledgments (`SnapshotLink`): on a link that carries
less than the game sends, each snapshot waits behind the ones before it, so they
land one by one after ever longer trips. Once three in a row take 80 ms longer
than the link's shortest trip, the bytes in flight are held to what the link
lands in that trip, and grow again by a frame a trip while nothing queues; more
would arrive no sooner and make all of it late. A link is not held for being
long, nor for a lost segment, whose snapshots land together; only a run of
losses can pass for a full link, and then for a few seconds. The first two
snapshots after a join each go alone: the keyframe, then one that measures the
link's own trip, because the next is taken to be as large as the last to land.
Every later one goes as soon as the bytes in flight stay within what the link has
lately landed in 1200 ms. At 150 ms each way that is about 14 snapshots in the
first second instead of 26.

Ordinary outstanding snapshots are bounded besides by 256 KiB, more than the
belt fills in that time, and by a 1200 ms offering-age limit, which outlasts a
lost segment on both legs at 150 ms each way: a pilot the server stops sending
to hears late of every rock a crewmate rams. Offers blocked by pending writes,
transport pressure, a full link or applied credit leave the sent baseline alone
and prepare no recipient world; the next eligible offer samples current state
and can remain a delta. A frame larger than 64 KiB travels alone, within the
existing 1 MiB hard outbound bound. One reserved resync keyframe can follow
rejected ordinary deltas without clearing their debt, preventing a full-window
recovery deadlock. Its applied acknowledgment retires the older frames. Repeated
resync requests coalesce; a rejected sole oversized frame requires a new socket
instead of queuing a second oversized frame. Missing applied receipts close for
recovery after six seconds, or ten seconds with oversized outstanding work.
Failed transport writes also close and resume through a fresh socket; their
receipt and baseline are never treated as successful delivery. These bounds
cannot make an indivisible large keyframe arrive faster than the connection can
transfer it.
Excluded recipients keep their own baseline. Each recipient receives nearby
asteroids, projectiles, loot and pickups within 2,800 world units on each axis.
The crew roster, streamed shared exploration, and revealed `mapAssets` remain global.
These lightweight furnace and valuable-drop markers supply the universe map;
they do not require distant asteroid geometry. Late joins stream the atlas within
bounded segments; acknowledged same-socket world recovery does not repeat it.
Each detached view has
its own encoder; no baseline points at mutable game engine state.

The production `ConnectionManager` invokes `SnapshotDecoder` before normal state
application. Deltas require both the exact baseline and consecutive sequence.
Stale frames, missing baselines, invalid shapes, conflicting edits, duplicate
IDs and unsafe object keys are rejected atomically. The previous state remains
visible; the client coalesces `snapshotResync` requests until a valid frame arrives.
The server schedules a requested keyframe on its normal broadcast cadence, using
the single reserved recovery frame without discarding older application debt.
Initial joins and rejoins also require a keyframe. Otherwise the encoder retains
the latest successful baseline and sends a full frame only when the delta
envelope is not strictly smaller in UTF-8 bytes. There is no forced keyframe
interval. Ordered WebSocket delivery and consecutive decoder baselines support
sustained delta chains; pending-send skips consume no sequence. Missing valid
application ACKs still close the socket after the existing six-second timeout,
or ten seconds with oversized debt, so recovery can resume through a fresh
socket. A gameplay ingress budget refusal closes the connection rather than
silently dropping its resync request. Unnegotiated snapshots close with protocol
error.

## Verification

Run from `/Users/johnsolly/code/GeoRoids` (or the integrated checkout):

```sh
npm run test:server
npm run benchmark -- measure codec --revision HEAD --seed 42
npm run benchmark -- measure transport --revision HEAD --seed 42
```

The complete command and artifact contract is in the
[benchmark framework guide](../../benchmarks/README.md). A benchmark checkout
must be clean and committed. Each requested revision is archived and receives
the same benchmark code overlay, with dependency and before/after source hashes
recorded. Transport is a single-revision realtime sample; compare client, server
or codec with `npm run benchmark -- compare KIND --baseline REV --candidate REV`.

The server scenarios in `tests/server/` exercise join snapshots, entity updates,
asteroid removals and unsupported-client rejection over real sockets. On a world
whose game loop is stopped and stepped frame by frame,
`pilots-share-tick-stamped-frames.test.ts` checks that every frame's `tick` equals
the server's frame and never moves backwards, and that two pilots see one tick;
`haulers-tow-rocks-on-a-cable-every-crewmate-sees.test.ts` checks the cable on the
Hauler's row for every crewmate, through a resume and until release;
`ships-and-rocks-trade-momentum-for-every-nearby-pilot.test.ts` checks ship-rock
and rock-rock contacts and the `impacts` message's interest square; and
`veterans-return-to-a-fresh-v4-world.test.ts` checks that a version-3 saved world
starts fresh and the next restart keeps the new one. No automated test covers
protocol decoding, malformed-frame preservation or pickup ownership on its own now. Real-clock late-join and reconnect scenarios were retired because
snapshot-credit expiry could race their assertions.

The current codec measurement uses the original seeded snapshot fixtures and
checks every decoded keyframe and delta against the fixture's expected wire state,
while preserving the original input as a mutation witness. It
exercises shared and staggered recipient baselines at 1, 2, 5, 10 and 25
recipients. Encode/serialize and decode timings are separate. Reported bytes are
UTF-8 application payload bytes from the JSON snapshot envelope, not WebSocket
transport framing. The transport measurement uses two real loopback clients and
an owned child server; its native scheduling is nondeterministic and its server
seed belongs to the server factory. The direct server runner uses two loopback
players.

These measurements describe a fixture and its machine. They do not establish an
optimization result, a supported device or a supported server capacity.

### Archived fixture measurements (2026-09-07)

The table below is retained from the retired snapshot script at the recorded
revision [`54d8c18`](https://github.com/jsolly/GeoRoids/blob/54d8c18d4ce25b3ea6af731582bd615666761a85/scripts/benchmark-snapshots.ts).
It is historical evidence, not output from the current runner. Node 24, 900
ticks, forced GC between warmed runs, and the complete fixture used at that time:

| Measurement                       | Legacy full JSON | Complete full JSON | Negotiated v1 |
| --------------------------------- | ---------------: | -----------------: | ------------: |
| Bytes per tick                    |           31,450 |             32,057 |         8,046 |
| Encode + parse/decode ms per tick |            0.165 |              0.167 |         0.917 |
| Sampled heap growth bytes         |       33,269,120 |         33,278,120 |    33,051,200 |
| Retained heap after GC bytes      |          -21,024 |             35,304 |       203,384 |

That archived run measured 74.4% fewer bytes than its legacy fixture and 74.9%
fewer than its semantically complete full-JSON fixture. It also measured 0.752 ms
more total encode/decode work per tick and retained a decoder baseline. These
percentages describe that old comparison only. Negative retained heap in the
legacy run reflects GC noise, not negative allocation. Sampling does not count
individual allocations, and high-water measurements depend on GC timing.

The decoder retains one detached baseline and returns the application-owned
reconstructed state; a redundant full clone was removed after initial profiling.
Server capture is shared once per broadcast. This single-client encode/decode
measurement does not establish multi-client scaling or phone frame rate.

### Archived shared broadcast work (2026-09-08)

The archived comparison at [`c60859d`](https://github.com/jsolly/GeoRoids/tree/c60859d)
measured an implementation where each broadcast owned one `SnapshotEncoder` per
capability view. The encoder
validates and detaches the current world once, then builds each patch once per
retained baseline state. Recipients still have independent sequence numbers,
backpressure, successful-send callbacks, and resync state. The callback retains
only the delivered state and frame; the encoder cache ends with the broadcast.

Frame selection counts the complete serialized metadata for each recipient,
including changes in sequence-number digits. A size tie sends a keyframe. The
comparison uses JavaScript string length, preserving the previous algorithm;
reported wire sizes use UTF-8 bytes.

A warmed, alternating comparison against the encoder at `c60859d` used 181 moving
worlds, seven samples per implementation, and staggered recipient sequences.
The timed work includes capture, encoding, final envelope serialization, and byte
counting. Decoder equality checks ran outside the timed region.

| Recipients | Previous ms/broadcast | Shared ms/broadcast |
| ---------- | --------------------: | ------------------: |
| 1          |                 0.525 |               0.526 |
| 2          |                 0.769 |               0.488 |
| 5          |                 1.598 |               0.543 |
| 10         |                 3.053 |               0.656 |
| 25         |                 7.361 |               1.014 |

Wire bytes were identical at every recipient count. One-recipient timing was
within run-to-run variation; the archived ten-recipient sample measured about 79%
less preparation time. These are local synchronous CPU measurements, excluding
socket I/O and rendering. Most recipients in this comparison shared their
previous world. Clients stalled on different worlds need separate patches. The
current codec runner covers shared and staggered baselines, but it does not
recreate this archived table.

## Reflective asteroid capability

The required `asteroidInteractions:1` join capability requires snapshot v4 and an
explicit matching acknowledgment. The joined socket alone receives the guest key
in `joined.resumeToken`.

Every current join carries the browser's guest key (`resumeToken`, 64 lowercase
hex), the page's session id (`pageSession`, 32 lowercase hex, also the join's
`id`) and, for a join the player started, `takeover: true`; a malformed key,
page session or takeover is refused with an error. A page that holds its hull (a
pilot who has used neither the ship nor a tool since Enter Universe, or an open menu) adds
`overlayHold: true`, and the server holds the hull, parked and out of harm, from
the moment it arrives until a pose arrives without the hold. A join with no
`pageSession` (a cached older client) whose `resumeToken` is not a guest key,
such as a stored token from before guest keys or one in uppercase hex, names
no pilot and is answered `sessionExpired`, as its own server did. The server names the pilot:
`joined.id` is a server-made `pilot-<uuid>` for a new pilot, never the page
session. A physical gameplay socket close gives the live session a two-second
neutral-input grace. A same-socket rejoin is idempotent, and the key can
atomically supersede an old socket, which is closed with code 4001. After the
live session expires, the saved digest restores the pilot under the same key;
the key never rotates. A new pilot is saved only once it has progress (banked
score, cargo, a purchase, a bought hull paint, silk or salvaged equipment, or a
saved world record that names it, such as survey credit or a downing): one
that leaves, or whose grace runs out, before then is kept in memory and
resumed by its key for `PILOT_HOLDER_MEMORY_MS` (124 s), then forgotten, and
its key then names nothing. A key that names nothing makes a new pilot under it;
only a join with no `pageSession` (a cached older client) is answered
`sessionExpired` for such a key, as its own server did, so that client joins
again without a key under a fresh id and no pilot is made for the id it would
reject. A key that two saved rows share (copied data) names neither and is
refused with an error, never a new pilot. A key naming a pilot on a socket
already carrying another pilot is `conflict`, even a held pilot's; a held
pilot's own reconnect hears the retryable `restarting` before any `elsewhere`. An
automatic join (no `takeover`) for a pilot another page holds is `elsewhere`
until that holder's socket has been gone `PILOT_HOLDER_MEMORY_MS`; a join with
no `pageSession` (a cached older client) is `conflict` while a current page
(one that sent `pageSession`) holds the pilot, connected or gone less than
`PILOT_HOLDER_MEMORY_MS`; an older holder never blocks it, connected or not,
as on main, because an older client sends a new id on every join. Every refusal is `resumeRefused` with a
`capacity`, `conflict`, `restarting` (a pilot held after a failure the server
is about to restart on) or `elsewhere` reason; the key stays valid and the
browser keeps it. On 4001 or `elsewhere` the browser stops, shows that the
pilot is playing in another tab with a Play here button, and never reconnects
on its own; Play here is a player join that takes the pilot back. A menu join refused on its own socket ends at the
title screen at once, which says why beside the pilot's name. An automatic reconnect,
including a menu join whose socket dropped before `joined`, counts the refusal
as a failed attempt and keeps backing off, showing why until an attempt fails
for another reason; when the run is exhausted it reaches the title screen, which
says why if its last attempt was refused. The browser announces a
reconnect only when the resumed join completes (`joined`, then the pilot's first
world), not when its socket opens, and a run keeps its attempt count until
then, so sockets that open and drop before `joined` still exhaust it. It acts
on `resumeRefused`, or an older server's `sessionExpired`, only as the answer to
a join pending on that socket; a stray one is logged and ignored. An older
server's `sessionExpired` answers a key it never issued: the client joins again
without the key and stores the key that server makes. Unknown refusal bodies fail
the join. Railway and Vercel deploy independently, so a cached older client
that predates `resumeRefused` ignores it and waits out its 10 s join timeout;
that window is accepted, with no capability flag, because the protocol has no
opt-outs. Leaving preserves
progress; a world started over (a changed `WORLD.generation`, or another
`GEOROIDS_WORLD_PATH`) forgets it, and the same key then makes a new pilot. The browser stores its guest key locally; see
[pilot identity](../persistent-world.md#pilot-identity). Unsupported joins are rejected before a pilot is created.

A join the server refuses for any reason but a resume's is answered
`{type:"error",data:<text>,refusal:<reason>,timestamp}`. `data` is the server's
own text, for logs; the page never matches it. `refusal` is one of:

- `name-taken`: another live pilot flies under that name, whatever its capitals.
- `name-invalid`: the name is missing, too long or has no usable character.
- `capacity`: every seat is taken.
- `restarting`: world storage failed, or a failure holds this pilot, until the
  restart that follows.
- `outdated-page`: the join lacks a required capability or is not one this
  server can read; a reloaded page sends one that is.
- `saved-pilot`: saved rows share this guest key, so it names none of them.
- `conflict`: the socket already carries a pilot.
- `fault`: the server failed while it handled the join.

A pilot who chose Enter Universe reads one sentence for the reason at the title,
beside the name field (`joinRefusedText` in `src/ui/networkStatus.ts`), with no
disconnect banner or connection-lost cue: no game was lost. A refusal that ends an
automatic reconnect lost one, so its banner gives the same sentence with the cue. An
`error` that answers a pending join with no known `refusal` reads as `fault`. An
`error` outside a join never ends play; a server whose storage failed names
`restarting` on it too, and the page ignores the name. A browser cannot read a refused WebSocket upgrade, so a page turned away with HTTP 426 says it cannot
connect, beside the update notice.

Optional asteroid `phenomenon` metadata is preserved on first creation and
complete/delta updates. `playerProjectiles` carries stable process-unique shot
IDs, geometry, bounded fractional energy, bounce count, and age. The client
flies each keyed row's bolt itself (`src/network/prediction/boltMotion.ts`). A shot leaves the
muzzle, a third of the hull's radius out from the hull, and a plain rock anywhere between the two, or
around the muzzle, swallows it at once whichever way it points (`rockBeforeMuzzle` in
`shared/boltFlight.ts`). Cargo in tow or burning under a boost lets every bolt by, there as in
flight. Around a muzzle inside a mirror, only the nearest face can throw the shot
back, and only when the shot heads in. Reflection energy uses finite
numbers in [0,8]; sequences, epochs, and bounce counters remain integers. Core
upgrades carry bounded charges and expiry.

Player poses use server motion epochs and monotonically increasing input
sequences. During reconnect handoff, ordinary movement packets cannot overwrite
position, velocity, or other authoritative movement state. The browser takes the
resumed row's position and velocity once and flies on from there in the new
epoch; the first reachable pose the server accepts frees it. Server time and kit speed bound all subsequent free poses.

## Contour Lock

Movement poses carry `contourLock: {height, direction}` or `null` to release.
Capture requires a valid terrain gradient within 48 units of the selected level.
Height and direction stay fixed until release; the server judges each pose as one
step along the rail or in toward it ([above](#wire-contract)). Speed and displacement
remain bounded by the kit cruise speed and server-time movement credit.
The shared guidance and limits live in `shared/contourLock.ts`.

Snapshot motion acknowledgments protect newer local capture/release input from
older echoes. A new authoritative epoch rebases the lock along with the pose.
Menus, death, pipe travel, any collision, knockback, and disconnect release the
lock. A rock ends it only with a blow from one too heavy to shoulder: one rule on
both sides (`contactStrikes` and `hullShoulders` in
`shared/physics/shipContact.ts`), so a hull the rail is already carrying clear of
a rock it touches rides on. A blow under protection
also releases it without removing protected health. A movable rock of at most
`SHIP_CONTACT.SHOULDER_MASS_SHARE` of the hull's fitted mass is shouldered off the
line instead: it takes its share of the blow, breaks and hurts the hull as in any
ram, and the rider keeps the along-rail part of the speed the blow left it
(`shoulderedSpeed`) and builds the rest up again on the rail's own engine. The
server sends no kick for it, and a rock broken this way pays no points, shard or
drop. The blow costs half a ram's damage (`IMPACT.SHOULDER_HARM`), a rock nearly
as heavy as the hull rides it out (`IMPACT.SHOULDER_GIVE`), and any that does
leaves the line sideways at `SHIP_CONTACT.SHOULDER_SLIP` or faster. A pose that
names a heavier rock but keeps claiming its rail is kicked off it. Lasers pass through invulnerable hulls without breaking the lock; direct
crew shots also pass through without contact. A
release itself changes no speed; the next flight step caps it back to ordinary contour
cruise, except for server-owned knockback.
There is no charge, recharge timer, or cooldown; pilots may capture again immediately.

A rider also sends out a wave (`shared/rideWave.ts`): on the pose that locks on and
on the first pose of every second after, each loose rock the ride is about to meet
takes one change of velocity off the line. Nothing on the wire names it. The server
derives each beat from the poses it accepts (`server/core/RideWaves.ts`) and rows
carry the shoved rocks as they carry a rammed one; the rider's page derives the same
beats from the poses it sent and repeats those the server has yet to acknowledge
(`RockMotion.notePoseSent`). Letting go and locking on again never brings a beat
sooner than a second after the last. The held brake is the pose's own
`thrusting: false` with a slower step along the rail.
A combo of hops ends after `CONTOUR_BRIDGE.comboFrames` flown steps without one, counted by
the browser as it flies them and by the server from pose sequences, so a link that holds a
pilot's poses never makes a fourth hop look early. The server counts no more of those steps than
it saw time for: what the link was behind at the last hop, the usual jitter lead and the time since,
so a page that numbers its poses further on settles nothing. A refused pose keeps the combo.
The browser does not offer a capture that a rock would end within the ride's first 6 frames,
before the pilot saw it: it flies those frames ahead with the same rail step, rocks and rule.
A lock beside a rock the line leads away from is offered and holds.

## Asteroid belt

`beltRecovery` lists imminent belt replacements with `slot`, `position`, `size`
and absolute `recoverAt` time. An empty list clears warnings. Clients draw a
non-colliding amber ring before the authoritative replacement appears.

Belt spiders share `spiderField.spiders` with terrain spiders. Their `crawler`
object contains `hostId`, the surface `anchor`, phase (`crawling`, `winding`,
`lunging`, `recovering` or `escaping`) and normalized `progress`. Position, health and
attack targets remain server-owned. Clients render rock-occluded crawlers as
faint silhouettes, rather than exposing a shootable target through cover.
`beltCrawlerHealth` on an asteroid carries persistent occupant health; parallel
`beltCrawlerIds` retain identity when a spider transfers to another host. Zero
health entries prevent revival on sector reload. During `escaping`, `hostId`
and `anchor` identify the destination, while `position` follows the visible leap.
This phase covers both pursuit hops between living rocks and escapes from a
destroyed host. The client folds the legs instead of drawing feet attached across
the gap.

## Activated cooperative campaign

The snapshot version does not change for it. An activated campaign additionally requires
`cooperativeVersion: 1` in the join body; older clients are refused before an
actor is created. The shipped client, benchmark pilots and production sanity
advertise this capability. It is not a client-controlled activation switch:
the authoritative world must already have its reviewed additive schema activated.

Snapshots advertise `cooperativeActive` and an optional `campaign` containing
nearby hive states, commissioned/cleared identities,
nearby supply stock, current UTC hazard phase and nearby meteors. A meteor row carries its
`id`, `position` and `velocity` (world units a tick); it never turns or slows, so a client
carries it to its own hull's tick between frames (`src/network/meteorField.ts`). Hive and meteor
rows are filtered for each recipient's existing world-interest area. Campaign
objects use ordinary replacement/clear patches. Ship rows carry nullable
`downedUntil` and `rescue`; identified physical asteroids may carry
`supply` provenance/value. All fields pass the public DTO validator and survive
keyframes, deltas and clears.

`crewAction` is distinct from heartbeat `ping`: its authenticated owner can
hold/release a revive, give up while downed or withdraw a physical supply
shipment while eligible inside a stocked lit furnace. Clients cannot send
restoration totals, clear flags or hazard damage. Restart
reloads the persisted world state; reconnect uses the existing private
resume-token path. See [migration operations](../cooperative-migration.md).

Player-placed crew signals are retired without a capability change. A server
without them no longer sends `crewSignal`, which older clients validate as
optional, and answers an older client's `signal` action with an
`Invalid crew action` error and no state change. A newer client ignores the
`crewSignal` key an older server still sends, because row validators check only
the keys they list. Either deploy order is safe; only an older tab's signal
buttons stop working.

The retired Deep Scanner removes `campaign.projectValue`, also without a
capability change. A newer client ignores the key an older server still sends.
An older client's campaign validator requires it, so against a newer server
that client rejects every frame carrying `campaign` and cannot play until it
reloads the current client. A saved world that still holds the project's row
fails to load until it is removed
([A leftover Deep Scanner row](../cooperative-migration.md#a-leftover-deep-scanner-row)).

The retired AI Raider narrows `botRole` to `worker`, also without a capability
change. An older server spawns a raider beside every pilot, and a newer
client's entity validator rejects a frame carrying `botRole: 'raider'`, so
against an older server that client stalls whenever a raider is in interest
range. Neither deploy order is safe for this release: a newer client stalls on
an older server's raiders, and an older client rejects a newer server's
campaign frames. Land the client and server together, back to back, and expect
tabs opened before the release to need the consent-based update.
