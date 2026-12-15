# Server, shared rules, protocol and gate map: AAA 2.5D overhaul

Lead-only. Read-only survey of branch `gauntlet/aaa-2-5d` at `2681155`. Paths are repository-relative. Companion to `map-client.md` (render side). "Hit" means the authoritative collision size.

## 0. Headlines

- **The local ship is client-owned, not server-simulated.** The browser integrates its own flight (`src/entities/ship/Ship.ts`) and streams a full pose (position, velocity, angle, thrusting, contourLock) at 60 Hz. The server only validates it against an envelope (`server/core/PlayerMotionService.ts` `acceptFreePose`). The server takes the ship over only by opening a new **motion epoch** (`applyExternalImpulse`, `handoffActor`), and the client then hard-copies the server pose (`src/network/services/PlayerMotionReconciliation.ts` `rebase`). Every ram today opens an epoch, so the client teleports back by one-way latency × speed. At 150 ms with 2% loss that is the snap feel.md forbids.
- **Rocks are server-simulated and dead-reckoned on the client.** Both sides run the same `shared/asteroidMotion.ts` `stepAsteroidMotionInto`. The client snaps a rock when it drifts more than 12 px from the snapshot (`src/network/services/asteroidFieldSync.ts` `ASTEROID_POSE_SNAP_PX`). Rocks never collide with each other. The only rock-on-rock contact is towed cargo against another rock, and that just destroys both (`ContactCombat.resolveTowedAsteroidImpacts`).
- **There is no mass, inertia or restitution anywhere.** `actor.mass` exists, but it is score growth (`GROWTH.BASE_MASS`), not physics. A ship-rock contact is "take 25 damage, break the rock, push the ship out along the normal" (`CollisionAuthority.separateShipFromAsteroid`).
- **The tow cable is one-sided.** `shared/towCable.ts` `tickTowCable` adds a capped impulse to the rock's velocity when the cable is stretched (0.98 drag, impulse ≤ 0.08 px/tick). It never pulls the ship, because the ship is client-owned. The client does not predict cargo, so towed cargo jitters through the 12 px snap rule.
- **Protocol:** JSON over plain (unencrypted) WebSocket at `/ws`, with 30 Hz keyframe/delta snapshots (`shared/snapshotProtocol.ts`, `SNAPSHOT_VERSION = 3`) plus discrete event messages. The version is checked in 7 production places and hard-coded in about 41 test, script and benchmark files.
- **Saved world:** SQLite through a worker thread with write-behind once a second. Bumping `WORLD.generation` (`shared/world.ts`) wipes the save on boot. But `WorldStore.load()` validates every saved row strictly **before** the generation check, so a v4 that changes row validators must reorder that (§3).
- **`.gauntlet/` is tracked and excluded by nothing.** Biome (pre-commit and CI), markdownlint (CI and staged pre-commit), yamllint, gitleaks, Semgrep and Wiki source review all see it. Knip, ts-prune and the member check do not (§6.5).

## 1. Authoritative simulation

### 1.1 Frame loop (60 Hz)

| What | Where | Notes |
| --- | --- | --- |
| Timer | `server/core/GameEngine.ts` `startGameLoop` (~l.653) | `setInterval(stepClock, GAME_TICK_MS)` with `GAME_TICK_MS = 1000/60` (`shared/gameClock.ts`) |
| Catch-up | `stepClock` (~l.674) → `consumeTickAccumulator` | Accumulator; up to `MAX_CATCH_UP_TICKS = 60` frames (1 s of debt), and the rest is discarded. Blocked spans go to `playerMotion.recordBlockedSpan` so late poses are credited. |
| One frame | `advanceOneFrame(nowMs)` (~l.733) → `advanceOneFrameInternal` → `runFrame(alwaysSteps, activeSteps)` | `gameTime++` is the frame counter. `pause.frame()` wraps the frame, and `admitFrame` refuses a frame after a failed commit. |
| Always steps | `alwaysSteps` (~l.139) | `pilotSessions.forgetLapsed`, `crewRescue.advance`, `hazards.advance` |
| Active steps, in order | `activeSteps` (~l.145) | stale departures → `entityManager.updateExplosions` → `updateRespawns` → **`playerMotion.step`** (session deadlines only, no physics) → `bots.advance` → `chargedWeapons.advance` → `contourBridges.advance` → `furnaceTravel.advance` → **`abilities.advance`** (tow cable tick) → `surveyProbeManager.advance` → `updateHealthRegeneration` → `lootCollection.advance` → `satelliteField.advance` → capture tool start poses → **`asteroidManager.updateMotion`** (the one belt pass) → `hives` → `rolyPolys` → `glowtoys` → `spiderField` → `resolveToolFlights` (harpoon/probe swept contact) → **`furnaceDeliveries.advance`** → fixture seeding → **`laserCombat.advance`** (+ `asteroidHitFeedback.emit`) → **`contactCombat.advance`** (boundary, rams, towed impacts, spider bites) → `surgeRings` → `cargoOffload` → **`asteroidField.advanceRegions`** (every 60th frame) → **`checkpointOnCadence`** (every 60th frame, must stay last) |
| Test-only frame | `advanceCombatFrame` / `combatSteps` | Scenario tests drive death and respawn without belt motion |
| Snapshots | `server/services/GameStateBroadcaster.ts` `startPeriodicBroadcast` (~l.129) | A **separate 30 Hz `setInterval`**, not synchronized to frames. Drains event queues, then sends per-recipient frames. |
| Inbound commands | `server/communication/MessageHandler.ts` | Applied **immediately between frames** as they arrive (poses go to `acceptFreePose`), not queued per tick |
| Wiring | `server.ts` → `server/createServer.ts` | The HTTP server serves `/health`, `/status`, `/debug-reports`, `/test/reset-world` (dev and test only) and the `/ws` and `/logs` upgrades. A 426 before upgrade if the version params are wrong (~l.311). |

Engine construction (`GameEngine` constructor, ~l.282–607) wires about 35 owners through narrow `inputs` objects (dependency-injected `Pick<>` ports). New physics owners should follow the same pattern: an owner class in `server/core/`, a port interface in `server/core/types.ts`, and one step added to `activeSteps`.

### 1.2 Asteroid field

