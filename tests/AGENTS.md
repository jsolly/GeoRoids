# Writing GeoRoids tests

Every test is a scenario test: it names a behavior a player, a reader or a caller would notice and
fails if that behavior breaks. A scenario is not necessarily a browser test: enter at the cheapest
real point that exercises the behavior. There are two suites. The `e2e` suite serves the built
client from the real game server and drives Chromium through what a pilot or a wiki reader does.
The `server` suite (`tests/server/`) connects real WebSocket clients to a real game server and
checks the rules a browser cannot see quickly: hits, loot and satellite pickups, rejoining,
restarts, maintenance and shutdown. Tricky engine logic that a socket scenario would take too long
to reach enters at the function its caller uses, and its scenario lives in `tests/server/` too.
There are no tests of internal helpers, components, tooling or built output. A check of the build
or the data belongs elsewhere: a rule about the build belongs in the build (`npm run build` compiles
the Wiki, runs the TypeScript build and `scripts/check-built-client.ts`), and a rule about data in
the schema or loader the build runs. John's December 15, 2026 request to match his other
repositories' lighter suite (jsolly-website PR #316) replaces the November 12 rule that banned
browser suites; he kept the server connection tests the same day.

Vitest runs through `config/testing/vitest.ts`, selected by `TEST_SUITE` (an unknown name fails).
`npm test` runs both suites; `TEST_SUITE=e2e` needs `npm run build` and `npm run browser:install`
first, and `npm run test:server` needs neither. In a Claude Code cloud session, `.cursor/install-app.sh`
installs the pinned Chromium instead and exports `PLAYWRIGHT_BROWSERS_PATH` (its printed line, or
the session environment the SessionStart hook writes). When the download host refuses, the image's
older `/opt/pw-browsers` build stands in under the pinned revision's name; CI runs the pinned one. Each runs at most four files at once, never more
than the CPUs the machine gives it, because each file runs its own game server (and, for `e2e`,
Chromium). The server holds one world per process, so each file runs in its own forked worker.

- Folders by area: `game/` (joining, flying, the hangar, the universe map, two pilots together), `wiki/`
  (the field manual) and `server/` (rules over real sockets and engine logic). Each test file
  covers one functional area, and each test name says what a person can do or a caller sees:
  "A pilot can …", "A reader can …", "An operator can …", "The server …".
- A test file holds only its scenarios, their wiring and the constants they read; every function
  they call lives in a helpers module. Each area has one, `<area>.helpers.ts`. `tests/helpers/`
  holds only what two or more areas use: `fixtures.ts` (below), `browser.ts` (the loopback-only
  Chromium, the `PHONE`, `DESKTOP` and `HALF_DESKTOP` visitors, the held page clock and console error collection),
  `game-server.ts` (the built client served by the real server), `hang-guard.ts` (the one hang
  bound every wait shares), and for `server/` the `wire-client.ts` socket client. Whatever a
  server helper opens (a socket, a child process, a scratch directory) it closes with
  `onTestFinished`, which Vitest runs in reverse order: a socket closes before the world it joined,
  and a `scratchDirectory` made before its world starts is removed only after that world, and any
  world restarted on it, has closed its files.
- Server scenarios build their world with `testWorld({ seed, scene })` from
  `tests/server/server.helpers.ts`. It starts the real server on the manual loop with a loopback
  port, joins each pilot in the scene over a real WebSocket, then places pilots, rocks, the AI
  Worker, satellite pickups and points loot with the engine's named test hooks
  (`placeActorForTesting` and its kin) before the first frame is stepped, so a scene a player would
  take minutes to reach starts the same way on every run. The hooks never stand in for the server
  itself, and no in-memory transport replaces the sockets. The world closes when the test finishes.
- Scenarios take the game and Chromium as fixtures, never from their own setup hooks: `it` from
  `tests/helpers/fixtures.ts` gives each test its own `game`, started fresh from the same seed and
  closed after the test, so no test depends on which ran before it (`replayGame` is a second such
  world, for a scenario that plays the same inputs twice and compares, and `crewGame` is one whose
  saved crew campaign is on, for a scenario that downs a pilot); and each test file one
  `browser`, started at first use and closed after the file's last test. `game` is
  `createServerInstance` on the manual loop and a loopback port with a fresh in-memory world,
  serving `dist/` on its own origin as a Railway preview does, so the client joins over the real
  same-origin `/ws`.
