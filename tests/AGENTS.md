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
or the data belongs elsewhere: a rule about the build belongs in the build (`npm run build` runs
the Wiki check, the TypeScript build and `scripts/check-built-client.ts`), and a rule about data in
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

- Folders by area: `game/` (joining, flying, the universe map, two pilots together), `wiki/`
  (the field manual) and `server/` (rules over real sockets and engine logic). Each test file
  covers one functional area, and each test name says what a person can do or a caller sees:
  "A pilot can …", "A reader can …", "The server …".
- A test file holds only its scenarios, their wiring and the constants they read; every function
  they call lives in a helpers module. An area's is `<area>.helpers.ts`; `server/` has none yet, so
  create it with the first helper you add. `tests/helpers/` holds only what two or more areas use:
  `fixtures.ts` (below), `browser.ts` (the loopback-only Chromium, the `PHONE` and `DESKTOP`
  visitors and console error collection), `game-server.ts` (the built client served by the real
  server), and for `server/` the `wire-client.ts` socket client and `scenario-cleanup.ts`.
- Server scenarios may use the engine's named test hooks (`placeActorForTesting` and its kin) to
  set a scene a player would take minutes to reach; they never stand in for the server itself.
- `e2e` scenarios take the game and Chromium as fixtures, never from their own setup hooks: `it` from
  `tests/helpers/fixtures.ts` gives each test file one `game` and one `browser`, started at first
  use and closed after the file's last test. `game` is `createServerInstance` on a loopback port
  with a fresh in-memory world, serving `dist/` on its own origin as a Railway preview does, so the
  client joins over the real same-origin `/ws`.
- The game page finds its controls by the element ids and roles in
  `scripts/ci-browser-sanity-controls.ts`; the hosted sanity check loads the candidate's copy. What the canvas
  draws is read from the frames the server sends the page (`watchPoses` in
  `tests/game/game.helpers.ts`), never from the page's own state.
- Write each scenario from what a player or caller would really do; a test must fail if the
  behavior it names is removed.
- Before deleting a test, map each rule it enforced to a scenario or a gate check, or record that
  the behavior was retired.
- Test the happy path: a player doing a normal thing on a desktop or a phone, plus a gate refusing
  what it exists to refuse (the server rejecting an oversized message). Inject a fault only where
  the failure would otherwise go unnoticed, such as a failed checkpoint, and name why in the file.
  Never stand in for the server.
- Each test case, its share of the file's setup included, stays under 30 seconds on CI; less
  coverage beats a slower test. A longer one names its reason in a comment, and its PR names the
  test and its runtime.
- Expectations come from the Wiki front matter in `content/wiki/` and from what the server reports
  (`/health`, the frames it sends), never from the code under test.
- Every browser scenario fails on a console or page error.

```sh
npm run build && npm run browser:install   # once per change: the built client and Chromium
npm test                                   # every scenario, both suites
npm run test:server                        # the socket scenarios alone, no build needed
npm test -- tests/game/joining.test.ts     # one area
```

CI's `scenario-tests` lane builds and runs both suites; `npm run check:changed` runs only the static
checks before a push, and `npm run gate` runs CI's static, Actions and scenario lanes locally
([CI and local review](../docs/ci-and-local-review.md)).

## Basic manual browser sanity check

For a visual change, open the affected page, try the changed control or a short join/steer/fire
flow, and check obvious rendering and console errors at desktop and phone widths. Keep it brief and
report what was actually observed. A `/preview` URL sanity check is the same brief check;
cloud-session mechanics live in [cloud sessions](../docs/agent-operations.md#cloud-sessions).

## Hosted browser sanity

The `Browser sanity` workflow is an optional check of the WebGL2 renderer in real
Chromium; the `e2e` scenarios draw with the Canvas 2D renderer. Every exercise
opens the game with `?renderer=webgl2` (plus `performance=1`, or `collect` for
`phone-diagnostics`, which exposes the backend the page reports) and fails unless
the page draws WebGL2 frames, because the renderer falls back to Canvas 2D
silently. Hosted runners have no GPU, so Chromium draws WebGL2 in software:
the run checks that the renderer starts and draws, not GPU behavior or
performance. Dispatch it from `main` with an exact commit when a renderer change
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
records a short flight and map visit through `/?performance=collect&renderer=webgl2` in a mobile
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