| Piece | File and key functions | Role |
| --- | --- | --- |
| Live rows | `server/core/AsteroidManager.ts`: `asteroids` Map, `updateMotion(captureMotion)` l.212, `registerLaserHit` l.308, `destroyFromCollision` l.335, `finishDestroy`, `createSplitFragments` | The awake belt. `updateMotion` is **the** per-frame walk: boost tick, crawler-host tracking, `stepContourAsteroid` or `stepAsteroidMotionInto`, `rotation += angularVelocity`, `index.move`. Tracked sets `boosted` and `crawlerHosts` reach rare cases without walking. |
| Broad phase | `server/world/AsteroidSpatialIndex.ts`: uniform grid with `CELL_SIZE = 512`; `query`, `queryMotion`, `previousPose`, `beginMotion`, `move` | Shared by hull contact, swept lasers, tools, crawlers and snapshots. The entry radius is `size × max(offsets)` (hull extent), while the collision checks use `size` (§5.2). |
| Regions | `server/world/RegionalAsteroidField.ts`: `update`, `wake`, `sleepDistantSectors`, `checkpoint`, `reconcileBelt`, `dormant` Map | Sectors are 2,000 units (`WORLD.sectorSize`). They wake within `WORLD.interestRadius` (2,800) of each pilot or probe, and sleep otherwise. Every saved sector stays in memory as dormant rows. Harvested slots regrow out of sight (`DEPOSIT_FIELD.REGROWTH_*`). Density runs 26–360 deposits per sector, so one pilot cluster can wake about 16 sectors and **several thousand rocks**. |
| Field owner | `server/core/AsteroidField.ts`: `ensure`, `advanceRegions(frame)` (frame % 60), `createFixtures`, `seedFixtures` | Regional mode, or fixture mode for tests and benchmarks |
| Lifecycle | `AsteroidLifecycle.ts` (insert/remove/afterDestruction), `AsteroidMining.ts` (`hit`, `apply`, `damageFor`), `AsteroidHitFeedback.ts` | Mining damage, loot drops, hit-event fan-out |
| Shared motion | `shared/asteroidMotion.ts` `stepAsteroidMotionInto` (integrate, reflect off the world rim at `WORLD.radius = 60,000`); `shared/contourAsteroid.ts` `stepContourAsteroid` (rocks riding contours at 0.7) | The client runs the same step in `src/entities/roid/Roid.ts` `RoidBelt.moveRoids` |
| Generation | `shared/asteroidBelt.ts`, `server/world/depositLayout.ts`, `shared/asteroidMaterials.ts` (`MATERIAL_OUTLINES`, `asteroidShardMass` 0.25/0.75), `shared/asteroidScale.ts` (colossal ≥ 90) | Units: velocity is px per 60 Hz tick, and spin is rad per tick (`ROID.SPIN_MIN/MAX`) |

**Breaking today.** A non-metal, non-colossal rock breaks on one laser hit. Metal takes `ROID.METAL_HITS = 3`, colossal takes 16. Rubble larger than 20 splits into 3 fragments, and colossal rocks split into 2 at a 0.5 size ratio. Fragments are **new persistent `AsteroidData` rows** (`createSplitFragments`) with parent velocity plus a random kick and a **random spin, not inherited** (`randomSpin()`). Their ids use `Date.now()` and `Math.random()`, so they are non-deterministic. A split is skipped when more than `ROID.SPLIT_NEARBY_LIMIT = 1,600` rocks sit within one sector radius. Rams use `destroyFromCollision` and never split.

### 1.3 Physics today, concern by concern

| Concern | Authority | Code | Model |
| --- | --- | --- | --- |
| Ship flight | **Client** (validated) | `src/entities/ship/Ship.ts`; constants in `shared/constants/gameplay.ts` `SHIP` (`THRUST`, `MAX_VELOCITY = 2 × 0.5625 × 1.25`, `TURN_SPEED 540°/s`), `GAME.FRICTION 0.6`, `GAME.MOTION_SCALE 0.5625` | Arcade cruise with a speed cap. Terrain speed bonus `shared/terrainTravel.ts` `terrainSpeedLimit`. Contour Lock rails `shared/contourLock.ts`. Mass is unused by flight. |
| Server pose check | Server | `PlayerMotionService.acceptFreePose` l.539; envelope by `legalSpeed` l.211 / `maximumTravelSpeed`; `PLAYER_MOTION` in `shared/playerMotion.ts` (`poseLeadFrames 9`, `knockbackRetention 0.96`, `reconnectGraceMs 2000`, `handoffTimeoutMs 2000`) | Rejects stale epoch or sequence, unknown keys, over-speed or over-displacement (with burst credit for buffered poses), boundary, and rail. A rejection hands off (new epoch) and the client snaps. |
| Knockback | Server forces | `applyExternalImpulse(actorId, now, velocity?)` l.739 → `beginFreeEpoch` | Sets velocity, clears the lock, records `knockback` so `legalSpeed` lets the decaying speed through |
| Ship ↔ rock | Server | `ContactCombat.advance` → `CollisionAuthority.collectShipAsteroidHits` (circle `hullRadiusForKit` vs circle `rock.size`, first hit only) → `directedHit(..,'asteroid', 25)` → `mining.hit(..,'collision')` → `separateShipFromAsteroid` + `applyExternalImpulse` | A ram damages the ship by 25 (allies are immune, world hazards are not) and destroys a non-colossal rock. A Hauler passes through its own tow target. |
| Ship ↔ ship | None | — | Ships overlap freely |
| Rock ↔ rock | None, except towed cargo | `ContactCombat.resolveTowedAsteroidImpacts` → `collectTowedAsteroidHits` | Towed cargo overlapping another rock **destroys both** (scored to the first Hauler) and drops the cable. This is the "smash a towed rock" moment. |
| Towing | Server (rock only) | Latch: `ToolFlightManager.advance` → `shared/shipAbilities.ts` `tickTowLine` (swept `movingAsteroidContact`) → `attachTowCable`. Tick: `ShipAbilityManager.advance` (~l.138) → `pullHarpoonTarget` → `shared/towCable.ts` `tickTowCable`. Cable state lives in a module `WeakMap` keyed by host, so it is **not** in snapshots or persistence. | Rest length is `max(hullR + cargoR + 16, attach distance)`. Only stretch pulls. A detach happens at `HARPOON_RANGE (280) × 3`. Colossal rocks need `COLOSSAL_CREW = 2` towers (`towCrew`). Utilities: `tow_cable`, `resource_tap`, `boost_coupling` (`shared/shipUtilities.ts`). |
| Furnace delivery | Server | `server/core/FurnaceDeliveryManager.ts` `advance` | A towed rock inside a furnace intake (`deliveryFurnaceAt`), with the Hauler within `radius + 280 × 1.25`, is consumed. Rewards go to the tow crew and surveyors. Emits `furnaceDelivery` plus `asteroidDestroy{consumedBy:'furnace'}`. Boost-burning rocks self-deliver (`shared/asteroidBoost.ts`). Furnaces: `shared/furnaces.ts`, `shared/furnaceField.ts`, Town Square = `TOWN_HEARTH`. |
| Lasers | Server admits, client predicts | `server/core/LaserCombat.ts` `spawnPlayer` l.181 (admission vs `legalSpeed`), `advance` l.325, `resolveSpawned`, reflections `shared/asteroidReflection.ts`, `shared/laserSurface.ts` | `LASER.SPEED`, `MAX_TRAVEL_DISTANCE 800`, `HIT_RADIUS 4`. Bounced shots hurt ships (`laserDamagesShips`). Charged beam: `ChargedWeaponManager.ts`. Acks: `shotAcknowledged`, `playerShotFired`. |
| Spiders | Server | `TerrainSpiderManager.ts` (terrain predators, swept laser hits), `SpiderField.ts` (frame and bites), `BeltCrawlerManager.ts` (rock-surface crawlers), `HiveEncounters.ts`, `WorldHazards.ts`, `SpiderPopulationBudget.ts` | A bite queues an attack that `ContactCombat` turns into lethal damage |
| Satellites | Server | `SatellitePickupManager.ts`, `SatellitePickupField.ts`, `shared/satellitePickupMath.ts`, `shared/eoSatellites.ts`; `SATELLITE_PICKUP` constants (SIZE 24, orbit 48) | Loose → collected → orbiting the owner. Rocks damage orbiting pickups (`collectAsteroidPickupHits`). |
| Loot | Server | `LootManager.ts` (`queryCircle`, spawn*), `LootCollectionManager.ts`, `shared/lootBlast.ts` | Shards, tap, silk, equipment, points |
| Damage and death | Server | `server/core/ShipDamage.ts` `apply` / `terminalDeath`; `EntityManager.updateExplosions` / `updateRespawns`; `CrewRescueManager.ts` (downed and rescue) | One damage path: cargo spills first (`ECONOMY.cargoPointsPerHp`), then hull. `SHIP.EXPLODE_DURATION_FRAMES 18`, respawn 18, invulnerable for 180. Boundary contact is lethal. |
| AI ships | Server | `BotFleet.ts`, `shared/aiShips.ts` | Workers count as entities, not connected pilots |

