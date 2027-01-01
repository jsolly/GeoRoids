# Belt passes per frame

An ordinary 60 Hz frame walks the awake asteroid belt exactly once, in
`AsteroidManager.updateMotion`, because every awake rock steps its position,
rotation and boost each frame. Nothing else may walk it per frame: every other
concern is rare enough to reach its own rocks directly.

One frame in sixty costs more, on the cadence AGENTS.md sanctions for work
leaving the loop. Two blocks land on it together:

| Block                          | Belt copies | Where                                                                   |
| ------------------------------ | ----------- | ----------------------------------------------------------------------- |
| `AsteroidField.advanceRegions` | 3           | one in `RegionalAsteroidField.update`, two in `sleepDistantSectors`     |
| `WorldCheckpointer.checkpoint` | 4           | two in `RegionalAsteroidField.checkpoint`, two in `sleepDistantSectors` |

`AsteroidField.ensure` remains the immediate entry point for joins and
resumes; periodic frames call the field owner directly. Only an arrival
(`WorldPause.arrived`, always between frames) reaches it outside that cadence:
a removal never does, so a pilot dropped inside a frame while others stay
online, or the AI worker the fleet retires when no pilot is connected, costs
that frame nothing beyond its own passes. The retired guard below pinned both
departures, the first on an ordinary and on the once-a-second frame.

The one other frame that costs more is the frame inside which the last pilot
leaves: a stale connection dropped by the stale sweep, or a closed
socket whose reconnect grace expires in the motion step. The world pauses after
that frame's last step, and the pause's full checkpoint adds its 4 copies
after the frame's single motion pass; every paused frame after it walks
nothing. When that frame is also the once-a-second frame, the pending pause
skips the cadence checkpoint, so the frame still pays for one checkpoint (4
copies), never 8. That is a departure's cost, not a recurring one; the retired
guard below capped it at one checkpoint on both kinds of frame (a ceiling, like
the once-a-second guard, so a cheaper checkpoint still passed), and a retired
unit test pinned the order.

So the once-a-second frame costs **7 belt copies and 8 passes in production**, and 3 copies
in a fixture with no `WorldPersistence`, because
`WorldCheckpointer.checkpoint` returns early without one. Both numbers were pinned, each against the world shape that
reaches it: an earlier version of this note claimed only the first three, and
the guard could not see the rest because its world had no persistence.

A unit test counted the walks and the whole-belt copies a frame makes, through
belt-traversal instrumentation. A second full-belt walk in an ordinary frame,
any `getAllAsteroids()` call inside one, or a changed copy count on the
once-a-second frame all failed it. It measured a whole second in both world
shapes, so the sector frame could not hide a new per-frame pass, and it counted
the rows the frame reaches **through the tracked sets** as well, so a set that
quietly grew to belt size was not invisible. That guard, its instrumentation
and the related unit tests were retired with the unit suite on December 15,
2026; no automated test counts belt passes or copies now, so review must.

Note the scope. `AsteroidManager` holds only the rocks in awake sectors, so a
belt walk is local work that grows with nearby pilots, not with the saved
world; no automated test pins that bound now. The cost removed below was redundancy on top of a mandatory pass,
not a walk over the stored world.

## What changed: boosted cargo

`tickAbilities` and `processFurnaceDeliveries` each called
`AsteroidManager.getAllAsteroids()` — `Array.from(this.asteroids.values())` —
every frame, then used the copy at one place apiece: a filter for
`boost.phase === 'armed'` and one for `'burning'`. A frame cost two belt walks
and two throwaway belt-sized arrays to service a case that is normally empty.

`AsteroidManager` tracks the ids of rocks carrying a boost and exposes them as
`boostedAsteroids()`. Both consumers read that instead of the belt.

## Why a tracked set is safe here

`boost` is written in several places, including `shared/shipAbilities.ts`,
which reaches a rock as a plain body and has no manager to tell. A set that
could miss a burning rock would silently stop furnace deliveries, so the set
is deliberately a **superset**: it may name a rock whose boost was since
cleared, and `boostedAsteroids()` prunes those as it yields. Only a missing
entry is a defect, and each way a boost can appear has a home:

