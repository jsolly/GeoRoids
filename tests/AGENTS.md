# Writing GeoRoids tests

There are two suites, both player scenarios. The `e2e` suite serves the built client from the real
game server and drives Chromium through what a pilot or a wiki reader does. The `server` suite
(`tests/server/`) connects real WebSocket clients to a real game server and checks the rules a
browser cannot see quickly: hits, loot and satellite pickups, rejoining, restarts, maintenance and
shutdown. There are no unit, component, tooling or built-output tests. A check that needs neither
belongs elsewhere: a rule about the build belongs in the build (`npm run build` runs the Wiki check,
the TypeScript build and `scripts/check-built-client.ts`), and a rule about data in the schema or
loader the build runs. John's December 15, 2026 request to match his other repositories' lighter
suite (jsolly-website PR #316) replaces the November 12 rule that banned browser suites; he kept
the server connection tests the same day.

Vitest runs through `config/testing/vitest.ts`, selected by `TEST_SUITE` (an unknown name fails).
`npm test` runs both suites; `TEST_SUITE=e2e` needs `npm run build` and `npm run browser:install`
first, and `npm run test:server` needs neither. Each runs at most four files at once, never more
than the CPUs the machine gives it, because each file runs its own game server (and, for `e2e`,
Chromium). The server holds one world per process, so each file runs in its own forked worker.

- Folders by area: `game/` (joining, flying, the universe map, two pilots together), `wiki/`
  (the field manual) and `server/` (rules over real sockets). Each test file covers one functional area, and each test name says what a
  person can do: "A pilot can …", "A reader can …".
- A test file holds only its scenarios, their wiring and the constants they read; every function
  they call lives in a helpers module. Each area has one, `<area>.helpers.ts`. `tests/helpers/`
  holds only what two or more areas use: `fixtures.ts` (below), `browser.ts` (the loopback-only
  Chromium, the `PHONE` and `DESKTOP` visitors and console error collection), `game-server.ts`
  (the built client served by the real server), and for `server/` the `wire-client.ts` socket
  client and `scenario-cleanup.ts`.
- Server scenarios may use the engine's named test hooks (`placeActorForTesting` and its kin) to
  set a scene a player would take minutes to reach; they never stand in for the server itself.
- Scenarios take the game and Chromium as fixtures, never from their own setup hooks: `it` from
  `tests/helpers/fixtures.ts` gives each test file one `game` and one `browser`, started at first
  use and closed after the file's last test. `game` is `createServerInstance` on a loopback port
  with a fresh in-memory world, serving `dist/` on its own origin as a Railway preview does, so the
  client joins over the real same-origin `/ws`.
- The game page finds its controls by the element ids and roles in
  `scripts/ci-browser-sanity-controls.ts`, which the hosted sanity check shares. What the canvas
  draws is read from the frames the server sends the page (`watchPoses` in
  `tests/game/game.helpers.ts`), never from the page's own state.
- Write each scenario from what a player would really do; a test must fail if the behavior it
  names is removed.
- Test the happy path: a player doing a normal thing on a desktop or a phone. Write no
  fault-injection tests: no failed writes, malformed messages, refused sockets, broken builds or
  stand-ins for the server.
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
  fact, an acknowledgement, `/health`, an element appearing), never on a fixed sleep. A ceiling on
  that wait only bounds a hang; never assert on elapsed time, frame rate, CPU speed or how many
  frames something took.
- Assert facts that hold on every run: an id, an owner, a protocol version, a field's presence, a
  relationship between two pilots' views of one frame. Do not assert on positions or counts that
  depend on how many simulation frames ran before a message arrived, on scheduler order between two
  sockets, on network jitter or on an unfixed random seed. Compare two pilots' views only within one
  server tick (the `tick` every v4 frame carries), never across wall-clock moments.
- Set the scene with the named test hooks rather than flying there, so the scene does not depend on
  how fast input reached the server.
- Every server scenario starts its server on the manual loop with a seed it names:
  `createServerInstance({ loop: 'manual', seed })`, or `crew.start({ seed })` with `Crew` in
  `tests/server/server.helpers.ts`; the manual loop refuses to start without one, and the browser
  scenarios' world takes the production default seed by name (`tests/helpers/game-server.ts`). No
  timer runs; the server's clock is a `SteppedServerClock`, and the world, its 30 Hz broadcast
  and its once-a-second save advance only through `step(frames)` (`crew.step`), one game tick of
  server time per frame. Every window the server measures on that clock (the reconnect grace, a
  laser's lifetime, a join throttle, a stale pilot's departure) then spans the same frames on every
  run, so write a duration as frames: the 2000 ms reconnect grace is 120 frames. `Crew` starts
  each test on a fresh clock at the same epoch, and `crew.restart(world)` keeps it running on
  across a restart. A step broadcasts every second frame, and a pilot owes the server an
  acknowledgement before it is sent the next frame, so read the world through `Crew`'s pilots
  (`frame()`, `next()`), which make two socket round trips before asking the server to broadcast;
  a scenario that broadcasts by hand after stepping makes the same two round trips first. Commit a
  saved world with `checkpointer.checkpoint()` and `whenIdle()` before a restart reads it, never
  through the shutdown's own time-bounded flush.