### 1.4 Client side: prediction, reconciliation, interpolation

| Concern | File and symbol | Behaviour |
| --- | --- | --- |
| Client tick | `src/core/gameController.ts` `advanceSimulationFrame` | Fixed 60 Hz accumulator: local `ship.update()`, `advanceRemotePlayerShips`, `currRoidBelt.moveRoids()`, harpoon field, boundary |
| Pose upload | `gameController.ts` l.104 `setInterval(updateNetworkState, GAME_TICK_MS)` → `PlayerManager.updateNetworkState` → `ConnectionManager.sendPlayerState` (~l.1110) | 60 Hz `update` message carrying `motionEpoch` and `motionSequence` from `PlayerMotionReconciliation.buildHandoffPose` |
| Local reconcile | `src/network/services/PlayerMotionReconciliation.ts` `rebase` | Free mode in the same epoch leaves the pose alone, so there is **no correction at all**. A new epoch, a resume or handoff mode **hard-copies** position, velocity and angle. |
| Remote ships | `src/entities/player/remoteMotion.ts` `RemoteShipMotion` | Bounded extrapolation of 6 frames plus a 6-frame correction blend. There is **no interpolation buffer**. |
| Rocks | `src/network/services/asteroidFieldSync.ts` `partitionAsteroidSnapshot`, `applyAsteroidKinematics`; `ConnectionManager` ~l.1996 | Velocity and spin are always overwritten. Position snaps when the error is over 12 px. There is no tick-age compensation. |
| Tow (client) | `src/entities/ship/Ship.ts` l.512 `tickAbilityHost`, `tickTowLine` (latch prediction only); `src/entities/ship/harpoonField.ts` | The client never runs `pullHarpoonTarget`, so cargo is purely snapshot-driven |
| Event fan-in | `ConnectionManager.ts` (2,341 lines) | `asteroidHit`, `asteroidDestroy`, `playerDamaged`, `furnaceDelivery`, `surgeRing` and others drive the juice (see map-client §1.1) |

### 1.5 Sessions, resume tokens, guest keys

- **Guest key:** 64 hex characters (`shared/pilotResume.ts` `isGuestKey`, `createGuestKey`). The browser stores it in localStorage `georoids-resume-token` (`src/network/services/resumeCredential.ts` `guestKeyForJoin`), and the server stores only its SHA-256 (`PilotLedger`). A page session id (32 hex) lives in memory per page load.
- **One key flies one pilot.** A new join with the same key from another tab takes the pilot over, and the old socket closes with `PILOT_MOVED_CLOSE_CODE 4001` (test `tests/unit/server/one-browser-key-flies-one-pilot-from-the-last-tab.test.ts`). **Separate pilots need separate browser contexts** (separate localStorage).
- **Resume:** `PlayerMotionService.register` / `resume(token, socket, now)` / `transportClosed`. Grace is `reconnectGraceMs 2000`, and within `returnToShipMs 30,000` the last ship is restored. Refusals are `capacity | conflict | restarting | elsewhere` (`resumeRefused`), and `sessionExpired` covers an unmatched key. Holder memory is `PILOT_HOLDER_MEMORY_MS 124,000`. Lifecycle: `server/core/PilotSessionLifecycle.ts`. Admission: `server/communication/connectionAdmission.ts`.

## 2. Protocol

### 2.1 Today (snapshot v3)

- **Spec:** `docs/protocol/snapshot-v3.md` (603 lines: wire contract, atlas channel, baselines and recovery, reflective capability, Contour Lock, belt, campaign). Related docs: `docs/asteroid-interactions.md`, `docs/agent-operations.md` (~l.458, "Gameplay requires snapshot v3"), `docs/cooperative-migration.md`, and `AGENTS.md` Architecture.
- **Handshake:** the URL `/ws?snapshotVersion=3&asteroidInteractions=1&explorationVersion=1` gets a 426 if wrong. The `join` message repeats the three offers. `joined` acknowledges them and echoes the guest key. The log socket `/logs` is a separate v1 protocol.
- **Snapshot envelope:** `{type:"snapshot", data: SnapshotFrame, timestamp}`. A `SnapshotFrame` is `{version:3, sequence, kind:'keyframe', state}` or `{version:3, sequence, kind:'delta', baseline, patch}`, plus an optional `atlas`. Patches carry `set/clear/collections/objects`. Collection patches carry `add/update/remove/order` plus packed `motion` (base64 relative-motion tuples, `shared/snapshotMotion.ts`). Kinematics are quantized to 1/10,000 (`shared/snapshotPrecision.ts`). Encoder and decoder: `shared/snapshotProtocol.ts` `SnapshotEncoder` l.780, `SnapshotDecoder` l.1220, `captureSnapshot` l.307. DTO validation: `shared/snapshotDto.ts`. Flow control: an 8-frame or 64 KiB applied-ack window (`snapshotAck`), `snapshotResync`, keyframe recovery (`GameStateBroadcaster` ~l.74, `acknowledgeSnapshot`, `requestSnapshotKeyframe`).
- **Per-pilot state:** `ServerGameState` (`shared-types.ts` ~l.414), with `serverTime` and `gameTime`; entities (`ServerEntityData` ~l.481, including `playerMotion {epoch, mode, ack, anchor}`); asteroids within the radar circle; loot, projectiles and pickups within interest; spiderField; civic modules; campaign; map assets.
- **Client → server** (`server/communication/clientCommandDecoder.ts` `ClientCommand`): `join`, `leave`, `update` (pose), `shoot`, `useAbility`, `chargeWeapon`, `setHaulerUtility`, `setScoutUtility`, `buyStoreItem`, `travelFurnace`, `crewAction`, `snapshotAck`, `snapshotResync`, `ping`. The wire union is `shared-types.ts` `ClientWireMessage` (~l.547).
- **Server → client** (`GameStateBroadcaster`, `MessageHandler`): `snapshot`, `asteroidCreateBatch`, `joined`, `resumeRefused`, `sessionExpired`, `error`, `pong`, `playerLeft`, `playerDamaged`, `playerShotFired`, `shotAcknowledged`, `asteroidHit`, `asteroidDestroy`, `furnaceDelivery`, `furnaceTravelResult`, `furnaceBuildResult`, `townStoreResult`, `lootCollected`, `lootExploded`, `tapEjected`, `surgeRing`, `satellitePickupCollected`, `abilityUsed`, plus combat results via `broadcastCombatResult`.