- **Admitted mid-burn** — a saved world, a supply shipment or a split arrives
  with `boost` already set. `addAsteroid` notes it. A standalone
  `engine.furnaceDeliveries.advance()` call depends on this: it runs no motion
  pass.
- **Armed or ignited in place** — `shared/shipAbilities.ts` writes `boost`
  onto a live row. Its one production caller is `ShipAbilityManager.use`, which
  calls `noteBoost` for the rock just latched and the one left burning. This
  mirrors `refile`, the manager's existing convention for geometry written in
  place.
- **Edited through the manager** — `updateAsteroid` notes it.
- **Anything else** — `updateMotion` already reads every rock's boost to tick
  it, so it adds untracked ones for free. A future write that forgets to
  announce itself costs one frame of delay rather than a lost delivery.

Removals need no announcement: they only make the set a larger superset.

The crawler set is maintained at the same points, from the rock's id and
`beltCrawlerIds`. Two of its points deserve naming:

- `updateAsteroid` keeps both sets because it applies an arbitrary row patch;
  no caller passes `boost` or `beltCrawlerIds` through it today, but a method
  taking `Partial<AsteroidData>` has to stay right for the one that does.
- The crawler half of the `updateMotion` backstop is **not** redundant with
  admission, and its comment says so. A crawler transferring onto a non-native
  rock is written straight onto that row by `BeltCrawlerManager.transfer`, and
  nothing announces it. Drop that line and the rock is never named again once
  a population-limit dip drops its body — `setPopulationLimit` runs every
  frame while a cooperative campaign is active — so the crawler is silently
  lost while its row still carries a live wound.

### What the guard rejects

Recorded before the guard was retired: measured by deleting each line on its
own and running the guard, rather than reasoned about. Do not restate this as a count; a count is what drifted twice
before. Each row is the case whose failure you will see.

| Maintenance point                          | Rejected by                                      |
| ------------------------------------------ | ------------------------------------------------ |
| `addAsteroid` boost add                    | a rock admitted mid-burn                         |
| `addAsteroid` crawler add                  | a belt crawler on its native slot                |
| `updateAsteroid` → `noteBoost`             | a boost set through the manager                  |
| `updateAsteroid` crawler add               | a combat frame reaches a crawler host            |
| `removeAsteroid` `boosted.delete`          | a delivered rock stops costing                   |
| `removeAsteroid` `crawlerHosts.delete`     | a belt four times larger                         |
| `updateMotion` boost backstop              | a boost written straight onto a tracked row      |
| `updateMotion` crawler backstop            | crawler rows written straight onto a tracked row |
| `ShipAbilityManager.use`'s `noteBoost`     | an owner dies; a belt four times larger          |
| `hostsToVisit`'s body union                | a migrant keeps crawling (crawler suite)         |
| weakening: boost add made unconditional    | a belt four times larger                         |
| weakening: `hostsBeltCrawlers` always true | a belt four times larger                         |

The last two matter because they are how a set grows without any line being
deleted. They are caught because the instrumentation counts the ids each
tracked-set read **considers**, not the rows it yields: a stale id is pruned
before it is yielded, so counting yields would have missed exactly the growth
that makes these sets cheaper than the walk.

### What the guard does not reject

| Point                         | Why                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| `boostedAsteroids`' prune     | masked by `removeAsteroid`'s delete; the pair is rejected, neither half alone            |
| `crawlerHostAsteroids`' prune | masked the same way by `removeAsteroid`'s crawler delete                                 |
| `noteBoost`'s `else` delete   | the superset tolerates the stale id until the next read prunes it                        |
| `clearAsteroids`' two clears  | reached only by the benchmark arrangement (`prepareDiagnosticWorld`), never from a frame |

These are superset-shrinking hygiene: dropping one cannot lose a game action,
because the invariant is that only a _missing_ entry is a defect. What they
protect is the bound, and the masking is why a pair test rather than a line
test is what pinned it.

## The active body set

