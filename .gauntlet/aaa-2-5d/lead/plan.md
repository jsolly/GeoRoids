# Lead plan: AAA 2.5D overhaul

Lead-only. Never hand this file, its folder or its names to a blind critic.

## Machine limits

- 4 cores, 15 GB RAM, no GPU: WebGL runs on SwiftShader. **Record on GitHub's machines, not here** (`harness/README.md`, "Stepped recordings" and "Remote captures"): frame by frame for blind sets, live on the Macs for real-time clips. What must run here (live play, `perf.mjs`) goes through `/tmp/claude-0/s/855914813762/scratchpad/live-slot.sh <command>`, which takes `harness.lock`, stops after 5 minutes (`LIVE_SLOT_MINUTES` up to 10) and caps memory at 4 GiB. Tests, checks and builds go through `gate-slot.sh` in the same folder.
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

### Wave 2b: new gameplay (builder, live-play fun critic and blind look critic each)

**North star (John, 2026-12-12): two players vs the world, mining, exploring and building together.** It is the most fun two-player game there is, and in single player the companion wingman is the second player. Every feature serves one of the three pillars, makes the two pilots need each other, or makes the world push back against the pair. Before this note the plan was mostly mining and fighting; exploring and building are now first-class pillars, and they are built first.

John also asked for new enemies and game elements, not only restyles; the lead picks them. Each feature ships fully built in the new look, needs no backward compatibility, keeps every pilot in sync, and respects the game-loop guards (tracked sets, no O(world) work, no disk in the loop). They start once the render engine (F3a) and the physics core (F4a to F4d) land, because each leans on lit objects, impacts, fragments or the spring tow. Build order: building, exploring, companion, then mining and the world's threats.

| Id | Pillar | Feature | What it is | How the pair needs each other |
| --- | --- | --- | --- | --- |
| B1 | Building | Crew outpost | The pair plants a beacon anywhere in open space and grows it into their own base from delivered ore: a furnace, a dock, a scanner mast that widens the pair's radar, turrets, a beacon light, and conduits that link back to Town Square. Each module visibly builds up (scaffold, welding sparks, lights on). The outpost is saved with the world, so it is still there next session, and it is the place the pair flies home to | One pilot tows ore in while the other fetches the next load or guards the cargo; the outpost belongs to the crew, not to one pilot |
| B2 | Building | Build orders | The outpost's next module posts a shared bill of materials on the HUD, such as 3 ice, 2 metal and a crystal core for the scanner mast, with a progress ring on the module's scaffold. Replaces the old crew-contracts idea (old G6) | Gives every session a shared goal and a reason to split roles; both pilots' deliveries fill the same bar |
| X1 | Exploring | Signals and derelicts | Faint signals appear at the edge of the scanner. Flying out finds things worth discovering: derelict ships to crack open, sealed caches, ancient beacons and buried crystal veins. Some need two ships at once: two clamps holding a hatch, or one ship powering a door while the other flies in. Finds pay out rare salvage and the blueprints that unlock outpost modules (feeds B1) | Two-key locks and split roles: one opens, one loots; one scouts ahead, one hauls the prize home |
| X2 | Exploring | Shared star chart | A fog-of-war chart that both pilots fill in as they fly. Discovered landmarks (derelicts, rich fields, gravity eddies, the outpost) stay marked and are saved, and either pilot can ping a find so the partner's HUD points to it. Gravity eddies (old G5) become a landmark type: drifting wells with rich rock fields at their rims, slingshot routes and a hull-crushing core | Splitting up to chart faster, then regrouping on a ping, is the core exploring loop |
| X3 | Exploring | Triggers, traps and events | John, 2026-12-12: "I love the idea of triggers, traps, events." The world is full of things the pair can set off, fall into and react to, and discoveries are often guarded by a trap or start an event. **Triggers:** twin pressure pads, paired beacons or relays on opposite sides of a wreck that must be held or hit within two seconds of each other to open a vault, power a gate or light a beacon that reveals part of the star chart. **Traps** around rich deposits and wrecks: drifting proximity mines that wake when a prize rock is lifted off its cradle, tripwire lasers between pylons that call leeches or the Warden, a rock ring that collapses shut when the core is pulled out unless one ship holds it open with its tow cable, and decoy wrecks whose hatch opens onto a leech nest. **Events** started by discoveries: cracking a derelict starts a reactor countdown (tow the core out before it blows), lighting an ancient beacon calls a meteor storm or wakes a Warden, and a distress signal turns into escorting a drifting pod home. **Chain reactions on purpose:** mines, volatile rocks, tripwires and the physics shockwave can be set up against enemies or to crack a vault. Every trap is telegraphed (glow, sound cue, HUD warning), so it feels fair and learnable | Triggers need two ships at once; a trap is a puzzle one pilot holds open while the other grabs the prize; events turn a find into a shared escape or a shared race; chains are something the pair plans together |
| C1 | All | Companion wingman (old G7) | A solo pilot gets an AI wingman that plays the second player in all three pillars: it mines beside you and tows ore to the outpost's current build order, flies out to scan signals and pings finds, holds the second clamp on a two-key lock or the second pressure pad, calls out traps, helps set up chain reactions, escorts your cargo and baits the Warden while you flank. It reads as a teammate with intent, not a bot wandering about. Built on `server/core/BotFleet.ts` and `shared/aiShips.ts`, or a replacement | John, 2026-12-12: in single player the companion acts as the second player |
| M1 | Mining | Volatile rocks (old G4) | Plasma-veined rocks that glow brighter under stress from hits, cable tension or bumps, and chain-detonate when overloaded. Worth a lot if towed gently home, and the source of the crystal cores build orders ask for; they can be flung at enemies | One pilot shoots off the leeches and clears a path while the other tows gently; one primes a rock while the other throws it |
| W1 | World | Leech swarm (old G1) | Small flocking drones that hunt towed cargo and outposts, latch on, siphon ore and drag the tow; bright blasts scatter them | Escort play: the hauler tows, the partner defends. Raids on the outpost give the pair a reason to build turrets and fly home |
| W2 | World | Warden (old G2) | A slow armored sentinel guarding the richest derelicts and crystal veins: a shielded front, a glowing weak core at the rear, and a telegraphed sweeping beam. Drops rare salvage and blueprints | A co-op gatekeeper on the exploring map: one pilot baits while the other flanks |
| W3 | World | Meteor storm (old G3) | An announced sector event, sometimes set off by lighting an ancient beacon (X3): burning meteors streak in with warning trails, knock rocks around, hurt ships, threaten the outpost and leave cooling star-iron chunks worth towing home fast | Shared chaos and a race against time; matches the mockup HUD line "Meteor shower ends in 29s" |

**What changed from the first gameplay list:** crew contracts became build orders on the pair's own outpost (B2). The gravity eddy became an exploring landmark (X2) rather than a standalone hazard. Triggers, traps and events (X3) were added at John's request and tie into exploring. The Warden now guards exploring sites, and leeches raid outposts as well as cargo, so the world's threats push on mining, exploring and building instead of standing alone.

**Fun test for each piece:** a fresh critic plays it live with 2 pilots, then solo with the companion (does it feel like playing with a good friend?), then with 3 pilots as the sync and busy-scene check, on desktop and phone. The critic asks three questions: does it make two players mining, exploring or building together more fun; do the two pilots need each other; and does it fit the whole game. Then it blind-compares the piece's look and juice against the references. If, after a real improvement attempt, the critic says a feature does not earn its place, it is removed completely (`/remove-feature` discipline), not left half-built.

### Wave 3: coherence and qualification

1. One fresh agent plays start to finish on desktop and phone between major waves and smooths seams.
2. Perf guardrail (light): the emulated busy co-op run in this container shows no obvious regression in main-thread work per frame. Perf never outranks look, feel and fun.
3. Sync qualification: netem at 150 ms and 2% loss; no visible snap.
4. Wiki pages, regenerated Wiki media, `npm run gate`, CI green.
5. Final cleanup commit deletes `.gauntlet/aaa-2-5d/` and any config exclusion it needed.

## Loop rules per piece

1. Builder works in its own worktree branch off `gauntlet/aaa-2-5d`.
2. A capture agent runs the harness against that worktree and builds blind sets.
3. A fresh critic gets only the blind sets plus the live running game; never code or the builder's summary.
4. Ours loses or ties: the critic names the single biggest gap, and the builder goes again. No round cap.
5. Ours wins every pair: the piece is done. Its builds already reach `gauntlet/aaa-2-5d` every round (see Progress previews).
6. Reviewers never plant deliberate evasions of `check:determinism`; its rule set is frozen (John, 2026-12-16). Same-seed replay scenarios guard behavior.

## Progress previews (John, 2026-12-15 and 2026-12-16)

John follows progress on one link: the Railway preview of jsolly/GeoRoids#1088. There's no Vercel preview, no `preview/` branch, and no second PR.

1. After every critic round, winners and losers alike, and at least once per wave, merge every piece branch's latest commit into `gauntlet/aaa-2-5d`. Keep both pieces' intent when they conflict. The Wiki source-review gate is gone (2026-12-16): until a piece branch has merged `gauntlet/aaa-2-5d` back, delete any `docs/wiki-source-review/` records and any `src/wiki/articleSources.json` it brings in. Unjudged work is fine on this branch, because nothing reaches main until every critic passes and the final cleanup commit is in.
2. Check types, `check:shaders` and `build`, smoke-test in a browser, then push.
3. Comment `/preview` on #1088, alone on the first line, followed by the Claude Code footer. Wait for the reply, confirm `/preview-release.txt` serves the pushed SHA, then play it in a browser. It runs the whole stack on a throwaway world.
4. Send John the Railway link, the SHA, and which pieces are in it, judged or not.
5. Builders merge `gauntlet/aaa-2-5d` back into their piece branch before they start their next round.

## Self-sufficiency and perf

Every check in this loop runs in this container. Nothing waits on John or on his Chrome.

- **Main focus:** look, feel, juice, readability and fun, judged blind against the references.
- **Perf is a light guardrail only:** no new per-frame work that obviously regresses the emulated busy co-op run (headless Chrome here, 390x844 at 4x CPU throttle, labelled emulated). The number watched is main-thread work per frame; SwiftShader fps is noted, never gated.
- **One-time reference, not a gate:** today's game on an Apple M3 in Chrome 159 at desktop size ran a locked 60 fps with frame CPU p95 2.6 ms (2026-12-12, `711c20e`).
- No real-phone testing for now (John, 2026-12-12).

## Asset tools

Added 2026-12-15 after John asked whether builders need tools such as Blender.

- **GeoRoids is 2.5D, not 3D (John, 2026-12-15).** Every tool must serve the canon: one flat top-down plane, an orthographic straight-down view, lit and faceted low-poly objects, drawn by the WebGL2 renderer and the Canvas 2D twin with one shading model. A tool earns a place only if its output reaches that pipeline. Reject 3D engines and runtimes (three.js, Babylon, Godot, Unity), perspective or tilted cameras, depth of field, PBR texture sets, rigged or skinned animation, photogrammetry and high-poly AI mesh generators. Blender authors low-poly faceted meshes for our own renderer. **Menu-stage exception (John, 2026-12-15):** the title's hero shot and the hangar and inventory previews may show true 3D with a perspective camera the player can turn, as in `references/starfield-ui/` (art canon, "Menu stage"). Those stage models need real depth and module splits, which is where Blender earns its place; they still come from the same mesh source as the play models, use the same shading functions, and are drawn by our WebGL2 renderer and the Canvas 2D twin (projected and painted back to front), never by a second 3D engine.
- **Anything adopted is documented and installable (John, 2026-12-15).** When the lead adopts a tool, the same change adds it to `docs/asset-pipeline.md` (what it is for, the exact version, how to install it, which `scripts/models/` or other build script uses it, its licence) and to a repository setup script, pinned and checksum-verified like `scripts/setup-agent-environment.sh` does for mise. Offline authoring tools go in an opt-in `scripts/setup-asset-tools.sh`, linked from `docs/development.md`, so ordinary sessions and CI do not download them; a tool CI or the gate runs goes in the default setup. A tool that is only in a scratch venv is not adopted. These files live outside `.gauntlet/`, so they survive the final cleanup commit.
- **Headless Blender is available** as the `bpy` Python module (Blender 5.3.1), verified in this container: it builds meshes and exports glTF. Install it in a scratch venv, never in the repo: `python3 -m venv /tmp/claude-0/s/855914813762/scratchpad/bpyvenv && /tmp/claude-0/s/855914813762/scratchpad/bpyvenv/bin/pip install bpy` (already installed there; about 1.1 GB; recreate it if the container was replaced).
- **Use it where hand-built geometry limits quality:** the hangar's hero ship and its exploded modules with mount axes (p16), the title screen's hero shot (p15), and higher-detail Scout and Hauler hulls (p2). Rocks and the floor stay procedural in TypeScript.
- **Rules:**
  1. Blender is an offline authoring tool only. Commit the Python script that builds each model (under `scripts/models/`) next to the asset it writes, so the asset can be rebuilt. It is not a package dependency and CI does not run it.
  2. Output must feed the renderer's own mesh format, so the WebGL2 renderer and the Canvas 2D twin keep one shading model and drawn bounds still match hit sizes. If a glTF is loaded, the twin draws the same facets.
  3. Keep assets small and served same-origin; no CDN.
- **John approved installs (2026-12-15):** "feel free to install what you need to create a great game." Install any tool that helps, into scratch space or the repo's own setup, never as a hidden runtime dependency. Paid services, new accounts and API keys still go to John first, and every shipped asset needs a licence that allows it (CC0, made here, or what John's rulings below allow).
- **Also installed:** ffmpeg and ImageMagick (`convert`). No image-generation model is available, and the art canon's lit, faceted style does not need one.

## John's rulings on assets and vendors (2026-12-15, 19:35)

1. **Fonts:** SIL Open Font License display fonts are allowed in shipped HUD, title and menus (for example Orbitron, Chakra Petch, Exo 2 from npm `@fontsource`), self-hosted, with the licence text shipped beside them. No CDN.
2. **Sounds:** royalty-free recorded sounds are allowed in addition to synthesized ones (Freesound CC0 or CC-BY, ElevenLabs, Sonniss royalty-free), for one-shot moments; loops, layers and the score stay in code. Record each sound's source, author, licence and URL in the sound docs, ship attribution where the licence requires it, never use non-commercial (NC) licences, and update `docs/sounds.md`'s synthesized-only rule in the same change. Keys come through the environment's credential form, never in chat or the repo. **Freesound is live (2026-12-15, 20:00):** the environment's network secret answers `https://freesound.org/apiv2/` search and sound details (no key in code; the proxy adds it). Filter search to `license:"Creative Commons 0"` or `license:"Attribution"`. Use the `preview-hq-ogg` file, which this key can fetch; downloading originals needs OAuth2 sign-in by John, so ask the lead only if a preview is audibly not good enough.
3. **AI images:** reference and concept sheets through the Vercel AI Gateway are allowed with a hard cap of $25 in total. They never ship in the game or the repo's assets; keep them under `.gauntlet/aaa-2-5d/` and record each batch's cost in `lead/spend.md`.
4. **Vendors:** no second AI vendor. Builders and critics stay on Claude.
5. **Suno (connected 2026-12-15, Pro plan, commercial use included):** the session's Suno MCP tools (`mcp__Suno__*`, load them with ToolSearch) are open to the audio builder. Use `sounds-create` (1 credit for two takes) for one-shots and loops, and song generation only for the title theme and at most one ambient bed; the adaptive in-game score stays in code. Spend at most 500 of the account's monthly credits in this loop and log each call in `lead/spend.md`. Download only the takes you ship, record source, date and plan in the sound docs, and let the blind audio critic choose between Suno, ElevenLabs, Freesound and our synthesized versions.
6. **ElevenLabs (live 2026-12-15, 20:40):** a Starter-plan key limited to Sound Effects sits in the environment's network secrets; `POST https://api.elevenlabs.io/v1/sound-generation` with `{"text", "duration_seconds"}` returns a 128 kbps MP3 (verified). No key in code; the proxy adds it. About 200 credits per sound, or 40 per second with a set duration; keep the loop under 20,000 credits and log batches in `lead/spend.md`. Other endpoints are refused by design.

## Tool audit findings (2026-12-15, run wf_2e1a16b8-76f)

Builders and critics act on these; the lead adopts the tools in `docs/asset-pipeline.md` and `scripts/setup-asset-tools.sh`.

- **Audio sync verdicts were measured wrong.** The harness onset detector in `harness/media.mjs` (50 ms RMS, +9 dB over a running floor) finds 1 of 34 known impacts once the score plays (recall 0.029; 0.853 with the score muted). Until the harness logs each cue's play time from the page, critics treat "sync drift" and "one thump per impact" readings from it as unreliable, and judge sync by ear on clips captured with Music off.
- **Audio recipe bug:** in `scripts/sounds/sfx.ts` `impactDebris`, the rubble debris buffer is `length + 0.2` s long but decays with tau = 0.38 x length, so it stops at about -29 dB: a hard cut visible as a vertical wall at 1.0 s across 1.3-16 kHz. Extend the buffer to at least 7 tau or fade it to silence.
- **Audio density:** auditioning with a compressor and a short convolution tail gave +5 LU density and a +14 dB tail at the same peak. Port a compressor (about 30 lines) into `scripts/sounds/dsp.ts`; do not add pedalboard (GPL-3.0, Python, not byte-identical).
- **Recorded sample packs lost:** the CC0 OpenGameArt sci-fi pack was no better than our synthesized sounds; Kenney, Sonniss, Pixabay and Zapsplat are blocked from this container. The sounds are not the problem; the measurement was.
- **Mesh vertex budget:** every mesh instance runs `atlas.maxCount` vertex invocations (1143 today), even a 24-vertex loot gem. A Blender Scout came to 1815 vertices. Keep play hulls at or under about 1100 vertices, or bucket meshes by vertex count with one draw per bucket; menu-stage models may be denser in their own draw.
- **Blender import:** export GLB with `export_yup=False`; node names and `module` extras survive. The converter must cull facets whose normal points down rather than flip them as `addFacet` does (50 of 605 facets did); the menu stage uses real normals and a depth buffer. bmesh `inset_region` can silently do nothing, so build scripts assert their vertex and face counts.
- **Captures run on SwiftShader** (no GPU here): capture phones at DPR 2 or less, and treat frame rate and motion smoothness in phone clips as limited by the capture machine, not the game. No frame-rate number from this container is evidence.
- **Image metrics are screens, not judges:** open_clip separates us from references only coarsely, and SSIM on live captures varies more run to run than real regressions; use SSIM only on deterministic renders (the Canvas 2D twin or a frozen-clock scene).
- **Rejected:** Rapier (does not fix the netcode timing that causes rock disagreement, and conflicts with sector waking), Csound, glslang (the headless Chromium shader check covers more), AI 3D mesh generators.

## Round-3 findings from the lead (2026-12-22)

- **The "pixel sprite" hulls are our own composite, not low-resolution models.** The r3 ships critic (wow 4) called both ships low-resolution pixel art. They are lit meshes; the staircase comes from `heroes()` in `src/rendering/gl/glShaders.ts` on the ships branch. The dark keyline takes the maximum coverage at whole-pixel offsets, and the rim rounds each tap to a whole texel, so both borders step, and a desktop Scout is only about 70 px long at DPR 1. Supersample the hero tiles, sample them filtered, and build the rim and keyline from smooth sub-pixel coverage (or drop them). Judge the hull cropped alone at DPR 1 desktop and DPR 3 phone.
- **Round-3 phone frames understate every piece.** The quality governor steps a phone down to one world pixel per CSS pixel, with no MSAA, when frames run long, and this software-rendered machine always runs long. Rock and hull edges then step in blocks of three screen pixels beside sharp HUD text. Since 92ad3f1 `?performance=1&renderDpr=2` holds full resolution; judge edge quality in phone stills only from captures that use it. Merge the lead first, because older builds still step down with that option.

- **After you merge the lead (ece261c or later), run `npm ci` in your worktree.** `main` came in with newer packages, and Biome 2.6.10 now rejects `.sort()` without a compare function, a truthiness test on a `find()` result (`if (rock)`; write `if (rock !== undefined)`) and a return type wider than what the function returns. Run `npm run check:lint` before you commit.

- **`harness.lock` is only for recordings and live play.** On 2026-12-22 it had 13 jobs waiting, some for an hour. Run Vitest, `e2e` tests included, through `gate-slot.sh`: those scenarios step the world by hand, so a busy machine cannot change their result. Start a stack (`stack.mjs start`) with no lock, before you queue. Hold the lock for one capture command at a time, and queue only the scenarios you will look at.
- **Run the full test suite on GitHub:** `harness/remote/test-suite.sh CHECKOUT OUT`, in the background. Nine machines, 129 tests, under 3 minutes (2026-12-23), against timeouts and a queue here. Exit 0 means every part passed. Run only the one or two test files you are working on locally, through `gate-slot.sh`. Uncommitted edits are sent and become public.
- **Install once per worktree.** `.cursor/install-app.sh` deletes and reinstalls every package each time, so nothing in that checkout can run meanwhile. Run it only in a new worktree or after the lockfile changes, and never in the lead checkout while others record from it. Node and the repo's tools are already on `PATH`; every other command and commit needs no setup line.

## Restarted after the usage limit (2026-12-23 14:00)