### 2.2 Where versioning is enforced

| Side | Site |
| --- | --- |
| Shared constant | `shared/snapshotProtocol.ts` l.13 `SNAPSHOT_VERSION = 3`, l.15 `ASTEROID_INTERACTIONS_CAPABILITY = 1`; the type literal `version: 3` in `SnapshotFrame` (l.59–68); decoder check ~l.1285; encoder ~l.838/860. `shared/atlasTransport.ts` `EXPLORATION_VERSION = 1`. `shared-types.ts` l.116 `explorationVersion: 1`. |
| Server | `server/createServer.ts` ~l.311 (426 before upgrade); `server/communication/clientCommandDecoder.ts` ~l.277 (join offers, `reason:'outdated-protocol'`); `server/communication/MessageHandler.ts` ~l.370 (`joined` ack); `server/services/GameStateBroadcaster.ts` `negotiateSnapshot` ~l.537; `server/statusPage.ts` ~l.322 |
| Client | `src/network/services/ConnectionManager.ts` ~l.198/242 (rejects an unsupported ack), ~l.254–266, ~l.515 (URL params), ~l.1229 (join), ~l.2083 |
| Scripts | `scripts/production-smoke-scenario.mts/.mjs` (reads `SNAPSHOT_VERSION` from the module, so it adapts); `scripts/ci-browser-smoke-protocol.test.ts` (**hard-codes 3**); `benchmarks/realtime-client.ts`, `loaded-battle.ts`, `regional-scan-workload.ts`. False friend: `scripts/build-vercel-output.mts` `version: 3` is Vercel's Build Output API, not ours. |
| Tests | About 41 files reference the literal or the constant: `tests/integration/server/*` (10), `tests/unit/server/*` (15), `tests/unit/network/*` (11), `tests/unit/performance/*` (4), `tests/unit/scenarios/support/gameServerWorld.ts`, `tests/support/decodeSnapshotMessage.ts`, `liveSnapshotFixture.ts`, `wireClient.ts` |

### 2.3 What a v4 clean break must touch

1. `SNAPSHOT_VERSION = 4`, the `version: 4` literal and the decoder. Drop or rename `asteroidInteractions` and `explorationVersion` if they no longer mean anything: v4 can fold every capability into the one version. Update the URL-param 426 check, the join decoder, the `joined` ack, `negotiateSnapshot`, the status page, and the client URL, join and ack checks.
2. New row fields: rock `mass` (or derive it from `size` and `material` in `shared/`, and do not send it), spin, transient debris flag, cable state (`towCable {targetId, restLength, tension}` on the player row, replacing the module `WeakMap`), and a server tick stamp per frame (`gameTime` already exists) for client fast-forward. Update `shared/snapshotDto.ts` validators, `shared/snapshotMotion.ts` tuple layout (add angular velocity to the packed motion if it changes every frame under collisions), and `shared-types.ts`.
3. New events: impact (`{a, b, point, normal, impulse}`) for shake and sparks, cable snap or taut, debris spawn. Or carry them in the snapshot as a bounded per-frame event list so they share the sequence and loss recovery. Discrete event messages are unordered relative to snapshots today.
4. Replace the doc with `docs/protocol/snapshot-v4.md`. Update `AGENTS.md` (Architecture: "Gameplay requires snapshot v3"), `docs/agent-operations.md` ~l.458, `docs/asteroid-interactions.md` and `docs/cooperative-migration.md` links. Add a CHANGELOG entry.
5. Update about 41 tests. Do not delete them; port fixtures (`tests/support/liveSnapshotFixture.ts`, `decodeSnapshotMessage.ts`). Update `scripts/ci-browser-smoke-protocol.test.ts` literals. Note that the hosted browser-smoke script comes from `main` and finds controls by element id; the remote-motion focus loads the candidate's decoder, so v4 survives if ids stay.
6. Deployment skew: client and server deploy independently, so a v3 tab against a v4 server gets 426 and a refresh. That is acceptable ("no backward compatibility"), but both releases must land close together, and production smoke must pass on v4.

## 3. Persistence

| Piece | Where |
| --- | --- |
| Interface | `server/world/worldPersistence.ts` `WorldPersistence {load, persist(batch), reset, onFailure, whenIdle, shutdown, diagnostics}`; `WorldCheckpoint {world?, sectors, pilots, economy?, cooperative?}` |
| Adapters | `openWorldPersistence.ts`: a file path uses `WorkerWorldPersistence.ts` (worker thread `worldStoreWorker.ts`, protocol `worldStoreWorkerProtocol.ts`); `:memory:` uses `InlineWorldPersistence.ts` |
| SQLite | `server/world/WorldStore.ts`: tables `world` (1 row JSON), `sectors` (id → AsteroidData[] JSON), `economy`, `pilots`; optional `cooperative_schema` / `cooperative_records` (`cooperativeSchema.ts`, version 1) |
| Validation | `server/world/worldDataValidation.ts` `readSavedSector` (throws "refusing to regenerate mined deposits"), `readSavedPilot`, `readSavedWorld`, `readSavedEconomy`. They run on load **and on every checkpoint write**. |
| Engine side | `server/core/WorldCheckpointer.ts` `checkpoint` / `flush` / `requestFullFlush` / `shutdown`; `RegionalAsteroidField.checkpoint` (changed sectors; unchanged-membership sectors persist drift every `WORLD.driftFlushCheckpoints = 5`); `PilotLedger` (pilot rows); `SettlementLedger`; `CooperativeCampaign`. Transient probes are stripped (`stripTransientProbe`). |
| Boot read | `GameEngine` constructor → `server/world/readSavedWorld.ts` `readSavedWorld(persistence)` → `persistence.load()`, then `saved.generation !== WORLD.generation` → `persistence.reset()` (deletes sectors, pilots, world and economy, and deactivates the cooperative tables) and start fresh |
| Path | `server.ts`: `GEOROIDS_WORLD_PATH`, default `.data/world.sqlite` in development and test. Production requires the Railway volume at `/data/world.sqlite` (`RAILWAY_VOLUME_MOUNT_PATH`). |

**Resetting for v4:**

- Bump `WORLD.generation` (`shared/world.ts`, currently 1) to 2. Pilots are reset too, because `reset()` deletes `pilots`, and guest keys then name no pilot. That is acceptable per the scorecard.
- **Trap:** `WorldStore.load()` parses economy, world, pilots and sectors through the strict validators before `readSavedWorld` compares generations. If v4 tightens `readSavedSector` (for example by requiring `mass`), a v3 database **throws on boot and never reaches the reset**. Fix it by reading the world row's generation first and resetting before parsing the other tables (inside `WorldStore` or the worker's open path). Then pin it with a test that opens a real v3-shaped database and starts twice. `docs/gameplay-changes.md` §Saved world requires "load old saved rows and start the server twice".
- Server-simulated debris must be **transient**: strip it in `RegionalAsteroidField.checkpoint` the way probes are, or keep it in a separate non-persisted owner. Otherwise every tumbling fragment becomes a saved deposit and inflates sector JSON.
- **Human-owned:** `AGENTS.md` makes production destructive data changes John's. `docs/gameplay-changes.md` says "Never change `WORLD.generation` as a test reset". The scorecard allows resetting old saves, but get John's explicit go before the v4 server merges, since the deploy wipes the production world. Local and harness stacks use throwaway worlds (`stack.mjs` creates a fresh `world-<run>/world.sqlite` per start).

