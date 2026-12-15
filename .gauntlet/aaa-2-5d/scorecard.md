# Scorecard: Georoids AAA 2.5D overhaul

## Audience and goal

Players who open `www.georoids.com` in a desktop or phone browser, alone or with friends. The game should look and feel like a premium, AAA-polished indie space game at the level of CYGNI and Sky Force Reloaded, from the first title frame to a busy co-op mining moment.

**North star: two players vs the world, mining, exploring and building together.** GeoRoids should be the most fun two-player game there is. Two pilots mine the belt, explore for things worth finding, and build up an outpost of their own that grows over time and is still there next session. The world pushes back with traps, storms, leeches and guardians, and many finds are guarded by a trap or set off an event. A solo pilot flies with a companion wingman who plays the second player in all three pillars and reads as a friend with intent, not a bot.

## Must-hit facts

- **Look:** flat-plane play seen from straight above. Ships, rocks, stations and pickups read as lit, faceted, slightly dimensional objects with subtle shading and rim light, about the depth of Starblast.io and Sky Force Reloaded. Play is not a tilted 3D scene, and nothing uses depth-of-field blur. The exception is the menu stage (John, 2026-12-15): the title's hero shot and the hangar and inventory previews may show true 3D, perspective models you can turn, as in `references/starfield-ui/`, lit by the same shading as play (art canon, "Menu stage").
- **Feel:** shooting, mining hits, rock breaks, towing, delivery and death each land with weight: impact flashes, debris, camera response and sound that match the visuals.
- **HUD, menus and audio** match the in-world quality: one coherent visual language from title screen to in-game HUD, and a sound and music pass at the same level.
- **Ship inventory and hangar:** a juicy screen that shows your ship as a lit hero model you can turn, its systems and stats; choosing parts animates an exploded view where the ship splits into its modules (hull, engines, weapons, tow rig, scanner and so on), each selectable and swappable, then reassembles with a satisfying snap; and your equipment, satellites and cargo with a big preview and compare-to-equipped deltas. It matches Starfield's ship and inventory screens in craft, in GeoRoids' own style.
- **Phones:** the mobile layout looks just as premium and stays smooth on a mid-range phone.
- **Mining, exploring and building:** each pillar is real and needs two pilots. Mining has rocks worth risking, such as volatile ones. Exploring has signals, derelicts and landmarks worth discovering, on a shared chart both pilots fill in, and a world full of triggers, traps and events: pressure pads that need both ships, fair, telegraphed traps around the best finds, discoveries that set off events, and chain reactions the pair can set up on purpose. Building has an outpost the pair plants, grows module by module from delivered ore and keeps across sessions.
- **Two players vs the world:** every feature creates moments where the two pilots need each other, such as one towing while the other escorts, one baiting a guardian while the other flanks, or two ships holding a two-key lock. Played solo, the companion fills the second seat in each of those moments.

## Quality bar

In a blind side-by-side against the reference frames, a harsh indie art director picks ours for each screen and moment: title, in-game flight, mining and explosions, towing and delivery, HUD, the ship inventory and hangar screen, and mobile. A tie sends the builder back. Craft is what's judged: lighting, depth, effects, motion, readability in a busy frame, and polish. Motion and sound are judged the same way: recorded in-game clips of each moment, with sound, against the reference games' gameplay clips. Feel must also pass the hard checks in `feel.md`.

## Identity check (lead only, not blind)

The topographic contour floor stays crisp and prominent; mineral colors stay cyan ice, gold metal, orange rubble, violet crystal; crew colors stay teal for the local pilot and sky blue for teammates; furnaces keep a golden flame; Town Square, orange conduits, lilac Earth-observation satellites, tow cables and the Scout and Hauler silhouettes stay recognizable.

## Automatic fail

- It stops being two players vs the world, mining, exploring and building together; any of the three pillars is missing or token; the solo companion does not play the second seat; or any mechanic that ships is half-built or not worth doing.
- Multiplayer drifts out of sync between pilots, or the local ship visibly snaps or rubber-bands at 150 ms latency with 2% packet loss.
- Reconnects or world persistence break within the new version (resetting old saves is fine).
- The repository's gate or CI fails, including the Wiki media lane, or tests are skipped or deleted to pass it.
- A busy co-op scene (at least three connected pilots) shows an obvious performance regression in the emulated run this container can do itself (headless Chrome, 390x844 under 4x CPU throttle; main-thread work per frame). Perf is a light guardrail, not a focus (John, 2026-12-12).
- Drawn ship, rock or pickup bounds no longer match their hit sizes.
- In play, a tilted 3D camera or perspective distortion; anywhere, depth-of-field blur.
- Contours, mineral colors or crew colors become hard to read, or a ship can't be told apart from rocks or teammates at a glance.
- Placeholder art, copied reference assets, or a look that copies a reference instead of matching its level.
- Mixed visual languages: some screens restyled and others left in the old look.