Running agents were cut off between 11:42 and 11:58 and start again with the same prompt. The machine also restarted: **every stack, server and background job is gone; start your own again.** Files are all still there. **Pick up the half-finished work; do not start over or discard it.** In your worktree read `git status`, `git log` and `git diff` first, and your own scratch folder, keep what is sound, then finish the step. For a capture, check what is already in `captures/<piece>/<round>` and `blind/<piece>/<round>` and add only what is missing. End commit messages with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>` and the session line.

- **Recordings no longer run on this machine.** `live-slot.sh` refuses `capture.mjs` and `stepped.mjs`: its queue had grown to an hour. Record on GitHub (`RECORDER.md` section 1; `--clip-seconds 4` for a quick look). The local slot is for playing by hand and short scripted probes.
- **Uncommitted work in this checkout's harness** (`actions.mjs`, `probe.mjs`, `scenarios.mjs`: the `dodge` action and crash-warning reader) belongs to the p14-hud builder. Only that builder finishes and commits it.
- **Restarted 19:05 after a usage limit and a machine restart.** Every local stack is gone: start your own again. Your work folder and scratch folder are as you left them: look there first and continue, do not start over. Next limit: about 22:00, reset at 00:00; commit finished steps as you go.
- **Play and probe scripts run on GitHub** (`RECORDER.md` section 6): the local browser line refuses you when two jobs already wait.
- **Disk is short (about 8 GB).** Delete your own finished takes and code copies now, by full path.
- **The round 5 join is in the lead branch (e2e7259, 21:05).** Merge `gauntlet/aaa-2-5d` into your branch before your next capture, so every piece is judged in the same game.
- **Play, look and probe on GitHub, not in the local browser queue** (`remote.mjs play`, RECORDER.md section 6). On 2026-12-23 at 21:29 the local queue had jobs waiting 10 to 21 minutes; the GitHub route usually starts in 1 to 2. Use `live-slot.sh` only for a single quick look when nothing is waiting.
- **The title owns the whole-launch phone scenario** in `tests/game/joining.test.ts`. It takes 38 s alone and 51 to 57 s on this machine when busy, against a 60 s limit, so it times out for every other builder. Cut its cost at the source (the software stage's frame), or split it; keep what it asserts and leave the limit alone.
- **"Do not push" in your task does not forbid GitHub recording.** John approved it: `remote.mjs run`, `play` and `capture` commit to throwaway `gauntlet/aaa-2-5d-capture-*` branches and nothing else. Record your own work there and look at it in motion before you hand it in. Only your piece branch and `gauntlet/aaa-2-5d` are off limits for pushes.
- **The joined game is in `gauntlet/aaa-2-5d` since 15:45 (3de2bd6)**: round 4 of every piece, protocol v4 and the checked control fixes. Merge it into your branch when your work is sound, and resolve the clashes there: you know your own code best. Tool commands must carry `toolSequence` and player rows must carry `toolAck`: protocol v4 rejects messages without them. Handle this when you merge.
- **Save unfinished work often**: commit what is sound, so the next cut-off (19:00) loses little.

## One owner for work two critics asked for (round 5, 2026-12-23)

- **Meteors** (owner: HUD). The HUD critic saw them as thin hollow orange rings that look like pickups, while the radar shows red triangles, and all three pilots went down in both clips. The HUD branch draws the solid, lit, burning body and tail in the world, and the one warning language around it: same red and triangle in the world, on the radar and at the screen edge, at least a second before the hit. No other branch changes how a meteor looks.
- **Hull paint in play** (owner: ships). **Hull paint on the title and hangar stages** (owner since 19:35: hangar; see "One ship from hangar to title to play"). Critics of both asked for the same thing: dark, middle and light masses, worn paint, warm furnace light. The title branch merges the hangar's version (64e3109) instead of writing a second one; each stage keeps its own lights.

## Speed work after round 5 (2026-12-23)

The joined game is slower on desktop than 937f940 (21.5 against 26.6 fps on
GitHub's Macs, 10 runs each). Branch `gauntlet/aaa-2-5d-speed-terrain` owns the
fix until it is in the lead: the cost of building contour patches, the recharge
ring's first draw, the cost of the rocks' material and floor light, and soft
headlight shadows in `src/rendering/shipLighting.ts`. Piece builders leave those
costs to it, and merge the lead at the start of each round to pick it up. A
piece that adds work per pixel or per frame says what it costs on a Mac.

## Open faults after the round 5 join (2026-12-23)

Each builder takes its own row in its next round.

- HUD: warning banners show two texts while they cross-fade; a leftover digit
  sits beside the phone countdown; crew ships slide under panels, and tags
  crowd when ships overlap; the Contour Lock button goes blank for a moment on
  Canvas 2D; no scenario checks that labels keep clear of the rescue and
  callout panels; the Town Square label hides the '+18' of a delivery on
  desktop; 'Give up and respawn' is dark on dark while the button changes; the
  meteor triangle and countdown overlap the 'METEOR INCOMING' banner; on a
  phone held sideways a crewmate's hull ring crosses the storm line.
- Physics (approved and merged 2026-12-24, F4e 60b1f98). One follow-up round,
  F4f, started 2026-12-24, takes what its review left:
  - Bolts in flight stand still for a frame and then jump, on everyone's
    screen, whenever a snapshot arrives late or an extra one is sent (tow
    throw, purchase, refit, join): `AuthoritativeProjectileField.reconcileShip`
    puts each bolt where the snapshot has it and ignores the snapshot's age.
    With snapshots 0 to 2 frames late, 167 of 595 frames were uneven.
    An independent check (2026-12-24) found a second way in: a snapshot that
    arrives while a repaint is overdue is measured against a page clock that has
    not caught up, so passing `ticksLate` alone cures only part (live play on a
    Mac: 27% uneven steps before, 7% after; 59% and 29% on late frames, some
    backwards). What did better in a small model: leave bolts alone when the
    snapshot arrives, and place them at the next repaint, after
    `netClock.catchUp`, at snapshot position + velocity x (clock frame + newest
    receipt - snapshot tick), which may be negative. Bounces, rocks in the way
    and very late snapshots are untried. The reviewer must test pages that draw
    late as well as snapshots that arrive late.
  - A refused pose must log its bounce, contact allowance and steps flown
    (`acceptFreePose`): one honest pilot was refused once in a live run at
    150 ms and nobody can say why.
  - Rocks that appear close by, such as fresh fragments: a rail rider is still
    put back (4 of 30 rails when a rock appears 100 units ahead), and a free
    pilot rarely (1 in about 100 rough runs).
  - The shove scenario holds its 8 px bound on 8 of 48 seeds at 150 frames (the
    lead: 3 of 48). Fix the spread itself, and the stale comment at
    rams-under-latency-keep-every-pilot-in-step.test.ts:184.
  - Two fixes have no scenario that notices their removal: `Ship.railVelocity`'s
    second guidance pass and `validContourRoute`'s `pace`.
  - Staging logs harmless 'Invalid or stale' warnings that hide real refusals.
- Title: the Canvas 2D title and launch ship stays blocky for good on a slow
  machine (6 s and more on a GitHub Mac): it starts at the lowest resolution
  and only climbs if the machine keeps up. 937f940 drew it as plain facets.
- Ships: the AI Worker is nearly the same green as the player's own ship.
- Hangar: one phone Hangar tap in flight did nothing (1 of 5 tries); find out
  whether the game or the test tool lost it. A phone held sideways hides the
  'Dock at Town Square to refit' line, so dimmed modules give no reason.
- Lead: a meteor hit cancels the 3 s rescue hold. In play check 2 the rescuer
  went down in 4 of 4 storm rescues; first item of the gameplay wave.

## Hangar and title after the hangar's round 5 (2026-12-23)

The hangar scored 7.4 twice. It lost every set that judged the ship's model by
itself, and nearly every other set it won. So in round 6:

- The hangar owns the hero ships' surface for both screens (the title builder
  leaves it alone and merges it). Give it most of the round. Shading made from
  gradients in code has now lost three rounds; bake it instead: a detailed
  model in Blender, with its normals, occlusion, edge wear and roughness baked
  into small textures shipped with the game (docs/asset-pipeline.md).
- Bright edges thinner than a pixel break into white dashes. Widen them or fade
  them with distance, on both renderers.
- Bastion Plating is a blank slab: give it ribs, bolts, vents and structure on
  its sides and rear, or it loses its close-up again.
- Then the room: darker, softer floor, so the ship is the only crisp thing.

## Sound after its round 9 (2026-12-23)

Round 9 scored 6 (round 8: 6.3), won 5 and tied 1 of 9. The score has moved
less than half a point in two rounds, so round 10 stops adding and fixes the
balance of what is there, in this order:

1. The break is the biggest thing in mining. Today the last laser hit is 2.5 dB
   LOUDER than the break it leads to. Hits keep their sub back and stop growing;
   the break measures 5 to 6 dB above the last hit over 200 ms, with a longer
   tail, and 8 dB above the mix in a crowded field.
2. The danger score lets go 4 to 6 s after the last threat, and steps back when
   a menu is open.
3. The pilot's own breaks beat a crewmate's; pickups share one capped voice.
4. Cruise gets a tune and a bass line: it is where players spend their time.
5. Weight below 120 Hz also lives at 150 to 400 Hz, for phone speakers.

Measure each of these on a real recording of play (GitHub recording is
allowed), before and after, with one script, and keep that script in the
harness so that every later round and critic uses the same ruler.

## Rocks after their round 5 (2026-12-24)

Round 5 scored 7.4 (round 4: 6.5), won 5 and tied 1 of 11. Round 6:

- **First merge `gauntlet/aaa-2-5d-speed-draw` (7128248) as well as the lead.**
  It rewrote how a rock pixel is lit (once, not four times: 17.3 to 9.6 ms a
  frame) and is on its way into the lead. Build on it, not on the old shader.
- Form and motion together are the round: rocks roll slowly about a tilted
  axis, so that facets rise, flare and sink, and each mineral has several
  outline families instead of one near-regular polygon. The play stays on the
  flat plane, the drawn outline stays true to the hit bounds at every angle,
  and all pilots see the same pose, derived from state they already share.
- A tumble must not bring the cost back. Measure a rock-filled view on a Mac
  before and after, and stay within 1.5 ms of speed-draw.
- Then the hit reaction, and one signature break per mineral.

## Ships after their round 6 (2026-12-24)

Round 6 scored 6.8 (6, then 6.5 before it), won 2 and tied 2 of 11. The bank,
silhouettes and crew colours now work. The hull keeps losing: in level flight,
which is most of play, it is one bright crew-coloured material. More light
tuning on flat-coloured planes has not fixed that in three rounds, so round 7
changes how the hull is made:

- Give the play hull real materials seen from above: crew paint on 55 to 60% of
  it and never above about 75% brightness, gunmetal engines and struts,
  near-black recesses, a larger glass canopy with a moving highlight, one pale
  marking per pilot, small running lights. Prefer a small top-down texture set
  (material, normal, occlusion) baked in Blender from the detailed hero ship,
  so that the ship in play is the ship in the hangar. The shader lights it, and
  the bank still works. Merge gauntlet/aaa-2-5d-speed-draw (7128248) first and
  measure a frame on a Mac before and after.
- Judge every change on the level 'straight' frame at phone size first.
- Flames: a small white core, then crew colour. No square cut-off at thrust
  start, no S-shaped hoses on small corrections. The Hauler's burn and shots
  are heavier than the Scout's.
- Flash, barrel and bolt line up; bolts are longer and hotter.

## Title after its round 6 (2026-12-24)

Round 6 scored 7 (round 5: 7), won 4 and tied 1 of 11. Three critics in a row
(title, hangar, ships) name the same cause: the ship's surface. Split it so that
no two builders edit it:

- **Hangar (building now) owns the hero hulls**: panels, wear, decals, glass and
  a properly modelled seated pilot, all shared with the title. It pushes no half-done surface
  to the title; the title takes it by merging `gauntlet/aaa-2-5d-p16-hangar`
  once the hangar's round 6 is committed.
- **Title round 7 owns the shot, not the hull**: one hard warm key from the
  furnace side, a thin cold rim from the moon, a third of the hull in real
  shadow with the cockpit, engines and running lights glowing in it, and a slow
  sweep of the key at rest.
- Then the launch, which lost 3 of its 4 motion sets: flames anchored in each
  nozzle instead of loose blobs, no double exposure of two worlds at the
  handoff, a landing with a braking burst and a ring of dust, and other pilots'
  sounds held back until the landing hit has landed.
- Then one larger event every 6 to 10 s at rest; the phone's partner ship
  smaller and off the hero; rocks out of the stats column.
- 'Two pilots against the world' becomes the tagline, on phones too.

## Ships after their round 7 (2026-12-24)

Round 7 scored 7.5 (round 6: 6.8) and won 8 of 12. Real materials were the
right call; keep going that way. In round 8:

- **Measure first.** Round 7 skipped the frame-time check that its plan asked
  for. Compare 5cbb1413 with the ships branch on a Mac before adding anything,
  and again at the end: at most 1.5 ms a frame in all.
- Close-up surface: the shaded side lifted by a cool fill so that nothing goes
  black, highlights that differ for paint, metal and glass and slide as the ship
  banks, light wear and heat stains, a soft rim in place of the hard white line.
- A ship at rest stays alive: idle glow in each nozzle, a lit canopy, running
  lights, and a kick on relaunch.
- A blow flashes the struck side, not the whole hull in flat gold.
- The HUD builder owns panels and badges over crew ships; audio owns engines.

## The floor after its round 6 (2026-12-24)

Round 6 scored 7.8, won 11 of 12 and tied one: the best verdict yet. Round 7:

- **Ordinary cruise on gentle ground** is the last weak picture (brightness 24 of
  255 against 44 on a lock ride). Give gentle terrain the relief light that steep
  terrain has, and make major contours heavier than minor ones. Add no new layer.
- **A dark hard-edged polygon after a ship's death** covered the floor for over a
  second. The lead's frame-rate work (f96af65) replaced the wreck's hard shadow
  slabs with a short soft one, so merge the lead first, then look for it again on
  desktop and phone before changing anything.
- Lock: cut or re-anchor the plume and wake on the lock frame, so that the 45
  degree snap leaves no scorch or twigs; streamlines follow the contours they run
  beside. A rail that ends in a rock shows it ahead. A refused lock says so at the
  ship, once a press.
- Stay within 0.5 ms a frame of what the round 6 join measures on a Mac.
- The rail's own sound belongs to audio, conduits' brightness near Town Square to
  the floor, tags and banners there to the HUD.

Ships round 8 draws desktop flight about 11% larger (`playfieldCamera.ts`, up to
1.55x): every piece is judged with it once it is joined.

## The HUD after its round 6 (2026-12-24)

Round 6 scored 7.4 (round 5: 6.5), won 9 of 13 and tied 2. Round 7:

- **Near death the HUD is hardest to read.** Below about 35% hull the pilot panel
  stays at least 90% solid whatever passes behind it, the hull figure is near-white
  on a red plate and half as big again, and the hull arc pulses between full and
  60%, never to nothing.
- Reward text clears the player's hull on desktop and phone. A new warning closes
  the old one first (DODGED or HIT). The threat arc sits tight on the own hull. A
  callout ends with the life it belongs to.
- Quieter in a busy field: partner tags dim while the player is being hit, and
  Contour Lock is not outlined while idle. One goal first, the rest on demand.
- Black see-through wedges seen live on the desktop are most likely the old
  headlight shadows that the lead replaced (f96af65): merge the lead, look again.
- The furnace's answer to a rich haul (light on the ground and the hub) is the
  floor's and the ships' light, driven by the HUD's payout moment: the HUD exposes
  the moment, it does not draw the world.

## The hangar after its round 6 (2026-12-24)

Round 6 scored 7.5 (round 5: 7.4), won 8 of 11 and tied one. Everything about the
screen wins; every loss is the model seen close. Two rounds of finer paint on
simple shapes moved the score by 0.1, so change the method, not the paint:

- **Model the parts that fill the frame** (engine bells, winch, dish, laser barrels,
  wing edges, then the fuselage) as real meshes in headless Blender
  (docs/asset-pipeline.md): round silhouettes, bevelled edges, closed ends, layered
  structure under the skins, and soft occlusion baked in. Ship compact meshes the
  existing hero pass draws. Prove one part beside the reference crop before the rest.
- Then calm the surface: large quiet painted areas, medium panel breaks, small
  clusters of machinery; no dark outline round every plate; the underside never
  falls to black.
- Swap: the old part leaves before the new one docks with a clunk. The chosen part
  stays in view for the whole camera move, in about 550 ms. The preview shows the
  real part, not a teal wash; on a phone a tap on the card previews, FIT commits.
- The title's agility figure follows the fitted engine. Satellites compare with the
  one in orbit or each other. Phone part titles get their own strip.
- That a refit is hard to feel in flight belongs to the gameplay wave.
- The title uses the same hull: keep one set of models for both.

## The title after its round 7 (2026-12-24)

Round 7 scored 7.6 (round 6: 7), won 5 of 11 and tied one. The still screen wins;
the losses are the ignition (four sets) and the hull seen close (two). Round 8:

- **Ignition as one continuous shot.** A low rear or nose-on camera, engine cores
  filling about a third of the frame, the blast lighting the whole hull, the pad and
  the partner ship. Legs fold, the ship lifts and lunges past the lens with a pad
  shockwave and dust on the audio hit, and only then the chase shot. The dark hold
  is about 0.25 s, never 0.7.
- **The hull is the hangar's.** Its round 7 models the hero parts and quietens the
  surface. Do not repaint hulls here; merge that branch when its round is built, and
  spend this round on light, camera and effects.
- Landing: the detailed hull and the play ship must agree in outline, paint and size
  when one replaces the other. Merge the ships branch (round 8 changed the play
  hulls) and match the hand-over to it.
- Small: the partner ship lit in sky blue with a lit cockpit; the phone caption off
  the tagline and the ship; the Scout whole at 390 px; no empty foreground during
  the swap; the button clear of the crew status at 1024x768; ultrawide layout.

## Ships after their round 8 (2026-12-24)

Round 8 scored 7 (round 7: 7.5), won 6 of 12. All motion sets that show banking and
trails win; every loss is the hull's finish. In play the ship is mint plastic, a
different craft from the one on the title and in the hangar. Repainting the play
hulls has moved the score both ways for three rounds, so stop repainting them:

- **One ship, three screens.** The hull in play comes from the hangar's hero model
  seen from straight above, with its fitted modules. Recommended: bake it once per
  hull, loadout and crew colour into colour, normal and material maps (off the frame
  loop, before the pilot is drawn), then light those maps in play as today, so bank,
  crew colour, muzzle and furnace light still work. Drawing a light mesh is fine too
  if it measures better.
- Author the bake for 75-110 px: big plates with stepped values, one second paint
  (cream or gunmetal), near-black recesses, glass with a hard sky reflection. Drop
  what does not survive at that size.
- The hangar branch owns the model (its round 7 is modelling real parts in Blender):
  merge it, read it, change nothing in it. When its models improve, play improves.
- Keep: silhouettes, hit size, bank, plumes, trails, crew colours, and the 1.5 ms
  limit over 5cbb1413. The Canvas twin draws the same baked colour map.
- Then: darker, less green ground under the local ship; the local ship on top where
  crewmates cross it; the idle flame is far too faint to notice; muzzle sparks are
  not straight needles; a scorch on the struck side that stays while hull is low.

## Rocks after their round 6 (2026-12-24)

Round 6 won 8 and tied 2 of 12 (round 5: 5 and 1), but the score fell from 7.4 to 7
for one fault that covers everything else. Round 7:

- **Square tiles drop out of turning rocks and their shadows**, on a real Mac card,
  desktop and phone, all minerals. Body and shadow fail together at certain angles,
  so look first at whatever both share: the per-tile or per-block lookup that says
  which faces may cover a pixel, its bounds and its rounding, and half-float limits
  on phones. The dotted crease lines nobody could explain may be the same fault.
  Prove the fix by a sweep: every mineral, every build, small and colossal, whole
  and damaged, a full turn in 2 degree steps, body and shadow, each compared with a
  plain walk over every face. Zero differing tiles. No distance fade or blur hides it.
- Creases smooth at 1x density, like the contour lines.
- Breaks: a structured hot core, dark smoke the light rolls through, embers and a
  light on near rocks and hulls that lasts; no flat tinted disc. Rubble's seams go
  red-orange, yellow is metal's. Gold keeps a cool rim or a moving glint in shade.
- Boulder knocks scale with mass: contact flash, jolt, chips, a second sound cue.
- Most rocks die at the first bolt and never show their damage: that is a rule, so
  it goes to the gameplay wave. Do not change health here.
- Same budget as before: 1.5 ms a frame over speed-draw in a rock field, on a Mac.

**Keep the judges blind.** The harness shows one to-do list to every agent of this
session, critics included, and it named past work on this game. Nobody creates
tasks in it (`TaskCreate`): keep your list in your own scratch folder.

## Cleaning up the shared scratchpad

Every agent works in one scratchpad. Keep your files in one folder named after your job, and at the end delete that one folder by its full path. Never delete by pattern: on 2026-12-23 `rm -rf r4*` took the round-4 audio folder (451 MB) and other agents' logs with it, and nothing could bring them back. List a folder before you delete it, and leave what you did not make.

## Formatting: always pass this repository's settings

A bare `npx biome` or `npx prettier` finds no settings here and silently uses its own style; one such run rewrote about 500 files on 2026-12-23. Use `npm run format`, or `npx biome check --write --config-path=config/quality/biome.settings.jsonc <your files>` and `npx prettier --config config/quality/prettier.json --write <your files>`. Name only files you changed. If it happened to you, run the same command with the settings and confirm that `git diff --stat` shows only your own work.

## Game faults the frame-by-frame recorder exposed (2026-12-23)

- **Every impact sounds about 23 ms late** (owner: audio). The decoded MP3s start with that much near-silence, so a hit is heard about 1.6 frames after its flash. Trim it where `src/audio/sampleBank.ts` decodes the files, and measure with a stepped clip.
- **The shove-under-latency scenario passes only on its chosen seed** (owner: physics). The round 5 join tried 48 seeds: 23 go over the 8 px limit, up to about 10. Fix the spread itself, together with the original 150-frame shove; do not pick a kinder seed.
- **A fast rock drifting across a rail makes the server put the rider back at 150 ms** (owner: physics): 5 of 35 rails tried on the join, 10 of 46 on physics alone.
- **Phone tow throws often miss in the recorder** (owner: controls, unassigned): about 1 in 3 on the join and 2 in 3 before it. Not known yet whether the recorder's aim or the phone control is at fault.
- **A dead pilot's bolts judder** (owner: physics). `Ship.update()` in `src/entities/ship/Ship.ts` returns for a wreck before it moves that ship's bolts, so they stand still one frame and jump the next, only when a snapshot arrives. Seen in the desktop `hud-busy` clip from about 7.5 s.
- **The title menu may vanish in one frame** (owner: title). `StartScreen.svelte` gives the menu a 200 ms peel-away after Enter Universe, but in two round-4 desktop clips checked frame by frame it is gone after one frame. Cause not known; prove it with a stepped clip before and after.
- **Health rings shout when nobody is hurt** (owner: HUD; ships and floor critics both said so in round 4). At full health hide the arc and the 100% label, or fade them to a thin faint line below hull brightness, on every ship. One rule in the HUD branch; the ships and floor branches must not each write their own.
- **The hangar's cargo preview shows a heaped ore pod when the hold is empty** (owner: hangar). At 0 / 500 the pod must look empty, and fill as ore comes in.

- **One ship from hangar to title to play** (asked for by the round 4 hangar critic and the round 5 title critic; one owner each, so nobody builds it twice):
  - The large hull's materials, surface detail and pilot: hangar. It rebuilt them in 64e3109 on `gauntlet/aaa-2-5d-p16-hangar`; the title merges that branch and does not write its own.
  - The title showing the ship and parts fitted in the hangar: hangar.
  - The hand-over from the large hull to the ship in play (keep hull paint and dish, crew colour as an accent), the ignition and the fly-in: title.
  - How the small hull looks in play: ships.
- **Title rocks are plainer than the rocks in play** (owner: rocks, with the title's stage). The menu's drifting rocks are flat facets without veins; the purple ones are the weakest objects on that screen. Share the play material once round 5 of the rocks settles.

Found by the check of the joined controls (2026-12-23 15:40). Owner in brackets; fix on top of 3de2bd6:

- **Name plates hidden on phones** (HUD). The crew rescue panel (`src/components/game/CrewControls.svelte`) is missing from the `HudPanels` list in `src/rendering/hud/hudLayout.ts`, so at 740x360 and 844x390 it covers plates in 8 to 12 of 12 positions. Hints keep one 44 px strip clear, but wrap to two lines (60 px) or stack in pairs ("You need 1,450 more points...", "Cargo full..." beside a dark furnace) and hide a plate at all four phone sizes.
- **A notice covers most of the event line** on portrait phones: "Meteor sh" (HUD).
- **"Orion delivered metal acquired"** (HUD): `src/core/gameController.ts` line 407 passes a full sentence to `setPickupMessage`, which adds "acquired".
- **"Scene frame full"** (floor): a phone at 390x844 near Northeast Furnace I drops 2,372 floor lines, and a one-minute phone play dropped 5,865. The error is right to be loud; the floor must fit its budget.
- **Contour Lock pressed just after a bump on a slow connection** (physics): the lock starts, then drops when the bump's damage message arrives. Within 0.1 s of the hit at 80 ms each way, and 0.4 s at 200 ms.

## Open faults seen in the joined round-3 game (2026-12-22)

Each piece's next build fixes its own rows, then deletes them here.

- **Title and launch:** ENTER UNIVERSE is cut off at 1280x720, 360x640 and 844x390.
- **Floor and HUD:** p1-floor 45fc1b2 stops 'Scene frame full' during scans (nest guards' contours: off-screen lines skipped, room for 16,384). A Deep Array scan still used 15,397 at the one spot measured, because overlapping guards draw the same contour several times. Draw each segment once; do not raise the room again.
- **HUD (desktop, floor critic r4):** the action bar has no Contour Lock chip, though phones have a large button. Add one that lights when a contour is catchable and changes while locked. The small angle brackets scattered on the floor have no clear meaning: explain or delete them. Crew arcs and name tags still draw over panels.
- **HUD (phone):** Contour Lock is greyed out while a new ship is parked, with nothing saying why.
- **Physics:** merge fda1708 and later (no conflicts in a trial merge); 3 of 3,904 sweep runs still cause one extra correction when a tab returns during a large latency jump and a very fast boulder lands.

## Disk space (John, 2026-12-22: "clean up as you go")

- **Agents:** when your step ends, delete the scratch only you made and nobody will read again: code copies and mutation trees, `git worktree` checkouts (`git worktree remove`), rendered sounds, frame dumps and failed or superseded takes. Keep the takes the next capture agent or critic reads, and commit anything worth keeping first.
- **Lead:** after every critic round, run `df -h /` and size the scratchpad. Delete earlier rounds' takes and blind sets once their verdict is read, keeping the latest round of each piece. Below 10 GB free, clean up before starting another workflow.
- **Before deleting:** look inside, check that no running process or recent agent transcript names it, and that no link or uncommitted work depends on it. Use full literal paths. Never clear the authoring tools (`tools`, `bpyvenv`), the reference downloads (`dl-*`), `keys`, or a folder another agent is using.

## Saved worlds and the preview

The Railway preview keeps its world between deploys. On 2026-12-23 at 21:04 the round 5 join would not start there: the contour spacing had changed, and rocks saved on the old spacing failed validation. No test loads a world saved by the previous version, so nothing caught it. `WORLD.generation` is now 3.

- **Before every preview push:** `.gauntlet/aaa-2-5d/harness/old-save-boot.sh <live preview commit> <checkout>` (about 20 s).
- **Builders:** a change to a number that saved rows are checked against (contour spacing, limits, ids, material names) changes the save format. Say so in your report, and leave `WORLD.generation` to the lead.

## Production world wipe

John approved the production world wipe on 2026-12-15 at 11:43 UTC ("Wipe approved"). The wipe goes with the eventual merge of gauntlet/aaa-2-5d to main, because protocol v4 has no backward compatibility. Nothing has been wiped yet. At 11:46 UTC John added: "I am actually fine if you do this in a browser. This is just a game I play by myself or with a friend." So when the merge is ready, the lead does the wipe itself, in order: wipe, then merge, then verify the Railway release. It uses the Railway MCP connector, the route AGENTS.md names, and falls back to the Railway dashboard in a browser only if the connector cannot do the wipe. It reports what it wiped and when.

## The title after its round 8 (2026-12-24)

Round 8 scored 7.6 (round 7: 7.6), won 7 of 12 (round 7: 5 of 11). The still screen, the
picker, the phone launch and the ignition light win. Four of the five losses are the hull
seen close (two) and the second half of the launch (three sets). Round 9:

- **Do not hide the hand-over; remove it.** The white flash at touchdown covers a swap to a
  smaller, flatter ship. The ship in play is being drawn from the hangar's hero model on
  `gauntlet/aaa-2-5d-ship-bake`. If a commit there is approved (its result is noted in the
  ships section below or in the ships' next round), merge it and scale and re-light one
  hull from the chase to its play size, with no flash. If it is not ready, ease the hero's
  outline, colours and size toward play's hull over the descent and drop the flash.
- **The cloud is the weakest picture in the shot.** Now a stretched, smeared noise texture
  with hard black holes. Replace it with a few layered, soft-edged, lit cloud banks that
  part round the ship with parallax, sharp at 1440x900 and at a phone's density. Keep the
  ship readable and keep its speed through them, then brake hard into the contour shockwave.
  A short simple reveal beat ours in the Sky Force pair: do less, better.
- **Fire as one body.** The exhaust reads as separate puffs with gaps: join it into one
  turbulent mass with a white-hot core, smoke rolling over the pad, fine sparks of varied
  size and heat shimmer near the bells. Leave room in the sound for the hit (the clip sat
  near -7 LUFS with a peak at 0 dB): that is the sound builder's balance, so report it.
- **The real-time launch holds one picture for up to 1.2 s** on a phone page in its first
  second or two. Find what blocks (shader links, texture or mesh uploads, the join's first
  world build) and do it before the button is pressed or in slices. Measure with
  `harness/remote/frame-times.mjs` or a trace, not by eye.
- The pilot: a readable helmet and lit instruments, a head turn at rest. The hull's surface
  stays the hangar's (its round 7 models the parts); do not repaint it here.
- At rest: a slow camera drift with parallax and two or three hero beats (dish tracks, flaps
  cycle, pilot looks up). Respect Motion off and reduced motion.
- The hero pad: real metal, wear, a contact shadow and a crisp reflection. The partner ship
  needs a brighter gap or rim behind it.
- Layout: at 1280x640 the sound, music, motion and manual buttons slide under the bottom
  bar; 820x1180 is an unadapted desktop layout; on phones the "pilots flying now" line sits
  on the partner ship and needs a plate; the phone's settings sheet closes on an outside tap
  and on Escape; keyboard focus uses the gold selection.
- World sounds (collect, rock stress, bursts) wait until the landing hit.
- Not the title's: rocks drifting under a newly landed, untouched ship. That is the arrival
  rule, on the gameplay wave's list.
- The hidden "Search" note in the page is the owner's own, for AI assistants. Leave it.
- Added 14:35: record title and hangar scenes on --runner mac; on arm they pass the
  40-minute limit without a clip. Take the hangar's new livery (gauntlet/aaa-2-5d-p16-hangar,
  d291f9a5): it is the hero surface you share. After it the title's slowest 5% of frames on
  a Mac got worse in four of four samples (about 52 to 67 ms) while its mean did not. Find
  out why before you finish.
- Sound's critic asks for a small cue to tap for sound while the browser holds the music
  back: quiet, gone after the first tap, never over the call to play.
- Added 15:05, from the live preview: about 5 s after the page opens on a desktop Mac, the
  Hauler's card still shows the line drawing while the Scout's shows its model. Draw both
  before the title counts as ready.

## The title after its round 9 (2026-12-24)

Round 9 won 9 and tied 2 of 12, wow 8.3. The one loss was to a cockpit close-up with a living
pilot. Round 10 keeps the shot, the layout and the light. It gives the ship somebody inside, and
it carries the launch's power through to the landing. In this order:

1. **A living pilot.** Clearer canopy glass. A lit face or visor with moving instrument
   reflections, visible arms and a harness, and dark parts that still read as shapes. Small
   acting: looks about at rest, turns to the player when chosen, hands to the throttle at launch.
   Then spend it: when Enter Universe is pressed, push in on the canopy for 0.4-0.6 s while
   instrument light sweeps the visor, and only then swing to the tail. The time from the press to
   control may grow by at most 0.3 s, so shorten the rock run if needed. Reduced motion still
   cuts straight to play.
2. **Thrust that lasts.** The plumes fall in 0.2 s from a wall of fire to three thin blue
   strings. Let them narrow over about a second to thick hot jets. Add near-miss rocks whipping
   past the lens, their light on the hull, stronger speed streaks and a light rumble. At ignition
   keep yellow and blue structure in the cores (they clip to plain white), a visible throat and
   heat shimmer over the pad.
3. **A clean landing.** On a phone the Hauler landed over a teammate and a gold rock, and parked
   beside a half-cropped furnace. The server's arrival rule must also keep clear of other pilots,
   and its clear space must fit the Hauler. Frame ship and furnace together before the HUD
   slides in. Prove it with a server test: three pilots joining at once never overlap.
4. **Faults, each with its own check.**
   - After a drag the desktop camera stays displaced for more than 4 s, with the partner's tag
     over the logo. Ease back within a second. The tag may never enter the logo's area.
   - The loading ellipse fades in front of the ship. Remove it before the ship appears, and hide
     "Drag to turn" until there is a ship to turn.
   - In a ship swap the leaving hull goes black behind the stats. Keep its rim light, and swing
     it clear of the left column.
   - On a phone the tagline vanishes when others are online. Keep it, and put the live count by
     the invite button.
   - Above about 1000 px of window height the side panel stays tiny. Scale it with the height.
5. **Quieter ground.** Fade the contour lines with distance, and darken the area behind the ship
   so its outline reads in a thumbnail.

- **Not yours:** the hull's wear, chips and soot (the hangar's), the forge in play (the floor's;
  aim the landing at whatever stands there), and the ship's paint in play (the ships').
- **Take the ships' bake first.** Merge `gauntlet/aaa-2-5d-p2-ships` (53faff2f or later). Both
  branches started from the same bake. In `shipBake.ts`, its worker, `shipLight.ts`,
  `shipScene.ts`, `canvasHulls.ts` and the Wiki media scripts, the ships' version wins; keep your
  one-hull hand-over. The paint must no longer change in the dissolve.
- **Frame pace still counts.** The longest hold in a launch was 0.38-0.55 s on GitHub's Macs. The
  pilot and the thicker fire may not add to it. `hero-meshes.bin` may not grow by more than 5%.
- Record on Macs only (`--runner mac`).

## The floor after its round 7 (2026-12-24)

Round 7 scored 8 (round 6: 7.8) and won 12 of 12, the first clean sweep of any piece.
The bar is a sweep and a 9, so round 8 is polish, not a redesign. Keep what wins:

- **Crew light must light the relief.** It lies over plateaus as flat green and mauve
  patches with straight edges (wide contour-lock at about 5.0-6.7 s; phone lock after 1.9 s).
  Fade it with distance and age, brighten lips and slopes that face the ship, let terrace
  walls stop it, leave plateau tops nearly untinted.
- **Lock turns the short way.** The hull snaps one way in a frame, then swings back. One
  bank into the direction of travel, then the clamp.
- **Big hits reach the floor.** A colossal break lights terraces a ship-length away and
  sends a brightening wave along the contours.
- Cruise answers speed below lock level. While locked, dim neighbouring lines so the rail
  leads. Town Square: a contact shadow, smooth facet edges on phones, warm light on the
  ground from a flame that is not a white blob.
- Stay within 0.5 ms a frame against this round's build, measured on a Mac; round 7's own
  cost on a Mac was never measured, so measure that too.
- Not the floor's: short rides near Town Square and what a small rock does to a ride
  (gameplay wave); the flat green striped critter (creatures wave).
- Added 13:55 from the HUD's critic: when the pilot is hit on a phone, white contours and a
  pale grey wash cover the whole floor and drown the ships. A hit lights the floor locally
  and briefly; dark floor and coloured lines stay everywhere else.

## The floor after its round 8 (2026-12-24)

Round 8 won 10 of 12, tied 1 and scored 8.6, the best any piece has done: "the best thing on
screen". It passes at every set won and 9. Do not restyle anything that won. Round 9 finishes:

1. **The rail's ends.** The lit band stops on a straight, square edge, in cyan and in pink, for
   over a second at a time. Over the last 80-120 px narrow the core to the plain contour's
   width and fade the glow along the line, rounded. Where a rock blocks it, the pink runs up to
   the rock and pools on the floor there. Check short rails, closed loops, sharp corners, both
   colours, desktop and phone.
2. **The snap happens at the ship.** A 60-100 ms hot flash where hull meets line, then the light
   runs outward along the rail from there. Today the rail is thinnest beside the hull. Release
   gets a short whip of light running off along the line.
3. **A ceiling on floor light.** Three wakes on tight terraces, or a break close by, turn the
   middle of a phone pale lavender and erase the steps. Limit the sum of all floor lights: the
   dark side of each step always survives, and the extra goes into lips and saturation.
4. **The wake follows the ground.** On flat plateaus it leaves a pale, straight-edged column.
   Bend it with the slope and break it along the contours as it fades.
5. **Big breaks mark the floor for 0.8-1.2 s:** a cooling glow in the mineral's colour in nearby
   terraces, the relief still readable. Agree the length with the rocks' break fire
   (`gauntlet/aaa-2-5d-p3-rocks`). This lost the only set.
6. **Town Square is yours this round, stone and fire.** It tied a set against a station of worn
   metal and molten channels. The stone gets worn bright edges, dark joints, an inner lip lit by
   the fire, and a firm contact shadow. The fire clips to a flat white blob from above: a small
   white core, gold body, orange edge, moving, with its light spilling over the near terraces.
   Look at `mockups/town-square-in-game.webp`. Hit shapes and conduits do not move.
7. **Catching a line on a phone** took 2 to 6 taps, each starting on "Too far". Draw which line
   a press would catch before the press, and let one press wait up to about 300 ms for a line
   to come in reach. The rule is shared, so client and server agree; the button's words stay the
   HUD's.
8. **Speed you can see:** slow and medium look alike. Streamline length, count and lip
   brightness climb clearly in three steps.

Not yours: damage numbers over teammates (HUD), snap, release and ducking sounds (sound).
Merge the lead (76bba241 or later) first: the join moved haze to tile corners and draws contours
in narrower strips. No added cost over it on the clear rail, desktop or phone; remove the dead
`floorLight()` in `floorLook.ts` while there. Your rewritten desktop lock scenario must fail
when the bank goes the wrong way: show that in your report.

## Ships after their round 9 (2026-12-24)

Round 9 scored 6.5 (round 8: 7, round 7: 7.5), won 6 of 12. More painted detail made it
worse: small, equally loud panels, no lit side, no dark side. Trails, bank and crew colour
keep winning. The one-ship trial (`gauntlet/aaa-2-5d-ship-bake` at c94f8060) is built: the
hull in play is baked from the hangar's hero model, costs no more than before, and its
plumbing is right. Seen beside the round 7 hulls, its paint is patchy and its Scout thin, so
the method stays and the ship gets simpler. Round 10:

- **Merge `gauntlet/aaa-2-5d-ship-bake`** and take its hulls; `shipLivery` and the other
  hand-painted hull code go. Keep round 9's world light on hulls, sparks, smoke, scorch
  placement, dimming of the ship underneath, idle flame and wake.
- **Four planes, two sides, one light.** In the bake for play, merge panels into 3-4 large
  planes a ship, one solid crew colour over most of the top (no cream patches scattered
  through it), interior linework at half today's contrast. One clearly lit side and one
  clearly dark side; a hot highlight on canopy, nose and pod shoulders that slides as it
  turns; a soft coloured rim on the side away from the light only, never a white outline.
  The lit planes are brighter than any rock facet near them. Test: squint at a phone frame
  in the violet, gold and ice field; the ship is what you see first.
- The livery change belongs in the hero model, so all three screens agree: agree it with the
  hangar's branch (`gauntlet/aaa-2-5d-p16-hangar`, which has new modelled parts) and merge
  that branch rather than editing its files here. What only play needs (fewer lines, bolder
  values at 75-110 px) is done in the bake.
- A fuller Scout body from above: it should read as large as the round 7 Scout did.
- **The hull never blinks off.** Spawn protection is a shield shimmer or a pulse that stays
  above 60%.
- Damage is local: scorch, a missing plate, a glowing breach, smoke from the struck side.
  No orange stripes over the whole hull. A ram flashes the struck side white and jolts roll.
- Scout bank as strong as the Hauler's; its centre engine leads and the outer one flares in
  a turn.
- Do not enlarge the desktop view again: it is at 1.64x and shows less of the world.

## Ships after their round 10 (2026-12-24)

Round 10 scored 7 (round 9: 6.5), won 6 of 12. Motion, plumes, bank and crew colour won
every set they were judged on. Every loss was the hull up close: "smooth, single-colour
plastic toys with serrated edges". Round 9 lost for being busy, round 10 for being bare, so
round 11 aims at a measured middle, not at the opposite of the last verdict.

I put our hull beside the approved mockup that beat it (`mockups/haulers-towing-to-furnace.webp`).
The differences, in order of size:

1. **Paint value.** The mockup's paint sits at value 0.60-0.66 (10th to 90th percentile
   0.27-0.76). Ours is a bright mint near 0.9 with little between. Bring crew paint down to a
   mid value and keep 0.85 and up for the lit bevels, glass and lamps. Then the bevels show.
2. **Plates with edges.** Its hull is 5-7 large flat plates. Each has a thin light bevel on the
   side toward the light and a dark gap on the other. That is what reads as built; small
   scratches and speckle do not, and round 9 proved it.
3. **Three materials, not one.** Crew paint on about half the hull, dark structure in the gaps
   (vents, spine, pod joints), bare metal at nozzles and claw. One white stripe or number and
   two or three amber marks a ship.
4. **A clean outline.** Ours has a pale, stair-stepped fringe round the pods, claw and wings.
   Find the cause before painting over it (check the bake's size against its drawn size at
   desktop scale, premultiplied alpha, and the edge test in the shader), then fix that cause.

- **The model already exists.** Merge `gauntlet/aaa-2-5d-p16-hangar` (d291f9a5 or later). Its
  round 7 hulls have these plates, gaps, stripes and metal. Bake play from them, and drop the
  bake settings that smooth paint and linework away. What play needs beyond that is bolder
  plates, not fewer: 2-3 px bevels at drawn size on desktop, never under 1 px on a phone.
- **Crew colour survives the furnace.** Warm light turns teal lime and sky blue cream-green
  near Town Square. Let it brighten the metal, bevels and glass, and limit how far it turns
  the hue of crew paint. Proof: teal, blue and pink ships beside the furnace.
- **Spawn shield:** the hull stays opaque; the effect lives in the ring around it.
- **Low side of a bank:** a thin cool rim keeps the outline off the dark floor. No white edge.
- **Overlapping ships** need a soft contact shadow from the upper onto the lower.
- **Camera:** in a hard turn the ship's centre reaches 33-34% of screen height. Clamp the lead
  so it stays inside the middle 30%.
- **Hauler plume:** a sharper hot core and finer break-up, not round puffs. Engine-bay light
  falls on the stern in straight flight, and the claw trails in a turn.
- Sound belongs to the sound piece. Merge the lead (76bba241) first; time with
  `frame-times.mjs` beside it. Keep the 1.64x desktop view.
- **Before you finish**, crop your Scout and Hauler to the same size as the mockup's hauler,
  put them side by side, and state the paint value percentiles of each. If a stranger would
  call ours the toy, it is not done.

## The hangar after its round 7 (2026-12-24)

Round 7 won 8 of 11, tied 1 and scored 8, its best. Swaps, comparison cards, the exploded
view, the phone layout and the finish all won. The lead looked at the two losses and the tie:
all three are model against model, and the rival is Starfield's own ship and tool. Ours is
clean and well lit, but each plane is one flat colour from edge to edge. Round 8:

1. **Fix first, phone:** preview module A, then press Fit on module B. The card says FITTED,
   but the stage stays on A, titled "preview", with sparks over the wrong part. Fitting always
   shows the fitted module, flies it in and locks it. Add a scenario that fails today.
2. **Wear inside the calm planes.** Keep the large planes, two colours and silhouette: they
   won, and play is baked from them. Add what only shows up close: three or four panels per
   plane that differ slightly in tone and gloss; chipped paint to bare metal on leading edges,
   hatch rims and wing roots; soot fading forward from each nozzle; grime in the seams; small
   service text. Contrast inside a plane stays under about 12% of its value, so it melts into
   one colour at 75-110 px. Prove both: the hero pose at 1600x900, and the same hull at play size
   still reading as 3 or 4 planes.
3. **Two or three open recesses** per ship showing pipes and frame: behind the cockpit, at the
   wing root, round the engine mount. Depth is what the rival has that paint cannot fake.
4. **Satellites and cargo get the same care.** Terra is a box with rows of equal black blocks
   and a dish hiding the panel. Vary the instruments, wrinkle the foil and turn the dish.
5. **The hero file is 3.05 MB and now holds up the title.** Until it arrives, Enter Universe
   skips the launch. It does not grow this round. Put the detail in the shader or a small
   texture, and split it so the title's own ship loads first and the modules follow.
   Tell the title builder's branch how to load it.
6. **Release and finish.** Each joint pops as it opens: clamp, puff of vapour, spark, brief
   light. At the final seat the bay dims, the flame lights deck and hull, mist rolls off the
   turntable.
7. **Framing.** Ease to a good angle for each module on selection (the Longline Reel shows
   edge-on, the Quick Array as a disc) and fit the camera to it inside the free space on every
   screen. Give the desktop subtitle a backing.
8. **Small things:** thumbnails ready before the panel opens; the phone inventory sheet neither
   cuts a line nor hides that it scrolls, and each tab starts at its first item; landscape
   phones keep the slot row whole; crew and cart stand on the floor or go; the satellite table
   leads with what changes in play and drops rows that are equal for all six.

The new engine top speeds stay. Record on `--runner mac`. Merge the lead (76bba241 or later)
first, and time the hangar and the title beside it: the title's slowest frames got worse.
The ships' round 11 bakes play from your hulls, so commit the model early and leave its part
names alone.

- Added 19:05, from the check of the live preview: on a phone on its side (844x390) SEAT
  MODULES runs over its button and the third engine card is cut off; round 6 fitted. Opening
  the hangar does 300 ms of contact-shadow grids at once (`setParts` to `occlusionGrid`, since
  b2de8c7e; 73 ms before): bake them with the parts, or spread them over frames.

## Rocks after their round 7 (2026-12-24)

Round 7 won 10 of 13 and scored 8, the best yet: whole tiles, clear minerals, instant
hits. The lead looked at the pictures and agrees with the critic. Round 8, in order:

- **Gold must read as metal, not varnished wood.** Take out the long parallel grain and
  the plank steps. Broad slabs with a hammered, pitted face; shade stays deep saturated
  bronze-gold, never brown or mauve; small hard glints that travel over the faces as the
  rock turns; a cool rim on the dark side. The strongest rival nugget wins on belief with
  soft dents and bright worn edges: take that, at our contrast.
- **Gold damage you can name from a still:** dents and torn plates near 70%, open rents
  with white-hot lips near 40%, slabs gone from the outline and a glowing core near 20%.
  Whatever leaves the outline stays inside the hit circle: bounds do not change.
- **Crystal damage by darkening:** calmer healthy highlights, then dark gaps and missing
  spikes. Added white cracks only read as more glare.
- **Colossal rocks need a second and third scale:** chipped edges, broken steps, frost and
  crust variation. The large ice block is a smooth barrel with empty dark sides. Its
  self-shadow edge is stair-stepped: smooth it.
- **The hit flash is a hot spot, not a white cut-out facet:** brightest at the contact,
  falling off across the face, cracks still visible, tinted by the mineral.
- **Break fire is one rolling body for 0.8 to 1.2 s:** white core, orange, soot, with light
  on near rocks and hulls. No heap of separate orange clumps turning brown at 0.4 s. It
  scales with the rock, never whites out the scene, and never covers the local hull.
- **Incoming rocks stay bright at the screen edge:** keep them out of most of the edge
  darkening or give them a stronger rim there.
- The CREW BREAK and CHAIN labels sit off the burst. The HUD owns the words; agree the
  anchor by changing the point the break reports, not the panel.
- **Cost:** the joined game (gauntlet/aaa-2-5d-join-r7) may have changed how a rock pixel
  finds its faces. When it lands on the lead, merge it before timing. More detail must
  come from the material, not from more passes; nothing extra at phone size.
- Rocks that burst at the first bolt stay with the gameplay wave. Do not change health.
- Added 19:05: on a Mac `writeCells` in `rockCells.ts` costs 3.6 ms of page work a frame on
  desktop and 2.6 on a phone (the list writer before it: 2.3 and 1.2). Bring it back to the old
  cost without dropping a face: a rock that has not turned enough to change a pixel keeps its
  cells, and only rocks on screen are written.

## Rocks after their round 8 (2026-12-24)

Round 8 won 9 of 12 and scored 7.5 (round 7: 8). The rocks at rest, the damage and the hits are
the best in the set: keep them. The score fell on the break. The lead looked at the frames and
agrees: from 0.1 s to 1 s every break is a flat, marbled stain. Round 9, in this order:

1. **Replace the break's cloud; do not tune it.** The cause is the design: one quad whose noise
   is cut into cells, with soot in the creases (the "one body of fire" branch in `glShaders.ts`
   and its Canvas twin). Creases of flat noise read as veins, whatever their colour. Delete it.
   - Build the burst from 8 to 16 overlapping soft puffs of different sizes. Each is a small lit
     ball: bright toward the key light at the upper left, dark at the lower right, soft edge.
   - They fly out with the chunks, slow down, and swell, so the centre empties. No lit stain
     stays behind.
   - Each cools from white, to the mineral's colour, to dark smoke, and is eaten from its edge
     inward. The last thing seen is a wisp.
   - After the first 100 ms the cloud is darker than the chunks, so loose fragments stand out.
   - A body for each mineral: glittering frost mist for ice, sharp sparkling dust for crystal,
     brown-black ash with embers for rubble, sparks and thin smoke for metal.
   - The title's launch cloud (`stageVeil.ts`, `gauntlet/aaa-2-5d-p15-title`) already has lit,
     soft-edged banks. Read it before writing your own.
   - Proof: stills at 0.05, 0.15, 0.3, 0.6 and 1.0 s of all four minerals, beside the CYGNI
     explosion that won set d7a2e1ae285e.
2. **Bigger moments.** A smash throws one combined blast, not two puffs side by side, with light
   on the rocks, ships and floor near it. It still may not hide the pilot's own ship.
3. **Chunks stay solid.** No dotted black and white line round them over the bright burst (find
   the cause at the edge test; the ships' round 11 fixed the same kind of fault with smooth
   coverage). Dying chunks shrink and crumble instead of turning see-through and olive.
4. **Weight.** A hit kicks the rock away from the bolt with a short damped shudder, stronger on
   small rocks. It is drawing only, and the drawn body stays within the bounds check. Knocks
   between rocks already change their spin on the server; make the change visible.
5. **Two materials lost their close-ups.** Ice: remove the hard rectangular insets and their
   patchy cells, and use soft inner glow and trapped bubbles. Gold: small and middle nuggets are
   evenly bright, like foil. Give them a dark side and one or two sharp glints that travel.
6. **The last flash** on a failing rock lights the struck side only. The facets stay visible.
7. **One-hit rocks** may show their cracked state for 60 to 100 ms as they burst. Health does not
   change; that is the gameplay wave's.

- **Cost is part of this round.** Take the lead's note on `writeCells` (3.6 ms a frame on
  desktop, 2.3 before) and time the last build: at 2x desktop, round 8 was 5 to 15% slower. Puffs
  cover many pixels, so keep them cheap, half resolution if needed, and prove it on a Mac with
  `frame-times.mjs` in a chain of breaks.
- Merge the lead first. The words on the burst stay the HUD's.

## Sound after its round 10 (2026-12-24)

Round 10 won 9 and tied 1 of 10 and scored 7.5 (round 9: 6). Balancing worked: every
short clip now wins. What is left is the long session. Round 11, in order:

1. **Write a score, not a loop.** Today one 32.6 s loop in five layers plays all session,
   and a firefight measures 0.6 dB above calm cruise. Compose four sections in the
   repository's own synthesis, 60 to 90 s each with an A and a B phrase, each with its own
   chords, bass line, tune and drum pattern: explore, work and haul, danger, homecoming
   near a lit furnace. They share a tempo family and related keys, so that a change on a
   bar line always works, and one short GeoRoids motif that the title, the homecoming and
   the rich delivery all quote.
   - Danger is heard within one bar: new harmony, full drums, a lead line, and 3 to 4 dB
     more low end and drums than cruise. It lets go as round 9 set (4 to 6 s).
   - Stingers, breaks and pickups follow the chord of the section that plays. One table of
     chords per section, read by both the score and the effects.
   - No section repeats itself exactly for at least three minutes of steady play: alternate
     phrases, drop layers, vary fills by bar count. No clock or hidden randomness in shared
     rules; the client's own seeded choice is fine.
2. **Size and memory are part of the design.** The music is about 6 MB of MP3 today and
   five decoded stems already cost about 60 MB. Keep decoded music at or under 80 MB on a
   phone: hold the section that plays and the likely next one, load the rest quietly after
   the player is in, and free what is far from use. The start of play waits for no music.
   A failed load is logged as an error and the section that plays keeps playing.
3. **Mining weight:** the local pilot's own hits get a 60 to 100 Hz thump of 40 to 80 ms
   that grows as the rock weakens, still 5 to 6 dB under the break.
4. **Laser and impact get opposite shapes:** a tight, bright, rising or static shot; the
   falling sweep belongs to impacts only.
5. **Big events own the top:** collision beeps, thruster bursts and ordinary hits come down
   3 to 5 dB. The smash clears the score's bass and tow rumble 200 to 400 ms ahead, as the
   break does, every time.
6. **Damage bites:** a crunch and shard layer at 1 to 5 kHz in the first 50 ms. A heavy tow
   sounds heavy: strain follows mass and stretch, and the score steps back under tension.
7. **Width** on tails, reverb and pads only; transients and sub stay in the centre.

The title's silence before the first tap is the browser's rule. The title piece owns a
small "tap for sound" cue; you own the composed hit that the first tap plays.

Judge it with one long recording: 4 minutes, one pilot through cruise, mining, a tow, a
threat and a delivery, with the harness's loudness script. Report level, low end and note
content per section. Recordings go to --runner arm. The score stays in code (stingers must
follow its chords); no new Suno or ElevenLabs credits are needed for it.

## The HUD after its round 7 (2026-12-24)

Round 7 scored 7 (round 6: 7.4), won 8 and tied 1 of 12. It informs better than every
reference and loses whenever play gets busy. Six rounds each added something. **Round 8
takes away: it ships with fewer things on screen than round 7, and adds none.**

- **One fact, one place.** Today low hull is a red panel, a red number, a banner, a ring,
  a number under the ship and a frame that tinted the phone's world pink for 14 seconds.
  Keep the ring and one number at the ship, and the panel's bar. The screen edge pulses
  once on the hit and is gone within half a second. No HULL CRITICAL banner. Apply the same
  test to all else: Scan's recharge shows on its button only, tow on the cable and one row.
- **Nothing covers a threat.** The top-centre warning plate goes. The threat's own edge
  marker carries an arrow, the seconds and a ring that fills cyan, yellow, orange, red, and
  the marker follows the rock in. Predicted loss is a blinking bite on the hull or ore bar,
  not a sentence. DODGED and HIT are the small word at the ship. The storm timer leaves the
  centre column. Prove it: meteors from eight directions, desktop and phone, and in the
  last 1.5 s the rock, its trail and its path never pass under a plate.
- **Panels stay solid, always.** No fading to ghost text when a ship is behind one. A panel's
  area counts as off screen, so a partner behind it gets an edge arrow.
- **World markers and HUD chips share one layout pass** and dodge each other: rescue marker,
  storm chip, threat marker, reward text, the screen edge. Enter never appears on towed cargo.
- **Rank by size.** Hull first and clearly the largest, then the goal, then the rest. Desktop
  secondary text grows to be readable at arm's length at 1440x900; make room by removing
  rows. Contour Lock on is a lit outline, not a teal slab.
- **Phone:** the top band takes at most an eighth of the screen in play. Status and crew stay;
  the goal shrinks to icon and number and opens on change. A partner in trouble keeps a
  dark plate with a bright name, and shows both hull and range.
- Hull number and bar always agree, zero included: one value drives both.
- Radar: give the grey blobs a meaning or remove them; slightly larger diamonds.
- Not yours: the pale grey floor under a hit on the phone is the floor's light, and the
  grey hub with the white fire is the floor's Town Square.

Proof for the critic: the same five busy moments before and after, with a count of HUD
elements on screen in each, and a stepped clip of the eight meteors.

## The HUD after its round 8 (2026-12-24)

Round 8 won 12 of 12, the first piece to win every set, with wow 8.2. It passes at 9. Nothing in
the layout, the panels, the threat mark or the payout needs changing: keep them. Round 9 makes
the radar tell the truth, makes a teammate in trouble impossible to miss, and gives the desktop
controls the phone's quality. In this order:

1. **A radar that never lies.**
   - Every rock on screen is on the radar, always. In a phone frame with three gold rocks in view
     it showed none. Draw each rock in range as a crisp dot in its mineral's colour, sized by the
     rock, and keep gems for the notable ones. Remove the faint smudges.
   - Find out first whether the missing rocks are a drawing rule or were never sent. Snapshots
     cover the radar circle (`WORLD.asteroidInterestRadius`), so expect a drawing rule.
   - Partner marks 1.5 times larger, in full crew colour with a dark outline, and never touching
     your own arrow.
   - The range tightens when the crew is close and widens when someone leaves. It moves slowly,
     prints its new figure, and never jumps back and forth at a limit.
   - Prove it with a scenario: rocks in view and marks on the radar agree, desktop and phone.
2. **A partner in trouble.** Below a quarter hull: a red pulsing row, a distress ring with hull
   and distance on the edge arrow, and the same mark on the radar. Every edge arrow gets the
   partner's initial and distance.
3. **Desktop controls like the phone's.** The strip of plain text boxes is the weakest part.
   Bring the phone's chamfered icon tiles over, each with a word and its key; the wrench needs
   "Hangar". Hold a button's state for half a second before it changes: Lock flickers.
4. **Hold the learned place.** The hull number stays in the panel at low hull as well as by the
   ship. When two are down, yours is teal and says YOU. Label cargo and credits for a new pilot.
5. **Nothing hides a threat or a goal.** A plate with a meteor or an active furnace behind it
   fades: Mineral Scan and Brake on desktop, the crew panel on a phone, the radar from steep
   lower right on a phone, and the top panels during a tow's approach.
6. **The crowded hit.** For that beat drop the partners' rings, and place the loss figures where
   no ship is.

- **Not yours:** Town Square's look (the floor's) and the hangar's own skin.
- Judge 9 also needs what round 8 did not test: reduced motion, a poor network, and a landscape
  phone in the clips.

## Ships after their round 11 (2026-12-24)

Round 11 scored 7.3, won 7 of 12. Every motion, plume, bank and crew-colour set still wins.
In three of the five losses the rival is our own approved mockup
(`mockups/haulers-towing-to-furnace.webp`). The lead measured both, middle value of each crop:

| | Hull (10th / 50th / 90th) | Ground beside it (50th / 90th) |
| --- | --- | --- |
| Ours, towing | 0.09 / 0.24 / 0.72 | 0.46 / 0.67 |
| Ours, turning | 0.12 / 0.33 / 0.85 | 0.15 / 0.19 |
| Mockup teal / blue | 0.06 / 0.21 / 0.62, 0.04 / 0.16 / 0.55 | 0.04 / 0.06 |

So the paint is right and **stays as it is**. Do not make the hulls brighter, whatever the
verdict text says. Two things differ: the ground, and the Hauler's shape.

1. **A dark pool under every ship.** Within about 1.5 ship lengths, multiply the ground and its
   contour lines down and toward grey, fading out smoothly, so ground under a hull never passes
   a middle value of 0.15 and no line there is brighter than the hull's lit plates. Draw it in
   the ships' own pass, before the contact shadow, in both renderers; leave the floor's files
   alone. It must read as shade, not a disc: no visible edge on a bright plateau, on a dark
   basin, or where two ships' pools meet (take the darker, do not multiply twice). The floor's
   round 10 lowers its bright plateaus; the pool must look right before and after that.
2. **The Hauler is one machine, not three strips.** Keep the twin pods, claw and silhouette
   from above. Thicken the bridge between core and pods into a solid deck with a clear front
   mass, and give core and pods one shared run of large crew-colour plates, so paint covers
   about half the top with no gap wider than a pod joint. Merge `gauntlet/aaa-2-5d-p16-hangar`
   (0f99a04b or later) first: it changed the model files. **You own
   `scripts/models/hero/hauler.py` for this round**; the hangar and title take your result.
   Drawn reach stays between 0.95 and 1.0 of the hit size, both renderers, hard banks included:
   the Hauler reaches 1.014 today in Canvas 2D (`bounds.mjs` on the checks branch, 26d52f1a).
3. **The far pod in a bank** never falls below a quarter of its lit value, and has the thin cool
   rim round 10 asked for. A blue Scout banked away from the light keeps its whole outline.
4. **Light from the world.** Short coloured light on hulls from nearby blasts, passing bolts and
   a wingman's plume, on the side that faces them, fading in under 200 ms. Two losing sets
   name it. Cap the number of lights a frame and state the cost.
5. **Bank harder on snap turns**, up to the canon's limit, with a glint sweeping the canopy and
   the shadow sliding out to the side.
6. **Overlapping ships:** the local pilot is always on top, with a dark gap between hulls.
7. **Life at rest:** blinking running lights, a wisp as thrust cuts, small puffs when turning on
   the spot. Reduced motion keeps the lights steady.

Judge yourself in greyscale first: a teal Scout and a blue Hauler on the brightest plateau, at
390 px wide and on desktop. Both outlines must read at a glance. Time the pool and lights with
`frame-times.mjs` on a Mac. Engine sound belongs to the sound piece: a low, heavy Hauler layer
that swells with thrust, clearly different from the Scout's.

## Sound after its round 11 (2026-12-25)

Round 11 won 10 of 11, its best, and scored 7.5 again. The four sections, the smash, the
launch, the delivery and the damage all won. One bug and a few loud small sounds hold the
score down.

1. **Your own one-shot breaks play as somebody else's. This is a bug, fix it first, in a
   commit of its own** so that the lead can take it into the running join.
   `playRockDestroyed` in `src/audio/worldSounds.ts` calls a break yours only when
   `chippedByPilot` saw one of your chips on that rock. A rock that dies on the first shot
   never gives a chip, so it plays `wing-break`: -23 dB, dulled, no boom, no duck, no accent.
   The lead confirmed it in the recorded cues: `burst-ice` and `collapse-ice` at 55.97 s and
   56.22 s of the wide session, no crack and no `break-boom`. The critic counted 52 breaks and
   2 booms on a phone, 63 and 3 on desktop. The server knows whose shot broke the rock: put
   that pilot on the `asteroidDestroy` event (protocol v4, no old shape kept), read it on the
   page, and delete the guess. A crewmate's breaks stay `wing-break`. Cover it with a
   scenario: one shot breaks a small rock, and the event names the right pilot to both pages.
2. **Then size the break.** With the right cue playing, a small rock of any mineral lands at
   about -13 to -15 dB over its first 200 ms, a large one at -11, at least 6 dB over the
   moment before, and 2 to 4 dB under the metal break and the smash. A chain of quick breaks
   climbs or varies and does not duck the band to silence each time: check a run of ten in
   three seconds.
3. **Flying noise under actions.** Turn whooshes (median -16 dB) are louder than your own hits
   on metal (-18). Bring turns and pass-bys down 4 to 6 dB, play them less often, and keep the
   big whoosh for a hard turn at speed.
4. **Your shot has a front.** Give it a 2 to 6 kHz edge so it stands 3 dB or more over the bed.
5. **The delivery's count.** The number runs from +49 to +180 over 0.35 s in silence. Add a
   rising tick tied to the number and a stamp when it lands, so the 0.8 s hole is gone.
6. **Tow tension:** one sustained groan that follows stretch and mass, fewer repeated creaks,
   and a real snap when the line goes taut.
7. **Second blow in danger:** duck the danger layers 200 to 300 ms on every hull hit, so the
   second hit stands as clear as the first.
8. **Engines:** the Hauler gets a low, heavy layer that swells with thrust and dips on the
   brake; a stranger tells Scout from Hauler by the engine alone. The ships' critic asked too.
9. **Explore gets a lead.** Quote the GeoRoids motif clearly in its B phrase and add light high
   percussion as speed or crew activity rises. The other three sections stay as they are.

Harness: on the phone profile the session's tow throw misses, so it has no haul or delivery.
Fix the scene. The critic's desktop take of `take-damage` was cut off: keep scenes short.

## Rocks after their round 9 (2026-12-25)

Round 9 won 8 and tied 1 of 12 and scored 7.5 again. The puffs fixed the marbled cloud, hits
are called excellent, and gold, crystal and rubble each won their still. Two of the three
losses and the tie are against our own approved mockup (`mockups/in-game-scout-scan-contours-2.webp`).
The lead put them side by side. Do not touch what won: hit reactions, silhouettes, gold's
folds, crystal's spikes, slabs shearing off.

1. **Ice, first and alone.** Build it as the mockup does, not as clear blue glass:
   - a **dark heart**: the middle of the block falls to a deep blue near 0.1, so it is darker
     than the floor beside it, not the same;
   - a **web of fine white-blue veins** over it that splits, joins and thins out, with two or
     three veins inside at a second depth that shift against the outer ones as the block turns;
   - a **broken luminous rim**, bright on the key side, ragged, never an even outline;
   - one or two hard glints that jump from facet to facet.
   Delete the bubbles, the straight-edged insets and the even cyan fill, code and all. Damage
   makes ice brighter and whiter, frost and light leaking through more veins each hit, never
   duller. Fragments carry the same heart, veins and frosted raw faces. Judge it at radius 92,
   40 and 14, on a dark basin and on the brightest plateau.
2. **A last stage no one can miss.** Under 25% every mineral gapes, pulses from inside about
   twice a second, leaks dust and trembles. Intact rubble starts darker and cooler, with few
   seams lit, so that damage lights it up: 62% and 43% must differ at a glance.
3. **Colossal breaks.** A rock of radius 90 or more throws a burst 2 to 3 rock widths across,
   lights nearby rocks and hulls for about 0.6 s, and leaves rolling smoke for about 1 s that
   thins over threats and ships. Puffs get soft edges, a light side from the blast and a true
   hot to soot run; today they still read as popcorn.
4. **Pieces of the parent.** Large fragments are wedges: old crust on one side, bright raw
   fracture on the other, the parent's cracks still on them.
5. **Knocks:** on the contact frame both bodies squash *toward* the contact point and touch.
   Replace the white disc with a flat flare along the contact plane. A hard knock leaves a scar.
6. **Blast light keeps a mineral's hue:** gold beside breaking ice stays gold (it goes lime).
7. **Clear the ship's surroundings:** harmless crumbs dim and shrink within 0.5 s; full rim and
   shadow only on what can hurt. The hold before a colossal break is 30 to 60 ms (it is 83).

The floor's round 10 darkens the ground in general play (ships and rocks both lose sets to
it), so judge on `gauntlet/aaa-2-5d-p1-floor` as well when it has that commit. The name and
health bar above the rock on a phone belong to the HUD.

## Hangar after its round 8 (2026-12-25)

11 of 12 and 8.7, the best score of any piece. One set stands between it and a pass:
model craft beside the Starfield ship (`d79f1b2d8046`). The lead looked at the pair and
agrees. Silhouette, color, engine bells, bay, cards, fitting and phone all won: leave them.

**Start by merging `gauntlet/aaa-2-5d-p2-ships`** (c31ef3a8 makes the Hauler one solid machine
in `scripts/models/hero/hauler.py`). Ask of the merge only that both ships still build. From
there the hero models are yours again; the ships take your result.

1. **Hull surface, on the Scout and the Hauler bodies.** Large plates are one flat clean fill
   with seams of one weight. Three changes, in this order:
   - *Each plate its own:* vary tone by 6 to 10% and roughness clearly from plate to plate, so
     highlights break as the ship turns. Do it in the material, not in triangles.
   - *A third, finer scale:* fasteners in rows, thin secondary seams, small stencils, latches,
     conduit runs and shallow steps between plates. Cluster it at joints, mounts and hatches,
     and leave some plates quiet, so the eye still rests.
   - *Wear with a cause:* bare metal on leading edges, the canopy frame and mount sockets, heat
     and soot behind engines and lasers, grime running aft from vents. None spread evenly.
   This detail is for the hangar and title. The hull in play keeps its calm broad planes, which
   the ships' critic approved: anything under about 2 px at play size stays out of the bake.
   Total bytes for one ship's parts grow by 10% at most. Put the default hero pose at 1440x900
   beside the reference crop, and send the picture only when you would pick ours.
2. **The payoff is the brightest moment.** On reseat the bay dims and the hull goes near-black
   for over a second (clip 11.5 to 12.5 s). Keep key and rim on the ship and let the room dim.
3. **Phone tile:** "Vane Thrusters" overflows its slot and joins the Mining Laser tile. Equal
   columns, a name that wraps or shrinks. Check every part name at 360, 390 and 430 px.
4. **Net result of a refit:** in Systems, color the gained or lost part of each bar and show
   the signed change against stock, as the cards do.
5. **From above:** steep tilt frames the ship by its real bounds and adds a pool of top light.
6. **Zoom:** wheel on desktop, pinch on touch, eased, between a macro view and the whole ship.
7. **Hauler's exploded lasers** lift clear of the booms with their mount and axis drawn.
8. **Hover lifts** a part visibly with a bright edge, within 120 ms.
9. **In flight** the gold Open Refit button is muted and says "Dock at Town Square to refit".
10. **Bay dressing:** crew with real contact shadows, not blobs; the cart's lamp throws a cone,
    not a smeared rectangle. Inventory pictures bright enough to tell a pod from a satellite.

Still yours from your own list: no empty card pictures on opening. The long first frames
belong to the freezes job. Its critic never saw reduced motion, pressing a part on the ship
or keyboard use: record all three.

## The floor after its round 9 (2026-12-25)

Round 9 won all 12 sets and scored 8.5. The relief, the two weights of line, the light from
ships, rocks and blasts, and the instant light on a lock are the best in any set: keep them.
Two things are missing: the ground never *moves*, and it is too bright for what flies over it.

1. **Black dots, first and in a commit of their own.** The critic reports rows of near-black
   single-pixel dots and dashes on straight edges across plateaus and lines, live on a Mac at
   phone size: `critic-p1r9/live3/out/phone/frames/` in the lead's scratchpad, frames
   `p3-ride1a`, `p2-ride1b`, `p-shoot11`. The lead looked and could not find them, so prove or
   refute it: count isolated dark pixels on smooth ground over a flight on a Mac. If real, look
   at the shared edges of contour patches first (corners that do not meet), fix the geometry,
   and do not hide it with an overlap. Then guard it with a scenario or a harness check.
2. **The ground takes the force.** On a lock the ridden line plucks: it and its 3 or 4
   neighbours bow a few pixels and spring back within about 250 ms, one bright ripple crosses
   the terraces, and sparks burst at the hull. Riding presses a moving bow wave into the
   neighbouring lines. On release the line whips back. A large rock's break sends the same
   ripple through the relief. At rest, slow light travels along the major contours. With
   reduced motion only brightness changes. Do it in the shader from a short list of pulses:
   no patch is rebuilt, and no more than +1 ms on desktop and 0 on a phone.
3. **Darker ground, same relief.** Ships and rocks lose sets to our own mockups because the
   ground competes with them. Whole-frame luminance, middle / 75th / 90th, and pixels over 0.25:

   | Picture | Middle | 75th | 90th | Over 0.25 |
   | --- | --- | --- | --- | --- |
   | In-game mockups, typical | 0.034 | 0.07 | 0.15 | 4 to 6% |
   | Round 9 cruise, desktop | 0.125 | 0.19 | 0.28 | 13 to 15% |
   | Round 9 cruise, phone | 0.145 | 0.23 | 0.36 | 18 to 24% |
   | Target, cruise | 0.06 to 0.08 | 0.13 or less | 0.22 or less | 8% desktop, 10% phone |

   Take it out of the plateau *fill*, not out of the lines, the lips or the shadowed steps, and
   raise saturation a little as it darkens. Round 6 was marked down for a dim flat sheet at
   about 0.09, so relief contrast must rise as the fill falls: every cruise frame keeps one
   clear lit form and one deep basin. Plateaus stay under about 0.25; a ridden lock may be
   brighter. Measure away from hulls: ships carry their own dark pool from their round 12.
   Judge with that branch (`gauntlet/aaa-2-5d-p2-ships`, 0b1cedaa) merged in.
4. **One loud line at a time.** While a lock or a threat is live, every other line drops back.
   The local rail stays the pilot's teal to white; red means only danger. Pink is Lyra's.
5. **The wake hugs the contours** instead of crossing them as straight parallel stripes, and its
   core stops short of flat white, so the relief shows through.
6. **Town Square.** Next to `mockups/town-square-spokes-lit.webp` its arms are thin bare bars:
   armoured, tapering sleeves with clamps, teal lamps on the docks, a deeper round well, deck
   plates that differ in tone, a soft shadow that steps down the terraces, and warm light
   exchanged with the ground. The ridden rail stays visible where it passes the deck.
7. **Debug-looking marks:** the thin dashed bank-shot lines and stray ticks become lit objects or
   go. The striped green critter waits for the creatures wave.

Out of scope: the HUD covering the top and bottom of the phone (told to the HUD).

## The title after its round 10 (2026-12-25)

7 won and 1 tied of 12, 7.6: a step back from 8.3. The page, picker, phone layout, cloud break
and landing won again: leave them. Every loss is a close-up. The push-in the lead asked for
puts a toy face at the center of the screen, and ignition covers the frame with a texture.
Look at `9259c651e77e`, `88fecdc2cc43` and `84578804280e` in the round's blind folder.

1. **The cockpit shot, rebuilt for the distance it is seen from.**
   - *No face.* The visor is down: dark, mirrored and curved, with the instruments moving across
     it. Delete the painted face, both ships.
   - *Dark inside, lit by its screens.* A dense tub of layered panels, levers, hoses and cables
     round the suit, mostly in shadow, with screens that glow on the visor, chest and gloves.
   - *Suit:* folds, harness with buckles, hose, fingered gloves. One clear act: the hand shoves
     the throttle, and the engines answer on that frame.
   - *Glass:* bright at grazing angles, a sliding highlight, light smudges. Real frame thickness.
   - *Camera:* from above and ahead, as in the reference, never square to the visor; hold 0.4 s
     and never come nearer than the detail holds. If it still loses to the reference beside it,
     cut wider. A good shot from further off beats a poor one close.
2. **Ignition is light, not a picture of fire.** A small white-hot core at each bell, falling
   through orange to deep red within about one hull length; thin, clear plumes with shape behind it.
   The burst sweeps strong orange light over pad, hull, partner ship and smoke in the same frame,
   then eases. Smoke rolls off the pad's edge, heat bends what is behind it, a few soft lens discs
   drift. Fire covers at most a quarter of the frame after the first 0.15 s, and the hull is never
   hidden or bleached.
3. **Teal stays teal.** Warm light turns the hull lime green in both lost stills. Light the paint
   so that it warms toward cream and gold at the rim and keeps its hue in the body.
4. **Launch rocks are the game's rocks.** The near ones are bare blocks. Use the minerals'
   shading from `rockLight.ts` (veins, cracks, inner glow) with dust and chips, or fewer of them.
5. **No hole in the sound.** From ignition (-10 dB) the level falls to -25 to -29 for 1.5 s, just as
   the world appears. Wind, engine and a rising line carry through the cloud into the landing.
   Tell the sound's builder which cue you need, and do not edit its files.
6. **Hull near the camera** comes from the hangar, which is adding plates, small detail and wear in
   its round 9. Merge `gauntlet/aaa-2-5d-p16-hangar` when that lands; do not model hulls here.
7. **The furnace corner** is the brightest thing behind the ship and the least finished: give it
   the floor's armoured forge look, or dim it.
8. **Small faults:** at 768x1024 the Sound button covers the logo's last letter and the suggested
   name is cut off; at 360x640 the partner ship meets the tagline; on phones the tagline needs a
   quiet backing. A still of the hero fills the stage until the scene is ready, in place of a black
   half. Each ship card says what it does in one short line ("Finds minerals", "Tows asteroids"),
   phones included.

Before you report, put your cockpit and ignition frames beside the references yourself. If you
would not pick ours, the round is not finished.

## The HUD after its round 9 (2026-12-25)

12 of 12 again, but 7.7: the staged scenes win and the open field does not. Keep the layout, the
panels, the threat timers, the tow line, the payout and the partner in distress. The live frames
are in `critic-hud-r9/out-phone/live-phone/frames/` (`free--*`) in the lead's scratchpad.
**Judge this round in the open spawn field with 50 or more rocks, not only in staged scenes.**

1. **The radar ranks.** The lead asked for every rock in full color, and that made confetti. Every
   rock stays on it, but quietly: small flat dots at 35 to 45% strength, no outline or shine, no
   dot larger than half a crew pointer. Touching dots merge into one soft patch. Full color goes
   only to the mineral the goal needs and to scanned ore. Crew, danger and furnace are always on top,
   1.5 times larger, in a dark clearing of their own. Check: in the phone's field at 1.0 km both
   partners and any danger are found within half a second, and in greyscale too.
2. **A partner's death is the loudest crew event.** Now it is a small brown word. A red row
   with a countdown, a marker where they fell on screen and on the radar, and a call-out once.
3. **Stuck "Open map".** After one tap the tag and a violet ring stay on the dial for good (phone and
   desktop). Clear them when the finger lifts or the pointer leaves, and test it.
4. **Panels never hide a ship or a threat.** Lyra passed under the top panels, Orion under the
   buttons, and at 360x640 the goal chip sat on her. Treat a panel as off-screen: show the edge
   marker at the panel's edge, and fade the panel while something is behind it.
5. **The phone's goal says what it is:** icon, "ICE", "40 to go" and its bar. Rest the credits
   small, growing only when they change, and spend that room on hull and crew.
6. **Threat preview is not loss.** Hatch and pulse the segments at risk and print "-25?" beside the
   number. Solid red means already lost.
7. **One line per hit** at the ship: "-39 HULL -110 ORE" together, small enough never to cover a
   ship. The hull chip waits until that line has gone. World labels wait for the payout to land.
8. **One bold moment.** At a critical hull, once per scare, a full-width "HULL CRITICAL" strike
   across the upper third for about 0.8 s, with the sound's danger cue, then back to the corner.
   Brightness only with reduced motion.
9. **Large screens:** buttons scale with the panels at 2560x1440.
10. **On a phone the mineral's name and health bar sit above the rock**, clear of chips and bolts
    (from the rocks' critic).

Still unjudged after two rounds: reduced motion and a poor network. Record both.

## Ships after their round 12 (2026-12-25)

6 of 12, wow 7: all four clips won, and six of eight stills lost, four of them to our own mockup.
Rounds 9, 11 and 12 said the same thing in other words, and paint, pool and deck did not
move it. The lead blurred our hulls and the mockup's side by side. The mockup keeps a body, a dark
band, a bright canopy and engines. Ours becomes one grey smear. The cause is the method: the
hull in play is the hangar's hero model, a hundred thousand facets, shrunk to 100 px. **The
lead's "one ship, three screens" and "the paint is right, leave it" are withdrawn for the hull in
play.** Exhaust, wakes, banking wakes, shots, dark pool, strobes and silhouettes won: keep them.

1. **A model made for its size.** New play hulls for the Scout and the Hauler in their own folder
   (`scripts/models/play/`), built for 75 to 170 px, through the same bake, lights, bank and
   crew colors you have now. Do not edit `scripts/models/hero/`: the hangar owns it. Delete the
   hero path from the play bake in the same change; do not keep both.
   - *Three or four big planes* per ship. Each has a lit side and a shadow side at least two
     steps darker, one unbroken rim on the light side, and dark mechanical ground between masses.
   - *One focal point:* a large bright canopy, forward.
   - *Signature blocks shared with the hero, in the same places:* Scout: cream wing and nose
     panels, solid dish, orange fin tips, big bell; thicker nose. Hauler: broad deck, cream cab,
     orange boom tips, two large bells, claw. The title's landing must still look like one ship.
   - *Few marks:* one stripe, one number, two or three hatches. Nothing under 3 px at play size.
   - *Crew color* covers about half of each ship: a bold stripe on the Scout's wings, some bare
     plating on the Hauler. The local pilot gets the larger warm accents, so teal stands off teal.
   - *Refits stay visible:* each fitted part gets a chunky play version with its own outline.
2. **The blur test decides.** Crop a hull at 100 px, make it grey, blur it by 4 px. Canopy, body,
   wings or booms, and engines must still be separate masses. Measure how much of the hull's
   contrast survives the blur, for us and for `mockups/haulers-towing-to-furnace.webp`, and reach
   at least the mockup's figure for both ships, level and banked, at desktop and phone size. Put
   that sheet first in the report. Work at play size from the first hour: never judge a hull large.
3. **Bank is a roll.** The inside wing or boom narrows, the outside one widens, the hull's side
   shows and a highlight sweeps the plates. Drawn reach still stays between 0.95 and 1.0.
4. **White blade streaks** beside the plumes: tie them to nozzles or wingtips, tint them to the
   crew, dim them, and never draw one ahead of the hull or loose after a turn.
5. **Crowded crew:** a soft contact shadow and thin crew rim in place of the hard black outline.
6. **Muzzle flash** stays ahead of the hull and never bleaches it.
7. **Plumes and flashes light** nearby rocks, wingmen and ground a little more, inside the same
   cap of 8 lights.

Cost: the play model has far fewer facets, so the bake must get faster and its worker file
smaller. Report both. Phone frame rate: run round 12's odd phone result again (13.1 against 10.5 ms).

## Freezes handed to each piece (2026-12-25)

The freeze job (gauntlet/aaa-2-5d-freezes, e56be839) removed the long ones: the hangar's first visit
fell from about 1.5 s to 0.2 to 0.5 s. What is left belongs to the pieces. Take yours in the round you are
in, or in the next one.

- **Title:** 220 to 380 ms just after Enter Universe on every phone take. The browser builds two blur
  shaders for page elements, probably the three drop shadows in `TitleWordmark.svelte` and the one in
  `ShipPicker.svelte`. Draw them as gradients or a picture.
- **HUD:** 150 to 250 ms at the landing, 3 to 4 s after joining: the first solid element inside a
  rounded or cropped box. On phones the first blurred sheet costs about 300 ms. Keep the lit dock
  key's four-gradient shadow when you merge: the blurred one stalled the first contour ride 0.5 s.
- **Rocks:** cell lists cost up to 280 ms at arrival. `freezes/handover-rocks-ahead.patch` in the lead's
  scratchpad does 42% less of that work, on the bench only. Rework it for `rockCells.ts` as it is now.
- **Sound:** `scoreShelf.ts` holds the page 65 to 135 ms per phrase it decodes in play. Decode ahead,
  one part a frame, or during the title.
- **Hangar:** opening costs 70 to 230 ms of page layout, mostly the dialog's scroll lock.
  Once in six visits the bay doors were redrawn as their slide ended, and their eight-stop gradient
  cost 0.6 s. Draw the doors once and slide the picture. Add a scenario that the doors do part.

**Rule for every piece:** no blurred shadow or backdrop blur on an element that first appears in play.
Each new one costs a 200 to 500 ms freeze while the browser builds its shader.

## Rocks after their round 10 (2026-12-25)

8 won and 1 tied of 12, 7.9 (7.5 before). Hits, gold, crystal, scale, two breaks and the smash win: leave
them. Two losses are against our own mockup, one against CYGNI's explosion. The lead's frames are
`lead-look/k11/dmg.jpg` and `lead-look/k11/lost.jpg` in the lead's scratchpad.

1. **The last stage keeps its body.** At 69% rubble is the best rock we have: dark mass, lit side, fire
   at the wound. At 7% it is an even orange net, and ice an even white one: light, shade and
   planes are gone exactly when the pilot stares at it. The lead asked for a stage "no one can miss",
   and more cracks everywhere was the wrong answer. Instead:
   - Cracks grow **out from where the bolts struck**, never evenly. Two to four deep, wide fissures
     with walls and hot light down inside; thin hairlines elsewhere; at least half of every face whole.
   - Light sits in the depth of a fissure and spills only onto its edges. Facet shading, the shadow
     side and the rim stay the strongest thing at every health.
   - In the last two hits the rock opens into **two to four slabs with real gaps**, shifting and
     trembling against each other, and the break then parts along those same lines.
   - *Check:* at 10% health, in greyscale, each mineral shows a light side, a dark side and three planes.
2. **Ice and rubble against the mockup** (`mockups/in-game-scout-scan-contours-2.webp`):
   - Ice is a slab with thick white seams and a black lower half. Make the body rounder and chunkier,
     vary vein width from hair to thread with few thick ones, let the lit top fall off gradually, and
     lift the shadow side to a deep blue that still shows its planes. Rim the whole outline, uneven.
   - Rubble's seams are blotches and its lower third is lost in its own black halo. Thin, connected
     seams; a faint cool light under the shadow side; a halo no darker than the ground's own shade.
3. **Fragments die like their parent.** Now a glowing chunk becomes dull crumbs within four frames.
   Crumbs keep the lit faces and color, then cool, shrink and scatter over 300 to 500 ms.
4. **What can hurt looks it.** The judge lost 25 hull to a piece that looked like harmless debris. A
   dangerous fragment has a heavy outline and hot rim; chips are smaller, dimmer and soon gone.
5. **Explosion depth, metal and rubble first.** CYGNI's fire has a white core, rolling lobes lit from
   inside, soot with fire behind it, long smoking trails and embers that linger, for about 2 s. Ours is
   a few round orange puffs. Give the puffs self-shadow and inner light, add trails to the largest
   chunks, cast light on neighbors and hulls. Never white over the pilot's ship for more than 0.1 s.
6. **Small rocks get simpler:** under about radius 25, no inner edge lines, three value shapes and a rim.
   Big crystals get a deep violet shadow side and moving glints; one read as a paper cut-out.
7. **Ice on bright ground:** a darker outer edge and near-white key rim. The floor's round 10 is
   darker (402734d8): merge `gauntlet/aaa-2-5d-p1-floor` into a throwaway to judge there.
8. **Freezes:** the rocks' line in "Freezes handed to each piece" above.

## The floor after its round 10 (2026-12-25)

12 of 12 again, 8.0 (8.5 before, by a different judge who flew the real belt). The bend, the lock, the dimming,
the danger red and Town Square are praised. The ground is right when empty and too loud when full.
Look at `lead-look/f10/leg.jpg` in the lead's scratchpad: the left half is zebra stripes as bright as
the rocks. **Judge yourself in the real belt with three pilots and ten or more rocks in view.**

1. **Three steps of brightness, always.** Peak of an ordinary line or lit band: 55 to 60% of the peak of the
   rocks and hulls on screen. Near-white belongs only to the locked rail and the line under each ship.
   - Where contours bunch, fade every second and third minor line and compress the contrast between
     bands, so a steep slope reads as one shaded slope and not as stripes. Zoomed out, more of them go.
   - Keep the depth: this is about the *lines and lit bands in crowds*. Do not darken the fill again,
     and keep one lit form and one deep basin in each frame. Overall figures stay at round 10's.
   - *Check:* in the belt frame, 99th percentile of the ground under 140 of 255 with rocks near 220.
2. **Rocks and ships press the ground down.** A wider, softer contact shade that also dims the lines
   round their outline, twice as strong behind ice. Same rule as the ships' pool: no visible edge, and
   take the darker where two meet.
3. **The release pays off.** The line whips back like a plucked string, a flare leaves the nose and the
   ground recoils once behind the ship: about two thirds of the lock's strength, never more.
4. **The rail behind the ship is one smooth curve.** It kinks like a coarse polyline, worst on a phone.
5. **Speed without a lock:** the wake's streamlines grow with speed, so slow and fast differ.
6. **Faults:** teal rail light lands on Town Square's panels as hard patches: hide it under the deck. Soft
   black smudges on plateaus look like burns: give them a lit rim, or delete them. At critical hull
   the red edge flattens the outer ground: agree with the HUD's owner, and tint only the outer tenth.
7. **Close up the ground is thin.** Sparse, quiet detail that shows only where a ship's or furnace's light
   passes over it. If it is visible in unlit ground, it is too strong.
8. **Say why a lock is refused.** Light the line that would be caught, faintly, before the press. On a
   refusal that line flickers once in red. (The rule itself does not change here.)

**For the gameplay wave, not this piece:** eight of nine rides in the belt ended within 1.1 to 2.6 s, mostly
by hitting a rock, and a lock took up to seven tries. The signature move has to pay: a riding ship
shoulders small rocks aside, the ride takes the clearer direction, and the warning comes earlier.

## Sound after its round 12 (2026-12-25)

Round 12 won 7 of 11 and scored 7 (10 and 7.5 before). The hull blow, the smash, the launch, the
delivery and the crew's mining win outright: **keep their sounds**. All four losses (cruise, tow on both
sizes, the phone's mining run) have one cause: a reference with a beat beat a pad. It is the fourth
round that names the score, so change how it is made, not its levels.

1. **A real rhythm section, in code, from recorded drums.** Synthesised kicks and hats have not carried it.
   Take single CC0 or CC-BY hits (Freesound, or ElevenLabs within the cap): two kicks, two snares or
   claps, closed and open hats, a shaker, toms, a crash, and at most one bass note. The *score* stays
   in code (John's ruling): `score.ts` places every hit, with velocity and small timing changes. Log
   source, licence and spend. The build must still give the same bytes on every machine.
   - 120 BPM as now. Kick 90 to 150 Hz with a 2 to 4 kHz click; sixteenth hats; a moving bass line at
     150 to 600 Hz that a phone speaker plays; 20 to 60 Hz pads down 4 to 6 dB.
   - `explore`: a light groove that you can tap to, not half-time pads. `work`: the full kit from the
     first hit, a layer more with each break in a chain. Tow: heavy half-time drums that tighten as the
     furnace nears (the strain step-back takes the pads and lead, no longer the kit). `danger` keeps its drive.
   - *Limits:* total loudness of each section stays as it is; it gets its room from the pads. Every
     section keeps one breather of 8 bars without a kit in each pass, so ten minutes do not tire.
     Hits, breaks and the hull blow stay at least as far above the bed as in round 12.
   - *Check:* high-band pulse at least 0.6 in cruise, mining and tow (now 0.28 to 0.38; the references have
     0.58 to 0.74), five or more onsets a second in action, measured on a natural session.
2. **A ladder of impacts.** Ordinary break, hull blow and smash all sit at -5 to -7 dB for 300 to 500 ms.
   Ordinary breaks come down 4 dB and shorter; the ceiling is for the smash and the colossal rocks. Each
   big hit has a 10 to 30 ms front 4 to 6 dB over its body, then falls: no 500 ms slab.
3. **Ice and crystal breaks** stand +12 dB or more over the bed, as metal does: a glassy 3 to 10 kHz burst, a
   pitched ring, a low thump.
4. **The hole before a hit** is 150 to 250 ms, only for smashes, colossal breaks and blows that will cost
   hull, and closes softly if the predicted contact misses. Wingmen are silent inside it.
5. **Wingmen** fall back with distance and vary their pattern: no metronome under your tow.
6. **Phone:** harmonics at 300 to 900 Hz on bass, engine and strain. Master true peak at most -1.5 dB (the phone's
   smash reads +0.7). Debris and tails open to the sides in big hits.

Out of scope: new mechanics. If time is short, 1 and 2 decide the round.

## Ships after their round 13 (2026-12-25)

5 wins and a tie of 12, wow 7: all four clips won, one of eight stills won, one tied. The big shapes
are right now: canopy, body, wings or booms and engines read at a glance. **Keep the play models,
their masses, the roll, the wingtip threads and the crew rim.** What is missing is the second tier.
Open `harness-out/ships-r14/lead-zoom.jpg`: our Hauler and Scout beside the mockup's two haulers, at
the same size and enlarged the same way. Three differences explain the word "plastic".

1. **The paint is too bright and too even.** Our teal is near full strength and one tone across a
   plane; the mockup's is a middle tone, darker at the edges, with one soft highlight.
   - Take the crew paint down to a middle value, and keep the hue. The brightest things on a ship are
     its canopy, a tight highlight and its engines, in that order at rest and engines first at thrust.
   - Each big plane carries a soft gradient, a slightly lighter worn edge and a darker seam round it.
   - *Limit:* inside one plane the tones stay within about 20% of each other. The blur sheet must
     still beat the mockup's contrast figure (.140), so masses never dissolve again.
2. **The gaps are black holes.** Between our blocks you see nothing; in the mockup you see machinery.
   Fill every gap with dark metal that takes light: pipes, ribs and brackets with a cool top edge.
   Nothing between two blocks of one hull is darker than the floor's pool.
3. **No middle scale.** Add it as marks 2 to 4 px wide at play size, and let the count be the limit:
   for each ship at most eight dark panel seams, four vents or hatches, four small yellow or cream
   dabs and two pipe runs. Put them on the body and wings or booms, none on the canopy.
4. **Four materials that answer light differently:** painted plate (soft, broad highlight), bare metal
   (tight, bright; nozzles, pipes, claw), dark machinery (thin cool edge only) and glass (one hard
   glint that slides with the roll). Cream and orange parts are paint too: tone them down with it.
5. **Measure both tiers.** Beside the blur figure report the fine figure: the contrast that the blur
   removes, for both ships and the mockup, on the same crops. Land within 15% of the mockup's, and
   not above it: rounds 9 to 12 failed by having more than the eye can use.
   Points 6 to 9 are smaller, from the live flight and clips.
6. **Contour lock and high speed:** fat white and lavender blades bury the plume. Find what draws them
   (wake, streak or floor crest) before changing anything. Crew tint, thinner, at most half the
   brightness of the engine core, and none ahead of the hull.
7. **Grounding:** keep the dark pool, and lay two things on it: a soft hull shadow that shifts with the
   roll, and a crew-colored engine glow on the floor behind the nozzles that rises with thrust. The
   glow must be seen in a straight cruise.
8. **Muzzle:** flash at the visible barrels and light the hull beside them. The bolt keeps the path the
   server gives it. If the two do not meet, move the drawn barrels, not the shot.
9. **Small motion:** nozzles lean into the turn, the claw lags a little, and the Hauler rolls in and
   settles more slowly than the Scout. Drawing only: no change to how a ship flies.

Not yours: engine sound (the sound piece has it), the floor's own light and the title's landing.
Judge stills at 100% size on the phone, next to the gold rock. The ship should look the dearer thing.

## Rocks after their round 11 (2026-12-29)

7 of 12, wow 7.5 (7.9 before). The bodies, the hits, the ice break and both hit clips win: **leave them.**
Three of the five losses are fire, sparks and crystal; one is the whole field at play size. Fire has
now lost in three rounds, with more puffs each time. Open `harness-out/rocks-r12/lead-fire.jpg`: CYGNI
shows one body of fire that boils and cools into smoke; ours is a carpet of equal blobs with loose
puffs round it. More tuning of the puffs will not close that. **Change the method.**

1. **Simulated fire, played back.** Make the metal and rubble blast the way big games do:
   - Simulate two or three fireballs offline, seen from straight above (headless Blender smoke and fire,
     or a small solver of your own in Python). Put the script beside the other asset scripts.
   - Render each to a sheet of frames that holds *data, not color*: heat, thickness, and light from the
     top left. The shader colors it: white for the first 3 to 5 frames, then yellow, deep red, charcoal.
     It cools from the outside in, the top left is lit, the underside is dark.
   - Blend between frames so about 32 to 48 frames give a smooth 1.6 to 2.2 s. Turn and mirror each
     blast, so no two look alike. Smoke outlasts flame by about a second and drifts with the slabs.
   - The slabs of the parent rock tumble **over** it, as now. That part already wins.
   - *Limits:* at most 400 KB for all sheets together, one drawing call, the Canvas twin plays the same
     sheets, and the sheet is on the graphics card before the title goes, so the first break never
     freezes. Delete the old fire puffs from these breaks in the same change. Dust may keep its own.
   - *Fallback:* if the first sheet does not beat today's fire side by side within the first third of the
     round, stop and tell the lead in the report, with both pictures.
2. **The blast lights the scene:** moving orange light on the slabs, neighbors, ships and floor, inside the
   cap of 8 lights, that fades with the flame. Never white over the pilot's ship for over 0.1 s.
3. **An ordinary gold rock gets a real break too:** the same sheet, smaller and shorter (about 0.8 s).
4. **Sparks:** a fan of equal white lines today. Vary length, width and brightness, start white and cool
   to the mineral's color, bend with drag. At most 24 for a hit.
5. **Crystal:** the weakest mineral, "folded plastic". Light at the foot of the spires, a dark core, white
   tip glints that travel as it turns, a stronger rim. A crack in crystal glows, or a spire breaks off.
6. **Play size, 30 to 60 px on desktop:** gold and rubble turn to crumpled foil. Below 60 px use fewer and
   larger planes: one lit, one middle, one dark; fine creases only on big rocks. Blur gold by 3 px in grey:
   the three planes must still be there. Soften gold's glints that break into steps.
7. **Damage on ordinary gold:** by half health a chunk is gone from the outline. A pilot can tell 70% from
   20% with the bar hidden, at play size. The lead saw the same fault.
8. **Ore pieces** wear a dark ring and pale outline like a sticker. Use the rocks' own rim and a soft glow.

Not yours: text piling up on the ship and panels over rocks (the HUD), bright contour bands (the floor).

## Hangar after its round 9 (2026-12-29)

**12 of 12, wow 8** (8.7 before). No set is lost, so the score is about play and polish now. It needs 9.
Leave the hull plating, the cards' layout, the parts, the doors, zoom and the phone layout alone.

1. **The ship you built is the ship you fly.** A refitted ship enters play in the *stock* hull and
   pops into its refit 4 to 10 s later, at launch and after a docked refit. The lead read the cause:
   `src/rendering/scene/shipHulls.ts` bakes a fit only when play first asks for it, behind both stock
   ships in the queue, and draws the stock hull until then.
   - Ask for the bake when a part is fitted, not when the ship is seated or seen, and put the local
     pilot's own fit at the head of the queue. A saved fit is asked for as the title opens.
   - The launch hand-off and the hangar's doors wait for that hull. The **local pilot is never drawn
     in a stand-in hull**; a wingman still far off may be. If a bake fails, say so as an error.
   - You own this whole change, `shipHulls.ts` and the hand-off's one waiting line included. The ships'
     round 13 made the bake about three times faster (ece7d2b5): merge it first.
   - Add a scenario that fails today: fit, seat, launch, and the first play frame wears the refit.
   - Sell it: as control returns, one short glint runs over the new part and the engine flares once.
2. **Fit swap keeps its subject.** The old engine leaves behind the card panel, the stage is empty for a
   moment, and the new one arrives from behind the same panel. Bring parts in from the open side or
   from above, nozzle in view, and start the arrival before the exit ends.
3. **Light, not paint.** Highlight and arrival are flat mint and cream washes that hide paint and wear.
   Use a rim, a sweeping bar of light or a lit edge. *Limit:* the part's own color stays readable in
   every frame of the flash.
4. **Exploded view parts cleanly** in the pose it opens in: no part lies over the fuselage, a wing or
   another part, for both ships on both screens. Labels keep their category line on the phone.
5. **One compare format:** old value, arrow, new value and bar on every card, engines and hulls too, at
   the laser card's text size or larger. On the phone the numbers sit above the fold.
6. **The seating hit weighs tonnes:** a deeper dip before it and more low end. Tell the lead what you
   changed in sound; the sound piece owns the mix.
7. **Inventory:** the Scout's and Hauler's ore pods differ in size and shape, as one holds three times as
   much, and show ore inside. Foil, metal and ore each get their own small sound in place of one tick.
8. **The bay** sits below the ship's quality: break up the large flat floor and doors with a few big
   marks, wear and light. *Limit:* it stays darker and calmer than the ship, always.
9. The gold Deep Array dish turns moss green in the title's light: fix the material, not the title.

The stray "Search" text in the page is John's own site feature. Ignore it.

## The HUD after its round 10 (2026-12-29)

**13 of 13, wow 8.** No comparison is lost: from here only play counts. It needs 9. Keep the layout, the
panel language, the radar ranks, the threat timers, the tow line and the payout.
**Judge yourself in the open world with the crew split up**, not in staged scenes.

1. **Edge markers never touch.** This is the gap. Each marker is one block: ring, distance, hull tag, with
   its whole size reserved. Blocks slide along the edge until none overlap, in this order: living hurt
   crew, living crew, wreck. Every marker always shows its distance, corners included. In phone
   landscape a marker stays at the edge and slides past the buttons, never inward over the play.
   - A wreck gets its own smaller mark (a broken hull, no initials). It goes when its pilot flies
     again, or when it is further away than the radar shows.
   - Prove it with three markers on one edge at 390x844, 375x667, 844x390, 360x640 and 1440x900.
2. **HULL CRITICAL covers nothing.** The lead asked for full width and that hid rocks. Keep the bold type
   and thin edge lines, drop the slab, and leave the middle clear. *Limit:* a rock behind it keeps at
   least 80% of its contrast in every frame.
3. **Fading panels.** Also the lead's request, and it made a muddle. While something passes behind, the
   panel's plate goes to about half strength, but text and icons keep a dark backing of their own at
   full strength. The ship or rock beneath shows as a clean outline. The radar never goes clear.
4. **A cap at the ship.** At most three labels round a hull at once: threat timer, then loss, then
   pickup. The rest wait or stay in the corner panel. "DODGED" never shows within a second of losing
   hull. Damage, ring and chain text must not pile up in a dense fight.
5. **Previews read as previews.** Drop the question mark. The number stands beside its bar, never on it,
   and hatching alone means "may lose".
6. **The ore meter says how full:** amount over capacity, a wider bar, and a clear FULL state.
7. **The phone's tool key reads "Release"** while cargo hangs on the cable, as on desktop.
8. **Radar crew discs:** within about 150 m a thin outline, not a black disc, so nothing beneath is lost.
9. **The downed panel** joins the family: chamfered, lit edge, large count, one clear key. Its distance
   and the roster's come from one number.
10. **Payout sound:** ticks that rise with the count between the burst and the credits. Say in your report
    what you changed, as the sound piece owns the mix.

**One join duty:** the freeze work (f49cde8f) paints every kind of HUD mark once before the title goes,
in `hudWarmUp.ts`. Merge `gauntlet/aaa-2-5d` first, which has it, and add each mark you paint with a new
gradient, blend or clip, the strike band and the hatched preview included. Reduced motion is
unjudged for a third round: record it.

## Freezes: approved after round 2 (2026-12-29)

`f49cde8f`, already in the preview. An independent reviewer's Mac runs agree: the first hangar visit's
worst frame fell from 1.4–1.9 s to 0.3–0.6 s, and no shader is built in flight any more.

- **The trade, accepted by the lead:** on the first visit the doors part about one second later, while
  the page keeps moving. Later visits are quicker than before. The hangar piece may win that second
  back, never by freezing.
- **Owed at the round 9 join (owner: the joiner):** the first opening of the universe map on a phone
  froze 0.6 s. The likely cause is the smoothed fog picture in `src/ui/mapFog.ts` line 68. Prove it on a
  Mac with wiped shader caches, then draw it with paint the page already uses, or warm it in
  `warmHud`. The coast must stay smooth.
- **Before any piece with a new panel mark joins,** one cold-cache Mac run: no automated test sees a
  new shader freeze.

## The floor after its round 11 (2026-12-29)

10 wins, 1 tie, 1 loss of 12; wow 8. The lock-on, the crew's light, the depth and the phone picture are
praised. It lost where nothing happens: steady riding and letting go. Look at
`lead-look/floor-r11.jpg` in the lead's scratchpad: the first ground every pilot sees is the worst.

**First merge `gauntlet/aaa-2-5d`,** so you judge with today's HUD, ships' light and rocks.

1. **Town Square is the first impression.** Its ground is navy, plum and black with salmon lines. Give it the
   relief, value and color separation of the teal and blue country: no plateau there darker than the
   staged clips' darkest basin, amber or violet for furnace warmth instead of brown.
   *Limit:* round 11's belt rule stays (99th percentile of the ground under 140 of 255).
   *Check:* a blurred spawn frame beside a blurred staged frame, at real size, desktop and phone.
2. **The ride is alive.** The rail is a still neon tube. Pulses race along it at more than ship speed, the
   core swells to white under the hull and on tight bends, sparks leave the outside of corners.
   Terraces on both sides answer with a bow wave that grows over the first 4 seconds of a ride.
   *Limit:* the ship stays the brightest thing within 100 px of itself, and at full strength the wave
   never lifts the ground above the belt rule more than two lines away.
3. **Letting go is the payoff.** The stored light snaps off as a slingshot: a crack runs along the rail, a wave
   crosses the terraces and streaks burst toward the exit. Last round's limit of two thirds of the
   lock was too timid: go as far as equal to the lock, growing with how long the ride lasted. A ride
   under half a second lets go quietly.
   - Tell the sound piece what you need through your report: a bright transient with a tail, on
     the same frame, in place of the present sag from -9 to -25 dB.
4. **Three speeds you can tell apart in a still:** slow, cruise and full thrust differ in wake width,
   streamline length and ripple. Streamlines are long tapered curves along the contours, not scratches
   beside the hull. Ships own the exhaust, you own everything on the ground.
5. **Red means danger and nothing else.** Salmon and pink terrain lines sit too near the blocked-line red.
   Move them to amber or violet. The rail never turns bone or gold.
6. **Seat the objects:** firmer directional shadows, and ice, crystal and rubble tint the ground under them.
7. **One more tier on wide plateaus:** strata on terrace walls, or glints that move when a ship passes.
   *Limit:* seen only where light passes, as before. No leather wrinkles.

**Not yours:** rides cut short by rocks (the rides job is building that now), and Brake doing nothing on a
locked line (the lead takes it to the rides job). Reduced motion keeps brightness and drops the motion.

## Ships after their round 14 (2026-12-29)

6 wins of 12 (5 and a tie before), wow 7.6 (7 before). All four clips won again; two of eight stills won.
Motion is done: **keep the roll, trails, nozzle swing, muzzle, floor glow and silhouettes as they are.**
Every lost still has one cause, in the judge's words: "flat color fills with uniform black ink seams".
Look at `lead-look/ships-r14.jpg` in the lead's scratchpad: live hulls, the mockup's, yours.

**First merge `gauntlet/aaa-2-5d`.** Then change how the surface is made, not its numbers again. Fourteen
rounds of light settings on bare low-poly planes will not become metal: there is nothing on them for
the light to find.

1. **Give the planes a real surface, made in Blender.** Model each block once in high detail (rounded
   bevels, thin panel gaps, bolts, a hatch, soft dents, worn edges) and bake it offline onto the play
   model as pictures: facing, open-sky shade, wear and material. The runtime bake reads them in
   place of its flat coats, so refits, pilot colors, roll and moving light all still work.
   - *Limits:* under 400 KB for both ships and all modules; no slower to start than today; the same
     pictures feed WebGL2 and Canvas 2D; made by a script in `scripts/models/play/`.
   - If a half-day trial on one Hauler boom does not plainly beat today's at 100% size, say so in the
     report and do points 2 to 5 on the present models.
2. **No ink.** A seam is a darker tone of its own paint, about 60% of it, one or two pixels wide, with a
   light lip on the side facing the lamp. Near-black is for the machinery between blocks only.
3. **Broad falloff.** Each large plane runs smoothly from its lit edge to its far edge, and one soft streak
   slides across as the ship turns and rolls. This replaces last round's limit of 20% inside a plane:
   go to about 45%, as long as the blur figure still holds.
4. **Blocks sit on each other.** Contact shade under the cab, pods, wings' roots and canopy frame, and a
   short cast shadow that turns with the key light.
5. **Canopy: dark glass in a dark frame** with one hard, pale reflection over a third of it at most. This
   replaces "the canopy is the brightest block": the lit paint and the engines lead now.
6. **More of the pilot's color.** Orange shrinks to small accents (the Hauler's boom tips and the Scout's
   fins become crew paint with one orange band). Lit teal comes up about 20%; the dark side stays.
   Strong exhaust or burst light never bleaches crew paint: hue holds at any brightness.
7. **One-sided rim** in crew color, stronger, on the side away from the lamp only.
8. **Faults:** the outline of your own ship over a partner is a hard, stepped line on a phone: soften it to a
   smooth glow. A partner's plume folds into an elbow in a snap turn: limit the bend per segment.
   Blue pilots sink into blue ground: a lighter sky blue and the rim, no change to the floor.
9. **A little life at rest:** nav lights blink, the claw flexes, nozzles twitch when the ship steers. Hauler:
   show the raised pod's side wall in a roll, since its bank reads weaker than the Scout's.

*Check:* engines idle, 100% size, desktop and phone, beside the mockup crop at the same size. It must
look like a lit object with the trail hidden. The two contrast figures stay in their bands.
Not yours: engine sound under the music (the sound piece has it).

## Contour rides after the first build (2026-12-29)

Shouldering, the clearer way, the warning and the held press work (c20dbb90, approved). The median
unsteered ride in the belt went from 0.99 s to 1.68 s; the target was 5 s. The builder measured why:
about 96 rocks lie within 1000 px, and no choice of line gets past 2.8 s. Thinning the rocks along the
lines was offered. **Not chosen:** rocks drift, so clear lanes do not last, and the belt gets poorer for miners.

**Chosen: the wave parts the belt.** The lock already sends a wave of light over the ground. Make it real.

1. **At the lock,** the wave shoves loose rocks near the rail ahead sideways, off the line. One push per rock,
   by the laws of momentum: small ones fly, middling ones slide clear, the heaviest barely stir.
2. **During the ride** a pulse goes out ahead about once a second, and each is stronger than the last for the
   first four seconds. The push is a velocity change at one tick, never a force every frame, so a snapshot
   carries it once and every pilot sees the same.
3. **The heavy ones stay the danger.** A rock too heavy to be moved clear still turns the line red and ends the
   ride. The warning counts what the coming pulses will do.
4. **What it is not:** no damage, no points, no loot, no push on rocks in tow, on a furnace, held by a
   partner's cable or beside a ship within its own hull length. Pushed rocks follow the ram rules after it.
   Server owns it; the rider's page predicts it; other pages ease it like a ram.
5. **Co-op payoff:** a rider ahead clears the way for a partner in tow.
6. **Brake on a locked line** does nothing today, while the phone lights both keys. Holding Brake (or S)
   slows the ride smoothly to a crawl and the ship stays locked; letting go builds the speed up again. A tap
   on S still reverses. Sparks and sound belong to the floor and sound pieces.
7. **A Scout's shouldered blow** costs 25 to 50 of 100 hull: halve it, for both kits.

Added after the first review, which played 60 live rides and approved the build:

1. **No ride that is dead at birth.** Half the unsteered belt rides ended in about half a second on a heavy
   rock already at the hull. A press whose best ride, pushes counted, would last under about 1 s takes the
   next clearer way in reach, and with none it is refused and says why.
2. **Backwards needs a real gain.** With the nose square to the line, 0.25 s of extra ride is enough to send
   a ship backwards today. Ask at least 1.5 s more for a turn of over 90 degrees; keep 0.25 s otherwise.
   Give the number a scenario that fails without it.
3. **Some shouldered rocks live.** Nearly all shatter now, so the rock flying off is never seen. A rock
   the hull barely outweighs should usually survive and tumble clear.
4. **A crewmate coming the other way** on the same line turns it red as a heavy rock does.
5. **No dead rock at the rider's nose.** At 150 to 300 ms the page bumps a rock it already broke for up to
   30 frames. Stop it. A Hauler can also push one rock along the rail for 2 s: let it slide off within 0.5 s.

*Target on the same 190 rides:* median at least 5 s for both kits, half as many rides under 1 s, and still at
least a third of rides ended by a heavy rock within 20 s. The frame rule holds: only rocks near a
rider are looked at, through the spatial index.

## Rocks after their round 12 (2026-12-29)

10 wins, 1 tie, 1 loss of 12; wow 8.3 (7 of 12 and 7.5 before). The four materials win every still, and the
simulated fire was the right method. **Keep the bodies, the ice break, the gold break and the crystal.**
Three things stand between this and a pass. **First merge `gauntlet/aaa-2-5d`.**

1. **A hit must not squeeze a rock.** On the first bolt the colossal ice loses a quarter of its width in one
   frame, and the flash hangs 30 to 40 px off the surface for three frames. It is the most repeated
   moment in the game.
   - Stone, ice and metal do not squash: at most 2% for a colossal rock, 4% for a small one, none for ice
     and gold. Weight comes from recoil of a few px, a small turn and a shudder that dies in 0.2 s.
   - Only the struck facets dent. Flash, sparks and puff are pinned to the drawn surface every frame.
   - A crack of light runs from the struck point through the body in about 0.15 s: refraction in ice, a
     ripple of glints over gold, glowing seams in rubble, a pulse up the spires in crystal.
2. **Fire, one more step.** `lead-look/montB.jpg` (ours) and `montA.jpg` (theirs) in the lead's scratchpad show the
   same three seconds. Ours opens as flat white shapes with hard edges, breaks into loose puffs and
   ends as thin red fog. Theirs is one body the whole time.
   - *One body:* the flame stays joined and swells to about 1.3 times the rock's width, then rolls in place.
     Slabs leave it; the fire does not follow them.
   - *Folds:* cauliflower detail at three sizes, each fold with a lit top and a dark underside. White only in
     the core and never with a hard edge: a yellow and orange rind is round it from the first frame.
   - *Cooling:* the skin turns to grey-brown smoke while orange still shows in the cracks between the folds.
     Red is a thin band between the two, never a field of its own.
   - *Embers:* 150 to 250 fine ones on desktop, half on a phone, in one drawing call, slowed by drag and
     lit until they die. The present ring stays off the fire.
   - *Limits:* the 400 KB total stays; one more sheet may replace a present one. The floor's red lines are
     fine, but the whole ground must not go red: light falls off within two rock widths.
3. **Every rock shows its best.** Small rocks burst on the first bolt, so most pilots never see a crack. From
   about 24 px up, a rock takes at least two bolts: the first leaves an open crack. The very small ones
   still pop at once. Change health in the shared rule, and keep the time to fill a hold within 10%.
4. **Gold:** hits throw bright filings, a short orange glow on the struck facet and thin grey smoke, in place of the
   dark red lump that reads as meat. Damage tears plates with sharp, bright edges, no round dimples.
5. **Nearly broken ice** clips to one flat cyan. Keep steps of value between facets under the glow.
6. **Rock on rock:** chips of each mineral, a scuff that stays on both and a shove that grows with size.
7. **On a dark or blue floor:** a faint seam glow or rim on rubble's dark side, and a darker contact edge with
   a paler rim on small ice.
8. **Beside your own ship** no burst washes over the hull: mask the glow round it.

*Check:* step through the first hit on the colossal ice frame by frame, and the two fire clips side by side.
Timing on a Mac with three pilots and many breaks at once is being done by the join.

## The title after its round 11 (2026-12-29)

Wow 8 (was 7.6); won 10 of 12. Every still but the cockpit won, and the arrival won. The two losses are the
**pilot** and the **ignition clip**, both to CYGNI. The ship, the pads, the picker and the logo are done:
leave them alone apart from the small list at the end.

1. **Let us see the engine light. This is the round.** Today the cut lands on bells at full burn and the first
   frame is the peak. In order, on the same cut:
   - 0 to 0.25 s: dark bells, in the silence the sound already leaves. Hull lit only by the deck and forge.
   - 0.25 s: a coal-red glow catches deep in the main bell; the side bells follow a tenth later.
   - about 0.4 s: it snaps white-hot. Light floods hull, deck and partner; the existing sound hit lands here.
   - then a fat, turbulent plume, at least the bell's own width, slams the pad and rolls smoke out past the lens.
   - The camera takes one hard shove. From here the ship **shrinks every frame**: no hover, no hang.
   *Limits:* white fills at most a sixth of the frame; teal stays teal away from the bells; the whole launch
   grows by at most 0.3 s. The Hauler and the phone get the same beats.
2. **A person in the cockpit.** Round 10's painted faces read as dolls and round 11's mirror reads as blank.
   Go between them: a smoked visor with the panel's reflection on its lower half, and behind the upper half a
   modelled brow, nose and eyes, mostly in shade, lit from below by the panel. One clear act drives the cut:
   the hand shoves the throttle and **that** lights the engine. *Limit:* if the face looks like a doll at
   1600 px wide, keep the mirror, turn the head farther and let the act carry it. Show which you chose and why.
3. **The cloud must feel like the fastest part.** Three layers of bank with lit edges; wisps that streak past
   the lens in front of the ship; the engine lights the cloud from inside; a rock whips past the lens once,
   blurred. The sound piece has been asked for a wind bed with a rising line there.
4. **Touch down as the same ship.** Between 8.15 and 8.6 s the worn, lit hull fades to a paler, flatter one. The
   ships' round 15 (fedbe8a3) gives play a sculpted, worn hull: merge it, then match light side, value and size
   on the swap frame, and hide the swap inside the landing flash.
5. **The dust becomes a black hole.** At 8.8 s a soft black disc covers the floor round the ship. Find what draws
   it (dust, contact shade or the floor's own dimming) and fix the cause: dust is lit, thins out, and is never
   darker than the ground under it.
6. **Small list:** no empty beat in a ship swap, a visible thud on the pad, the arriving ship clear of the
   "Drag to turn" chip; on phones the partner stands smaller and farther back, and the dark box behind the
   tagline goes; the Hauler's connector boxes get a second level of detail and some bounce light.
7. **Reduced motion:** with the system setting on, "Launching..." sat dimmed for over 5 s with ghosted cards.
   The machine was crowded, so measure it alone first. If it is ours, enter play at once.

*Not yours:* the title-start branch (f19bb860, in review) changes when the stage and cards are built. If it is
approved before you finish, merge it by the notes in its report; its launch waits up to 4 s for the stage.

Keep: 29 bytes over 3 MiB of meshes is the ceiling. Make room before you add the face.

## Sound after its round 13 (2026-12-29)

Wow 7.8 (was 7); won 7, tied 1, lost 1 of 9. The recorded kit, the impact ladder, the hull blow, the smash and
the delivery work: **keep them**. The loss is the tow; the tie is the cruise.

1. **The cable's creak steals the show. This decides the round.** It fires as a ratchet of about 28 clicks a
   second, pinned at -3 dB peak for 0.75 s and cut dead, within 0 to 3 dB of the smash.
   - The creak stack comes down 8 to 10 dB; its clicks are soft enough never to touch the limiter; it lets go
     over 150 to 250 ms.
   - Level and pitch follow the cable's real strain: a straight, steady tow only murmurs.
   - Thin strain, drag and engine beds below 200 Hz while towing, so that kick and bass lead.
   - **The top 6 dB belong to smash, break, hull blow and delivery.** Assert this in the simulator for every sound.
2. **A tune to hum.** Cruise ties because nothing leads. Write one GeoRoids theme of 4 to 8 notes and use it in the
   title (whole), in cruise (sparse, on a lead voice at 600 Hz to 3 kHz), in work (cut up, on the beat) and
   for the homecoming (whole, warm). Two other phrases for each state, so a loop comes back after 50 s or
   more, not 18. *Limits:* it rests at least half the time in cruise; it steps back 4 dB for any hit; no
   section gets louder. A little more air above 4 kHz in cruise (5% of the energy now; aim at 8 to 12%).
3. **Three missing moments,** asked for by the pieces that draw them:
   - *Launch cloud:* a wind and engine bed with a rising line from about 1.4 s after ignition to the
     landing at about 3.0 s, at -14 to -16 dB, swelling into the landing. It sags to -23 dB today. The title's
     round 12 moves the ignition's white flash about 0.4 s after the cut: key the hit to its cue, not a time.
   - *Letting go of a contour line:* a bright crack with a tail on the release frame. Almost nothing for a ride
     under 0.5 s, full from 3.5 s.
   - *Thrust:* you can hardly hear it go on and off. Each hull has its own engine voice, and the score's low end
     dips 3 dB for 200 ms as thrust starts.
4. **Every big hit slides from 200 to 40 Hz.** Give three of them a low end of their own: the cable latch a
   short dry clamp, the hull blow a flat plate thud, the delivery a swallow that rises. Smash and break keep
   the slide. Aim: under 0.5 alike in the first half second (0.7 now).
5. **The hush** ran 0.4 s in a live hull blow and read as a dropout. At most 150 ms for a hull blow and 200 ms for a
   smash; a filtered tail of the score stays under it; none for a knock of 25 hull or less.
6. **Smash:** a dry crack on the first frame, boom and sub on the burst frame. Picture and sound peak together.
7. **A crew at work** should sound like more than one ship: distant, panned weight from wingmen's breaks. *Limit:* at
   least 8 dB under your own.

If time is short, 1, 2 and 3 decide the round. Merge the lead branch first.

## Ships after their round 15 (2026-12-29)

8 wins of 12 (6 before), wow 7 (7.6 before). All six clips won. All four losses are close stills of the hull.
Trails, roll, nozzle swing, silhouettes and scorch marks: **keep them exactly as they are.**
The sculpted surface stays too: it is the ground for what follows.

The judge's one cause: "a visible downgrade from the game's own title-screen models". Look at
`lead-look/r15-vs-hero.jpg` in the lead's scratchpad: your two hulls beside the hangar's Scout. The
hangar's has cream wings, open machinery, copper and a person in a glass bubble. Yours is all teal. **Part of
that is the lead's doing:** round 14 asked for more crew paint and a dark canopy. Those two are withdrawn.

**First merge `gauntlet/aaa-2-5d`.**

1. **The hangar's ship is the ship.** Play takes its paint plan from the hero models, block by block: cream
   wings with a teal root and stripe, cream engine sleeves, teal spine and nose, orange fin tips, dark open
   bays with copper and pipework, dished copper bells. Cream or bare metal covers 30 to 40% of the hull seen
   from above; crew color holds the largest single plate. The Hauler the same, from its own hero.
   This settles the open question of whose paint is right: the hero's. The hangar changes nothing.
   - Try baking the hero mesh itself from straight above, at play size, with play's light. If it reads as well
     as the painted blocks at 100% size, use it for everything and delete the play models. Earlier rounds found
     it speckled; the answer to that is to drop its small detail, not its paint.
2. **Brightness. The ship must be the brightest solid thing near the middle.** Measured on your own still:
   half of the Scout is under 0.05 luminance and nine tenths under 0.2, while the bare floor sits at 0.19 and a
   gold rock reaches 0.47 in its top tenth. Aim, engines idle, level, on both hulls:
   - median 0.20 or more, top tenth 0.50 or more, and never more than a quarter of the hull under 0.05;
   - cream lights to about 0.7, never pure white; crew paint keeps its hue at any brightness.
   Report these figures from recorded frames, not from the bench.
3. **The dark blob goes.** The ship sits in a wide, soft black patch that eats its outline. Put a tight,
   ship-shaped shadow there, thrown to one side by the key light, no wider than the hull plus a fifth.
   Calm the contour lines within about two ship lengths by 30%, in color more than in brightness.
   Ask nothing of the floor piece for this; tell the lead if its files are in the way.
4. **Glass with someone in it.** A clear bubble in a dark frame, sky blue from the front, the pilot's pale
   helmet inside at two to four pixels, and one hard reflection that slides as the ship turns or rolls.
5. **Light with a direction.** The rim is a thin even outline now, jagged on desktop. Make it thick toward the
   light and gone on the far side, smooth at 1x. Breaks, furnaces, bolts and partners' engines tint the plates
   on the side that faces them, clearly, for as long as they burn.
6. **Idle is not off.** With thrust cut, the bells keep a warm glow that lights the plates behind them, and the
   running lights blink.
7. **The Hauler's roll:** the raised pod's side wall comes into view and is lit, the low pod darkens to no less
   than half, and the claw lags the turn.
8. **Overlap:** a partner under your ship keeps its full color and a bright crew outline. No murky ghost.
   Sky blue holds its hue in strong light; it washes to white today.

**Size:** the desktop camera may come up to 10% closer in quiet flight, if a trial shows the hull's detail reading
better. Hit sizes and drawn bounds do not change. Show both in the report.

*Check:* one sheet, level and braked, desktop and phone, at 100%, beside the hangar's ship shrunk to the same
length. A stranger must say "the same ship". Fly the live belt too, not the cleared scene alone: that is where
the judge lost sight of the ship. Not yours: engine, shot and turn sounds (the sound piece has them).

## The HUD after its round 11 (2026-12-29)

**12 of 12 again, wow 8 again.** Two things hold it there: a forecast that lies, and no signature of its own.
Keep the layout, the radar ranks, the crew alarm, the tow line, the edge blocks and the downed panel.
**First merge `gauntlet/aaa-2-5d`.**

1. **The forecast tells the truth.** This is the gap. Seen in the clips: it promised -18 hull and -320 ore, and
   the hit took 0 and 250; a second ram had the pink arc and nothing else; a -35 blinked on and off and never came.
   - One prediction, worked out in one place, drives the arc, the countdown pin, the hatched cells and the number.
     If one shows, all show, slow rams too. The damage comes from the same rule in `shared/` that the server
     uses, with ore taking its share first.
   - The soonest hit wins. A forecast must hold for 150 ms before it clears, and clears once, with a short fade.
   - Contour rides now shoulder small rocks aside. A rock that will be shouldered shows no pink arc.
   - *Proof:* a scenario rams at three speeds, laden and empty. The last forecast before each touch equals the
     loss text exactly. It must fail if the forecast reads another rule.
2. **A signature: the hull as contour lines.** The game's own mark is the contour. When hull falls under a
   quarter, two or three broken contour rings in alarm red close in round the ship, as many as the hull
   that is left, and each hit snaps a piece off. "HULL CRITICAL" is cut from the same shape and
   opens like a ring breaking. The delivery payout uses the same ring in gold, closing instead of breaking.
   *Limits:* rings stay within 1.6 ship lengths, never fill, and leave a rock behind them 80% of its
   contrast; reduced motion gets them still. It is one idea in two places, not a new style for every panel.
3. **Quiet when nothing is wrong.** Hull and the current goal lead. While cruising, credits, an empty ore bar
   and the empty goal bar drop to about half strength, and come back at once when they change. The
   labels ORE and CREDITS stand beside their numbers, with a fixed place for a loss, so nothing is replaced.
4. **Text on solid ground.** Outlines of passing ships tangle with the words. Behind text the plate stays dark
   and solid; the ship's outline shows only where there is no text, at half strength. This replaces
   round 10's point 3. Tool buttons the same.
5. **The payout does not land on its own target.** +1,080 prints over 5,000 and the crystal row. Shrink it into
   the credits icon, then roll the number.
6. **What is a partner doing?** A small icon in the crew row: mining, towing, riding a line, needs help. It
   replaces the distance on the edge marker when both would say the same.
7. **The phone's radar at 1.0 km** is mud. Plain rocks thin out with distance to a third or fewer; crew, danger,
   hearth and the wanted mineral keep full strength.
8. **Faults:** the tag said 15% while the roster said 14%, so one rounded value feeds both. An edge marker
   showed for a ship still in sight under the buttons. The radar tip covers a worker's name tag. "ORION
   DESTROYED" prints over Town Square's arm on arrival.

*Check:* record reduced motion again and say what you saw. Nobody has judged it for four rounds.

## The floor after its round 12 (2026-12-29)

11 wins of 12, wow 8. "The floor is the star." The one loss is the release clip. It needs 9: one fault breaks
the spell, and three quiet things keep it from more. Look at `lead-look/floor-r12-judge.jpg` in the lead's
scratchpad, third picture: the island above the ship has a torn blue edge that is not where its outline is.
**First merge `gauntlet/aaa-2-5d`.**

1. **The line and its ledge are one thing.** This is the gap. Beside a moving ship the glowing line slides off
   the step it belongs to: a black wedge sticks out past it (lock clip, 5.8 to 6.8 s), islands wear two
   outlines, and at release the fill wobbles into another shape. The small round pit in `fly-cruise`, 1.0 to
   2.3 s, does it too.
   - One moved height field feeds everything drawn from the ground: line, fill, step edge, shadow under the lip,
     light on it, hairlines, rail. The bow wave, wake, pluck, whip and release wave all go into that field and
     nowhere else. Nothing bends a line by itself.
   - Where a wave would pinch a small island shut or tear it, the wave is weaker there.
   - *Proof:* on recorded frames, the largest gap between a line's center and its step edge, before and after.
     At most 1.5 px at 1600x900, in both renderers. Step through frames 340 to 430 of the lock clip.
2. **Letting go, once more. It is the only loss.** The needles are straight scratches that cut across the curves.
   Drop them. The rail itself is the whip: it bows once, its light runs off along it to the exit and jumps to the
   next two or three contours, which carry it on along **their** curves. The flash at the nose is a ring that
   opens, not a blob. *Limit:* over in 0.7 s; nothing straight on the ground.
3. **Light goes both ways.** A glowing rubble rock or crystal throws a pool of its color on the ledges by it, brightest
   on the steps that face it. Round 12 tinted lines; now the flats and walls too. Rock breaks do the same.
4. **Calm far lines in a crowd.** With several rocks and pilots near, phone fields glow equally everywhere. Lines
   beyond about 400 px of any ship fall by up to a half as the count of lights rises. The phone's belt figure
   comes back under 140 (it was 144).
5. **Warm ground without mud.** By gold and rubble, warmth lives on the lit lips and the shadows stay blue or
   violet. No olive, no brown.
6. **Town Square, the furnace rings and the conduits look a generation behind your ground.** They are yours now.
   Thinner bevels, worn metal and stone that take the key light, smooth ring edges, fire that lights the ledges
   round it. Conduits lie **on** the land: they follow its steps, cast a small shadow and light what they cross.
   *Limit:* same places, sizes and hit shapes; their orange stays.
7. **Hear the ground:** report to the sound piece which event fires when a ship crosses a ledge at speed, with its
   strength. It adds a soft tick from that.

*Add a scene* with slow, cruise and full speed one after the other, so that a judge can see point 4 of your
last round. **Not yours:** short rides among rocks (the rides job) and the green striped creature (creatures
wave).

## Rocks after their round 13 (2026-12-29)

9 wins of 12, wow 7.6 (10 and 8.3 before). Ice, crystal, the hit, the smash and the crew's mining all win: **keep
them.** What lost: gold and rubble close up, and the fire. Look at `lead-look/r13-all.jpg` in the lead's scratchpad,
first and second row: your gold beside theirs. Yours is a few big smooth planes; one of them is a blank yellow
sheet across a third of the rock. **First merge `gauntlet/aaa-2-5d`.**

1. **Give stone and metal a real surface.** This is the gap. Facets alone cannot carry a big rock: there is nothing
   on them for the light to find. The ships' round 15 solved the same thing with a baked relief
   (`scripts/models/play/sculpt.py` on `gauntlet/aaa-2-5d-p2-ships`); do likewise, offline, for gold and rubble.
   - *Relief:* broken ledges, chips along every edge, pits, fine fractures. Three sizes of detail, so that a rock
     has something to show at 60, 150 and 400 px. No flat patch wider than an eighth of the rock.
   - *Gold:* hammered and torn nugget, not cut gem. Its brightest tenth stays under 0.85 luminance, so detail
     survives, with small sharp glints on ledges only.
   - *Rubble:* dark charcoal stone, warm only at the lit edges, with molten seams set **into** it: a hot core, a glow
     on the seam's own walls, wider where cracks meet. Its lit face is no longer flat orange.
   - *Dark side:* a cool blue bounce from the floor. At least three values of facet stay readable there.
   - *Limits:* 300 KB for the relief, one more texture at most, both renderers, frame time within 0.3 ms on the
     Mac bench. Orange rubble and yellow gold stay told apart at 20 px.
2. **Metal that fails looks like it.** Gold on gold cannot be read. Its splits are near-black with a white-hot to
   orange core, wider at each state, and cut the outline. At a third of health it looks ready to burst with the bar
   hidden. The big ice crack tapers, branches, goes deep and notches both edges; today it is a pipe with beads.
3. **Fire always arrives.** On the judge's phone the sheet hit its 12 s limit, and gold and rubble broke with no fire for
   the whole session. Never give up: the game starts without it, the download goes on and is tried again after a
   real failure, which is logged as an error. Until it is there, a break shows its embers, light, slabs and a plain hot
   burst made without the sheet. A scenario holds the sheet back, breaks a rock, then lets it through.
4. **Fire that is not lava.** The dark-orange cell pattern comes in too early and too hard. Keep the flame bright and
   soft for the first 0.5 s; then smoke covers it from outside in, lit from within, with cells no sharper than the smoke.
   Trails of smoke and embers on the four to eight largest slabs. Its light tints rocks and hulls near it.
5. **Rock on rock is a real blow.** Two brown puffs today. A flash on both touching faces, sparks and dust in each rock's
   own color, a few chips, and recoil and spin scaled to closing speed. Recoil is in the shared physics already;
   show it. If the spin there is too small to see, tell the lead, and do not change it.
6. **A big rock takes the hit.** Last round took out the squash, and now it looks bolted down. **No squash returns.** A shove of
   3 to 5% of its radius along the shot and a slow lean back within 0.25 s, more as its health falls.
7. **Smooth inside edges.** Facet and shadow edges inside a rock are stepped, on phones as well. Soften them over one
   screen pixel.
8. **No sliced side:** one turn of the colossal ice shows a long straight cut on its left. Rework that form.
9. **Hold the last crack** for 80 to 120 ms before the burst, in the picture only: the server's moment does not move.

Not yours: controls covering a rock on phones (the lead gives it to the HUD). This is the last round of the present script; a
follow-on starts by itself from the lead, so leave honest notes on what is not finished.

## Converging: how the loop ends (John, 2026-12-29)

John's ruling: keep the pass mark, stop looping, then join and merge with a known limit. The round in
progress on 2026-12-29 is each piece's last: floor 13, ships 16, rocks 14, HUD 12, title 12, sound 14.
The hangar gets round 11 only for faults named after its round 10. Ride waves and the quick title keep
their own limits. Each piece's last score and open faults go in the known-limits list.

John's two card answers (2026-12-29):

1. **Scope:** the seven pieces plus the green roly-poly redrawn as a lit creature. The parts that never had
   rounds of their own (mining hits, big explosions, weapons, tow cable, furnace and delivery, Town Square and
   conduits, satellites and loot, spiders, ship damage, camera feel, phone layout) go on the known-limits list
   and into Todoist (`jsolly/georoids`).
2. **Final merge: "Merge once green".** The lead merges to `main` without another yes, once every check, the
   final join's review and its preview play are green. The merge puts the game live and wipes the saved
   world (approved). Then tell John at once, with the link and the known limits.

## The floor after its round 13

STOP. The round before this one was the piece's last. Change nothing, commit nothing, start nothing,
and return at once, saying that the piece is closed.

## Ships after their round 16

STOP. The round before this one was the piece's last. Change nothing, commit nothing, start nothing,
and return at once, saying that the piece is closed.

## The HUD after its round 12

STOP. The round before this one was the piece's last. Change nothing, commit nothing, start nothing,
and return at once, saying that the piece is closed.

## The title after its round 12

STOP. The round before this one was the piece's last. Change nothing, commit nothing, start nothing,
and return at once, saying that the piece is closed.

## Hangar after its round 10 (2026-12-29)

**11 of 12 and a tie, wow 8.4** (8 before). **Round 11 is this piece's LAST.** Finish the named faults, in this
order, and stop. Whatever is left when 1 to 7 are done goes in your report as a known limit. No new
features, no new parts, no repaint. Leave the hero models, cards' numbers, slot views and phone layout alone.

1. **A refit is not damage.** Fitting a lighter hull shows a red `-70 HULL` or `-98 HULL` on return to play and
   sets off the hurt sounds. Cause, read by the lead: `src/rendering/localHit.ts` `observe` counts any fall in
   `ship.health` as a blow. When the ship's *full* hull changed in the same frame, take the new values as
   the baseline, as it already does for a new ship. You own this one change in that file; the HUD's
   builder has a two-line edit there, so keep yours small. Prove it with a scenario: refit from heavy to light
   while docked, return to play, no loss figure and no hurt cue, then a real blow still shows.
2. **Closing the hangar freezes the page.** The first close on the title after a refit stops the page about
   three times for 0.3 to 1.2 s each. Find what is rebuilt then (likely the title's ship) and make it in the
   worker or before the close. *Limit:* no block over 50 ms on a Mac.
3. **The seat-and-ignite second** is the critic's biggest gap. On the contact frame the hull drops visibly on
   its struts and rebounds once. The straight pale streaks become full plumes: hot core, shock diamonds, a
   shape and color of its own for each of the three engines. Soft, round smoke rolls out over the turntable,
   lit by the engines, never in square-edged blotches. Sparks differ in size, fall in curves and bounce.
   *Limits:* the ship stays readable through all of it, and the whole beat gets no longer.
4. **The floor is smeared.** Look at the hero still: the cable shadows, the big `07` and the side backdrop are
   blurry streaks beside a crisp ship, and that cost the tied set. Draw cable shadows with a clean edge that
   softens only with height, and crisp deck marks. *Limit:* still darker and calmer than the ship.
5. **Text that runs out of room at 1440x900:** the third hull card's button is cut in half, and long names
   wrap under the zoom buttons. All three cards fit without scrolling, and every name fits one line.
6. **Exploded view:** the yellow cart and the drone leave the space behind parts and labels while it is open.
7. **Phone, away from the dock:** "Dock at Town Square to refit" gets one full-width line instead of a tiny
   five-line button.

If time is left: larger, higher-contrast percentages on the cards; a preview that hovers unpowered until FIT
clamps it; current hull shown when the ship arrives damaged. **Known limits already accepted:** the thin
Equipment tab, camera cuts between slots, and the wait at the doors on a crowded machine.

## The hangar after its round 11

STOP. The round before this one was the piece's last. Change nothing, commit nothing, start nothing,
and return at once, saying that the piece is closed.

## Notes for the final join (round 10)

Kept here as each last round reports, so that the joiner has them in one place.

- **Floor r13 (136fb296):** built, suite 231 of 231, its critic is still to come. `movedGround.ts` feeds line, fill,
  edge, shadow and rail from one moved height field; the contour grid is 256 a patch, was 192, and tracing a patch
  costs about 10% more. The Mac frame times were taken on 699e63c6, before the last tracing change: time the join.
  `FloorCrossings.note()` in `floorSurge.ts` reports each ledge a free hull crosses; no sound plays from it, and none
  is owed. Its crew volley scenario draws at 30 pictures a second and compares every second frame.
  Known limits: three ships close together on a phone still crowd the middle with lit lines; Town Square's plates
  are flatter than the ships and rocks beside them; the Canvas twin's lip light is a little blotchy; some faint
  false hairlines remain.
- **Title r12 (364aa555):** built, 48 browser scenarios pass, its critic is still to come. Ships r16 is merged in and
  `play-hulls.bin` was rebuilt from this branch's meshes; rebuild it with `npx tsx scripts/models/play/build.ts` if a
  hero mesh changes again. The touchdown stays 3.0 s after ignition, so the sound's cloud cue fits as it is. Not
  timed in real time on a Mac. Known limits: the Hauler's front claw appears only as play's hull takes over; the
  Canvas twin draws the pilot's helmet coarsely.
- **Hangar framing pass (bdc9378b, three commits on 131de595):** suite 11 of 11 groups. The swap and its socket share
  the view, Escape steps back a level, controls are held behind shut doors. The join already warmed the previewed
  part in `hangarStage.ts` (bb1e786c): keep both. A part now stays seated while its slot is chosen. Known limits:
  behind shut doors the mounts and Fit keys look held but still take a press; labels avoid other parts only as far
  as they can.
- **The pilot's own loss (0744d689, one commit on 90c55a2d):** suite 283 of 283. SHIP LOST with the ore that went, then
  BACK AT TOWN SQUARE. Known limits: the words can stand over Town Square for a moment on desktop; a page frozen for
  the whole 0.3 s between loss and return misses the call; reduced motion is read only when the page loads.
- **Sound mix pass (dccaf532, three commits on ed6889f3):** suite 231 of 231. A low line under flight and tow (the tow's
  25-60 Hz is up about 9 dB), the pilot's own break ducks the rest, the fanfare starts 0.2 s after the swallow instead
  of 1.1 s, the latch is louder, six ore pickups. The last two tweaks (smash drop, taut line) were measured in the
  simulator only. Run `npm run assets -- inventory` again after the merge. Known limits: the own break stands 3.5 to
  4.1 dB over the mix, at the target and not over it; the phone latch is about 3 dB over; cargo-spill and a few small
  phone cues sit within 6 dB of the great blows. Nobody has heard it.
- **Title framing pass (e9120916, three commits on 364aa555):** suite 235 of 235. On an upright phone the resting camera
  sits at most 8% of the width off the pilot's ship; a waiting flight streams on; a sideways phone does not scroll.
  Not pictured after the change, so look at each in the final preview's play: a Hauler landing, a sideways phone's
  landing, early entry, reduced motion, the return after a loss.
- **Tone and smoke pass (e1e56b93, one commit on 90c55a2d):** suite 282 of 282. Hulls have a lit and a shaded side,
  the rim lies only away from the key light, the fireball's edge is soft, metal and rubble smoke tears into wisps,
  glare over a hull is cut. It clashes with the join in `shipLight.ts` only: keep the hangar's bar of light over new
  parts (`refitAt`, `u_glint`) beside the new tones. Known limits: some Haulers have up to 0.34 of the hull very
  dark at the worst heading; the first white-hot frames keep round lobes; hull edges are stepped at desktop size;
  graphics time during breaks was not measured.
- **Ride crew round (4fa4f88c): REJECTED, do not merge it.** A rider can shove a parked partner sideways at up to full
  speed, into a rock, and cost them hull: 20 of 160 staged scenes at 50 ms, none at 045ef0a2. The nudge adds speed
  every tick and is only checked for rocks a short way out. The half that was good, a red line that tells the truth
  under Brake, is split out as be32a140
  on `gauntlet/aaa-2-5d-rides-redline` (suite 260 of 260) and joins instead. Known limit: any bump with a
  crewmate ends a ride, as in 045ef0a2.
- **Title start (4ffaf5e0):** ready for its fresh review. An early launch has a hitch of about 0.6 s, 0.9 s at worst,
  against 0.3 and 0.57 in the round 9 join: spread play's warm-up over several frames if that is small, else a known
  limit. Joining the title was tried on a scratch tree and passed the suite; the steps are in its report. In short:
  keep its `glStageRenderer.ts` constructor, add `u_lens`, `u_wind`, `u_over`, `u_smear` and `u_rock` to the veil
  program in `stagePrograms()`, and take the title's side of `shipBake.ts`.
  **Round 2, ab1cab40, is approved and joins** with two small fixes: a double click on Enter Universe must not skip the
  launch, and without a graphics card a late pick must redraw the pad. Known limits: an early launch pauses 0.5 to
  0.75 s; a crowded computer goes straight into play; after a skipped launch a crewmate in the other hull can be missing
  for up to 1.8 s; ship cards come about a second later on an idle Mac.
  Review 1 said no: a pilot who skips the launch, or has reduced motion on, starts play with an empty shield and no
  ship for 1.5 to 3 s. Play must wait for the pilot's own hull. Round 2 is the last: if it is turned down, the join
  ships the title's own start (e9120916) and the faster start goes on the follow-up list.
- **Round 9's play check (997cd6a3 is live):** on a phone held sideways, Enter makes the Hangar key jump onto the
  hull figures for 200 ms while the panel fades (`StartScreen.svelte`, `.launching .bay`): fix it. Page work a frame
  in Hauler flight is up from 4.2 to 4.75 ms, so look at processor time as well as graphics time. Opening the hangar
  on a phone still has frames of 200 to 400 ms, as before. A partner whose ship is under the crew panel is shown twice.
- **Live play of round 9 on a Mac:** both devices played through, but the first desktop load logged `Release check
  failed` once: its first `/release.json` request, sent while the title was loading, ran past its 8 seconds. The file
  itself answers in 0.15 to 0.26 s and the next check comes 30 s later, so nothing breaks. Look for it again with the
  title start joined; if it is still there, make the first check once the title stands instead of raising the limit.
- **HUD (eaeee84b) with the ride wave (045ef0a2 or later):** the blow forecast must skip rocks that
  `hullShoulders` accepts, and rocks the wave will clear, while the ship rides a rail, and use `velocityAtRocks`.
  `rockMotion.courses()` exists twice, word for word: keep one. The rides branch renames `contactEndsRide` to
  `contactStrikes`. `src/rendering/collisionCourse.ts` is deleted by the HUD.
- **HUD with the hangar:** both touch `src/rendering/localHit.ts`; a refit must not read as a blow.
- **Ships (b9ece270):** the play models come from the hangar's meshes (`play-hulls.bin`): rebuild that file after
  the last hangar round if its meshes changed. `shipPictures.ts` and the title's cards may need the same.
- **Rides:** the tests of the contour lock were restaged for the wave; keep the rides branch's side.
- **HUD tests:** three scenarios timed out once on a loaded GitHub machine and passed alone. If one repeats in
  the join, find the cause; do not raise its limit.
- **Roly-poly:** the Canvas twin's mesh row fix (0375b17c) matters to every floor-standing mesh.
- **Wiki pictures:** regenerate once, last, after everything is joined. The ships' set is already stale by then.
- **Hangar (131de595):** `mountTitleStage` takes a `cards` callback and `portraits()` is gone, so expect conflicts with
  the title and the title start in `titleStage.ts` and `gameRuntime.ts`. No mesh changed, so `play-hulls.bin` stands.
  Pressing FIT still holds the page 0.2 to 0.75 s on a GitHub Mac, right on the swap beat: warm the previewed part
  while it is only being previewed. If that takes more than a small change, write it down as a known limit.
- **Roly-poly (bc7a5696):** time 32 of them on a Mac with WebGL; nobody has.
- **Left by the round 9 rules check:** `tests/game/tools.test.ts` near line 378 passes with the Release tap deleted;
  cut the wait of that one `until` to 40 frames. `content/wiki/terrain.md` line 19 says violet streamlines; they wear
  the pilot's callsign color. The slowest browser scenario takes up to 51 of its 60 s on GitHub ("A cruising pilot
  whose page stops painting"), the small-phone bay doors 49 s: make them do less work, never raise the limit.
- **Rocks (29fedab3):** time the joined game's `rock-field` against the round 9 join with more takes than usual. The
  rocks alone leaned worse there (42 against 45 frames a second, long tasks 126 against 79 ms a second) inside a
  wide spread, so first-use hitches from the relief may be real. The break sound now leads the burst by the 84 ms
  the last crack holds: start it with the burst. `fireballFilm.ts` is deleted; joining no longer waits for it.
- **Graphics time on phones is the join's main debt.** Round 9 joined (d2d4a933) against the round 8 preview
  (36df0441), median of seven takes in Hauler flight on a Mac: 7.1 to 9.6 ms a frame at phone size, 10.4 to
  10.95 ms on desktop. By pass on the phone: ground 2.4 to 3.55, contour 0.7 to 0.9, rock unchanged. A field of
  rocks (one take only) went from 12.0 to 15.7. Goal for the final join: no dearer than round 8 plus 0.5 ms at phone
  size. Measure with `harness/gpu-replay.mjs.txt` (whole frame and each pass, real GPU timer; copy it into a
  private copy of the harness without the `.txt`, and read its takes with `gpu-replay-read.py.txt`). Start with the
  ground pass in `src/rendering/gl/glShaders.ts`.
- **Sound (ed6889f3):** `thrust-burst` is gone, replaced by `thrust-on` and `thrust-off`: rename it in every branch
  that still uses it. The launch swell and the title's flash share `LAUNCH_SWELL_SECONDS` in
  `src/audio/soundBank.ts`; if the title's round 12 moved the landing, set `LAUNCH_CLOUD_SECONDS` to match and
  render that sound again. Its scenarios ran before its last two level changes.

## The ride wave is approved (045ef0a2)

A fresh reviewer: "Riding is fun now, and it was not before." Two hundred rides: median 3.9 s before, 12.8 s now; under
1 s 22 before, none now; first presses refused 11 of 200, always for a rock. The lead accepts those refusals: they are
the price of no ride that dies at birth.

One bounded round runs on top (`gauntlet-ride-crew`): a gentle brush with a crewmate no longer ends a ride, and the red
line tells the truth while Brake is held. If it is not approved, 045ef0a2 ships as it is.

Known limits: in the thickest belt rides last about 2.5 s and a press can be refused many times running; a small rock
sent off by the wave can cost a parked miner hull (1 of 24 set-ups); asking for a line costs up to 12 ms at worst.

## Final scores of the last rounds

| Piece | Last round | Blind sets won | Wow | Head |
| --- | --- | --- | --- | --- |
| Ships | 16 | 6 of 12, 1 more tied | 7 | b9ece270 |
| Rocks | 14 | 7 of 12, 1 more tied | 7.5 | 29fedab3 |
| HUD | 12 | 11 of 12, 1 tied | 8 | eaeee84b |
| Roly-poly | 2 | reviewed, not blind | approved | bc7a5696 |
| Sound | 14 | 8 of 11 | 6.5 | ed6889f3 |
| Floor | 13 | 12 of 12 | 8.8 | 136fb296 |
| Hangar | 11 | 11 of 12, 1 tied | 8.4 | 131de595 |
| Title | 12 | 11 of 12 | 8 | 364aa555 |

**Ships: ship as they are, with one tone pass in the final join, no new models.** Every close-up still they lost,
they lost on lit metal: level or at rest a hull is one even mid tone. In the coherence pass, on material and light
settings only: near-black recesses between modules, a light side and a shadow side at zero roll, the even bright
outline turned into a rim on the side away from the key light, a brighter nozzle core at idle, and a burst never
drawn over the local hull. Take it only if side by side pictures at play size are plainly better; otherwise leave it.

Known limits: teal pilot over teal contours; overlapping crew ships merge; the blue crewmate is the weakest color.

**Rocks: ship as they are, with one smoke pass in the final join.** The minerals, the hits and the damage states won;
the fire and the surfaces of gold and rubble in close-ups lost. In the coherence pass, on effect settings only: smoke
that thins and tears apart instead of standing as a hard brown ball for a second, and no flash, fire or smoke drawn
over the local ship (the ships' critic asked for the same: one rule for both).

Known limits: some gold reads as crumpled foil with a black shadow side; some large crystals have one flat dark face;
small ice is hard to see on cyan ground; the smash fireball has a cartoon edge.

**HUD: ship as it is, with one addition in the final join: the pilot's own loss gets its moment.** Today the hull reads
0, a blast shows, and the view cuts to Town Square at full hull, with nothing said; a partner's loss is told better.
At 0 hull the HULL CRITICAL call goes at once and a SHIP LOST call takes its place in the same broken-ring lettering,
with the ore that was dropped. Back at Town Square one short line says where the pilot is, and the crew arrows pulse
once. No rule and no respawn time changes.

Known limits: up to eight danger signals at once at 1 hull; a forecast loss and a taken loss look nearly alike; solid
keys and panels hide rocks and partners under them; the radar shows no terrain.

**Sound: ship round 14, with one mix pass in the final join.** It scored under round 13 (7.8), but round 13's biggest
gap was a cable creak as loud as the smash, and round 14 cured it. Launch, mining, delivery, smash and the hull hit
won; cruise, tow and turns lost, because the music in flight has almost no low end and the engine covers its beat.
The pass (levels, timing and notes only) runs on the sound's own branch: body in cruise and haul, the pilot's own
break heard over a crowd, the fanfare with the number, the low punch on the contact frame, a latch that is heard, and
pickup variants.

Known limits: no critic or builder can hear, so whether the tune is hummable is for the owner to say.

**Hangar: ship round 11, with one framing pass in the final join.** It lost no set. The gap is that FIT, the main
action, swaps the part at or past the edge of the picture. The pass (camera, timing and layout only) runs on the
hangar's own branch: the part and its socket in the middle of the view, the hero shot kept whole, Escape one level at
a time, and controls held while the doors are shut.

Known limits: a first open can wait 2 to 10 s behind the doors; close-ups of the Cutter Laser and Vane Thrusters show
large even panels; Equipment, Satellites and Cargo are plainer than Ship; the systems panel gives nine rows the same
weight; every module is free from the start, so a refit is no reward.

**Title: ship round 12, with one framing pass in the final join.** It lost one set, the cockpit close-up. The gap is
that on an upright phone the arrival rests on Town Square, not on the pilot's ship. The pass (camera, timing and
layout only) runs on the title's own branch: the ship in the middle fifth of an upright phone, a waiting flight that
keeps moving, and no scrolling on a sideways phone.

Known limits: the pilot's suit looks like smooth plastic up close; the plumes are even tubes without shock diamonds;
the upper half of the title is crowded on a phone; the Hauler has plainer panels than the Scout.

**Floor: ship round 13.** It won every set. The gap is the free ride: six locks in free flight ended within 1.5 s on
rocks or walls. The build judged did not have the ride wave (045ef0a2), which parts the belt and is in the join. The
critic blamed a Ricochet Court wall for one of them. That is wrong: ships pass through every panel, and the frames show
this one doing so at full hull. What ended that ride is not known; a rubble rock and a crewmate were close. In the final
play, ride a contour across the court and see that the ride runs on.

Known limits: the ride's sound is even and hardly follows speed or bends; a dense belt stacks many bright systems on
the floor; red and pink mean several things; the terraces are smooth up close and do not shift against each other; on
a phone the radar and keys cover the lower third, where a downward rail leads; the court's panels look solid to a hull.

## Where the final join stands (Dec 30)

- 8843869b on `gauntlet/aaa-2-5d-next-r10`: all pieces, own loss, sound mix, hangar framing, title framing and the red
  line under Brake. Suite 293 of 293; a round 9 save opens.
- 5c7535a8: the tone and smoke pass, Town Square's ground on the chart of every world and page from the start, stale
  docs. Suite 294 of 294. Its rules, sync and saved world are in a fresh review.
- Rules review of 5c7535a8: approved, no blockers (hostile messages, sync at 0, 50 and 150 ms, server frame time, saved
  worlds). Cleared in 78fc9f09 (suite 297 of 297): a page left open through a server restart kept an old
  ride-wave clock and showed false red lines; four rules had no scenario. Known limit: a rock shouldered on a ride can cost a refitted Hauler 12.5 hull
  without a warning.
- Fifth step f789c5a8 (299 of 299): the title start is in, with both small fixes, a refit kept through Enter and fresh
  title stills. A play review of it runs (frame rate waits for the frame-cost pass). Known limits: a pilot who enters at
  once on an idle Mac flies the launch and is in play 9 to 15 s after page load, 2 to 5 s before this step, when they
  lost the launch; any key skips once play is there. On a crowded Mac the live stage can take 12 to 48 s while the still
  stands and Enter works. An early launch can pause 0.6 to 1.3 s. On a phone the "another tab" notice covers the logo.
- **Play review of f789c5a8: approved, no blockers** (all nine journeys on desktop, upright and sideways phone, five Mac
  jobs). No fix round. For Todoist: on a sideways phone, lifting the finger as the held radar opens the map also opens the
  Locations list (old); a crewmate reads DESTROYED for about 3.5 s while the partner flies again after 0.7 s (old,
  crewLosses.ts); the disconnected notice covers the phone logo; the Furnace travel sheet is taller than 900 px; the Store
  sells Placeholder A to D (old). Known limits: after a skipped launch the backup drawing stands for a couple of seconds;
  the Canvas twin's title ships look speckled on a phone. Not checked: real phones, Safari, whether the sound switches
  silence the game.
- Sixth step (final-f, running): the frame-cost cut 1a258ef0, the Wiki's words, docs and credits. Then the Wiki media once
  and the frame rate of the joined head beside round 9.
- **832fe35b is on the preview and played** (Dec 30): Hauler first on an upright phone, sideways phone, early entry and
  Motion off all right; no page errors. Frame times beside round 9 on three Macs (one pilot on desktop and phone, the
  rock field on a phone): no difference beyond the noise; middle page work a frame 0.3 to 0.8 ms higher. Wiki media are
  remade and the share picture is a real frame of play.
- Being fixed before the merge: a join refused for a taken name says only "could not join" (old, met in the live play
  when two sessions used one name).
- Known limit: the Wiki's demonstration clips are plain staged scenes and undersell the game (Todoist).
- Next: the frame-cost pass, the title start if it is approved, the Wiki media once; then a fresh review of play and
  frame rate.
- Town Square: a Hauler first into a new world could land beside an empty floor. Fixed. The wipe at merge makes a new
  world, so in the live play enter as a Hauler first all the same.
- Further known limits: a fit without a look first holds one frame for 0.15 to 0.25 s, 0.43 s at worst; on a sideways
  phone the ship can rest near the top or bottom edge after landing.