## 4. Locality and performance guards (any new physics must respect them)

| Rule (AGENTS.md) | Enforcing test | What it pins |
| --- | --- | --- |
| The loop never touches disk | `tests/unit/server/explored-world-keeps-the-simulation-frame-off-the-database.test.ts`; `world-writes-leave-the-game-loop-once-a-second.test.ts` | No SQLite or `fs` in `advanceOneFrame` or the handlers; one batch per second; pause-checkpoint order |
| One belt pass per ordinary frame | `tests/unit/server/the-frame-walks-the-asteroid-belt-once.test.ts` with `tests/support/beltTraversalInstrumentation.ts`; doc `docs/performance/belt-passes-per-frame.md` | Exactly 1 walk of `AsteroidManager.asteroids` per ordinary frame. The once-a-second frame costs 7 belt copies with persistence (3 `advanceRegions` + 4 `checkpoint`) and 3 without. The last-pilot-leaves frame costs at most one checkpoint (4). Also counts ids read through tracked sets, so a set growing toward belt size fails. **The instrumentation reaches private fields by name** (`asteroids`, `boosted`, `crawlerHosts`…): renaming them means updating it in the same change, never weakening it. |
| Snapshots stay local | `nearby-asteroid-queries-stay-local-as-the-world-grows.test.ts`; `pilots-share-snapshot-preparation-without-sharing-private-rows.test.ts`; `satellite-inventory-survives-snapshots-and-brief-disconnects.test.ts` | Asteroids within `WORLD.asteroidInterestRadius 1,950` (the full `interestRadius 2,800` square while scanning); loot, projectiles and other pilots' pickups within `interestRadius`; sectors wake at `interestRadius` |
| Awake belt bounded by pilots, not the saved world | `crew-resumes-a-persistent-open-world.test.ts` | |
| Contours built in local patches | `tests/unit/rendering/contours-follow-the-camera-without-dropping-lines.test.ts` | Client only |
| Other | `an-ordinary-frame-builds-no-swept-early-lists.test.ts`; `game-loop-stalls-are-counted-and-logged.test.ts`; `slow-pilots-apply-current-worlds-without-queuing-stale-snapshots.test.ts` | |

**Constraints this puts on new physics:**

- **No second walk.** Rock-rock collision and settling must ride inside the one `updateMotion` pass (per rock, query grid neighbours), or run over a **bounded tracked set** of "active bodies": rocks recently hit, pushed, towed or fragmented, and rocks near ships. That set must self-prune like `boosted`. Never call `getAllAsteroids()` in a frame.
- **No O(world) work, no disk, no allocation storms.** Thousands of awake rocks at 60 Hz means pair tests only inside 512-px cells, sleeping or kinematic drifters, and reused scratch (the codebase already uses `...Into` out-params).
- **Snapshot bytes:** 30 Hz times about 1,950 px radius of rows. Debris that "can hit things" is extra rows. Cap server debris per sector or globally (as `SPLIT_NEARBY_LIMIT` does) and keep purely visual shards client-only.
- **Measurement tools** (manual, outside the gate): `GEOROIDS_PERFORMANCE=1` (`server/performanceMetrics.ts`: tick durations, clock debt, broadcast time, `/health`), `benchmarks/loaded-battle.ts` (`GEOROIDS_LOADED_PILOTS`, `GEOROIDS_LOADED_SCENE`), `benchmarks/realtime-server.ts` with `realtime-client.ts`, `benchmarks/README.md`.

## 5. Shared rules (`shared/`, `shared-types.ts`)

### 5.1 Ownership

- Both sides import `shared/`. `scripts/server-release-inputs.mjs` fails if `server/`, `shared/`, `setup/`, `.railway/`, `server.ts` or `shared-types.ts` imports `src/`. Shared types live once in `shared-types.ts` (699 lines). There are no barrels and only relative imports.
- **Constants:** `shared/constants/gameplay.ts` (`GAME`, `SHIP`, `DAMAGE`, `LASER`, `ROID`, `DEPOSIT_FIELD`, `SATELLITE_PICKUP`, snapshot palette `WIRE_PALETTE`), `shared/constants/health.ts`, `shared/world.ts` (`WORLD`), `shared/gameClock.ts`, `shared/playerMotion.ts`, `shared/terrainConfig.ts`. Presentation tuning stays in `src/constants`.
- **Ship stats:** `shared/shipKits.ts`: Scout size 30 (hull radius 15), Hauler size 60 (`HAULER_TO_SCOUT_SIZE 2`, radius 30), max health 100 and 140, shot cooldown 250 and 280 ms, `SHIP_ABILITY` (`HARPOON_RANGE 280`, `HARPOON_SLACK 1.25`, `SCAN_RANGE 1200`, `TAP_EXTRACT_FRAMES 90`). `hullRadiusForKit` is documented as "Draw, collision, latch, and loot all use this kit hull radius". Growth: `shared/shipGrowth.ts`. Utilities and equipment: `shared/shipUtilities.ts`, `shared/equipment.ts`.
- **Physics-adjacent shared modules:** `asteroidMotion.ts`, `contourAsteroid.ts`, `towCable.ts`, `shipAbilities.ts` (host and body ports `AbilityHost` and `AbilityBody`, latch, tow, tap, scan), `toolFlightContact.ts` / `utilityFlight.ts` (swept contacts), `combat.ts` (`circlesOverlap`, immunity, `isWorldHazard`), `boundary.ts` (`WORLD_BOUNDARY`, `findWorldBoundaryImpact`), `asteroidPhenomena.ts` (`segmentCircleContact`, reflective clusters), `asteroidBoost.ts`, `lootBlast.ts` (`blastPush`), `surgeRock.ts`, `terrainTravel.ts` / `heightfield.ts` / `terrainField.ts` (contour floor maths).

### 5.2 Hit sizes today

| Body | Hit | Where | Drawn (per map-client §2) |
| --- | --- | --- | --- |
| Scout, Hauler | circle `size/2` (15, 30) | `hullRadiusForKit`; `CollisionAuthority.toCombatCircle` | Outline reaches 1.20× and 1.32× |
| Rock | circle `rock.size` (ram, towed impact, pickup) | `CollisionAuthority.asteroidCollisionRadius`; lasers and tools use the polygon (`movingAsteroidContact`, reflections) | Polygon `size × offsets[i]`, up to about 1.32×; broad phase uses `size × max(offsets)` |
| Laser | 4 | `LASER.HIT_RADIUS` | 14 px ball |
| Satellite pickup | `pickup.radius` (from `SATELLITE_PICKUP.SIZE 24`) | `collectAsteroidPickupHits` | |
| Spider | `spiderHitRadius(id)` | `shared/terrainSpider.ts` | |

So a v4 must pick one shape per body and share it between collision and drawing. Two options: normalize rock offsets so the polygon's extent stays within a small tolerance of the circle (or collide polygons), and fit ship silhouettes to the circle or collide capsules. Add a `shared/` test that ties each painter's extent function to the hit function. No such test exists today.

## 6. Gate and CI

### 6.1 Local commands

