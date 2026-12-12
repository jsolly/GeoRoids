# Lead plan: AAA 2.5D overhaul

Lead-only. Never hand this file, its folder or its names to a blind critic.

## Machine limits

- 4 cores, 15 GB RAM, no GPU: WebGL runs on SwiftShader. Every capture or perf run goes through `flock /tmp/claude-0/s/855914813762/scratchpad/harness.lock`, so only one browser session measures at a time.
- At most two repository gates at once.
- Critics cannot hear. Audio is judged from spectrograms, loudness, onset timing and event sync against the reference clips.

## Waves

### Wave 0: references, maps, harness, stack spike

1. Reference capture (done): CYGNI, Sky Force Reloaded, Starblast.io, Nova Drift, GALAK-Z.
2. Client and server maps (done): `map-client.md`, `map-server.md`.
3. Judging harness: `../harness/README.md`.
4. Renderer stack spike: custom WebGL2 versus three.js versus Canvas 2D, measured at 390x844 under 4x throttle.

### Wave 1: foundations (gate-judged, not art-judged)

1. F1 canon: rewrite `georoids-art/style-guide.md` and every doc rule that forbids lit, filled, faceted objects (map-client section 7).
2. F2 protocol v4 skeleton and world reset (map-server 8.3 step 1).
3. F3 render seam: draw list, one shading model, GPU world backend, portable 2D backend for Wiki media and fallback, HUD canvas split, camera module. Perf go or no-go.
4. F4 shared physics core: bodies, mass, impulse contacts, sleep, active-body set; ship contact without epochs; client prediction and correction model; tow spring on the actor row; fragments and impact events.

### Wave 2: art and feel pieces (builder and blind-critic loop each)

| Id | Piece | Reference frames and clips for the blind set |
| --- | --- | --- |
| P1 | Contour floor, contour lock, streamlines | mockups in-game, starblast flight |
| P2 | Scout and Hauler lit models, bank, engine trails, crew colors | cygni flight and ship detail, sky-force flight, galak-z flight |
| P3 | Rocks by mineral: faceted, lit, rim, hit flash and wobble | starblast busy asteroids, nova-drift, mockups |
| P4 | Mining hits and rock breaks: sparks, fragments, dust, hit-stop | starblast hit sparks, nova-drift hit sparks |
| P5 | Big explosion and towed-rock smash: layered blast, shockwave, shake | cygni explosions, sky-force explosions, galak-z explosions |
| P6 | Weapons: muzzle flash, tracers, impact flares, ricochets | cygni weapons fire, galak-z weapons fire |
| P7 | Tow cable: spring rope, snap, sag, swing | mockup haulers towing |
| P8 | Furnace and delivery: golden flame, intake swallow, reward pop | mockups town square and haulers towing |
| P9 | Town Square and orange conduits | mockups town square |
| P10 | Lilac EO satellites and loot pickups | sky-force pickup stars, starblast gems |
| P11 | Spiders and combat with them | mockups hauler spider combat, motion clip |
| P12 | Ship damage, death, respawn | cygni and galak-z hit and death moments |
| P13 | Camera feel: follow, lead, speed zoom, shake | all flight and combat clips |
| P14 | In-game HUD and radar | sky-force HUD, starblast HUD, nova-drift HUD |
| P15 | Title screen and ship picker | mockups title |
| P16 | Hangar and inventory: hero model, exploded view, compare deltas | starfield ship systems and inventory, cygni and sky-force upgrade screens |
| P17 | Sound effects | every clip with sound |
| P18 | Music | every clip with sound |
| P19 | Phone layout and touch controls | sky-force and starblast HUD, mockups |

### Wave 3: coherence and qualification

1. One fresh agent plays start to finish on desktop and phone between major waves and smooths seams.
2. Perf guardrail (light): the emulated busy co-op run in this container shows no obvious regression in main-thread work per frame. Perf never outranks look, feel and fun.
3. Sync qualification: netem at 150 ms and 2% loss; no visible snap.
4. Wiki pages, `wiki:review` batches, regenerated Wiki media, `npm run gate`, CI green.
5. Final cleanup commit deletes `.gauntlet/aaa-2-5d/` and any config exclusion it needed.

## Loop rules per piece

1. Builder works in its own worktree branch off `gauntlet/aaa-2-5d`.
2. A capture agent runs the harness against that worktree and builds blind sets.
3. A fresh critic gets only the blind sets plus the live running game; never code or the builder's summary.
4. Ours loses or ties: the critic names the single biggest gap, and the builder goes again. No round cap.
5. Ours wins every pair: the piece merges into `gauntlet/aaa-2-5d` after `npm run check:changed`.

## Self-sufficiency and perf

Every check in this loop runs in this container. Nothing waits on John or on his Chrome.

- **Main focus:** look, feel, juice, readability and fun, judged blind against the references.
- **Perf is a light guardrail only:** no new per-frame work that obviously regresses the emulated busy co-op run (headless Chrome here, 390x844 at 4x CPU throttle, labelled emulated). The number watched is main-thread work per frame; SwiftShader fps is noted, never gated.
- **One-time reference, not a gate:** today's game on an Apple M3 in Chrome 159 at desktop size ran a locked 60 fps with frame CPU p95 2.6 ms (2026-12-12, `711c20e`).
- No real-phone testing for now (John, 2026-12-12).
