# Scorecard: Georoids AAA 2.5D overhaul

## Audience and goal

Players who open `www.georoids.com` in a desktop or phone browser, alone or with friends. The game should look and feel like a premium, AAA-polished indie space game at the level of CYGNI and Sky Force Reloaded, from the first title frame to a busy co-op mining moment.

## Must-hit facts

- **Look:** flat-plane play seen from straight above. Ships, rocks, stations and pickups read as lit, faceted, slightly dimensional objects with subtle shading and rim light, about the depth of Starblast.io and Sky Force Reloaded. Not a tilted 3D scene, and no depth-of-field blur.
- **Feel:** shooting, mining hits, rock breaks, towing, delivery and death each land with weight: impact flashes, debris, camera response and sound that match the visuals.
- **HUD, menus and audio** match the in-world quality: one coherent visual language from title screen to in-game HUD, and a sound and music pass at the same level.
- **Ship inventory and hangar:** a juicy screen that shows your ship as a lit hero model you can turn, its systems and stats; choosing parts animates an exploded view where the ship splits into its modules (hull, engines, weapons, tow rig, scanner and so on), each selectable and swappable, then reassembles with a satisfying snap; and your equipment, satellites and cargo with a big preview and compare-to-equipped deltas. It matches Starfield's ship and inventory screens in craft, in GeoRoids' own style.
- **Phones:** the mobile layout looks just as premium and stays smooth on a mid-range phone.

## Quality bar

In a blind side-by-side against the reference frames, a harsh indie art director picks ours for each screen and moment: title, in-game flight, mining and explosions, towing and delivery, HUD, the ship inventory and hangar screen, and mobile. A tie sends the builder back. Craft is what's judged: lighting, depth, effects, motion, readability in a busy frame, and polish. Motion and sound are judged the same way: recorded in-game clips of each moment, with sound, against the reference games' gameplay clips. Feel must also pass the hard checks in `feel.md`.

## Identity check (lead only, not blind)

The topographic contour floor stays crisp and prominent; mineral colors stay cyan ice, gold metal, orange rubble, violet crystal; crew colors stay teal for the local pilot and sky blue for teammates; furnaces keep a golden flame; Town Square, orange conduits, lilac Earth-observation satellites, tow cables and the Scout and Hauler silhouettes stay recognizable.

## Automatic fail

- It stops being a cooperative space mining game, or any mechanic that ships is half-built or not worth doing.
- Multiplayer drifts out of sync between pilots, or the local ship visibly snaps or rubber-bands at 150 ms latency with 2% packet loss.
- Reconnects or world persistence break within the new version (resetting old saves is fine).
- The repository's gate or CI fails, including the Wiki media lane, or tests are skipped or deleted to pass it.
- A busy co-op scene (at least three connected pilots) shows an obvious performance regression in the emulated run this container can do itself (headless Chrome, 390x844 under 4x CPU throttle; main-thread work per frame). Perf is a light guardrail, not a focus (John, 2026-12-12).
- Drawn ship, rock or pickup bounds no longer match their hit sizes.
- A tilted 3D camera, perspective distortion or depth-of-field blur.
- Contours, mineral colors or crew colors become hard to read, or a ship can't be told apart from rocks or teammates at a glance.
- Placeholder art, copied reference assets, or a look that copies a reference instead of matching its level.
- Mixed visual languages: some screens restyled and others left in the old look.