| Command | What it runs |
| --- | --- |
| pre-commit (`.git-hooks/pre-commit`, `gate/gate-lib.sh`) | Staged gitleaks (`--pre-commit --staged`), offline zizmor, **staged Markdown lint**, Bash floor, then **`npm run check:lint` (Biome over the whole repository)** |
| pre-push | Gitleaks over `origin/main..HEAD` only |
| `npm run check:changed` (`scripts/check-changed.sh`) | `check:ts`, `check:frontend`, `check:wiki`, `check:knip`, `check:ts-prune`, `check:members`, then `npm test -- --changed origin/main --passWithNoTests`. It runs **no Biome, markdownlint or yamllint**. |
| `npm run gate` (`gate/run.sh`) | Bash floor, zizmor, gitleaks range, Semgrep `p/default` (`--baseline-commit` merge-base, so only new findings), OSV lockfile, Checkov (CloudFormation), then `node scripts/gate.mjs`, which runs the full `npm run` battery with receipts (lint, knip, ts-prune, members, md, yaml, ts, frontend, format, benchmarks, test, integration, build, wiki…) |

### 6.2 CI (`.github/workflows/ci.yml`; triggers `pull_request` and push to `main`)

Seven lanes and the required `ci` aggregate:

| Lane | Runs |
| --- | --- |
| `static-checks` (arm) | `check:repo-setup`, `check:python`, `check:lint-policy`, `check:lint`, `check:knip`, `check:ts-prune`, `check:members`, `check:md`, `check:yaml`, `check:ts`, `check:frontend`, `check:format`, `check:benchmarks`, `build` (`build` runs `check:wiki`) |
| `runner-contracts` | Runner and ci-verified-tree contracts |
| `actions-contracts` | Actions and workflow contract tests, actionlint, ShellCheck |
| `integration-tests` (arm) | Complete server integration inventory (`scripts/test-runner.sh`) |
| `wiki-media` (**ubuntu-24.04 x64, 4-minute timeout**) | `npm run wiki:media:check`. On failure it regenerates into `$RUNNER_TEMP` and uploads `wiki-media-baseline-<run>-<attempt>`. |
| `railpack-build` | Server build with the Railpack release pinned in `.railway/railway.ts` |
| `unit-tests` (arm) | `npm run test` (Vitest unit and component projects) |
| `ci` | One gitleaks range, plus the PR-only `semgrep`, `osv-scanner`, `zizmor` and `security` jobs. Skipped or failed counts as fail. Lanes are reused only when the checkout tree matches exactly (`scripts/ci-verified-tree.sh`). |

There are 442 test files. Rough split: `tests/unit/server` 109, `rendering` 56, `entities` 52, `network` 23, `scenarios` 23, `shared` 9, integration 15. Tow and collision physics is pinned by only about 7 files (`grep towCable|pullHarpoonTarget|stepAsteroidMotion|updateMotion|separateShipFromAsteroid|collectShipAsteroidHits`), so new physics needs new behaviour tests. `tests/AGENTS.md` forbids call-only tests and deleting tests to pass.

### 6.3 Wiki media lane

- `scripts/wiki-media.ts` (2,422 lines) renders demonstrations in Node with node-canvas (Cairo), the Pillow encoder `scripts/wiki-media-encode.py` and fonts in `scripts/wiki-media-fonts/`. It **imports the real server and shared code**: `GameEngine`, `AsteroidManager`, `GameStateBroadcaster`, `stepAsteroidMotion`, `pullHarpoonTarget`, `tickTowLine`, `activateAbilityOnHost`, `lootBlast` and others, plus `src/` painters. **Any physics or painter change moves its hashes.**
- It renders each scene twice and compares hashes, then writes GIFs, posters and `public/wiki/media/manifest.json` (platform, seed, hashes). `--verify` regenerates and compares against the committed files, and refuses on non-linux-x64.
- **Regenerating:** this container is `x86_64` Linux, which the docs say reproduces the GitHub runner byte for byte (Ubuntu 24.04 x64). Set `WIKI_MEDIA_PYTHON` to a Python with `scripts/wiki-media-requirements.txt`, then run `npm run wiki:media && npm run wiki:media:check`, inspect, and commit `public/wiki/media/`. Fallback: download the CI artifact (`docs/wiki-maintenance.md#generate-or-verify-gifs`). Keep generation under the lane's 4-minute timeout.

### 6.4 Wiki source review

`npm run check:wiki` (`scripts/wiki-check.ts`, `wiki-source-digest.ts`, `wiki-review-ledger.ts`) digests gameplay trees, game and Wiki components, pages and media scripts. Any gameplay source change invalidates it until `npm run wiki:review -- --source <path>… --topic <id>… --media <demo>… --note "…"` writes a new `docs/wiki-source-review/<UTC>-<id>.json`. Never edit or delete batch files. `npm run build` runs this check, so a stale review fails `static-checks`. Content lives in `content/` and `/wiki`. Keep the Wiki brief: 2–3 sentences plus a GIF per feature (AGENTS.md).

### 6.5 Unused code

Knip (`config/quality/knip.ts`) covers files and exports in its `project` globs: `src`, `server`, `shared`, `setup`, `.railway`, `scripts`, `tests`, `benchmarks`, `config/app`, `config/testing`. `scripts/check-unused-typescript.ts` (ts-prune) covers exports of runner modules. `scripts/check-unused-class-members.ts` covers public members in `src/`, `server/` and `shared/` that nothing outside the class reaches, plus Biome `noUnusedPrivateClassMembers`. New physics owners must be reached. Keep the injected-port style (a `Pick<Owner,…>` port counts as exercising members).

### 6.6 Which checks scan `.gauntlet/` (it is tracked; `.gitignore` does not exclude it)

| Tool | Scans `.gauntlet/`? | Why |
| --- | --- | --- |
| Biome (`check:lint`, **every commit** and CI) | **Yes**, including `harness/*.mjs`, JSON and SVG | `files.includes: ["**"]` with VCS ignore only. Unknown types (webp, mp4) are ignored. |
| markdownlint (`check:md` in CI; staged in pre-commit) | **Yes** | Glob `**/*.md`, `dot: true`, `.gitignore` only; ignores cover only `docs/plans`, `docs/specs` and `.claude` |
| yamllint (`check:yaml`) | Yes, for any `.yml` added there | The ignore list lacks `.gauntlet` |
| gitleaks (pre-commit staged, pre-push range, gate, CI `ci`) | Yes | All committed diffs, binaries included |
| Semgrep `p/default` (gate and PR CI) | Yes (new findings vs merge-base) | Scans `$root` |
| Wiki source review | No | Inventory is gameplay trees, components, pages and media scripts |
| Knip, ts-prune, members, tsc, svelte-check, Prettier | No | `.gauntlet` is outside their project and include globs |
| server-release-inputs | No | Classifies `server/`, `shared/` and others only |

Upshot: everything committed under `.gauntlet/` must pass Biome and markdownlint today. The lead file you are reading has to be valid Markdown. Nothing needs an exclusion, since the folder is deleted before merge per `prompt.md`.

## 7. Running a local multiplayer session (3+ pilots)

### 7.1 Stock dev session

