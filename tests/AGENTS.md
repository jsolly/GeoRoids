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
first, and `npm run test:server` needs neither. Each runs at most four files at once, never more
than the CPUs the machine gives it, because each file runs its own game server (and, for `e2e`,
Chromium). The server holds one world per process, so each file runs in its own forked worker.

- Folders by area: `game/` (joining, flying, the universe map, two pilots together), `wiki/`
  (the field manual) and `server/` (rules over real sockets and engine logic). Each test file
  covers one functional area, and each test name says what a person can do or a caller sees:
  "A pilot can …", "A reader can …", "The server …".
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
measurements are manual tools outside the gate. Wiki media uses node-canvas and Python with `scripts/wiki-media-requirements.txt` (`WIKI_MEDIA_PYTHON`); it needs no browser. Regenerate its
committed baseline on linux-x64 ([Wiki maintenance](../docs/wiki-maintenance.md#generate-gifs)). Manual runner/frame measurements enter the
common-Git heavyweight queue and retain their complete outcome and cleanup evidence.

Compare equivalent scenarios with a pinned harness and preserve raw samples,
participants, final state and exact work counts. Timing and frame pacing need
calibrated repeated measurements. Follow [benchmark guidance](../benchmarks/README.md).
