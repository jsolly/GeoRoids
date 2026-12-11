# Scorecard: Georoids AAA 2.5D overhaul

## Audience and goal

Players who open `www.georoids.com` in a desktop or phone browser, alone or with friends. The game should look and feel like a premium, AAA-polished indie space game at the level of CYGNI and Sky Force Reloaded, from the first title frame to a busy co-op mining moment.

## Must-hit facts

- **Look:** flat-plane play seen from straight above. Ships, rocks, stations and pickups read as lit, faceted, slightly dimensional objects with subtle shading and rim light, about the depth of Starblast.io and Sky Force Reloaded. Not a tilted 3D scene, and no depth-of-field blur.
- **Feel:** shooting, mining hits, rock breaks, towing, delivery and death each land with weight: impact flashes, debris, camera response and sound that match the visuals.
- **HUD, menus and audio** match the in-world quality: one coherent visual language from title screen to in-game HUD, and a sound and music pass at the same level.
- **Phones:** the mobile layout looks just as premium and stays smooth on a mid-range phone.

## Quality bar

In a blind side-by-side against the reference frames, a harsh indie art director picks ours for each screen and moment: title, in-game flight, mining and explosions, towing and delivery, HUD, and mobile. A tie sends the builder back. Craft is what's judged: lighting, depth, effects, motion, readability in a busy frame, and polish. Motion and sound are judged the same way: recorded in-game clips of each moment, with sound, against the reference games' gameplay clips. Feel must also pass the hard checks in `feel.md`.

## Identity check (lead only, not blind)

The topographic contour floor stays crisp and prominent; mineral colors stay cyan ice, gold metal, orange rubble, violet crystal; crew colors stay teal for the local pilot and sky blue for teammates; furnaces keep a golden flame; Town Square, orange conduits, lilac Earth-observation satellites, tow cables and the Scout and Hauler silhouettes stay recognizable.

## Automatic fail

- The core loop breaks: scanning, towing, delivering to furnaces, building furnaces, the shared crew and both ships must still work and stay worth doing.
- Multiplayer drifts out of sync between pilots, or the local ship visibly snaps or rubber-bands at 150 ms latency with 2% packet loss.
- Server or world-persistence regressions: saved pilots, world state or reconnects stop working.
- The repository's gate or CI fails, including the Wiki media lane, or tests are skipped or deleted to pass it.
- A busy co-op scene (at least three connected pilots) drops below 60 fps at a 390x844 phone viewport under 4x CPU throttle in Chrome, or below 60 fps at 1440x900 unthrottled.
- Drawn ship, rock or pickup bounds no longer match their hit sizes.
- A tilted 3D camera, perspective distortion or depth-of-field blur.
- Contours, mineral colors or crew colors become hard to read, or a ship can't be told apart from rocks or teammates at a glance.
- Placeholder art, copied reference assets, or a look that copies a reference instead of matching its level.
- Mixed visual languages: some screens restyled and others left in the old look.