- `npm run dev` runs `scripts/dev-server.sh start`. It needs Bash ≥ 5, `lsof`, `pgrep`, `ps` and `readlink`. It copies `config/app/.env.example` to `.env.local` if that is missing, then runs `concurrently` with `astro dev --config config/app/astro.ts --ignore-lock --port $GEOROIDS_DEV_VITE_PORT` and `tsx --env-file=.env.local server.ts`. Env: `NODE_ENV=development`, `GEOROIDS_LOCAL_PLAYGROUND=1` (default), `PORT=$GEOROIDS_DEV_SERVER_PORT`, `VITE_WEBSOCKET_URL=""`, `GEOROIDS_TEST_SERVER_PORT=$PORT`.
- Defaults are client `5173` and server `3001`. Override with `GEOROIDS_DEV_VITE_PORT` and `GEOROIDS_DEV_SERVER_PORT`. The session is keyed by `sha256(root:vitePort:serverPort)` under `$TMPDIR/georoids-dev-*`. `npm run dev:check` checks it, `npm run dev:kill` stops only the recorded tree, and it never kills by port.
- With `VITE_WEBSOCKET_URL` empty, the client uses same-origin `/ws`. The Vite proxy in `scripts/client-build.ts` `clientViteConfig` forwards `/ws`, `/logs` and `/debug-reports` to `localhost:$GEOROIDS_TEST_SERVER_PORT`.
- The world is `.env.local`'s `GEOROIDS_WORLD_PATH=.data/world.sqlite` (relative to the checkout), and logs go to `logs/client.log` and `logs/server.log`, which are truncated on start.
- Cloud sessions whose SessionStart hook did not run need `bash .cursor/install-app.sh` first, then the printed `export PATH` line (AGENTS.md).

### 7.2 Concurrent checkouts

- Separate worktrees can run concurrently with distinct `GEOROIDS_DEV_*_PORT` pairs. Each has its own `.data/` and `logs/`. Each worktree needs its own `npm ci` (`npm run worktree:init`; `.worktreeinclude` copies only `.env.local`).
- **Two sessions in one checkout share `.data/world.sqlite` and `logs/`.** Do not do this; use the harness.
- **Preferred: the gauntlet harness** `.gauntlet/aaa-2-5d/harness/stack.mjs`. It is per-checkout and per-port, gives every start a fresh disposable world, and signals only recorded process groups. Example: `node .gauntlet/aaa-2-5d/harness/stack.mjs start --checkout <dir> --client-port 4310 [--server-port 4311] [--mode built|dev] [--playground 1] [--netem --delay 150 --jitter 30 --loss 0.02]`, then `status` and `stop --client-port 4310`.
  - Built mode runs `astro build` into the state directory and serves it with `serve.mjs`, which pipes `/ws` raw.
  - Dev mode sets `GEOROIDS_TEST_VITE_PORT` and `GEOROIDS_TEST_SERVER_PORT`.
  - State lives in `$HARNESS_STATE_ROOT` or `$TMPDIR/georoids-harness/stack-<port>`.
- `netem.mjs` sits between client and server. `--delay` is **one-way** per direction, so `--delay 150` means about 300 ms RTT. Loss is modelled as head-of-line stalls of `2 × delay + 100` ms. **Decide whether feel.md's "150 ms latency" means RTT (`--delay 75`) or one-way.**

### 7.3 Joining a pilot

- Open `/` and use the start screen (`src/components/game/StartScreen.svelte`). The ship picker uses radio ids `#ship-scout` and `#ship-hauler` (`ShipPicker.svelte`). Then fill `#playerNameInput`, click `#start-game` ("Enter Universe"), wait for `#gameCanvas`, and press Space to skip the fly-in until `#spawn-fly-in` is hidden. These helpers already exist in `scripts/ci-browser-smoke-controls.ts` (`startScreen`, `enterUniverse`, `openUniverseMap`).
- **Guest keys:** each Playwright `browser.newContext()` gets fresh localStorage, so it is a new guest key and a new pilot. Use 3 contexts for 3 pilots. Two tabs in one context take the pilot over (close code 4001).
- **Controls:** the ship cruises automatically. A/D or the arrows steer (the pointer steers too). Space fires (hold ≥ 220 ms to charge). E is the ability (Hauler harpoon/tow, Scout Mineral Scan). Shift toggles Contour Lock. 1–3 select a tool slot. S/ArrowDown is a cruise input (`src/input/keybindings.ts`).
- Spawns land around Town Square (`townSquareSpawn`, `GameEngine.choosePilotSpawn`). The playground preset (`GameEngine.prepareLocalPlayground`, dev only and never on a preview) lights 3 furnaces at Town Hearth, rings all equipment loot at 550 px and creates satellite pickups.

### 7.4 Debug and test hooks for scripted scenarios

| Hook | Where | Use |
| --- | --- | --- |
| `/debug` route | `src/pages/debug/index.astro`; `debugIsOn()` in `src/constants/user-preferences.ts`; `src/components/game/DebugPanel.svelte` | Debug HUD and panel; `?log-level=` |
| `?performance=1\|collect` | `src/diagnostics/performanceMetrics.ts` exposes `window.georoidsPerformance` | Frame timing export; enables `?renderDpr=` and `?renderGlow=` |
| `?renderer=webgl2`, `?scanScenery=`, `?scanDetail=` | `src/rendering/canvasSurface.ts` and others | Renderer experiments |
| `POST /test/reset-world` | `server/testHttpHandlers.ts` (loopback only, `NODE_ENV` development or test) | `GameEngine.resetForTesting()`. It is the **only** server test HTTP route. |
| `/health`, `/status` | `server/health.ts`, `server/statusPage.ts` | Diagnostics (players, asteroids, gameTime, persistence); with `GEOROIDS_PERFORMANCE=1`, tick metrics |
| In-process engine | `GameEngine.prepareDiagnosticWorld('traversal'\|'combat')`, `asteroidField.createFixtures(n, bounds)`, `playerMotion.placeActorForTesting(id, pos, now)`, `advanceOneFrame`, `advanceCombatFrame`, `getWorldSeedForTesting` | Deterministic headless scenarios: spawn rocks, place a Hauler, attach a tow, step frames |
| Benchmark control socket | `benchmarks/fixture-control.ts` (scenarios `traversal`, `combat`, `dense-combat`, `regional-combat`), `benchmarks/realtime-server.ts` with `realtime-client.ts`, `loaded-battle-server.ts` (`GEOROIDS_LOADED_PILOTS`) | A private loopback control channel that arranges worlds between ticks in a real server process |
| Wire bots | `tests/support/wireClient.ts` `WireClient`, `tests/unit/scenarios/support/gameServerWorld.ts` (join, poses, frames), `tests/support/towLifecycle.ts`, `tool-flight.ts`, `asteroid-row.ts` | Extra headless pilots or scripted moves |
| Fixture combat evidence | `server/testing/FixtureCombatRecorder.ts` via `LaserCombat.observeFixtureShots` | Shot and crawler evidence in fixtures |

There is **no in-browser cheat** for spawning rocks, granting a tow or forcing damage. For recorded clips of "tow, deliver, smash, take damage", either fly it with the playground world (rocks near Town Square; equip the tow cable from the ring of loot or the Hauler default), or add a **dev-only, loopback-only** scenario route beside `/test/reset-world` (`areTestHttpEndpointsEnabled`). Such a route would be gated on `NODE_ENV=development` and wrap the in-process hooks above (`createFixtures` near a pilot, `placeActorForTesting`, `attachTowCable`, `shipDamage.apply`). It needs a unit test and must stay unreachable in production.

