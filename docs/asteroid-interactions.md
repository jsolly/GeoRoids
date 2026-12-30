# Reflective asteroids

Reflective metal clusters are part of the shared asteroid field. Fire normally
with **Space**; the ordinary controls remain available while a shot is in
flight. There is no asteroid selection or tool mode.

A Hauler presses **E** to attach to a nearby asteroid and tows it at the cable's
original length. Press **E** again to release it. Attached cargo cannot damage its
Hauler or be destroyed by crew lasers. Other asteroids remain dangerous; crew
hulls bump gently off each other without damage. Tow surveyed cargo into a
furnace to award the Hauler and each contributing Scout. Construction
attribution does not change personal payouts.

## Contacts

Every contact between a ship, a rock and towed cargo is a physical one, solved
by the shared core in `shared/physics/`: circle bodies whose hit radius is the
drawn size, mass from material density × size² (`MATERIAL_BODIES`) or the ship
kit and hull frame (`ShipKit.mass`; a Hauler outweighs a Scout, a Bastion frame a
stock one), restitution and friction per
material, and an impulse with Coulomb friction, so a glancing knock spins both
bodies (`resolveContact`). A pilot's own browser resolves the hull's contacts at
once and the server repeats each one from its poses
([ship-on-rock contact](protocol/snapshot-v4.md#wire-contract)). Speed and spin above the belt's natural ceilings bleed
off each tick on both sides (`shedExcessMotion`).
A blow may throw a hull faster than its engines fly it, but they never push it
past their own top speed on its heading (`Ship.fastestUnderThrust`), so a Hauler
leaning on a rock drives it at the Hauler's pace, not ever faster.

What a blow does is read from the speed change each body felt
(`shared/physics/impact.ts`): a hull takes `DAMAGE.ASTEROID_COLLISION` past
`IMPACT.HULL_HARM` and twice that past `IMPACT.HULL_CRUSH`; a rammed rock
shatters past its material's `IMPACT.ROCK_BREAK`; and towed cargo smashes itself
and what it hit when the blow carries `IMPACT.CARGO_SMASH_IMPULSE`, scored to the
towing Hauler, with a `smash` impact event. Impulse, not speed change, decides a
smash, so a heavy rock flung on its cable breaks what a light one only bounces
off. A colossal deposit never shatters from a blow.

The tow cable is a damped spring (`shared/physics/towSpring.ts`): past its rest
length it pulls `TOW_SPRING.STIFFNESS` per px of stretch plus
`TOW_SPRING.DAMPING` per px per tick of separating speed, on the pair's effective
mass, capped at `TOW_SPRING.TENSION_CAP`. The impulse is equal and opposite,
split by inverse mass, so cargo swings and settles behind its Hauler and a heavy
rock holds the hull back. Towed cargo sheds `CARGO_DRAG / (density × size)` of its
speed a tick. A cable asked for more than its cap once stretched
`TOW_SPRING.SNAP_STRETCH` past its rest length snaps. The cap sits above every
steady pull a Hauler's engines make, so a full-thrust pull on a moored bumper
holds, and a slack line yanked at open-field cruise, even at the top speed of a
run along the contours, stops the hull short of the snap; a Hauler sprinting a contour rail away from a moored bumper runs the
slack out faster than the cap can stop it, and that line snaps.
The server runs the spring
in `ShipAbilityManager` before the belt step, against the hull its pilot's
browser flew on that tick (`PlayerMotionService.flownHullInto`), so only the
cargo moves there; the browser runs the same step for its own cable
(`RockMotion.tow`) and flies the hull's share on its next step (`Ship.towPull`),
or drops it on a frame the server carries the hull, so a ride never banks pull
that lands all at once when the pilot flies again. On a contour rail the pull is
taken from the speed along the rail first and the guidance then turns the hull at
the speed that is left (`Ship.railVelocity`), the way the server judges the step,
so a hull its cable holds nearly still crawls in to its rail and keeps it. Cruise reads speed along the
nose, never the length of the velocity, so a cable that draws a hull backward is
met with thrust forward and the moored hull settles.
A fresh cable and a snap each reach nearby pilots as a
[`towEvent`](protocol/snapshot-v4.md#wire-contract). Furnace delivery keys off
the cargo: towed cargo that enters an intake is delivered, and cargo a cable let
go of while moving faster than `TOW_SPRING.SLING_MIN_SPEED` stays its crew's for
`TOW_SPRING.SLING_FRAMES` (`FurnaceDeliveryManager`). `ContactCombat` resolves hull,
cargo and hull-to-hull contacts; `BeltPhysics` resolves rock-on-rock contacts
right after the belt pass. Every contact hard enough to see becomes an
[`impacts` event](protocol/snapshot-v4.md#wire-contract).

Rock-on-rock pairs run over a bounded active set, not the belt
([belt passes per frame](performance/belt-passes-per-frame.md#the-active-body-set)):
rocks within `PHYSICS.WAKE_RADIUS` of a hull, rocks something touched or moved,
and new fragments. A rock nothing has woken for `PHYSICS.SLEEP_FRAMES` falls
asleep and drifts through other sleepers until something wakes it. Each awake
rock tests only the neighbours it listed within `PHYSICS.SCAN_MARGIN` of its
circle, and lists again once drift could have used up that margin.

## Break fragments

A rock of radius `FRAGMENT.MIN_PARENT_SIZE` or more throws a ring of tumbling
fragments when it breaks (`shared/physics/fragments.ts`). Each starts on the
parent's rim at its own heading with the velocity that point of the spinning
parent had (drift plus spin × lever arm), the parent's spin, an outward
`FRAGMENT.BURST_SPEED` and a signed `FRAGMENT.TUMBLE`; the ring is even, so the
pieces carry exactly the parent's drift and spin between them. No random draw
is involved, and the server names them from its own counter (`fragment-N`).
Fragments are ordinary rock rows with a `fragment` marker, so they collide
with rocks, ships and each other through the same contact solver and reach
every pilot within `WORLD.asteroidInterestRadius` in the snapshot like any
rock. Both sides bleed `FRAGMENT.LINEAR_DRAG` of their speed and
`FRAGMENT.ANGULAR_DRAG` of their spin a tick after the belt step
(`stepRockMotion`), so a fragment settles; over its last `FRAGMENT.FADE_FRAMES`
it shrinks to `FRAGMENT.FADE_FLOOR`, and the server removes it on the
`expiresAt` frame its marker names, `FRAGMENT.LIFETIME_FRAMES` after the break.
A late pose, or a page that flies behind the server, meets rocks as they stood
ticks ago; a fragment is there to be met only from its break until `expiresAt`
(`rockThereAt`), since run back further it would cross its siblings and whoever
sat on the far side of the rock. A page flies ahead of the server as well, so it
works out a crumbling fragment's size for the tick it draws (`fragmentSizeAt`)
rather than wait to hear it: at 150 ms the newest row is nearly 4 px too big.

`server/core/RockFragments.ts` owns the live set: at most
`FRAGMENT.SECTOR_CAP` in the broken rock's sector and `FRAGMENT.WORLD_CAP` in
the world, so a burst of breaks throws fewer pieces, then none. A fragment
holds no ore and pays no points or loot when shot or rammed, never breaks into
more, cannot be harpooned, coupled, probed, crawled onto or claimed by a
spider, and is never saved: a checkpoint skips it, a sleeping sector drops it,
and a saved sector holding one is rejected at load. Smaller debris, dust and
sparks are the browser's own: every `asteroidDestroy` carries `debris` (the
broken rock's drift, spin, size and material), and the break burst drifts with
the rock. It also names the pilot whose shot, ram or cargo broke the rock
(`breakerId`; absent on a furnace intake), so each page knows whose break to
sound in front.

## Reflective clusters

Flat, faceted metal clusters reflect shots from their actual polygon faces. Each
bounce increases the shot's energy and charges the rock it hits. A rock breaks
when its stored energy fills, or when a shot reaches its energy, bounce, or
lifetime limit. Reflection follows the server's authoritative collision result;
the client does not offer a selection-dependent path preview.

Direct crew shots leave every crew ship unharmed, including
the shooter. After a bounce off a wall, reflective face, or court panel, the same shot
becomes a ricochet that damages any hull it then hits and is consumed. A broken reflector leaves ordinary salvage. Shots, damage, and collection belong to the shared
world, so reconnecting does not replay rewards.

## Surge rocks

`shared/surgeRock.ts` owns every surge rule. `sectorDeposits` marks one
undecorated slot in one sector of `SURGE.sectorPeriod` with the additive
`surge: true` key, using a pure sector hash and no random draws,
so other slots keep their seeded properties; the marker saves with the sector's
rows and a regrown slot is a surge rock again, while split fragments never
inherit it ([release skew](protocol/snapshot-v4.md#coordinated-code-release)).
Breaking one (laser, ram, towed impact) reaches `AsteroidLifecycle.afterDestruction`, which ignites a ring in
`server/core/SurgeRings.ts`; furnace intake is consumption and releases none.
Each frame the front grows `SURGE.ringSpeed` up to `SURGE.maxRadius` and pushes
every human pilot whose hull it crosses outward once, capped at
`SURGE.maxShipSpeed`, through `PlayerMotionService.kick` — the same motion
kick a hull bump uses: the pilot's browser adds the velocity change from the
next snapshot and keeps flying, with no new epoch and no snap. Only `getHumanPlayers` is read, so bots are never considered, and
the motion service refuses dead, exploding or respawning ships. Pilots in an
overlay hold (map or tool picker open, and every furnace ride, which holds the
overlay until it ends), on a contour-bridge glide (`contourTransit`), or
within `SURGE.rimGuard` of the world edge are skipped. The work is rings ×
pilots; it never walks the belt or touches the disk. Rings are memory only:
pausing, a world reset and a restart drop them. Pilots inside the interest
square receive one `surgeRing` event (`SurgeRingEvent`) and draw the band with
`src/rendering/surgeRingRenderer.ts`.

## Ricochet Court

One permanent court northeast of Town Square uses the fixed segments in
`shared/ricochetCourt.ts`. Client prediction and authoritative lasers fly every
bolt with one function (`flyBolt` in `shared/boltFlight.ts`), which queries that
geometry through `shared/laserSurface.ts` and resolves the nearest thing hit. The panels reflect from either side
without changing shot energy or speed. They never participate in ship or
asteroid collision and require no persistent records or protocol additions.
The court is a public landmark on both maps; ordinary protection, ricochet
friendly fire, bounce limits, and shot expiration still apply.

## Multiplayer protocol

Every pilot uses snapshot v4 with `asteroidInteractions:1`, acknowledged by the
server with a private resume token. Unsupported clients cannot join. The server
owns projectile collisions, and clients fly the keyed projectile rows themselves.
Reflective phenomena are generated with each world sector and persist with its
deposits across restarts. Private resume tokens recover a
browser's bank, cargo and purchase receipts across disconnects and server restarts.
Tokens appear only on the joined socket, not in the common public world. Join
records the client and server Git identities that issued the token and last
wrote the bank, plus the server times of those writes. Server-only bank writes
omit a client identity. Those stamps do not replace the snapshot-v4 join gate.
A brief reconnect keeps the current pose; carrying cargo preserves that field
position even after a longer absence. Death discards carried points and always schedules a respawn. Banked points survive. Bank balances and
the shared world stay until `WORLD.generation` changes.

## Updating open clients

Published client releases automatically refresh open tabs after two matching
release checks, about 30–60 seconds for active tabs. The check uses the client
origin's static `release.json` full build SHA; the independently deployed Railway server does not
trigger reloads. A per-tab guard prevents repeated reloads if the edge still
serves a cached bundle.

Gameplay WebSocket URLs include `asteroidInteractions=1`. Older clients receive
HTTP 426 before the WebSocket opens and must refresh. The join message must also
contain both current capabilities. `/logs` is unaffected. Client and server are
deployed independently; verify both production Git deployments and current multiplayer behavior through [deployment operations](agent-operations.md#deploy).
