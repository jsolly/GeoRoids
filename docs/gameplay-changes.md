# Changing gameplay

Read this before changing gameplay, physics, controls, rendering, multiplayer,
saved-world or frame-pacing behavior. Module ownership lives in
[architecture](agent-operations.md#architecture); testing rules live in
[tests/AGENTS.md](../tests/AGENTS.md).

## Trace the change

Name the player-visible result and the side that owns it. When a change crosses
client and server, follow one input through client prediction, server
acceptance, the snapshot and rendering. Trace every changed shared field from
its producer through the wire format to its consumer.

Build on the existing TypeScript and WebSocket stack, the `getInstance()`
managers and the tuning constants. Do not add a second physics engine, network
layer or game loop. The world renderer follows the
[art canon](../georoids-art/style-guide.md#renderers): one shading model shared
by a hand-written WebGL2 world renderer and its Canvas 2D twin, which draws Wiki
media, browsers without WebGL2 and context loss. Add no rendering library,
engine or third backend. The HUD stays on its own 2D canvas or Svelte DOM above
the world. Each body has one hit circle that every collision path and the
drawing share ([one shape per body](../georoids-art/style-guide.md#one-shape-per-body)).

## Authority and timing

- The server decides movement, damage, death, score and respawn. A client
  display fix must not skip server validation.
- When changing reconciliation, check motion epochs, input acknowledgments,
  snapshot sequences and baselines. Keep stale-packet rejection and resync.
  WebSocket order holds within one connection only; reconnects still need an
  explicit baseline.
- Change client collision prediction and server resolution together. Exercise
  fast projectiles, simultaneous contacts and sector or world boundaries for the
  mechanic you touched.
- Keep the motion model whole (`src/network/prediction/`). The local hull is
  flown at once and resolves its own rock contacts with the shared core; each
  simulation step sends one pose, naming the rocks it bounced off and how many
  of the server's kicks its hull has felt; the
  server repeats those contacts (`ContactCombat.poseContact`), never guesses
  one from a changed velocity, and widens
  the pose envelope only from contacts and tows it computes itself, against its
  rocks on exactly the pose's own tick and on any course the browser may still
  have them on (`RockPasts`). Anything new outside the belt pass that turns a
  rock goes through `AsteroidManager.turn`, and anything that takes hold of one
  calls `taken`, or a pilot who bounced off the course it left is put back. The
  tick, like the bounce, is the pilot's word: meet rocks only on the tick
  `ContactCombat.flownFor` allows, never on the pose's own. A rock may be
  struck on the tick a pose was flown for before the server has run it, so a pose too
  fast for its bounce waits for its tick before it is refused. A bounce that leaves the hull no faster than its own
  flight could be lets it outrun nothing (`Ship.takeBlow`), because the server
  allows it nothing for one either; a held
  contact never opens an epoch, so a pilot pressed against a rock steers away
  as soon as the server reads the turn. The local
  hull is eased out of an overlap at most `SHIP_CONTACT.HULL_PUSH_PER_TICK` a
  frame, so a snapshot that corrects a rock onto it never throws it; a hull on a
  contour rail is never eased, since the server refuses a pose off its line. Server
  corrections of the local hull are a render-only offset that fades in about
  150 ms (`LocalCorrection`); heading and input are never smoothed
  (`tests/game/flight.test.ts`). Rocks near
  the hull are predicted at its tick and eased onto each snapshot carried
  forward to that tick (and again whenever the measured trip moves the tick), all together, through rock-on-rock contact and the
  contacts of every pose the snapshot has not read (`RockMotion`,
  `resolvePoseContact`), so a shoved rock, and the rocks it knocks, never wait
  on a hold and every pilot draws them in one place once the shove has reached
  them, within 8 px at one tick
  (`tests/server/rams-under-latency-keep-every-pilot-in-step.test.ts`, which
  also holds a pilot against a rock for three seconds and steers away on one
  epoch). Until then a rock someone else struck is drawn on its old course for the
  trip the news takes: a rock knocked at 1 px a tick stands about 18 px off for a
  pilot 150 ms away, then is eased over in about a quarter of a second. That gap is
  the latency itself, and shrinks to nothing with it. Remote ships, their cargo and
  other rocks
  are drawn 100 ms behind the newest snapshot (`NetClock`,
  `RemoteShipTimeline`), and a page that hung passes its clock over the steps it
  dropped unflown. Each body keeps its snapshots as far back as it can be drawn
  (`MotionSamples`), so it glides on while a page catches up or its drawn clock eases
  onto a connection that just got quicker; when the snapshots stall, a rock drawn from them
  coasts on from the newest with the shared belt step, so a rock that meets
  nothing is drawn where the server has it however long the stall lasts (the
  same test's stalled crewmate), and only a contact the stalled pilot has not
  heard of eases back once it hears. A blow whose pose reached the server late moves
  its rock by all it has carried it since, so two rows can stand tens of px apart; a
  rock drawn from them eases that over too, at most 4 px a frame
  (`RockMotion.easeLeap`). The ramming pilot's own page carries each row through the
  poses the server had yet to read, and meets each with the rock on the course it had
  on that pose's tick: the server turns a rock on the tick the blow was flown, so the
  page takes the old course to end where the two cross, not at the row that told of
  it (`RockMotion.noteCourse`). A pause in the snapshots is a pause in the news of
  every blow, so the server keeps sending to a pilot who is only far away, or whose
  connection has lost a segment. One whose connection is slower than the snapshots is
  sent no more than it carries, because a queue of them makes the news later still
  ([the send window](protocol/snapshot-v4.md)). A rock that starts or stops being predicted keeps
  the tick it was drawn at and runs onto its new timeline within about 150 ms
  (`RockMotion.drawnTick`), so a pilot it drifts toward draws it where every
  other pilot does at that tick, never an interpolated pose stamped as a
  predicted one (the same test's drifting rock). The local tow cable is flown
  the same way: the hull takes its share of the shared spring on its next step
  (`RockMotion.takeHullPull`) and the server pulls only the cargo from the
  flown pose. Cargo other pilots also hold, such as a colossal deposit two
  Haulers crew, is drawn from snapshots, yet each crew hull still takes its
  share live against that cargo carried on from its newest snapshot
  (`RockMotion.towHeldCargo`), so every Hauler on a cable feels the load
  (`tests/server/tow-cables-swing-haul-and-snap-like-springs.test.ts`).
  Epochs are only for teleports and refused poses. A blow the browser missed
  reaches its hull as a kick, on a contour rail too: the hull is thrown off the
  rail where its pilot sees it and flies on, never put back.
- Keep the wave of a contour ride one change of velocity on one tick, worked out by
  both sides from the same poses (`waveShove` in `shared/rideWave.ts`): the server
  for each accepted pose (`RideWaves.follow`), the rider's page for each pose it
  sent (`RockMotion.repeatPose`), after that pose's own contact. It visits only the
  rocks the spatial index files near the next stretch of the ride, on one pose a
  second per rider. A new exemption belongs in `waveSpares`, which both ask
  (`tests/server/a-ride-parts-the-belt.test.ts`).
- Keep the red line's look ahead (`rocksInTheWay` in
  `src/network/prediction/beltAhead.ts`) on the belt's own laws: rocks drift, take
  the beats to come and knock each other about (`resolveContact`) before they meet
  the rider. A shoved rock often runs into another and comes back; without that
  step about a quarter of the warnings come too late to act on. It asks only the rocks
  that pass near the line, and works from contact to contact, not frame by frame.
  It flies the ride with the engine the hull has, so a held brake is forecast at the
  crawl (`rideEngine`), as the wave's reach is; only a ride not yet begun is judged
  with the brake let go.
- Keep bolts on the clock of the world they fly through (`BoltMotion`). A
  pilot's own bolts fly on the prediction clock, among the rocks predicted for
  that tick; a crewmate's fly at the newest tick heard from the server, not held
  back the 100 ms their ship is, and meet the rocks where the snapshots have
  them at that tick, not predicted ones run back to it: a rock slowing from a
  break or a knock is several px from there. Each page flies a bolt itself from
  the shot with the function the server flies its shots with (`flyBolt` in
  `shared/boltFlight.ts`), and stops it at the first rock, spider, silk, probe,
  hive sac or, once it has bounced, hull on its path. Keep that one function for
  both, and keep it sweeping a bolt past each rock in the rock's own frame
  (`startBesideRock`): a rock drifts as far in a tick as a bolt flies, so a test
  of the bolt's step alone lets a face pass over the bolt unseen. Both sides also
  sweep a new shot from the hull's rim to the muzzle (`rockBeforeMuzzle`): the
  guns stand out past the hull, so a small rock at the nose lies behind them. A rock is
  often drawn at another tick than the bolt nearing it, so the bolt leans over
  by that drift as it closes and meets the face the pilot sees
  (`RockMotion.leanInto`); everything else is met where it is drawn. A snapshot
  row says how far along that path the bolt is, and moves it off only when the
  server's bolt struck or bounced where the page's did not: a bolt behind or
  ahead of its clock closes the gap within about 150 ms by flying faster or
  slower, at least half speed and never backward
  (`tests/server/bolts-fly-evenly-and-stop-where-they-hit.test.ts`).
  `GameController.motionReport()` counts drawn-hull jumps and corrections.
- Keep the fixed server tick, bounded catch-up and render interpolation.
  Hide/resume and reconnect must not start a second loop or replay held input.
- Keep world, camera, logical viewport and backing-store coordinates separate.
  Check resize, device pixel ratio and pointer conversion when rendering or
  aiming changes.

## Controls, audio and lifecycle

- Test held actions apart from press and release edges. Check blur,
  hide/resume, menu focus, pointer cancellation and the return to play.
- For touch, steer and fire together, lift and replace the steering finger while
  another stays down, and rotate the viewport. Physical touch claims need a real
  device.
- Audio stays behind the user-gesture activation and mute controls. A restart or
  reconnect must not duplicate sounds, listeners, sockets or loops.
- Never add a local pause that suggests the shared world paused.

## Saved world

Read [persistent world](persistent-world.md) first. A new flight, a death, a
reconnect, a server restart and a world reset each keep different state.

- Never change `WORLD.generation` as a test reset. It wipes saved progress.
- When the save format changes, load old saved rows and start the server twice.
- Changing `TERRAIN.CONTOUR_INTERVAL` changes the save format: rocks riding a contour store its
  height, and the server refuses to start on a height the new spacing has no line for. Raise
  `WORLD.generation` in the same change.
- Keep resume tokens out of logs, fixtures and reports.

## Evidence

Pick the evidence that matches the change. A build, a unit test or one
screenshot alone does not prove a gameplay change.

| Change                     | Show                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Movement or combat         | Steer, fire, collide, take damage, die, respawn and keep playing; the server outcome matches the client display                       |
| Input or HUD               | Current bindings, focus/blur and resize at the affected desktop and touch widths                                                      |
| Multiplayer or snapshots   | Two independent clients see each other's actions and the same authoritative result; disconnect and rejoin leave no duplicate entities |
| Saved world or pilot state | An isolated database: change state, disconnect, restart, return and read it back                                                      |
| Rendering or performance   | The changed scene and camera states on both world backends, console and network errors, matched-workload measurements                 |

Two mocked players are not two connected browsers. For a multiplayer check
without a local browser, use CI's `scenario-tests` lane: `tests/game/multiplayer.test.ts`
joins two pilots from two pages and has one watch the other steer.

A coordinate difference between client and server logs does not prove a bug on
its own. Correlate the client and server records by player, connection and
receive time, and treat the server record as the authority
([diagnostics](diagnostics.md#find-the-same-incident-on-both-sides)).

For performance work, follow [benchmarks](../benchmarks/README.md). Keep the raw
frame intervals and report p95 and p99 with the device, browser and viewport.
Canvas submission time is not presented FPS, direct server ticks are not live
capacity, and desktop mobile emulation is not phone GPU, thermal or frame-pacing
evidence. Never reset a budget or turn a report-only threshold into a gate
without John's approval.

## Hand off a play-test

Before asking John to play, run `npm run dev:check`. Start a stopped session
with `npm run dev`. The game server does not reload. After changing `.env.local`
or any server input that `scripts/server-release-inputs.mjs` lists (such as
`server.ts`, `shared-types.ts`, `server/`, `shared/` or `setup/`), restart a
running session with `npm run dev:kill`, then `npm run dev`. Play against that
local pair through the client's `/ws` proxy, never the production server. Give John the client URL the launcher printed and
the checkout's absolute path. From a cloud session, send screenshots and
recordings as attachments he can open; a container file path is not evidence.

## Report

Lead with any required check that did not run. Then give the changed player
behavior, the checks actually run, browser and device evidence, multiplayer or
saved-state evidence, open gameplay gaps, and the Wiki pages changed or why none
were. Keep mobile emulation apart from physical-device results, and local
multiplayer apart from production.