Rocks collide with each other (`shared/physics/`), but the pair tests never
walk the belt. `BeltPhysics.advance` runs right after `updateMotion` and asks
`AsteroidManager.collideAwake` to resolve contacts for the rocks in its
`awake` set (`ActiveBodySet` in `shared/physics/activeBodies.ts`). A rock joins
the set when it comes within `PHYSICS.WAKE_RADIUS` of a hull (refreshed every
`PHYSICS.WAKE_REFRESH_FRAMES`, through the same index), when a hull or cargo
contact touches it, when a rock-on-rock contact reaches it mid-pass, when it is
born as a fragment, and when it is added, edited or re-filed while awake or
beside an awake rock. It leaves the set `PHYSICS.SLEEP_FRAMES` after it was
last woken or touched anything, and removals forget it at once. Iteration
follows wake order, so the same history resolves the same contacts in the same
order. Every other rock still drifts in the one motion pass and simply skips
pair tests; two sleepers that meet pass through each other.

An awake rock does not search the index every frame. It keeps a neighbour list:
every rock within `PHYSICS.SCAN_MARGIN` of its circle when the list was built,
found through `AsteroidSpatialIndex.visitNear`, a list-free walk of the cells
its circle touches. Each frame it tests only that list and spends the margin by
twice the fastest rock's travel in the belt pass (`updateMotion` records it
while it sheds excess speed), and by twice its own share of any contact's
position correction; once the margin is spent it lists again, because only then
can a rock outside the list have reached it. A hull or cargo push, an edit or a
fresh wake spends the margin outright. The margin also drains by at least
`2 × SCAN_MARGIN / SLEEP_FRAMES` a frame, so every list is rebuilt at least
twice while its rock stays awake, however slowly the belt drifts. A resting
contact that neither pushes nor separates reports nothing and moves nothing.

In the busiest generated field (seed 42, sector (-1, 11), 327 deposits) with
four pilots weaving through it, about 690 rocks are awake, each lists about
five neighbours, and about 48 lists are rebuilt a frame. Measured over five
interleaved runs of 2,100 frames against the tree without rock contacts, the
median server-frame p95 went from 2.89 ms to 3.21 ms and the mean from 1.73 ms
to 2.04 ms.

So the pair work grows with the rocks around pilots, never with the belt
behind them. The retired unit guard counted it the way it counted the tracked
sets: the size of the active set each time `collideAwake` ran (including
sleepers a contact woke during the pass), which had to stay at or below the rows
the frame started with, cost exactly the same on a belt four times larger, and
leave the rocks a pilot flew away from asleep `SLEEP_FRAMES` plus one refresh
later. No automated test guards the active-set bound, the database staying out
of contact frames, or distant rocks staying unread now, so review must.

Hull, cargo and hull-to-hull contacts stay in `ContactCombat`, as before:
they start from the pilots, not the belt.

## Obstacles that shaped this

Two designs were tried first and rejected.

**Collecting boosted rocks during the existing motion pass** looked free,
since that pass already calls `tickAsteroidBoost` on every rock. It fails on
both consumers rather than one. `tickAbilities` runs _before_ `updateMotion`
in `advanceOneFrameInternal`, so it would read a one-frame-stale list, and the
since-removed test-only `advanceCombatFrame` skipped `updateMotion` entirely to
drive death and respawn without moving the belt. `FurnaceDeliveryManager.advance` runs after the motion pass
but was called on its own by unit scenario tests, which would then have seen no
list at all. A set maintained at each mutation point has no frame ordering to get
wrong, which is why it replaced the per-frame collection.

**Inverting the burning scan onto the furnaces** — query rocks near each
furnace instead of filtering the belt — would need no new invariant, because
the spatial index is already maintained. It was rejected because frontier
furnaces and civic modules accumulate as a world is settled, so the work would
grow with world progress, and `FurnaceField` exposes no bounded enumeration.

## What changed: belt crawlers

`BeltCrawlerManager.advance` walked `spatialIndex().values()` every frame, in
`advanceSpiderField`, to find hosts where `beltCrawlerIds` was set or the
deterministic belt slot was a multiple of six. The caller now selects those
hosts and passes them in, from a second tracked set on `AsteroidManager`.

Membership follows the rock's id and `beltCrawlerIds`, neither of which motion
changes, so the set is settled at admission and never re-derived per frame.
That matters: the slot test is a regex on the id, and running it for every
awake rock on every frame was part of the cost.