## 8. Recommendation

### 8.1 Principles

1. **One shared physics core, no engine dependency.** Write `shared/physics/` (for example `body.ts`, `contact.ts`, `towSpring.ts`, `debris.ts`) as pure, allocation-free functions on plain rows, fixed `dt = 1 tick`, seeded RNG only. Both sides import it: the server is authoritative and the client predicts. `docs/gameplay-changes.md` forbids "a second … physics engine, network layer or game loop", and a third-party engine would break determinism across sides and the unused-code and Wiki-media gates. Rewrite that doc line if the lead decides otherwise.
2. **Bodies:** circles (hit = drawn, §5.2) with `mass = density(material) × size²` derived in `shared/` (no wire field needed), `invInertia`, `angularVelocity`, restitution and friction per material, and linear plus angular drag. Ships get `mass` from the kit (Hauler heavier) and stay circles.
3. **Collisions:** impulse resolution with restitution and tangential friction to produce spin (fragments tumble from real contact), plus positional correction capped per tick. Pairs: rock↔rock, ship↔rock, cargo↔rock, fragment↔everything. Impact impulse drives damage (`DAMAGE` replaced by thresholds × impulse) and the new `impact` event that drives shake and sparks.
4. **Locality (§4):** the narrow phase runs inside `AsteroidManager.updateMotion`'s single pass, or over a bounded **active-body set** (`awake` and `sleeping` like the `boosted` set, pruned each pass). Kinematic belt drifters that no ship, cargo or fragment has touched skip pair tests. Extend `beltTraversalInstrumentation` to count the new set; never relax the pass count.
5. **Fragments:** server-authoritative only when they can hit things (size ≥ a threshold), with inherited parent linear and angular velocity plus a radial impulse, a short lifetime, a settle-then-despawn rule, a cap per sector, **transient** (never checkpointed), and deterministic ids (parent id + index). Dust, sparks and small shards are client-only (map-client §8).

### 8.2 Ship authority and sync (the no-snap requirement)

- **Keep client-owned free flight**, which preserves feel.md hard check 1, "input stays instant". Move ship contact response **into the shared core and run it on the client too**. The client resolves its own ship↔rock and ship↔cargo contacts against its predicted rocks and keeps flying. The server runs the same contact on its side, applies the rock's share of the impulse, damages, and **widens the pose envelope** (`legalSpeed` gets a contact or tow allowance derived from the same shared impulse) instead of calling `applyExternalImpulse` and opening a new epoch. Reserve epochs for true teleports (furnace travel, respawn, rescue, contour bridge) and for real cheating rejections.
- **Corrections become smooth, not snaps.** Where the server must override (an epoch), keep a render-only error offset that decays over 100–200 ms (the simulation pose is exact and the drawn pose converges). That respects "no smoothing on heading or position" for input, because the offset only appears on server corrections.
- **Rocks near the local pilot:** predict them on the client with the shared step, including collisions with the local ship and cargo. Fast-forward each snapshot row by `clientTick − snapshot.gameTime` (send `gameTime` per frame; it exists) and blend the residual error the same way instead of `ASTEROID_POSE_SNAP_PX` snapping. Hard-snap only beyond a large threshold (a teleport or a new row).
- **Remote ships, their cargo, and rocks no local body touches:** use a **snapshot-interpolation buffer** rendered about 100 ms behind (3 frames at 30 Hz), with capped extrapolation on stalls (the 2% loss means about 400 ms TCP head-of-line stalls; see `netem.mjs`) and blend-back on recovery. That replaces `RemoteShipMotion`'s extrapolate-first model. Consider raising snapshots to 60 Hz deltas only if bytes allow; the 30 Hz timer is independent of frames, so stamping `gameTime` matters more than rate.
- **Tow spring rope:** the cable state moves from the module `WeakMap` into the actor row (`towCable {targetId, restLength}`), so it reaches snapshots, prediction and reconnects. Use a shared `stepTowSpring(host, cargo, cable)` damped spring with `F = k·max(0, d − rest) + c·v_rel`, a tension cap and a snap threshold that emits an event. It applies equal and opposite impulses scaled by inverse masses, so cargo swings and the Hauler feels the load. The client runs it for its own tow (host and cargo both predicted) and the server runs it authoritatively. Visual sag and swing (rope nodes) stays client-only, from the endpoints and tension. Delivery (`FurnaceDeliveryManager`) and the towed smash (`resolveTowedAsteroidImpacts`) then key off cargo momentum: a smash breaks by impulse and emits a big impact.
- **Determinism budget:** float maths across V8 instances is deterministic for identical op order. Keep the shared step order-stable (spatial index insertion order already is) so client prediction matches the server in the common case.

### 8.3 Dependency order

1. **Protocol v4 skeleton plus reset path:** bump the version, fix all §2.2 sites and tests, bump `WORLD.generation`, and make generation-first reset in `WorldStore` survive v3 rows (start-twice test). Land it green before any physics so every later piece rides v4. Get John's sign-off on the production wipe before merge.
2. **Hit-size canon:** normalize rock outlines and ship hulls to their circles, and add the shared draw-equals-hit test. Physics is built on these shapes. Coordinate with the client lead.
3. **`shared/physics` core** (bodies, mass, contact impulse, drag, sleep) with unit tests. Server integration in `updateMotion` with the active-body set. The belt-pass guard must stay green.
4. **Ship contact without epochs:** client predicts contacts, the server mirrors them with a widened envelope; delete the ram-teleport path. Test at 150 ms and 2% with netem.
5. **Client prediction and correction model:** tick-stamped rows, fast-forward, error-offset blend for local rocks, and an interpolation buffer for remotes. This is a prerequisite for anything else to look synced.
6. **Tow spring** (state on the row, two-way impulses, prediction, snap and taut events), then **delivery and smash rewired to momentum**.
7. **Fragments and debris** (server-capped transient rows plus client-only cosmetic debris), then **impact and juice events** for the client (shake, hit-stop and flashes per feel.md).
8. **Docs and gates throughout:** `snapshot-v4.md`, `belt-passes-per-frame.md`, `persistent-world.md`, `gameplay-changes.md`, `asteroid-interactions.md`, AGENTS.md lines, Wiki pages plus `wiki:review` batches, and regenerated wiki media on this x86_64 box.

### 8.4 Risks

- **Server cost:** thousands of awake rocks with pair tests. Mitigate with sleeping drifters, the bounded active set, and `GEOROIDS_PERFORMANCE=1` tick p95 measured with 3+ pilots in the busiest field (benchmarks `loaded-battle`).
- **Envelope widening is an anti-cheat surface:** derive allowances only from server-known contacts and tows, never from client claims.
- **Wiki media determinism:** the demos import the server physics, so any RNG or order change rewrites every GIF. Regenerate once per physics milestone, not per tweak.
- **Test churn:** about 41 protocol files and about 109 server unit files. Port them; never skip or delete.
- **The `.gauntlet/` lint surface:** harness `.mjs` files and every `.md` here must stay Biome and markdownlint clean until the final cleanup commit.