- The game page finds its controls by the element ids and roles in
  `scripts/ci-browser-sanity-controls.ts`; the hosted sanity check loads the candidate's copy.
  What the canvas draws is read from the frames the server sends the page (`Seen` in
  `tests/game/game.helpers.ts`, decoded from the page's own log of what its game sockets received),
  never from the page's own state.
- Write each scenario from what a player or caller would really do; a test must fail if the
  behavior it names is removed.
- Before deleting a test, map each rule it enforced to a scenario or a gate check, or record that
  the behavior was retired.
- Test the happy path: a player doing a normal thing on a desktop or a phone, plus a gate refusing
  what it exists to refuse (the server rejecting an oversized message). Inject a fault only where
  the failure would otherwise go unnoticed, such as a failed checkpoint, and name why in the file.
  Never stand in for the server. Every such scenario is deterministic
  ([Deterministic scenarios only](#deterministic-scenarios-only)).
- Each test case, its share of the file's setup included, stays under 30 seconds on CI; less
  coverage beats a slower test. A longer one names its reason in a comment, and its PR names the
  test and its runtime.
- Expectations come from the Wiki front matter in `content/wiki/` and from what the server reports
  (`/health`, the frames it sends), never from the code under test.
- Every browser scenario fails on a console or page error.

## Deterministic scenarios only

John's December 15, 2026 rule: "Some simplification was made to the tests. We now only have
scenario-based tests. Please make sure we only include tests that can be tested deterministically.
I don't want tricky tests that can fail if the timing/environment isn't perfect." So every scenario
passes or fails the same way on every run and every machine:

- Wait on an explicit condition the server or page reports (a joined message, a frame carrying the
  fact, an acknowledgement, `/health`, an element appearing) or on a number of stepped frames, never
  on a fixed sleep or wall time. Every such wait's wall-clock ceiling is `HANG_GUARD_MS`
  (`tests/helpers/hang-guard.ts`), above Vitest's 60 s test and hook timeouts, so Vitest reports a
  hang first and no wait doubles as a speed limit; never assert on elapsed wall time, frame rate
  or CPU speed. A timer the server does not own but a scenario depends on is held: the half-open
  `/logs` scenario fakes `setTimeout` while it asks for the refused upgrade, so the `ws` library's
  30 s close timer cannot end the peer first.
- Assert facts that hold on every run: an id, an owner, a protocol version, a field's presence, a
  relationship between two pilots' views of one frame, the world a seed and its inputs produce.
  Do not assert on scheduler order between two sockets, network jitter or an unfixed random seed.
  Compare two pilots' views only within one server tick (the `tick` every v4 frame carries).
- Set the scene with `testWorld`'s scene or the named test hooks rather than flying there, so the
  scene does not depend on how fast input reached the server.
- Every server scenario names its seed: `testWorld({ seed })`, and `createServerInstance({ loop:
  'manual', seed })` underneath it; the manual loop throws without an integer seed, and the
  browser scenarios' world takes its own named seed (`tests/helpers/game-server.ts`). No timer runs; the
  server's clock is a `SteppedServerClock`, and the world, its 30 Hz broadcast, its join throttle
  and its once-a-second save advance only through `world.step(frames)` (`game.step` for the
  browser world), one game tick of server time per frame. Every window the server measures on that
  clock (the reconnect grace, a laser's lifetime, a join throttle, a stale pilot's departure) then
  spans the same frames on every run, so write a duration as frames: the 2000 ms reconnect grace
  is 120 frames. Each `testWorld` starts on a fresh clock at the same epoch, and
  `world.restart({ seed, path })` keeps it running across a restart. A step broadcasts every
  second frame, and the server ages each pilot's unacknowledged frames on the same stepped clock,
  so `await world.step(frames)` waits after every broadcast until each connected pilot has applied
  its frame and the server has read the acknowledgement, as a client that keeps up does; which
  frames a pilot is sent never depends on how fast the machine stepped. Read the world through the
  world's pilots (`frame()`, `next()`), which make two socket round trips before asking the server
  to broadcast and, like `step`, wait after it until every connected pilot has applied its frame.
  Every stepped frame also waits until the world writer has committed what it was handed: on the
  manual loop a once-a-second save that finds the writer still busy throws rather than landing on
  whichever frame the disk finishes, so a file-backed world saves on the same frames on every
  run. A socket that closes is gone once `world.left(pilot)` (or `game.pagesGone()`) says
  the server saw it; count the grace in frames from there. Commit a saved world with
  `world.save()` (a checkpoint the writer has committed) before a restart reads it. A manual-loop shutdown
  waits for its sockets, the world writer, the client log and the debug report worker with no
  deadline, and a debug report request there has none either; Vitest's hook timeout bounds a
  hang.
- Browser scenarios hold the page's clock and its randomness: `heldPage(context, seed)` in
  `tests/helpers/browser.ts` starts Playwright's `page.clock` already paused before `goto`, and
  replaces the page's `Math.random` with a generator seeded by `seed` (so the client's spawn point
  and every other draw repeat; give each page in a scenario its own seed). `Frames` plays in
  lockstep, one game frame at a time: the pages run the frame with `page.clock.runFor` one after
  another in the order the scenario listed them, the server reading every message a page sent
  before the next page plays (so what two pages send on one frame reaches the server in the same
  order on every run), then the world steps one frame. A scenario that watches a long flight may
  play a device that draws 30 pictures a second (`Frames`' third argument, 2): each picture then
  spans two world frames, and the world still steps them all. Messages are counted on both ends of each
  page's game socket, and before any page plays, after every page frame and world frame, and after
  every input, `Frames` settles: it counts what the server has sent each page, waits until each
  page has received that much, then waits until the server has read every message every page
  sent, repeating until a pass in which the server sent nothing more and no page sent anything
  new. That drains what the server sends outside a step the same way (the snapshot a
  later pilot's join broadcasts to the pages already in, the replies to an input, and the
  acknowledgement a page sends on receipt), so no page plays a frame with a message still in
  flight. A key, click or touch a scenario gives a page between frames goes through
  `frames.act(input)`, which runs the input and then settles before the next page acts or the next
  frame plays; a Space tap, for one, sends its shot the moment the key comes up. Every visitor's
  context runs in UTC with the `en-US` locale, a held page runs no CSS animation or transition,
  because the compositor runs those on the machine's clock rather than the page's, and its sound
  and music start off, because audio files load and decode on the machine's clock and network; no
  scenario plays audio. A playfield tap, flick or wheel gesture is judged on the
  event's own `timeStamp`, which follows the machine's clock rather than `page.clock`, so no
  scenario uses one; the phone map scenario holds the radar button, which runs on the page's
  timers. Join and a desktop click need no page time. `joinAs`
  skips the title's launch with S, the brake, which hands the pilot their parked ship and neither
  fires nor steers it, and runs inside `frames.act`, so each page's join and its acknowledgement of the joined world have
  reached the server before the next page joins. A
  dialog closing, a phone's long press and a heartbeat do need page time, so wait for them with
  `frames.until(ready, label, maxFrames)`, which plays frames until the page shows the result and
  fails after `maxFrames`, a bound taken from what it waits on (the radar's 500 ms hold is 30
  frames); never bound it with wall time. Read what a page's client sent and received from the page
  itself (`sentOnGameSockets`, `reportedHeadings`, `receivedOnGameSockets`), not from Playwright's
  socket events, which reach the test later. A scenario about latency puts its page on a slower
  connection with `delayGameSockets(page, ms)` once it has joined: each message then waits on the
  page's held clock, so it lands on the same frame on every run.
- The game page loads as `/?worldRenderer=canvas2d`, so every machine draws the world with the
  Canvas 2D twin and no scenario depends on a GPU, driver or software rasterizer; the WebGL2
  renderer has no browser scenario. A console or page error still fails the scenario: there is no
  waiver list.
- Nothing in the world is drawn from a hidden source. Every random draw in a game rule comes from
  the world's seeded `RNGService`; every entity the world makes is named by a counter, never a UUID:
  rocks, saved point loot, bots and pilots by the world's `WorldIds` (`rock-17`, `points-4`,
  `bot-2`, `pilot-3`, saved with the economy row so a restart never reuses a name), and short-lived
  ones by their manager (`laser-N`, `probe-N`, `pickup-N`, `loot-N`, `spider-N`). The server
  names a pilot from `WorldIds` when a current page (one with a guest key and page session)
  joins, so the first page to join a fresh world is `pilot-1`, on every run; an older client's
  keyless join keeps the id it sent, which is how the server scenarios' wire clients join, under
  ids they fix by name (`Ada`, `pilot`). `npm run check:determinism` fails if
  `server/core`, `server/world`, `server/services`, `server/communication`, `shared/` or
  `server/createServer.ts` reach
  `Math.random`, `Date.now`, `new Date`, `performance.now`, `process.hrtime`, `process.uptime` or
  `os.uptime`, a value that differs between processes or machines (`process.pid`,
  `process.memoryUsage`, `os.hostname` and their kin), a date formatter's `format` or
  `formatToParts` given no date, `randomUUID` or another `crypto` random source, a timer
  (`AbortSignal.timeout` included) or the `Function` constructor, beyond its counted allow-list (the realtime loop and clock, the disk writer and
  shutdown bounds, private resume keys, and metrics and logs that never feed game state), each
  allowance tied to the declaration its uses sit in. The list is longer than the approved design's
  "short allow-list" because the check covers more than `server/core`, `server/world` and `shared/`
  as that design named them: every entry is a metric, log, timer or bound in those wider
  directories, counted and given its reason. It resolves each call through the TypeScript checker, so aliases and bracket
  reads count. Because it reads only those files, a rule file may import a value from any other
  module only through a short import allow-list (the logger, metrics, `SERVER_RELEASE_ID`, the
  environment's configuration, debug reports and the HTTP routes `createServer.ts` mounts), so a
  helper elsewhere cannot launder the clock into a rule, and an import it cannot resolve is
  reported rather than left to the type check; and casting `Math`, `Date`,
  `performance`, `crypto` or `globalThis`, or handing one to an `any` or `unknown` value, fails,
  because the checker can no longer see which member is read. The check also runs itself on an
  in-memory fixture that does all of these, and fails if any goes unreported. `check:changed`, the gate
  and CI's static lane run it.
- The same seed and inputs play the same world. `the-same-seed-and-inputs-play-the-same-world`
  plays every saved replay in `tests/server/replays/` twice from a fresh world in the test's
  process and once in a separate Node process (`playReplayInAnotherProcess`), and compares the
  SHA-256 hash of the world state (`worldState`/`worldHash` in `server.helpers.ts`: the whole
  world `snapshots.wholeWorld()` serialises, the live shots and the seeded random stream's
  position) from the moment the scene is placed, through the scene's own setup frames, after every
  frame; a difference fails with the first tick that differs. A replay is JSON: a `name`, a `seed`, a `scene` in `testWorld`'s shape, a frame count,
  the `inputs` each pilot sends on a given frame (`fly`, `fire` at a rock, or a raw message `send`;
  inputs on one frame are handled in the order listed), `"saved": true` to play on a world saved
  to a file so its saves cross the world writer's thread, and optional `expect`ations of the last
  frame. When a bug is found, save the seed, scene and
  inputs that reproduce it as a new replay there, with the `expect` the fix must meet, before
  fixing it. In the browser, `crewVolley` (`tests/game/game.helpers.ts`) has two pages join with
  nothing in flight, then each tap fire between the same two frames through `frames.act`, the
  first page's shot read before the second page's key goes down; it plays this in `game` and again
  in `replayGame`. The scenario requires no shot before the volley, exactly `laser-1` from
  `pilot-1` and `laser-2` from `pilot-2` after it on both runs, and the two worlds' hashes to
  agree on every frame after the volley.
- A scenario that varies between runs is never retried until it passes: find what varies and
  remove it. One clean run per commit is the bar, and there is no random-play run.
- Never read pixels or `readPixels`: what a GPU, driver or font stack draws differs by machine.
  Read what the canvas draws from the frames the server sends.
- A behavior that cannot be checked this way gets no automated test. Its owning doc states the rule
  and says that no automated test guards it; do not keep a test that is "mostly green".

```sh
npm run build && npm run browser:install   # once per change: the built client and Chromium
# A bare Linux machine also needs Chromium's system libraries: docs/agent-operations.md, Playwright browsers.
npm test                                   # every scenario, both suites
npm run test:server                        # the socket scenarios alone, no build needed
npm test -- tests/game/joining.test.ts     # one area
```

CI's `scenario-tests` lane runs both suites, split over five machines, after `npm run check:shaders` (every WebGL2
program the renderer builds, compiled and linked in the same Chromium; it is a build check, not a
scenario); `npm run check:changed` runs only the static checks before a push, and `npm run gate`
runs CI's static, Actions and scenario lanes locally
([CI and local review](../docs/ci-and-local-review.md)).

## Basic manual browser sanity check

For a visual change, open the affected page, try the changed control or a short join/steer/fire
flow, and check obvious rendering and console errors at desktop and phone widths. Keep it brief and
report what was actually observed. A `/preview` URL sanity check is the same brief check;
cloud-session mechanics live in [cloud sessions](../docs/agent-operations.md#cloud-sessions).

## Hosted browser sanity

The `Browser sanity` workflow is an optional check of the WebGL2 renderer in real
Chromium; the `e2e` scenarios force the Canvas 2D twin (`?worldRenderer=canvas2d`).
Every exercise opens the game on its default WebGL2 renderer with `?performance=1`
(or `collect` for `phone-diagnostics`), which exposes the backend the page reports,
and fails unless the page draws WebGL2 frames, because the renderer falls back to
Canvas 2D silently. Hosted runners have no GPU, so Chromium draws WebGL2 in software:
the run checks that the renderer starts and draws, not GPU behavior or
performance, and its waits (`HANG_GUARD_MS`) only end a hang. Dispatch it from `main` with an exact commit when a renderer change
needs that look. It also runs
daily at 10:23 UTC against `main`, and skips a day when `main` has not moved since
the last successful daily run. It serves the candidate with an ephemeral local
world on a hosted runner, never the live site. The `basic` exercise joins on
desktop and mobile Chromium viewports, sends playfield input, opens and closes
the map, visits `/wiki/` and `/debug`, and fails on page or console errors. It
loads `scripts/ci-browser-sanity-controls.ts` from the candidate, so a change
that renames a control id updates that module in the same commit. It retains
screenshots, short videos, the server log and a receipt, and prints the receipt
JSON in the `Run the local browser sanity` step's log. Mobile emulation does not
establish physical touch, audio or iPhone memory behavior. Regression assertions
belong in the scenario suites.

The optional `focus` input selects one other exercise. `remote-motion` joins two
pilots and records the observer's view of the subject's authoritative poses while
it steers, decoding them with the candidate's own snapshot decoder, which trusted
workflow code verifies against the checked-out commit first. `phone-diagnostics`
records a short flight and map visit through `/?performance=collect` in a mobile
viewport and retains the raw export with a checksum-verified summary.

## Manual performance and media tools

Keep manual measurement fixtures and their instrumentation under `benchmarks/` and
`scripts/harness/`; production must not import either. Browser benchmarks and frame
measurements are manual tools outside the gate. Wiki media uses node-canvas and Python with `scripts/wiki-media-requirements.txt` (`WIKI_MEDIA_PYTHON`); it needs no browser. Regenerate its
committed baseline on linux-x64 ([Wiki maintenance](../docs/wiki-maintenance.md#generate-gifs)). Manual runner/frame measurements enter the
common-Git heavyweight queue and retain their complete outcome and cleanup evidence.

Compare equivalent scenarios with a pinned harness and preserve raw samples,
participants, final state and exact work counts. Timing and frame pacing need
calibrated repeated measurements. Follow [benchmark guidance](../benchmarks/README.md).