`shared/beltCrawler.ts` now owns the rule as `hostsBeltCrawlers`, with the
stride named `BELT_CRAWLER.NATIVE_SLOT_STRIDE`. It had been an unnamed `% 6`
in two places.

The one way a rock becomes a host out of band is a crawler transferring onto
it — `transfer` calls `initializeHost` on a destination found by a local
spatial query. That needs no announcement: the transferred body is in
`this.bodies`, so `advance` visits the caller's candidates **plus the rocks its
own bodies sit on**. The crawler manager keeps that invariant to itself
instead of pushing a notification contract onto its caller.

Order is preserved. The set is keyed by id and `Set` iteration follows
insertion order, which matches the belt map's, and body hosts are appended.
Appending cannot change which crawlers get created at
`BELT_CRAWLER.MAX_ACTIVE`, because a transferred crawler already has its body;
the population limit only gates creating one. No automated test covers that
limit now.

## What changed: break fragments

Break fragments ([asteroid interactions](../asteroid-interactions.md#break-fragments))
are rock rows in the belt, so they drift in the one motion pass and collide
through the active set like any rock; they add no belt walk. Their lifetimes
run from a third tracked set, `RockFragments` on `AsteroidManager`: each frame
`advanceFragments` visits only the live fragments, returns at once when there
are none, and re-files a fragment in the index only on the frames it shrinks.
The set is bounded by `FRAGMENT.WORLD_CAP`, and a break counts its sector's
share by walking that set, never the belt, so the work is at most a hundred
rows however large the belt grows.

Measured on a staged scene of 160 rocks with one break every 8 frames, timing
`GameEngine.advanceOneFrame` over 1,500 frames, two runs each: p95 0.525 and
0.617 ms before fragments (and the contact, tow and prediction changes that
landed with them), 0.578 and 0.747 ms after, 10% and 21% more.

The motion pass re-files every rock each frame, so `AsteroidSpatialIndex`
keeps each rock's hull radius on its entry instead of re-measuring the outline
on every move: `move` only re-files a rock whose position changed, and `refit`
re-measures one whose size or outline changed (`AsteroidManager.refile`,
`updateAsteroid` and a fading fragment). Code that edits a live row's size or
outline in place must go through one of those.

The once-a-second frame keeps its 7 copies: `sleepDistantSectors` and
`RegionalAsteroidField.checkpoint` set fragments aside inside the walks they
already make, dropping a sleeping sector's fragments and saving none. No
automated test counts this either, so review must.

## Still open

The once-a-second frame's 7 copies hold the remaining duplication.
`RegionalAsteroidField.update` scans for `boost?.phase === 'burning' || probe`
and `sleepDistantSectors` scans again for `probe`; `checkpoint` scans a third
time for `burning` alone, which `boostedAsteroids()` would answer directly.
The probe half would want its own tracked set, and the two sector partitions
need a full walk by nature.

It is left alone: once a second is a twentieth of a per-frame cost, it is a
different module. The retired guard above pinned both counts; nothing does
now, so review must keep either from growing quietly.

Also deferred, with reasons:

- `BeltCrawlerManager.hostsToVisit` reads `body.host` directly where the
  module's other reads go through the injected live-host resolver. It dedupes
  by id with the caller's rows first, so a live row always wins over a stale
  one, and `advance` already drops bodies whose host is missing or dead.
- `crawlerHostAsteroids` copies its id set before yielding, and its one
  consumer drains it immediately — a second copy of a small set. The copy
  stays because it makes the walk safe to prune during, which the two prune
  rows above depend on.
- `AdvanceOptions.hosts` is one-directional and enforced nowhere. Extra rows
  are harmless, because `advance` re-checks `hostsBeltCrawlers`. An
  under-supplied list is not: a native-slot rock whose body does not yet exist
  would never spawn its crawler, and nothing would detect it.
- The instrumentation installs its wrappers on the manager instance, not on
  `AsteroidManager.prototype`, so a throw part-way through installation leaves
  one dead engine's own properties patched rather than the shared prototype.