- Nothing in the world is drawn from a hidden source. Every random draw in a game rule comes from
  the world's seeded `RNGService`; every entity the world makes is named by a counter, never a UUID:
  rocks, saved point loot, bots and pilots by the world's `WorldIds` (`rock-17`, `points-4`,
  `bot-2`, `pilot-3`, saved with the economy row so a restart never reuses a name), and short-lived
  ones by their manager (`laser-N`, `probe-N`, `pickup-N`, `loot-N`, `spider-N`). So a pilot who
  joins first on a fresh world is `pilot-1`, on every run. `npm run check:determinism` fails if
  `server/core`, `server/world` or `shared/` call `Math.random`, `Date.now`, `performance.now`,
  `new Date(` or `randomUUID` beyond its short allow-list (the realtime clock itself, and metrics
  and logs that never feed game state); `check:changed`, the gate and CI's static lane run it.
- Never read pixels or `readPixels`: what a GPU, driver or font stack draws differs by machine.
  Read what the canvas draws from the frames the server sends.
- A behavior that cannot be checked this way gets no automated test. Its owning doc states the rule
  and says that no automated test guards it; do not keep a test that is "mostly green".

```sh
npm run build && npm run browser:install   # once per change: the built client and Chromium
npm test                                   # every scenario, both suites
npm run test:server                        # the socket scenarios alone, no build needed
npm test -- tests/game/joining.test.ts     # one area
```

CI's `scenario-tests` lane builds and runs both suites; `npm run check:changed` runs only the static
checks before a push, and `npm run gate` runs the complete battery locally.

## Basic manual browser sanity check

For a visual change, open the affected page, try the changed control or a short join/steer/fire
flow, and check obvious rendering and console errors at desktop and phone widths. Keep it brief and
report what was actually observed. A `/preview` URL sanity check is the same brief check;
cloud-session mechanics live in [cloud sessions](../docs/agent-operations.md#cloud-sessions).

## Hosted browser sanity

The `Browser sanity` workflow runs the basic sanity check once daily at 10:23 UTC against
the scheduled `main` commit. It uses an ephemeral local world on a hosted runner,
so the daily run checks the repository build rather than the live production site.
GitHub scheduling is best effort. Manual dispatch remains available with an exact
candidate commit as a scoped alternative to the basic local sanity check.
For a UI change, dispatch from `main`, with the candidate PR kept in draft.
The verification script comes from the workflow commit, separately from the
candidate checkout. It checks desktop and mobile Chromium viewports, joins through
the start screen, sends playfield input, opens and closes the map, visits `/wiki/`
and `/debug`, and fails on page or console errors. Because that script is older
than the candidate it checks, `scripts/ci-browser-sanity-controls.ts` finds what it
drives by the components' element ids (plus the role each control must keep),
never by visible copy, so a candidate may rename a control and still pass before
it lands. To rename one of those ids, first land a script change that accepts the
old and the new id, then the component change, then drop the old id. The mobile
profile opens the map as a phone pilot does, holding a touch on the radar until
the map appears, since a tap leaves it closed. It retains screenshots, short
videos, the server log and a receipt, including on failures. It also prints the
receipt JSON in the `Run the local browser sanity` step's log, so an agent can
read the verdict without downloading the artifact. The receipt also records up
to 50 console warnings and a dropped-warning count. Inspect every warning; a
truncated warning inventory cannot establish a clean console.

Read the actual receipt and inspect the images before marking the PR ready. Then
arm native squash auto-merge on that head
(`gh pr merge <n> --auto --squash --match-head-commit <sha>`). A green job alone
does not certify appearance.
Missing, failed or mismatched-commit evidence remains unverified. This workflow
does not replace the mandatory local code gate, independent review, production
sanity check or physical-device acceptance. Mobile emulation does not establish iPhone
memory behavior, physical touch, audio or remote-motion quality. Regression assertions
belong in the scenario suite; keep this a small manual sanity check.

The optional `focus` input selects one brief exercise, with `basic` retaining the
default checks above. `remote-motion` joins two independent pilots, retains the
observer's video and before/after images, and records only their identified
authoritative poses while the subject steers. It does not interrupt snapshots or
assert packet-free animation or perceptual quality. `phone-diagnostics` uses
`/?performance=collect` in one mobile-viewport runtime, records a short flight
and map visit through Start/Stop/Download, and retains the raw export plus a
checksum-verified summary. Its receipt counts optional bitmap-budget and
heartbeat fields; absent fields on a main self-check do not prove a candidate
implements them. Inspect the actual candidate's raw fields and clocks. These
exercises remain manual evidence, with physical iPhone acceptance still required.

The remote observer loads the exact candidate's production snapshot decoder as
code under test. Trusted workflow code verifies the checkout and decoder file,
then validates only the identified finite poses it needs; the sanity assertions
stay in the verification checkout. The receipt records both commit identities
and the candidate decoder file hash. Protocol rejection or a malformed result
fails the focus without retaining joined credentials or raw worlds.

## Manual performance and media tools

Keep manual measurement fixtures and their instrumentation under `benchmarks/` and
`scripts/harness/`; production must not import either. Browser benchmarks and frame
measurements are manual tools outside the gate. Wiki media uses node-canvas and Python with `scripts/wiki-media-requirements.txt` (`WIKI_MEDIA_PYTHON`); it needs no browser. CI's `wiki-media` lane verifies its
committed baseline ([Wiki maintenance](../docs/wiki-maintenance.md#generate-or-verify-gifs)). Manual runner/frame measurements enter the
common-Git heavyweight queue and retain their complete outcome and cleanup evidence.

Compare equivalent scenarios with a pinned harness and preserve raw samples,
participants, final state and exact work counts. Timing and frame pacing need
calibrated repeated measurements. Follow [benchmark guidance](../benchmarks/README.md).
